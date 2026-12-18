// One ordered, trusted H.264 RTP track with RFC 4571 framing. No sockets.
#include "../native/src/rtp_h264.h"
#include <iostream>
#include <memory>
#include <string>

int main(int argc, char **argv) {
    // Opt-in recording profile. Group by timestamp and discard the open final group.
    const bool timestampMode = argc == 2 && std::string(argv[1]) == "--le32-timestamps";
    if (argc != 1 && !timestampMode) return 1;
    using Receiver = dashboard::RtpH264;
    std::unique_ptr<Receiver> rx;
    uint32_t source = 0;
    int payloadType = -1;
    bool ready = false, complete = false;
    size_t frames = 0, restarts = 0, changes = 0;
    uint64_t lost = 0, damaged = 0, epoch = 0;
    auto sync = [&] {
        if (rx->sourceEpoch() != epoch || rx->lostPackets() != lost || rx->damagedFrames() != damaged) ready = false;
        epoch = rx->sourceEpoch();
        lost = rx->lostPackets();
        damaged = rx->damagedFrames();
    };
    auto emit = [&](const Receiver::AccessUnit &unit) {
        sync();
        if (!ready && unit.restart) {
            ready = true;
            ++restarts;
        }
        if (!ready) return;
        ++frames;
        std::cout.write(reinterpret_cast<const char *>(unit.annexB.data()), unit.annexB.size());
    };
    while (true) {
        const int hi = std::cin.get();
        if (hi < 0 && std::cin.eof()) break;
        const int lo = std::cin.get();
        if (hi < 0 || lo < 0) return 1;
        size_t size = hi * 256 + lo;
        if (timestampMode) {
            if (std::cin.get() != 0 || std::cin.get() != 0) return 1;
            size = hi + lo * 256;
        }
        if (!size) continue;
        std::vector<uint8_t> p(size);
        if (!std::cin.read(reinterpret_cast<char *>(p.data()), size) || size <= 12 ||
            p[0] >> 6 != 2 || (p[1] & 127) < 96) return 1;
        const uint32_t id = uint32_t(p[8]) << 24 | uint32_t(p[9]) << 16 | p[10] << 8 | p[11];
        if (!rx || id != source) {
            if (rx) ++changes;
            rx.reset(new Receiver(emit, p[1] & 127));
            source = id;
            payloadType = p[1] & 127;
            ready = false;
            epoch = lost = damaged = 0;
        }
        if ((p[1] & 127) != payloadType) return 1;
        const size_t before = frames;
        if (timestampMode) p[1] &= 127;
        rx->push(p.data(), size);
        sync();
        complete = (p[1] & 128) && frames > before && ready;
    }
    std::cerr << "frames=" << frames << " restarts=" << restarts << " ssrc_changes=" << changes << '\n';
    if (!std::cout.flush()) return 1;
    return complete ? 0 : 2;
}
