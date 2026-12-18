#include "../native/src/view_policy.h"
#include <iostream>

int main() {
    for (const auto mode : {dashboard::AssistMode::Stock, dashboard::AssistMode::Dim, dashboard::AssistMode::Full}) {
        for (unsigned i = 0; i < 128; ++i) {
            dashboard::CarState car;
            car.fresh = i & 32;
            car.cueAllowed = i & 64;
            car.mapLive = i & 1;
            car.phoneGuiding = i & 2;
            car.bmwGuiding = i & 4;
            car.assistView = i & 8;
            car.slotLocked = i & 16;
            const auto v = dashboard::chooseView(car, mode);
            std::cout << (v.turnCard ? 'T' : v.map ? 'M' : '-');
        }
    }
}
