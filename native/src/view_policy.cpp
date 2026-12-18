#include "view_policy.h"

namespace dashboard {

const float kAssistDim = 0.65f;

View chooseView(const CarState &car, AssistMode mode) {
    View view;
    if (car.slotLocked || car.bmwGuiding || !car.mapLive) return view;
    if (car.assistView && mode == AssistMode::Stock) return view;
    view.map = true;
    // BMW draws cruise control where our card would be.
    view.turnCard = car.phoneGuiding && !car.assistView;
    if (car.assistView && mode == AssistMode::Dim) view.dim = kAssistDim;
    return view;
}

}  // namespace dashboard
