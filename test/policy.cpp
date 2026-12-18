#include "../native/src/view_policy.h"
#include <iostream>

int main() {
    for (unsigned i = 0; i < 32; ++i) {
        dashboard::CarState car;
        car.mapLive = i & 1;
        car.phoneGuiding = i & 2;
        car.bmwGuiding = i & 4;
        car.assistView = i & 8;
        car.slotLocked = i & 16;
        const auto v = dashboard::chooseView(car, dashboard::AssistMode::Stock);
        std::cout << (v.turnCard ? 'T' : v.map ? 'M' : '-');
    }
}
