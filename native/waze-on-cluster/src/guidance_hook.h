// SPDX-License-Identifier: GPL-3.0-or-later
/* The phone's own route guidance, as libwocpatch's hooks in carplay and
 * aapd send it (preload/wocpatch.c, "The phone's guidance"): one datagram
 * each time the phone's navigation passes it on, decoded here into the turn
 * card's manoeuvres. guidance_link.h receives the datagrams.
 *
 * A datagram is "WOCG", version 1, its kind, two bytes 0, then, little-
 * endian (a string a u16 length and its bytes):
 *
 *   1  CarPlay's RouteGuidanceUpdate (iAP2): u16 which fields came (bit 0
 *      routeGuidanceState, 1 maneuverState, 2 distanceToNextManeuver, 3 its
 *      display string, 4 its units, 5 currentRoadName, 6
 *      routeGuidanceManeuverCount, 7 routeGuidanceManeuverCurrentList), u8
 *      the state, u8 maneuverState, u32 the distance in metres, u8 the
 *      units, u16 the count, string the distance as shown, string the road,
 *      u16 n and n u16 indices of the current list.
 *   2  CarPlay's RouteGuidanceManeuverInformation: u16 which fields came
 *      (bit 0 maneuverType, 1 afterManeuverRoadName, 2 maneuverDescription,
 *      3 distanceBetweenManeuver, 4 its display string, 5 its units, 6
 *      drivingSide, 7 junctionType, 8 junctionElementExitAngle), u16 its
 *      index, u8 the type, u8 drivingSide, u8 junctionType, s16 the exit angle, u32 the distance, u8 the units,
 *      strings the distance as shown, the road and the description, u8 n
 *      and n s16 junction angles.
 *   3  A ProjectedModeGuiding (0xFB35) request aapd sends: u16 its method
 *      (9 setGuidanceState, 11 addEventsOnRoute, 13 updateEventsOnRoute), u8
 *      the interface's major version, u8 0, u32 the payload's length and
 *      the payload as vsomeip sends it.
 *
 * CarPlay's manoeuvres are the current list's, in order, each from its
 * RouteGuidanceManeuverInformation; the first one's distance is the
 * update's distance to the next manoeuvre, each later one's its distance
 * from the one before. Android Auto's are the events of the last
 * addEventsOnRoute or updateEventsOnRoute (route_box.h), each with its own
 * distance; setGuidanceState inactive (0) empties them. */
#ifndef WOC_GUIDANCE_HOOK_H
#define WOC_GUIDANCE_HOOK_H

#include <stddef.h>
#include <stdint.h>

#include <map>
#include <string>
#include <vector>

#include "lane_guidance.h"

namespace woc {

const int kHookCarPlayUpdate = 1, kHookCarPlayManeuver = 2, kHookSomeip = 3;

struct CarPlayUpdate {
    uint16_t fields = 0;
    uint8_t state = 0;            /* routeGuidanceState: 0 no route, 1 set, 2 arrived, 3 loading, 4 locating, 5 rerouting, 6 proceed to route */
    uint8_t maneuver_state = 0;
    uint32_t distance = 0;        /* metres to the next manoeuvre */
    uint8_t units = 0;            /* 0 km, 1 miles, 2 m, 3 yards, 4 feet */
    uint16_t count = 0;
    std::string distance_text;    /* as the phone shows it: "300", "1.5" */
    std::string road;
    std::vector<uint16_t> list;   /* the current list's indices */
};

struct CarPlayManeuver {
    uint16_t fields = 0;
    uint16_t index = 0;
    uint8_t type = 0;             /* iAP2 ManeuverType */
    uint8_t side = 0;             /* drivingSide: 0 traffic keeps right, 1 left */
    uint8_t junction = 0;         /* junctionType: 0 intersection, 1 roundabout */
    int16_t exit_angle = 0;       /* degrees from straight ahead, the right positive */
    uint32_t distance = 0;
    uint8_t units = 0;
    std::string distance_text, road, description;
    std::vector<int16_t> angles;
};

struct SomeipCall {
    uint16_t method = 0;
    uint8_t version = 0;
    std::vector<uint8_t> payload;
};

/* One datagram; false (and the kind 0) for one that is not a version 1
 * datagram of a known kind laid out whole. */
bool decode_hook(const uint8_t *p, size_t n, int *kind, CarPlayUpdate *u, CarPlayManeuver *m, SomeipCall *c);

/* CarPlay's manoeuvre as the card draws it, the way carplay converts it for
 * BMW's navigation; Maneuver::Other where the card has no arrow for it. */
Maneuver carplay_maneuver(const CarPlayManeuver &m);
/* A distance as the card shows it: "300 m", "1.5 km"; "" for a blank one. */
std::string carplay_distance(const std::string &text, uint8_t units);

// Do not insert a BMW instruction into a short break between CarPlay
// updates. Never replay a previous arrow. Startup, a provider change
// and process exit must still allow the normal fallback immediately.
class RouteBoxDelay {
public:
    bool waiting(int provider, bool carplay_active, int pid, int64_t now)
    {
        if (provider != 1 || pid <= 0) {
            reset();
            return false;
        }
        if (carplay_active) {
            armed_ = true;
            since_ = -1;
            return false;
        }
        if (!armed_)
            return false;
        if (since_ < 0)
            since_ = now;
        return now - since_ < 200;
    }
    void reset() { armed_ = false; since_ = -1; }
private:
    bool armed_ = false;
    int64_t since_ = -1;
};

/* What the hooks said, each phone's on its own. */
class PhoneGuidance {
public:
    enum Source { CarPlay = 0, AndroidAuto = 1 };

