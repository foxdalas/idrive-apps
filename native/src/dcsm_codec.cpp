#include "dcsm_codec.h"

namespace dashboard {
namespace {

const size_t kRowBytes = 32;
const size_t kMaxRows = 1024;

template <typename T>
void put(Bytes *out, T value) {
    for (int shift = static_cast<int>(sizeof(T)) * 8 - 8; shift >= 0; shift -= 8)
        out->push_back(static_cast<uint8_t>(value >> shift));
}

template <typename T>
T take(const uint8_t **p) {
    T value = 0;
    for (size_t i = 0; i < sizeof(T); ++i) value = static_cast<T>((value << 8) | *(*p)++);
    return value;
}

}  // namespace

Bytes encodeContentRequest(uint64_t client, ContentId content) {
    Bytes out;
    put(&out, client);
    put(&out, content.scene);
    put(&out, content.tag);
    return out;
}

Bytes encodeMapRequest(uint64_t client, ContentId content, uint32_t contentClass, uint64_t slot) {
    Bytes out = encodeContentRequest(client, content);
    put(&out, contentClass);
    put(&out, slot);
    return out;
}

Bytes encodeHeartbeat(uint64_t client, uint32_t counter, uint64_t timestampNs) {
    Bytes out;
    put(&out, client);
    put(&out, counter);
    put(&out, timestampNs);
    return out;
}

bool decodeSlotList(const uint8_t *data, size_t size, std::vector<SlotRow> *rows) {
    if (!rows) return false;
    rows->clear();
    if (!data || size < 4) return false;
    const uint8_t *p = data;
    const size_t length = take<uint32_t>(&p);
    if (length != size - 4 || length % kRowBytes != 0 || length / kRowBytes > kMaxRows) return false;
    for (size_t i = 0; i < length / kRowBytes; ++i) {
        SlotRow row;
        row.slot = take<uint64_t>(&p);
        const uint32_t state = take<uint32_t>(&p);
        row.content.scene = take<uint64_t>(&p);
        row.content.tag = take<uint32_t>(&p);
        row.contentClass = take<uint32_t>(&p);
        const uint32_t map = take<uint32_t>(&p);
        if (state > 2 || map > 3) {
            rows->clear();
            return false;
        }
        row.state = static_cast<SlotState>(state);
        row.map = static_cast<MapStatus>(map);
        rows->push_back(row);
    }
    return true;
}

}  // namespace dashboard
