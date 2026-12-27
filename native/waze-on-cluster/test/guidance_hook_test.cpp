// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test of the phone's own guidance (guidance_hook.h): the hooks'
 * datagrams decoded, and refused when cut, padded, of another version or
 * kind; CarPlay's iAP2 manoeuvre types as the card's arrows, as carplay
 * converts them (U-turns and off-ramps by the side traffic keeps to, a
 * roundabout by its exit angle); the distance with its units; the current
 * list in order, the first manoeuvre with the update's distance, a list cut
 * where a manoeuvre is not described yet; fields an update leaves out kept;
 * no route and arrival emptying it; Android Auto's addEventsOnRoute and
 * updateEventsOnRoute as the route box's events, setGuidanceState inactive
 * emptying them; which source the card follows for each guidingProvider,
 * and none once a source's process is gone; malformed input read without a
 * fault. */
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "event_payload.h"
#include "guidance_hook.h"
#include "lane_guidance.h"
#include "check.h"

using namespace woc;
using namespace woc_test;

namespace {

/* A datagram as wocpatch.c lays it out: little-endian. */
struct Dgram {
    std::vector<uint8_t> b;
    explicit Dgram(int kind) { b = {'W', 'O', 'C', 'G', 1, (uint8_t)kind, 0, 0}; }
    Dgram &u8(unsigned v) { b.push_back((uint8_t)v); return *this; }
    Dgram &u16(unsigned v) { b.push_back((uint8_t)v); b.push_back((uint8_t)(v >> 8)); return *this; }
    Dgram &u32(uint32_t v) { for (int s = 0; s < 32; s += 8) b.push_back((uint8_t)(v >> s)); return *this; }
    Dgram &str(const std::string &s) { u16((unsigned)s.size()); b.insert(b.end(), s.begin(), s.end()); return *this; }
    Dgram &raw(const std::vector<uint8_t> &v) { b.insert(b.end(), v.begin(), v.end()); return *this; }
};

/* RouteGuidanceUpdate: state, distance to the next manoeuvre as shown and
 * its units, the current list */
Dgram update(uint8_t state, const std::string &dist, uint8_t units, const std::vector<uint16_t> &list,
             uint16_t fields = 1 | 4 | 8 | 16 | 32 | 64 | 128)
{
    Dgram d(kHookCarPlayUpdate);
    d.u16(fields).u8(state).u8(0).u32(0).u8(units).u16((unsigned)list.size()).str(dist).str("Rua Atual");
    d.u16((unsigned)list.size());
    for (uint16_t i : list)
        d.u16(i);
    return d;
}

/* RouteGuidanceManeuverInformation */
Dgram maneuver(uint16_t index, uint8_t type, const std::string &road, const std::string &dist = "", uint8_t units = 2,
               uint8_t side = 0, int exit_angle = 0x7FFF, const std::string &description = "", uint32_t metres = 0)
{
    uint16_t fields = 1 | 2 | 4 | 16 | 32 | 64;
    if (metres)
        fields |= 8;
    if (exit_angle != 0x7FFF)
        fields |= 256;
    Dgram d(kHookCarPlayManeuver);
    d.u16(fields).u16(index).u8(type).u8(side).u8(exit_angle != 0x7FFF).u16((uint16_t)(int16_t)(exit_angle == 0x7FFF ? 0 : exit_angle));
    d.u32(metres).u8(units).str(dist).str(road).str(description).u8(0);
    return d;
}

Dgram someip(uint16_t method, const std::vector<uint8_t> &payload)
{
    Dgram d(kHookSomeip);
    d.u16(method).u8(1).u8(0).u32((uint32_t)payload.size()).raw(payload);
    return d;
}

/* the events as an array: a u32 of its bytes, then each union */
std::vector<uint8_t> event_list(const std::vector<Payload> &events)
{
    Payload p, all;
    for (const Payload &e : events)
        all.raw(e);
    p.u32((uint32_t)all.b.size()).raw(all);
    return p.b;
}

Maneuver::Kind kind_of(uint8_t type, uint8_t side = 0, int exit_angle = 0x7FFF, int *deg = nullptr)
{
    int kind = 0;
    CarPlayUpdate u;
    CarPlayManeuver m;
    SomeipCall c;
    const Dgram d = maneuver(0, type, "R", "", 2, side, exit_angle);
    if (!decode_hook(d.b.data(), d.b.size(), &kind, &u, &m, &c))
        return Maneuver::None;
    const Maneuver x = carplay_maneuver(m);
    if (deg)
        *deg = x.exit_deg;
    return x.kind;
}

bool feed(PhoneGuidance *g, const Dgram &d, int pid = 100, int64_t now = 0)
{
    return g->on_datagram(d.b.data(), d.b.size(), pid, now);
}

}  // namespace

