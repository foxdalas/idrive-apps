// SPDX-License-Identifier: GPL-3.0-or-later
/* The turn card: the next manoeuvre (an arrow, the distance to it and the
 * road it leads to) as a small RGBA picture drawn over the cluster map
 * (MapFeed::set_card), below the phone's own UI or over the top of it, as
 * turn_card_setting.h says.
 *
 * The top card adapts to the chosen text scale: an arrow on the left,
 * distance and up to two road lines on the right, and an optional arrival
 * row below a divider. It grows in height as the road wraps. Its displayed
 * width never exceeds kTurnCardMaxW. Below the position arrow it stays a
 * compact single line, to leave the phone's position marker visible. The
 * arrows are drawn as BMW's own are: a heavy white way to go, the roads not
 * taken grey, a right-hand kind the mirror of its left-hand one. The text
 * is antialiased Roboto (card_font.h), accents and all; a line that does
 * not fit ends in an ellipsis. */
#ifndef WOC_TURN_CARD_H
#define WOC_TURN_CARD_H

#include <stdint.h>
#include <map>
#include <string>
#include <vector>

namespace woc {

const unsigned kTurnCardW = 360, kTurnCardH = 56, kTurnCardCompactH = 34;
const unsigned kTurnCardMaxW = 450;
const unsigned kTurnCardTextureH = 110;
struct TurnCardSize {
    unsigned w, h;   // RGBA texture pixels, before the layer's percentage scale
    unsigned content_h;   // visible plate; the remaining rows are transparent
};
/* Where the card goes in the 1088x480 map, by its top-left corner: centred
 * on the part the cluster shows in full (x 306-782). On photos of a car's
 * cluster (iDrive 7, Google Maps over CarPlay, 2026-11-21) the map shows
 * from its top row down to about y 453 in the middle, the phone's position
 * arrow's circle spans about y 336-386 and the street name the phone writes
 * under it about y 389-415. Bottom is the compact card, between that name
 * and where the cluster's frame ends the map: a two-line card there (at
 * 392) covered the name, and at 344 the arrow. Top is near the map's top
 * edge: at the top of the phone's safe area (y 72) some 70 rows of map
 * showed above the card. */
const int kTurnCardX = 364, kTurnCardBottomY = 418, kTurnCardTopY = 16;

// RoadbookLaneGuiding on High3 has one widget per lane, indexed 0..6.
constexpr unsigned kMaxLaneCount = 7;

struct Lane {
    // Values of GuidingTypes.TurnDirection. NONE is not drawable.
    enum Direction { Straight = 1, Left = 2, SlightLeft = 3, HardLeft = 4, Right = 5,
                     SlightRight = 6, HardRight = 7, UTurnRight = 8, UTurnLeft = 9 };
    Direction direction;
    bool highlighted;
    std::vector<Direction> alternatives = {};
    bool operator==(const Lane &o) const
    {
        return direction == o.direction && highlighted == o.highlighted && alternatives == o.alternatives;
    }
};

struct Maneuver {
    enum Kind {
        None,   /* no manoeuvre: no card */
        Straight,
        SlightLeft,
        Left,
        SharpLeft,
        SlightRight,
        Right,
        SharpRight,
        UTurn,        /* back over the left, as where traffic keeps right */
        UTurnRight,   /* back over the right, as where traffic keeps left */
        KeepLeft,     /* a fork's left branch, the right one grey */
        KeepRight,
        ExitLeft,     /* off a motorway to the left, the motorway grey */
        ExitRight,
        Roundabout,   /* the ring, and its exit at exit_deg */
        Arrive,       /* the destination: a flag */
        ArriveLeft,   /* the destination on the left of the road */
        ArriveRight,
        Other,  /* a manoeuvre whose arrow is not known (route_box.h): a plain mark */
    };
    Kind kind = None;
    // A close second turn, with the distance from the first turn.
    Kind following = None;
    std::string following_distance, following_road;
    /* Roundabout or detailed fork: where its exit leads, in degrees clockwise from straight
     * ahead (-90 left, 0 straight on, 90 right, 180 back) */
    int exit_deg = 0;
    unsigned exit_number = 0;   /* 1..19, zero when unknown or turning back */
    bool clockwise = false;   /* roundabout in left-hand traffic */
    std::vector<int16_t> other_angles;   /* bearings of unselected roads at a fork or roundabout */
    std::vector<Lane> lanes;   /* left to right, an entire row or none */
    std::vector<Lane> next_lanes;  // only with a verified close following turn
    std::string distance;   /* as shown: "200 m" */
    std::string road;       /* the road after the manoeuvre, or its description */
    std::string arrival;    /* the destination time in iDrive's format, "14:01" or "2:01 PM"; "" none */
    std::string trip_distance;   /* to the destination, never to the next turn */
    std::string remaining;  /* the time left to it, "12 min", "1 h 05"; only with arrival */

