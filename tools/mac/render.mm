// Offline macOS replay. Input is a trusted local movie and a synchronized
// timeline. No vehicle transport, display requests or phone access.
#import <AVFoundation/AVFoundation.h>
#import <Metal/Metal.h>
#include "../../native/src/presentation.h"
#include <fstream>
#include <iostream>
#include <sstream>
#include <vector>

using namespace dashboard;
constexpr unsigned W=1088, H=480, CW=460, CH=96;

static int fail(const char *message, NSError *error=nil) {
    std::cerr << message;
    if (error) std::cerr << ": " << error.localizedDescription.UTF8String;
    std::cerr << '\n';
    return 1;
}

// Each row describes exactly one frame. Timestamps use the replay clock.
struct Input {
    uint64_t now;
    Ownership owner;
    Surface video{1,0,0,W,H}, cue{0,0,0,CW,CH};
    Lifetimes limits;
    bool read(const std::string &line) {
        std::istringstream s(line);
        auto &c=owner.car;
        auto &a=owner.area;
        if (!(s >> now >> owner.epoch >> owner.sampled >> owner.confirmed
              >> c.fresh >> c.mapLive >> c.phoneGuiding >> c.cueAllowed
              >> c.bmwGuiding >> c.assistView >> c.slotLocked
              >> a.x >> a.y >> a.width >> a.height
              >> a.routeClear >> a.phoneCueAbsent >> a.stockCueAbsent
              >> video.epoch >> video.captured >> cue.id >> cue.epoch >> cue.captured
              >> limits.map >> limits.ownership >> limits.cue)) return false;
        s >> std::ws;
        return s.eof() && (cue.id==0 || cue.id==2 || cue.id==3) &&
               line.find('-')==std::string::npos;
    }
};

struct Resources {
    CVMetalTextureCacheRef cache=nullptr;
    ~Resources() { if (cache) CFRelease(cache); }
};
struct Frame {
    CMSampleBufferRef sample=nullptr;
    CVMetalTextureRef texture=nullptr;
    ~Frame() {
        if (texture) CFRelease(texture);
        if (sample) CFRelease(sample);
    }
};