int main()
{
    {
        RouteBoxDelay gate;
        ok("no delay at launch", !gate.waiting(1, false, 5, 0));
        for (int gap : {17, 21, 35, 70}) {
            gate.waiting(1, true, 5, 100);
            ok("recorded short CarPlay gap never selects a BMW instruction",
               gate.waiting(1, false, 5, 110) && gate.waiting(1, false, 5, 110 + gap - 1) &&
               !gate.waiting(1, true, 5, 110 + gap));
        }
        ok("persistent loss allows fallback after 200 ms", gate.waiting(1, false, 6, 200) &&
           gate.waiting(1, false, 6, 399) && !gate.waiting(1, false, 6, 400));
        gate.waiting(1, true, 6, 500);
        ok("provider switch ends delay", !gate.waiting(2, false, 6, 501) && !gate.waiting(1, false, 6, 502));
        gate.waiting(1, true, 6, 600);
        ok("process exit ends delay", !gate.waiting(1, false, 0, 601));
    }
    int kind = 0;
    CarPlayUpdate u;
    CarPlayManeuver m;
    SomeipCall c;
    {
        const Dgram d = update(1, "300", 2, {4, 5, 6});
        ok("an update decodes: state, distance as shown, units, list",
           decode_hook(d.b.data(), d.b.size(), &kind, &u, &m, &c) && kind == kHookCarPlayUpdate && u.state == 1 &&
               u.distance_text == "300" && u.units == 2 && u.road == "Rua Atual" && u.list == std::vector<uint16_t>({4, 5, 6}));
        std::vector<uint8_t> cut(d.b.begin(), d.b.end() - 1), padded = d.b;
        padded.push_back(0);
        ok("cut short or with bytes after it: refused", !decode_hook(cut.data(), cut.size(), &kind, &u, &m, &c) && kind == 0 &&
                                                            !decode_hook(padded.data(), padded.size(), &kind, &u, &m, &c));
        std::vector<uint8_t> v2 = d.b, other = d.b;
        v2[4] = 2;
        other[5] = 9;
        ok("another version, another kind, another magic: refused",
           !decode_hook(v2.data(), v2.size(), &kind, &u, &m, &c) && !decode_hook(other.data(), other.size(), &kind, &u, &m, &c) &&
               !decode_hook(d.b.data() + 1, d.b.size() - 1, &kind, &u, &m, &c));
        ok("nothing, or a header only: refused without a fault",
           !decode_hook(nullptr, 0, &kind, &u, &m, &c) && !decode_hook(d.b.data(), 8, &kind, &u, &m, &c));
        Dgram longstr(kHookCarPlayManeuver);
        longstr.u16(0).u16(0).u8(0).u8(0).u8(0).u16(0).u32(0).u8(0).u16(300);
        ok("a string longer than a hook sends: refused", !decode_hook(longstr.b.data(), longstr.b.size(), &kind, &u, &m, &c));
        Dgram longlist(kHookCarPlayUpdate);
        longlist.u16(128).u8(1).u8(0).u32(0).u8(0).u16(0).str("").str("").u16(65);
        for (int i = 0; i < 65; i++)
            longlist.u16(i);
        ok("a list longer than a hook sends: refused", !decode_hook(longlist.b.data(), longlist.b.size(), &kind, &u, &m, &c));
        const Dgram s = someip(13, {1, 2, 3});
        ok("aapd's request decodes: method, payload",
           decode_hook(s.b.data(), s.b.size(), &kind, &u, &m, &c) && kind == kHookSomeip && c.method == 13 &&
               c.payload == std::vector<uint8_t>({1, 2, 3}));
        std::vector<uint8_t> bad = s.b;
        bad[12] = 9;   /* the length says more than came */
        ok("a payload length that does not match: refused", !decode_hook(bad.data(), bad.size(), &kind, &u, &m, &c));
    }

    ok("straight on, follow the road, start, entering and leaving a roundabout: straight",
       kind_of(0) == Maneuver::Straight && kind_of(3) == Maneuver::Straight && kind_of(5) == Maneuver::Straight &&
           kind_of(6) == Maneuver::Straight && kind_of(7) == Maneuver::Straight && kind_of(11) == Maneuver::Straight);
    ok("left, right, at the road's end too",
       kind_of(1) == Maneuver::Left && kind_of(20) == Maneuver::Left && kind_of(2) == Maneuver::Right && kind_of(21) == Maneuver::Right);
    ok("sharp and slight turns", kind_of(47) == Maneuver::SharpLeft && kind_of(48) == Maneuver::SharpRight &&
                                     kind_of(49) == Maneuver::SlightLeft && kind_of(50) == Maneuver::SlightRight);
    ok("a U-turn over the left where traffic keeps right, over the right where it keeps left",
       kind_of(4) == Maneuver::UTurn && kind_of(18) == Maneuver::UTurn && kind_of(26) == Maneuver::UTurn &&
           kind_of(4, 1) == Maneuver::UTurnRight);
    ok("keep left and right, a change of motorway to a side too",
       kind_of(13) == Maneuver::KeepLeft && kind_of(52) == Maneuver::KeepLeft && kind_of(14) == Maneuver::KeepRight &&
           kind_of(53) == Maneuver::KeepRight);
    ok("a generic motorway change follows the driving side even with an exit angle",
       kind_of(51, 0) == Maneuver::KeepRight && kind_of(51, 1) == Maneuver::KeepLeft &&
           kind_of(51, 0, -45) == Maneuver::KeepRight && kind_of(51, 1, 45) == Maneuver::KeepLeft);
    ok("a motorway change with an explicit side keeps it even if the driving side is invalid",
       kind_of(51, 2) == Maneuver::Other && kind_of(52, 2) == Maneuver::KeepLeft &&
           kind_of(53, 2) == Maneuver::KeepRight);
    {
        CarPlayManeuver v;
        v.fields = 1 | 128 | 256;   // type, intersection and exit angle
        v.type = 13;
        v.exit_angle = -45;
        v.angles = {55, 0};
        const Maneuver left = carplay_maneuver(v);
        v.angles = {0, 55};
        ok("three-way fork: the other roads form an unordered set",
           left.kind == Maneuver::KeepLeft && left.exit_deg == -45 &&
               left.other_angles == std::vector<int16_t>({0, 55}) && left == carplay_maneuver(v));
        v.type = 23;
        v.exit_angle = 60;
        v.angles = {-75, -30, 10};
        const Maneuver right = carplay_maneuver(v);
        ok("four-way fork: preserve the selected exit and all three alternatives",
           right.kind == Maneuver::ExitRight && right.exit_deg == 60 && right.other_angles == v.angles);
        const auto plain = [&]() { return carplay_maneuver(v).other_angles.empty(); };
        v.junction = 1;
        ok("roundabout information cannot refine a fork", plain());
        v.junction = 0;
        v.fields = 1 | 128;
        ok("no exit angle: plain fork", plain());
        v.fields = 1 | 256;
        ok("no junction type: plain fork", plain());
        v.fields = 1 | 128 | 256;
        v.exit_angle = -60;
        ok("exit contradicts the instruction: plain fork", plain());
        v.exit_angle = 60;
        for (const std::vector<int16_t> &bad : std::vector<std::vector<int16_t>>{
                 {0}, {-90, -60, -30, 0}, {-91, 0}, {-45, -45}, {-24, 0}, {-30, 21}, {0, 60}, {-45, 80}}) {
            v.angles = bad;
            ok("ordinary, crowded or inconsistent junction: plain fork", plain());
        }
    }
    ok("an off-ramp: on its side, else on the side traffic keeps to",
       kind_of(22) == Maneuver::ExitLeft && kind_of(23) == Maneuver::ExitRight && kind_of(8) == Maneuver::ExitRight &&
           kind_of(8, 1) == Maneuver::ExitLeft);
    ok("arriving: ahead, on the left, on the right",
       kind_of(10) == Maneuver::Arrive && kind_of(12) == Maneuver::Arrive && kind_of(27) == Maneuver::Arrive &&
           kind_of(24) == Maneuver::ArriveLeft && kind_of(25) == Maneuver::ArriveRight);
    {
        int deg = 0;
        const bool third = kind_of(30, 0, 90, &deg) == Maneuver::Roundabout && deg == 90;
        const bool left = kind_of(28, 0, -90, &deg) == Maneuver::Roundabout && deg == -90;
        const bool back = kind_of(19, 0, 0x7FFF, &deg) == Maneuver::Roundabout && deg == 180;
        const bool wrap = kind_of(46, 0, 270, &deg) == Maneuver::Roundabout && deg == -90;
        ok("a roundabout: its exit angle, a U-turn round it at 180, angles past 180 the other way",
           third && left && back && wrap);
        ok("roundabout without an angle or with invalid geometry: a plain mark",
           kind_of(30) == Maneuver::Other && kind_of(30, 2, 90) == Maneuver::Other &&
               kind_of(30, 1, 361) == Maneuver::Other && kind_of(30, 0, -181) == Maneuver::Other);
        CarPlayManeuver v;
        v.type = 30;
        v.fields = 1 | 64 | 128 | 256;
        v.side = 1;
        v.junction = 1;
        v.exit_angle = 90;
        v.angles = {0, 270};
        bool numbered = true;
        for (int i = 1; i <= 19; ++i) {
            v.type = 27 + i;
            numbered = numbered && carplay_maneuver(v).exit_number == (unsigned)i;
        }
        ok("roundabout numbers come from the manoeuvre type, independent of geometry", numbered);
        v.type = 30;
        auto no_angle = v;
        no_angle.fields = 1;
        const Maneuver ordinal = carplay_maneuver(no_angle);
        ok("an exit without an angle keeps its number without inventing a direction",
           ordinal.kind == Maneuver::Other && ordinal.exit_number == 3);
        const Maneuver ring = carplay_maneuver(v);
        ok("clockwise ring keeps the requested exit and normalises other roads",
           ring.kind == Maneuver::Roundabout && ring.clockwise && ring.exit_deg == 90 &&
               ring.other_angles == std::vector<int16_t>({-90, 0}));
        v.side = 0;
        ok("a change of circulation updates the card", carplay_maneuver(v) != ring);
        for (const auto &bad : std::vector<std::vector<int16_t>>{
                 {90}, {0, 20}, {0, 360}, {-181}, {180}, {50}, {-140, -100, -60, -20, 10, 40}}) {
            v.angles = bad;
            const Maneuver simple = carplay_maneuver(v);
            ok("unclear exits leave the roundabout intact",
               simple.kind == Maneuver::Roundabout && simple.other_angles.empty() && simple.exit_deg == 90);
        }
        v.type = 19;
        v.side = 1;
        v.fields = 1 | 64;
        const Maneuver back_left = carplay_maneuver(v);
        ok("clockwise U-turn without an angle", back_left.clockwise && back_left.exit_deg == 180 && !back_left.exit_number);
    }
    ok("on-ramp: signed exit angle overrides driving side",
       kind_of(9, 1, -45) == Maneuver::KeepLeft && kind_of(9, 0, 45) == Maneuver::KeepRight &&
           kind_of(9, 0, -180) == Maneuver::KeepLeft && kind_of(9, 1, 180) == Maneuver::KeepRight);
    ok("on-ramp: absent or zero angle uses driving side",
       kind_of(9, 0) == Maneuver::KeepLeft && kind_of(9, 1) == Maneuver::KeepRight &&
           kind_of(9, 0, 0) == Maneuver::KeepLeft && kind_of(9, 1, 0) == Maneuver::KeepRight);
    ok("on-ramp: invalid angle or invalid fallback side leaves a plain mark",
       kind_of(9, 0, -181) == Maneuver::Other && kind_of(9, 1, 181) == Maneuver::Other &&
           kind_of(9, 2) == Maneuver::Other && kind_of(9, 2, 45) == Maneuver::KeepRight);
    {
        CarPlayManeuver m;
        m.fields = 1;   // type only
        m.type = 9;
        m.side = 1;
        m.exit_angle = 45;
        ok("on-ramp: ignore absent fields and default to right-hand traffic",
           carplay_maneuver(m).kind == Maneuver::KeepLeft);
        m.type = 51;
        ok("a motorway change without a driving side defaults to right-hand traffic",
           carplay_maneuver(m).kind == Maneuver::KeepRight);
    }
    ok("ferries and unknown types: a plain mark", kind_of(15) == Maneuver::Other && kind_of(60) == Maneuver::Other);
    ok("distances with their units", carplay_distance("300", 2) == "300 m" && carplay_distance("1.5", 0) == "1.5 km" &&
                                         carplay_distance("0.2", 1) == "0.2 mi" && carplay_distance("500", 4) == "500 ft" &&
                                         carplay_distance("200", 3) == "200 yd" && carplay_distance(" ", 2).empty() &&
                                         carplay_distance("7", 9) == "7");

    {
        GuidanceProfile ids;
        ok("036 profile assigns 0x8015 to lanes, not guidingProvider",
           lane_profile("observe:23,7,21", &ids) && ids.lanes == 21 && ids.provider == 23 && ids.order == 0);
        ok("refuse overlapping, truncated or unknown groups",
           !lane_profile("ltr:21,5,21", &ids) && !lane_profile("ltr:21,5,", &ids) &&
           !lane_profile("ltr:21,5,999", &ids) && !lane_profile("ltr:23,7,18", &ids) &&
           !lane_profile("rtl:23,7,21x", &ids) && lane_profile("rtl:23,7,21", &ids) && ids.order == -1);

        ok("checked and single-direction profiles",
           lane_profile("checked:23,7,21", &ids) && ids.order == 2 &&
           lane_profile("single:21,5,19", &ids) && ids.order == 3);
        ok("ambiguous lane order suppressed",
           conventional_row({{Lane::Left, false}, {Lane::Straight, true}}) &&
           !conventional_row({{Lane::Right, true}, {Lane::Straight, false}}) &&
           !conventional_row({{Lane::Straight, true}, {Lane::Straight, false}}));
        Payload older, packet;
        older.zeros(16).u8(0).u32(8).u32(1).zeros(16).u32(26);
        for (unsigned d : {1, 5})
            older.u32(d).u32(0).u8(d == 5).u32(0);
        older.u32(0).u8(1).u8(0);
        packet.u32(older.b.size()).raw(older).u8(1);
        ok("single-direction lane layout needs an explicit catalogue match",
           lane_row(packet.b.data(), packet.b.size(), true).size() == 2 &&
           lane_row(packet.b.data(), packet.b.size()).empty());
        // A synthetic CurrentLaneGuiding with a simple source ID, one
        // reliable row, and three lanes. The last is highlighted.
        Payload row;
        row.zeros(16).u8(0).u32(8).u32(1).zeros(16).u32(3 * 21);
        for (unsigned d : {1, 1, 5})
            row.u32(d).u32(0).u8(d == 5).u32(0).u32(4).u32(d);
        row.u32(8).u32(1).u32(2).u8(2).u8(30);
        Payload p;
        p.u32(row.b.size()).raw(row).u8(1);
        auto decode = [&]() { return lane_row(p.b.data(), p.b.size()); };
        const auto lanes = decode();
        {
            Payload first = row, second = row, packet;
            first.b[7] = 42;
            second.b[7] = 43;
            first.b[8] = second.b[8] = 0x40;
            first.b[9] = 0x8f;
            first.b[10] = 0x40;  // 1000 m remaining
            second.b[9] = 0x8c;
            second.b[10] = 0xc0; // 920 m remaining
            packet.u32(first.b.size() + second.b.size()).raw(first).raw(second).u8(2);
            auto pair = [&]() { return lane_rows(packet.b.data(), packet.b.size(), false); };
            ok("two distinct ordered lane events share one array length",
               pair().ordered && pair().gap == 80 && pair().current == lanes && pair().next == lanes && pair().id == 42);
            bool safe = true;
            for (size_t i = 0; i < packet.b.size(); ++i)
                safe = safe && lane_rows(packet.b.data(), i, false).current.empty();
            ok("partial pair never leaks the first row", safe);
            packet.b.back() = 1;
            ok("a possible lane change is not a second turn", !pair().ordered);
            packet.b.back() = 2;
            auto off = 4 + first.b.size();
            packet.b[off + 7] = 42;
            ok("repeated event is not a second turn", !pair().ordered);
            packet.b[off + 7] = 43;
            packet.b[off + 9] = 0x90;
            ok("reversed route order is rejected", !pair().ordered);
            packet.b[off + 16] = 1;
            ok("unreliable second event rejects pair", pair().current.empty());
            packet = Payload();
            packet.u32(3 * row.b.size()).raw(first).raw(second).raw(row).u8(2);
            ok("three events do not fit two rows", pair().current.empty());
        }
        {
            PhoneGuidance g;
            const std::vector<Lane> left = {{Lane::Left, true}, {Lane::Straight, false}};
            feed(&g, maneuver(4, 2, "Market"));
            feed(&g, maneuver(5, 1, "Park", "80", 2, 0, 0x7FFF, "", 80));
            feed(&g, update(1, "150", 2, {4, 5}));
            g.set_lanes(lanes, 100, 42, true, lanes, 80);
            ok("a conflicting second row leaves the first turn intact",
               g.lanes(100) == lanes && g.next_lanes().empty());
            g.set_lanes(lanes, 150, 42, true, left, 120);
            ok("matching directions with a different gap cannot select a second row", g.next_lanes().empty());
            g.set_lanes(lanes, 200, 42, true, left, 80);
            feed(&g, update(1, "120", 2, {4, 5}), 100, 60000);
            ok("030 keeps both matching rows through countdown updates",
               g.lanes(60000) == lanes && g.next_lanes() == left);
            feed(&g, maneuver(5, 1, "Park", "80", 2, 0, 0x7FFF, "", 85));
            ok("different raw gap drops a row even with unchanged text", g.next_lanes().empty());
            g.set_lanes(lanes, 60001, 42, true, left, 85);
            ok("a fresh matching pair can resume", g.next_lanes() == left);
            feed(&g, update(1, "100", 2, {4, 6}));
            ok("new second turn clears only following lanes", g.lanes(60001) == lanes && g.next_lanes().empty());
            feed(&g, update(1, "80", 2, {5}));
            ok("turn boundary retires bound lanes", g.lanes(60002).empty());
            g.set_lanes(left, 60003, 43, true);
            g.set_lanes(lanes, 60004, 42, true);
            ok("retired event cannot replace new turn", g.lanes(60004) == left);
            g.set_lanes({}, 60005, 0, true);
            ok("empty update clears immediately", g.lanes(60005).empty());
            g.set_lanes(left, 60006, 43, true);
            feed(&g, update(5, "", 2, {5}));
            ok("recalculation clears bound lanes", g.lanes(60007).empty());
        }
        for (int delay : {300, 5000}) {
            PhoneGuidance g;
            feed(&g, update(1, "150", 2, {4}));
            g.set_lanes(lanes, 100, 42, true);
            feed(&g, maneuver(4, 2, "Market"), 100, 100 + delay);
            ok("only fresh events can wait for an announced turn", (g.lanes(60000) == lanes) == (delay < 5000));
        }
        p.b[11] = 42;
        uint64_t event = 0;
        ok("lane event ID survives decoding", lane_row(p.b.data(), p.b.size(), false, &event) == lanes && event == 42);
        ok("three lanes, only the last highlighted",
           lanes == std::vector<Lane>({{Lane::Straight, false}, {Lane::Straight, false}, {Lane::Right, true}}));
        bool safe = true;
        for (size_t i = 0; i < p.b.size(); ++i)
            safe = safe && lane_row(p.b.data(), i).empty();
        ok("truncated lane rows are ignored", safe);
        for (size_t offset : {20, 52, 56, 57, 61, 65, 69, 99}) {
            auto bad = p.b;
            bad[offset] = 255;
            ok("unreliable, compound or inconsistent lanes: suppress the row", lane_row(bad.data(), bad.size()).empty());
        }
        {
            // The same 110-byte length seen on 030 can fail in unrelated fields.
            Payload r, packet;
            r.zeros(16).u8(0).u32(8).u32(1).zeros(16).u32(42);
            for (unsigned d : {1, 5})
                r.u32(d).u32(0).u8(d == 5).u32(0).u32(4).u32(d);
            r.u32(12).u32(1).u32(2).u32(1).u8(1).u8(0);
            packet.u32(r.b.size()).raw(r).u8(1);
            const char *why = nullptr;
            auto parse = [&]() { return lane_rows(packet.b.data(), packet.b.size(), false, &why); };
            ok("110 bytes can also describe a supported row", packet.b.size() == 110 &&
               parse().current.size() == 2 && !why);
            packet.b[20] = 1;
            ok("lane reason: unreliable", parse().current.empty() && why && std::string(why) == "unreliable");
            packet.b[20] = 0;
            packet.b[61] = 1;
            ok("lane reason: extra information", parse().current.empty() && why &&
               std::string(why) == "additional-lane-info");
            packet.b[61] = 0;
            packet.b[65] = 0;
            ok("lane reason: directions count", parse().current.empty() && why &&
               std::string(why) == "directions-count");
        }
        for (auto spec : {110, 114, 139, 160}) {
            const size_t n = spec < 130 ? 2 : spec == 139 ? 3 : 4;
            auto wire = junction030(n, spec == 114 || spec == 139);
            auto parsed = lane_rows(wire.data(), wire.size(), false);
            const auto &gray = parsed.current;
            const std::string marks = spec == 110 ? "1,*5" : spec == 114 ? "1+2,*5" :
                                      spec == 139 ? "1+2,1,*5" : "1,1,1,*5";
            ok("030 lane diagnostic contains only ordered arrows and highlights",
               lane_marks(gray) == marks && lane_marks(parsed.next) == "-");
            ok("030: muted directions coexist with the preferred right lane",
               wire.size() == size_t(spec) && parsed.id == 37 && gray.size() == n &&
               parsed.muted == n - 1 && conventional_row(gray) &&
               !gray.front().highlighted && gray.front().direction == Lane::Straight &&
               gray.front().alternatives.size() == (spec == 114 || spec == 139 ? 1u : 0u) &&
               gray.back().highlighted && gray.back().direction == Lane::Right &&
               lanes_match(Maneuver::Right, gray) && !lanes_match(Maneuver::Straight, gray));
            bool whole = true;
            for (size_t len = 0; len < wire.size(); ++len)
                whole &= lane_rows(wire.data(), len, false).current.empty();
            ok("030: no partial result on a short message", whole);
            PhoneGuidance g;
            feed(&g, maneuver(4, 2, "Market"));
            feed(&g, update(1, "150", 2, {4}));
            g.set_lanes(gray, 100, parsed.id, true);
            feed(&g, update(1, "120", 2, {4}), 100, 108090);
            ok("030: recommendations survive the 108 second interval seen on the road",
               !gray.empty() && g.lanes(108090) == gray);
            g.set_lanes({}, 108091, 0, true);
            ok("030: clear removes every branch at the same turn", g.lanes(108091).empty());
            g.gone(PhoneGuidance::CarPlay);
            feed(&g, maneuver(4, 2, "Park"), 101, 109100);
            feed(&g, update(1, "150", 2, {4}), 101, 109101);
            ok("030: process change has no previous recommendations", g.lanes(109101).empty());
            g.set_lanes(gray, 109102, parsed.id, true);
            ok("030: a new process can reuse a lane UID", g.lanes(109102) == gray);
        }
        {
            // 030 currentLaneGuiding on approach and then in the circle.
            const std::vector<Lane> entry{{Lane::Left, false}, {Lane::SlightLeft, true}};
            const std::vector<Lane> exit{{Lane::SlightRight, true}, {Lane::SlightRight, true}};
            PhoneGuidance ring;
            feed(&ring, maneuver(4, 30, "First", "150", 2, 0, 90));
            feed(&ring, update(1, "150", 2, {4}));
            ring.set_lanes(entry, 100, 91);
            ok("roundabout: no unbound or future lane guesses",
               ring.lanes(100).empty() && !lanes_match(Maneuver::Roundabout, exit));
            ring.set_lanes(entry, 101, 91, true);
            feed(&ring, update(1, "120", 2, {4}), 100, 39099);
            ok("030: current roundabout row remains until a new event", ring.lanes(39100) == entry);
            ring.set_lanes(exit, 39101, 92, true);
            ok("030: a new row may point the other way at the same exit",
               ring.lanes(82100) == exit && ring.next_lanes().empty());
            feed(&ring, maneuver(5, 2, "Second"), 100, 82200);
            feed(&ring, update(1, "50", 2, {5}), 100, 82300);
            ring.set_lanes(exit, 82301, 92, true);
            ok("030: retire the circle UID even when the new turn agrees", ring.lanes(82301).empty());
            ring.set_lanes(entry, 82302, 93, true);
            ok("030: ordinary turns still reject opposite lanes", ring.lanes(82302).empty());
            feed(&ring, maneuver(6, 28, "Third", "80", 2, 0, -90), 100, 84000);
            feed(&ring, update(1, "80", 2, {6}), 100, 84001);
            ring.set_lanes(exit, 84002, 94, true);
            ok("030: a separate circle can repeat the recommendation", ring.lanes(84002) == exit);
            ring.set_lanes({}, 84003, 0, true);
            ok("030: explicit clear, ambiguous order and no highlights cannot select a lane",
               ring.lanes(84003).empty() &&
               !lanes_match(Maneuver::Roundabout, {{Lane::Right, true}, {Lane::Left, false}}, true) &&
               !lanes_match(Maneuver::Roundabout, {{Lane::Left, false}, {Lane::Right, false}}, true));
        }
        for (unsigned count : {7, 8}) {
            const auto packet = junction030(count, true);
            const char *why = nullptr;
            const auto rows = lane_rows(packet.data(), packet.size(), false, &why);
            if (count == 7) {
                ok("030: seven lanes with a shared left branch retain the rightmost selection",
                   rows.current.size() == 7 && rows.muted == 6 && conventional_row(rows.current) &&
                   rows.current.front().alternatives.size() == 1 && rows.current.back().highlighted &&
                   lanes_match(Maneuver::Right, rows.current));
            } else {
                ok("030: eight lanes are rejected as a whole",
                   rows.current.empty() && why && std::string(why) == "lane-count");
            }
        }
        for (unsigned d : {4, 7, 8, 9}) {
            auto wire = junction030(2, false);
            wire[73] = wire[90] = d;
            auto got = lane_row(wire.data(), wire.size());
            const auto kind = d == 4 ? Maneuver::SharpLeft : d == 7 ? Maneuver::SharpRight :
                              d == 8 ? Maneuver::UTurnRight : Maneuver::UTurn;
            ok("030: sharp turns and U-turns keep their direction",
               got.size() == 2 && got.back().direction == d && lanes_match(kind, got) &&
               !lanes_match(Maneuver::Straight, got) && !lanes_match(d == 9 ? Maneuver::UTurnRight : Maneuver::UTurn, got));
        }
        for (size_t offset : {52, 56, 60, 61, 65, 69}) {
            auto bad = junction030(2, false);
            bad[offset] = offset == 61 ? 1 : 255;
            ok("030: reject inconsistent or highlighted NONE", lane_row(bad.data(), bad.size()).empty());
        }
        auto shared = [](unsigned other, unsigned selected, unsigned primary = 5) {
            Payload r, packet;
            r.zeros(16).u8(0).u32(8).u32(1).zeros(16).u32(46);
            r.u32(1).u32(0).u8(0).u32(0).u32(4).u32(1);
            r.u32(primary).u32(4).u32(other).u8(1).u32(0).u32(4).u32(selected);
            r.u32(0).u8(1).u8(0);
            packet.u32(r.b.size()).raw(r).u8(1);
            return lane_row(packet.b.data(), packet.b.size());
        };
        auto branches = shared(1, 5);
        ok("only the chosen branch on a shared lane matches the instruction",
           branches.size() == 2 && branches[1].alternatives == std::vector<Lane::Direction>{Lane::Straight} &&
               lanes_match(Maneuver::Right, branches) && !lanes_match(Maneuver::Straight, branches));
        ok("duplicate, unsupported or contradictory branches suppress the entire row",
           shared(5, 5).empty() && shared(99, 5).empty() && shared(1, 1).empty());
        {
            for (unsigned d : {3, 6}) {
                auto muted = junction030(2, true);
                muted[64] = d;
                const auto row = lane_row(muted.data(), muted.size());
                ok("030: a muted fork retains its oblique branch on a single stem",
                   row.size() == 2 && !row[0].highlighted && row[0].alternatives.size() == 1 &&
                   row[0].alternatives[0] == d && row[1].highlighted && lanes_match(Maneuver::Right, row));
                const auto straight = shared(d, 1, 1);
                ok("030: a shared fork can highlight just the through direction",
                   straight.size() == 2 && straight.back().direction == Lane::Straight &&
                   straight.back().alternatives.size() == 1 && straight.back().alternatives.front() == d &&
                   lanes_match(Maneuver::Straight, straight));
                const auto turn = shared(1, d, d);
                ok("030: the selected exit can share a lane with through traffic",
                   turn.size() == 2 && lanes_match(d == 3 ? Maneuver::ExitLeft : Maneuver::ExitRight, turn) &&
                   !lanes_match(Maneuver::Straight, turn));
            }
            ok("030: distinct sides can share a lane, ambiguous same-side branches stay suppressed",
               shared(6, 5).empty() && shared(3, 5).size() == 2 && shared(7, 5).empty() && shared(2, 3, 3).empty());
        }
        p.b[99] = 0;
        ok("no highlighted lane: no recommendation", decode().empty());
        PhoneGuidance g;
        feed(&g, maneuver(4, 2, "A"));
        feed(&g, maneuver(5, 2, "B"));
        feed(&g, update(1, "300", 2, {4, 5}));
        g.set_lanes(lanes, 100);
        ok("a recommendation expires after five seconds", g.lanes(5099) == lanes && g.lanes(5100).empty());
        ok("lane reason: expired", std::string(g.lane_reason(5100)) == "expired");
        g.set_lanes(lanes, 5200);
        feed(&g, update(1, "250", 2, {4, 5}));
        ok("a distance update keeps the lanes", g.lanes(5300) == lanes);
        feed(&g, update(1, "300", 2, {5}));
        ok("the next turn drops the lanes even in the same direction", g.lanes(5400).empty());
        ok("lane reason: retired", std::string(g.lane_reason(5400)) == "retired");
        g.set_lanes(lanes, 5500);
        ok("a delayed copy cannot restore the previous turn's lanes", g.lanes(5500).empty());
        g.set_lanes(lanes, 5510, 42);
        ok("a distinct event can recommend the same lanes", g.lanes(5510) == lanes);
        feed(&g, maneuver(5, 2, "B"));
        ok("repeated descriptions keep current lanes", g.lanes(5511) == lanes);
        g.set_lanes({}, 5512);
        ok("no row hides lanes", g.lanes(5512).empty());
        g.set_lanes(lanes, 5513, 42);
        ok("the same event can resume on the same turn", g.lanes(5513) == lanes);
        feed(&g, update(1, "100", 2, {4}));
        g.set_lanes(lanes, 5520, 42);
        ok("ignore the retired event UID", g.lanes(5520).empty());
        ok("lane reason: duplicate-retired", std::string(g.lane_reason(5520)) == "duplicate-retired");
        feed(&g, update(5, "300", 2, {5}));
        g.set_lanes(lanes, 5600);
        ok("no lanes on a reroute", g.lanes(5600).empty());
        feed(&g, maneuver(5, 1, "C"));
        feed(&g, update(1, "100", 2, {5}));
        g.set_lanes(lanes, 5700);
        ok("a row without a UID can match a retired row", std::string(g.lane_reason(5700)) == "duplicate-retired");
        g.set_lanes(lanes, 5700, 43);
        ok("a right lane cannot suggest a left turn", g.lanes(5700).empty());
        ok("lane reason: no-matching-turn", std::string(g.lane_reason(5700)) == "no-matching-turn");
    }
    {
        PhoneGuidance g;
        const auto &list = g.list(PhoneGuidance::CarPlay);
        feed(&g, maneuver(4, 2, "Market"));
        feed(&g, update(3, "", 0, {}, 1));
        feed(&g, update(1, "", 2, {4, 5}, 1 | 128));
        auto gap = [&](uint32_t metres) { feed(&g, maneuver(5, 1, "Park", "650", 4, 0, 0x7FFF, "", metres)); };
        gap(200);
        ok("never show just the following distance", list.size() == 2 && list[0].following == Maneuver::None);
        feed(&g, update(0, "150", 2, {}, 8 | 16));
        ok("include the next turn at 200 metres, with phone display units",
           list.size() == 2 && list[0].following == Maneuver::Left && list[0].following_distance == "650 ft" &&
               list[0].following_road == "Park");
        for (auto metres : {201, 0}) {
            gap(metres);
            ok("far or unknown gap hides second turn", list.size() == 2 && list[0].following == Maneuver::None);
        }
        gap(80);
        feed(&g, update(4, "", 0, {}, 1));
        ok("locating retains the current instruction only",
           list.size() == 2 && list[0].road == "Market" && list[0].following == Maneuver::None);
        feed(&g, update(5, "", 0, {}, 1));
        ok("a sparse reroute suppresses old directions and holds ownership", list.empty() && g.pick(1) == PhoneGuidance::CarPlay);
        feed(&g, maneuver(4, 1, "New"));
        feed(&g, update(3, "", 0, {}, 1));
        feed(&g, update(1, "", 0, {4, 5}, 1 | 128));
        ok("reused indices after reroute need fresh descriptions and distance",
           list.size() == 1 && list[0].road == "New" && list[0].distance.empty() && list[0].following == Maneuver::None);
        feed(&g, update(1, "", 0, {}, 64));
        ok("explicit zero count without list clears the instruction", list.empty());
        feed(&g, update(2, "90", 2, {4}));
        feed(&g, maneuver(4, 2, "Restart"));
        feed(&g, update(0, "50", 2, {4}, 128 | 8 | 16));
        feed(&g, update(6, "", 0, {}, 1));
        ok("partial updates before proceed-to-route are kept",
           list.size() == 1 && list[0].road == "Restart" && list[0].distance == "50 m");
    }
    {
        PhoneGuidance g;
        /* six manoeuvres, each with its own distance from the one before */
        ok("CarPlay's manoeuvres come before the update that lists them",
           feed(&g, maneuver(4, 2, "Rua Um", "120", 2)) && feed(&g, maneuver(5, 1, "Rua Dois", "450", 2)) &&
               feed(&g, maneuver(6, 49, "Rua Tres", "1.2", 0)) && feed(&g, maneuver(7, 13, "A1", "3", 0)) &&
               feed(&g, maneuver(8, 30, "Rotunda", "800", 2, 0, 90)) && feed(&g, maneuver(9, 12, "", "50", 2, 0, 0x7FFF, "Destino")));
        ok("before an update: not active", !g.active(PhoneGuidance::CarPlay) && g.pick(1) == -1);
        feed(&g, update(1, "300", 2, {4, 5, 6, 7, 8, 9}));
        const std::vector<Maneuver> &l = g.list(PhoneGuidance::CarPlay);
        ok("the current list in order, all six", l.size() == 6 && l[0].kind == Maneuver::Right && l[1].kind == Maneuver::Left &&
                                                     l[2].kind == Maneuver::SlightLeft && l[3].kind == Maneuver::KeepLeft &&
                                                     l[4].kind == Maneuver::Roundabout && l[5].kind == Maneuver::Arrive);
        ok("the first with the update's distance, the others their own",
           l.size() == 6 && l[0].distance == "300 m" && l[1].distance == "450 m" && l[2].distance == "1.2 km" &&
               l[4].distance == "800 m");
        ok("the road after it, else the description", l.size() == 6 && l[0].road == "Rua Um" && l[5].road == "Destino");
        ok("active, followed for CarPlay only", g.active(PhoneGuidance::CarPlay) && g.pick(1) == PhoneGuidance::CarPlay);
        ok("not while Android Auto, the car's navigation or no one guides, nor while not known",
           g.pick(2) == -1 && g.pick(0) == -1 && g.pick(-1) == -1 && g.pick(3) == -1);
        /* an update with only the distance: the list is kept */
        feed(&g, update(0, "250", 0, {}, 8));
        ok("an update with the distance alone keeps the list, the units, the state",
           g.list(PhoneGuidance::CarPlay).size() == 6 && g.list(PhoneGuidance::CarPlay)[0].distance == "250 m");
        feed(&g, update(1, "90", 2, {5, 6, 7, 8, 9}));
        ok("the next update: the turn passed, the left next", g.list(PhoneGuidance::CarPlay).size() == 5 &&
                                                                    g.list(PhoneGuidance::CarPlay)[0].kind == Maneuver::Left &&
                                                                    g.list(PhoneGuidance::CarPlay)[0].distance == "90 m");
        feed(&g, update(5, "90", 2, {12, 13}));
        ok("rerouting, the new manoeuvres not described yet: an empty list, still active",
           g.list(PhoneGuidance::CarPlay).empty() && g.active(PhoneGuidance::CarPlay));
        feed(&g, maneuver(12, 47, "Rua Nova"));
        ok("descriptions stay hidden during rerouting", l.empty());
        feed(&g, update(1, "", 0, {}, 1));
        ok("described and active: the list again, cut before the one not described",
           g.list(PhoneGuidance::CarPlay).size() == 1 && g.list(PhoneGuidance::CarPlay)[0].kind == Maneuver::SharpLeft);
        feed(&g, update(2, "", 2, {}));
        ok("arrived: no manoeuvre, not active", g.list(PhoneGuidance::CarPlay).empty() && !g.active(PhoneGuidance::CarPlay) &&
                                                    g.pick(1) == -1);
        feed(&g, update(1, "100", 2, {12}));
        ok("the manoeuvres forgotten on arriving", g.list(PhoneGuidance::CarPlay).empty());
        feed(&g, maneuver(12, 47, "Rua Nova"));
        g.gone(PhoneGuidance::CarPlay);
        ok("its process gone: not active, the route box again", !g.active(PhoneGuidance::CarPlay) && g.pick(1) == -1 && g.pick(-1) == -1);
    }
    {
        PhoneGuidance g;
        const auto &list = g.list(PhoneGuidance::CarPlay);
        feed(&g, maneuver(4, 2, "First"));
        feed(&g, maneuver(5, 1, "Second"));
        feed(&g, update(1, "10", 2, {4, 5}));
        feed(&g, update(1, "", 0, {5}, 128));
        ok("a list-only advance drops the countdown", list.size() == 1 && list.front().distance.empty());
        feed(&g, update(5, "12", 2, {5}));
        feed(&g, maneuver(5, 2, "New"));
        feed(&g, update(1, "", 0, {}, 1));
        ok("reroute echo cannot supply a recycled index's distance",
           list.size() == 1 && list.front().road == "New" && list.front().distance.empty());
        feed(&g, maneuver(4, 2, "First"));
        feed(&g, update(1, "", 0, {}));
        feed(&g, update(1, "150", 2, {4}));
        ok("zero count with empty list drops descriptions", list.empty());
        feed(&g, maneuver(4, 2, "Fresh"));
        feed(&g, update(1, "", 0, {}, 128));
        feed(&g, update(1, "", 0, {}, 64));
        feed(&g, update(1, "", 0, {4}, 128));
        ok("zero count after list clear drops descriptions", list.empty());
        feed(&g, maneuver(4, 2, "Keep"));
        for (uint16_t i = 5; i < 305; ++i)
            feed(&g, maneuver(i, 2, "Next"));
        ok("cache eviction protects active turns", list.size() == 1 && list.front().road == "Keep");
        feed(&g, update(1, "120", 2, {304}));
        ok("more than 256 turns", list.size() == 1 && list.front().road == "Next");
    }
    {
        PhoneGuidance g;
        const std::vector<uint8_t> list = event_list({turn("200", 4, "Rua Um", 5), roundabout("1,2", 1, "Rotunda", 270, 3),
                                                      fork("3", 1, "A2", 1), turn("600", 4, "Rua Quatro", 3),
                                                      turn("2", 1, "Rua Cinco", 6), destination("4", 1, "Destino", 3)});
        ok("Android Auto's addEventsOnRoute", feed(&g, someip(11, list), 200));
        const std::vector<Maneuver> &l = g.list(PhoneGuidance::AndroidAuto);
        ok("its six events, each with its distance and road",
           l.size() == 6 && l[0].kind == Maneuver::Right && l[0].distance == "200 m" && l[0].road == "Rua Um" &&
               l[1].kind == Maneuver::Roundabout && l[1].exit_deg == -90 && l[1].distance == "1,2 km" &&
               l[2].kind == Maneuver::KeepLeft && l[3].kind == Maneuver::SlightLeft && l[5].kind == Maneuver::ArriveRight);
        ok("followed for Android Auto, not for CarPlay", g.pick(2) == PhoneGuidance::AndroidAuto && g.pick(1) == -1);
        feed(&g, someip(13, event_list({turn("150", 4, "Rua Um", 5)})), 200);
        ok("updateEventsOnRoute replaces the list", g.list(PhoneGuidance::AndroidAuto).size() == 1 &&
                                                        g.list(PhoneGuidance::AndroidAuto)[0].distance == "150 m");
        feed(&g, update(1, "300", 2, {}), 100, 30);
        ok("both reporting: each followed only for its own provider",
           g.pick(1) == PhoneGuidance::CarPlay && g.pick(2) == PhoneGuidance::AndroidAuto && g.pick(-1) == -1);
        Payload active;
        active.u32(1).u32(2);
        feed(&g, someip(9, active.b), 200);
        ok("active from the same sender keeps the turn", g.pick(2) == PhoneGuidance::AndroidAuto && l.size() == 1);
        feed(&g, someip(9, active.b), 201);
        ok("a new Android Auto sender waits for its own events",
           g.pid(PhoneGuidance::AndroidAuto) == 201 && g.pick(2) == -1 && l.empty() && g.pick(1) == PhoneGuidance::CarPlay);
        feed(&g, someip(11, list), 200);
        ok("a new sender can start with events", g.pick(2) == PhoneGuidance::AndroidAuto && l.size() == 6);
        Payload state;
        state.u32(0).u32(2);
        feed(&g, someip(9, state.b), 200);
        ok("setGuidanceState inactive: no manoeuvres, not active",
           g.list(PhoneGuidance::AndroidAuto).empty() && !g.active(PhoneGuidance::AndroidAuto) && g.pick(2) == -1);
        std::vector<uint8_t> cut = list;
        cut.resize(cut.size() / 2);
        feed(&g, someip(11, cut), 200);
        ok("a list cut short: ignored", g.list(PhoneGuidance::AndroidAuto).empty() && !g.active(PhoneGuidance::AndroidAuto));
        ok("a payload of garbage: no fault", feed(&g, someip(13, std::vector<uint8_t>(64, 0xFF)), 200));
        ok("another method: nothing changes", feed(&g, someip(12, {0, 0, 0, 1}), 200) && !g.active(PhoneGuidance::AndroidAuto));
    }

    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    {   /* the route for other apps (route_share.h): numbers, no name */
        PhoneGuidance g;
        const auto feed = [&](const Dgram &d) { return g.on_datagram(d.b.data(), d.b.size(), 7, 0); };
        const auto at = [](uint8_t state, uint32_t metres, const std::vector<uint16_t> &list, uint16_t fields) {
            Dgram d(kHookCarPlayUpdate);
            d.u16(fields).u8(state).u8(0).u32(metres).u8(2).u16((unsigned)list.size()).str("300").str("Rua Secreta");
            d.u16((unsigned)list.size());
            for (uint16_t i : list)
                d.u16(i);
            return d;
        };
        const uint16_t all = 1 | 4 | 8 | 16 | 32 | 64 | 128;
        ok("no route yet", g.route(1).empty() && g.step_log().empty());
        feed(at(1, 312, {4, 5}, all));
        ok("a step not described is not told", g.route(1).empty() && g.step_log().empty());
        Dgram ring(kHookCarPlayManeuver);
        ring.u16(1 | 2 | 4 | 8 | 64 | 128 | 256).u16(4).u8(29).u8(0).u8(1).u16((uint16_t)(int16_t)-85);
        ring.u32(900).u8(2).str("").str("Rua Secreta").str("Na rotunda").u8(2).u16((uint16_t)(int16_t)90).u16(5);
        feed(ring);
        const std::string first = "\"source\":\"carplay\",\"metres\":312,\"steps\":[{\"id\":4,\"type\":29,\"side\":0,\"junction\":1,"
                                  "\"exit_angle\":-85,\"between\":900,\"angles\":[90,5]}";
        ok("the metres, the exit's angle and the other arms'", g.route(1) == first + "]");
        ok("the log's step has no name", g.step_log() == "type 29 junction 1 exit angle given arms 2 between given, list 2 described 1");
        feed(maneuver(5, 2, "Rua Secreta", "", 2, 0, 0x7FFF, "", 120));
        ok("the step after it", g.route(1) == first + ",{\"id\":5,\"type\":2,\"side\":0,\"junction\":0,\"between\":120,\"angles\":[]}]" ||
                                g.route(1) == first + ",{\"id\":5,\"type\":2,\"side\":0,\"between\":120,\"angles\":[]}]");
        ok("another provider's route is not the phone's", g.route(0).empty() && g.route(2).empty());
        feed(at(1, 298, {}, 4));
        ok("the distance alone", g.route(1).find("\"metres\":298,\"steps\":[{\"id\":4,") != std::string::npos);
        feed(at(1, 0, {5}, 128));
        ok("the next step before its distance: none", g.route(1).find("metres") == std::string::npos &&
                                                      g.route(1).find("\"id\":5,") != std::string::npos);
        feed(at(1, 118, {}, 4));
        ok("and then its own", g.route(1).find("\"metres\":118,") != std::string::npos);
        feed(at(5, 0, {}, 1));
        ok("nothing while the phone works out another route", g.route(1).empty());
        feed(at(0, 0, {}, 1));
        ok("nor after its end", g.route(1).empty() && g.step_log().empty());
    }
    return failures ? 1 : 0;
}