    // A short CarPlay handoff can keep an already visible trip strip.
    bool trip_only() const { return kind == None && !arrival.empty(); }
    bool has_lanes() const { return lanes.size() >= 2 && lanes.size() <= kMaxLaneCount; }

    bool operator==(const Maneuver &o) const
    {
        return kind == o.kind && exit_deg == o.exit_deg && exit_number == o.exit_number &&
               distance == o.distance && road == o.road &&
               arrival == o.arrival && remaining == o.remaining && trip_distance == o.trip_distance &&
               clockwise == o.clockwise &&
               other_angles == o.other_angles && lanes == o.lanes && next_lanes == o.next_lanes &&
               following == o.following && following_distance == o.following_distance &&
               following_road == o.following_road;
    }
    bool operator!=(const Maneuver &o) const { return !(*this == o); }
};

/* The kind by its name on the control socket ("straight", "slight_left",
 * "left", "sharp_left", "slight_right", "right", "sharp_right", "uturn",
 * "uturn_right", "keep_left", "keep_right", "exit_left", "exit_right",
 * "roundabout", "arrive", "arrive_left", "arrive_right", "other", "none");
 * false for another name. */
bool maneuver_kind(const std::string &name, Maneuver::Kind *out);
bool maneuver_from_command(const std::map<std::string, std::string> &msg, Maneuver *out);

// Transparent native-size image for the 030 HUD. No map, trip or plate.
// Crop the transparent 800x240 sHUD viewport to its guidance area.
// Centre the viewport vertically on the 800x480 target without resampling.
// Keep the full label and the complete lane row inside the central 85% of
// the high target, with their own anchors. Both images have clear padding.
const unsigned kHudGuideX = 432, kHudLanesX = 460, kHudGuideY = 100;
const unsigned kHudPivotX = 17, kHudPivotY = 15;
const unsigned kHudGuideW = 320, kHudGuideH = 140;
const unsigned kHudGuideSplit = 96;  // clear gap before the independent lane row
class HudArt;
void render_hud_guide(const Maneuver &m, std::vector<uint8_t> *rgba, const HudArt *art = nullptr);

// Only the neutral position cue and its horizon. Speed, signs and
// assistance belong to the instrument cluster.
// The High3 desktop scene's ECE sign starts at y=286 in an 800x480
// overlay. Keep even the faint tail of the horizon above it.
const unsigned kHudMarkerY = 204, kHudMarkerW = 800, kHudMarkerH = 72;
void render_hud_marker(std::vector<uint8_t> *rgba, const HudArt *art = nullptr);

const unsigned kClockW = 450, kClockH = 42;
void render_trip_bar(const Maneuver &m, std::vector<uint8_t> *rgba, bool large = false);

/* Returns the RGBA texture size and the visible plate's height. Top textures
 * keep 110 rows, transparently padded, to update text without a new layer.
 * The layer applies size_pct (75–150,
 * default 100). Above 125%, reduce the texture width and reflow the text
 * so the scaled card stays within 450 px. Coordinates refer to the final
 * cluster map texture, never the phone stream's resolution (PR #393). */
TurnCardSize render_turn_card(const Maneuver &m, std::vector<uint8_t> *rgba, bool compact = false,
                              unsigned size_pct = 100);

}  // namespace woc

#endif
