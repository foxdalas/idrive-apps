#include "presentation.h"
#include <algorithm>
#include <limits>

namespace dashboard {
namespace {
constexpr int cueX = 314, cueY = 58, cueWidth = 460, cueHeight = 96, gap = 16;

uint64_t deadline(uint64_t now, uint64_t stamp, uint32_t lifetime) {
    if (stamp > now || now - stamp >= lifetime ||
        std::numeric_limits<uint64_t>::max() - stamp < lifetime) return 0;
    return stamp + lifetime;
}

bool clear(const Clearance &a) {
    if (!a.routeClear || !a.phoneCueAbsent || !a.stockCueAbsent) return false;
    if (a.x < 0 || a.x > cueX - gap || a.y < 0 || a.y > cueY - gap) return false;
    return a.width >= cueX + cueWidth + gap - a.x && a.width <= 1088 - a.x &&
           a.height >= cueY + cueHeight + gap - a.y && a.height <= 480 - a.y;
}
}  // namespace

Layers selectLayers(uint64_t now, const Lifetimes &limits, const Ownership &state,
                    const Surface &video, const Surface &cue) {
    Layers result;
    if (!state.confirmed || !state.epoch || video.epoch != state.epoch || !video.id ||
        video.width != 1088 || video.height != 480) return result;
    const auto view = chooseView(state.car, AssistMode::Stock);
    const auto until = std::min(deadline(now, state.sampled, limits.ownership),
                                deadline(now, video.captured, limits.map));
    if (!until || !view.map) return result;
    result.map = video.id;
    result.nextExpiry = until;
    const auto cueUntil = deadline(now, cue.captured, limits.cue);
    if (!cueUntil || !view.turnCard || !clear(state.area) || !cue.id || cue.id == video.id ||
        cue.epoch != state.epoch || cue.width != cueWidth || cue.height != cueHeight) return result;
    result.cue = cue.id;
    result.cueX = cueX;
    result.cueY = cueY;
    result.nextExpiry = std::min(until, cueUntil);
    return result;
}
}  // namespace dashboard
