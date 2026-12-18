#pragma once
#include "view_policy.h"
#include <cstdint>

namespace dashboard {

// All timestamps are monotonic milliseconds on the same host clock.
// Surface identities refer to provider-owned textures; this layer never maps pixels.
struct Surface {
    uint64_t id = 0;
    uint64_t epoch = 0;
    uint64_t captured = 0;
    unsigned width = 0, height = 0;
};

struct Clearance {
    int x = 0, y = 0, width = 0, height = 0;
    bool routeClear = false;
    bool phoneCueAbsent = false;
    bool stockCueAbsent = false;
};

struct Ownership {
    uint64_t epoch = 0, sampled = 0;
    bool confirmed = false;    // permission and physical crop both observed
    CarState car;
    Clearance area;
};

struct Layers {
    uint64_t map = 0, cue = 0; // zero means remove that layer in the same transaction
    int cueX = 0, cueY = 0;
    uint64_t nextExpiry = 0;
};

struct Lifetimes {
    uint32_t map = 0, ownership = 0, cue = 0;
};

// Called again at expiry, on ownership changes and before each presentation.
// Use a new epoch on any connection, crop, or display ownership change.
Layers selectLayers(uint64_t now, const Lifetimes &limits, const Ownership &state,
                    const Surface &video, const Surface &cue);
}  // namespace dashboard
