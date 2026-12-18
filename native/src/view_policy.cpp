#include "view_policy.h"

namespace dashboard {

View chooseView(const CarState &car, AssistMode) {
    View view;
    if (!car.fresh || car.slotLocked || car.bmwGuiding || !car.mapLive || car.assistView)
        return view;
    view.map = true;
    view.turnCard = car.phoneGuiding && car.cueAllowed;
    return view;
}

}  // namespace dashboard
