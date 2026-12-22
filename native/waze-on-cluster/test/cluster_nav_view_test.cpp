// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test of the cluster's navigation view (cluster_nav_view.h): the
 * navigation display type read from KombiIF's statusConfigurationKombi5
 * payload, 9 bytes as BMW's KombiIF proxy reads it, each value and payloads
 * of other lengths or values not taken; and the status's cause, only while
 * the turn card is on and the navigation guides, for Off and Assisted
 * Driving View, none for Route preview, Map view or a view not known. */
#include <cstdio>
#include <string>

#include "cluster_nav_view.h"
#include "hud_sources.h"
#include "hud_events.h"
#include "event_payload.h"

using namespace woc;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static void hud_sources()
{
    HudMarkerSignal gps;
    uint8_t hud[12] = {2, 0, 0, 1};
    using Marker = HudMarkerSignal;
    ok("030 marker needs an actual selection", gps.state(0) == Marker::NoHud);
    gps.selection(hud, sizeof hud);
    ok("030 marker needs a current fix", gps.state(0) == Marker::NoFix);
    gps.fix(3, 500);
    ok("030 marker expires without another GNSS sample", gps.state(2999) == Marker::Ready &&
       gps.state(3000) == Marker::NoFix && gps.state(490) == Marker::NoFix);
    gps.fix(2, 4000);
    ok("030 marker accepts a fresh 2D fix", gps.state(4000) == Marker::Ready);
    gps.fix(-1, 4001);
    ok("030 marker drops an invalidated fix immediately", gps.state(4001) == Marker::NoFix);
    gps.fix(3, 4010);
    hud[3] = 0;
    gps.selection(hud, 12);
    ok("030 marker respects reduced mode", gps.state(4010) == Marker::Mode);
    hud[3] = 2;
    gps.selection(hud, 12);
    ok("030 marker supports individual mode", gps.state(4010) == Marker::Ready);
    for (unsigned screen : {1, 2, 3, 6, 7}) {
        hud[5] = screen;
        gps.selection(hud, 12);
        ok("030 leaves the standscreen to KOMBI", gps.state(4010) == Marker::Mode);
    }
    hud[5] = 0;
    for (unsigned sport : {2, 3, 4, 5, 6, 15, 255}) {
        hud[10] = sport;
        gps.selection(hud, sizeof hud);
        ok("030 reserves shift lights and sport views", gps.state(4010) != Marker::Ready);
    }
    hud[10] = 1;
    for (unsigned extra : {0, 1, 2, 3, 4, 5, 6, 7}) {
        hud[11] = extra;
        gps.selection(hud, sizeof hud);
        ok("030 reserves sport, off-road and unknown displays", (gps.state(4010) == Marker::Ready) == (extra <= 3));
    }
    hud[11] = 0;
    HudWarning warning;
    uint8_t message[10] = {0xc7, 0xab, 0, 0xf0, 0x11, 0x42, 0x02, 0xef};
    for (unsigned id = 1; id <= 18; ++id) {
        message[2] = id;
        ok("030 warning requests suppress our overlay",
           warning.update(message, 8) && warning.active && warning.symbol == int(id) && std::string(warning.name()) != "unknown");
    }
    for (unsigned id : {19, 253, 254, 255}) {
        message[2] = id;
        ok("030 an unknown symbol cannot dismiss an active warning", !warning.update(message, 8) && warning.active);
    }
    message[2] = 0;
    ok("030 a short or missing warning update is not a clear",
       !warning.update(message, 7) && !warning.update(message, 9) &&
       !warning.update(message, 10) && !warning.update(nullptr, 8) && warning.active);
    ok("030 explicit clear allows overlay", warning.update(message, 8) && !warning.active);
    {
        HudAlerts alerts;
        auto &ems = alerts.emergency;
        uint8_t request[7] = {1, 25, 0};
        ok("030 a call or timer alone is not a request for a display",
           ems.update(request, 7) && !alerts.blocked() && std::string(ems.name()) == "clear");
        request[0] = 0;
        request[1] = 0;
        request[2] = 1;
        ok("030 initial emergency stop display suspends the overlay",
           ems.update(request, 7) && alerts.blocked() && std::string(ems.name()) == "initial");
        request[2] = 2;
        ok("030 stop countdown stays protected even at zero seconds",
           ems.update(request, 7) && alerts.blocked() && std::string(ems.name()) == "countdown");
        for (unsigned id : {3, 13, 14, 15, 255}) {
            request[2] = id;
            ok("030 unknown emergency display cannot release an active request",
               !ems.update(request, 7) && alerts.blocked() && std::string(ems.name()) == "unknown");
        }
        request[2] = 0;
        bool ignored = !ems.update(nullptr, 7) && !ems.update(message, sizeof message);
        for (size_t len = 0; len < 7; ++len)
            ignored &= !ems.update(request, len);
        alerts.disconnected();
        ok("030 emergency display survives malformed updates and service loss", ignored && alerts.blocked());
        message[2] = 11;
        alerts.warning.update(message, 8);
        ok("030 clearing the emergency request cannot override a collision warning",
           ems.update(request, 7) && alerts.blocked());
        request[2] = 1;
        ems.update(request, 7);
        message[2] = 0;
        ok("030 clearing a collision warning cannot override the emergency request",
           alerts.warning.update(message, 8) && alerts.blocked());
        request[2] = 0;
        ok("030 both explicit clears restore eligibility", ems.update(request, 7) && !alerts.blocked());
    }
    gps.selection(hud, 11);
    ok("030 marker rejects incomplete selection", gps.state(4011) == Marker::NoHud);
    hud[0] = 1;
    gps.selection(hud, 12);
    ok("030 marker requires backlight ready", gps.state(4011) == Marker::NoHud);
    gps.selection(nullptr, 12);
    ok("030 marker clears on KombiIF loss", gps.state(4011) == Marker::NoHud);
    // One 40-byte detected object, one 13-byte lane, empty extension list.
    uint8_t bytes[142] = {};
    bytes[11] = 1;
    bytes[47] = 2;
    bytes[80] = 40;
    bytes[120] = 1;
    bytes[124] = 13;
    bytes[129] = 1;
    bytes[134] = 0x40;
    bytes[135] = 0x60;
    HudSources::Scene scene{};
    ok("030 scene: independently parse ACC target, lane and maneuver",
       HudSources::scene(bytes, sizeof bytes, &scene) && scene.display == 1 && scene.available == 1 &&
       scene.objects == 1 && scene.following == 1 && scene.maneuver == 2);
    bool rejects = true;
    for (size_t i = 0; i < sizeof bytes; ++i)
        rejects &= !HudSources::scene(bytes, i, &scene);
    ok("030 scene: reject every truncated prefix", rejects);
    bytes[77] = 255;
    ok("030 scene: reject oversized list", !HudSources::scene(bytes, sizeof bytes, &scene));
    bytes[77] = 0;
    bytes[134] = 0x7f;
    bytes[135] = 0xc0;
    const char *failure = nullptr;
    ok("030 scene: reject NaN width", !HudSources::scene(bytes, sizeof bytes, &scene, &failure) &&
       failure && std::string(failure) == "lane");
    bytes[11] = 3;
    ok("030 scene: distinguish display from geometry", !HudSources::scene(bytes, sizeof bytes, &scene, &failure) &&
       failure && std::string(failure) == "display");
    uint8_t pos[67] = {};
    ok("030 GNSS: only the 59-byte wire layout", HudSources::fix(nullptr, 59) < 0 &&
       HudSources::fix(pos, 58) < 0 && HudSources::fix(pos, 67) < 0 && HudSources::fix(pos, 59) == 0);
    pos[3] = 3;
    ok("030 GNSS: coordinates unavailable", HudSources::fix(pos, 59) == 0);
    pos[21] = 1;
    pos[42] = 4;
    ok("030 GNSS: valid zero coordinates", HudSources::fix(pos, 59) == 3);
    pos[3] = 2;
    pos[23] = 0x40;
    pos[24] = 0x00;
    pos[31] = 0x40;
    pos[32] = 0x45;
    ok("030 GNSS: big endian 2D fix", HudSources::fix(pos, 59) == 2);
    pos[32] = 0x57;
    ok("030 GNSS: reject invalid latitude", HudSources::fix(pos, 59) < 0);
    pos[32] = 0x45;
    pos[23] = 0x7f;
    pos[24] = 0xf8;
    ok("030 GNSS: reject NaN longitude", HudSources::fix(pos, 59) < 0);
    pos[23] = pos[24] = 0;
    pos[42] = 7;
    ok("030 GNSS: reject unknown height unit", HudSources::fix(pos, 59) < 0);
}

