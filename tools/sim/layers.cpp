// One line per simulated display transaction. No BMW libraries or display access.
#include "../../native/src/presentation.h"
#include <iostream>

int main() {
    dashboard::Ownership state;
    auto &car = state.car;
    auto &area = state.area;
    uint64_t revision, stamp, now;
    uint32_t cueLife, laneLife;
    bool lanes;
    while (std::cin >> revision >> stamp >> now >> cueLife >> laneLife >> lanes >> state.epoch >> state.confirmed
           >> car.fresh >> car.slotLocked >> car.bmwGuiding >> car.mapLive
           >> car.assistView >> car.phoneGuiding >> car.cueAllowed
           >> area.routeClear >> area.phoneCueAbsent >> area.stockCueAbsent
           >> area.x >> area.y >> area.width >> area.height) {
        state.sampled = stamp;
        const dashboard::Surface video{1,state.epoch,stamp,1088,480};
        const dashboard::Surface cue{2,state.epoch,stamp,460,96};
        auto layers = dashboard::selectLayers(now, {650,650,cueLife}, state, video, cue);
        const auto mapExpiry = layers.map ? stamp + 650 : 0;
        const auto cueExpiry = layers.cue ? layers.nextExpiry : 0;
        // Lane artwork is baked into this cue. Retire that texture at lane expiry.
        if (layers.cue && lanes) {
            if (now - stamp >= laneLife) layers.cue = 0;
            else if (stamp + laneLife < layers.nextExpiry) layers.nextExpiry = stamp + laneLife;
        }
        std::cout << revision << ' ' << layers.map << ' ' << layers.cue << ' '
                  << layers.cueX << ' ' << layers.cueY << ' ' << layers.nextExpiry
                  << ' ' << mapExpiry << ' ' << cueExpiry << std::endl;
    }
    return std::cin.eof() ? 0 : 1;
}
