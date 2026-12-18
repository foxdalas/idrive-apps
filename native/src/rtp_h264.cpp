#include "rtp_h264.h"

namespace dashboard {
namespace {
const uint8_t kIdr = 5, kStapA = 24, kFuA = 28;
const size_t kMaxFrame = 4u << 20;
}  // namespace

void RtpH264::push(const uint8_t *data, size_t size) {
    if (!data || size < 12 || (data[0] >> 6) != 2) return;
    if (payloadType_ < 96 || (data[1] & 127) != payloadType_) return;
    size_t head = 12 + 4u * (data[0] & 0x0f);
    if (data[0] & 0x10) {
        if (size < head + 4) return;
        head += 4 + 4u * ((data[head + 2] << 8) | data[head + 3]);
    }
    size_t end = size;
    if (data[0] & 0x20) {
        const size_t pad = data[size - 1];
        if (pad == 0 || pad > size) return;
        end -= pad;
    }
    if (head >= end) return;

    const uint32_t source = (uint32_t(data[8]) << 24) | (uint32_t(data[9]) << 16) |
                            (uint32_t(data[10]) << 8) | data[11];
    const uint16_t seq = static_cast<uint16_t>((data[2] << 8) | data[3]);
    const uint32_t timestamp = (uint32_t(data[4]) << 24) | (uint32_t(data[5]) << 16) | (uint32_t(data[6]) << 8) | data[7];
    bool gap = false;
    bool reset = started_ && source != source_;
    if (reset) ++changes_;  // Exclude sequence restarts within the same SSRC.
    if (started_ && !reset) {
        // RFC 3550 A.1 thresholds. We drop late packets rather than reorder them.
        const uint16_t delta = static_cast<uint16_t>(seq - next_ + 1);
        if (!delta || delta > 65536 - 100) return;
        if (delta >= 3000) {
            if (candidate_ != seq) {
                candidate_ = static_cast<uint16_t>(seq + 1);
                return;
            }
            reset = true;
        } else {
            gap = delta != 1;
            lost_ += delta - 1;
        }
    }
    candidate_ = 65536;
    if (reset) {
        ++epoch_;
        if (open_) {
            broken_ = true;
            finish();
        }
    }
    source_ = source;
    started_ = true;
    next_ = static_cast<uint16_t>(seq + 1);

    if (gap && open_) broken_ = true;
    if (open_ && timestamp != unit_.timestamp) finish();
    if (!open_) {
        open_ = true;
        unit_.timestamp = timestamp;
    }
    // The gap may have eaten the start of this frame as well as the end of the last one.
    if (gap) {
        broken_ = true;
        inFragment_ = false;
    }
    payload(data + head, end - head);
    if (data[1] & 0x80) finish();
}

void RtpH264::payload(const uint8_t *p, size_t n) {
    const uint8_t type = p[0] & 0x1f;
    if (p[0] & 0x80) broken_ = true;
    if (type != kFuA && inFragment_) {
        broken_ = true;
        inFragment_ = false;
    }
    if (type >= 1 && type <= 23) {
        startNal(p[0]);
        append(p + 1, n - 1);
    } else if (type == kStapA) {
        size_t at = 1;
        while (at + 2 <= n) {
            const size_t len = (size_t(p[at]) << 8) | p[at + 1];
            at += 2;
            if (len == 0 || len > n - at) {
                broken_ = true;
                return;
            }
            const unsigned inner = p[at] & 31;
            if ((p[at] & 0x80) || inner == 0 || inner > 23) broken_ = true;
            startNal(p[at]);
            append(p + at + 1, len - 1);
            at += len;
        }
        if (at == 1 || at != n) broken_ = true;
    } else if (type == kFuA && n >= 2) {
        const bool first = p[1] & 0x80, last = p[1] & 0x40;
        if (first == inFragment_) broken_ = true;  // a start inside a fragment, or a middle without a start
        const unsigned nal = p[1] & 31;
        const uint8_t header = (p[0] & 0xe0) | nal;
        if ((first && last) || !nal || nal > 23 || (!first && header != fragmentHeader_))
            broken_ = true;
        if (first) {
            fragmentHeader_ = header;
            startNal(header);
        }
        append(p + 2, n - 2);
        inFragment_ = !last;
    } else {
        broken_ = true;
    }
}

void RtpH264::startNal(uint8_t header) {
    const uint8_t start[] = {0, 0, 0, 1, header};
    append(start, sizeof start);
    switch (header & 31) {
        case 7: unit_.sps = true; break;
        case 8: unit_.pps = unit_.sps; break;
        case kIdr:
            if (!unit_.keyframe) unit_.restart = unit_.pps;
            unit_.keyframe = true;
            break;
    }
}

void RtpH264::append(const uint8_t *data, size_t n) {
    if (broken_) return;
    if (unit_.annexB.size() + n > kMaxFrame) {
        broken_ = true;
        return;
    }
    unit_.annexB.insert(unit_.annexB.end(), data, data + n);
}

void RtpH264::finish() {
    if (inFragment_) broken_ = true;
    if (broken_) ++damaged_;
    else if (!unit_.annexB.empty()) sink_(unit_);
    unit_.annexB.clear();
    unit_.keyframe = unit_.sps = unit_.pps = unit_.restart = false;
    open_ = broken_ = inFragment_ = false;
}

}  // namespace dashboard