static void hud_events()
{
    using namespace woc_test;
    Payload links;
    links.zeros(218);
    for (unsigned offset : {14u, 52u, 104u, 142u, 180u})
        links.b[offset] = 1;
    auto d = head("100", 4, "A", 2);
    d.u8(0).u8(90).u8(1).u32(2).raw(event(2, links));
    Payload screens, packet;
    screens.screen("IC.RB.Main", {turn("120", 4, "A", 5), event(18, Payload{}), event(19, Payload{})});
    screens.screen("CID.WidgetRB.Big", {event(5, d), event(21, Payload{})});
    packet.u32(screens.b.size()).raw(screens).zeros(32);
    HudEvents result;
    auto &b = packet.b;
    ok("030 views: all screens, including later union tags",
       HudEvents::parse(b.data(), b.size(), &result) && result.views == 2 && result.events == 5 &&
       result.kinds[18] == 1 && result.kinds[19] == 1 && result.kinds[21] == 1 &&
       result.nil == 1 && result.links == 1 && result.valid == 1);
    bool rejects = true;
    for (size_t i = 0; i < b.size(); ++i)
        rejects &= !HudEvents::parse(b.data(), i, &result);
    ok("030 views: reject truncated packet", rejects);
    b[4] = 255;
    ok("030 views: invalid view length leaves counts intact",
       !HudEvents::parse(b.data(), b.size(), &result) && result.events == 5);
    links.b[180] = 0;
    Payload fork_data;
    fork_data.u32(1).raw(event(2, links)).u32(0);
    result.event(4, fork_data.b.data(), fork_data.b.size());
    ok("030 links: distinguish present from fully valid", result.links == 2 && result.valid == 1);
    Payload dest;
    dest.zeros(26).str("20").zeros(20).u8(1).zeros(42).u32(4).u32(1).zeros(13);
    ok("030 destination: validity only", HudEvents::destination(dest.b.data(), dest.b.size()) == 1);
    dest.b[56] = 0;
    ok("030 destination: no position", HudEvents::destination(dest.b.data(), dest.b.size()) == 0);
    dest.b[26] = 255;
    ok("030 destination: bad string length", HudEvents::destination(dest.b.data(), dest.b.size()) == -1);
}