static int replay(char **args) {
    NSError *error=nil;
    id<MTLDevice> device=MTLCreateSystemDefaultDevice();
    if (!device) return fail("Metal unavailable");
    NSString *code=[NSString stringWithContentsOfFile:@"tools/mac/compose.metal"
        encoding:NSUTF8StringEncoding error:&error];
    if (!code) return fail("Missing shader",error);
    id<MTLLibrary> library=[device newLibraryWithSource:code options:nil error:&error];
    if (!library) return fail("Shader compilation failed",error);
    id<MTLComputePipelineState> pipeline=[device newComputePipelineStateWithFunction:
        [library newFunctionWithName:@"composite"] error:&error];
    id<MTLCommandQueue> queue=[device newCommandQueue];
    Resources resources;
    if (!pipeline || !queue || CVMetalTextureCacheCreate(nullptr,nullptr,device,nullptr,
        &resources.cache)!=kCVReturnSuccess) return fail("Metal setup failed",error);

    auto makeTexture=[&](unsigned width,unsigned height,MTLTextureUsage usage) {
        auto desc=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
            width:width height:height mipmapped:NO];
        desc.usage=usage;
        desc.storageMode=MTLStorageModeShared;
        return [device newTextureWithDescriptor:desc];
    };
    id<MTLTexture> output=makeTexture(W,H,MTLTextureUsageShaderWrite);
    id<MTLTexture> cues[2];
    NSData *art=[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:args[2]]];
    if (!output || art.length!=2*CW*CH*4) return fail("Invalid output or cue atlas");
    for (unsigned i=0;i<2;++i) {
        cues[i]=makeTexture(CW,CH,MTLTextureUsageShaderRead);
        if (!cues[i]) return fail("Cue allocation failed");
        [cues[i] replaceRegion:MTLRegionMake2D(0,0,CW,CH) mipmapLevel:0
            withBytes:static_cast<const unsigned char *>(art.bytes)+i*CW*CH*4 bytesPerRow:CW*4];
    }
    NSURL *url=[NSURL fileURLWithPath:[NSString stringWithUTF8String:args[1]]];
    AVURLAsset *asset=[AVURLAsset URLAssetWithURL:url options:nil];
    dispatch_semaphore_t loaded=dispatch_semaphore_create(0);
    __block AVAssetTrack *track=nil;
    [asset loadTracksWithMediaType:AVMediaTypeVideo completionHandler:
        ^(NSArray<AVAssetTrack *> *tracks, NSError *) {
            if (tracks.count==1) track=tracks.firstObject;
            dispatch_semaphore_signal(loaded);
        }];
    if (dispatch_semaphore_wait(loaded,dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_SEC)) || !track)
        return fail("Expected one video track");
    AVAssetReader *reader=[[AVAssetReader alloc] initWithAsset:asset error:&error];
    NSDictionary *settings=@{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA),
        (id)kCVPixelBufferMetalCompatibilityKey:@YES, (id)kCVPixelBufferIOSurfacePropertiesKey:@{}};
    AVAssetReaderTrackOutput *source=[[AVAssetReaderTrackOutput alloc] initWithTrack:track
        outputSettings:settings];
    source.alwaysCopiesSampleData=NO;
    if (![reader canAddOutput:source]) return fail("Cannot read video",error);
    [reader addOutput:source];
    if (![reader startReading]) return fail("Cannot start video",reader.error);
    std::ofstream reference(args[3],std::ios::binary);
    if (!reference) return fail("Cannot open reference output");
    std::vector<uint8_t> pixels(W*H*4);
    uint64_t previous=0, generation=0;
    CMTime firstPTS=kCMTimeInvalid;
    uint64_t firstTime=0;
    unsigned count=0;
    std::string line;
    while (std::getline(std::cin,line)) @autoreleasepool {
        Input input;
        if (!input.read(line) || (count && input.now<=previous) || input.owner.epoch<generation)
            return fail("Invalid timeline");
        previous=input.now;
        generation=input.owner.epoch;
        Frame frame;
        frame.sample=[source copyNextSampleBuffer];
        if (!frame.sample) return fail("Missing video frame",reader.error);
        const CMTime pts=CMSampleBufferGetPresentationTimeStamp(frame.sample);
        if (!CMTIME_IS_NUMERIC(pts)) return fail("Missing video timestamp");
        if (!count) {
            firstPTS=pts;
            firstTime=input.now;
        }
        // Compare relative presentation times. Simulated age fields vary
        // independently to exercise delayed delivery and expiry.
        const CMTime elapsed=CMTimeConvertScale(CMTimeSubtract(pts,firstPTS),1000,
                                               kCMTimeRoundingMethod_RoundHalfAwayFromZero);
        if (!CMTIME_IS_NUMERIC(elapsed) || elapsed.value<0 ||
            uint64_t(elapsed.value)!=input.now-firstTime)
            return fail("Video and timeline timestamps differ");
        auto buffer=CMSampleBufferGetImageBuffer(frame.sample);
        if (!buffer || CVPixelBufferGetWidth(buffer)!=W || CVPixelBufferGetHeight(buffer)!=H ||
            CVPixelBufferGetPixelFormatType(buffer)!=kCVPixelFormatType_32BGRA ||
            CVMetalTextureCacheCreateTextureFromImage(nullptr,resources.cache,buffer,nullptr,
                MTLPixelFormatBGRA8Unorm,W,H,0,&frame.texture)!=kCVReturnSuccess)
            return fail("Unsupported decoded frame");
        id<MTLTexture> video=CVMetalTextureGetTexture(frame.texture);
        if (!video) return fail("Missing video texture");
        const auto layers=selectLayers(input.now,input.limits,input.owner,input.video,input.cue);
        const uint32_t flags[]={!!layers.map,!!layers.cue,unsigned(layers.cueX),unsigned(layers.cueY)};
        id<MTLCommandBuffer> batch=[queue commandBuffer];
        id<MTLComputeCommandEncoder> encoder=[batch computeCommandEncoder];
        if (!encoder) return fail("No command encoder");
        [encoder setComputePipelineState:pipeline];
        [encoder setTexture:video atIndex:0];
        [encoder setTexture:cues[layers.cue==3?1:0] atIndex:1];
        [encoder setTexture:output atIndex:2];
        [encoder setBytes:flags length:sizeof(flags) atIndex:0];
        [encoder dispatchThreads:MTLSizeMake(W,H,1) threadsPerThreadgroup:MTLSizeMake(16,16,1)];
        [encoder endEncoding];
        [batch commit];
        [batch waitUntilCompleted];
        if (batch.status!=MTLCommandBufferStatusCompleted) return fail("GPU failure",batch.error);
        // Readback is solely for the independent pixel test and local preview.
        if (CVPixelBufferLockBaseAddress(buffer,kCVPixelBufferLock_ReadOnly)!=kCVReturnSuccess)
            return fail("Cannot inspect reference");
        auto bytes=static_cast<const char *>(CVPixelBufferGetBaseAddress(buffer));
        for (unsigned y=0;y<H;++y)
            reference.write(bytes+y*CVPixelBufferGetBytesPerRow(buffer),W*4);
        CVPixelBufferUnlockBaseAddress(buffer,kCVPixelBufferLock_ReadOnly);
        [output getBytes:pixels.data() bytesPerRow:W*4 fromRegion:MTLRegionMake2D(0,0,W,H) mipmapLevel:0];
        std::cout.write(reinterpret_cast<const char *>(pixels.data()),pixels.size());
        if (!reference || !std::cout) return fail("Output failed");
        ++count;
    }
    Frame extra;
    extra.sample=[source copyNextSampleBuffer];
    if (!count || extra.sample || reader.status!=AVAssetReaderStatusCompleted)
        return fail("Video and timeline differ",reader.error);
    std::cerr << device.name.UTF8String << ": verified GPU completion for " << count << " frames\n";
    return 0;
}
int main(int argc,char **argv) {
    @autoreleasepool {
        if (argc!=4) return fail("Usage: metal-replay movie cues.rgba reference.bgra");
        return replay(argv);
    }
}
