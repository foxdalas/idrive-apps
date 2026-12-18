// Decides what we show on the cluster. BMW's gauges, cruise control and warnings always win.
#pragma once

namespace dashboard {

// Legacy preferences all yield to assistance until hardware coexistence is verified.
enum class AssistMode { Stock, Dim, Full };

struct CarState {
    bool fresh = false;         // confirmed current cluster state, including all ownership flags
    bool cueAllowed = false;    // current maneuver and verified clearance from both producers
    bool mapLive = false;        // the phone is sending its map
    bool phoneGuiding = false;   // ... and guides a route
    bool bmwGuiding = false;     // BMW navigation guides its own route
    bool assistView = false;     // BMW's cruise control / Driving Assistant view is on screen
    bool slotLocked = false;     // the cluster took the area for a warning
};

struct View {
    bool map = false;
    bool turnCard = false;
    float dim = 0;               // 0 clear to 1 black, under BMW's assistance view
};

View chooseView(const CarState &car, AssistMode mode);

}  // namespace dashboard
