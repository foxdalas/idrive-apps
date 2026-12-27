// SPDX-License-Identifier: GPL-3.0-or-later
#include "guidance_hook.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>

#include "route_box.h"
#include "lane_guidance.h"

namespace woc {

namespace {

/* At most this many CarPlay manoeuvres kept by index, and in a list. */
const size_t kMaxManeuvers = 256, kMaxList = 64;
static_assert(kMaxList < kMaxManeuvers, "cache eviction needs a non-active description");

struct Reader {
    const uint8_t *p;
    size_t n, at;
    bool bad;

    bool take(size_t k) { if (bad || k > n - at) { bad = true; return false; } return true; }
    uint8_t u8() { if (!take(1)) return 0; return p[at++]; }
    uint16_t u16() { if (!take(2)) return 0; uint16_t v = (uint16_t)(p[at] | p[at + 1] << 8); at += 2; return v; }
    uint32_t u32()
    {
        if (!take(4))
            return 0;
        uint32_t v = (uint32_t)p[at] | (uint32_t)p[at + 1] << 8 | (uint32_t)p[at + 2] << 16 | (uint32_t)p[at + 3] << 24;
        at += 4;
        return v;
    }
    std::string str()
    {
        const uint16_t k = u16();
        if (k > 255 || !take(k))
            return bad = true, std::string();
        std::string s(reinterpret_cast<const char *>(p + at), k);
        at += k;
        return s;
    }
};

uint32_t be32(const uint8_t *p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | (uint32_t)p[3]; }

bool blank(const std::string &s) { return s.find_first_not_of(' ') == std::string::npos; }

/* iAP2 ManeuverType */
enum {
    kNoTurn = 0, kLeft = 1, kRight = 2, kStraight = 3, kUTurn = 4, kFollowRoad = 5, kEnterRoundabout = 6,
    kExitRoundabout = 7, kOffRamp = 8, kOnRamp = 9, kArriveEndOfNavigation = 10, kStartRoute = 11,
    kArrive = 12, kKeepLeft = 13, kKeepRight = 14, kEnterFerry = 15, kExitFerry = 16, kChangeFerry = 17,
    kStartRouteWithUTurn = 18, kUTurnAtRoundabout = 19, kLeftAtEnd = 20, kRightAtEnd = 21, kOffRampLeft = 22,
    kOffRampRight = 23, kArriveLeft = 24, kArriveRight = 25, kUTurnWhenPossible = 26, kArriveEndOfDirections = 27,
    kRoundaboutExit1 = 28, kRoundaboutExit19 = 46, kSharpLeft = 47, kSharpRight = 48, kSlightLeft = 49,
    kSlightRight = 50, kChangeHighway = 51, kChangeHighwayLeft = 52, kChangeHighwayRight = 53,
};

const uint16_t kHasType = 1, kHasRoad = 2, kHasDescription = 4, kHasDistance = 8, kHasDistanceText = 16, kHasUnits = 32, kHasSide = 64,
               kHasJunction = 128, kHasExitAngle = 256;
const uint16_t kUpdateState = 1, kUpdateDistance = 4, kUpdateDistanceText = 8, kUpdateUnits = 16, kUpdateCount = 64, kUpdateList = 128;

/* Signed or clockwise from straight ahead. */
int signed_angle(int degrees)
{
    int a = degrees % 360;
    return a > 180 ? a - 360 : a <= -180 ? a + 360 : a;
}

/* Leave space for the approach and arrowhead. If the set is too dense
 * or inconsistent, show just the ring and the chosen exit. */
void roundabout_roads(const CarPlayManeuver &c, Maneuver *m)
{
    if (!(c.fields & kHasJunction) || c.junction != 1 || c.angles.empty() || c.angles.size() > 5 ||
        std::abs(m->exit_deg) > 135)
        return;
    auto roads = c.angles;
    for (int16_t &a : roads) {
        if (a < -180 || a > 360)
            return;
        a = signed_angle(a);
        if (std::abs(a) > 145 || std::abs(a - m->exit_deg) < 45)
            return;
    }
    std::sort(roads.begin(), roads.end());
    for (size_t i = 1; i < roads.size(); ++i)
        if (roads[i] - roads[i - 1] < 30)
            return;
    m->other_angles = roads;
}

/* The phone lists the other roads separately from the exit. Only refine
 * a fork when the selected road is on the indicated edge of the junction.
 * Leave ordinary two-way forks and crowded junctions to the standard icon. */
void fork_geometry(const CarPlayManeuver &c, Maneuver *m)
{
    const bool left = m->kind == Maneuver::KeepLeft || m->kind == Maneuver::ExitLeft;
    const bool right = m->kind == Maneuver::KeepRight || m->kind == Maneuver::ExitRight;
    if ((!left && !right) || !(c.fields & kHasJunction) || c.junction != 0 || !(c.fields & kHasExitAngle) ||
        c.angles.size() < 2 || c.angles.size() > 3)
        return;
    const int exit = c.exit_angle;
    if ((left && exit >= 0) || (right && exit <= 0) || std::abs(exit) > 90)
        return;
    auto roads = c.angles;
    std::sort(roads.begin(), roads.end());
    // At 48 px the arrowhead needs more clearance than the grey spokes.
    if (roads.front() < -90 || roads.back() > 90 ||
        (left ? roads.front() - exit : exit - roads.back()) < 40)
        return;
    for (size_t i = 1; i < roads.size(); ++i)
        if (roads[i] - roads[i - 1] < 25)
            return;
    m->exit_deg = exit;
    m->other_angles = roads;
}

}  // namespace

bool decode_hook(const uint8_t *p, size_t n, int *kind, CarPlayUpdate *u, CarPlayManeuver *m, SomeipCall *c)
{
    *kind = 0;
    if (!p || n < 8 || std::memcmp(p, "WOCG", 4) != 0 || p[4] != 1 || p[6] || p[7])
        return false;
    Reader r{p, n, 8, false};
    const int k = p[5];
    if (k == kHookCarPlayUpdate) {
        CarPlayUpdate v;
        v.fields = r.u16();
        v.state = r.u8();
        v.maneuver_state = r.u8();
        v.distance = r.u32();
        v.units = r.u8();
        v.count = r.u16();
        v.distance_text = r.str();
        v.road = r.str();
        const uint16_t len = r.u16();
        if (len > kMaxList)
            return false;
        for (uint16_t i = 0; i < len && !r.bad; i++)
            v.list.push_back(r.u16());
        if (r.bad || r.at != n)
            return false;
        *u = v;
    } else if (k == kHookCarPlayManeuver) {
        CarPlayManeuver v;
        v.fields = r.u16();
        v.index = r.u16();
        v.type = r.u8();
        v.side = r.u8();
        v.junction = r.u8();
        v.exit_angle = (int16_t)r.u16();
        v.distance = r.u32();
        v.units = r.u8();
        v.distance_text = r.str();
        v.road = r.str();
        v.description = r.str();
        const uint8_t len = r.u8();
        if (len > 16)
            return false;
        for (uint8_t i = 0; i < len && !r.bad; i++)
            v.angles.push_back((int16_t)r.u16());
        if (r.bad || r.at != n)
            return false;
        *m = v;
    } else if (k == kHookSomeip) {
        SomeipCall v;
        v.method = r.u16();
        v.version = r.u8();
        r.u8();
        const uint32_t len = r.u32();
        if (r.bad || len != n - r.at)
            return false;
        v.payload.assign(p + r.at, p + n);
        *c = v;
    } else {
        return false;
    }
    *kind = k;
    return true;
}

std::string carplay_distance(const std::string &text, uint8_t units)
{
    if (blank(text))
        return std::string();
    static const char *const names[] = {"km", "mi", "m", "yd", "ft"};
    return units < 5 ? road_text(text) + " " + names[units] : road_text(text);
}

Maneuver carplay_maneuver(const CarPlayManeuver &c)
{
    Maneuver m;
    const bool left_traffic = (c.fields & kHasSide) && c.side == 1;
    switch (c.type) {
    case kNoTurn:
    case kStraight:
    case kFollowRoad:
    case kEnterRoundabout:
    case kExitRoundabout:
    case kStartRoute: m.kind = Maneuver::Straight; break;
    case kLeft:
    case kLeftAtEnd: m.kind = Maneuver::Left; break;
    case kRight:
    case kRightAtEnd: m.kind = Maneuver::Right; break;
    case kSharpLeft: m.kind = Maneuver::SharpLeft; break;
    case kSharpRight: m.kind = Maneuver::SharpRight; break;
    case kSlightLeft: m.kind = Maneuver::SlightLeft; break;
    case kSlightRight: m.kind = Maneuver::SlightRight; break;
    case kUTurn:
    case kStartRouteWithUTurn:
    case kUTurnWhenPossible: m.kind = left_traffic ? Maneuver::UTurnRight : Maneuver::UTurn; break;
    case kKeepLeft:
    case kChangeHighwayLeft: m.kind = Maneuver::KeepLeft; break;
    case kKeepRight:
    case kChangeHighwayRight: m.kind = Maneuver::KeepRight; break;
    case kChangeHighway:
        // BMW's generic motorway change follows the driving side, regardless of exit angle.
        if ((c.fields & kHasSide) && c.side > 1)
            m.kind = Maneuver::Other;
        else
            m.kind = left_traffic ? Maneuver::KeepLeft : Maneuver::KeepRight;
        break;
    case kOnRamp:
        // CarPlay 036's fork rule: a signed exit angle takes precedence.
        // With no turn angle, merge towards the through lanes.
        if ((c.fields & kHasExitAngle) && c.exit_angle != 0) {
            if (c.exit_angle < -180 || c.exit_angle > 180)
                m.kind = Maneuver::Other;
            else
                m.kind = c.exit_angle < 0 ? Maneuver::KeepLeft : Maneuver::KeepRight;
        } else if ((c.fields & kHasSide) && c.side > 1) {
            m.kind = Maneuver::Other;
        } else {
            m.kind = left_traffic ? Maneuver::KeepRight : Maneuver::KeepLeft;
        }
        break;
    case kOffRampLeft: m.kind = Maneuver::ExitLeft; break;
    case kOffRampRight: m.kind = Maneuver::ExitRight; break;
    case kOffRamp: m.kind = left_traffic ? Maneuver::ExitLeft : Maneuver::ExitRight; break;
    case kArriveEndOfNavigation:
    case kArrive:
    case kArriveEndOfDirections: m.kind = Maneuver::Arrive; break;
    case kArriveLeft: m.kind = Maneuver::ArriveLeft; break;
    case kArriveRight: m.kind = Maneuver::ArriveRight; break;
    default:
        if (c.type == kUTurnAtRoundabout || (c.type >= kRoundaboutExit1 && c.type <= kRoundaboutExit19)) {
            const bool has_angle = c.fields & kHasExitAngle;
            if (((c.fields & kHasSide) && c.side > 1) ||
                (has_angle && (c.exit_angle < -180 || c.exit_angle > 360))) {
                m.kind = Maneuver::Other;
            } else {
                m.kind = has_angle || c.type == kUTurnAtRoundabout ? Maneuver::Roundabout : Maneuver::Other;
                m.exit_deg = has_angle ? signed_angle(c.exit_angle) : (c.type == kUTurnAtRoundabout ? 180 : 0);
                m.clockwise = left_traffic;
                if (c.type != kUTurnAtRoundabout && (c.fields & kHasType))
                    m.exit_number = c.type - kRoundaboutExit1 + 1;
            }
        } else {
            m.kind = Maneuver::Other;   /* ferries and unknown types */
        }
    }
    if (!(c.fields & kHasType))
        m.kind = Maneuver::Other;
    if (m.kind == Maneuver::Roundabout)
        roundabout_roads(c, &m);
    else
        fork_geometry(c, &m);
    const std::string road = (c.fields & kHasRoad) && !blank(c.road) ? c.road : (c.fields & kHasDescription) ? c.description : "";
    m.road = road_text(road);
    if (c.fields & kHasDistanceText)
        m.distance = carplay_distance(c.distance_text, (c.fields & kHasUnits) ? c.units : 0xFF);
    return m;
}

bool PhoneGuidance::on_datagram(const uint8_t *p, size_t n, int pid, int64_t now)
{
    int kind = 0;
    CarPlayUpdate u;
    CarPlayManeuver m;
    SomeipCall c;
    if (!decode_hook(p, n, &kind, &u, &m, &c))
        return false;
    if (kind == kHookCarPlayUpdate || kind == kHookCarPlayManeuver) {
        State &s = src_[CarPlay];
        bool replaced = false, gap_changed = false;
        const int previous_second = update_.list.size() > 1 ? update_.list[1] : -1;
        const int previous = update_.list.empty() ? -1 : update_.list.front();
        if (s.pid != pid) {   /* another carplay: nothing of the last one's */
            reset_lanes();
            reset_descriptions();
            update_ = CarPlayUpdate();
        }
        s.pid = pid;
        if (kind == kHookCarPlayUpdate) {
            const bool state_given = u.fields & kUpdateState;
            const bool ended = state_given && (u.state == 0 || u.state == 2);
            const bool entering = state_given && (u.state == 3 || u.state == 5) &&
                                  (update_.state == 1 || update_.state == 4 || update_.state == 6);
            const bool emptied = (u.fields & kUpdateCount) && !u.count &&
                                 (!(u.fields & kUpdateList) || u.list.empty());
            // The new route may reuse indices. Invalidate once on entry,
            // keeping descriptions received during loading and rerouting.
            if (ended || entering || emptied) {
                reset_descriptions();
                const uint8_t state = update_.state;
                update_ = CarPlayUpdate();
                update_.state = state;
                update_.fields = kUpdateState;
            }
            if (state_given)
                update_.state = u.state;
            if (!ended && !emptied) {
                // A sparse list can advance before the next countdown.
                if ((u.fields & kUpdateList) && (u.list.empty() || (previous >= 0 && u.list.front() != previous))) {
                    update_.fields &= ~(kUpdateDistance | kUpdateDistanceText | kUpdateUnits);
                    update_.distance_text.clear();
                }
                // The first reroute packet can echo the outgoing turn.
                // Keep its list for new descriptions but require a new countdown.
                if (entering && u.state == 5 && (u.fields & kUpdateList) &&
                    !u.list.empty() && u.list.front() == previous)
                    u.fields &= ~(kUpdateDistance | kUpdateDistanceText | kUpdateUnits);
                if (u.fields & kUpdateDistance)
                    update_.distance = u.distance;
                if (u.fields & kUpdateDistanceText)
                    update_.distance_text = u.distance_text;
                if (u.fields & kUpdateUnits)
                    update_.units = u.units;
                if (u.fields & kUpdateList)
                    update_.list = u.list;
                update_.fields |= u.fields;
            }
        } else {
            // Evict the oldest description outside the active list (at most 64).
            auto old = std::find(order_.begin(), order_.end(), m.index);
            if (old != order_.end())
                order_.erase(old);
            if (order_.size() >= kMaxManeuvers) {
                auto victim = std::find_if(order_.begin(), order_.end(), [&](uint16_t id) {
                    return std::find(update_.list.begin(), update_.list.end(), id) == update_.list.end();
                });
                maneuvers_.erase(*victim);
                order_.erase(victim);
            }
            order_.push_back(m.index);
            if (m.index == previous) {
                const auto it = maneuvers_.find(m.index);
                replaced = it != maneuvers_.end() && carplay_maneuver(it->second) != carplay_maneuver(m);
            }
            if (m.index == previous_second) {
                const auto it = maneuvers_.find(m.index);
                gap_changed = it != maneuvers_.end() && it->second.distance != m.distance;
            }
            maneuvers_[m.index] = m;
        }
        s.guiding = (update_.fields & kUpdateState) && update_.state != 0 && update_.state != 2;
        if (update_.state != 1 || update_.list.empty() || update_.list.front() != previous || replaced)
            clear_lanes();
        const bool same_second = update_.list.size() > 1 && previous_second == update_.list[1] &&
                                 s.list.size() > 1 &&
                                 (kind != kHookCarPlayManeuver || m.index != update_.list[1] ||
                                  carplay_maneuver(m) == s.list[1]);
        rebuild_carplay();
        if (!same_second || gap_changed || s.list.empty() || !lanes_match(s.list.front().following, next_lanes_))
            next_lanes_.clear();
        if (previous_second < 0 || update_.list.size() < 2 || previous_second != update_.list[1])
            pending_.next.clear();
        if (!pending_.current.empty() && !s.list.empty()) {
            const LaneRows saved = pending_;
            pending_ = {};
            if (now >= pending_ms_ && now - pending_ms_ < 5000)
                set_lanes(saved.current, now, saved.id, true, saved.next, saved.gap);
        }
        return true;
    }
    State &s = src_[AndroidAuto];
    if (s.pid != pid)
        s = State();
    s.pid = pid;
    if (c.method == 9) {   /* setGuidanceState: u32 the state (0 inactive), u32 the provider */
        if (c.payload.size() >= 4 && be32(c.payload.data()) == 0) {
            s.guiding = false;
            s.list.clear();
        }
    } else if (c.method == 11 || c.method == 13) {
        std::vector<RouteBoxEvent> events;
        if (parse_event_list(c.payload.data(), c.payload.size(), &events)) {
            s.list.clear();
            for (const RouteBoxEvent &e : events) {
                const Maneuver x = event_maneuver(e);
                if (x.kind != Maneuver::None)
                    s.list.push_back(x);
            }
            s.guiding = true;
        }
    }
    return true;
}

void PhoneGuidance::set_lanes(const std::vector<Lane> &row, int64_t now, uint64_t id,
                              bool bind_turn, const std::vector<Lane> &next, double gap)
{
    const State &s = src_[CarPlay];
    const bool active = update_.state == 1 && !update_.list.empty();
    const bool valid = active && !s.list.empty() && lanes_match(s.list.front().kind, row, bind_turn);
    if (!lanes_.update(row, now, id, valid, bind_turn))
        return;
    pending_ = {};
    next_lanes_.clear();
    if (bind_turn && active && s.list.empty() && !row.empty()) {
        pending_ = {row, next, id, false, gap};
        pending_ms_ = now;
    }
    if (bind_turn && valid && lanes_match(s.list.front().following, next)) {
        // The phone reports whole metres. Only pair events whose spacing
        // agrees with the announced turn gap to within rounding.
        const double metres = maneuvers_.at(update_.list[1]).distance;
        if (gap > 0 && gap > metres - 1 && gap < metres + 1)
            next_lanes_ = next;
    }
}

const std::vector<Lane> &PhoneGuidance::lanes(int64_t now)
{
    return lanes_.get(now);
}

void PhoneGuidance::rebuild_carplay()
{
    State &s = src_[CarPlay];
    s.list.clear();
    // Keep ownership during recalculation so the route box cannot
    // bring the previous instruction back while the phone is busy.
    if (!s.guiding || update_.state == 3 || update_.state == 5 || update_.state > 6)
        return;
    for (size_t i = 0; i < update_.list.size(); i++) {
        const auto it = maneuvers_.find(update_.list[i]);
        if (it == maneuvers_.end())
            break;   /* not described yet: the list ends before it */
        Maneuver m = carplay_maneuver(it->second);
        if (i == 0)
            m.distance = (update_.fields & kUpdateDistanceText)
                             ? carplay_distance(update_.distance_text, (update_.fields & kUpdateUnits) ? update_.units : 0xFF)
                             : std::string();
        s.list.push_back(m);
    }
    if (update_.state != 1 || s.list.size() < 2 || update_.list[0] == update_.list[1])
        return;
    const auto &next = maneuvers_.at(update_.list[1]);
    const Maneuver &second = s.list[1];
    Maneuver &first = s.list[0];
    // Use the raw gap in metres for selection and the phone's own
    // formatted distance for display. Never parse localized text.
    const uint32_t max_gap = 200;
    if (first.distance.empty() || !(next.fields & kHasDistance) || !next.distance || next.distance > max_gap ||
        !(next.fields & kHasUnits) || next.units > 4 || second.distance.empty())
        return;
    auto turn = [](Maneuver::Kind k) {
        return k >= Maneuver::SlightLeft && k <= Maneuver::ExitRight;
    };
    if ((turn(first.kind) || first.kind == Maneuver::Roundabout) && turn(second.kind)) {
        first.following = second.kind;
        first.following_distance = second.distance;
        first.following_road = second.road;
    }
}

std::string PhoneGuidance::route(int provider) const
{
    const size_t kSteps = 4;
    if (pick(provider) != CarPlay || update_.state != 1)
        return std::string();
    std::string steps;
    for (size_t i = 0; i < update_.list.size() && i < kSteps; i++) {
        const auto it = maneuvers_.find(update_.list[i]);
        if (it == maneuvers_.end())
            break;   /* not described yet */
        const CarPlayManeuver &m = it->second;
        steps += std::string(steps.empty() ? "" : ",") + "{\"id\":" + std::to_string(m.index);
        if (m.fields & kHasType)
            steps += ",\"type\":" + std::to_string(m.type);
        if (m.fields & kHasSide)
            steps += ",\"side\":" + std::to_string(m.side);
        if (m.fields & kHasJunction)
            steps += ",\"junction\":" + std::to_string(m.junction);
        if (m.fields & kHasExitAngle)
            steps += ",\"exit_angle\":" + std::to_string(m.exit_angle);
        if (m.fields & kHasDistance)
            steps += ",\"between\":" + std::to_string(m.distance);
        steps += ",\"angles\":[";
        for (size_t k = 0; k < m.angles.size(); k++)
            steps += (k ? "," : "") + std::to_string(m.angles[k]);
        steps += "]}";
    }
    if (steps.empty())
        return steps;
    return "\"source\":\"carplay\"," +
           ((update_.fields & kUpdateDistance) ? "\"metres\":" + std::to_string(update_.distance) + "," : std::string()) +
           "\"steps\":[" + steps + "]";
}

std::string PhoneGuidance::step_log() const
{
    const auto it = update_.list.empty() ? maneuvers_.end() : maneuvers_.find(update_.list.front());
    if (it == maneuvers_.end())
        return std::string();
    const CarPlayManeuver &m = it->second;
    size_t known = 0;
    while (known < update_.list.size() && maneuvers_.count(update_.list[known]))
        known++;
    return "type " + std::to_string(m.type) + " junction " + ((m.fields & kHasJunction) ? std::to_string(m.junction) : "-") +
           " exit angle " + ((m.fields & kHasExitAngle) ? "given" : "-") + " arms " + std::to_string(m.angles.size()) +
           " between " + ((m.fields & kHasDistance) ? "given" : "-") + ", list " + std::to_string(update_.list.size()) +
           " described " + std::to_string(known);
}

int PhoneGuidance::pick(int provider) const
{
    if (provider == 1)
        return active(CarPlay) ? CarPlay : -1;
    if (provider == 2)
        return active(AndroidAuto) ? AndroidAuto : -1;
    return -1;
}

}  // namespace woc
