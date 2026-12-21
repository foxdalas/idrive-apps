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

using namespace woc;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static void hud_sources()
{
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
    ok("030 scene: reject NaN width", !HudSources::scene(bytes, sizeof bytes, &scene));
    uint8_t pos[67] = {};
    ok("030 GNSS: unknown layout vs no fix", HudSources::fix(pos, 66) < 0 && HudSources::fix(pos, 67) == 0);
    pos[3] = 3;
    pos[21] = 1;
    ok("030 GNSS: valid zero coordinates", HudSources::fix(pos, 67) == 3);
    pos[31] = 0x40;
    pos[32] = 0x57;
    ok("030 GNSS: reject invalid latitude", HudSources::fix(pos, 67) < 0);
}

int main()
{
    hud_sources();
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
