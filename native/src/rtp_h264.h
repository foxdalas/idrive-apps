// RTP (RFC 3550) carrying H.264 (RFC 6184, packetization modes 0 and 1) to Annex B access units.
#pragma once
#include <cstddef>
#include <cstdint>
#include <functional>
#include <vector>
#include <utility>

namespace dashboard {

class RtpH264 {
public:
    struct AccessUnit {
        std::vector<uint8_t> annexB;
        uint32_t timestamp;
        bool keyframe;
        bool sps = false, pps = false;
        bool restart = false;  // In-band SPS, PPS and IDR in order. Decoder validates contents.
    };
    using Sink = std::function<void(const AccessUnit &)>;

    explicit RtpH264(Sink sink, uint8_t payloadType = 96)
        : sink_(std::move(sink)), payloadType_(payloadType) {}

    // One ordered dynamic H.264 track. A new SSRC starts a new sequence space.
    // Recreate the receiver on a connection restart with a reused SSRC.
    void push(const uint8_t *data, size_t size);

    uint64_t sourceEpoch() const { return epoch_; }
    uint64_t sourceChanges() const { return changes_; }
    uint64_t lostPackets() const { return lost_; }
    uint64_t damagedFrames() const { return damaged_; }

private:
    void payload(const uint8_t *p, size_t n);
    void append(const uint8_t *nal, size_t n);
    void startNal(uint8_t header);
    void finish();

    Sink sink_;
    const uint8_t payloadType_;
    uint32_t source_ = 0;
    AccessUnit unit_{{}, 0, false};
    bool started_ = false;
    bool open_ = false;       // packets of the current frame were seen
    bool broken_ = false;     // the current frame is incomplete
    bool inFragment_ = false;
    uint8_t fragmentHeader_ = 0;
    uint16_t next_ = 0;
    uint32_t candidate_ = 65536;  // outside the sequence space
    uint64_t epoch_ = 0, changes_ = 0;
    uint64_t lost_ = 0, damaged_ = 0;
};

}  // namespace dashboard
