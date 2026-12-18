// Messages of the cluster's display manager (SOME/IP service 0xB05F).
// Big-endian, no padding. Interface facts only; see docs/ARCHITECTURE.md.
#pragma once
#include <cstddef>
#include <cstdint>
#include <vector>

namespace dashboard {

using Bytes = std::vector<uint8_t>;

struct ContentId {
    uint64_t scene;
    uint32_t tag;
};

enum class MapStatus : uint32_t { Unmapped = 0, Foreground = 1, Background = 2, Invisible = 3 };
enum class SlotState : uint32_t { Disabled = 0, Available = 1, Occupied = 2 };

struct SlotRow {
    uint64_t slot;
    SlotState state;
    ContentId content;
    uint32_t contentClass;
    MapStatus map;
    bool onScreen() const {
        return state != SlotState::Disabled && content.scene != 0 &&
               (map == MapStatus::Foreground || map == MapStatus::Background);
    }
};

// Fetch, unfetch and unmap carry the same fields.
Bytes encodeContentRequest(uint64_t client, ContentId content);
Bytes encodeMapRequest(uint64_t client, ContentId content, uint32_t contentClass, uint64_t slot);
Bytes encodeHeartbeat(uint64_t client, uint32_t counter, uint64_t timestampNs);

// False, with rows empty, for a payload that is not exactly a valid slot list.
bool decodeSlotList(const uint8_t *data, size_t size, std::vector<SlotRow> *rows);

}  // namespace dashboard
