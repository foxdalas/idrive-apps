// One line per simulated display transaction. No BMW libraries or display access.
#include "../../native/src/presentation.h"
#include <iostream>

int main() {
    dashboard::Ownership state;
    auto &car = state.car;
    auto &area = state.area;
    uint64_t revision, stamp;
    while (std::cin >> revision >> stamp >> state.epoch >> state.confirmed
           >> car.fresh >> car.slotLocked >> car.bmwGuiding >> car.mapLive
           >> car.assistView >> car.phoneGuiding >> car.cueAllowed
           >> area.routeClear >> area.phoneCueAbsent >> area.stockCueAbsent
           >> area.x >> area.y >> area.width >> area.height) {
        state.sampled = stamp;
        const dashboard::Surface video{1,state.epoch,stamp,1088,480};
        const dashboard::Surface cue{2,state.epoch,stamp,460,96};
        const auto layers = dashboard::selectLayers(stamp, {650,650,650}, state, video, cue);
        std::cout << revision << ' ' << layers.map << ' ' << layers.cue << ' '
                  << layers.cueX << ' ' << layers.cueY << ' ' << layers.nextExpiry << std::endl;
    }
    return std::cin.eof() ? 0 : 1;
}