int main()
{
    hud_sources();
    hud_events();
    /* u32 content, u8 preselection, u8 navigation display type, u8 brightness,
     * u8 entertainment display, u8 rev counter display */
    uint8_t p[] = {0xff, 0xff, 0xff, 0xfe, 0x0e, 0x00, 0x00, 0x06, 0x00};
    bool all = true;
    for (int v = 0; v <= 3; v++) {
        p[5] = (uint8_t)v;
        all = all && cluster_nav_view(p, sizeof p) == v;
    }
    ok("the sixth byte is the navigation display type: Off, Route preview, Map view, Assisted Driving View", all);
    p[5] = 14;
    ok("no change (14): not known", cluster_nav_view(p, sizeof p) == -1);
    p[5] = 15;
    ok("not filled (15): not known", cluster_nav_view(p, sizeof p) == -1);
    p[5] = 2;
    ok("8 or 10 bytes: not known", cluster_nav_view(p, 8) == -1 && cluster_nav_view(p, 10) == -1);
    ok("nothing: not known", cluster_nav_view(nullptr, 0) == -1);

    ok("card on, guiding, Off: off", std::string(turn_card_blocked(true, 1, kNavViewOff)) == "off");
    ok("card on, guiding, Assisted Driving View: assisted_driving_view",
       std::string(turn_card_blocked(true, 1, kNavViewAssisted)) == "assisted_driving_view");
    ok("Route preview or Map view: no cause", !*turn_card_blocked(true, 1, kNavViewRoutePreview) &&
                                                  !*turn_card_blocked(true, 1, kNavViewMap));
    ok("a view not known: no cause", !*turn_card_blocked(true, 1, -1));
    ok("the card off: no cause", !*turn_card_blocked(false, 1, kNavViewOff));
    ok("not guiding or guiding not known: no cause",
       !*turn_card_blocked(true, 0, kNavViewOff) && !*turn_card_blocked(true, -1, kNavViewAssisted));

    std::printf("%s\n", failures ? "FAILED" : "all ok");
    return failures ? 1 : 0;
}
