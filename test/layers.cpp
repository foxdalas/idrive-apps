#include "../native/src/presentation.h"
#include <iostream>
#include <string>

int main(int argc, char **argv) {
    dashboard::Ownership state;
    state.epoch = 1;
    state.confirmed = true;
    state.car.fresh = state.car.mapLive = state.car.phoneGuiding = state.car.cueAllowed = true;
    state.area = {0, 40, 1088, 440, true, true, true};
    dashboard::Surface video{1,1,0,1088,480}, arrow{2,1,0,460,96};
    if (argc == 2 && std::string(argv[1]) == "--geometry") {
        auto &a = state.area;
        while (std::cin >> a.x >> a.y >> a.width >> a.height >> arrow.width >> arrow.height) {
            const auto view = dashboard::selectLayers(0, {300,300,550}, state, video, arrow);
            std::cout << view.map << ' ' << view.cue << ' ' << view.cueX << ' ' << view.cueY << '\n';
        }
        return std::cin.eof() ? 0 : 1;
    }
    // One static cue, continuously refreshed video and an intervening takeover.
    for (unsigned i=0; i<8; ++i) {
        video.captured = state.sampled = i*200;
        state.car.assistView = i == 2;
        state.car.slotLocked = i == 6;
        state.area.stockCueAbsent = i != 5;
        if (i == 4) arrow.captured = state.sampled;
        const auto layers = dashboard::selectLayers(state.sampled, {300,300,550}, state, video, arrow);
        std::cout << layers.map << ' ' << layers.cue << ' ' << layers.cueX << ' ' << layers.cueY << '\n';
    }
}
