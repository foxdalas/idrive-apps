#include <metal_stdlib>
using namespace metal;

// All coordinates are in the Dashboard map plane. Inputs are straight alpha.
kernel void composite(texture2d<float, access::read> video [[texture(0)]],
                      texture2d<float, access::read> cue [[texture(1)]],
                      texture2d<float, access::write> output [[texture(2)]],
                      constant uint4 &layers [[buffer(0)]],
                      uint2 p [[thread_position_in_grid]]) {
    if (p.x >= output.get_width() || p.y >= output.get_height()) return;
    if (!layers.x) {
        output.write(float4(0), p);
        return;
    }
    float3 rgb = video.read(p).rgb;
    const uint2 origin = layers.zw;
    if (layers.y && all(p >= origin)) {
        const uint2 q = p - origin;
        if (q.x < cue.get_width() && q.y < cue.get_height()) {
            float4 ink = cue.read(q);
            rgb = mix(rgb, ink.rgb, ink.a);
        }
    }
    output.write(float4(rgb, 1), p);
}