    /* A datagram from the process pid at now (ms); false if it was not one. */
    bool on_datagram(const uint8_t *p, size_t n, int pid, int64_t now);
    /* The process that sent a source's last datagram is gone: it says
     * nothing from now on. */
    void gone(Source s)
    {
        src_[s] = State();
        if (s == CarPlay) {
            reset_lanes();
            update_ = CarPlayUpdate();
            reset_descriptions();
        }
    }

    /* Whether a source speaks for the card: its process sent a datagram
     * and said a route is set (CarPlay's routeGuidanceState neither no
     * route nor arrived; Android Auto: a list of events since its
     * guidance state was last inactive). */
    bool active(Source s) const { return src_[s].pid > 0 && src_[s].guiding; }
    int pid(Source s) const { return src_[s].pid; }
    /* The source whose manoeuvre the card shows for guidingProvider
     * provider: 1 CarPlay's, 2 Android Auto's, each only while it is
     * active. -1: none (any other provider, or not known), the card falls
     * back to the navigation's route box. */
    int pick(int provider) const;
    int carplay_step() const { return update_.list.empty() ? -1 : int(update_.list.front()); }
    /* The route of provider's phone for other apps (route_share.h, README.md
     * "The phone's next manoeuvres"): the fields of its line, without names;
     * "" with none. CarPlay's only: Android Auto's distances and roundabouts
     * are those BMW's navigation passes on already. */
    std::string route(int provider) const;
    /* The next CarPlay manoeuvre for the log, numbers only; "" with none or
     * before it is described. */
    std::string step_log() const;
    int carplay_state() const { return (update_.fields & 1) ? update_.state : -1; }
    // A row belongs only to the currently active CarPlay instruction.
    void set_lanes(const std::vector<Lane> &row, int64_t now, uint64_t id = 0,
                   bool bind_turn = false, const std::vector<Lane> &next = {}, double gap = 0);
    void clear_lanes() { lanes_.retire(); pending_ = {}; next_lanes_.clear(); }
    // A retired event belongs to a single provider session. A new
    // CarPlay process can reuse its UID, including on the same road.
    void reset_lanes() { lanes_ = {}; pending_ = {}; next_lanes_.clear(); }
    const std::vector<Lane> &next_lanes() const { return next_lanes_; }
    const char *lane_reason(int64_t now) const { return lanes_.reason(now); }
    const std::vector<Lane> &lanes(int64_t now);
    /* A source's manoeuvres, the next first (none while it guides nowhere). */
    const std::vector<Maneuver> &list(Source s) const { return src_[s].list; }

private:
    struct State {
        int pid = 0;
        bool guiding = false;
        std::vector<Maneuver> list;
    };
    void rebuild_carplay();
    void reset_descriptions() { maneuvers_.clear(); order_.clear(); }
    std::vector<uint16_t> order_;

    State src_[2];
    LaneHistory lanes_;
    // Only buffer while the current index is known but its description
    // has not arrived. Any turn boundary discards the pending event.
    LaneRows pending_;
    int64_t pending_ms_ = 0;
    std::vector<Lane> next_lanes_;
    CarPlayUpdate update_;
    std::map<uint16_t, CarPlayManeuver> maneuvers_;
};

}  // namespace woc

#endif
