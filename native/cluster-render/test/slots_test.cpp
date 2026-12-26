/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Host test for slot arbitration (slots.h): a slot is requested once while
 * any layer wants it and released only after none has for linger_ms, so
 * clients coming and going cause no display traffic; content of the stock
 * HMI is yielded to unless a layer contends, which retries on the 2/5/10/20/30
 * s ladder, reset after 30 s shown; content of anything else is always
 * yielded to; a slot the table names as held is not asked for; refusals and
 * no answer retry on the ladder; requests are spaced; the display service
 * going away takes every target down and its return maps the wanted ones
 * again after the settle time; two targets sharing a scene id are never up
 * together. A shown target whose slot lists a content not ours that is
 * unmapped within kHiddenWindowMs of its failed fetch is unmapped and
 * mapped again once the table reports it unmapped, once per failed fetch
 * (Hidden slot). With tables of one row per mapping, as the car reports them:
 * the holder is the row shown; a parked target stays mapped with no
 * timeout until shown; a contending target parked behind the stock HMI's
 * content unmaps it as the HMI, 1.5 s apart four times, then 10 s, then
 * every 30 s, the count starting over after 10 s shown or a release and the
 * spacing never under 1.5 s, brief shows not ending the back-off, never foreign content, never without a
 * contending layer, never in another slot; a released target is idle;
 * nothing is asked for while the table reports the slot disabled (for at
 * most 30 s after that report), a request left unanswered by a lock is
 * taken down when the slot is free again, and a locked slot coming back is
 * asked for at once. Warm scenes: a target's scene is
 * published once and kept across releases, losses and the display service
 * going; a target with the same scene id takes it down only when it needs
 * the id. After a release the next request waits for the display's
 * confirmation and the renderer's unsubscription, at most 1 s; a fetch failing right after the publication is
 * asked again after 250 ms, three times, then on the ladder; a scene the
 * display removed is asked for again 2 s after, and a fetch failing within
 * 300 ms of that request is asked again after 1.5 s, four times, then on
 * the ladder. Rendering: a
 * shown scene its renderer subscribed to is verified; one not subscribed
 * 1.5 s after it was shown, or after the renderer unsubscribed, is released
 * and asked for again at once, then on the ladder, its scene kept; with no
 * subscription seen since start, nothing is verified or done. Holds: asked
 * for only while the map is shown and the box is mapped in the slot, and
 * released within three passes of the map not being shown, or once the box
 * has been gone or unmapped 3 s (a take-over's unmap and the box mapped
 * again behind ours keep it held; the box coming and going keeps the
 * spacing); a take-over unmaps the shown stock content and the stock
 * contents mapped before ours or while ours was asked for, never those
 * mapped after it; the take-overs are counted; the HMI mapping its content
 * again behind ours is logged; rendering verification never releases a
 * hold; HMI content off the take-over list (the seat-belt panel) shown in
 * the slot makes it yield at once, and it is not asked for while that is
 * shown; parked there, it is never taken over or yielded to; the HMI
 * mapping the box again behind ours takes no second take-over; more than 3
 * losses within 60 s, not to a lock, give it up; a slot reported disabled
 * (a lock, or a slot the unit does not use) is not asked for, the hold
 * waiting as "slot locked", until it is enabled; after a door lock the hold
 * is asked for again and takes over again once the slot is free and the
 * map shown, at once again after a second lock; its take-overs' count
 * starts over after 10 s shown, not at a release, so the map coming and
 * going every 2 s keeps them on their steps; the map flapping spaces
 * requests 1 s and take-overs 1.5 s apart. A hold with its slot from the
 * table (guide_slots = auto) takes 0x103 or 0x105, whichever the table
 * reports the box in (each with the other disabled, as on two cars), and
 * none before the box, keeps
 * its slot when the box is unmapped or mapped in any other slot or a
 * disabled one, moves with it (released first, never two slots; each move
 * a loss; a ladder wait carried over), is asked for again after display
 * drops right after its mapping in either slot, and yields to the seat-belt
 * panel there; a
 * listed slot stays where it is. A loss
 * with the slot locked does not climb the ladder, and after a lock a
 * take-over target is asked for once the slot is not locked, with stock
 * content shown there or not. Accepted, not mapped, for any target, with
 * or without take-overs: a map the display accepted with no map status for
 * 3 s, or a parked, shown or lingering scene whose own row the slot table
 * reports unmapped (none mapped) for 3 s, is released and asked for again
 * on the ladder, or at once when the slot comes back from a lock, never
 * while it is locked; a row mapped again within the 3 s, or a parked
 * scene the stock map stays ahead of, is left alone. The panel on its own scene id: shown with
 * the map and the HUD at once, each released and asked for again in its
 * warm scene alone; falling back to the HUD's id when the display refuses
 * the scene as unknown, the map and the HUD untouched; kept on its own id
 * through display drops right after its mapping; never
 * for failed fetches, an unknown client, a removed fetch, a busy slot or a
 * removal; the HMI's speech dialog in 0x203, on the HUD's id, given way to.
 * Giving way: the map to BMW's assisted driving view in 0x111 (the hold
 * released with it), not asked for while it shows, asked for again
 * yield_ms after it goes and taken over from the stock map; the view on
 * and off five times in a minute never giving the hold up; shown under it
 * with no yield slots or a layer with yield false.
 * Giving way: the HUD as shipped to an app's pop-up in 0x321 (Traffic
 * Camera Information) and a list in 0x322, not asked for while they show,
 * asked for again yield_ms after they go, never for a row listed unmapped
 * or free; a pop-up in 0x321 left alone with hud_yield_slots = 0x322;
 * never to route guidance (BMW's, in its own
 * slot or a yield slot, and the turn box); to nothing while a layer has
 * yield false, and asked for again at once when one sets it while waiting.
 * Kept through a lock, with a port that keeps fetched scenes: a shown or
 * parked target (map, panel, HUD, guide hold) lost to a lock, or refused
 * or unmapped with no map status in a locked slot, is kept: nothing
 * released, asked for or flushed while locked; the first report of its
 * slot unlocked re-maps it (no fetch, no resend), at most once a second;
 * the stock map shown first is taken over at once, later take-overs on
 * their steps; a refused re-map falls back to a release and a full request
 * 1 s after the re-map, a dropped fetch to one at once; a parked target
 * that yields is released, not kept; a hold whose slot the lock left alone
 * is released as the map goes; a lock over 3 min, the heartbeat
 * replies stopping, nothing wanting it or the display service going
 * release it; a kept scene id is never taken by another target. Stalled
 * fetches, subscriptions not observable: a fetch accepted and never
 * completed is taken down at 5 s, its scene republished from the second in
 * a row (a no answer after one counting, no answers alone not), the framework reconnected once at the third and again at the
 * sixth, two targets stalling together reconnecting once; the count starts
 * over after a fetch completes, a showing, or while not wanted. The boot
 * hold: nothing asked for before the stock HMI's content is mapped (our own
 * scene ids not counting) or 10 s; at once when it is, at 1 s when the
 * first table has it, and no hold without a slot table. Preload, with a
 * port that keeps a fetch unmapped: the first preload layer publishes the
 * scene and fetches it with no map (loading, then loaded), staged and
 * flushed, with no traffic after; wanted, the loaded scene is mapped with
 * no fetch; its linger over, or parked with nothing wanting it, it is
 * unmapped and loaded again, or released when the port has lost the
 * fetch; the last preload layer gone releases it; a warm scene's resend
 * is charged at the load's fetch; a fetch the display drops, a refused or
 * stalled load and the heartbeat replies stopping load it again on the
 * ladder (no incident; a stall counted), which starts over after 30 s
 * loaded; the display service gone and back loads it after the settle
 * time; a target wanting its scene id has it released first, and no load
 * goes while that target is wanted or holds the id; a lock leaves it
 * loaded, and wanted then it waits until the slot is back; a kept target
 * nothing wants is loaded; a pop-up while loading releases the load,
 * never loaded without a fetch; after an unmap a report of its own row
 * still mapped counts as ours, and one that stays so 3 s releases it and
 * loads it again on the ladder; stalled loads nothing wants never
 * reconnect the framework, a wanted target's third stall in a row does. A
 * target with no preload layer, or a port that cannot keep a fetch, is as
 * without preload, also waiting on the ladder while another target with
 * its scene id is wanted. The HUD with an alternate slot (hud_slot = auto),
 * on recorded and F40-like slot tables: hud_auto() below. */
#include <algorithm>
#include <cstdio>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include <unistd.h>

#include "../src/log.h"
#include "../src/slots.h"

using namespace crs;

static int failures;
static std::vector<std::string> calls;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static std::string joined()
{
    std::string s;
    for (auto &c : calls) s += (s.empty() ? "" : "; ") + c;
    calls.clear();
    return s;
}

static bool calls_are(const std::string &want)
{
    const std::string got = joined();
    if (got == want)
        return true;
    std::printf("     got  \"%s\"\n     want \"%s\"\n", got.c_str(), want.c_str());
    return false;
}

struct FakePort : Port {
    bool up = true;
    bool confirm = true;
    bool available() const override { return up; }
    bool confirmed(const TargetSpec &) const override { return confirm; }
    /* By target name: when the display accepted its map (Port::accepted_ms). */
    std::map<std::string, int64_t> accepted;
    int64_t accepted_ms(const TargetSpec &t) const override
    {
        auto a = accepted.find(t.name);
        return a == accepted.end() ? -1 : a->second;
    }
    void request(const TargetSpec &t) override { calls.push_back("request " + t.name); }
    void release(const TargetSpec &t) override { calls.push_back("release " + t.name); }
    /* Kept through a lock (Port::keep): only when keeps; remap sends
     * nothing once the display has dropped the fetch (!fetched). */
    bool keeps = false, fetched = true;
    bool keep(const TargetSpec &t) override
    {
        if (keeps)
            calls.push_back("keep " + t.name);
        return keeps;
    }
    bool remap(const TargetSpec &t, int64_t) override
    {
        calls.push_back("remap " + t.name + (fetched ? "" : " (not fetched)"));
        return fetched;
    }
    void take_over(const TargetSpec &t, uint64_t content) override
    {
        char b[24];
        std::snprintf(b, sizeof b, "0x%llx", (unsigned long long)content);
        calls.push_back("take over " + t.name + " " + b);
    }
    void refresh_slots() override { calls.push_back("slots?"); }
    /* By target name: the display accepted its fetch and never completed
     * it (Port::fetch_accepted). */
    std::map<std::string, bool> fetching;
    bool fetch_accepted(const TargetSpec &t) const override
    {
        auto f = fetching.find(t.name);
        return f != fetching.end() && f->second;
    }
    /* The boot hold applies (Port::slot_table). */
    bool table = false;
    bool slot_table() const override { return table; }
    /* Preload (Port::preloads): a load is a fetch alone; an unmap keeps the
     * fetch, false once the display has dropped it (!fetched). */
    bool preloads_ok = false;
    bool preloads() const override { return preloads_ok; }
    void load(const TargetSpec &t) override { calls.push_back("load " + t.name); }
    bool unmap(const TargetSpec &t) override
    {
        calls.push_back("unmap " + t.name + (fetched ? "" : " (not fetched)"));
        return fetched;
    }
};

struct FakeScenes : Scenes {
    bool fail = false;
    bool publish(const TargetSpec &t, std::string *err) override
    {
        calls.push_back("publish " + t.name);
        if (fail) *err = "refused";
        return !fail;
    }
    void unpublish(const TargetSpec &t) override { calls.push_back("unpublish " + t.name); }
    int resends = 0;
    void resent(const TargetSpec &, int64_t) override { resends++; }
};

static const uint64_t kMapScene = 0x010004f0, kPanelScene = 0x01000400;
static const uint64_t kMapSlot = 0x100, kPanelSlot = 0x203, kHudSlot = 0x323;
static const uint64_t kStockMap = 0x01000101;   /* an HmiMain3D scene */
static const uint64_t kHmiMap = 0x01000300;     /* the HMI's map in Map view (VERIFIED) */

struct Rig {
    FakePort port;
    FakeScenes scenes;
    SlotManager m{&port, &scenes};
    int64_t now = 100000;
    explicit Rig(std::vector<uint64_t> map_yield_slots = {})
    {
        TargetSpec map;
        map.name = "map"; map.slot = kMapSlot; map.scene_id = kMapScene; map.width = 1088; map.height = 480;
        map.linger_ms = 2000;
        map.take_over_stock = true;
        map.yield_slots = map_yield_slots;
        TargetSpec panel;
        panel.name = "panel"; panel.slot = kPanelSlot; panel.scene_id = kPanelScene; panel.width = 1920;
        panel.height = 720; panel.linger_ms = 3000;
        TargetSpec hud;
        hud.name = "hud"; hud.slot = kHudSlot; hud.scene_id = kPanelScene; hud.width = 800; hud.height = 480;
        m.add(map);
        m.add(panel);
        m.add(hud);
    }
    void run(int64_t ms, int64_t step = 10)
    {
        for (int64_t t = 0; t < ms; t += step) {
            now += step;
            m.tick(now);
        }
    }
    /* A report of one row: occupied, its content is shown. */
    void slot(uint64_t id, uint32_t status, uint64_t content)
    {
        SlotInfo s;
        s.slot = id; s.status = status; s.content = content; s.map_status = status == 2 ? 1 : 0;
        m.on_slots({s}, now);
    }
    /* A report of one slot as the car gives it: one row per mapping
     * (content, map status), the slot's status in each. */
    void rows(uint64_t id, uint32_t status, std::vector<std::pair<uint64_t, uint32_t>> mappings)
    {
        std::vector<SlotInfo> t;
        for (const auto &mp : mappings) {
            SlotInfo s;
            s.slot = id; s.status = status; s.content = mp.first; s.map_status = mp.second;
            t.push_back(s);
        }
        m.on_slots(t, now);
    }
    TargetState state(int i) const { return m.status(i).state; }
};

static void refcount_and_linger()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("a wanted target is published and requested", calls_are("publish map; request map") &&
                                                         r.state(0) == TargetState::Acquiring);
    r.m.on_shown(kMapScene, r.now);
    ok("and shown once the display says so", r.state(0) == TargetState::Shown && r.m.published(0));
    /* A second client, then the first leaving: still wanted (the compositor
     * ORs its layers), so nothing reaches the display. */
    r.m.want(0, true, false);
    r.run(5000);
    ok("layers coming and going while one wants it: no display traffic", calls_are(""));
    r.m.want(0, false, false);
    r.run(1000);
    ok("the last layer gone: lingering, still mapped", r.state(0) == TargetState::Lingering && calls_are(""));
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("wanted again within the linger: shown at once, no request",
       r.state(0) == TargetState::Shown && calls_are(""));
    r.m.want(0, false, false);
    r.run(1990);
    ok("not released before linger_ms", r.state(0) == TargetState::Lingering && calls_are(""));
    r.run(20);
    ok("released after linger_ms: released, its scene kept published", calls_are("release map") &&
           r.state(0) == TargetState::Idle && !r.m.requested(0) && r.m.published(0));
}

static void timeout_and_ladder()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    joined();
    r.run(4990);
    ok("no answer: still acquiring before 5 s", r.state(0) == TargetState::Acquiring);
    r.run(20);
    ok("no answer for 5 s: taken down, waiting 2 s",
       calls_are("release map") && r.state(0) == TargetState::Waiting &&
           r.m.status(0).retry_ms == r.now + 2000 - 10);
    r.run(1980);
    ok("nothing before the 2 s retry", calls_are(""));
    r.run(20);
    ok("requested again after 2 s", calls_are("request map"));
    r.m.on_refused(kMapScene, Refusal::NoSlot, "E_DCSM_SLOTID_UNKNOWN", r.now);
    ok("a configuration refusal retries on the ladder (5 s)",
       calls_are("release map") && r.m.status(0).retry_ms == r.now + 5000 &&
           r.m.status(0).holder == Holder::None);
    const int64_t at = r.now;
    r.run(4000);
    r.m.on_shown(kMapScene, r.now);
    ok("a late answer to a request taken down is ignored", r.state(0) == TargetState::Waiting);
    r.run(1000);
    ok("next request at the 5 s step", calls_are("request map") && r.now - at == 5000);
}

static void stock_yield()
{
    Rig r;
    r.m.want(1, true, false);   /* an overlay: yields */
    r.m.tick(r.now);
    r.m.on_shown(kPanelScene, r.now);
    joined();
    /* The stock HMI maps its speech dialog over ours. */
    r.slot(kPanelSlot, 2, 0x01000400 + 1);
    r.m.on_lost(kPanelScene, "fetch removed", r.now);
    ok("taken by the stock HMI: down, waiting for the slot to be free",
       calls_are("release panel") && r.state(1) == TargetState::Waiting &&
           r.m.status(1).holder == Holder::Stock && r.m.status(1).retry_ms == -1);
    r.run(60000);
    const std::string polled = joined();
    ok("no request while the stock HMI holds it, the table polled every 5 s",
       polled.find("request") == std::string::npos && polled.find("slots?") != std::string::npos &&
           polled.size() <= std::string("slots?; ").size() * 12);
    r.slot(kPanelSlot, 1, 0);
    r.m.tick(r.now);
    ok("requested again once the slot is free", calls_are("request panel"));
}

static void stock_contend()
{
    Rig r;
    r.m.want(0, true, true);   /* the Waze map contends */
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    const int64_t steps[] = {2000, 5000, 10000, 20000, 30000, 30000};
    bool ladder = true;
    for (int64_t step : steps) {
        r.slot(kMapSlot, 2, kStockMap);
        r.m.on_lost(kMapScene, "fetch removed", r.now);
        joined();
        const int64_t at = r.now;
        r.run(step - 10);
        ladder = ladder && calls_are("");
        r.run(10);
        ladder = ladder && calls_are("request map") && r.now - at == step;
        r.m.on_shown(kMapScene, r.now);
        r.run(1000);
    }
    ok("contending with the stock map: retries after 2, 5, 10, 20, 30, 30 s", ladder);
    r.run(30000);
    r.slot(kMapSlot, 2, kStockMap);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    joined();
    ok("30 s shown resets the ladder to 2 s", r.m.status(0).retry_ms == r.now + 2000);
}

static void foreign_always_yields()
{
    Rig r;
    r.slot(kMapSlot, 2, 0x00007777);   /* content of an app outside the service */
    r.m.want(0, true, true);
    r.m.tick(r.now);
    ok("a slot held by a foreign app is not asked for, even contending",
       calls_are("slots?") && r.state(0) == TargetState::Waiting && r.m.status(0).holder == Holder::Foreign);
    r.run(20000);
    ok("still not asked for while it holds it", joined().find("request") == std::string::npos);
    r.slot(kMapSlot, 1, 0);
    r.m.tick(r.now);
    ok("asked for once it is free", calls_are("publish map; request map"));
}

static void idle_precheck()
{
    Rig r;
    r.slot(kPanelSlot, 2, 0x01000400);   /* our panel scene id, but not ours: the speech dialog */
    r.m.want(1, true, false);
    r.m.tick(r.now);
    ok("our scene id in the slot while we publish nothing is the stock HMI's: yield",
       r.state(1) == TargetState::Waiting && r.m.status(1).holder == Holder::Stock &&
           joined().find("request") == std::string::npos);
    r.m.want(1, true, true);
    r.m.tick(r.now);
    ok("a contending layer arriving while yielding retries on the ladder",
       r.m.status(1).retry_ms == r.now + 2000);
    r.m.want(1, false, false);
    r.run(2000);
    ok("nobody wants it when the timer passes: idle", r.state(1) == TargetState::Idle && calls_are(""));
}

static void busy_refusal_unknown_holder()
{
    Rig r;
    r.m.want(1, true, false);
    r.m.tick(r.now);
    joined();
    r.m.on_refused(kPanelScene, Refusal::Busy, "E_DCSM_PRIOTOOLOW", r.now);
    ok("a busy refusal with no table: held by the stock HMI, yield",
       calls_are("release panel") && r.m.status(1).holder == Holder::Stock &&
           r.m.status(1).retry_ms == -1);
    r.run(100);
    ok("the slot table is asked for", calls_are("slots?"));
}

static void availability()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.port.up = false;
    r.m.on_availability(false, r.now);
    r.m.tick(r.now);
    ok("display service gone: nothing sent, the scene kept, unavailable",
       calls_are("") && r.state(0) == TargetState::Unavailable && r.m.published(0) && !r.m.requested(0));
    r.run(10000);
    ok("nothing while it is gone", calls_are(""));
    r.port.up = true;
    r.m.on_availability(true, r.now);
    const int64_t at = r.now;
    r.run(990);
    ok("back: nothing during the settle time", calls_are("") && r.state(0) == TargetState::Idle);
    r.run(20);
    ok("requested again after it", calls_are("request map") && r.now - at >= 1000);
    r.m.want(1, false, false);
    ok("an unwanted target stays idle throughout", r.state(1) == TargetState::Idle);
}

/* on_display_gone: once per loss of the display service with a target
 * shown, never with nothing shown. */
static void display_gone_callback()
{
    Rig r;
    int calls = 0;
    r.m.on_display_gone = [&calls](int64_t) { calls++; };
    r.m.want(0, true, true);
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.m.on_shown(kPanelScene, r.now);
    joined();
    r.port.up = false;
    r.m.on_availability(false, r.now);
    ok("two targets shown when the display service goes: called once", calls == 1);
    r.m.on_availability(false, r.now);
    ok("a duplicate notice: not again", calls == 1);
    r.port.up = true;
    r.m.on_availability(true, r.now);
    r.run(1100);
    r.port.up = false;
    r.m.on_availability(false, r.now);
    ok("gone again before anything was shown: not called", calls == 1);

    Rig n;   /* nothing wanted: the car switched off with no map */
    int ncalls = 0;
    n.m.on_display_gone = [&ncalls](int64_t) { ncalls++; };
    n.port.up = false;
    n.m.on_availability(false, n.now);
    ok("nothing shown: not called", ncalls == 0);

    Rig a;   /* asked for, not shown yet */
    int acalls = 0;
    a.m.on_display_gone = [&acalls](int64_t) { acalls++; };
    a.m.want(0, true, true);
    a.m.tick(a.now);
    joined();
    a.port.up = false;
    a.m.on_availability(false, a.now);
    ok("requested, not shown: not called", acalls == 0 && a.state(0) == TargetState::Unavailable);

    Rig l;   /* shown, then lost to a slot lock before the service went */
    int lcalls = 0;
    l.m.on_display_gone = [&lcalls](int64_t) { lcalls++; };
    l.m.want(0, true, true);
    l.m.tick(l.now);
    l.m.on_shown(kMapScene, l.now);
    joined();
    l.slot(kMapSlot, 0, kMapScene);
    l.m.on_lost(kMapScene, "unmapped", l.now);
    l.port.up = false;
    l.m.on_availability(false, l.now);
    ok("lost to a slot lock first (a switch-off): not called", lcalls == 0);
}

static void shared_scene_id()
{
    Rig r;
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kPanelScene, r.now);
    joined();
    r.m.want(2, true, false);   /* the HUD has the panel's scene id */
    r.run(5000);
    ok("a second target with a published scene id waits",
       r.state(2) == TargetState::Waiting && joined().find("hud") == std::string::npos);
    r.m.want(1, false, false);
    r.run(3100);
    const std::string c = joined();
    ok("and is requested once the first is idle",
       c.find("release panel") != std::string::npos &&
           c.find("publish hud; request hud") != std::string::npos);
}

static void request_gap()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_refused(kMapScene, Refusal::Transient, "E_FETCH_STATUS_FAILED", r.now);
    joined();
    r.m.want(0, false, false);
    r.run(2000);
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("after a refusal the ladder is not bypassed by the demand flapping",
       calls_are("request map") && r.now >= 100000 + 2000);
    r.m.on_refused(kMapScene, Refusal::Transient, "E_FETCH_STATUS_FAILED", r.now);
    joined();
    r.m.want(0, false, false);
    r.run(4000);
    r.m.want(0, true, false);
    r.run(500);
    ok("the next step is still 5 s", calls_are(""));
}

static void lost_while_lingering()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.m.want(0, false, false);
    r.m.tick(r.now);
    joined();
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    ok("lost while lingering: down and idle, no retry", calls_are("release map") &&
                                                           r.state(0) == TargetState::Idle);
}

static void scene_failure()
{
    Rig r;
    r.scenes.fail = true;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("a scene that cannot be published is not requested, and retried on the ladder",
       calls_are("publish map") && r.state(0) == TargetState::Waiting && r.m.status(0).retry_ms == r.now + 2000);
}

static void ladder_rechecks_the_table()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.slot(kMapSlot, 2, kStockMap);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    joined();
    r.m.want(0, true, false);   /* the contending layer goes; a yielding one stays */
    r.run(3000);
    ok("on the ladder, the contending layer gone: the stock map's slot is not asked for",
       joined().find("request") == std::string::npos && r.m.status(0).holder == Holder::Stock &&
           r.m.status(0).retry_ms == -1);
}

static void lost_to_our_own_id()
{
    std::vector<std::string> evidence;
    auto shown_panel = [&](Rig &r) {
        r.m.on_evidence = [&](Evidence e, const std::string &, int64_t) { evidence.push_back(evidence_name(e)); };
        r.m.want(1, true, false);
        r.m.tick(r.now);
        r.m.on_shown(kPanelScene, r.now);
        r.slot(kPanelSlot, 2, kPanelScene);   /* the table names our mapping */
        joined();
    };
    Rig a;
    shown_panel(a);
    a.m.on_lost(kPanelScene, "fetch removed", a.now);
    ok("lost while the table names our id: undecided, the table asked for, no evidence yet",
       a.m.status(1).state == TargetState::Waiting && evidence.empty() &&
           joined() == "release panel; slots?");
    a.slot(kPanelSlot, 2, kPanelScene);   /* after our unfetch it still names that id */
    a.m.tick(a.now);
    ok("the next report still names it: the stock HMI's (the speech dialog), yielded to, no evidence",
       a.m.status(1).holder == Holder::Stock && a.m.status(1).retry_ms == -1 && evidence.empty());

    Rig b;
    shown_panel(b);
    b.m.on_lost(kPanelScene, "fetch removed", b.now);
    b.slot(kPanelSlot, 1, 0);
    b.m.tick(b.now);
    ok("the next report shows it free: the loss was ours, evidence, and a retry after the removal wait",
       evidence.size() == 1 && evidence[0] == std::string("scene removed") && b.m.status(1).retry_ms == b.now + SlotManager::kRemovalWaitMs);

    Rig c;
    evidence.clear();
    shown_panel(c);
    c.m.on_lost(kPanelScene, "fetch removed", c.now);
    c.run(990);
    const bool waited = evidence.empty();
    c.run(20);
    ok("no report within 1 s: the loss was ours", waited && evidence.size() == 1);
    ok("and the wait counts from the loss", c.m.status(1).retry_ms == c.now - 1010 + SlotManager::kRemovalWaitMs);

    Rig d;
    std::vector<std::string> ev2;
    d.m.on_evidence = [&](Evidence e, const std::string &, int64_t) { ev2.push_back(evidence_name(e)); };
    d.m.want(0, true, false);
    d.m.tick(d.now);
    d.m.on_shown(kMapScene, d.now);
    d.slot(kMapSlot, 1, kMapScene);   /* a removal: the slot available, our content still named */
    d.m.on_lost(kMapScene, "fetch removed", d.now);
    ok("removed with the slot shown available: evidence at once, and the removal wait",
       ev2.size() == 1 && d.m.status(0).retry_ms == d.now + SlotManager::kRemovalWaitMs);
}

static void lock_is_not_evidence()
{
    Rig r;
    std::vector<std::string> ev;
    r.m.on_evidence = [&](Evidence e, const std::string &, int64_t) { ev.push_back(evidence_name(e)); };
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.slot(kMapSlot, 0, kMapScene);   /* a door-open warning locks the slot */
    r.m.on_lost(kMapScene, "unmapped", r.now);
    r.run(1500);
    ok("a scene the display takes with a lock is not upload evidence", ev.empty());
    r.slot(kMapSlot, 1, 0);
    r.run(1100);
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.slot(kMapSlot, 1, 0);           /* removed with the slot free: the link */
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    ok("one removed with the slot free still is", ev.size() == 1 && ev[0] == std::string("scene removed"));

    Rig l;   /* lingering: the last layer stopped wanting it */
    std::vector<std::string> evl;
    l.m.on_evidence = [&](Evidence e, const std::string &, int64_t) { evl.push_back(evidence_name(e)); };
    l.m.want(1, true, false);
    l.m.tick(l.now);
    l.m.on_shown(kPanelScene, l.now);
    l.m.want(1, false, false);
    l.run(100);
    l.slot(kPanelSlot, 0, kPanelScene);
    l.m.on_lost(kPanelScene, "unmapped", l.now);
    ok("a lock while lingering is not evidence either", evl.empty());
}

static void slot_comes_back()
{
    Rig r;
    r.m.want(0, true, true);   /* contending, like the Waze map */
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    /* Three locks in a row. */
    for (int k = 0; k < 3; k++) {
        r.slot(kMapSlot, 0, kMapScene);   /* a door-open warning disables the slot */
        r.m.on_lost(kMapScene, "unmapped", r.now);
        r.slot(kMapSlot, 1, 0);
        r.run(1100);
        r.m.on_shown(kMapScene, r.now);
        joined();
    }
    r.slot(kMapSlot, 0, kMapScene);
    r.m.on_lost(kMapScene, "unmapped", r.now);
    const int64_t lost = r.now;
    ok("a fourth lock in a row: the ladder not climbed, 2 s", r.m.status(0).retry_ms == lost + 2000);
    joined();
    r.run(3000);   /* one report, before the loss: the display reports a slot only when it changes */
    ok("while the slot stays disabled, nothing is asked for", joined().find("request") == std::string::npos);
    r.slot(kMapSlot, 1, 0);           /* the door closed: the slot is free again */
    r.run(1100);
    ok("the slot free again after it was away: asked for at once",
       joined().find("request map") != std::string::npos && r.now - lost < 5000);

    Rig v;
    v.m.want(0, true, true);
    v.m.tick(v.now);
    v.m.on_shown(kMapScene, v.now);
    v.slot(kMapSlot, 2, kMapScene);   /* the table names our mapping */
    joined();
    v.m.on_lost(kMapScene, "unmapped", v.now);   /* undecided: the table is asked for */
    v.slot(kMapSlot, 0, kMapScene);   /* its answer: disabled */
    v.run(20);
    v.slot(kMapSlot, 1, 0);
    v.run(1100);
    ok("a loss decided by the next report, the slot disabled then free: asked for at once",
       joined().find("request map") != std::string::npos);

    /* The table as the car reports slot 0x100: our entry and the stock
     * map's, with one slot status. */
    auto table = [](uint32_t status, uint32_t ours_map, uint32_t stock_map) {
        SlotInfo o, h;
        o.slot = h.slot = kMapSlot;
        o.status = h.status = status;
        o.content = kMapScene;
        h.content = 0x01000300;
        o.map_status = ours_map;
        h.map_status = stock_map;
        return std::vector<SlotInfo>{o, h};
    };
    Rig e;
    e.m.want(0, true, true);
    e.m.tick(e.now);
    e.m.on_shown(kMapScene, e.now);
    e.m.on_slots(table(2, 1, 0), e.now);   /* ours mapped, the stock entry listed but not mapped */
    joined();
    e.m.on_lost(kMapScene, "unmapped", e.now);
    e.m.on_slots(table(1, 0, 0), e.now);
    e.run(1500);
    ok("a stock entry listed beside ours but not mapped is not the slot away: the removal wait",
       joined().find("request") == std::string::npos);
    e.run(3600);
    e.m.on_shown(kMapScene, e.now);
    e.m.on_slots(table(2, 0, 1), e.now);   /* the stock map mapped over ours */
    joined();
    e.m.on_lost(kMapScene, "unmapped", e.now);
    e.m.on_slots(table(1, 0, 0), e.now);   /* and gone again */
    e.run(1100);
    ok("the stock map mapped there and gone again: asked for at once",
       joined().find("request map") != std::string::npos);

    /* A lock of 0x100 with everything unmapped, then the slot back straight
     * to occupied with the HMI's map shown (the sequence the car reported for
     * 0x105 after a door lock). */
    Rig s;
    s.m.want(0, true, true);
    s.m.tick(s.now);
    s.m.on_shown(kMapScene, s.now);
    s.run(15000);
    for (int k = 0; k < 2; k++) {
        joined();
        s.rows(kMapSlot, 0, {{kMapScene, 0}, {kHmiMap, 0}});
        s.m.on_lost(kMapScene, "unmapped", s.now);
        s.run(500);
        s.rows(kMapSlot, 2, {{kHmiMap, 1}});
        s.run(10);
        ok(k ? "a second lock 15 s later: asked for at once again"
             : "the slot back 0 -> 2 with the stock map shown: a take-over target asked for at once",
           calls_are("release map; request map"));
        s.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
        s.m.on_parked(kMapScene, s.now);
        s.run(10);
        s.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
        s.m.on_shown(kMapScene, s.now);
        s.run(15000);
    }

    Rig q;
    q.m.want(0, true, true);
    q.m.tick(q.now);
    q.m.on_shown(kMapScene, q.now);
    joined();
    q.slot(kMapSlot, 1, 0);           /* the display drops our scene and reports the slot free */
    q.m.on_lost(kMapScene, "unmapped", q.now);
    q.slot(kMapSlot, 1, 0);
    q.run(1500);
    ok("a slot reported free without having been away waits for the ladder",
       joined().find("request") == std::string::npos && q.m.status(0).retry_ms > q.now);
}

static void multi_row_holder()
{
    Rig a;
    /* The stock map shown, ours still listed (unmapped) after it: the last
     * row is not the holder. */
    a.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 0}});
    a.m.want(0, true, false);
    a.m.tick(a.now);
    ok("rows like the car's: the shown row holds the slot, whatever comes last",
       a.state(0) == TargetState::Waiting && a.m.status(0).holder == Holder::Stock &&
           joined().find("request") == std::string::npos);
    a.rows(kMapSlot, 1, {{kHmiMap, 0}, {kMapScene, 0}});
    a.m.tick(a.now);
    ok("every row listed unmapped: free, asked for", calls_are("publish map; request map"));

    Rig b;
    b.rows(kMapSlot, 2, {{0x00007777, 0}, {kHmiMap, 1}});
    b.m.want(0, true, true);
    b.m.tick(b.now);
    ok("a foreign row listed but not shown does not hold it: the stock map does, and is contended",
       calls_are("publish map; request map"));

    Rig c;
    c.rows(kMapSlot, 2, {{kHmiMap, 3}, {0x00007777, 1}});
    c.m.want(0, true, true);
    c.m.tick(c.now);
    ok("a foreign row shown, the stock map parked: foreign holds it, yielded to even contending",
       c.m.status(0).holder == Holder::Foreign && joined().find("request") == std::string::npos);
}

/* The map requested and parked behind the stock map: (ours, 3), (stock, 1). */
static void park(Rig &r, bool contend, uint64_t holder = kHmiMap)
{
    r.m.want(0, true, contend);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{holder, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
}

static void parked_then_shown()
{
    Rig r;
    park(r, false);
    ok("map status 3: parked behind the stock HMI, the table asked for",
       r.state(0) == TargetState::Parked && r.m.status(0).holder == Holder::Stock &&
           r.m.status(0).reason == "parked behind stock" && r.m.published(0) &&
           calls_are("publish map; request map; slots?"));
    r.run(30000);
    const std::string c = joined();
    ok("parked for 30 s: no timeout, no release, no request, no take-over without a contending layer",
       r.state(0) == TargetState::Parked && c.find("release") == std::string::npos &&
           c.find("request") == std::string::npos && c.find("take over") == std::string::npos);
    r.rows(kMapSlot, 2, {{kHmiMap, 0}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    ok("the stock map unmapped: ours shown (3 -> 1)", r.state(0) == TargetState::Shown && calls_are(""));
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    ok("shown, then 1 -> 3: parked again, still mapped", r.state(0) == TargetState::Parked &&
                                                            calls_are("slots?") && r.m.published(0));
    r.m.want(0, false, false);
    r.m.tick(r.now);
    ok("parked and nobody wants it: released at once, idle", calls_are("release map") &&
                                                                r.state(0) == TargetState::Idle);

    Rig u;
    u.m.want(0, true, false);
    u.m.tick(u.now);
    joined();
    u.m.on_parked(kMapScene, u.now);
    ok("parked before the table names a holder: parked, holder unknown",
       u.state(0) == TargetState::Parked && u.m.status(0).holder == Holder::None &&
           u.m.status(0).reason == "parked");
    u.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    ok("the table names it: parked behind stock", u.m.status(0).holder == Holder::Stock &&
                                                     u.m.status(0).reason == "parked behind stock");
}

/* Hidden slot: on the car after a head-unit boot, ours shown in 0x100 first,
 * then the HMI's map fetch failed and the KOMBI unmapped it, which hid the
 * slot (slots.h). Ours goes out and back in once, mapped again only after
 * the table reports it unmapped; anything else leaves it alone. */
static void hidden_slot()
{
    auto shown = [](Rig &r) {
        r.m.want(0, true, true);
        r.m.tick(r.now);
        r.rows(kMapSlot, 2, {{kMapScene, 1}});
        r.m.on_shown(kMapScene, r.now);
        joined();
    };
    Rig r;
    shown(r);
    r.m.on_other_fetch_failed(kHmiMap, r.now);
    r.now += 1130;
    r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    r.now += 2530;
    r.m.on_other_unmapped(kHmiMap, r.now);
    ok("the HMI's map unmapped 3.7 s after its fetch failed: ours unmapped, kept fetched",
       calls_are("unmap map") && r.state(0) == TargetState::Loaded);
    r.run(900);
    ok("not mapped again before a table reports it unmapped", joined().find("remap") == std::string::npos);
    r.rows(kMapSlot, 2, {{kHmiMap, 0}, {kMapScene, 3}});
    r.run(1200);
    ok("nor while a table reports it invisible (map status 3)", joined().find("remap") == std::string::npos);
    r.rows(kMapSlot, 2, {{kHmiMap, 0}, {kMapScene, 0}});
    r.run(1200);
    ok("reported unmapped: mapped again, no fetch, no release",
       calls_are("remap map") && r.state(0) == TargetState::Acquiring);
    r.rows(kMapSlot, 2, {{kHmiMap, 0}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    r.m.on_other_unmapped(kHmiMap, r.now);
    ok("shown again; the same failed fetch makes no second reshow",
       r.state(0) == TargetState::Shown && joined().find("unmap") == std::string::npos);

    Rig u;
    shown(u);
    u.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    u.m.on_other_unmapped(kHmiMap, u.now);
    ok("the HMI's parked map unmapped with no failed fetch: ours left alone",
       calls_are("") && u.state(0) == TargetState::Shown);
    u.m.on_other_fetch_failed(kHmiMap, u.now);
    u.now += SlotManager::kHiddenWindowMs + 1;
    u.m.on_other_unmapped(kHmiMap, u.now);
    ok("unmapped longer than kHiddenWindowMs after its failed fetch: ours left alone",
       calls_are("") && u.state(0) == TargetState::Shown);
    u.m.on_other_fetch_failed(kStockMap, u.now);
    u.m.on_other_unmapped(kStockMap, u.now);
    ok("a content our slot does not list: ours left alone", calls_are("") && u.state(0) == TargetState::Shown);
    u.m.on_other_fetch_failed(kHmiMap, u.now);
    u.m.on_other_fetched(kHmiMap);
    u.m.on_other_unmapped(kHmiMap, u.now);
    ok("fetched after its failed fetch, then unmapped: ours left alone",
       calls_are("") && u.state(0) == TargetState::Shown);

    Rig d;
    shown(d);
    d.m.on_other_fetch_failed(kHmiMap, d.now);
    d.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    d.m.on_other_unmapped(kHmiMap, d.now);
    joined();
    d.run(SlotManager::kNotMappedMs + 100);
    ok("no table reports it unmapped within kNotMappedMs: released, asked for in full",
       joined().find("release map") != std::string::npos && d.state(0) != TargetState::Loaded);

    Rig p;
    park(p, true);
    joined();
    p.m.on_other_fetch_failed(kHmiMap, p.now);
    p.m.on_other_unmapped(kHmiMap, p.now);
    ok("ours parked, not shown: no reshow", joined().find("unmap") == std::string::npos &&
                                              p.state(0) == TargetState::Parked);
}

static void take_over()
{
    Rig r;
    park(r, true);
    joined();
    r.m.tick(r.now);
    ok("contending, parked behind the stock map: it is unmapped as the HMI at once",
       calls_are("take over map 0x1000300; slots?"));
    ok("the next take-over wakes the loop", r.m.wake_in_ms(r.now) == 1500);
    /* The stock map stays on top: the take-overs back off. */
    const int64_t gaps[] = {1500, 1500, 1500, 1500, 10000, 30000, 30000};
    bool spaced = true;
    for (int64_t gap : gaps) {
        const int64_t at = r.now;
        r.run(gap - 10);
        spaced = spaced && joined().find("take over") == std::string::npos;
        r.run(10);
        spaced = spaced && joined().find("take over map 0x1000300") != std::string::npos && r.now - at == gap;
    }
    ok("still behind it: again after 1.5 s four times, then 10, 30, 30 s", spaced);
    r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    ok("promoted: shown, the HMI's map parked behind ours", r.state(0) == TargetState::Shown);
    r.run(20000);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    joined();
    r.m.tick(r.now);
    ok("on top again after 20 s shown: the count started over after 10 s shown, at once",
       joined().find("take over map 0x1000300") != std::string::npos);
    r.run(1490);
    const bool quiet = joined().find("take over") == std::string::npos;
    r.run(10);
    ok("and 1.5 s to the next", quiet && joined().find("take over map 0x1000300") != std::string::npos);

    Rig s;
    park(s, true);
    s.m.tick(s.now);
    s.run(1500);
    const int64_t second = s.now;
    ok("two take-overs 1.5 s apart", joined().find("take over map 0x1000300; slots?; take over") !=
                                         std::string::npos);
    s.m.want(0, false, false);
    s.m.tick(s.now);
    s.run(500);
    park(s, true);   /* the stream back, the stock map shown again because of our release */
    joined();
    s.run(990);
    const bool floor = joined().find("take over") == std::string::npos;
    s.run(20);
    ok("released and asked for again: the count starts over, still 1.5 s after the last take-over",
       floor && joined().find("take over map 0x1000300") != std::string::npos && s.now - second <= 1510);

    Rig h;
    park(h, true);
    h.m.tick(h.now);
    const int64_t first = h.now;
    h.run(100);
    h.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    h.m.on_shown(kMapScene, h.now);
    h.run(100);
    h.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    h.m.on_parked(kMapScene, h.now);
    joined();
    h.run(1290);
    const bool held = joined().find("take over") == std::string::npos;
    h.run(20);
    ok("shown and parked again at once: the next take-over still 1.5 s after the last",
       held && joined().find("take over map 0x1000300") != std::string::npos && h.now - first <= 1510);

    Rig f;
    park(f, true, 0x00007777);
    f.run(60000);
    ok("parked behind foreign content: never unmapped", joined().find("take over") == std::string::npos &&
                                                           f.state(0) == TargetState::Parked);

    Rig n;
    park(n, false);
    n.run(10000);
    n.m.want(0, true, true);
    n.m.tick(n.now);
    ok("no take-over until a layer contends; then at once",
       joined().find("take over map 0x1000300") != std::string::npos);

    Rig o;
    o.m.want(0, true, true);
    o.m.tick(o.now);
    o.rows(kPanelSlot, 2, {{kHmiMap, 1}});   /* the stock map shown in another slot */
    o.rows(kMapSlot, 2, {{kMapScene, 3}});
    o.m.on_parked(kMapScene, o.now);
    o.run(10000);
    ok("stock content shown only in another slot: never unmapped", joined().find("take over") == std::string::npos);

    Rig p;
    p.m.want(1, true, true);   /* the panel does not take over */
    p.m.tick(p.now);
    p.rows(kPanelSlot, 2, {{0x01000401, 1}, {kPanelScene, 3}});
    p.m.on_parked(kPanelScene, p.now);
    p.run(10000);
    ok("a target without take_over_stock never unmaps", joined().find("take over") == std::string::npos &&
                                                           p.state(1) == TargetState::Parked);
}

/* The map shown, then a lock (a door-open or check-control warning):
 * every mapping in the slot unmapped, the slot disabled. */
static void lock_map(Rig &r)
{
    r.rows(kMapSlot, 0, {{kHmiMap, 3}, {kMapScene, 1}});
    r.m.on_lost(kMapScene, "unmapped", r.now);
}

/* The lock gone: our request goes, the HMI's map (still fetched) is mapped
 * first and ours parks behind it. */
static void lift_and_park(Rig &r)
{
    r.rows(kMapSlot, 1, {{kHmiMap, 0}, {kMapScene, 0}});
    r.run(10);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}});
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
}

/* Car log 2026-11-03 06:52 (A): an 8.2 s lock, then the stock map back on
 * top after four take-overs in a row; the fifth shows ours. */
static void lock_then_take_overs()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    r.m.on_shown(kMapScene, r.now);
    joined();
    lock_map(r);
    r.run(8200);
    const std::string locked = joined();
    ok("an 8.2 s lock: taken down, nothing asked for while the slot is disabled",
       locked.find("release map") != std::string::npos && locked.find("request") == std::string::npos &&
           r.m.status(0).reason == "slot locked");
    lift_and_park(r);
    ok("the lock gone: asked for at once", joined().find("request map") != std::string::npos);
    r.m.tick(r.now);
    const int64_t parked = r.now;
    int taken = 0;
    while (taken < 5 && r.now - parked < 60000) {
        if (joined().find("take over map 0x1000300") != std::string::npos && ++taken == 5) {
            r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
            r.m.on_shown(kMapScene, r.now);
        }
        r.run(10);
    }
    ok("the stock map back on top four times, the fifth take-over shows ours within 6.1 s of the park",
       r.state(0) == TargetState::Shown && r.now - parked <= 6100);
    r.run(40000);
    ok("shown: no more take-overs", joined().find("take over") == std::string::npos);
}

/* The display shows ours and parks it again within moments, over and over:
 * the take-overs keep backing off. */
static void brief_shows_back_off()
{
    Rig r;
    park(r, true);
    joined();
    std::vector<int64_t> at;
    for (int64_t t = 0; t < 45000; t += 10) {
        if (joined().find("take over map 0x1000300") != std::string::npos) {
            at.push_back(r.now);
            r.run(200);
            r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
            r.m.on_shown(kMapScene, r.now);
            r.run(100);
            r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
            r.m.on_parked(kMapScene, r.now);
        }
        r.run(10);
    }
    const int64_t want[] = {1500, 1500, 1500, 1500, 10000, 30000};
    bool ladder = at.size() == 7;
    for (size_t k = 0; ladder && k < 6; k++)
        ladder = at[k + 1] - at[k] == want[k];
    ok("shown 200 ms, then parked again, each time: 1.5 s four times, then 10, then 30 s", ladder);
}

/* Car log 2026-11-03 07:00 (B, C): shown 18 s after a take-over, then
 * another lock: its take-overs start from the first step again, whatever
 * step the last run reached. */
static void take_overs_restart_when_shown()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    r.m.tick(r.now);
    r.run(6000);   /* four lost the race, the fifth worked */
    r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    r.run(18000);
    joined();
    lock_map(r);
    r.run(2000);
    lift_and_park(r);
    joined();
    r.m.tick(r.now);
    ok("parked behind the stock map after the next lock: a take-over at once",
       joined().find("take over map 0x1000300") != std::string::npos);
    r.run(1490);
    const bool quiet = joined().find("take over") == std::string::npos;
    r.run(10);
    ok("and the next 1.5 s later", quiet && joined().find("take over map 0x1000300") != std::string::npos);
}

/* Car log 2026-11-12 08:04: the map parked behind the stock map after a
 * lock, then a second lock unmaps ours (3 -> 0) with no map status; only
 * the slot table tells. Released 3 s later and asked for again once the
 * slot is free, not left parked while the take-overs unmap the stock map
 * every 30 s. */
static void not_mapped_map_after_lock()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    r.m.tick(r.now);
    ok("map: parked behind the stock map, a take-over", joined().find("take over map 0x1000300") != std::string::npos);
    r.rows(kMapSlot, 1, {{kHmiMap, 0}, {kMapScene, 3}});
    r.run(150);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.run(1500);
    joined();
    r.rows(kMapSlot, 0, {{kHmiMap, 1}, {kMapScene, 3}, {kMapScene, 0}});
    r.run(3500);
    ok("map: a lock listing ours parked and unmapped: still mapped, kept", r.state(0) == TargetState::Parked &&
                                                                           joined().find("release") == std::string::npos);
    r.rows(kMapSlot, 0, {{kHmiMap, 1}, {kMapScene, 0}});
    r.run(2990);
    ok("map: ours unmapped in the locked slot, 2.99 s: kept",
       r.state(0) == TargetState::Parked && joined().find("release") == std::string::npos);
    r.run(10);
    ok("map: 3 s: released, waiting", joined().find("release map") == 0 && r.state(0) == TargetState::Waiting &&
                                          !r.m.requested(0));
    r.rows(kMapSlot, 0, {{kHmiMap, 0}, {kMapScene, 0}});
    r.run(100);
    const std::string locked = joined();
    ok("map: nothing asked for or taken over while the slot is locked",
       locked.find("request") == std::string::npos && locked.find("take over") == std::string::npos);
    r.rows(kMapSlot, 1, {{kHmiMap, 0}});
    r.run(10);
    ok("map: the lock gone: asked for again at once", calls_are("request map") && r.state(0) == TargetState::Acquiring);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    r.m.tick(r.now);
    ok("map: parked again: a take-over at once, the count started over",
       joined().find("take over map 0x1000300") != std::string::npos);
    r.run(1490);
    const bool spaced = joined().find("take over") == std::string::npos;
    r.run(10);
    ok("map: and the next 1.5 s later", spaced && joined().find("take over map 0x1000300") != std::string::npos);
    r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    ok("map: and shown", r.state(0) == TargetState::Shown);

    Rig k;   /* parked, the stock map staying ahead: the take-overs' business */
    k.m.want(0, true, true);
    k.m.tick(k.now);
    k.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    k.m.on_parked(kMapScene, k.now);
    k.run(20000);
    const std::string ahead = joined();
    ok("map: parked 20 s behind the stock map: taken over on its steps, never released",
       k.state(0) == TargetState::Parked && ahead.find("release") == std::string::npos &&
           ahead.find("take over map 0x1000300") != std::string::npos);
}

/* The panel (no take-overs) and the HUD: a shown scene the table reports
 * unmapped with no map status, and a map the display accepted and never
 * answered, are released and asked for again on the ladder. */
static void not_mapped_panel_and_hud()
{
    Rig r;
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    r.m.on_shown(kPanelScene, r.now);
    joined();
    r.rows(kPanelSlot, 1, {{kPanelScene, 0}});
    r.run(1000);
    r.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    r.run(5000);
    ok("panel: its row unmapped 1 s, then mapped again: kept", r.state(1) == TargetState::Shown && calls_are(""));
    r.rows(kPanelSlot, 1, {{kPanelScene, 0}});
    r.run(2990);
    ok("panel: shown, its row unmapped 2.99 s: kept", r.state(1) == TargetState::Shown && calls_are(""));
    r.run(10);
    ok("panel: 3 s: released, waiting on the ladder", calls_are("release panel") &&
                                                          r.state(1) == TargetState::Waiting &&
                                                          r.m.status(1).retry_ms == r.now + 2000);
    r.run(2000);
    ok("panel: asked for again 2 s later", calls_are("request panel") && r.state(1) == TargetState::Acquiring);

    Rig h;
    h.m.want(2, true, false);
    h.m.tick(h.now);
    joined();
    h.port.accepted["hud"] = h.now;
    h.run(2990);
    ok("hud: its map accepted, no map status for 2.99 s: still acquiring",
       h.state(2) == TargetState::Acquiring && calls_are(""));
    h.run(10);
    ok("hud: 3 s: released, waiting", calls_are("release hud") && h.state(2) == TargetState::Waiting);
    h.port.accepted.clear();
    h.run(2000);
    ok("hud: asked for again on the ladder", calls_are("request hud"));
    h.rows(kHudSlot, 2, {{kPanelScene, 1}});
    h.m.on_shown(kPanelScene, h.now);
    ok("hud: and shown", h.state(2) == TargetState::Shown);
    h.run(10000);
    ok("hud: shown with its row mapped: nothing more", calls_are("") && h.state(2) == TargetState::Shown);
}

/* Car log 2026-11-01 13:49: a 6 s lock with the map's 2 s retry due in it.
 * Nothing is asked for while the slot is reported disabled; the map is
 * asked for on the first tick the slot is reported free. */
static void no_request_while_locked()
{
    Rig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    lock_map(r);
    r.run(4000);
    ok("the 2 s retry due while the slot is disabled: not asked for; the table asked for at the loss, polled at the retry",
       calls_are("release map; slots?; slots?") && r.state(0) == TargetState::Waiting);
    r.rows(kMapSlot, 1, {{kHmiMap, 0}});
    r.run(10);
    ok("the slot free again: asked for on the next tick", calls_are("request map"));

    Rig a;   /* a request out when the lock comes */
    a.m.want(0, true, true);
    a.m.tick(a.now);
    joined();
    a.run(100);
    a.rows(kMapSlot, 0, {{kHmiMap, 0}});
    a.run(2000);
    ok("a request out when the slot is locked: still acquiring", a.state(0) == TargetState::Acquiring);
    a.rows(kMapSlot, 1, {{kHmiMap, 0}});
    ok("the slot free again: that request taken down", calls_are("release map"));
    a.run(10);
    ok("and asked for again at once, not after the 5 s timeout", calls_are("request map"));
    a.rows(kMapSlot, 1, {{kHmiMap, 0}});
    a.run(10);
    ok("a request sent with the slot free is left alone", calls_are("") && a.state(0) == TargetState::Acquiring);

    Rig d;   /* a removal, then a lock before its 2 s wait is over */
    d.m.want(0, true, false);
    d.m.tick(d.now);
    d.m.on_shown(kMapScene, d.now);
    d.slot(kMapSlot, 1, 0);
    d.m.on_lost(kMapScene, "fetch removed", d.now);
    d.run(1000);
    d.slot(kMapSlot, 0, 0);
    joined();
    d.run(3000);
    ok("a removal's retry falls due while the slot is disabled: not asked for",
       joined().find("request") == std::string::npos);
    d.slot(kMapSlot, 1, 0);
    d.run(10);
    ok("free again: asked for at once", calls_are("request map"));

    Rig i;   /* wanted while the slot is disabled */
    i.slot(kMapSlot, 0, 0);
    i.m.want(0, true, false);
    i.m.tick(i.now);
    ok("a target wanted while its slot is disabled waits, slot locked",
       joined().find("request") == std::string::npos && i.state(0) == TargetState::Waiting &&
           i.m.status(0).reason == "slot locked");

    Rig k;   /* the display reports the lock, then nothing more */
    k.m.want(0, true, true);
    k.m.tick(k.now);
    k.m.on_shown(kMapScene, k.now);
    lock_map(k);
    const int64_t reported = k.now;
    joined();
    k.run(SlotManager::kLockTrustMs - 10);
    const bool held = joined().find("request") == std::string::npos;
    k.run(20);
    ok("no report since the lock: asked for again once that report is 30 s old",
       held && joined().find("request map") != std::string::npos && k.now - reported <= SlotManager::kLockTrustMs + 10);

    Rig p;   /* a lock reported again by each poll is trusted */
    p.m.want(0, true, true);
    p.m.tick(p.now);
    p.m.on_shown(kMapScene, p.now);
    lock_map(p);
    joined();
    for (int n = 0; n < 12; n++) {
        p.run(5000);
        p.rows(kMapSlot, 0, {{kHmiMap, 0}, {kMapScene, 0}});
    }
    ok("a lock each poll still reports: nothing asked for in 60 s", joined().find("request") == std::string::npos);
}

static void fallback_and_lock()
{
    Rig r;
    park(r, true);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{kHmiMap, 3}, {kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.m.want(0, false, false);
    r.run(2010);
    ok("the stream ended: released after the linger, idle (the display shows the parked stock map)",
       calls_are("release map") && r.state(0) == TargetState::Idle);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}});
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("then a yielding layer: the stock map's slot is not asked for",
       r.state(0) == TargetState::Waiting && r.m.status(0).holder == Holder::Stock);

    Rig l;
    l.m.want(0, true, true);
    l.m.tick(l.now);
    l.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    l.m.on_shown(kMapScene, l.now);
    joined();
    /* A door opens: the slot locked, every mapping unmapped. */
    l.rows(kMapSlot, 0, {{kMapScene, 0}, {kHmiMap, 0}});
    l.m.on_lost(kMapScene, "unmapped", l.now);
    l.run(500);
    ok("a lock: down, waiting on the ladder", l.state(0) == TargetState::Waiting &&
                                                 joined().find("request") == std::string::npos);
    l.rows(kMapSlot, 1, {{kHmiMap, 0}});
    l.run(600);
    ok("the lock gone: asked for at once", calls_are("request map") && l.m.status(0).retry_ms < 0);

    Rig q;
    park(q, false);
    joined();
    q.rows(kMapSlot, 0, {{kHmiMap, 0}, {kMapScene, 0}});
    q.m.on_lost(kMapScene, "unmapped", q.now);
    ok("a lock while parked: down and waiting", calls_are("release map") &&
                                                   q.state(0) == TargetState::Waiting);
    q.rows(kMapSlot, 1, {{kHmiMap, 0}});
    q.run(1100);
    ok("free again: asked for at once", calls_are("request map"));
}

static void wake()
{
    Rig r;
    ok("no timer when idle", r.m.wake_in_ms(r.now) == -1);
    r.m.want(0, true, false);
    r.m.tick(r.now);
    ok("acquiring wakes at the start timeout", r.m.wake_in_ms(r.now) == 5000);
    r.m.on_shown(kMapScene, r.now);
    r.m.want(0, false, false);
    r.m.tick(r.now);
    ok("lingering wakes at its end", r.m.wake_in_ms(r.now) == 2000);
}

static const std::string kRenderer = "00000000-0000-0000-0000-000000000001";

static void warm_scenes()
{
    Rig r;
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kPanelScene, r.now);
    joined();
    r.m.want(1, false, false);
    r.run(3100);
    ok("released after its linger: the panel's scene stays published",
       calls_are("release panel") && r.m.published(1) && !r.m.requested(1));
    r.m.want(1, true, false);
    r.m.tick(r.now);
    ok("wanted again: requested, nothing published", calls_are("request panel") && r.m.requested(1));
    r.m.on_shown(kPanelScene, r.now);
    r.m.want(1, false, false);
    r.run(3100);
    joined();
    r.m.want(2, true, false);
    r.m.tick(r.now);
    ok("the HUD (the panel's scene id) wanted: the panel's released scene unpublished, then the HUD's published",
       calls_are("unpublish panel; publish hud; request hud") && !r.m.published(1) && r.m.published(2));
    r.m.want(1, true, false);
    r.run(100);
    ok("the panel wanted while the HUD is requested: it waits, the HUD's scene untouched",
       calls_are("") && r.state(1) == TargetState::Waiting && r.m.published(2));
}

/* The panel yields to the stock HMI (waiting for the slot to be free) while
 * the HUD, with the panel's scene id, is shown: the slot coming free must not
 * take the HUD's scene. */
static void shared_scene_in_use()
{
    Rig r;
    r.slot(kPanelSlot, 2, 0x01000101);
    r.m.want(1, true, false);
    r.run(100);
    ok("the panel yields to the stock HMI, waiting for the slot",
       r.state(1) == TargetState::Waiting && r.m.status(1).retry_ms < 0 && calls_are("slots?"));
    r.m.want(2, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kPanelScene, r.now);
    ok("the HUD is shown", calls_are("publish hud; request hud") && r.state(2) == TargetState::Shown);
    r.slot(kPanelSlot, 1, 0);
    r.run(3000);
    ok("the slot free: the panel waits, the HUD's scene and request untouched",
       calls_are("") && r.state(1) == TargetState::Waiting &&
           r.m.status(1).reason == "scene id in use by another target" && r.state(2) == TargetState::Shown &&
           r.m.published(2) && r.m.requested(2) && !r.m.requested(1));
    r.m.want(2, false, false);
    r.run(3100);
    ok("the HUD released: the panel takes the scene id",
       calls_are("release hud; unpublish hud; publish panel; request panel") && r.m.requested(1));
}

/* A fresh retry's early request goes only from its wait. */
static void fresh_retry_cleared()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    const int64_t asked = r.now;
    r.run(10);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    r.m.want(0, false, false);
    r.run(300);
    ok("unwanted during the 250 ms retry: idle", r.state(0) == TargetState::Idle);
    joined();
    r.m.want(0, true, false);
    while (r.now - asked < 990)
        r.run(10);
    ok("wanted again: no request within 1 s of the last", calls_are(""));
    r.run(10);
    ok("then requested", calls_are("request map") && r.now - asked == 1000);
}

static void release_confirmation()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.port.confirm = false;
    r.m.want(0, false, false);
    while (r.state(0) != TargetState::Idle)
        r.run(10);
    const int64_t released = r.now;
    r.m.want(0, true, false);
    r.run(500);
    ok("wanted again before the display confirms the release: not asked for", calls_are("release map"));
    ok("woken when the wait for the confirmation ends", r.m.wake_in_ms(r.now) == released + 1000 - r.now);
    r.port.confirm = true;
    r.m.tick(r.now);
    ok("confirmed: asked for at once", calls_are("request map"));

    r.m.on_shown(kMapScene, r.now);
    r.port.confirm = false;
    r.m.want(0, false, false);
    while (r.state(0) != TargetState::Idle)
        r.run(10);
    const int64_t again = r.now;
    joined();
    r.m.want(0, true, false);
    r.run(990);
    ok("never confirmed: nothing for 1 s", calls_are(""));
    r.run(10);
    ok("then asked for anyway", calls_are("request map") && r.now - again == 1000);

    /* Subscriptions observable: the renderer's unsubscription is awaited
     * too (it follows the display's confirmation by about 150 ms). */
    r.m.on_subscription(kMapScene, true, false, kRenderer, r.now);
    r.m.on_shown(kMapScene, r.now);
    r.port.confirm = true;
    r.m.want(0, false, false);
    while (r.state(0) != TargetState::Idle)
        r.run(10);
    const int64_t third = r.now;
    joined();
    r.m.want(0, true, false);
    r.run(150);
    ok("confirmed, the renderer still subscribed: not asked for", calls_are(""));
    r.m.on_subscription(kMapScene, false, false, kRenderer, r.now);
    r.m.tick(r.now);
    ok("the renderer unsubscribed: asked for at once", calls_are("request map") && r.now - third == 150);
    r.m.on_shown(kMapScene, r.now);
    r.m.on_subscription(kMapScene, true, false, kRenderer, r.now);
    r.m.want(0, false, false);
    while (r.state(0) != TargetState::Idle)
        r.run(10);
    const int64_t fourth = r.now;
    joined();
    r.m.want(0, true, false);
    r.run(990);
    ok("a renderer that stays subscribed: nothing for 1 s", calls_are(""));
    r.run(10);
    ok("then asked for anyway", calls_are("request map") && r.now - fourth == 1000);
}

static void fresh_fetch_failed()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    joined();
    bool quick = true;
    for (int k = 0; k < SlotManager::kFreshRetries; k++) {
        r.run(10);
        r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
        const int64_t at = r.now;
        quick = quick && calls_are("release map");
        r.run(240);
        quick = quick && calls_are("");
        r.run(10);
        quick = quick && calls_are("request map") && r.now - at == 250;
    }
    ok("a fetch failing right after the publication: asked again after 250 ms, three times", quick);
    r.run(10);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    int64_t at = r.now;
    joined();
    r.run(1990);
    ok("the fourth: the ladder", calls_are(""));
    r.run(10);
    ok("its first step, 2 s", calls_are("request map") && r.now - at == 2000);
    r.m.on_shown(kMapScene, r.now);
    r.run(40000);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    r.run(5000);
    r.run(500);
    joined();
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    at = r.now;
    joined();
    r.run(4990);
    ok("a fetch failing long after the publication: the ladder at once", calls_are(""));
    r.run(10);
    ok("its next step, 5 s", calls_are("request map") && r.now - at == 5000);
}

/* On the car: the KOMBI removed the shown map scene, failed the fetch asked
 * 2 s later within 85-360 ms, and took one asked 3.6 s after the removal
 * (once only 7 s after it): asked at 2 s and again 1.5 s after each failure
 * within a second of the request, the fourth retry comes at about 8.5 s. */
static void removal_retry()
{
    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.run(40000);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    const int64_t removed = r.now;
    joined();
    r.run(1990);
    ok("a scene the display removed: not asked for again within 2 s", calls_are(""));
    r.run(10);
    ok("then asked for", calls_are("request map") && r.now - removed == 2000);
    bool quick = true;
    for (int k = 0; k < SlotManager::kNotReadyRetries; k++) {
        r.run(130);
        r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
        const int64_t at = r.now;
        quick = quick && calls_are("release map") && r.m.status(0).reason == "refused: E_FETCH_STATUS_FAILED";
        r.run(1490);
        quick = quick && calls_are("");
        r.run(10);
        quick = quick && calls_are("request map") && r.now - at == 1500;
    }
    ok("a fetch failing within a second of it: not ready, asked again after 1.5 s, four times", quick);
    ok("no resend charged while the display fails the fetches", r.scenes.resends == 0);
    r.run(130);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    const int64_t at = r.now;
    joined();
    r.run(4990);
    ok("the fifth: the ladder's next step", calls_are(""));
    r.run(10);
    ok("5 s", calls_are("request map") && r.now - at == 5000);
    r.m.on_shown(kMapScene, r.now);
    ok("charged once when the display takes it", r.scenes.resends == 1);

    Rig s;   /* failing later than a second after the request: a refusal, the ladder */
    s.m.want(0, true, false);
    s.m.tick(s.now);
    s.m.on_shown(kMapScene, s.now);
    s.run(40000);
    s.m.on_lost(kMapScene, "fetch removed", s.now);
    s.run(5000);
    s.run(1100);
    joined();
    s.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", s.now);
    ok("a slow failure after a removal is not 'not ready': the ladder",
       s.m.status(0).retry_ms == s.now + 5000);

    /* On the car such failures came up to 360 ms after the request. */
    Rig q;
    q.m.want(0, true, false);
    q.m.tick(q.now);
    q.m.on_shown(kMapScene, q.now);
    q.run(40000);
    q.m.on_lost(kMapScene, "fetch removed", q.now);
    const int64_t gone = q.now;
    q.run(2000);
    joined();
    q.run(320);
    q.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", q.now);
    const int64_t failed = q.now;
    joined();
    q.run(1490);
    bool spaced = calls_are("");
    q.run(10);
    ok("a failure 320 ms after the request asked 2 s after a removal: not ready, asked again 1.5 s later",
       spaced && calls_are("request map") && q.now - failed == 1500 && q.now - gone == 3820);
    q.run(990);
    q.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", q.now);
    const int64_t again = q.now;
    joined();
    q.run(1490);
    spaced = calls_are("");
    q.run(10);
    ok("one 990 ms after its request too, the requests 1.5 s apart and more",
       spaced && calls_are("request map") && q.now - again == 1500);

    Rig k;   /* the slot reported locked after a not-ready failure: nothing asked for until it is free */
    k.m.want(0, true, false);
    k.m.tick(k.now);
    k.m.on_shown(kMapScene, k.now);
    k.run(40000);
    k.m.on_lost(kMapScene, "fetch removed", k.now);
    k.run(2000);
    joined();
    k.run(320);
    k.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", k.now);
    k.slot(kMapSlot, 0, 0);
    joined();
    k.run(5000);
    const bool held = joined().find("request") == std::string::npos;
    k.slot(kMapSlot, 1, 0);
    const int64_t freed = k.now;
    k.run(1100);
    ok("a not-ready retry waits out a lock, then asks once the slot is free",
       held && joined().find("request map") != std::string::npos && k.now - freed <= 1100);

    Rig h;   /* the stock map taking the slot is not a removal by the display */
    h.m.want(0, true, true);
    h.m.tick(h.now);
    h.m.on_shown(kMapScene, h.now);
    h.slot(kMapSlot, 2, kStockMap);
    h.m.on_lost(kMapScene, "fetch removed", h.now);
    ok("a slot the stock HMI takes: the ladder's 2 s", h.m.status(0).retry_ms == h.now + 2000);
}

static void rendering()
{
    Rig n;
    n.m.want(0, true, false);
    n.m.tick(n.now);
    n.m.on_shown(kMapScene, n.now);
    joined();
    n.run(10000);
    ok("no subscription line since start: shown, not observable, nothing done",
       n.m.status(0).rendering == Rendering::Unobservable && n.state(0) == TargetState::Shown && calls_are("") &&
           n.m.renderer_text(n.now).find("not observable") != std::string::npos);

    Rig r;
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.run(100);
    r.m.on_subscription(kMapScene, true, false, kRenderer, r.now);
    r.run(300);
    ok("subscribed at the fetch, before the map: not counted yet", r.m.status(0).rendering == Rendering::None);
    r.m.on_shown(kMapScene, r.now);
    joined();
    ok("shown: verified at once", r.m.status(0).rendering == Rendering::Verified);
    r.run(10000);
    ok("and kept, nothing done", calls_are("") && r.state(0) == TargetState::Shown &&
                                    r.m.status(0).rendering == Rendering::Verified);
    r.m.on_subscription(kMapScene, false, false, kRenderer, r.now);
    r.m.tick(r.now);
    ok("the renderer unsubscribing while shown: checking", r.m.status(0).rendering == Rendering::Checking &&
                                                               r.m.wake_in_ms(r.now) == SlotManager::kVerifyMs);
    r.run(1000);
    r.m.on_subscription(kMapScene, true, false, kRenderer, r.now);
    r.run(1000);
    ok("subscribed again within 1.5 s: verified, nothing done",
       r.m.status(0).rendering == Rendering::Verified && calls_are(""));
    r.m.on_renderer_gone(kRenderer, r.now);
    r.m.tick(r.now);
    r.run(1490);
    ok("the renderer gone: not subscribed for 1.49 s, still shown",
       calls_are("") && r.state(0) == TargetState::Shown && r.m.status(0).rendering == Rendering::Checking);
    r.run(20);
    ok("at 1.5 s: released and asked for again at once, the scene kept",
       calls_are("release map; request map") && r.m.published(0) && r.state(0) == TargetState::Acquiring);
    r.run(200);
    r.m.on_shown(kMapScene, r.now);
    const int64_t shown = r.now;
    r.run(1510);
    ok("shown again, still not subscribed: released and unpublished (a fresh offer next), on the ladder (2 s) this time",
       calls_are("release map; unpublish map") && r.state(0) == TargetState::Waiting &&
           r.m.status(0).retry_ms == shown + SlotManager::kVerifyMs + 2000);
    r.run(2000);
    ok("asked for again at the step, published again", calls_are("publish map; request map"));
    r.m.on_subscription(kMapScene, true, false, kRenderer, r.now);
    r.run(100);
    r.m.on_shown(kMapScene, r.now);
    ok("subscribed: verified", r.m.status(0).rendering == Rendering::Verified && r.m.published(0));

    /* the renderer never subscribing: every kReconnectAfter-th recovery in a row asks the unit to reconnect */
    Rig k;
    int stuck = 0;
    k.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    k.m.on_subscription(kMapScene, true, false, kRenderer, k.now);    /* subscription lines are readable */
    k.m.on_subscription(kMapScene, false, false, kRenderer, k.now);
    k.m.want(0, true, false);
    k.m.tick(k.now);
    k.run(100);
    k.m.on_subscription(kMapScene, true, false, kRenderer, k.now);   /* the console shows subscriptions: then the renderer goes */
    k.m.on_renderer_gone(kRenderer, k.now);
    for (int n = 0; n < SlotManager::kReconnectAfter; n++) {
        k.m.on_shown(kMapScene, k.now);
        k.run(1510);
        for (int w = 0; w < 600 && k.state(0) != TargetState::Acquiring; w++)
            k.run(100);
        k.run(100);
    }
    ok("not subscribed through kReconnectAfter recoveries: one reconnect asked", stuck == 1);
    calls.clear();

    Rig u;
    u.m.on_subscription(0x01000300, true, false, kRenderer, u.now);   /* no target of ours publishes it */
    u.m.want(0, true, false);
    u.m.tick(u.now);
    u.m.on_shown(kMapScene, u.now);
    u.m.on_subscription(kMapScene, true, true, kRenderer, u.now);     /* a scene the client does not know */
    joined();
    u.run(1600);
    ok("a subscription line of any scene makes subscriptions observable; one the client did not know is not ours",
       calls_are("release map; request map"));
}


/* The RAMSES console the car's DLT daemon turns off and on (console_live_since): a subscription line read once,
 * then the console quiet, a shown map whose subscription is not read is not released (the car, 2026-11-23: every
 * showing released 1.5 s after it for 8 min); live again, a map fetched in the quiet stays; its renderer read
 * unsubscribing, or a fetch made while live and not subscribed, is released as before; the console going quiet
 * during the check stops it; with no console_live_since it is checked as before. */
static void quiet_console()
{
    int64_t since = -1;
    Rig r;
    r.m.console_live_since = [&since](int64_t) { return since; };
    r.m.on_subscription(0x01000300, true, false, kRenderer, r.now);   /* subscription lines are readable */
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    joined();
    r.run(10000);
    ok("quiet console: a shown map whose subscription is not read is kept, not verified",
       calls_are("") && r.state(0) == TargetState::Shown && r.m.status(0).rendering == Rendering::Unobservable);
    since = r.now;
    r.run(5000);
    ok("live again: the map fetched while it was quiet stays", calls_are("") && r.state(0) == TargetState::Shown);
    r.m.on_subscription(kMapScene, false, false, kRenderer, r.now);
    r.run(1480);
    ok("its renderer read unsubscribing while live: checking", calls_are("") &&
                                                                    r.m.status(0).rendering == Rendering::Checking);
    r.run(40);
    ok("not subscribed again 1.5 s on: released and asked for again at once", calls_are("release map; request map"));
    r.run(200);
    r.m.on_shown(kMapScene, r.now);
    r.run(1510);
    ok("fetched while live and not subscribed: released again, on the ladder",
       joined().find("release map") != std::string::npos && r.state(0) == TargetState::Waiting);

    Rig q;
    q.m.console_live_since = [&since](int64_t) { return since; };
    since = q.now - 1000;
    q.m.on_subscription(0x01000300, true, false, kRenderer, q.now);
    q.m.want(0, true, false);
    q.m.tick(q.now);
    q.m.on_shown(kMapScene, q.now);
    joined();
    q.run(1000);
    since = -1;
    q.run(5000);
    ok("the console quiet during the check: not released", calls_are("") && q.state(0) == TargetState::Shown &&
                                                              q.m.status(0).rendering == Rendering::Unobservable);

    Rig n;
    n.m.on_subscription(0x01000300, true, false, kRenderer, n.now);
    n.m.want(0, true, false);
    n.m.tick(n.now);
    n.m.on_shown(kMapScene, n.now);
    joined();
    n.run(1510);
    ok("no console_live_since: checked as before", calls_are("release map; request map"));
}

/* The lines logged since the last call. */
static std::string logged()
{
    static uint64_t seq;
    std::vector<std::string> lines;
    cld::log_lines_since(&seq, &lines);
    std::string s;
    for (const std::string &l : lines)
        s += l + "\n";
    return s;
}

static bool requested_none(const std::string &calls) { return calls.find("request") == std::string::npos; }

static const uint64_t kGuideSlot = 0x105, kGuideScene = 0x010004f1;
/* The HMI's maneuver panel; a second content a take-over may unmap (not the
 * HMI's: for the queue's order); the seat-belt-warning panel, never taken
 * over. */
static const uint64_t kBox = 0x01000310, kBoxAlt = 0x01000315, kBelt = 0x01000314;

/* The rig with a hold of kGuideSlot following the map (target 3); from_table:
 * its slot from the slot table instead (guide_slots = auto). */
struct GuideRig : Rig {
    static const int kGuide = 3;
    explicit GuideRig(bool from_table = false, std::vector<uint64_t> map_yield_slots = {},
                      bool preview = false) : Rig(map_yield_slots)
    {
        TargetSpec g;
        g.name = preview ? "guide_auto" : "guide"; g.slot = from_table ? 0 : kGuideSlot; g.scene_id = kGuideScene; g.width = g.height = 16;
        g.trip_preview = preview;
        g.linger_ms = 0; g.take_over_stock = true; g.follows = "map"; g.take_over_contents = {kBox, kBoxAlt};
        if (from_table)
            g.table_slots = {0x105, 0x103};
        m.add(g);
    }
    uint64_t guide_slot() const { return m.targets()[kGuide].slot; }
    /* The hold asked for and shown, the box parked behind it. */
    void hold()
    {
        pass();
        rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
        m.on_shown(kGuideScene, now);
    }
    /* Passes of the render loop, as Service::after_poll runs them. */
    void pass(int64_t ms = 10)
    {
        for (int64_t t = 0; t < ms; t += 10) {
            now += 10;
            m.follow(now);
            m.tick(now);
        }
    }
    void show_map()
    {
        m.want(0, true, true);
        pass();
        rows(kMapSlot, 2, {{kMapScene, 1}});
        m.on_shown(kMapScene, now);
    }
};

static void guide_warm()
{
    GuideRig r(true, {}, true);
    r.port.preloads_ok = true;
    r.show_map();
    joined();
    r.pass();
    ok("030: warm a guide before any trip without choosing or mapping a slot",
       r.state(3) == TargetState::Loading && !r.guide_slot() && !r.m.requested(3) &&
       joined().find("load guide_auto") != std::string::npos);
    r.m.on_fetched(kGuideScene, r.now);
    r.pass(80);
    r.m.trip_layer(3, true, r.now);
    r.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
    joined();
    r.pass();
    const auto calls = joined();
    ok("030: warm guide maps on first reservation without a second fetch",
       r.m.requested(3) && r.guide_slot() == kGuideSlot &&
       calls.find("remap guide_auto") != std::string::npos && calls.find("release") == std::string::npos);
    GuideRig stopped(true, {}, true);
    stopped.port.preloads_ok = true;
    stopped.show_map();
    stopped.pass();
    stopped.m.on_fetched(kGuideScene, stopped.now);
    stopped.m.want(0, true, true, false);
    stopped.pass();
    ok("030: warm guide drops its fetch when map opts out", stopped.state(3) == TargetState::Idle);
}

static void guide_parked_warning()
{
    GuideRig r(true, {}, true);
    r.show_map();
    r.m.trip_layer(3, true, r.now);
    r.rows(0x102, 2, {{0x01000313, 1}});
    r.rows(kGuideSlot, 1, {{kBelt, 0}, {kBox, 3}});
    r.pass();
    r.m.on_parked(kGuideScene, r.now);
    r.m.on_slots({{kGuideSlot, 2, kBelt, 1024, 1}, {kGuideSlot, 2, kBox, 0, 3},
                  {kGuideSlot, 2, kGuideScene, 0, 3}}, r.now);
    joined();
    r.pass(42300);
    const auto parked_calls = joined();
    ok("030: keep a parked guide transparent throughout the reduced panel",
       r.state(3) == TargetState::Parked && r.m.requested(3) && r.m.trip_blocked(3) &&
       r.m.hold_yielding(3) && parked_calls.find("take over") == std::string::npos &&
       parked_calls.find("release") == std::string::npos && parked_calls.find("request") == std::string::npos);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}, {kBelt, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass();
    ok("030: display promotes the existing guide without a new fetch",
       r.state(3) == TargetState::Shown && !r.m.trip_blocked(3) && !r.m.hold_yielding(3) &&
       joined().find("request") == std::string::npos);
    r.m.on_parked(kGuideScene, r.now);
    r.m.on_slots({{kGuideSlot, 2, kBelt, 1024, 1}, {kGuideSlot, 2, kBox, 0, 3},
                  {kGuideSlot, 2, kGuideScene, 0, 3}}, r.now);
    r.pass();
    r.m.trip_layer(3, false, r.now);
    r.pass();
    ok("030: ending guidance during the warning releases the parked scene", !r.m.requested(3));
}

static void guide_quick_restart()
{
    for (bool dropped : {false, true}) {
        GuideRig r(true, {}, true);
        r.port.preloads_ok = true;
        r.show_map();
        r.pass();
        r.m.on_fetched(kGuideScene, r.now);
        r.m.trip_layer(3, true, r.now);
        r.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
        r.hold();
        r.pass(25000);
        r.m.trip_layer(3, false, r.now);
        r.rows(kGuideSlot, 2, {{kBelt, 0}, {kBox, 0}, {kGuideScene, 1}});
        joined();
        r.pass(3120);
        const auto ended = joined();
        ok("030: end the trip without throwing away the loaded guide",
           r.state(3) == TargetState::Loaded && !r.m.requested(3) &&
           ended.find("unmap guide_auto") != std::string::npos &&
           ended.find("release guide_auto") == std::string::npos && ended.find("load guide_auto") == std::string::npos);
        r.rows(kGuideSlot, 1, {{kBelt, 0}, {kBox, 0}, {kGuideScene, 0}});
        r.pass(280);
        if (dropped) {
            r.m.on_lost(kGuideScene, "fetch removed", r.now);
            joined();
            r.pass(24000);
            ok("030: an evicted idle guide does not cycle through background loads",
               r.state(3) == TargetState::Idle && joined().find("load guide_auto") == std::string::npos);
        }
        r.pass(210);
        joined();
        r.m.trip_layer(3, true, r.now);
        r.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}, {kGuideScene, 0}});
        r.pass(20);
        const auto resumed = joined();
        ok(dropped ? "030: new trip requests an evicted guide without waiting for the preload ladder"
                   : "030: quick route restart maps the retained guide without refetching",
           r.state(3) == TargetState::Acquiring &&
           resumed.find(dropped ? "request guide_auto" : "remap guide_auto") != std::string::npos &&
           resumed.find("take over") == std::string::npos);
    }
}

// Replay 16:10:30 UTC. The cached row names the ordinary turn while
// parked is reported 183 ms before the occupied slot report.
static void guide_030_late_table()
{
    enum Case { Normal, Warning, Expired, Background, Ambiguous, Gone, Disabled };
    for (Case test : {Normal, Warning, Expired, Background, Ambiguous, Gone, Disabled}) {
        GuideRig r(true, {}, true);
        r.port.preloads_ok = true;
        r.show_map();
        r.pass();
        r.m.on_fetched(kGuideScene, r.now);
        r.pass(100);
        r.m.trip_layer(3, true, r.now);
        r.pass(150);
        r.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
        r.m.on_turn_visibility(kBox, 1);
        r.m.on_other_foreground(kBox, r.now);
        joined();
        r.pass(90);
        ok("030: listing and foreground alone cannot displace BMW", joined().find("take over") == std::string::npos);
        if (test == Warning) r.m.on_turn_visibility(kBelt, 1);
        if (test == Expired) r.pass(200);
        if (test == Background) r.m.on_turn_visibility(kBox, 2);
        if (test == Ambiguous) r.rows(0x103, 1, {{kBox, 0}});
        if (test == Gone) r.m.on_turn_visibility(kBox, 0);
        if (test == Disabled) r.m.want(0, true, true, false);
        r.now += 4;
        r.m.on_parked(kGuideScene, r.now);
        r.pass();
        const auto first = joined();
        ok("030: only fresh normal parked guide acts before the delayed slot row",
           (first.find("take over guide_auto 0x1000310") != std::string::npos) == (test == Normal) &&
           first.find("take over guide_auto 0x1000314") == std::string::npos);
        if (test == Normal) {
            r.pass(170);
            r.rows(kGuideSlot, 2, {{kGuideScene, 3}, {kBox, 1}, {kBelt, 3}});
            r.pass();
            ok("030: late occupied row does not repeat the request", joined().find("take over") == std::string::npos);
        }
    }
}

static void lane_prefetch_030()
{
    const uint64_t id = 0x010004f2, stock = 0x01000311, reduced = 0x01000312;
    for (int path = 0; path < 9; ++path) {
        GuideRig r(true, {}, true);
        r.port.preloads_ok = true;
        TargetSpec lane;
        lane.name = "lane"; lane.follows = "map"; lane.slot = 0x101; lane.scene_id = id;
        lane.lane_preview = lane.take_over_stock = true;
        lane.width = lane.height = 16; lane.linger_ms = 0; lane.take_over_contents = {stock};
        r.m.add(lane);
        auto step = [&](bool card, int dt = 10) {
            r.now += dt;
            r.m.follow(r.now, card);
            r.m.tick(r.now);
            return joined();
        };
        r.show_map();
        r.pass();
        r.m.on_fetched(kGuideScene, r.now);
        r.rows(0x102, 2, {{0x01000313, 1}});
        r.rows(0x101, 2, {{stock, 1}});
        r.pass();
        ok("030: no lane preload with just a map", !r.m.loaded(4) && !r.m.requested(4));
        r.m.trip_layer(3, true, r.now);
        r.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
        r.hold();
        joined();
        const auto first = step(false);
        ok("030: active ETA prefetches without mapping or displacing the lower row",
           r.m.loaded(4) && !r.m.requested(4) && first.find("load lane") != std::string::npos &&
           first.find("take over") == std::string::npos);
        if (path == 7 || path == 8) {
            if (path == 7)
                r.m.on_refused(id, Refusal::FetchFailed, "display rejected idle fetch", r.now);
            else
                step(false, SlotManager::kStartTimeoutMs);
            joined();
            r.pass(8500);
            const auto retry = joined();
            ok("030: a refused or timed-out speculative fetch stays idle",
               retry.find("load lane") == std::string::npos && !r.m.loaded(4) && !r.m.requested(4));
            ok("030: the next real row can recover a speculative fetch failure",
               step(true).find("request lane") != std::string::npos && r.m.requested(4));
            continue;
        }
        r.m.on_fetched(id, r.now);
        if (path <= 3) {
            if (path == 0) r.m.trip_layer(3, false, r.now);
            if (path == 1) r.rows(0x101, 2, {{reduced, 1}, {stock, 3}});
            if (path == 2) r.m.want(0, true, true, false);
            if (path == 3) r.rows(0x102, 1, {{0x01000313, 0}});
            const auto gone = step(false);
            ok("030: stop, warning, opt-out or loss of road discards an unused fetch",
               !r.m.loaded(4) && !r.m.requested(4) && gone.find("release lane") != std::string::npos &&
               gone.find("take over") == std::string::npos);
            continue;
        }
        if (path == 4) {
            r.m.on_lost(id, "idle scene evicted", r.now);
            joined();
            r.pass(6500);
            ok("030: no reload loop if the car drops a speculative lane fetch",
               joined().find("load lane") == std::string::npos && !r.m.loaded(4) && !r.m.requested(4));
            ok("030: an actual recommendation still works after eviction",
               step(true).find("request lane") != std::string::npos && r.m.requested(4));
            continue;
        }
        ok("030: first real card maps the fetched cover without waiting for a second fetch",
           step(true).find("remap lane") != std::string::npos && r.m.requested(4));
        r.rows(0x101, 2, {{stock, 1}, {id, 3}});
        r.m.on_parked(id, r.now);
        ok("030: first takeover follows a visible card", step(true).find("take over lane") != std::string::npos);
        r.rows(0x101, 2, {{stock, 3}, {id, 1}});
        r.m.on_shown(id, r.now);
        step(true, 2000);
        if (path == 5) {
            r.rows(0x101, 2, {{reduced, 1}, {stock, 3}, {id, 3}});
            const auto gone = step(true);
            ok("030: warning releases the active lane cover and its fetch",
               !r.m.requested(4) && !r.m.loaded(4) && gone.find("release lane") != std::string::npos);
            continue;
        }
        auto clear = step(false);
        ok("030: field clear immediately restores BMW while keeping the fetched scene",
           !r.m.requested(4) && r.m.loaded(4) && clear.find("unmap lane") != std::string::npos);
        r.rows(0x101, 2, {{stock, 1}, {id, 3}});
        step(true);
        ok("030: wait for actual unmap before reusing a parked cover", !r.m.requested(4));
        r.rows(0x101, 2, {{stock, 1}});
        ok("030: next card reuses the loaded cover after unmap is confirmed",
           step(true).find("remap lane") != std::string::npos && r.m.requested(4));
    }
}

static void guide_foreground_refresh()
{
    GuideRig lanes(true, {}, true);
    lanes.rows(0x102, 2, {{0x01000313, 1}});
    lanes.rows(0x101, 2, {{0x01000312, 3}, {0x01000311, 1}});
    ok("030: ordinary lanes with reduced layout parked allow ETA", !lanes.m.trip_blocked(3));
    lanes.rows(0x101, 2, {{0x01000312, 1}, {0x01000311, 3}});
    ok("030: reduced layout alone suspends ETA even before the road changes", lanes.m.trip_blocked(3));
    lanes.rows(0x101, 2, {{0x01000311, 3}, {0x01000312, 2}});
    ok("030: background reduced layout still reserves message space", lanes.m.trip_blocked(3));
    lanes.rows(0x101, 2, {{0x01000311, 1}, {0x01000312, 3}});
    ok("030: normal layout restores ETA", !lanes.m.trip_blocked(3));
    lanes.rows(0x102, 2, {{0x01000313, 3}});
    ok("030: normal lanes alone cannot restore ETA without the road", lanes.m.trip_blocked(3));
    TargetSpec lane;
    lane.name = "lane"; lane.follows = "map"; lane.slot = 0x101; lane.scene_id = 0x010004f2;
    lane.lane_preview = lane.take_over_stock = true;
    lane.width = lane.height = 16; lane.linger_ms = 0; lane.take_over_contents = {0x01000311};
    lanes.m.add(lane);
    lanes.show_map();
    auto step = [&](bool card) {
        lanes.now += 20;
        lanes.m.follow(lanes.now, card);
        lanes.m.tick(lanes.now);
        return lanes.m.requested(4);
    };
    ok("030: no lane hold without road clearance", !step(true));
    lanes.rows(0x102, 2, {{0x01000313, 1}});
    ok("030: no lane hold without displayed recommendations", !step(false));
    SlotInfo ordinary, reduced_lanes;
    ordinary.slot = 0x101; ordinary.status = 2; ordinary.content = 0x01000311; ordinary.map_status = 1;
    reduced_lanes = ordinary;
    reduced_lanes.klass = 1024; reduced_lanes.content = 0x01000312; reduced_lanes.map_status = 3;
    lanes.m.on_slots({reduced_lanes, ordinary}, lanes.now);
    ok("030: lane card with normal layout asks for its own slot", step(true));
    SlotInfo cover = ordinary;
    cover.content = lane.scene_id; cover.map_status = 3;
    lanes.m.on_slots({reduced_lanes, ordinary, cover}, lanes.now);
    lanes.m.on_parked(lane.scene_id, lanes.now);
    joined();
    ok("030: only ordinary lanes are displaced", step(true) && joined().find("take over") != std::string::npos);
    // Same sequence as the 030 map handoff. The ordinary row disappears
    // before the parked scene is promoted, leaving an available slot.
    lanes.now += 88;
    cover.status = ordinary.status = reduced_lanes.status = 1;
    ordinary.map_status = 0;
    lanes.m.on_slots({reduced_lanes, ordinary, cover}, lanes.now);
    ok("030: parked lane cover survives the transient available slot", step(true));
    ordinary.map_status = 3;
    lanes.m.on_slots({reduced_lanes, ordinary, cover}, lanes.now);
    lanes.now += 82;
    ok("030: no release while both lane rows are parked", step(true));
    cover.status = ordinary.status = reduced_lanes.status = 2;
    cover.map_status = 1;
    lanes.m.on_slots({reduced_lanes, ordinary, cover}, lanes.now);
    lanes.m.on_shown(lane.scene_id, lanes.now);
    ok("030: parked ordinary lanes keep the replacement", step(true));
    ordinary.map_status = 0;
    lanes.m.on_slots({reduced_lanes, ordinary, cover}, lanes.now);
    lanes.now += 108000;
    ok("030: confirmed cover survives a long recommendation without a re-map", step(true));
    lanes.rows(0x101, 2, {{0x01000312, 1}, {lane.scene_id, 3}, {0x01000311, 3}});
    ok("030: Check Control releases the lane slot immediately", !step(true));
    lanes.rows(0x101, 2, {{0x01000311, 3}, {0x01000314, 1}});
    ok("030: a warning never triggers a lane hold", !step(true));
    for (int path = 0; path < 7; ++path) {
        GuideRig r(true, {}, true);
        r.m.add(lane);
        r.show_map();
        r.rows(0x102, 2, {{0x01000313, 1}});
        ordinary.map_status = 1;
        ordinary.status = reduced_lanes.status = cover.status = 2;
        cover.map_status = 3;
        r.m.on_slots({ordinary, reduced_lanes}, r.now);
        r.m.follow(r.now, true);
        r.m.tick(r.now);
        r.m.on_slots({cover, ordinary, reduced_lanes}, r.now);
        r.m.on_parked(lane.scene_id, r.now);
        joined();
        r.m.follow(r.now, true);
        r.m.tick(r.now);
        ok("030: lane transition starts with exactly the ordinary owner",
           r.m.requested(4) && joined().find("take over lane 0x1000311") != std::string::npos);
        cover.status = ordinary.status = reduced_lanes.status = path == 3 ? 0 : 1;
        ordinary.map_status = 0;
        if (path == 4) reduced_lanes.map_status = 1;
        if (path == 5) cover.map_status = 0;
        std::vector<SlotInfo> rows{ordinary, reduced_lanes, cover};
        if (path == 6) {
            SlotInfo foreign = cover;
            foreign.content = 0x010004ab;
            rows.push_back(foreign);
        }
        r.now += path == 0 ? 500 : 100;
        r.m.on_slots(rows, r.now);
        if (path == 2) r.rows(0x102, 1, {{0x01000313, 3}});
        r.m.follow(r.now, path != 1);
        r.m.tick(r.now);
        ok("030: release on timeout, no card, no road, lock, warning, missing cover or foreign row",
           !r.m.requested(4) && joined().find("take over") == std::string::npos);
        reduced_lanes.map_status = 3;
    }
    GuideRig early(true, {}, true);
    early.show_map();
    early.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
    early.pass();
    ok("030: no reservation without a trip", !early.m.requested(3));
    early.m.trip_layer(3, true, early.now);
    early.pass();
    ok("030: request before the 380ms foreground event", early.m.requested(3) && early.guide_slot() == 0x105);
    early.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 0}});
    early.m.on_shown(kGuideScene, early.now);
    early.pass(370);
    ok("030: transparent hold remains ready", early.m.requested(3));
    early.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    early.pass(1500);
    ok("030: parked BMW box keeps the hold", early.m.requested(3));
    GuideRig timeout(true, {}, true);
    timeout.show_map();
    timeout.m.trip_layer(3, true, timeout.now);
    timeout.rows(kGuideSlot, 2, {{kBelt, 1}, {kBox, 0}});
    timeout.pass();
    ok("030: no preparation over a warning", !timeout.m.requested(3));
    timeout.rows(kGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});
    timeout.pass();
    ok("030: preparation after warning", timeout.m.requested(3));
    timeout.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 0}});
    timeout.m.on_shown(kGuideScene, timeout.now);
    timeout.pass(1600);
    ok("030: the reservation spans the 1.42 s start seen on a cold route", timeout.m.requested(3));
    timeout.pass(1000);
    ok("030: reservation expires if BMW never maps the box", !timeout.m.requested(3));
    GuideRig legacy(true);
    legacy.show_map();
    joined();
    legacy.m.on_other_foreground(kBox, legacy.now);
    ok("guide: no early refresh outside 030 preview", joined().empty());
    GuideRig r(true, {}, true);
    joined();
    r.m.on_other_foreground(kBox, r.now);
    ok("guide: no early refresh without the map", joined().empty());
    r.show_map();
    joined();
    r.m.on_other_foreground(kBelt, r.now);
    ok("guide: warnings never trigger a turn-box refresh", joined().empty());
    r.m.on_other_foreground(kBox, r.now);
    ok("guide: early event requests only the slot table", joined() == "slots?" &&
       !r.m.requested(GuideRig::kGuide) && !r.guide_slot());
    r.m.on_other_foreground(kBox, r.now + 50);
    ok("guide: coalesce repeated foreground events", joined().empty());
    r.rows(kGuideSlot, 2, {{kBelt, 1}, {kBox, 3}});
    r.pass();
    ok("guide: fresh table gives the warning priority", !r.m.requested(GuideRig::kGuide));
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.pass();
    ok("guide: request only after table confirms the slot", r.m.requested(GuideRig::kGuide));
    joined();
}

static void guide_follows_the_map()
{
    GuideRig r;
    logged();
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}});   /* a route: the box shown */
    r.pass(3000);
    ok("hold: the map not shown, the guidance slot not asked for", joined().find("guide") == std::string::npos);
    r.show_map();
    joined();
    r.pass();
    ok("the map shown: the hold's empty scene published and asked for", calls_are("publish guide; request guide") &&
                                                                          r.state(GuideRig::kGuide) ==
                                                                              TargetState::Acquiring);
    ok("logged with ours and the slot's rows",
       logged().find("target guide: hold acquiring (was idle); ours 0x10004f1; slot 0x105 status 2: 0x1000310 class "
                     "0 map 1, 0x1000315 class 0 map 3") != std::string::npos);
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    joined();
    r.pass();
    ok("parked behind the box: the HMI's contents mapped before ours unmapped as the HMI, shown and parked",
       calls_are("take over guide 0x1000310; take over guide 0x1000315; slots?"));
    const std::string over = logged();
    ok("the take-over logged with what it unmapped, ours and the rows",
       over.find("target guide: take-over 1 (1 since start): unmapping the stock HMI's 0x1000310 (class 0, map "
                 "status 1), 0x1000315 (class 0, map status 3) in slot 0x105 as the HMI; the next") !=
               std::string::npos &&
           over.find("ours 0x10004f1; slot status 2:") != std::string::npos);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}, {kBoxAlt, 3}});
    r.m.on_shown(kGuideScene, r.now);
    const std::string again = logged();
    ok("the HMI maps the box again behind ours: a line for each content, and the hold shown",
       again.find("target guide: the stock HMI's 0x1000310 is mapped again, parked behind ours (map status 3, "
                  "was 1)") != std::string::npos &&
           again.find("the stock HMI's 0x1000315 is mapped again, parked behind ours (map status 3, was 3)") ==
               std::string::npos &&
           again.find("target guide: hold shown (was parked)") != std::string::npos &&
           r.state(GuideRig::kGuide) == TargetState::Shown);
    r.pass(60000);
    ok("held behind the map for a minute: no more take-overs, no traffic", calls_are("") &&
                                                                            r.state(GuideRig::kGuide) ==
                                                                                TargetState::Shown);
    r.m.want(0, false, false);
    r.pass(30);
    ok("the map no longer shown (lingering): the hold released within three passes",
       calls_are("release guide") && r.state(0) == TargetState::Lingering &&
           r.state(GuideRig::kGuide) == TargetState::Idle &&
           logged().find("target guide: hold idle (was lingering)") != std::string::npos);
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}});
    r.m.want(0, true, true);
    r.pass(20);
    ok("the map shown again from its linger: the hold asked for again at once, in the same scene",
       calls_are("request guide") && r.state(0) == TargetState::Shown);

    GuideRig p;
    p.rows(kGuideSlot, 2, {{kBox, 1}});
    p.show_map();
    p.pass();
    p.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    p.m.on_parked(kGuideScene, p.now);
    p.m.want(0, false, false);
    joined();
    p.pass(30);
    ok("parked when the map goes: released", joined().find("release guide") != std::string::npos &&
                                                 p.state(GuideRig::kGuide) == TargetState::Idle);
}

/* The HMI's assisted driving view (Kombi_SichtAbsichtScene) in 0x111: the HMI
 * takes its map out of 0x100 and maps the view there, which the KOMBI draws
 * over the middle of the map area. */
static const uint64_t kAdvSlot = 0x111, kAdvScene = 0x01000360;

static void map_gives_way_to_assisted_driving_view()
{
    GuideRig r(false, {kAdvSlot});
    logged();
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    r.hold();
    r.pass(20);
    ok("adv: the map and the hold shown, the stock map parked behind ours",
       r.state(0) == TargetState::Shown && r.state(GuideRig::kGuide) == TargetState::Shown);
    joined();
    logged();

    /* Cruise control on: the HMI unmaps its map and maps the view into 0x111. */
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 0}});
    r.rows(kAdvSlot, 2, {{kAdvScene, 1}});
    r.pass(50);
    const std::string on = joined();
    ok("adv: the view shown in 0x111 releases the map, and the hold with it",
       on.find("release map") != std::string::npos && on.find("release guide") != std::string::npos &&
           r.state(0) == TargetState::Waiting && r.m.status(0).reason == "a stock pop-up shows in its place" &&
           r.state(GuideRig::kGuide) == TargetState::Idle);
    ok("adv: logged as giving way, not as route guidance",
       logged().find("target map: stock content shows in a slot it gives way to") != std::string::npos);
    r.rows(kMapSlot, 1, {{kHmiMap, 0}});
    r.pass(10 * 60 * 1000);
    ok("adv: ten minutes of the view: the map not asked for, no take-overs, no traffic", calls_are(""));

    /* Cruise control off: the view goes, the HMI maps its map again and it shows. */
    r.rows(kAdvSlot, 1, {{kAdvScene, 0}});
    r.rows(kMapSlot, 2, {{kHmiMap, 1}});
    r.pass(1400);
    ok("adv: still waiting within map_yield_ms after the view goes", requested_none(joined()));
    r.pass(200);
    ok("adv: asked for again once map_yield_ms has passed", joined().find("request map") != std::string::npos);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    r.pass(20);
    ok("adv: parked behind the stock map: taken over from it", joined().find("take over map 0x1000300") !=
                                                                  std::string::npos);
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    r.m.on_shown(kMapScene, r.now);
    r.pass(20);
    ok("adv: the map shown again, and the hold asked for again",
       r.state(0) == TargetState::Shown && joined().find("request guide") != std::string::npos);

    /* The view on and off five times in a minute: the hold follows each time and is never given up. */
    for (int k = 0; k < 5; k++) {
        r.hold();
        r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 0}});
        r.rows(kAdvSlot, 2, {{kAdvScene, 1}});
        r.pass(3000);
        r.rows(kAdvSlot, 1, {{kAdvScene, 0}});
        r.rows(kMapSlot, 2, {{kHmiMap, 1}});
        r.pass(1600);
        r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
        r.m.on_parked(kMapScene, r.now);
        r.pass(20);
        r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
        r.m.on_shown(kMapScene, r.now);
        r.pass(20);
    }
    ok("adv: on and off five times in a minute: the map back each time, the hold asked for again, never given up",
       r.state(0) == TargetState::Shown && r.state(GuideRig::kGuide) == TargetState::Acquiring &&
           logged().find("hold given up") == std::string::npos);

    /* map_yield_slots empty: the map stays shown under the view. */
    GuideRig k;
    k.show_map();
    k.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 0}});
    k.rows(kAdvSlot, 2, {{kAdvScene, 1}});
    joined();
    k.pass(3000);
    ok("adv: no yield slots: the map stays shown under the view",
       k.state(0) == TargetState::Shown && joined().find("release map") == std::string::npos);

    /* A layer with yield false keeps the map shown under the view. */
    GuideRig y(false, {kAdvSlot});
    y.show_map();
    y.m.want(0, true, true, true, false);
    y.rows(kAdvSlot, 2, {{kAdvScene, 1}});
    joined();
    for (int t = 0; t < 300; t++) {
        y.m.want(0, true, true, true, false);
        y.pass();
    }
    ok("adv: a layer with yield 0 keeps the map shown under the view",
       y.state(0) == TargetState::Shown && joined().find("release map") == std::string::npos);
}

/* The status lists every slot the reports name: what the KOMBI shows beside ours (a dark box under a layout). */
static void table_in_status()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}});
    r.rows(kMapSlot, 2, {{kMapScene, 1}});
    const std::string t = r.m.table_text();
    ok("the table text: a line for each slot reported, its rows in order",
       t.find("slot 0x100 status 2: 0x10004f0 class 0 map 1\n") != std::string::npos &&
           t.find("slot 0x105 status 2: 0x1000310 class 0 map 1, 0x1000315 class 0 map 3\n") != std::string::npos);
}

static void guide_queue_order()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}, {kBoxAlt, 3}});   /* mapped after ours */
    joined();
    logged();
    r.pass();
    ok("take-over: the shown box unmapped; content mapped after ours left parked behind it",
       calls_are("take over guide 0x1000310; slots?") &&
           logged().find("unmapping the stock HMI's 0x1000310 (class 0, map status 1) in slot 0x105 as the HMI; "
                         "left parked, mapped after ours: 0x1000315 (class 0, map status 3)") != std::string::npos);
    /* One report for the unmap and the HMI's map again: 1 -> 3, never 0. */
    r.rows(kGuideSlot, 2, {{kBoxAlt, 1}, {kGuideScene, 3}, {kBox, 3}});
    r.pass(3000);
    ok("a stock content shown in its place: unmapped at the next take-over, the re-mapped box left behind ours",
       joined().find("take over guide 0x1000315") != std::string::npos &&
           logged().find("take-over 2 (2 since start): unmapping the stock HMI's 0x1000315 (class 0, map status 1) "
                         "in slot 0x105 as the HMI; left parked, mapped after ours: 0x1000310") != std::string::npos);

    GuideRig a;
    a.rows(kGuideSlot, 2, {{kBox, 1}});
    a.show_map();
    a.pass();
    a.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}});   /* mapped while ours is asked for */
    a.rows(kGuideSlot, 2, {{kBox, 1}, {kBoxAlt, 3}, {kGuideScene, 3}});
    a.m.on_parked(kGuideScene, a.now);
    joined();
    a.pass();
    ok("content mapped while ours was asked for can be ahead of it: unmapped too",
       calls_are("take over guide 0x1000310; take over guide 0x1000315; slots?"));
}

static void guide_never_verified_out()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.m.on_subscription(kMapScene, true, false, "renderer-1", r.now);   /* subscriptions observable */
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    joined();
    r.pass(60000);
    ok("subscriptions observable, the KOMBI never subscribing to the hold's empty scene: kept, never released",
       calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown &&
           r.m.status(GuideRig::kGuide).rendering == Rendering::Checking && r.state(0) == TargetState::Shown);
}

/* Slot 0x105 as the car reported it with a route (2026-11-03): the box
 * shown, the seat-belt variant 0x01000314 parked behind it at all times. */
static void guide_live_route()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.show_map();
    joined();
    r.pass();
    ok("the box shown, the seat-belt panel parked: the hold asked for", calls_are("publish guide; request guide"));
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    joined();
    logged();
    r.pass();
    ok("parked behind both: the box taken over, the seat-belt panel left alone",
       calls_are("take over guide 0x1000310; slots?") &&
           logged().find("unmapping the stock HMI's 0x1000310 (class 0, map status 1) in slot 0x105 as the HMI; the "
                         "next") != std::string::npos);
    /* The KOMBI shows ours, not the parked seat-belt panel; the HMI maps the
     * box again behind ours about 100 ms later, before our map status. */
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}});
    r.pass(100);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.pass(5000);
    ok("ours shown, the box mapped again behind it: no second take-over", joined().find("take over") ==
                                                                               std::string::npos);
    r.m.on_shown(kGuideScene, r.now);
    r.pass(60000);
    ok("held a minute with both parked behind it: no traffic, no yield",
       calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown &&
           logged().find("yields") == std::string::npos);
    r.m.want(0, false, false);
    r.pass(30);
    ok("the map hidden: released", calls_are("release guide") && r.state(GuideRig::kGuide) == TargetState::Idle);
}

static void guide_yields()
{
    /* The take-over as on the car, but the KOMBI promotes the seat-belt
     * panel instead of ours. */
    GuideRig k;
    k.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    k.show_map();
    k.pass();
    k.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    k.m.on_parked(kGuideScene, k.now);
    k.pass();
    joined();
    logged();
    k.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}});
    k.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}, {kBox, 3}});
    k.pass();
    ok("the seat-belt panel promoted instead of ours: released in the same pass, never taken over",
       calls_are("release guide") && k.state(GuideRig::kGuide) == TargetState::Idle &&
           logged().find("target guide: hold yields to 0x1000314 (class 0, map status 1)") != std::string::npos);
    k.rows(kGuideSlot, 2, {{kBelt, 1}, {kBox, 3}});
    k.pass(10000);
    ok("not asked for while it is shown, the map shown", calls_are("") && k.state(0) == TargetState::Shown);
    k.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    k.pass();
    ok("parked again: asked for again", calls_are("request guide") &&
                                            logged().find("hold no longer yields: 0x1000314 is not shown") !=
                                                std::string::npos);

    /* A seat-belt warning while held: the KOMBI shows the panel over ours. */
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    joined();
    r.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}, {kBox, 3}});
    r.m.on_parked(kGuideScene, r.now);
    r.pass();
    ok("the seat-belt panel shown over the hold: released, never taken over",
       calls_are("slots?; release guide") && r.state(GuideRig::kGuide) == TargetState::Idle);
    r.rows(kGuideSlot, 2, {{kBelt, 1}, {kBox, 3}});
    r.pass(10000);
    ok("not asked for while it is shown", calls_are(""));
    r.rows(kGuideSlot, 2, {{kBelt, 0}, {kBox, 1}});
    r.pass();
    ok("unmapped: asked for again", calls_are("request guide"));

    GuideRig b;
    b.rows(kGuideSlot, 2, {{kBelt, 1}});
    b.show_map();
    joined();
    b.pass(5000);
    ok("the seat-belt panel shown when the map is: never asked for, never taken over", calls_are(""));

    GuideRig o;
    o.rows(kGuideSlot, 2, {{kBox, 1}});
    o.show_map();
    o.pass();
    o.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    o.m.on_parked(kGuideScene, o.now);
    o.rows(kGuideSlot, 2, {{0x01000330, 1}, {kGuideScene, 3}});   /* other HMI content in its place */
    joined();
    o.pass(5000);
    ok("parked behind HMI content off the list: yields, no take-over", calls_are("release guide") &&
                                                                        o.state(GuideRig::kGuide) == TargetState::Idle);
}

/* The guide hold parked behind the box, then a lock that unmaps it with no
 * map status: released 3 s later, not a loss, and asked for again once the
 * slot is free. */
static void guide_not_mapped()
{
    GuideRig h;
    h.rows(kGuideSlot, 2, {{kBox, 1}});
    h.show_map();
    h.pass();
    h.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    h.m.on_parked(kGuideScene, h.now);
    h.pass();
    ok("guide: parked behind the box: a take-over", joined().find("take over guide 0x1000310") != std::string::npos);
    h.rows(kGuideSlot, 0, {{kBox, 1}, {kGuideScene, 0}});
    h.pass(3000);
    ok("guide: unmapped in its locked slot 3 s: released, waiting",
       joined().find("release guide") != std::string::npos && h.state(GuideRig::kGuide) == TargetState::Waiting);
    h.pass(5000);
    ok("guide: not asked for while the slot is locked", requested_none(joined()));
    h.rows(kGuideSlot, 2, {{kBox, 1}});
    h.pass();
    ok("guide: the slot free: asked for again at once", calls_are("request guide"));
    h.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    h.m.on_shown(kGuideScene, h.now);
    h.pass(5000);
    ok("guide: shown, not given up", h.state(GuideRig::kGuide) == TargetState::Shown &&
                                         logged().find("given up") == std::string::npos);
}

/* A door opened: the KOMBI locks 0x105 and unmaps everything in it, then
 * the HMI maps the box and the seat-belt panel again, as seen on the car
 * (2026-11-03) with `panel` there. The map staying shown is this test's. */
static void guide_door_lock()
{
    GuideRig h;
    h.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    h.show_map();
    h.pass();
    h.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    h.m.on_shown(kGuideScene, h.now);
    joined();
    logged();
    const int64_t door = h.now;
    h.rows(kGuideSlot, 0, {{kGuideScene, 0}, {kBelt, 0}, {kBox, 0}});
    h.m.on_lost(kGuideScene, "unmapped", h.now);
    h.pass(9000);
    const std::string locked = joined();
    ok("the lock, the box unmapped with it: the hold down, not asked for while it lasts",
       locked.find("release guide") == 0 && requested_none(locked) &&
           h.state(GuideRig::kGuide) == TargetState::Idle);
    h.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    h.pass();
    ok("the slot free, the box shown again: asked for at once", calls_are("request guide"));
    h.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    h.m.on_parked(kGuideScene, h.now);
    joined();
    h.pass();
    const std::string over = joined();
    ok("parked: one take-over, of the box", over.find("take over guide 0x1000310") == 0 &&
                                                over.rfind("take over") == 0);
    h.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    h.m.on_shown(kGuideScene, h.now);
    h.pass(door + 15000 - h.now);
    ok("held again, not given up", calls_are("") && h.state(GuideRig::kGuide) == TargetState::Shown &&
                                       logged().find("given up") == std::string::npos);
    /* A second lock 15 s after the first, the slot back 1 s later. */
    h.rows(kGuideSlot, 0, {{kGuideScene, 0}, {kBelt, 0}, {kBox, 0}});
    h.m.on_lost(kGuideScene, "unmapped", h.now);
    h.pass(1000);
    joined();
    h.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    h.pass();
    ok("a second lock 15 s later: asked for at once when the slot is free, the ladder not climbed",
       calls_are("request guide"));

    /* The map lost with it: its slot locked too, the map refused "fetch
     * removed" once when the slots come back and shown at the next try. */
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    joined();
    logged();
    const int64_t lock = r.now;
    r.rows(kMapSlot, 0, {{kMapScene, 0}});
    r.rows(kGuideSlot, 0, {{kGuideScene, 0}, {kBelt, 0}, {kBox, 0}});
    r.m.on_lost(kMapScene, "unmapped", r.now);
    r.m.on_lost(kGuideScene, "unmapped", r.now);
    r.pass();
    ok("the lock: the map and the hold down", calls_are("release map; release guide"));
    int map_requests = 0;
    int64_t map_shown = -1, guide_request = -1;
    std::string all;
    for (int64_t w = 0; w < 30000 && guide_request < 0; w += 10) {
        if (w == 2000) {
            r.slot(kMapSlot, 1, 0);
            r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});   /* the HMI maps its contents again */
        }
        r.pass();
        const std::string c = joined();
        all += c + "; ";
        if (c.find("request map") != std::string::npos && ++map_requests == 1) {
            r.m.on_refused(kMapScene, Refusal::Transient, "fetch removed", r.now);
        } else if (c.find("request map") != std::string::npos) {
            r.rows(kMapSlot, 2, {{kMapScene, 1}});
            r.m.on_shown(kMapScene, r.now);
            map_shown = r.now;
        }
        if (c.find("request guide") != std::string::npos)
            guide_request = r.now;
    }
    ok("the slots free: the map refused once, then shown; the hold asked for only once the map is shown",
       map_requests == 2 && map_shown > lock && guide_request > map_shown &&
           all.find("request guide") == all.rfind("request guide"));
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    joined();
    r.pass();
    const std::string again = joined();
    ok("one take-over, of the box", again.find("take over guide 0x1000310") == 0 && again.rfind("take over") == 0);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass(10000);
    ok("the map lost too: held again once it is shown, not given up",
       calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown &&
           logged().find("given up") == std::string::npos);
}

/* The take-overs' count starts over once the hold has been shown 10 s. */
static void guide_take_over_settle()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass(5000);
    logged();
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}, {kBelt, 3}});   /* the box over ours again */
    r.m.on_parked(kGuideScene, r.now);
    r.pass();
    ok("parked again 5 s after shown: the count goes on",
       logged().find("take-over 2 (2 since start): unmapping the stock HMI's 0x1000310") != std::string::npos);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}, {kBelt, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass(10000);
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}, {kBelt, 3}});
    r.m.on_parked(kGuideScene, r.now);
    r.pass();
    ok("parked again 10 s after shown: the count started over, the take-over at once",
       logged().find("take-over 1 (3 since start): unmapping the stock HMI's 0x1000310") != std::string::npos);
}

static void guide_gives_up()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    logged();
    int requests = 0;
    for (int k = 0; k < 6; k++) {
        bool asked = false;
        for (int64_t w = 0; w < 30000 && !asked; w += 100) {
            r.pass(100);
            asked = joined().find("request guide") != std::string::npos;
        }
        if (!asked)
            break;
        requests++;
        r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
        r.m.on_shown(kGuideScene, r.now);
        r.rows(kGuideSlot, 2, {{kBox, 1}});   /* the HMI's box over ours again */
        r.m.on_lost(kGuideScene, "fetch removed", r.now);
    }
    r.pass(300000);
    ok("our scene removed 4 times within 60 s: given up, not asked for again",
       requests == 4 && joined().find("request guide") == std::string::npos &&
           logged().find("target guide: hold given up: its scene fetch removed, 4 losses within 60 s") !=
               std::string::npos);

    GuideRig l;
    l.rows(kGuideSlot, 2, {{kBox, 1}});
    l.show_map();
    int asked = 0;
    for (int k = 0; k < 6; k++) {
        l.pass(1100);
        if (joined().find("request guide") == std::string::npos)
            break;
        asked++;
        l.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
        l.m.on_shown(kGuideScene, l.now);
        l.rows(kGuideSlot, 0, {{kGuideScene, 0}, {kBox, 0}});   /* a lock */
        l.m.on_lost(kGuideScene, "unmapped", l.now);
        l.rows(kGuideSlot, 2, {{kBox, 1}});
    }
    ok("losses to a lock do not count", asked == 6);
}

/* The G20 in #281: our scene parks before the table names the warning.
 * On later requests the warning arrives while the hold is still acquiring. */
static void guide_warning_cycles()
{
    GuideRig r(true);
    const uint64_t slot = 0x103;
    r.show_map();
    joined();
    logged();
    for (int k = 0; k < 8; k++) {
        r.rows(slot, 1, {{kBox, 3}, {kBelt, 0}});
        r.pass();
        ok("box mapped before the warning: hold requested", joined().find("request guide") != std::string::npos);
        const bool shown = k == 0 || k >= 5;
        if (shown) {
            r.rows(slot, 2, {{kGuideScene, 1}, {kBox, 3}, {kBelt, 3}});
            r.m.on_shown(kGuideScene, r.now);
            r.m.on_parked(kGuideScene, r.now);
            r.pass(60);
            r.rows(slot, 1, {{kGuideScene, 3}, {kBox, 3}, {kBelt, 3}});
            r.pass(80);
            ok("no take-over before the slot shows its next content", joined().find("take over") == std::string::npos);
        }
        r.rows(slot, 2, {{kBelt, 1}, {kBox, 3}, {kGuideScene, shown ? 3u : 0u}});
        r.pass();
        ok("warning shown: released immediately",
           calls_are("release guide") && r.state(GuideRig::kGuide) == TargetState::Idle);
        r.pass(2000);
        ok("warning still shown: no request or take-over", calls_are(""));
        r.rows(slot, 1, {{kBox, 0}, {kBelt, 0}});
        r.pass(3000);
    }
    r.rows(slot, 2, {{kBox, 1}, {kBelt, 3}});
    r.pass();
    ok("centre box back after repeated warnings: requested again", calls_are("request guide"));
    r.rows(slot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    r.pass();
    ok("only the centre box taken over",
       calls_are("slots?; take over guide 0x1000310; slots?") && logged().find("hold given up") == std::string::npos);
}

static void guide_box_contention()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.pass();
    logged();
    for (int k = 0; k < 5; k++) {
        r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
        r.m.on_shown(kGuideScene, r.now);
        r.m.on_parked(kGuideScene, r.now);
        r.pass(150);
        if (k == 3) {
            r.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}, {kBox, 3}});
            r.pass(2000);
            r.rows(kGuideSlot, 2, {{kBox, 1}});
            r.pass();
            ok("a warning after three losses: held again", r.m.requested(GuideRig::kGuide));
        } else {
            r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}, {kBelt, 3}});
            r.pass(2000);
            ok("box displaces the hold: stop on the fourth loss", r.m.requested(GuideRig::kGuide) == (k < 3));
        }
    }
    ok("repeated contention with the box still counts", logged().find("hold given up") != std::string::npos);
}

/* Losses until the hold gives up: yields, other HMI content shown over
 * the hold (BMW's own content), or else faults, our scene unmapped with
 * only the box (on the take-over list) in the slot, Dcsm2 staying up (the
 * KOMBI's renderer restarting). Returns the requests. */
static int lose_until_given_up(GuideRig &r, bool yields)
{
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    int requests = 0;
    for (int k = 0; k < 6; k++) {
        bool asked = false;
        for (int64_t w = 0; w < 30000 && !asked; w += 100) {
            r.pass(100);
            asked = joined().find("request guide") != std::string::npos;
        }
        if (!asked)
            break;
        requests++;
        r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
        r.m.on_shown(kGuideScene, r.now);
        if (yields) {
            r.rows(kGuideSlot, 2, {{0x01000330, 1}, {kGuideScene, 3}, {kBox, 3}});
            r.m.on_parked(kGuideScene, r.now);
            r.pass();
            r.rows(kGuideSlot, 2, {{kBox, 1}});
        } else {
            r.rows(kGuideSlot, 2, {{kBox, 1}});
            r.m.on_lost(kGuideScene, "unmapped", r.now);
        }
    }
    r.pass(300000);
    return requests;
}

/* Give-ups in two starts, of unmaps or of yields to other content:
 * given up in each, held again at the next start. */
static void guide_gives_up_twice()
{
    for (bool yields : {false, true}) {
        const std::string what = yields ? "yields only" : "unmaps only";
        for (int start = 1; start <= 2; start++) {
            GuideRig r;
            logged();
            const int asked = lose_until_given_up(r, yields);
            ok((what + ", start " + std::to_string(start) + ": held, then given up").c_str(),
               asked == 4 && logged().find("hold given up") != std::string::npos);
        }
    }
}

static void guide_slot_disabled()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    joined();
    r.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBox, 3}});   /* reported disabled before the KOMBI unmaps ours */
    r.pass(20);
    ok("held, then the slot disabled: kept until the KOMBI unmaps it", calls_are("") &&
                                                                        r.state(GuideRig::kGuide) ==
                                                                            TargetState::Shown);
    r.rows(kGuideSlot, 0, {{kGuideScene, 0}, {kBox, 3}});
    r.m.on_lost(kGuideScene, "unmapped", r.now);
    r.pass(10000);
    ok("unmapped, the box still mapped: not asked for while the slot is disabled, waiting as \"slot locked\"",
       requested_none(joined()) && r.state(GuideRig::kGuide) == TargetState::Waiting &&
           r.m.status(GuideRig::kGuide).reason == "slot locked");
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.pass();
    ok("enabled again: asked for at once", calls_are("request guide"));

    GuideRig d;
    d.rows(kGuideSlot, 0, {{kBox, 1}});
    d.show_map();
    joined();
    d.pass(10000);
    ok("the box in a slot reported disabled when the map is shown: never asked for, waiting as \"slot locked\"",
       requested_none(joined()) && d.m.status(GuideRig::kGuide).reason == "slot locked");
    d.pass(40000);
    ok("50 s with no report since: still not asked for (no lock trust for a hold)",
       requested_none(joined()) && d.m.status(GuideRig::kGuide).reason == "slot locked");

    GuideRig u;
    u.show_map();
    joined();
    u.pass(40000);
    ok("a slot the table never names: never asked for, idle",
       requested_none(joined()) && u.state(GuideRig::kGuide) == TargetState::Idle);
    u.rows(kGuideSlot, 2, {{kBox, 1}});
    u.pass();
    ok("the box reported there: asked for at once", joined().find("request guide") != std::string::npos);
}

/* Display drops: one within 10 s of a mapping is logged with the target
 * mapped last, one line, and nothing else follows: the HUD dropped on right
 * after its mapping, again and again, is asked for again each time, as is
 * the map. panel and hud (one scene id) are never asked for at once. */
struct HudRig {
    FakePort port;
    FakeScenes scenes;
    SlotManager m{&port, &scenes};
    int64_t now = 100000;
    int map = 0, panel = 1, hud = 2;
    /* own_panel: the panel on its own scene id, falling back to the HUD's,
     * as cluster-render's main sets it (holds.h fallback_rules). */
    explicit HudRig(bool own_panel = false)
    {
        TargetSpec mp, pn, h;
        mp.name = "map"; mp.slot = kMapSlot; mp.scene_id = kMapScene; mp.width = 1088; mp.height = 480; mp.linger_ms = 0;
        pn.name = "panel"; pn.slot = kPanelSlot; pn.scene_id = kPanelScene; pn.width = 1920; pn.height = 720;
        if (own_panel) {
            pn.scene_id = 0x010004f8;
            pn.linger_ms = 3000;
            pn.fallback_scene_id = kPanelScene;
        }
        h.name = "hud"; h.slot = kHudSlot; h.scene_id = kPanelScene; h.width = 800; h.height = 480;
        if (own_panel)
            h.linger_ms = 3000;
        h.share = true;   /* as cluster-render's main sets the iDrive 7 HUD */
        m.add(mp);
        m.add(pn);
        m.add(h);
    }
    void pass(int64_t ms) { for (int64_t t = 0; t < ms; t += 10) { now += 10; m.tick(now); } }
    void show(int i, uint64_t scene)
    {
        m.want(i, true, true);
        pass(1200);
        m.on_shown(scene, now);
        pass(20);
    }
    void drop()
    {
        port.up = false;
        m.on_availability(false, now);
        port.up = true;
        m.on_availability(true, now);
    }
};

static void hud_drops()
{
    {
        HudRig r;
        r.show(r.map, kMapScene);
        r.show(r.hud, kPanelScene);
        r.pass(3000);
        logged();
        r.drop();
        std::string log = logged();
        ok("a drop 3 s after the HUD's mapping: logged, naming the HUD, once",
           log.find("target hud: the display service went away 3020 ms after its mapping (target shown)") !=
                   std::string::npos &&
               log.find("went away", log.find("went away") + 1) == std::string::npos);
        calls.clear();
        r.pass(1500);
        ok("the HUD and the map asked for again", r.m.requested(r.hud) && r.m.requested(r.map));
        r.m.on_shown(kPanelScene, r.now);
        r.pass(100);
        r.m.on_shown(kMapScene, r.now);   /* the map mapped again after the HUD */
        r.pass(2000);
        logged();
        r.drop();
        ok("a drop after the map's later mapping: logged naming the map",
           logged().find("target map: the display service went away 2000 ms after its mapping") != std::string::npos);
        for (int k = 0; k < 5; k++) {
            r.pass(1500);
            ok(("drop " + std::to_string(k + 1) + " right after the HUD's mapping: the HUD asked for again").c_str(),
               r.m.requested(r.hud) && r.m.status(r.hud).state == TargetState::Acquiring);
            r.m.on_shown(kPanelScene, r.now);
            r.m.on_shown(kMapScene, r.now);
            r.pass(500);
            r.drop();
        }
        r.pass(1500);
        r.m.on_shown(kPanelScene, r.now);
        r.pass(100);
        ok("after them all the HUD shown", r.m.status(r.hud).state == TargetState::Shown);
    }

    HudRig r;
    calls.clear();
    r.m.want(r.panel, true, false);
    r.m.want(r.hud, true, true);
    bool both = false;
    for (int k = 0; k < 600; k++) {
        r.pass(10);
        if (k == 150)
            r.m.on_shown(kPanelScene, r.now);
        const bool p = r.m.requested(r.panel), h = r.m.requested(r.hud);
        both = both || (p && h);
    }
    ok("panel and hud wanted at once: never both asked for, the second waits for the scene id",
       !both && r.m.status(r.hud).reason == "scene id in use by another target");
}

/* The targets as cluster-render's main sets them on iDrive 7: the panel on
 * its own scene id, falling back to the HUD's (holds.h fallback_rules). */
static const uint64_t kOwnPanelScene = 0x010004f8;

struct OwnRig : HudRig {
    OwnRig() : HudRig(true) {}
    uint64_t panel_scene() const { return m.targets()[panel].scene_id; }
};

static void panel_hud_map_together()
{
    OwnRig r;
    calls.clear();
    r.m.want(r.map, true, true);
    r.m.want(r.panel, true, false);
    r.m.want(r.hud, true, true);
    r.m.tick(r.now);
    ok("own ids: map, panel and hud published and asked for in one tick",
       calls_are("publish map; request map; publish panel; request panel; publish hud; request hud"));
    r.m.on_shown(kMapScene, r.now);
    r.m.on_shown(kOwnPanelScene, r.now);
    r.m.on_shown(kPanelScene, r.now);
    r.pass(5000);
    ok("own ids: all three shown at once, each with its own scene id",
       r.m.status(r.map).state == TargetState::Shown && r.m.status(r.panel).state == TargetState::Shown &&
           r.m.status(r.hud).state == TargetState::Shown && r.panel_scene() == kOwnPanelScene && calls_are(""));
    r.m.want(r.panel, false, false);
    r.pass(3100);
    ok("own ids: the panel released after its linger, its scene kept, the HUD and the map untouched",
       calls_are("release panel") && r.m.published(r.panel) && r.m.status(r.hud).state == TargetState::Shown &&
           r.m.status(r.map).state == TargetState::Shown && r.m.published(r.hud));
    r.m.want(r.panel, true, false);
    r.pass(1200);
    ok("own ids: the panel asked for again in its warm scene, nothing unpublished",
       calls_are("request panel") && r.m.requested(r.hud));
    r.m.on_shown(kOwnPanelScene, r.now);
    r.m.want(r.hud, false, false);
    r.pass(3100);
    ok("own ids: the HUD released, the panel kept", calls_are("release hud") && r.m.status(r.panel).state == TargetState::Shown);
    r.m.want(r.hud, true, true);
    r.pass(1200);
    ok("own ids: the HUD asked for again while the panel is shown, in its own warm scene",
       calls_are("request hud") && r.m.requested(r.panel));
    r.m.unpublish_all();
    ok("own ids: every scene unpublished at exit", calls_are("unpublish map; unpublish panel; unpublish hud"));
}

static void panel_falls_back_on_refusal()
{
    {
        OwnRig r;
        r.show(r.hud, kPanelScene);
        calls.clear();
        r.m.want(r.panel, true, false);
        r.m.tick(r.now);
        joined();
        r.pass(10);
        r.m.on_refused(kOwnPanelScene, Refusal::UnknownContent, "E_DCSM_CONTENTID_UNKNOWN", r.now);
        ok("fallback: the scene unknown to the display: released, unpublished, on the HUD's id",
           calls_are("release panel; unpublish panel") && r.panel_scene() == kPanelScene &&
               r.m.status(r.panel).state == TargetState::Waiting);
        r.pass(3000);
        ok("fallback: on the HUD's id, the panel waits while the HUD is asked for, the HUD untouched",
           calls_are("") && r.m.status(r.panel).state == TargetState::Waiting && !r.m.requested(r.panel) &&
               r.m.status(r.hud).state == TargetState::Shown && r.m.published(r.hud));
        r.m.want(r.hud, false, true);
        r.pass(3100);
        ok("fallback: the HUD released, the panel takes the id",
           calls_are("release hud; unpublish hud; publish panel; request panel"));
        r.m.on_refused(kPanelScene, Refusal::UnknownContent, "E_DCSM_CONTENTID_UNKNOWN", r.now);
        ok("fallback: the fallback refused waits on the ladder, no further fallback",
           calls_are("release panel") && r.panel_scene() == kPanelScene &&
               r.m.status(r.panel).state == TargetState::Waiting);
    }
    {
        OwnRig r;
        r.m.want(r.panel, true, false);
        /* Each refusal answers a request: it comes while the panel is
         * acquiring, and the panel then waits. */
        const auto refuse = [&](Refusal kind, const char *why) {
            for (int k = 0; k < 6000 && r.m.status(r.panel).state != TargetState::Acquiring; k++)
                r.pass(10);
            const bool acquiring = r.m.status(r.panel).state == TargetState::Acquiring;
            r.pass(10);
            r.m.on_refused(kOwnPanelScene, kind, why, r.now);
            return acquiring && r.m.status(r.panel).state == TargetState::Waiting;
        };
        bool answered = true;
        for (int k = 0; k <= SlotManager::kFreshRetries; k++)
            answered = refuse(Refusal::FetchFailed, "E_FETCH_STATUS_FAILED") && answered;
        answered = refuse(Refusal::Config, "E_DCSM_HANDLE_UNKNOWN") && answered;
        answered = refuse(Refusal::Transient, "fetch removed") && answered;
        answered = refuse(Refusal::Busy, "E_DCSM_PRIOTOOLOW") && answered;
        ok("fallback: failed fetches, an unknown client, a removed fetch, a busy slot, each answering a request: "
           "no fallback",
           answered && r.panel_scene() == kOwnPanelScene && joined().find("unpublish") == std::string::npos);
        r.pass(20000);
        r.m.on_shown(kOwnPanelScene, r.now);
        r.pass(3000);
        r.m.on_lost(kOwnPanelScene, "fetch removed", r.now);
        ok("fallback: removed right after its mapping: an ordinary loss", r.panel_scene() == kOwnPanelScene);
    }
}

/* Drops right after the panel's mapping on its own id: the panel stays on
 * its own id and is asked for again each time. */
static void panel_keeps_its_id_through_drops()
{
    OwnRig r;
    r.show(r.map, kMapScene);
    r.show(r.panel, kOwnPanelScene);
    for (int k = 0; k < 3; k++) {
        r.pass(2000);
        calls.clear();
        r.drop();
        r.pass(1500);
        ok(("drop " + std::to_string(k + 1) + " 2 s after the panel's mapping: still on its own id, asked for again")
               .c_str(),
           r.panel_scene() == kOwnPanelScene && r.m.requested(r.panel) &&
               joined().find("unpublish panel") == std::string::npos);
        r.m.on_shown(kOwnPanelScene, r.now);
    }
}

/* The HMI's speech dialog (0x01000400) in the panel's slot while the HUD
 * has that id: the stock HMI's, and the panel gives way to it. */
static void panel_yields_to_speech_dialog()
{
    OwnRig r;
    r.show(r.hud, kPanelScene);
    SlotInfo dialog;
    dialog.slot = kPanelSlot; dialog.status = 2; dialog.content = kPanelScene; dialog.map_status = 1;
    r.m.on_slots({dialog}, r.now);
    calls.clear();
    r.m.want(r.panel, true, false);
    r.pass(3000);
    ok("speech dialog: with the HUD on 0x1000400, the dialog in 0x203 is the stock HMI's and the panel waits",
       !r.m.requested(r.panel) && r.m.status(r.panel).state == TargetState::Waiting &&
           r.m.status(r.panel).holder == Holder::Stock && joined().find("request panel") == std::string::npos);
    dialog.status = 1; dialog.content = 0; dialog.map_status = 0;
    r.m.on_slots({dialog}, r.now);
    r.pass(1200);
    ok("speech dialog: gone, the panel asked for", r.m.requested(r.panel) && r.m.status(r.hud).state == TargetState::Shown);
}

/* Display drops around the hold: logged with the target mapped last, once
 * per event, a re-park and re-show by the display being no mapping; the
 * hold asked for again with the map. Its slot refused as unknown: not asked
 * for again until the next start. */
static void guide_drops()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    r.hold();
    r.pass(2000);
    r.rows(kMapSlot, 2, {{kStockMap, 1}});
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    r.pass(5000);
    joined();
    r.pass(100);
    ok("the map lost: the hold released, the map asked for again", r.state(GuideRig::kGuide) == TargetState::Idle &&
                                                                     r.state(0) == TargetState::Acquiring);
    logged();
    r.port.up = false;
    r.m.on_availability(false, r.now);
    ok("the display service gone right after the map's request: logged naming the map",
       logged().find("target map: the display service went away") != std::string::npos);
    r.port.up = true;
    r.m.on_availability(true, r.now);
    r.pass(500);
    r.port.up = false;
    r.m.on_availability(false, r.now);   /* again, before the settle: nothing asked for since */
    r.m.on_availability(false, r.now);   /* and a duplicate notice */
    const std::string again = logged();
    ok("two more drops within 10 s: the hold's older event logged once, the map's not again",
       again.find("target guide: the display service went away") != std::string::npos &&
           again.find("target map:") == std::string::npos &&
           again.find("went away", again.find("went away") + 1) == std::string::npos);
    r.port.up = true;
    r.m.on_availability(true, r.now);
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.pass(1100);
    r.show_map();
    r.pass();
    ok("back: the map shown, the hold asked for again", r.m.requested(GuideRig::kGuide));

    GuideRig s;
    s.rows(kGuideSlot, 2, {{kBox, 1}});
    s.show_map();
    s.hold();
    s.pass(11000);
    s.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}});
    s.m.on_parked(kGuideScene, s.now);
    s.rows(kGuideSlot, 2, {{kGuideScene, 1}});
    s.m.on_shown(kGuideScene, s.now);   /* parked and shown again by the display */
    s.pass(100);
    logged();
    s.port.up = false;
    s.m.on_availability(false, s.now);
    ok("a re-park and re-show by the display is no mapping: nothing logged 11 s after the hold's",
       logged().find("went away") == std::string::npos);

    GuideRig n;
    n.rows(kGuideSlot, 2, {{kBox, 1}});
    n.show_map();
    n.pass();
    joined();
    n.m.on_refused(kGuideScene, Refusal::NoSlot, "map E_DCSM_SLOTID_UNKNOWN", n.now);
    n.pass(60000);
    ok("the hold's slot refused as unknown: not asked for again, idle; the map kept",
       requested_none(joined()) && n.state(GuideRig::kGuide) == TargetState::Idle && n.state(0) == TargetState::Shown);
    GuideRig next;
    next.rows(kGuideSlot, 2, {{kBox, 1}});
    next.show_map();
    next.pass();
    ok("the next start: the hold asked for again", next.m.requested(GuideRig::kGuide));
}

static void guide_no_flapping()
{
    GuideRig r;
    r.rows(kGuideSlot, 2, {{kBox, 1}});
    r.show_map();
    joined();
    /* The map shown and not, every 150 ms for 20 s; the KOMBI parks the
     * hold behind the box, a take-over shows it with the box parked, a
     * release shows the box. */
    std::vector<int64_t> requests, overs;
    for (int k = 0; k < 2000; k++) {
        if (k % 15 == 0)
            r.m.want(0, (k / 15) % 2 == 1, true);
        r.pass();
        const std::string c = joined();
        if (c.find("request guide") != std::string::npos) {
            requests.push_back(r.now);
            r.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
            r.m.on_parked(kGuideScene, r.now);
        }
        if (c.find("take over guide 0x1000310") != std::string::npos) {
            overs.push_back(r.now);
            r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
            r.m.on_shown(kGuideScene, r.now);
        }
        if (c.find("release guide") != std::string::npos)
            r.rows(kGuideSlot, 2, {{kBox, 1}});
    }
    bool spaced = requests.size() >= 2 && overs.size() >= 2;
    for (size_t i = 1; i < requests.size(); i++)
        spaced = spaced && requests[i] - requests[i - 1] >= SlotManager::kMinRequestGapMs;
    for (size_t i = 1; i < overs.size(); i++)
        spaced = spaced && overs[i] - overs[i - 1] >= SlotManager::kTakeOverMs[0];
    ok("the map flapping every 150 ms for 20 s: requests at least 1 s apart, take-overs at least 1.5 s",
       spaced && requests.size() <= 20 && overs.size() <= 14);
    r.m.want(0, false, false);
    r.pass(30);
    ok("and the map left hidden: the hold released, idle", r.state(GuideRig::kGuide) == TargetState::Idle);

    /* The map shown and hidden every 2 s for 60 s: the hold never shown
     * 10 s, its take-overs on their steps. */
    GuideRig f;
    f.rows(kGuideSlot, 2, {{kBox, 1}});
    f.show_map();
    joined();
    std::vector<int64_t> takes;
    for (int k = 0; k < 6000; k++) {
        if (k % 200 == 0)
            f.m.want(0, (k / 200) % 2 == 0, true);
        f.pass();
        const std::string c = joined();
        if (c.find("request guide") != std::string::npos) {
            f.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
            f.m.on_parked(kGuideScene, f.now);
        }
        if (c.find("take over guide 0x1000310") != std::string::npos) {
            takes.push_back(f.now);
            f.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
            f.m.on_shown(kGuideScene, f.now);
        }
        if (c.find("release guide") != std::string::npos)
            f.rows(kGuideSlot, 2, {{kBox, 1}});
    }
    bool stepped = takes.size() >= 6;
    for (size_t i = 1; i < takes.size(); i++)
        stepped = stepped && takes[i] - takes[i - 1] >= SlotManager::kTakeOverMs[std::min<size_t>(i - 1, 5)];
    ok("the map flapping every 2 s for 60 s: take-overs 1.5 s apart four times, then 10 s, then 30 s",
       stepped && takes.size() <= 7);
}

/* guide_slots = auto: the hold goes to 0x103 or 0x105, whichever the table
 * reports the box in, with the one scene id; before the box, it has none. */
static const uint64_t kOtherGuideSlot = 0x103;

/* The hold, wanted with the map shown and the box shown in slot, asked for
 * there and shown, then the display service gone 2 s later and back. */
static void map_then_drop(GuideRig &r, uint64_t slot)
{
    r.port.up = true;
    r.m.on_availability(true, r.now);
    r.rows(slot, 2, {{kBox, 1}});
    r.show_map();
    r.pass(2000);
    r.rows(kMapSlot, 2, {{kMapScene, 1}});
    r.m.on_shown(kMapScene, r.now);
    r.pass();
    r.rows(slot, 2, {{kGuideScene, 1}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass(2000);
    r.port.up = false;
    r.m.on_availability(false, r.now);
}

static void guide_auto_slot()
{
    /* A 2021 X5 G05 (US, 2026-11-04): 0x105 reported disabled and empty,
     * the box shown in 0x103 with the seat-belt panel parked behind it. */
    GuideRig r(true);
    logged();
    r.slot(kGuideSlot, 0, 0);
    r.rows(kOtherGuideSlot, 2, {{kBelt, 3}, {kBox, 1}});
    ok("auto, the box in 0x103 and 0x105 disabled: the hold's slot is 0x103, logged with the rows",
       r.guide_slot() == kOtherGuideSlot &&
           logged().find("target guide: hold moves to slot 0x103, where the slot table reports 0x1000310 (class 0, "
                         "map status 1) (no slot before); ours 0x10004f1; slot 0x103 status 2: 0x1000314 class 0 "
                         "map 3, 0x1000310 class 0 map 1") != std::string::npos);
    r.pass(3000);
    ok("auto: the map not shown, nothing asked for", requested_none(joined()));
    r.show_map();
    joined();
    r.pass();
    ok("the map shown: the hold asked for, in 0x103", calls_are("publish guide; request guide") &&
                                                          r.state(GuideRig::kGuide) == TargetState::Acquiring);
    r.rows(kOtherGuideSlot, 2, {{kBelt, 3}, {kBox, 1}, {kGuideScene, 3}});
    r.m.on_parked(kGuideScene, r.now);
    joined();
    logged();
    r.pass();
    ok("parked in 0x103: the box taken over, the seat-belt panel left alone",
       calls_are("take over guide 0x1000310; slots?") &&
           logged().find("unmapping the stock HMI's 0x1000310 (class 0, map status 1) in slot 0x103 as the HMI; the "
                         "next") != std::string::npos);
    r.rows(kOtherGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.slot(kGuideSlot, 0, 0);
    r.pass(60000);
    ok("held in 0x103 a minute, the box parked behind it, 0x105 still disabled: no traffic, not moved",
       calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown && r.guide_slot() == kOtherGuideSlot);
    r.m.want(0, false, false);
    r.pass(30);
    ok("the map hidden: released", calls_are("release guide") && r.state(GuideRig::kGuide) == TargetState::Idle);
    r.rows(kOtherGuideSlot, 1, {{kBelt, 3}, {kBox, 0}});   /* the route over: the box listed, unmapped */
    r.pass(100);
    ok("the box unmapped: the hold keeps 0x103", r.guide_slot() == kOtherGuideSlot);

    /* The owner's car (2026-11-03): the box in 0x105, 0x103 disabled. */
    GuideRig f(true);
    f.slot(kOtherGuideSlot, 0, 0);
    f.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    f.show_map();
    joined();
    f.pass();
    ok("auto, the box in 0x105 and 0x103 disabled: asked for in 0x105",
       f.guide_slot() == kGuideSlot && calls_are("publish guide; request guide"));
    f.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
    f.m.on_parked(kGuideScene, f.now);
    joined();
    f.pass();
    ok("parked: the box taken over, the seat-belt panel left alone, as with guide_slots = 0x105",
       calls_are("take over guide 0x1000310; slots?"));

    /* 0x105 and 0x103 disabled, the box nowhere the hold follows it. */
    GuideRig a(true);
    a.slot(kGuideSlot, 0, 0);
    a.rows(kOtherGuideSlot, 0, {{kBox, 0}});   /* listed, unmapped */
    a.rows(0x104, 2, {{kBox, 1}});
    a.rows(0x203, 2, {{kBoxAlt, 1}});
    a.show_map();
    joined();
    a.pass(40000);
    ok("auto, 0x105 and 0x103 disabled, the box shown only in 0x104 and 0x203 (another target's): no slot, never "
       "asked for, idle",
       requested_none(joined()) && a.guide_slot() == 0 && a.state(GuideRig::kGuide) == TargetState::Idle);
    a.rows(kOtherGuideSlot, 0, {{kBox, 1}});
    a.pass(100);
    ok("the box in 0x103 reported disabled: not followed", a.guide_slot() == 0 && requested_none(joined()));
    a.rows(kOtherGuideSlot, 2, {{kBox, 1}});
    a.pass();
    ok("the box shown in 0x103: asked for there at once", calls_are("publish guide; request guide") &&
                                                              a.guide_slot() == kOtherGuideSlot);
    a.rows(0x104, 2, {{kBox, 1}});
    a.rows(kOtherGuideSlot, 1, {{kBox, 0}});
    a.pass(100);
    ok("then the box in 0x104 only: the hold stays in 0x103", a.guide_slot() == kOtherGuideSlot &&
                                                                 calls_are(""));

    /* The box moving while held. */
    GuideRig v(true);
    v.rows(kGuideSlot, 2, {{kBox, 1}});
    v.show_map();
    v.hold();
    joined();
    logged();
    v.rows(kOtherGuideSlot, 2, {{kBox, 1}});
    ok("held in 0x105, the box shown in 0x103: released from 0x105 in the same report, idle",
       calls_are("release guide") && v.guide_slot() == kOtherGuideSlot &&
           v.state(GuideRig::kGuide) == TargetState::Idle &&
           logged().find("target guide: hold moves to slot 0x103, where the slot table reports 0x1000310 (class 0, "
                         "map status 1) (was slot 0x105, released there)") != std::string::npos);
    v.pass(1000);
    ok("then asked for in 0x103, once, the request gap kept", calls_are("request guide"));
    v.rows(kGuideSlot, 1, {{kBox, 0}});
    v.rows(kOtherGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    v.m.on_parked(kGuideScene, v.now);
    joined();
    v.pass();
    ok("the box left listed unmapped in 0x105: not followed back; in 0x103 taken over",
       v.guide_slot() == kOtherGuideSlot && calls_are("take over guide 0x1000310; slots?"));

    /* Moved while waiting on the ladder: the wait carries over. */
    GuideRig l(true);
    l.rows(kGuideSlot, 2, {{kBox, 1}});
    l.show_map();
    l.pass();
    joined();
    l.m.on_refused(kGuideScene, Refusal::Transient, "no valid reply", l.now);
    l.pass(2000);
    ok("refused in 0x105: asked again after the ladder's 2 s", calls_are("release guide; request guide"));
    l.m.on_refused(kGuideScene, Refusal::Transient, "no valid reply", l.now);
    joined();
    l.pass(100);
    l.rows(kOtherGuideSlot, 2, {{kBox, 1}});
    l.pass(4700);
    ok("refused again, then the box in 0x103: still waiting, not asked for before the ladder's 5 s",
       l.guide_slot() == kOtherGuideSlot && l.state(GuideRig::kGuide) == TargetState::Waiting && calls_are(""));
    l.pass(300);
    ok("then asked for in 0x103 at the end of that wait", calls_are("request guide"));

    /* The box moving to and fro: each move a loss; more than 3 within 60 s
     * give the hold up. */
    GuideRig p(true);
    p.rows(kGuideSlot, 2, {{kBox, 1}});
    p.show_map();
    logged();
    int moves = 0;
    for (int k = 0; k < 6; k++) {
        bool asked = false;
        for (int64_t w = 0; w < 10000 && !asked; w += 100) {
            p.pass(100);
            asked = joined().find("request guide") != std::string::npos;
        }
        if (!asked)
            break;
        const uint64_t at = p.guide_slot(), to = at == kGuideSlot ? kOtherGuideSlot : kGuideSlot;
        p.rows(at, 2, {{kGuideScene, 1}, {kBox, 3}});
        p.m.on_shown(kGuideScene, p.now);
        p.rows(at, 1, {{kGuideScene, 1}});
        p.rows(to, 2, {{kBox, 1}});
        moves++;
    }
    p.pass(120000);
    ok("the box moving between 0x105 and 0x103 while held: given up after 4 moves",
       moves == 4 && requested_none(joined()) &&
           logged().find("target guide: hold given up: its scene moved with the box to another slot, 4 losses "
                         "within 60 s") != std::string::npos);
    GuideRig w(true);
    w.rows(kGuideSlot, 2, {{kBox, 1}});
    w.pass(2000);
    w.slot(kGuideSlot, 0, 0);   /* a move from a locked slot counts too */
    for (int k = 0; k < 4; k++) {
        w.rows(k % 2 ? kGuideSlot : kOtherGuideSlot, 2, {{kBox, 1}});
        w.pass(2000);
    }
    w.show_map();
    joined();
    w.pass(60000);
    ok("the box moving 4 times within 60 s while the map is hidden: given up, never asked for",
       requested_none(joined()));

    /* The display service gone 2 s after the hold's mapping, in 0x105,
     * 0x103, then 0x105 again: logged naming the hold each time, and the
     * hold asked for again after each. */
    {
        GuideRig e(true);
        for (uint64_t slot : {kGuideSlot, kOtherGuideSlot, kGuideSlot}) {
            logged();
            map_then_drop(e, slot);
            char what[96];
            std::snprintf(what, sizeof what, "the display service gone 2 s after the hold's mapping in 0x%llx: logged",
                          (unsigned long long)slot);
            ok(what, logged().find("target guide: the display service went away 2000 ms after its mapping") !=
                         std::string::npos);
        }
        joined();
        e.port.up = true;
        e.m.on_availability(true, e.now);
        e.rows(kGuideSlot, 2, {{kBox, 1}});
        e.pass(1100);
        e.show_map();
        e.pass();
        ok("then the box in 0x105 again: the hold asked for", joined().find("request guide") != std::string::npos);
    }

    /* The seat-belt warning in the followed slot. */
    GuideRig b(true);
    b.rows(kOtherGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    b.show_map();
    b.pass();
    b.rows(kOtherGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    b.m.on_shown(kGuideScene, b.now);
    joined();
    b.rows(kOtherGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}, {kBox, 3}});
    b.m.on_parked(kGuideScene, b.now);
    b.pass();
    ok("auto, the seat-belt panel shown over the hold in 0x103: released at once, never taken over, not moved",
       calls_are("slots?; release guide") && b.state(GuideRig::kGuide) == TargetState::Idle &&
           b.guide_slot() == kOtherGuideSlot);
    b.rows(kOtherGuideSlot, 2, {{kBelt, 1}, {kBox, 3}});
    b.pass(10000);
    ok("not asked for while it is shown", calls_are(""));
    b.rows(kOtherGuideSlot, 2, {{kBelt, 0}, {kBox, 1}});
    b.pass();
    ok("the warning over: asked for again in 0x103", calls_are("request guide"));

    /* No box in either slot: no slot, never asked for, whatever the slots'
     * status; the box mapped in one: that one. */
    auto first = [](GuideRig &g, uint32_t s105, uint32_t s103) {
        SlotInfo m, a, b;
        m.slot = kMapSlot; m.status = 2; m.content = kStockMap; m.map_status = 1;
        a.slot = kGuideSlot; a.status = s105;
        b.slot = kOtherGuideSlot; b.status = s103;
        g.m.on_slots({m, b, a}, g.now);
    };
    for (uint32_t s105 : {0u, 1u}) {
        for (uint32_t s103 : {0u, 1u}) {
            GuideRig o(true);
            first(o, s105, s103);
            o.show_map();
            joined();
            o.pass(30000);
            char what[96];
            std::snprintf(what, sizeof what, "auto, no box, 0x105 status %u, 0x103 status %u: no slot, never asked for",
                          s105, s103);
            ok(what, o.guide_slot() == 0 && requested_none(joined()) && o.state(GuideRig::kGuide) == TargetState::Idle);
        }
    }
    GuideRig o(true);
    first(o, 1, 1);
    o.show_map();
    joined();
    logged();
    o.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    o.pass();
    ok("then the box shown in 0x105: the hold's slot, asked for there, not a loss",
       o.guide_slot() == kGuideSlot && calls_are("publish guide; request guide") &&
           logged().find("hold moves to slot 0x105, where the slot table reports 0x1000310 (class 0, map status 1) "
                         "(no slot before)") != std::string::npos);

    /* An explicit slot keeps its slot whatever the table says. */
    GuideRig x;
    x.slot(kGuideSlot, 0, 0);
    x.rows(kOtherGuideSlot, 2, {{kBox, 1}});
    x.show_map();
    joined();
    x.pass(10000);
    ok("guide_slots = 0x105, the box in 0x103 and 0x105 disabled: never asked for, idle",
       requested_none(joined()) && x.guide_slot() == kGuideSlot && x.state(GuideRig::kGuide) == TargetState::Idle);
}

/* The hold occupies its slot only while the box is mapped there: no box
 * (Waze, no route), no hold, the car's badge left in the slot; the box
 * mapped (a route), held and taken over; the box mapped again behind ours,
 * still held, through the report between the take-over's unmap and the
 * HMI's map again; the box unmapped or gone (the route over), released 3 s
 * later and not asked for again; in 0x105 or 0x103, fixed or auto. */
static void guide_box_comes_and_goes()
{
    for (bool from_table : {false, true}) {
        for (uint64_t slot : {kGuideSlot, kOtherGuideSlot}) {
            if (!from_table && slot != kGuideSlot)
                continue;
            char tag[48];
            std::snprintf(tag, sizeof tag, "%s, 0x%llx: ", from_table ? "auto" : "guide_slots = 0x105",
                          (unsigned long long)slot);
            const std::string t = tag;
            GuideRig r(from_table);
            if (from_table)
                r.slot(slot == kGuideSlot ? kOtherGuideSlot : kGuideSlot, 0, 0);
            r.rows(slot, 2, {{kBelt, 3}});   /* the badge: the slot empty but for the parked seat-belt panel */
            r.show_map();
            joined();
            logged();
            r.pass(30000);
            ok((t + "the map shown, no box: never asked for, idle").c_str(),
               requested_none(joined()) && r.state(GuideRig::kGuide) == TargetState::Idle &&
                   r.m.requested(0) && logged().find("target guide") == std::string::npos);
            r.rows(slot, 2, {{kBox, 1}, {kBelt, 3}});   /* a route */
            r.pass();
            ok((t + "the box shown: asked for in the same pass").c_str(),
               joined().find("request guide") != std::string::npos && r.guide_slot() == slot &&
                   logged().find("target guide: the box is mapped: held while the map is shown") != std::string::npos);
            r.rows(slot, 2, {{kBox, 1}, {kBelt, 3}, {kGuideScene, 3}});
            r.m.on_parked(kGuideScene, r.now);
            joined();
            r.pass();
            ok((t + "parked behind it: taken over").c_str(), calls_are("take over guide 0x1000310; slots?"));
            /* The KOMBI shows ours; the HMI maps the box again behind ours
             * about 100 ms later, in a report of its own. */
            r.rows(slot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 0}});
            r.m.on_shown(kGuideScene, r.now);
            r.pass(100);
            r.rows(slot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
            r.pass(60000);
            ok((t + "the box unmapped by the take-over, then mapped again behind ours: held a minute, no traffic").c_str(),
               calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown &&
                   logged().find("no box mapped") == std::string::npos);
            r.rows(slot, 2, {{kGuideScene, 1}, {kBelt, 3}});   /* the route over: the box unfetched */
            r.pass(2900);
            ok((t + "the box gone: held under 3 s").c_str(), calls_are("") &&
                                                               r.state(GuideRig::kGuide) == TargetState::Shown);
            r.pass(200);
            ok((t + "the box gone 3 s: released, logged").c_str(),
               calls_are("release guide") && r.state(GuideRig::kGuide) == TargetState::Idle &&
                   logged().find("target guide: no box mapped: not held") != std::string::npos);
            r.rows(slot, 2, {{kBelt, 3}});
            r.pass(30000);
            ok((t + "then no box, the map still shown: never asked for again, not given up").c_str(),
               requested_none(joined()) && r.state(GuideRig::kGuide) == TargetState::Idle &&
                   r.guide_slot() == slot && logged().find("given up") == std::string::npos);
            r.rows(slot, 2, {{kBox, 1}, {kBelt, 3}});
            r.pass();
            ok((t + "the next route: asked for again").c_str(), joined().find("request guide") != std::string::npos);
        }
    }

    /* The route over with the box listed, unmapped (not unfetched). */
    GuideRig u;
    u.rows(kGuideSlot, 2, {{kBox, 1}});
    u.show_map();
    u.hold();
    u.pass(1000);
    joined();
    u.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 0}});
    u.pass(3100);
    ok("the box listed unmapped 3 s: released", calls_are("release guide") &&
                                                    u.state(GuideRig::kGuide) == TargetState::Idle);

    /* Parked behind the box, the route over before a take-over: the KOMBI
     * shows ours; released 3 s later. */
    GuideRig p;
    p.rows(kGuideSlot, 2, {{kBox, 1}});
    p.show_map();
    p.pass();
    p.rows(kGuideSlot, 2, {{kBox, 1}, {kGuideScene, 3}});
    p.m.on_parked(kGuideScene, p.now);
    joined();
    p.rows(kGuideSlot, 2, {{kGuideScene, 1}});
    p.m.on_shown(kGuideScene, p.now);
    p.pass(3100);
    ok("parked, the box gone before the take-over: released 3 s later, no take-over",
       calls_are("release guide") && p.state(GuideRig::kGuide) == TargetState::Idle);

    /* The seat-belt warning while held, the route over during it: not asked
     * for again when the warning goes. */
    GuideRig b;
    b.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    b.show_map();
    b.hold();
    joined();
    b.rows(kGuideSlot, 2, {{kBelt, 1}, {kGuideScene, 3}, {kBox, 3}});
    b.m.on_parked(kGuideScene, b.now);
    b.pass();
    ok("the seat-belt panel shown over the hold: released at once", calls_are("slots?; release guide") &&
                                                                       b.state(GuideRig::kGuide) == TargetState::Idle);
    b.rows(kGuideSlot, 2, {{kBelt, 1}});
    b.pass(5000);
    b.rows(kGuideSlot, 2, {{kBelt, 3}});
    b.pass(10000);
    ok("the route over during the warning, the warning gone: not asked for again", requested_none(joined()));

    /* The box shown on_ms and gone off_ms, over and over for 60 s, the map
     * shown; the KOMBI parks the hold behind the box, a take-over shows it
     * with the box parked, a release leaves the box. */
    struct Flap {
        std::vector<int64_t> requests, overs;
        int releases = 0;
    };
    auto flap = [](int64_t on_ms, int64_t off_ms) {
        GuideRig f;
        f.show_map();
        joined();
        Flap out;
        bool box = false;
        uint32_t ours = 0;   /* our map status */
        auto report = [&]() {
            std::vector<std::pair<uint64_t, uint32_t>> v;
            if (ours)
                v.push_back({kGuideScene, ours});
            if (box)
                v.push_back({kBox, ours == 1 ? 3u : 1u});
            if (v.empty())
                f.slot(kGuideSlot, 1, 0);
            else
                f.rows(kGuideSlot, 2, v);
        };
        int64_t next = f.now;
        for (int64_t end = f.now + 60000; f.now < end;) {
            if (f.now >= next) {
                box = !box;
                next = f.now + (box ? on_ms : off_ms);
                report();
            }
            f.pass();
            const std::string c = joined();
            if (c.find("request guide") != std::string::npos) {
                out.requests.push_back(f.now);
                ours = box ? 3 : 1;
                report();
                if (box)
                    f.m.on_parked(kGuideScene, f.now);
                else
                    f.m.on_shown(kGuideScene, f.now);
            }
            if (c.find("take over guide 0x1000310") != std::string::npos) {
                out.overs.push_back(f.now);
                ours = 1;
                report();
                f.m.on_shown(kGuideScene, f.now);
            }
            if (c.find("release guide") != std::string::npos) {
                out.releases++;
                ours = 0;
                report();
            }
        }
        return out;
    };
    auto spaced = [](const Flap &x) {
        bool ok = true;
        for (size_t i = 1; i < x.requests.size(); i++)
            ok = ok && x.requests[i] - x.requests[i - 1] >= SlotManager::kMinRequestGapMs;
        for (size_t i = 1; i < x.overs.size(); i++)
            ok = ok && x.overs[i] - x.overs[i - 1] >= SlotManager::kTakeOverMs[std::min<size_t>(i - 1, 5)];
        return ok;
    };
    const Flap fast = flap(150, 150);
    ok("the box shown and gone every 150 ms for 60 s: held throughout, one request, one take-over, no release",
       fast.requests.size() == 1 && fast.overs.size() == 1 && fast.releases == 0);
    const Flap slow = flap(200, 3100);
    ok("the box shown 200 ms, gone 3.1 s, for 60 s: released each time, requests at least 1 s apart, take-overs on "
       "their steps",
       slow.requests.size() >= 10 && slow.releases >= 10 && !slow.overs.empty() && spaced(slow));
}

/* The INCIDENT lines of what was logged since the last call. */
static std::string incidents()
{
    std::string s;
    std::istringstream in(logged());
    std::string line;
    while (std::getline(in, line)) {
        const size_t at = line.find("INCIDENT");
        if (at != std::string::npos)
            s += line.substr(at) + "\n";
    }
    return s;
}

/* A shown target lost and back: one line each, the reason named. */
static void incident_lines()
{
    Rig r;
    r.m.budget_text = [] { return std::string("cap 5000 ceiling 5500"); };
    /* Asked for again by the slot manager, then shown. */
    auto back = [&r]() {
        for (int k = 0; k < 6000 && r.state(0) != TargetState::Acquiring; k++)
            r.run(10);
        r.m.on_shown(kMapScene, r.now);
        return r.state(0) == TargetState::Shown;
    };
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.run(312000);
    logged();
    r.slot(kMapSlot, 1, 0);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    ok("a removal: lost, KOMBI removal, the budget, how long it was shown",
       incidents() == "INCIDENT target map lost: KOMBI removal, cap 5000 ceiling 5500, since-shown 312 s\n");
    r.run(2130);
    r.m.on_shown(kMapScene, r.now);
    ok("shown again: back after the time it was gone, by a full request",
       incidents() == "INCIDENT target map back after 2130 ms, full request\n");

    r.run(1000);
    r.m.on_lost(kMapScene, "unmapped", r.now);
    ok("unmapped", incidents().find("INCIDENT target map lost: unmap, ") == 0);
    const bool b1 = back();
    ok("back", b1 && incidents().find("INCIDENT target map back after ") == 0);

    r.port.up = false;
    r.m.on_availability(false, r.now);
    ok("display service gone", incidents().find("INCIDENT target map lost: display service gone, ") == 0);
    r.port.up = true;
    r.m.on_availability(true, r.now);
    const bool b2 = back();
    ok("and back", b2 && incidents().find("INCIDENT target map back after ") == 0);

    r.slot(kMapSlot, 0, kMapScene);   /* a door-open warning locks the slot */
    r.m.on_lost(kMapScene, "unmapped", r.now);
    ok("slot locked", incidents().find("INCIDENT target map lost: slot locked, ") == 0);
    r.slot(kMapSlot, 1, 0);
    back();
    incidents();
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    ok("parked behind other content", incidents().find("INCIDENT target map lost: parked behind other content, ") == 0);
    r.m.on_shown(kMapScene, r.now);
    ok("shown from parked: back, shown again by the display",
       incidents() == "INCIDENT target map back after 0 ms, shown again by the display\n");

    r.m.want(0, false, false);
    r.run(100);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    r.run(3000);
    ok("lingering (nothing wants it): no incident", incidents().empty());

    Rig n;   /* lost, then no longer wanted before it came back */
    n.m.want(0, true, true);
    n.m.tick(n.now);
    n.m.on_shown(kMapScene, n.now);
    n.run(5000);
    n.slot(kMapSlot, 1, 0);
    n.m.on_lost(kMapScene, "fetch removed", n.now);
    n.run(500);
    n.m.want(0, false, false);
    n.run(5000);
    const std::string nb = incidents();
    ok("lost, then released unwanted: not back, once; no budget without budget_text",
       nb == "INCIDENT target map lost: KOMBI removal, since-shown 5 s\n"
             "INCIDENT target map not back: released after 2000 ms\n");

    Rig v;   /* the table still names our id: the next report decides */
    v.m.want(0, true, true);
    v.m.tick(v.now);
    v.m.on_shown(kMapScene, v.now);
    v.run(1000);
    v.slot(kMapSlot, 2, kMapScene);
    incidents();
    v.m.on_lost(kMapScene, "fetch removed", v.now);
    const bool waits = incidents().empty();
    v.slot(kMapSlot, 2, kHmiMap);
    v.run(10);
    ok("a loss whose holder the next report decides: logged then, with it",
       waits && incidents().find("INCIDENT target map lost: taken by the stock HMI, ") == 0);

    Rig a;   /* the display service gone before that report */
    int gone = 0;
    a.m.on_display_gone = [&gone](int64_t) { gone++; };
    a.m.want(0, true, true);
    a.m.tick(a.now);
    a.m.on_shown(kMapScene, a.now);
    a.run(1000);
    a.slot(kMapSlot, 2, kMapScene);
    a.m.on_lost(kMapScene, "fetch removed", a.now);
    incidents();
    a.port.up = false;
    a.m.on_availability(false, a.now);
    ok("the display service gone before the report decides: logged then, once, on_display_gone with it",
       incidents() == "INCIDENT target map lost: display service gone, since-shown 1 s\n" && gone == 1);
    joined();
}

/* Kept through a lock: the port keeps a scene the lock unmapped fetched. */
struct KeepRig : Rig {
    KeepRig() { port.keeps = true; }
    /* Shown, the HMI's map parked behind ours (slot 0x100 as the car reports it). */
    void show_map()
    {
        m.want(0, true, true);
        m.tick(now);
        rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
        m.on_shown(kMapScene, now);
    }
    /* The centre group locked: the report first, then the unmap (car log
     * 2026-11-15 06:14:24, 12 ms apart). */
    void lock_map()
    {
        rows(kMapSlot, 0, {{kMapScene, 1}, {kHmiMap, 3}, {kHmiMap, 0}});
        run(10);
        m.on_lost(kMapScene, "unmapped", now);
    }
    void unlock_map() { rows(kMapSlot, 1, {{kMapScene, 0}, {kHmiMap, 0}}); }
};

static bool has(const std::string &s, const char *x) { return s.find(x) != std::string::npos; }

/* A 2 s red-light flash locking every centre and right slot at once. */
static void keep_group_lock()
{
    KeepRig r;
    r.show_map();
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    r.m.on_shown(kPanelScene, r.now);
    r.run(20000);
    joined();
    incidents();
    const int64_t lock = r.now;
    r.lock_map();
    r.rows(kPanelSlot, 0, {{kPanelScene, 1}});
    r.m.on_lost(kPanelScene, "unmapped", r.now);
    ok("keep: a whole-group lock: map and panel kept, nothing released",
       calls_are("keep map; keep panel") && r.m.kept(0) && r.m.kept(1) && !r.m.requested(0) && !r.m.requested(1) &&
           !r.m.flushing(0) && !r.m.flushing(1) && r.m.status(0).reason == "slot locked");
    ok("keep: the loss logged as a lock", has(incidents(), "INCIDENT target map lost: slot locked, "));
    r.run(2000);
    const std::string during = joined();
    ok("keep: 2 s locked: nothing asked for, released or re-mapped; the table polled",
       !has(during, "request") && !has(during, "release") && !has(during, "remap") && has(during, "slots?"));
    r.unlock_map();
    ok("keep: the first report of the slot not locked re-maps the map at once, no fetch",
       calls_are("remap map") && r.state(0) == TargetState::Acquiring && r.m.requested(0) && !r.m.flushing(0));
    r.rows(kPanelSlot, 1, {{kPanelScene, 0}});
    ok("keep: and the panel with its slot's report", calls_are("remap panel"));
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    r.m.on_shown(kMapScene, r.now);
    r.m.on_shown(kPanelScene, r.now);
    ok("keep: shown, flushing again, no unfetch, no scene resent",
       r.state(0) == TargetState::Shown && r.m.flushing(0) && r.m.flushing(1) && !r.m.kept(0) &&
           r.scenes.resends == 0 && calls_are(""));
    char want[96];
    std::snprintf(want, sizeof want, "INCIDENT target map back after %lld ms, fast re-map", (long long)(r.now - lock - 10));
    ok("keep: back after the lock, by a fast re-map", has(incidents(), want));
    r.run(40000);
    ok("keep: shown on, nothing more", calls_are("") && r.state(0) == TargetState::Shown);
}

/* Car log 2026-11-15 06:14:24-32: an 8.2 s centre lock (a door open). */
static void keep_door_lock()
{
    KeepRig r;
    r.show_map();
    r.run(30000);
    joined();
    r.lock_map();
    ok("door: kept", calls_are("keep map"));
    r.run(8200);
    const std::string during = joined();
    ok("door: 8.2 s: nothing asked for while locked", !has(during, "request") && !has(during, "remap") &&
                                                        !has(during, "release"));
    r.rows(0x105, 1, {{0x010004f1, 0}});   /* another slot of the group first */
    ok("door: another slot's report does not re-map it", calls_are(""));
    r.unlock_map();
    ok("door: its own slot back: re-mapped in that report", calls_are("remap map"));
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 0}});
    r.m.on_shown(kMapScene, r.now);
    r.run(10);
    ok("door: shown ahead of the HMI's map: no take-over, nothing resent",
       r.state(0) == TargetState::Shown && calls_are("") && r.scenes.resends == 0);
}

/* The HMI's map shown first after the unlock: the first take-over at once,
 * later ones on their steps. */
static void keep_take_over_after_lock()
{
    KeepRig r;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    r.m.on_parked(kMapScene, r.now);
    std::vector<int64_t> at;
    for (int k = 0; k < 2000 && at.size() < 5; k++) {
        r.run(10);
        if (has(joined(), "take over map"))
            at.push_back(r.now);
    }
    r.rows(kMapSlot, 2, {{kMapScene, 1}, {kHmiMap, 3}});
    r.m.on_shown(kMapScene, r.now);   /* the fifth worked; the next would wait 10 s */
    r.run(1000);
    joined();
    r.lock_map();
    r.run(2000);
    logged();
    r.unlock_map();
    ok("take-over: re-mapped", has(joined(), "remap map"));
    r.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});   /* the HMI's map first */
    r.m.on_parked(kMapScene, r.now);
    r.m.tick(r.now);
    const int64_t first = r.now;
    ok("take-over: parked behind the HMI's map after the unlock: taken over at once",
       at.size() == 5 && has(joined(), "take over map 0x1000300") && has(logged(), "the first after a lock, at once"));
    int64_t next = -1;
    for (int k = 0; k < 4000 && next < 0; k++) {
        r.run(10);
        if (has(joined(), "take over map"))
            next = r.now;
    }
    ok("take-over: the next on its step (30 s after the sixth)", next - first == 30000);

    KeepRig s;   /* shown long enough that the count started over */
    s.show_map();
    s.run(20000);
    s.lock_map();
    s.run(2000);
    s.unlock_map();
    s.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    s.m.on_parked(kMapScene, s.now);
    joined();
    s.m.tick(s.now);
    const bool once = has(joined(), "take over map");
    s.run(1490);
    const bool quiet = !has(joined(), "take over");
    s.run(10);
    ok("take-over: at once, then 1.5 s later", once && quiet && has(joined(), "take over map"));

    KeepRig y;   /* a layer that yields: never a take-over */
    y.m.want(0, true, false);
    y.m.tick(y.now);
    y.rows(kMapSlot, 2, {{kMapScene, 1}});
    y.m.on_shown(kMapScene, y.now);
    y.lock_map();
    y.run(2000);
    y.unlock_map();
    y.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    y.m.on_parked(kMapScene, y.now);
    y.run(5000);
    ok("take-over: none without a contending layer", !has(joined(), "take over"));
}

/* A re-map refused or a fetch the display dropped: released, then the full
 * path, spaced. */
static void keep_falls_back()
{
    KeepRig r;
    r.show_map();
    r.run(30000);
    r.lock_map();
    r.run(2000);
    joined();
    r.unlock_map();
    const int64_t remapped = r.now;
    r.m.on_refused(kMapScene, Refusal::Transient, "map refused (code 0x0d)", r.now);
    ok("fallback: the re-map refused: released", calls_are("remap map; release map") &&
                                                    r.state(0) == TargetState::Waiting && !r.m.kept(0));
    int64_t full = -1;
    for (int k = 0; k < 300 && full < 0; k++) {
        r.run(10);
        if (has(joined(), "request map"))
            full = r.now;
    }
    ok("fallback: asked for in full 1 s after the re-map", full - remapped == SlotManager::kMinRequestGapMs);
    r.m.on_shown(kMapScene, r.now);
    ok("fallback: back by a full request", has(incidents(), "back after") && r.state(0) == TargetState::Shown);

    KeepRig d;   /* the fetch gone meanwhile */
    d.show_map();
    d.run(30000);
    d.lock_map();
    d.run(2000);
    d.port.fetched = false;
    joined();
    d.unlock_map();
    ok("fallback: the fetch no longer held: nothing mapped, released", calls_are("remap map (not fetched); release map"));
    d.run(10);
    ok("fallback: asked for in full", calls_are("request map"));
    d.m.on_shown(kMapScene, d.now);
    ok("fallback: back, by a full request", has(incidents(), ", full request"));

    KeepRig b;   /* busy: the existing ladder */
    b.show_map();
    b.run(30000);
    b.lock_map();
    b.run(2000);
    b.unlock_map();
    joined();
    b.m.on_refused(kMapScene, Refusal::Busy, "map E_DCSM_PRIOTOOLOW", b.now);
    ok("fallback: a busy refusal: released, on the ladder", calls_are("release map") &&
                                                               b.m.status(0).retry_ms == b.now + 2000);

    KeepRig n;   /* accepted, not mapped, after a re-map */
    n.show_map();
    n.run(30000);
    n.lock_map();
    n.run(2000);
    n.unlock_map();
    n.port.accepted["map"] = n.now;
    joined();
    n.run(2990);
    const bool waits = !has(joined(), "release");
    n.run(10);
    ok("fallback: a re-map accepted and not mapped for 3 s: released and asked for again",
       waits && has(joined(), "release map"));
}

/* A lock longer than kKeepMs, the heartbeat replies stopping, the display
 * service gone. */
static void keep_limits()
{
    KeepRig r;
    r.show_map();
    r.lock_map();
    joined();
    for (int n = 0; n < 35; n++) {   /* each poll reports the lock again */
        r.run(5000);
        r.rows(kMapSlot, 0, {{kMapScene, 0}, {kHmiMap, 0}});
    }
    r.run(SlotManager::kKeepMs - 35 * 5000 - 20);
    ok("limit: kept just under 3 min, nothing released", !has(joined(), "release") && r.m.kept(0));
    r.run(20);
    ok("limit: 3 min: released (unfetched), still waiting on the lock",
       calls_are("release map") && !r.m.kept(0) && r.state(0) == TargetState::Waiting &&
           r.m.status(0).reason == "slot locked");
    r.run(4000);
    ok("limit: nothing asked for while locked", !has(joined(), "request"));
    r.unlock_map();
    r.run(10);
    ok("limit: the slot back: asked for in full", calls_are("request map"));

    KeepRig h;
    h.show_map();
    h.run(1000);
    h.lock_map();
    joined();
    h.m.drop_kept("heartbeat replies stopped", h.now);
    ok("heartbeat: replies stopped: the kept scene released", calls_are("release map") && !h.m.kept(0));
    h.unlock_map();
    h.run(10);
    ok("heartbeat: asked for in full once the slot is back", calls_are("request map"));

    KeepRig d;
    d.show_map();
    d.lock_map();
    joined();
    d.port.up = false;
    d.m.on_availability(false, d.now);
    d.run(100);
    ok("drop: the display service gone during a lock: nothing kept, nothing sent",
       calls_are("") && !d.m.kept(0) && d.state(0) == TargetState::Unavailable);
    d.port.up = true;
    d.m.on_availability(true, d.now);
    d.unlock_map();
    d.run(1100);
    ok("drop: back: asked for in full", calls_are("request map"));

    KeepRig u;
    u.show_map();
    u.lock_map();
    joined();
    u.m.want(0, false, false);
    u.run(10);
    ok("unwanted: a kept scene nothing wants is released at once", calls_are("release map") &&
                                                                      u.state(0) == TargetState::Idle);
    u.unlock_map();
    u.run(1000);
    ok("unwanted: nothing re-mapped", calls_are(""));
}

/* Locks coming and going faster than the request spacing. */
static void keep_flapping()
{
    KeepRig r;
    r.show_map();
    r.run(30000);
    joined();
    bool locked = false, mapped_while_locked = false;
    std::vector<int64_t> remaps;
    int unlocks = 0;
    for (int k = 0; k < 40; k++) {
        if (!locked) {
            r.rows(kMapSlot, 0, {{kMapScene, r.state(0) == TargetState::Shown ? 1u : 0u}, {kHmiMap, 0}});
            if (r.state(0) == TargetState::Shown)
                r.m.on_lost(kMapScene, "unmapped", r.now);
            else if (r.state(0) == TargetState::Acquiring)
                r.m.on_refused(kMapScene, Refusal::Transient, "map refused", r.now);
        } else {
            unlocks++;
            r.unlock_map();
        }
        locked = !locked;
        const std::string c = joined();
        if (has(c, "remap map")) {
            remaps.push_back(r.now);
            if (locked)
                mapped_while_locked = true;
            r.m.on_shown(kMapScene, r.now);
        }
        for (int t = 0; t < 15; t++) {
            r.run(10);
            const std::string d = joined();
            mapped_while_locked = mapped_while_locked || (locked && (has(d, "remap") || has(d, "request")));
            if (has(d, "remap map")) {
                remaps.push_back(r.now);
                r.m.on_shown(kMapScene, r.now);
            }
        }
    }
    bool spaced = true;
    for (size_t k = 1; k < remaps.size(); k++)
        spaced = spaced && remaps[k] - remaps[k - 1] >= SlotManager::kMinRequestGapMs;
    ok("flapping: 150 ms locks: never mapped while locked, re-maps at least 1 s apart, at most one per unlock",
       !mapped_while_locked && spaced && !remaps.empty() && (int)remaps.size() <= unlocks);
    ok("flapping: never released", r.m.kept(0) || r.m.requested(0));
}

/* The panel and the HUD (one scene id, each in its own group). */
static void keep_panel_and_hud()
{
    KeepRig r;
    r.m.want(2, true, false);
    r.m.tick(r.now);
    r.rows(kHudSlot, 2, {{kPanelScene, 1}});
    r.m.on_shown(kPanelScene, r.now);
    r.run(5000);
    joined();
    r.rows(kHudSlot, 0, {{kPanelScene, 1}});
    r.m.on_lost(kPanelScene, "unmapped", r.now);
    ok("hud: kept through a HUD group lock", calls_are("keep hud") && r.m.kept(2));
    r.m.want(1, true, false);   /* the panel wants the HUD's scene id meanwhile */
    r.run(2000);
    ok("hud: the panel waits for the scene id; the kept scene stays published",
       r.state(1) == TargetState::Waiting && r.m.status(1).reason == "scene id in use by another target" &&
           !has(joined(), "unpublish"));
    r.rows(kHudSlot, 1, {{kPanelScene, 0}});
    ok("hud: re-mapped when the slot is back", has(joined(), "remap hud"));
    r.m.on_shown(kPanelScene, r.now);
    ok("hud: shown, nothing resent", r.state(2) == TargetState::Shown && r.scenes.resends == 0);

    KeepRig p;   /* the panel parked behind other content when the lock comes */
    p.m.want(1, true, false);
    p.m.tick(p.now);
    p.rows(kPanelSlot, 2, {{0x01000401, 1}, {kPanelScene, 3}});
    p.m.on_parked(kPanelScene, p.now);
    p.run(1000);
    joined();
    p.rows(kPanelSlot, 0, {{0x01000401, 0}, {kPanelScene, 3}});
    p.m.on_lost(kPanelScene, "unmapped", p.now);
    ok("panel: parked (it yields), then locked: released, not kept", calls_are("release panel") &&
                                                                                  !p.m.kept(1));

    KeepRig c;   /* the map parked behind the stock map, contending */
    c.m.want(0, true, true);
    c.m.tick(c.now);
    c.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    c.m.on_parked(kMapScene, c.now);
    c.run(1000);
    joined();
    c.rows(kMapSlot, 0, {{kHmiMap, 0}, {kMapScene, 3}});
    c.m.on_lost(kMapScene, "unmapped", c.now);
    ok("map: parked and contending, then locked: kept", calls_are("keep map") && c.m.kept(0));
    c.unlock_map();
    c.m.on_shown(kMapScene, c.now);
    ok("map: re-mapped and shown first", has(joined(), "remap map") && c.state(0) == TargetState::Shown);

    KeepRig q;   /* parked, the lock unmapping it with no map status */
    q.m.want(0, true, true);
    q.m.tick(q.now);
    q.rows(kMapSlot, 2, {{kHmiMap, 1}, {kMapScene, 3}});
    q.m.on_parked(kMapScene, q.now);
    joined();
    q.rows(kMapSlot, 0, {{kHmiMap, 0}, {kMapScene, 0}});
    ok("map: unmapped in its locked slot with no map status: kept at once", calls_are("keep map") && q.m.kept(0));

    KeepRig a;   /* a map refused with the slot locked */
    a.m.want(0, true, true);
    a.m.tick(a.now);
    joined();
    a.rows(kMapSlot, 0, {{kHmiMap, 0}});
    a.m.on_refused(kMapScene, Refusal::Transient, "map refused", a.now);
    ok("acquiring: the map refused with the slot locked: the fetch kept", calls_are("keep map") && a.m.kept(0));
    a.run(500);
    a.unlock_map();
    a.run(490);
    const bool spaced = !has(joined(), "remap");
    a.run(10);
    ok("acquiring: re-mapped once the slot is back, 1 s after the request", spaced && calls_are("remap map"));
}

/* The guide hold kept with the map through the same lock. */
static void keep_guide()
{
    GuideRig r;
    r.port.keeps = true;
    r.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    r.show_map();
    r.pass();
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    r.m.on_shown(kGuideScene, r.now);
    r.pass(1000);
    joined();
    r.rows(kMapSlot, 0, {{kMapScene, 1}});
    r.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBelt, 0}, {kBox, 0}});
    r.pass();
    r.m.on_lost(kMapScene, "unmapped", r.now);
    r.pass();
    r.m.on_lost(kGuideScene, "unmapped", r.now);
    r.pass(8200);
    const std::string during = joined();
    ok("guide: the map and the hold kept through an 8.2 s lock, nothing else",
       has(during, "keep map") && has(during, "keep guide") && !has(during, "release") && !has(during, "request") &&
           !has(during, "remap") && r.m.kept(GuideRig::kGuide));
    r.rows(kGuideSlot, 1, {{kGuideScene, 0}, {kBelt, 0}, {kBox, 0}});
    ok("guide: its slot back: re-mapped", calls_are("remap guide"));
    r.rows(kMapSlot, 1, {{kMapScene, 0}});
    ok("guide: and the map", calls_are("remap map"));
    r.m.on_shown(kGuideScene, r.now);
    r.m.on_shown(kMapScene, r.now);
    r.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}, {kBelt, 3}});   /* the HMI maps the box again behind ours */
    r.pass(10000);
    ok("guide: held again, not given up, no take-over needed",
       calls_are("") && r.state(GuideRig::kGuide) == TargetState::Shown &&
           logged().find("given up") == std::string::npos);

    GuideRig w;   /* the hold's slot back and shown 300 ms before the map's slot */
    w.port.keeps = true;
    w.rows(kGuideSlot, 2, {{kBox, 1}});
    w.show_map();
    w.pass();
    w.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    w.m.on_shown(kGuideScene, w.now);
    w.pass(1000);
    w.rows(kMapSlot, 0, {{kMapScene, 1}});
    w.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBox, 0}});
    w.m.on_lost(kMapScene, "unmapped", w.now);
    w.pass(20);
    w.m.on_lost(kGuideScene, "unmapped", w.now);
    w.pass(2000);
    joined();
    w.rows(kGuideSlot, 1, {{kGuideScene, 0}, {kBox, 0}});
    w.pass(50);
    w.m.on_shown(kGuideScene, w.now);
    w.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    w.pass(300);
    const bool early = !has(joined(), "release guide") && w.state(GuideRig::kGuide) == TargetState::Shown;
    w.rows(kMapSlot, 1, {{kMapScene, 0}});
    w.m.on_shown(kMapScene, w.now);
    w.pass(5000);
    ok("guide: shown again before the map's slot is back: held through it, and after",
       early && !has(joined(), "release") && w.state(GuideRig::kGuide) == TargetState::Shown);

    /* A second lock of the map's slot alone before the map is shown again:
     * the hold, its own slot free, goes with the map. */
    joined();
    w.rows(kMapSlot, 0, {{kMapScene, 1}});
    w.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBox, 0}});
    w.m.on_lost(kMapScene, "unmapped", w.now);
    w.pass(20);
    w.m.on_lost(kGuideScene, "unmapped", w.now);
    w.pass(2000);
    w.rows(kGuideSlot, 1, {{kGuideScene, 0}, {kBox, 0}});
    w.rows(kMapSlot, 1, {{kMapScene, 0}});
    w.m.on_shown(kGuideScene, w.now);
    w.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    w.pass(20);
    w.rows(kMapSlot, 0, {{kMapScene, 0}});
    w.m.on_refused(kMapScene, Refusal::Transient, "map refused", w.now);
    w.pass(20);
    ok("guide: the map's slot locked again alone before it shows: the map kept, the hold released",
       w.m.kept(0) && has(joined(), "release guide") && !w.m.requested(GuideRig::kGuide));

    GuideRig n;   /* the box not mapped again after the unlock */
    n.port.keeps = true;
    n.rows(kGuideSlot, 2, {{kBox, 1}});
    n.show_map();
    n.pass();
    n.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    n.m.on_shown(kGuideScene, n.now);
    n.pass(1000);
    n.rows(kMapSlot, 0, {{kMapScene, 1}});
    n.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBox, 0}});
    n.m.on_lost(kMapScene, "unmapped", n.now);
    n.m.on_lost(kGuideScene, "unmapped", n.now);
    n.pass(2000);
    n.rows(kGuideSlot, 1, {{kGuideScene, 0}});
    n.rows(kMapSlot, 1, {{kMapScene, 0}});
    n.m.on_shown(kGuideScene, n.now);
    n.m.on_shown(kMapScene, n.now);
    n.rows(kGuideSlot, 2, {{kGuideScene, 1}});
    joined();
    n.pass(SlotManager::kNotMappedMs - 20);
    const bool held = !has(joined(), "release guide");
    n.pass(40);
    ok("guide: no box after the re-map: held kNotMappedMs, then released", held && has(joined(), "release guide"));

    GuideRig o;   /* the hold's slot outside the locked group (0x103 on one car) */
    o.port.keeps = true;
    o.rows(kGuideSlot, 2, {{kBox, 1}});
    o.show_map();
    o.pass();
    o.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBox, 3}});
    o.m.on_shown(kGuideScene, o.now);
    o.pass(1000);
    joined();
    o.rows(kMapSlot, 0, {{kMapScene, 1}});
    o.m.on_lost(kMapScene, "unmapped", o.now);
    o.pass(20);
    ok("guide: only the map's slot locked: the map kept, the hold released as the map goes",
       has(joined(), "release guide") && o.m.kept(0) && !o.m.kept(GuideRig::kGuide) &&
           !o.m.requested(GuideRig::kGuide));

    GuideRig s;   /* the hold yields to the seat-belt panel shown after the unlock */
    s.port.keeps = true;
    s.rows(kGuideSlot, 2, {{kBox, 1}, {kBelt, 3}});
    s.show_map();
    s.pass();
    s.rows(kGuideSlot, 2, {{kGuideScene, 1}, {kBelt, 3}, {kBox, 3}});
    s.m.on_shown(kGuideScene, s.now);
    s.pass(1000);
    s.rows(kMapSlot, 0, {{kMapScene, 1}});
    s.rows(kGuideSlot, 0, {{kGuideScene, 1}, {kBelt, 0}, {kBox, 0}});
    s.m.on_lost(kMapScene, "unmapped", s.now);
    s.m.on_lost(kGuideScene, "unmapped", s.now);
    s.pass(500);
    joined();
    s.rows(kGuideSlot, 2, {{kBelt, 1}, {kBox, 3}});   /* the belt panel back first, before our report is handled */
    s.pass();
    ok("guide: other content shown in its slot: the kept hold released, not re-mapped",
       has(joined(), "release guide") && !s.m.kept(GuideRig::kGuide));
}

/* Runs until target i is asked for again, at most max_ms. */
static void until_acquiring(Rig &r, int i, int64_t max_ms = 60000)
{
    for (int64_t t = 0; t < max_ms && r.state(i) != TargetState::Acquiring; t += 10)
        r.run(10);
}

/* Every fetch accepted and never completed, subscriptions not observable:
 * the 2nd stall in a row republishes the scene, every 3rd reconnects. */
static void stalled_fetches()
{
    Rig r;
    int stuck = 0;
    r.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    r.port.fetching["map"] = true;
    r.m.want(0, true, true);
    r.m.tick(r.now);
    ok("stall: published and requested", calls_are("publish map; request map"));
    logged();
    r.run(4990);
    ok("stall: nothing before 5 s", calls_are("") && r.state(0) == TargetState::Acquiring);
    r.run(10);
    std::string l = logged();
    ok("1st stall: taken down at 5 s, its scene kept, the ladder's 2 s, no reconnect",
       calls_are("release map") && r.m.published(0) && r.state(0) == TargetState::Waiting &&
           r.m.status(0).retry_ms == r.now + 2000 && stuck == 0 &&
           has(l, "INCIDENT target map stalled: fetch accepted but never completed in 5000 ms, 1 in a row; its scene "
                  "kept; asking again on the ladder"));
    until_acquiring(r, 0);
    ok("asked again with its warm scene", calls_are("request map"));
    r.run(5000);
    l = logged();
    ok("2nd stall in a row: its scene republished, no reconnect",
       calls_are("release map; unpublish map") && !r.m.published(0) && stuck == 0 &&
           has(l, "INCIDENT target map stalled: fetch accepted but never completed in 5000 ms, 2 in a row; "
                  "republishing its scene"));
    until_acquiring(r, 0);
    ok("the next request publishes it fresh", calls_are("publish map; request map"));
    r.run(5000);
    l = logged();
    ok("3rd stall in a row: republished, exactly one reconnect",
       calls_are("release map; unpublish map") && stuck == 1 &&
           has(l, "INCIDENT target map reconnecting the RAMSES framework: 3 stalled fetches in a row"));
    for (int n = 4; n <= 5; n++) {
        until_acquiring(r, 0);
        r.run(5000);
    }
    ok("4th and 5th: no reconnect", stuck == 1);
    until_acquiring(r, 0);
    r.run(5000);
    ok("6th, over 60 s after the reconnect: the next one", stuck == 2);

    /* A showing starts the count over. */
    r.port.fetching["map"] = false;
    until_acquiring(r, 0);
    r.m.on_shown(kMapScene, r.now);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    r.port.fetching["map"] = true;
    joined();
    until_acquiring(r, 0);
    r.run(5000);
    l = logged();
    ok("after a showing: 1 in a row again, its scene kept",
       calls_are("request map; release map") && r.m.published(0) && stuck == 2 && has(l, "1 in a row; its scene kept"));

    Rig f;
    f.port.fetching["map"] = true;
    f.m.want(0, true, true);
    f.m.tick(f.now);
    f.run(5000);
    until_acquiring(f, 0);
    f.run(5000);
    until_acquiring(f, 0);
    joined();
    f.m.on_fetched(kMapScene, f.now);   /* fetch status 2; the map then unanswered */
    f.port.fetching["map"] = false;
    f.run(5000);
    ok("fetched, then no answer: not a stall, nothing republished", calls_are("release map") && f.m.published(0));
    f.port.fetching["map"] = true;
    until_acquiring(f, 0);
    logged();
    f.run(5000);
    ok("a fetch completed starts the count over: 1 in a row",
       calls_are("request map; release map") && has(logged(), "1 in a row; its scene kept"));

    Rig n;   /* the display answering nothing after a stall: still counted */
    n.port.fetching["map"] = true;
    n.m.want(0, true, true);
    n.m.tick(n.now);
    n.run(5000);
    n.port.fetching["map"] = false;
    until_acquiring(n, 0);
    joined();
    logged();
    n.run(5000);
    ok("no answer after a stall: 2 in a row, republished",
       calls_are("release map; unpublish map") &&
           has(logged(), "INCIDENT target map stalled: no answer after a stalled fetch in 5000 ms, 2 in a row; "
                         "republishing its scene"));

    n.port.up = false;   /* the display service gone and back: the count starts over */
    n.m.on_availability(false, n.now);
    n.port.up = true;
    n.m.on_availability(true, n.now);
    n.port.fetching["map"] = true;
    until_acquiring(n, 0);
    logged();
    n.run(5000);
    ok("the display service back: 1 in a row", has(logged(), "1 in a row; its scene kept"));

    Rig p;   /* no answers alone are no stall */
    p.m.want(0, true, true);
    p.m.tick(p.now);
    p.run(5000);
    until_acquiring(p, 0);
    p.run(5000);
    ok("no answer twice, no fetch accepted: nothing republished", p.m.published(0) &&
                                                                     !has(logged(), "stalled"));

    Rig w;
    w.port.fetching["map"] = true;
    w.m.want(0, true, true);
    w.m.tick(w.now);
    w.run(5000);
    until_acquiring(w, 0);
    w.run(5000);
    w.m.want(0, false, false);
    w.run(100);
    w.m.want(0, true, true);
    until_acquiring(w, 0);
    logged();
    w.run(5000);
    ok("not wanted for a while starts the count over: 1 in a row", has(logged(), "1 in a row"));

    /* Two targets stalling together: one reconnect, the second refused. */
    Rig b;
    stuck = 0;
    b.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    b.port.fetching["map"] = b.port.fetching["panel"] = true;
    b.m.want(0, true, true);
    b.m.want(1, true, false);
    b.m.tick(b.now);
    logged();
    for (int n = 0; n < SlotManager::kReconnectAfter; n++) {
        until_acquiring(b, 0);
        ok("two targets: requested together", b.state(1) == TargetState::Acquiring);
        b.run(5000);
    }
    ok("two targets stalling three times together: one reconnect",
       stuck == 1 && has(logged(), "target panel: 3 stalled fetches in a row; the RAMSES framework "
                                   "was reconnected 0 s ago: not again before 60 s"));
    calls.clear();
}

/* On the car: the KOMBI restarted with the head unit, its renderer left the
 * RAMSES session and never joined again, and the KOMBI failed every fetch
 * of the warm scene (E_FETCH_STATUS_FAILED, about 30 ms after the request)
 * outside the fresh and not-ready windows. Counted as stalls: the 2nd in a
 * row republishes the scene, every 3rd reconnects. */
static void failed_fetches()
{
    Rig r;
    int stuck = 0;
    r.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    r.m.want(0, true, true);
    r.m.tick(r.now);
    ok("fetch failed: published and requested", calls_are("publish map; request map"));
    logged();
    r.run(2500);   /* past the fresh window */
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    std::string l = logged();
    ok("1st failure: taken down, its scene kept, the ladder's 2 s, no reconnect",
       calls_are("release map") && r.m.published(0) && r.state(0) == TargetState::Waiting &&
           r.m.status(0).retry_ms == r.now + 2000 && stuck == 0 &&
           has(l, "INCIDENT target map stalled: fetch failed (E_FETCH_STATUS_FAILED), 1 in a row; its scene kept; "
                  "asking again on the ladder"));
    until_acquiring(r, 0);
    ok("fetch failed: asked again with its warm scene", calls_are("request map"));
    r.run(30);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    l = logged();
    ok("2nd failure in a row: its scene republished, no reconnect",
       calls_are("release map; unpublish map") && !r.m.published(0) && stuck == 0 &&
           has(l, "INCIDENT target map stalled: fetch failed (E_FETCH_STATUS_FAILED), 2 in a row; republishing its "
                  "scene"));
    until_acquiring(r, 0);
    ok("fetch failed: the next request publishes it fresh", calls_are("publish map; request map"));
    for (int k = 0; k < SlotManager::kFreshRetries; k++) {
        r.run(30);
        r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
        until_acquiring(r, 0);
    }
    ok("fetch failed: the fresh retries are not counted", stuck == 0 && !has(logged(), "3 in a row"));
    joined();
    r.run(30);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    l = logged();
    ok("3rd failure in a row: republished, exactly one reconnect",
       calls_are("release map; unpublish map") && stuck == 1 &&
           has(l, "INCIDENT target map reconnecting the RAMSES framework: 3 stalled fetches in a row"));

    /* A showing starts the count over. */
    until_acquiring(r, 0);
    r.m.on_shown(kMapScene, r.now);
    r.run(40000);
    r.m.on_lost(kMapScene, "fetch removed", r.now);
    r.run(15000);   /* past the not-ready window */
    until_acquiring(r, 0);
    logged();
    r.run(30);
    r.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
    ok("fetch failed after a showing: 1 in a row again, its scene kept",
       r.m.published(0) && stuck == 1 && has(logged(), "1 in a row; its scene kept"));

    Rig n;   /* the display answering nothing after a failed fetch: counted as a stall */
    n.m.want(0, true, true);
    n.m.tick(n.now);
    n.run(2500);
    n.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", n.now);
    until_acquiring(n, 0);
    joined();
    logged();
    n.run(5000);
    ok("no answer after a failed fetch: 2 in a row, republished",
       calls_are("release map; unpublish map") &&
           has(logged(), "INCIDENT target map stalled: no answer after a stalled fetch in 5000 ms, 2 in a row; "
                         "republishing its scene"));

    Rig s;   /* the renderer subscribed to the scene: the session works, nothing counted */
    s.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    stuck = 0;
    s.m.want(0, true, true);
    s.m.tick(s.now);
    s.m.on_subscription(kMapScene, true, false, kRenderer, s.now);
    logged();
    for (int k = 0; k < 2 * SlotManager::kReconnectAfter; k++) {
        s.run(2500);
        s.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", s.now);
        until_acquiring(s, 0, 60000);
    }
    ok("fetch failed with the renderer subscribed: the ladder alone",
       stuck == 0 && s.m.published(0) && !has(logged(), "stalled"));

    Rig o;   /* another target shown: the session works, nothing counted, the shown target left alone */
    o.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    stuck = 0;
    o.m.want(2, true, false);
    o.m.tick(o.now);
    o.m.on_shown(kPanelScene, o.now);
    o.m.want(0, true, true);
    o.m.tick(o.now);
    logged();
    for (int k = 0; k < 2 * SlotManager::kReconnectAfter; k++) {
        o.run(2500);
        o.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", o.now);
        until_acquiring(o, 0, 60000);
    }
    ok("fetch failed with another target shown: the ladder alone, that target still shown",
       stuck == 0 && o.m.published(0) && !has(logged(), "stalled") && o.state(2) == TargetState::Shown);

    Rig c;   /* stalls while wanted, then a time not wanted (still preloaded): the reconnect count starts over */
    c.port.preloads_ok = true;
    c.m.on_renderer_stuck = [&stuck](int64_t) { stuck++; };
    stuck = 0;
    c.m.want(0, true, true, true, true, true);
    c.m.tick(c.now);
    for (int k = 0; k < SlotManager::kReconnectAfter - 1; k++) {
        c.run(2500);
        c.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", c.now);
        until_acquiring(c, 0, 60000);
    }
    c.m.want(0, false, false, true, true, true);
    c.run(100);
    c.m.want(0, true, true, true, true, true);
    until_acquiring(c, 0, 60000);
    logged();
    c.run(2500);
    c.m.on_refused(kMapScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", c.now);
    ok("wanted again after a time not wanted: no reconnect at its next failure",
       stuck == 0 && has(logged(), "stalled"));
    calls.clear();
}

/* The first request after the display service comes up waits for the stock
 * HMI's content in the slot table, 10 s at most; at once when it is there. */
static void boot_hold()
{
    Rig r;
    r.port.table = true;
    r.m.on_availability(true, r.now);
    r.m.want(0, true, true);
    r.run(5000);
    r.slot(0x101, 2, kMapScene);   /* our own scene id, left from before a restart: not the HMI's */
    r.run(4990);
    std::string c = joined();
    ok("boot hold: nothing asked for in 10 s without the stock HMI's content, the table polled",
       requested_none(c) && has(c, "slots?"));
    r.run(10);
    ok("boot hold: asked for at 10 s", calls_are("publish map; request map"));

    Rig s;
    s.port.table = true;
    s.m.on_availability(true, s.now);
    s.m.want(0, true, true);
    s.run(3000);
    ok("boot hold: nothing at 3 s", requested_none(joined()));
    s.slot(0x101, 2, kStockMap);
    s.m.tick(s.now);
    ok("boot hold: the stock HMI's content mapped: asked for at once", calls_are("publish map; request map"));

    Rig q;   /* cluster-render restarted while the car runs */
    q.port.table = true;
    const int64_t up = q.now;
    q.m.on_availability(true, q.now);
    q.rows(0x101, 2, {{kStockMap, 1}});
    q.m.want(0, true, true);
    q.run(990);
    ok("restart: the first table has the HMI's content: nothing before the settle time", requested_none(joined()));
    q.run(10);
    ok("restart: asked for at 1 s, as with no hold", calls_are("publish map; request map") && q.now - up == 1000);

    Rig e;   /* a port with no slot table (iDrive 8): no hold */
    e.m.on_availability(true, e.now);
    e.m.want(0, true, true);
    e.run(1000);
    ok("no slot table: asked for at 1 s", calls_are("publish map; request map"));
}

/* Preload: rigs whose port can keep a fetch unmapped. The panel (1) has
 * the HUD's (2) scene id in this rig. */
struct PreloadRig : Rig {
    PreloadRig() { port.preloads_ok = true; }
    /* What the panel's layers want: shown, and a preload layer. */
    void panel(bool wanted, bool preload) { m.want(1, wanted, false, true, true, preload); }
    /* The panel preloaded: fetched, not mapped. */
    void loaded()
    {
        panel(false, true);
        m.tick(now);
        m.on_fetched(kPanelScene, now);
        joined();
    }
};

static void preload_load_and_map()
{
    PreloadRig r;
    r.panel(false, true);
    r.m.tick(r.now);
    ok("preload: the first preload layer publishes the scene and fetches it, no map",
       calls_are("publish panel; load panel") && r.state(1) == TargetState::Loading && !r.m.requested(1) &&
           r.m.loaded(1) && r.m.flushing(1) && !r.m.kept(1));
    r.run(1000);
    ok("preload: loading until the fetch completes, nothing more sent", calls_are("") &&
                                                                         r.state(1) == TargetState::Loading);
    r.m.on_fetched(kPanelScene, r.now);
    ok("preload: loaded once fetched: not requested, staged and flushed",
       r.state(1) == TargetState::Loaded && !r.m.requested(1) && r.m.flushing(1) && calls_are(""));
    ok("preload: a scene published for the load is not charged as a resend", r.scenes.resends == 0);
    r.run(120000);
    ok("preload: kept loaded, no traffic", calls_are("") && r.state(1) == TargetState::Loaded);
    ok("preload: nothing to wake for while loaded and not wanted", r.m.wake_in_ms(r.now) < 0);

    r.panel(true, true);
    r.m.tick(r.now);
    ok("preload: wanted: the loaded scene mapped with no fetch, flushes going on",
       calls_are("remap panel") && r.state(1) == TargetState::Acquiring && r.m.requested(1) && !r.m.loaded(1) &&
           r.m.flushing(1) && !r.m.kept(1));
    r.m.on_shown(kPanelScene, r.now);
    ok("preload: shown", r.state(1) == TargetState::Shown && r.m.flushing(1));
    r.run(5000);
    joined();
    r.panel(false, true);
    r.run(2990);
    ok("preload: not wanted: lingering, still mapped", r.state(1) == TargetState::Lingering && calls_are(""));
    r.run(20);
    ok("preload: the linger over: unmapped, its fetch kept, loaded again, not released",
       calls_are("unmap panel") && r.state(1) == TargetState::Loaded && r.m.loaded(1) && !r.m.requested(1) &&
           r.m.flushing(1));
    r.run(400);
    r.panel(true, true);
    r.m.tick(r.now);
    ok("preload: wanted again: mapped again with no fetch", calls_are("remap panel"));
    r.m.on_shown(kPanelScene, r.now);
    r.panel(false, false);
    r.run(3010);
    ok("preload: the last preload layer gone with it: released after its linger",
       calls_are("release panel") && r.state(1) == TargetState::Idle && !r.m.loaded(1) && r.m.published(1));
    r.run(60000);
    ok("preload: and nothing asked for after", calls_are(""));

    PreloadRig g;   /* gone while loaded */
    g.loaded();
    g.panel(false, false);
    g.m.tick(g.now);
    ok("preload: no preload layer left while loaded: released at once",
       calls_are("release panel") && g.state(1) == TargetState::Idle && !g.m.loaded(1) && !g.m.flushing(1));
    g.panel(false, true);
    g.m.tick(g.now);
    ok("preload: a preload layer again: loaded no sooner than 1 s after the last load", calls_are(""));
    g.run(1000);
    ok("preload: then loaded again", calls_are("load panel") && g.state(1) == TargetState::Loading);
    g.panel(false, false);
    g.m.tick(g.now);
    ok("preload: gone while loading: released", calls_are("release panel") && g.state(1) == TargetState::Idle);
    g.panel(false, true);
    g.run(1000);
    g.m.on_fetched(kPanelScene, g.now);
    ok("preload: its warm scene's whole resend charged at the fetch",
       calls_are("load panel") && g.state(1) == TargetState::Loaded && g.scenes.resends == 1);

    PreloadRig w;   /* wanted while loading: mapped once fetched */
    w.panel(true, true);
    w.m.tick(w.now);
    ok("preload: wanted from the start: a request as with no preload", calls_are("publish panel; request panel"));
    w.m.on_shown(kPanelScene, w.now);
    w.panel(false, true);
    w.run(3010);
    ok("preload: and unmapped, its fetch kept, after its linger", calls_are("unmap panel") &&
                                                                   w.state(1) == TargetState::Loaded);

    PreloadRig p;   /* parked, nothing wanting it */
    p.panel(true, true);
    p.m.tick(p.now);
    p.rows(kPanelSlot, 2, {{0x01000500, 1}, {kPanelScene, 3}});
    p.m.on_parked(kPanelScene, p.now);
    joined();
    p.panel(false, true);
    p.m.tick(p.now);
    ok("preload: parked and not wanted: unmapped, loaded", calls_are("unmap panel") &&
                                                           p.state(1) == TargetState::Loaded);

    PreloadRig d;   /* the unmap finds no fetch */
    d.panel(true, true);
    d.m.tick(d.now);
    d.m.on_shown(kPanelScene, d.now);
    joined();
    d.port.fetched = false;
    d.panel(false, true);
    d.run(3010);
    ok("preload: an unmap the port cannot keep: released", calls_are("unmap panel (not fetched); release panel") &&
                                                          !d.m.loaded(1) && d.state(1) == TargetState::Idle);
    d.run(1000);
    ok("preload: then loaded again", calls_are("load panel"));

    PreloadRig n;   /* the remap finds no fetch */
    n.loaded();
    n.port.fetched = false;
    n.run(2000);
    n.panel(true, true);
    n.m.tick(n.now);
    ok("preload: the display no longer holds the loaded scene: released",
       calls_are("remap panel (not fetched); release panel") && n.state(1) == TargetState::Waiting);
    n.m.tick(n.now);
    ok("preload: and asked for in full at once", calls_are("request panel") && n.state(1) == TargetState::Acquiring);
}

static void preload_untouched()
{
    PreloadRig r;   /* the map, no preload layer, on a port that can keep a fetch */
    r.m.want(0, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kMapScene, r.now);
    r.m.want(0, false, false);
    r.run(2010);
    ok("preload: a target with no preload layer is released after its linger", calls_are("publish map; request map; "
                                                                                            "release map") &&
                                                                                   r.state(0) == TargetState::Idle);

    Rig n;   /* a port that cannot keep a fetch (iDrive 8) */
    n.m.want(1, false, false, true, true, true);
    n.run(5000);
    ok("preload: ignored by a port that cannot keep a fetch", calls_are("") && n.state(1) == TargetState::Idle &&
                                                              !n.m.loaded(1));
    n.m.want(1, true, false, true, true, true);
    n.m.tick(n.now);
    n.m.on_shown(kPanelScene, n.now);
    n.m.want(1, false, false, true, true, true);
    n.run(3010);
    ok("preload: there the target is requested and released as with no preload layer",
       calls_are("publish panel; request panel; release panel") && n.state(1) == TargetState::Idle);
    n.run(60000);
    ok("preload: and not fetched after", calls_are(""));
}

static void preload_dropped()
{
    PreloadRig r;
    r.loaded();
    incidents();
    r.m.on_lost(kPanelScene, "fetch removed", r.now);
    ok("preload: the display drops the loaded fetch: taken down, waiting 2 s",
       calls_are("release panel") && r.state(1) == TargetState::Waiting && !r.m.loaded(1) &&
           r.m.status(1).retry_ms == r.now + 2000);
    ok("preload: a loaded scene is not shown: no incident", incidents().empty());
    r.run(1990);
    ok("preload: nothing before the step", calls_are(""));
    r.run(20);
    ok("preload: loaded again on the ladder", calls_are("load panel") && r.state(1) == TargetState::Loading);
    r.m.on_fetched(kPanelScene, r.now);
    r.m.on_lost(kPanelScene, "fetch removed", r.now);
    ok("preload: dropped again: the next step, 5 s", calls_are("release panel") &&
                                                     r.m.status(1).retry_ms == r.now + 5000);
    r.run(5010);
    ok("preload: loaded at 5 s", calls_are("load panel"));
    r.m.on_refused(kPanelScene, Refusal::Transient, "fetch removed", r.now);
    ok("preload: a refused load waits on the ladder too (10 s)",
       calls_are("release panel") && r.state(1) == TargetState::Waiting && r.m.status(1).retry_ms == r.now + 10000);
    r.run(10010);
    ok("preload: loaded at 10 s", calls_are("load panel"));
    r.m.on_refused(kPanelScene, Refusal::Busy, "fetch E_DCSM_PRIOTOOLOW", r.now);
    ok("preload: a busy refusal of a load waits on the ladder, not for the slot",
       calls_are("release panel") && r.m.status(1).retry_ms == r.now + 20000);
    r.run(20010);
    joined();
    r.m.on_fetched(kPanelScene, r.now);
    r.run(30000);
    ok("preload: loaded 30 s: the ladder starts over", calls_are(""));
    r.m.on_lost(kPanelScene, "fetch removed", r.now);
    ok("preload: dropped after that: 2 s", calls_are("release panel") && r.m.status(1).retry_ms == r.now + 2000);

    PreloadRig s;   /* a load the display never completes */
    s.port.fetching["panel"] = true;
    s.panel(false, true);
    s.m.tick(s.now);
    joined();
    incidents();
    s.run(4990);
    ok("preload: a load not fetched: loading until 5 s", calls_are("") && s.state(1) == TargetState::Loading);
    s.run(20);
    ok("preload: a stalled load: taken down, on the ladder, counted as a stall",
       calls_are("release panel") && s.state(1) == TargetState::Waiting &&
           has(incidents(), "INCIDENT target panel stalled: fetch accepted but never completed in 5000 ms, 1 in a row"));
    s.run(2010);
    s.run(5000);
    ok("preload: the second in a row: its scene published fresh", calls_are("load panel; release panel; unpublish panel") &&
                                                                    has(incidents(), "2 in a row"));

    PreloadRig h;   /* the heartbeat replies stop */
    h.loaded();
    h.m.drop_kept("heartbeat replies stopped", h.now);
    ok("preload: heartbeat replies stopped: the loaded scene released, loaded again on the ladder",
       calls_are("release panel") && h.state(1) == TargetState::Waiting && h.m.status(1).retry_ms == h.now + 2000);

    PreloadRig u;   /* the display service goes and comes back */
    u.loaded();
    u.port.up = false;
    u.m.on_availability(false, u.now);
    u.m.tick(u.now);
    ok("preload: the display service gone: nothing loaded, nothing sent", calls_are("") && !u.m.loaded(1) &&
                                                                           u.state(1) == TargetState::Idle);
    u.run(10000);
    ok("preload: nothing while it is gone", calls_are(""));
    u.port.up = true;
    u.m.on_availability(true, u.now);
    u.run(990);
    ok("preload: back: nothing before the settle time", calls_are(""));
    u.run(20);
    ok("preload: then loaded again, its scene still published", calls_are("load panel") &&
                                                                 u.state(1) == TargetState::Loading);
}

static void preload_shared_scene()
{
    PreloadRig r;
    r.loaded();
    r.m.want(2, true, false);   /* the HUD, on the panel's scene id */
    r.m.tick(r.now);
    ok("preload: a target wanting the loaded scene's id: the loaded one released for it, then the request",
       calls_are("release panel; unpublish panel; publish hud; request hud") && !r.m.loaded(1) &&
           r.state(1) == TargetState::Waiting && r.m.status(1).reason == "scene id in use by another target");
    r.m.on_shown(kPanelScene, r.now);
    r.run(30000);
    ok("preload: no load while the other holds the id", calls_are("") && r.state(1) == TargetState::Waiting);
    r.m.want(2, false, false);
    r.run(2010);
    ok("preload: the other released after its linger", calls_are("release hud"));
    r.run(10);
    ok("preload: then loaded again", calls_are("unpublish hud; publish panel; load panel") &&
                                     r.state(1) == TargetState::Loading);

    PreloadRig w;   /* the other wanted and waiting: no load meanwhile */
    w.m.want(2, true, false);
    w.slot(kHudSlot, 2, 0x01000201);   /* HMI content shown in its slot: it waits */
    w.m.tick(w.now);
    joined();
    w.panel(false, true);
    w.run(5000);
    ok("preload: no load while another target with the id is wanted", !has(joined(), "load") &&
                                                                         !w.m.loaded(1));
}

static void preload_lock()
{
    PreloadRig r;
    r.loaded();
    r.rows(kPanelSlot, 0, {{0x01000500, 0}});   /* a lock of the panel's slot */
    r.run(3000);
    ok("preload: a lock leaves the loaded scene alone", !has(joined(), "release") && r.state(1) == TargetState::Loaded);
    r.panel(true, true);
    r.run(1000);
    const std::string during = joined();
    ok("preload: wanted while locked: not mapped, waiting as slot locked, still loaded",
       !has(during, "remap") && !has(during, "request") && r.state(1) == TargetState::Waiting &&
           r.m.status(1).reason == "slot locked" && r.m.loaded(1) && r.m.flushing(1));
    r.rows(kPanelSlot, 1, {{0x01000500, 0}});
    r.m.tick(r.now);
    ok("preload: the slot back: mapped with no fetch", calls_are("remap panel"));

    PreloadRig k;   /* kept through a lock, then not wanted */
    k.port.keeps = true;
    k.panel(true, true);
    k.m.tick(k.now);
    k.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    k.m.on_shown(kPanelScene, k.now);
    k.run(1000);
    k.rows(kPanelSlot, 0, {{kPanelScene, 1}});
    k.m.on_lost(kPanelScene, "unmapped", k.now);
    ok("preload: a shown target locked: kept", calls_are("publish panel; request panel; keep panel") && k.m.kept(1));
    k.panel(false, true);
    k.m.tick(k.now);
    ok("preload: kept and not wanted: loaded, its fetch kept", calls_are("") && k.state(1) == TargetState::Loaded &&
                                                               k.m.loaded(1) && !k.m.kept(1));
    k.rows(kPanelSlot, 1, {{kPanelScene, 0}});
    k.run(2000);
    ok("preload: the slot back: nothing mapped while nothing wants it", calls_are("") &&
                                                                        k.state(1) == TargetState::Loaded);
    k.panel(true, true);
    k.m.tick(k.now);
    ok("preload: wanted: mapped with no fetch", calls_are("remap panel"));
}

/* A target with no preload layer, nothing wanting it, waiting on the ladder
 * while another target with its scene id is wanted and not requested: at
 * its retry it goes idle, its incident closed. */
static void shared_id_ladder_no_preload()
{
    Rig r;
    r.rows(kHudSlot, 2, {{0x02000001, 1}});   /* the HUD's slot held by another app: the HUD waits */
    r.m.want(1, true, false);
    r.m.tick(r.now);
    r.m.on_shown(kPanelScene, r.now);
    r.run(1000);
    r.m.want(2, true, false);
    r.run(100);
    joined();
    incidents();
    r.m.on_lost(kPanelScene, "fetch removed", r.now);
    r.m.want(1, false, false);
    r.run(100);
    ok("shared id, no preload: the panel waits on the ladder, the HUD wanted and not requested",
       r.state(1) == TargetState::Waiting && r.m.status(1).retry_ms > r.now && !r.m.requested(2) &&
           r.state(2) == TargetState::Waiting);
    r.run(2000);
    ok("shared id, no preload: at its retry the panel goes idle, not back",
       r.state(1) == TargetState::Idle && has(incidents(), "INCIDENT target panel not back: released after"));
}

/* A stock pop-up the target gives way to while its load is out. */
static void preload_popup()
{
    FakePort port;
    port.preloads_ok = true;
    FakeScenes scenes;
    SlotManager m{&port, &scenes};
    TargetSpec hud;
    hud.name = "hud"; hud.slot = kHudSlot; hud.scene_id = kPanelScene; hud.width = 800; hud.height = 480;
    hud.linger_ms = 3000;
    hud.yield_slots = {0x322};
    m.add(hud);
    int64_t now = 100000;
    const auto run = [&](int64_t ms) { for (int64_t x = 0; x < ms; x += 10) { now += 10; m.tick(now); } };
    const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
        SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map;
        m.on_slots({si}, now);
    };
    calls.clear();
    m.want(0, false, false, true, true, true);
    m.tick(now);
    ok("preload pop-up: loading", calls_are("publish hud; load hud") && m.status(0).state == TargetState::Loading);
    m.want(0, true, false, true, true, true);
    row(0x322, 2, 0x01000501, 1);
    m.tick(now);
    ok("preload pop-up: a pop-up while loading: the load released, the target giving way",
       calls_are("release hud") && m.status(0).state == TargetState::Waiting && !m.loaded(0));
    m.on_refused(kPanelScene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", now);
    m.want(0, false, false, true, true, true);
    run(500);
    ok("preload pop-up: nothing wanting it: not loaded without a fetch", m.status(0).state != TargetState::Loaded &&
                                                                        !m.loaded(0) && calls_are(""));
    run(1000);
    ok("preload pop-up: loaded again", calls_are("load hud") && m.status(0).state == TargetState::Loading);
    m.on_fetched(kPanelScene, now);
    ok("preload pop-up: loaded once fetched", m.status(0).state == TargetState::Loaded);
}

/* The table's view of a target unmapped to Loaded. */
static void preload_unmap_table()
{
    PreloadRig r;
    r.panel(true, true);
    r.m.tick(r.now);
    r.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    r.m.on_shown(kPanelScene, r.now);
    r.panel(false, true);
    r.run(3010);
    ok("unmap table: unmapped, loaded", calls_are("publish panel; request panel; unmap panel") &&
                                        r.state(1) == TargetState::Loaded);
    r.rows(kPanelSlot, 2, {{kPanelScene, 1}});   /* a report from before the unmap */
    r.panel(true, true);
    r.m.tick(r.now);
    ok("unmap table: our own row still mapped is ours, not the stock HMI's: mapped again at once",
       calls_are("remap panel") && r.state(1) == TargetState::Acquiring);

    PreloadRig s;   /* the unmap not done */
    s.panel(true, true);
    s.m.tick(s.now);
    s.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    s.m.on_shown(kPanelScene, s.now);
    s.panel(false, true);
    s.run(3010);
    joined();
    s.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    s.run(2990);
    ok("unmap table: reported mapped after the unmap: loaded until 3 s", calls_are("") &&
                                                                          s.state(1) == TargetState::Loaded);
    s.run(20);
    ok("unmap table: 3 s mapped: released, loaded again on the ladder",
       calls_are("release panel") && s.state(1) == TargetState::Waiting && !s.m.loaded(1));
    s.run(2000);
    ok("unmap table: loaded at the ladder's step", calls_are("load panel"));

    PreloadRig u;   /* the unmap reported, then the id mapped again by other content */
    u.panel(true, true);
    u.m.tick(u.now);
    u.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    u.m.on_shown(kPanelScene, u.now);
    u.panel(false, true);
    u.run(3010);
    joined();
    u.rows(kPanelSlot, 1, {{kPanelScene, 0}});
    u.rows(kPanelSlot, 2, {{kPanelScene, 1}});
    u.run(10000);
    ok("unmap table: once reported unmapped, the row is not watched", calls_are("") &&
                                                                       u.state(1) == TargetState::Loaded);
}

/* Stalled loads nothing wants never reconnect the framework; a wanted
 * target's stalls count from its own. */
static void preload_stalls_no_reconnect()
{
    PreloadRig r;
    int reconnects = 0;
    r.m.on_renderer_stuck = [&reconnects](int64_t) { reconnects++; };
    r.port.fetching["panel"] = true;
    r.panel(false, true);
    incidents();
    r.run(120000);
    const std::string inc = incidents();
    size_t stalls = 0;
    for (size_t at = inc.find("stalled"); at != std::string::npos; at = inc.find("stalled", at + 1))
        stalls++;
    ok("preload stalls: six loads stalled, the scene republished, no reconnect",
       stalls >= 6 && reconnects == 0 && !has(inc, "reconnecting") && has(joined(), "unpublish panel"));
    r.panel(true, true);
    int wanted_stalls = 0;
    for (int k = 0; k < 3; k++) {
        for (int n = 0; n < 12000 && !has(incidents(), "stalled"); n++)
            r.run(10);
        wanted_stalls++;
        if (k < 2)
            ok("preload stalls: wanted, its first stalls reconnect nothing", reconnects == 0);
    }
    ok("preload stalls: the third wanted stall in a row reconnects", wanted_stalls == 3 && reconnects == 1);
}

/* hud_slot = auto (slots.h "Alternate slot") on the slot tables two cars
 * give when the display service comes up. A standard car (a G20's,
 * recorded: the HUD_High3 slots 0x300-0x302 and 0x321-0x323 enabled, the
 * HUD_Mid1.5 ones, 0x373 among them, listed disabled) keeps 0x323 for good,
 * sends the same requests and releases as with hud_slot set, and stays on
 * 0x323 when 0x323 is locked later and 0x373 reported enabled then. An
 * F40-like car (both sets listed, the HUD_Mid1.5 ones enabled and 0x323
 * disabled; not recorded on a car) moves to 0x373 at 480x240 giving way to
 * 0x371,0x372 after 10 s on end, once, with nothing wanting it too, never
 * asked for in 0x323 meanwhile, wanting nothing right after the move and
 * asked for in 0x373 once wanted again; parked in 0x323 then, released
 * there first; 0x323 enabled later moves nothing back; a lock of 0x373, or
 * the display service going away, starts the 10 s over; 0x323 not listed
 * counts as disabled; shown in 0x323 it stays there; the service stopping
 * in the 10 s moves nothing; the stalled fetches counted in 0x323 start
 * over in 0x373 (no framework reconnect at its first stall); a target
 * without an alternate (hud_slot set) never moves. */
typedef std::vector<std::pair<uint64_t, uint32_t>> SlotStatuses;

struct AutoRig {
    FakePort port;
    FakeScenes scenes;
    SlotManager m{&port, &scenes};
    int64_t now = 100000;
    int moves = 0, reconnects = 0;
    explicit AutoRig(bool alt)
    {
        TargetSpec hud;
        hud.name = "hud"; hud.slot = kHudSlot; hud.scene_id = kPanelScene; hud.width = 800; hud.height = 480;
        hud.linger_ms = 3000;
        hud.yield_slots = {0x321, 0x322};
        if (alt) {
            hud.alt_slot = 0x373; hud.alt_width = 480; hud.alt_height = 240;
            hud.alt_yield_slots = {0x371, 0x372};
        }
        m.add(hud);
        m.on_retarget = [this](int, int64_t) { moves++; };
        m.on_renderer_stuck = [this](int64_t) { reconnects++; };
        m.on_availability(true, now);
        calls.clear();
    }
    void run(int64_t ms)
    {
        for (int64_t t = 0; t < ms; t += 10) {
            now += 10;
            m.tick(now);
        }
    }
    /* A report of each slot's status, one row each, no content. */
    void table(const SlotStatuses &st)
    {
        std::vector<SlotInfo> rows;
        for (const auto &e : st) {
            SlotInfo s;
            s.slot = e.first;
            s.status = e.second;
            rows.push_back(s);
        }
        m.on_slots(rows, now);
    }
    const TargetSpec &hud() const { return m.targets()[0]; }
};

static void hud_auto()
{
    const SlotStatuses g20 = {{0x102, 0}, {0x101, 1}, {0x100, 1}, {0x104, 1}, {0x103, 0}, {0x105, 1}, {0x111, 1},
                              {0x200, 2}, {0x203, 1}, {0x202, 1}, {0x201, 1}, {0x250, 2}, {0x220, 0}, {0x350, 0},
                              {0x351, 0}, {0x352, 0}, {0x361, 0}, {0x371, 0}, {0x372, 0}, {0x373, 0}, {0x300, 1},
                              {0x301, 1}, {0x302, 1}, {0x311, 0}, {0x321, 1}, {0x322, 1}, {0x323, 1}, {0x330, 0},
                              {0x331, 0}, {0x332, 0}};
    SlotStatuses f40 = g20;
    for (auto &e : f40) {
        if (e.first >= 0x300 && e.first <= 0x332)
            e.second = 0;
        if ((e.first >= 0x350 && e.first <= 0x352) || (e.first >= 0x371 && e.first <= 0x373))
            e.second = 1;
    }
    const std::vector<uint64_t> standard_yield = {0x321, 0x322}, f_yield = {0x371, 0x372};

    std::string with, without;
    for (bool alt : {true, false}) {
        AutoRig r(alt);
        r.m.want(0, true, false);
        r.table(g20);
        r.run(60000);
        r.table({{0x323, 0}});   /* a warning's lock */
        r.run(5000);
        r.table({{0x323, 1}});
        r.run(20000);
        (alt ? with : without) = joined();
        if (alt)
            ok("standard car: the HUD stays on 0x323 at 800x480 giving way to 0x321,0x322, never moved, no alternate left",
               r.hud().slot == 0x323 && r.hud().width == 800 && r.hud().height == 480 &&
                   r.hud().yield_slots == standard_yield && r.moves == 0 && !r.hud().alt_slot && !r.hud().alt_from);
        if (alt) {
            r.table({{0x323, 0}, {0x373, 1}});   /* 0x323 locked, 0x373 enabled: not seen on a car */
            r.run(30000);
            ok("standard car: 0x323 locked and 0x373 enabled later move nothing", r.hud().slot == 0x323 && r.moves == 0);
        }
    }
    ok("standard car: the same requests and releases as with hud_slot set", !with.empty() && with == without);

    {
        AutoRig r(true);
        r.table(f40);
        r.run(9900);
        ok("F40-like: nothing moved before 10 s on end, a timer running",
           r.hud().slot == 0x323 && r.moves == 0 && !r.m.at_rest() && r.m.wake_in_ms(r.now) > 0 &&
               r.m.wake_in_ms(r.now) <= 200);
        r.run(200);
        ok("F40-like: moved to 0x373 at 480x240 giving way to 0x371,0x372, once, with nothing wanting it",
           r.hud().slot == 0x373 && r.hud().width == 480 && r.hud().height == 240 && r.hud().yield_slots == f_yield &&
               r.hud().alt_from == 0x323 && !r.hud().alt_slot && r.moves == 1 && r.m.at_rest());
        joined();
        r.m.want(0, true, false);
        r.run(1500);
        ok("F40-like: asked for once wanted, in 0x373", has(joined(), "request hud") && r.hud().slot == 0x373);
        r.table({{0x323, 1}});
        r.run(30000);
        ok("F40-like: 0x323 enabled later moves nothing back", r.hud().slot == 0x373 && r.moves == 1);
    }
    {
        AutoRig r(true);
        r.m.want(0, true, false);
        r.table(f40);
        r.run(9900);
        ok("F40-like, wanted: never asked for in 0x323 while the 10 s run (0x323 disabled)",
           !has(joined(), "request hud") && r.hud().slot == 0x323);
        r.run(200);
        ok("F40-like, wanted: moved, wanting nothing until its layers say so again (its clients connect again)",
           r.hud().slot == 0x373 && r.moves == 1 && !has(joined(), "request hud"));
        r.m.want(0, true, false);   /* the next pass's wants */
        r.run(1000);
        ok("F40-like, wanted: then asked for in 0x373", has(joined(), "request hud"));
    }
    {
        /* Parked in 0x323 (requested) when the move comes: released there first. */
        AutoRig r(true);
        r.m.want(0, true, false);
        r.run(1200);   /* past the display service's settle time: requested */
        r.m.on_parked(kPanelScene, r.now);
        ok("parked in 0x323 before any table", r.m.status(0).state == TargetState::Parked);
        r.table(f40);
        joined();
        r.run(10200);
        ok("parked in 0x323: moved, released there first", r.hud().slot == 0x373 && r.moves == 1 &&
                                                              has(joined(), "release hud") && !r.m.requested(0));
        r.m.want(0, true, false);
        r.run(1500);
        ok("parked in 0x323: then asked for in 0x373", has(joined(), "request hud") && r.m.requested(0));
    }
    {
        /* Shown in 0x323 (not listed in the table): it works there, it stays. */
        AutoRig r(true);
        r.m.want(0, true, false);
        r.run(1200);
        r.m.on_shown(kPanelScene, r.now);
        r.table({{0x371, 1}, {0x372, 1}, {0x373, 1}});
        r.run(30000);
        ok("shown in 0x323: stays there, no alternate left", r.hud().slot == 0x323 && r.moves == 0 && !r.hud().alt_slot);
    }
    {
        /* The service stopping in the 10 s (its last ticks far ahead): no move. */
        AutoRig r(true);
        r.table(f40);
        r.run(5000);
        r.m.end_alts("the service stops");
        r.now += 3600 * 1000;
        r.m.tick(r.now);
        ok("the service stopping in the 10 s: no move", r.hud().slot == 0x323 && r.moves == 0 && !r.hud().alt_slot);
    }
    {
        AutoRig r(true);
        r.table(f40);
        r.run(6000);
        r.table({{0x373, 0}});
        r.run(1000);
        r.table({{0x373, 1}});
        r.run(9800);
        ok("a lock of 0x373 meanwhile: the 10 s start over", r.hud().slot == 0x323 && r.moves == 0);
        r.run(400);
        ok("a lock of 0x373 meanwhile: moved 10 s after it", r.hud().slot == 0x373 && r.moves == 1);
    }
    {
        AutoRig r(true);
        r.table(f40);
        r.run(6000);
        r.port.up = false;
        r.m.on_availability(false, r.now);
        r.run(1000);
        r.port.up = true;
        r.m.on_availability(true, r.now);
        r.table(f40);
        r.run(9800);
        ok("the display service gone and back: the 10 s start over", r.hud().slot == 0x323 && r.moves == 0);
        r.run(400);
        ok("the display service gone and back: moved 10 s after its new table", r.hud().slot == 0x373 && r.moves == 1);
    }
    {
        AutoRig r(true);
        r.table({{0x371, 1}, {0x372, 1}, {0x373, 1}});
        r.run(10200);
        ok("0x323 not listed counts as disabled: moved", r.hud().slot == 0x373 && r.moves == 1);
    }
    {
        AutoRig r(true);
        r.port.fetching["hud"] = true;   /* every fetch accepted and never completed */
        r.m.want(0, true, false);
        r.run(12100);                    /* two stalls in 0x323 before any table: 5 s, the ladder's 2 s, 5 s */
        ok("stalls in 0x323 before the move: two, no reconnect", has(joined(), "request hud") && r.reconnects == 0);
        r.table(f40);
        r.run(9900);
        ok("stalls: not asked for in 0x323 once it is reported disabled", !has(joined(), "request hud"));
        r.run(300);
        ok("stalls: moved to 0x373", r.hud().slot == 0x373 && r.moves == 1);
        r.m.want(0, true, false);        /* the next pass's wants */
        r.run(6000);                     /* asked for in 0x373 and stalled there once */
        ok("stalls: counted from 0 in 0x373: no reconnect at its first stall",
           has(joined(), "request hud") && r.reconnects == 0);
    }
    {
        AutoRig r(false);
        r.m.want(0, true, false);
        r.table(f40);
        r.run(60000);
        ok("hud_slot set (no alternate): never moves", r.hud().slot == 0x323 && r.hud().width == 800 && r.moves == 0);
    }
    calls.clear();
}

// On High3, showing the BRM slot disables the three empty navigation
// slots. Both orders of the own-slot report relative to that tick occur.
// Replay 2026-12-23 14:48:34-15:01:38 UTC. After a route restart the HMI
// registered 0x1000200 in 0x302 and kept it unmapped (map 0) while the
// ordinary roadbook pair stayed in 300. No 030 offer was made for 13 min.
/* The G65 HUD standing over stock HUD content (hud_over): stock HUD
 * navigation 0x01000200 in 302, the 0x01000600 pop-up in 321, the
 * 0x01000251 list in 322. One attempt per occupant episode, shown only
 * on explicit evidence, KOMBI warnings always first. */
struct OverRig {
    static constexpr uint64_t road = 0x01000210, phone = 0x01000211, nav = 0x01000200;
    static constexpr uint64_t popup = 0x01000600, list = 0x01000251;
    FakePort port;
    FakeScenes scenes;
    SlotManager m{&port, &scenes};
    int64_t now = 100000;
    OverRig()
    {
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        calls.clear();
    }
    void run(int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); }
    TargetState state() const { return m.status(0).state; }
    void owner(uint64_t id, bool over) { m.hud_instruction(0, id, true, over); }
    // 23 Dec, 14:48:36: BMW guidance in 300 and its HUD navigation in 302.
    void route(bool nav_mapped)
    {
        m.on_other_foreground(road, now);
        m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1}, {0x301, 1},
                    nav_mapped ? SlotInfo{0x302, 2, nav, 0, 1} : SlotInfo{0x302, 1, nav, 0, 0},
                    {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
    }
    // No route; a pop-up (k 1) or a list (k 2) in the foreground.
    void window(int k, uint64_t content = 0, uint32_t klass = 0)
    {
        const uint64_t c = content ? content : k == 1 ? popup : list;
        const uint32_t cl = content ? klass : k == 1 ? 0 : 512;
        m.on_slots({{0x300, 1}, {0x301, 1}, {0x302, 1},
                    k == 1 ? SlotInfo{0x321, 2, c, cl, 1} : SlotInfo{0x321, 1},
                    k == 2 ? SlotInfo{0x322, 2, c, cl, 1} : SlotInfo{0x322, 1}, {0x323, 1}}, now);
    }
    void window_gone() { m.on_slots({{0x321, 1}, {0x322, 1}, {0x323, 1}}, now); }
    // KOMBI's grant of 323 over the route, with 302 parked (map 3) or
    // still in the foreground (map 1).
    void grant_route(uint32_t nav_map, bool table_first)
    {
        const auto table = [&]() {
            m.on_slots({{0x300, 0, phone, 1024, 3}, {0x300, 0, road, 0, 3}, {0x301, 0},
                        SlotInfo{0x302, nav_map == 1 ? 2u : 0u, nav, 0, nav_map},
                        {0x323, 2, kPanelScene, 0, 1}}, now);
        };
        const auto callbacks = [&]() {
            m.on_turn_visibility(road, 3);
            m.on_turn_visibility(nav, nav_map);
        };
        m.on_shown(kPanelScene, now);
        if (table_first) {
            table();
            run(20);
            hidden_before_callback = m.hud_hidden(0);
            callbacks();
        } else {
            callbacks();
            run(20);
            hidden_before_callback = m.hud_hidden(0);
            table();
        }
    }
    void grant_window(int k, uint32_t map)
    {
        const uint64_t c = k == 1 ? popup : list;
        const uint32_t cl = k == 1 ? 0 : 512;
        m.on_shown(kPanelScene, now);
        m.on_turn_visibility(c, map);
        m.on_slots({k == 1 ? SlotInfo{0x321, 2, c, cl, map} : SlotInfo{0x321, 1},
                    k == 2 ? SlotInfo{0x322, 2, c, cl, map} : SlotInfo{0x322, 1},
                    {0x323, 2, kPanelScene, 0, 1}}, now);
    }
    bool hidden_before_callback = false;
};

/* 25 Dec 2026, 19:00-19:02 (030): every layer of the HUD app hidden for a
 * moment (its 3D lease lapsed), wanted again within the linger. The HUD is
 * ours all along, the navigation bank disabled by it, not by a pop-up. */
static void hud_hidden_moment()
{
    const auto table = [](OverRig &r, uint32_t popup) {
        r.m.on_slots({{0x300, 0}, {0x301, 0}, {0x302, 0},
                      popup ? SlotInfo{0x321, 2, OverRig::popup, 0, 1} : SlotInfo{0x321, 1},
                      {0x322, 1}, {0x323, 2, kPanelScene, 0, 1}}, r.now);
    };
    for (int gap : {0, 10, 300, 1500}) {
        OverRig r;
        r.window_gone();
        r.m.on_slots({{0x300, 1}, {0x301, 1}, {0x302, 1}, {0x321, 1}, {0x322, 1}, {0x323, 1}}, r.now);
        r.m.want(0, true, false, false, true);
        r.run(1700);
        r.m.on_shown(kPanelScene, r.now);
        table(r, 0);
        r.run(5000);
        ok("hud hidden for a moment: shown before it", r.state() == TargetState::Shown && has(joined(), "request hud"));
        r.m.want(0, false, false, false, true);
        r.run(gap);
        r.m.want(0, true, false, false, true);
        r.run(5000);
        ok("hud hidden for a moment: still ours, not taken for a pop-up",
           r.state() == TargetState::Shown && r.m.requested(0) && joined().empty());
        /* A real pop-up during the next moment is given way to. */
        r.m.want(0, false, false, false, true);
        r.run(gap);
        r.m.on_turn_visibility(OverRig::popup, 1);
        table(r, 1);
        r.m.want(0, true, false, false, true);
        r.run(10);
        ok("hud hidden for a moment: a pop-up that came meanwhile has the HUD",
           !r.m.requested(0) && has(joined(), "release hud"));
    }
}

static void hud_over_off_unchanged()
{
    for (int kind = 0; kind < 3; ++kind)
        for (int over = 0; over < 2; ++over) {
            OverRig r;
            r.m.want(0, true, false, false, true);
            r.owner(47, over);
            if (kind == 0) {
                r.m.on_turn_visibility(OverRig::nav, 1);
                r.route(true);
            } else {
                r.m.on_turn_visibility(kind == 1 ? OverRig::popup : OverRig::list, 1);
                r.window(kind);
            }
            r.run(3000);
            const auto actions = joined();
            static const char *const off[] = {"hud over: off, a mapped 302 blocks the offer as before",
                                              "hud over: off, the 321 pop-up blocks as before",
                                              "hud over: off, the 322 list blocks as before"};
            static const char *const on[] = {"hud over: on, 302 navigation gets one transparent request",
                                             "hud over: on, the 321 pop-up gets one transparent request",
                                             "hud over: on, the 322 list gets one transparent request"};
            if (!over)
                ok(off[kind], !r.m.requested(0) && !has(actions, "request hud") &&
                                  std::string(r.m.hud_wait(0)) != "refused");
            else
                ok(on[kind], r.m.requested(0) && r.m.hud_hidden(0) && has(actions, "request hud") &&
                                 !has(actions, "take over") && !r.m.hud_over_shown(0));
        }
}

static void hud_over_route_302()
{
    // 0: callbacks first; 1: table first; 2: 200 never reports callbacks.
    for (int order = 0; order < 3; ++order) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        if (order != 2)
            r.m.on_turn_visibility(OverRig::nav, 1);
        r.route(true);
        r.run(1500);
        ok("hud over 302: simultaneous 300 roadbook and 302 navigation wait for the quiet interval", !r.m.requested(0));
        r.run(100);
        ok("hud over 302: one offer, transparent", r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
        r.grant_route(3, order == 1);
        if (order != 2)
            ok("hud over 302: hidden until both the 302 row and its callback agree", r.hidden_before_callback);
        r.run(50);
        ok("hud over 302: KOMBI granted 323 and parked 302: shown",
           r.m.requested(0) && !r.m.hud_hidden(0) && r.m.hud_over_shown(0));
        r.run(5000);
        ok("hud over 302: stays shown, no request loop", r.m.requested(0) && !r.m.hud_hidden(0) &&
                                                       !has(joined(), "request hud"));
        // Stock reasserts: by its row, by its callback.
        if (order == 1)
            r.m.on_turn_visibility(OverRig::nav, 1);
        else
            r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}}, r.now);
        ok("hud over 302: hidden at once when stock navigation reasserts", r.m.hud_hidden(0));
        r.run(10);
        ok("hud over 302: released at once", !r.m.requested(0) && has(joined(), "release hud"));
        r.route(true);
        r.run(5000);
        ok("hud over 302: the reasserted episode is refused: no second request",
           !r.m.requested(0) && !has(joined(), "request hud") && std::string(r.m.hud_wait(0)) == "refused");
    }
}

static void hud_over_route_refused()
{
    // 0: grants 323 with 302 still in the foreground; 1: parks our scene;
    // 2: never answers; 3: the owner reconnects mid-attempt.
    for (int how = 0; how < 4; ++how) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::nav, 1);
        r.route(true);
        r.run(1600);
        ok("hud over refused: requested", r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
        const int64_t asked = r.now;
        if (how == 0) {
            r.grant_route(1, true);
            ok("hud over refused: 302 still mapped keeps the turn transparent", r.m.hud_hidden(0));
        } else if (how == 1) {
            r.m.on_parked(kPanelScene, r.now);
        } else if (how == 3) {
            r.owner(0, false);
            r.run(10);
            r.owner(48, true);
        }
        int64_t released = -1;
        bool visible = false;
        for (int n = 0; n < 200 && released < 0; ++n) {
            visible |= r.m.requested(0) && !r.m.hud_hidden(0);
            r.run(10);
            if (!r.m.requested(0))
                released = r.now;
        }
        ok("hud over refused: never a visible pixel", !visible);
        static const char *const names[] = {"hud over refused: 302 left mapped: released within 1 s of shown",
                                            "hud over refused: our scene parked: released",
                                            "hud over refused: no answer: released within 2 s",
                                            "hud over refused: an owner reconnect ends the attempt"};
        ok(names[how], released >= 0 && released - asked <= 2000 && has(joined(), "release hud"));
        // Stock HMI back in front; one 284 ms gap in 302 (14:49:21).
        r.route(true);
        r.run(3000);
        r.m.on_slots({{0x302, 1}}, r.now);
        r.run(280);
        r.route(true);
        r.run(5000);
        ok("hud over refused: no second request while the same 302 episode stays, gap included",
           !r.m.requested(0) && !has(joined(), "request hud") && std::string(r.m.hud_wait(0)) == "refused");
        // 302 away longer than the debounce: a new episode, one attempt.
        r.m.on_turn_visibility(OverRig::nav, 0);
        r.m.on_slots({{0x302, 1, OverRig::nav, 0, 0}}, r.now);
        r.run(1200);
        r.m.on_turn_visibility(OverRig::nav, 1);
        r.route(true);
        r.run(1700);
        const auto again = joined();
        ok("hud over refused: a new 302 episode allows one attempt",
           r.m.requested(0) && r.m.hud_hidden(0) && has(again, "request hud"));
    }
}

static void hud_over_windows()
{
    for (int k = 1; k <= 2; ++k)
        for (int parks = 0; parks < 2; ++parks) {
            OverRig r;
            const uint64_t c = k == 1 ? OverRig::popup : OverRig::list;
            r.m.want(0, true, false, false, true);
            r.owner(47, true);
            r.m.on_turn_visibility(c, 1);
            r.window(k);
            r.run(1600);
            ok(k == 1 ? "hud over 321: one transparent request over the pop-up"
                      : "hud over 322: one transparent request over the list",
               r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
            r.grant_window(k, parks ? 3 : 1);
            r.run(50);
            if (parks) {
                ok(k == 1 ? "hud over 321: KOMBI parked the pop-up: shown" : "hud over 322: KOMBI parked the list: shown",
                   r.m.requested(0) && !r.m.hud_hidden(0) && r.m.hud_over_shown(0));
                r.run(5000);
                ok("hud over window: kept, no loop", r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "request hud"));
                // The window reasserts in the foreground.
                r.grant_window(k, 1);
                ok("hud over window: hidden at once when it reasserts", r.m.hud_hidden(0));
                r.run(10);
                ok("hud over window: released", !r.m.requested(0) && has(joined(), "release hud"));
            } else {
                ok("hud over window: KOMBI kept it in front: transparent", r.m.hud_hidden(0));
                r.run(1050);
                ok("hud over window: released within 1 s of shown", !r.m.requested(0) && has(joined(), "release hud"));
            }
            r.window(k);
            r.run(15000);
            ok("hud over window: refused episode yields until it goes",
               !r.m.requested(0) && !has(joined(), "request hud") && std::string(r.m.hud_wait(0)) == "refused");
            r.m.on_turn_visibility(c, 0);
            r.window_gone();
            r.run(1200);
            r.m.on_turn_visibility(c, 1);
            r.window(k);
            r.run(1700);
            ok("hud over window: a new window allows one attempt", r.m.requested(0) && r.m.hud_hidden(0) &&
                                                                   has(joined(), "request hud"));
        }
}

/* 26 Dec 2026, 17:13:03-17:14:01 (030): the G65 scene without a route, and
 * BMW's pop-up over it for 58 s. The scene asks as a turn does. */
static void hud_over_scene()
{
    const auto scene = [](OverRig &r, uint64_t turn, uint64_t by, bool over = true) {
        r.m.hud_instruction(0, turn, turn != 0, over, by);
    };
    const auto start = [&](OverRig &r, int k, uint64_t by, bool over = true) {
        r.m.want(0, true, false, false, true);
        scene(r, 0, by, over);
        r.m.on_turn_visibility(k == 1 ? OverRig::popup : OverRig::list, 1);
        r.window(k);
        r.run(1600);
    };
    // KOMBI takes the window away; ours stays granted.
    const auto gone = [](OverRig &r, int k) {
        r.m.on_turn_visibility(k == 1 ? OverRig::popup : OverRig::list, 0);
        r.window_gone();
        r.m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, r.now);
    };
    for (int k = 1; k <= 2; ++k) {
        OverRig r;
        start(r, k, 47);
        ok("hud over scene: one transparent request without a turn",
           r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
        r.grant_window(k, 3);
        r.run(50);
        ok("hud over scene: shown once KOMBI parked the window", !r.m.hud_hidden(0) && r.m.hud_over_shown(0));
        // A turn of the same app joins the scene and leaves it.
        bool dark = false;
        for (uint64_t turn : {47, 0}) {
            scene(r, turn, 47);
            for (int n = 0; n < 200; ++n) {
                r.run(10);
                dark |= !r.m.requested(0) || r.m.hud_hidden(0);
            }
        }
        ok("hud over scene: a turn comes and goes without a gap", !dark && r.m.hud_over_shown(0) && joined().empty());
        // The window goes: ours by the ordinary rules after a second.
        gone(r, k);
        r.run(900);
        ok("hud over scene: still the attempt within a second", r.m.hud_over_shown(0));
        const int64_t wake = r.m.wake_in_ms(r.now);
        ok("hud over scene: a tick is asked for when that second ends", wake > 0 && wake <= 111);
        r.run(200);
        ok("hud over scene: ordinary once the window has gone",
           !r.m.hud_over_shown(0) && !r.m.hud_hidden(0) && r.m.requested(0) && joined().empty());
        // The next window is a new episode with one attempt.
        r.m.on_turn_visibility(k == 1 ? OverRig::popup : OverRig::list, 1);
        r.window(k);
        r.run(20);
        ok("hud over scene: a new window has the HUD first", !r.m.requested(0) && has(joined(), "release hud"));
        r.run(1700);
        ok("hud over scene: and gets one attempt of its own",
           r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
        r.run(3000);
        ok("hud over scene: not granted: withdrawn", !r.m.requested(0));
        joined();
        r.run(15000);
        ok("hud over scene: and not repeated while it stays", !r.m.requested(0) && !has(joined(), "request hud"));
    }
    // A window back within a second of leaving is the same episode.
    {
        OverRig r;
        start(r, 1, 47);
        r.grant_window(1, 3);
        r.run(50);
        gone(r, 1);
        r.run(600);
        r.grant_window(1, 1);
        r.run(20);
        ok("hud over scene: back within a second: withdrawn", !r.m.requested(0));
        joined();
        r.window(1);
        r.run(15000);
        ok("hud over scene: the same episode is not asked again", !has(joined(), "request hud"));
    }
    // 0: setting off; 1: no scene; 2: stock navigation in 302; 3: a warning;
    // 4: a roadbook in 300: only a turn is offered in its place.
    for (int n = 0; n < 5; ++n) {
        OverRig r;
        if (n == 2)
            r.m.on_slots({{0x300, 1}, {0x301, 1}, {0x302, 2, OverRig::nav, 0, 1}}, r.now);
        if (n == 3)
            r.m.on_turn_visibility(kGuideWarning, 1);
        r.m.want(0, true, false, false, true);
        scene(r, 0, n == 1 ? 0 : 47, n != 0);
        if (n == 4) {
            r.route(false);
            r.m.on_slots({{0x321, 2, OverRig::popup, 0, 1}}, r.now);
        } else {
            r.window(1);
        }
        if (n == 2)
            r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}}, r.now);
        r.run(6000);
        static const char *const names[] = {"hud over scene: setting off: the pop-up keeps the HUD",
                                            "hud over scene: nothing shown: no request",
                                            "hud over scene: stock navigation is not taken over without a turn",
                                            "hud over scene: no attempt during a KOMBI warning",
                                            "hud over scene: a stock roadbook is not taken over without a turn"};
        ok(names[n], !r.m.requested(0) && !has(joined(), "request hud"));
    }
    // While shown: the scene goes, another client's takes its place, the
    // setting is switched off, a warning comes.
    for (int n = 0; n < 4; ++n) {
        OverRig r;
        start(r, 1, 47);
        r.grant_window(1, 3);
        r.run(50);
        ok("hud over scene: shown before it ends", !r.m.hud_hidden(0));
        joined();
        if (n == 3)
            r.m.on_turn_visibility(kGuideWarning, 1);
        else
            scene(r, 0, n == 0 ? 0 : n == 1 ? 48 : 47, n != 2);
        ok("hud over scene: hidden at once when it ends", r.m.hud_hidden(0));
        r.run(10);
        ok("hud over scene: released", !r.m.requested(0) && has(joined(), "release hud"));
    }
}

/* 26 Dec 2026, 17:13:03 and 17:14:06: the pop-up over the shown scene, no
 * route. KOMBI maps it, disables 323 for 0.75 s and unmaps ours. The pop-up
 * is taken off at its first callback, once, and ours comes back from what the
 * display kept, with no fetch and no quiet interval. */
static void hud_over_popup_unmapped()
{
    const auto bank = [](OverRig &r, uint32_t status) {
        r.m.on_slots({{0x300, status}, {0x301, status}, {0x302, status}}, r.now);
    };
    const auto popup = [](OverRig &r, uint32_t status, uint32_t map) {
        r.m.on_slots({{0x321, status, OverRig::popup, 0, map}}, r.now);
    };
    const auto own = [](OverRig &r, uint32_t status, uint32_t map) {
        r.m.on_slots({{0x323, status, kPanelScene, 0, map}}, r.now);
    };
    // Shown by the ordinary rules, the bank disabled by it.
    const auto shown = [&](OverRig &r, bool over) {
        r.port.keeps = true;
        bank(r, 1);
        r.window_gone();
        r.m.want(0, true, false, false, true);
        r.m.hud_instruction(0, 0, false, over, 47);
        r.run(1700);
        r.m.on_shown(kPanelScene, r.now);
        bank(r, 0);
        own(r, 2, 1);
        r.run(2500);
        ok("pop-up unmapped: ours shown before it", r.state() == TargetState::Shown && !r.m.hud_hidden(0));
        joined();
    };
    const auto comes = [&](OverRig &r) {
        r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 1, 0);
        own(r, 0, 1);
        r.run(10);
    };
    // KOMBI unmaps ours with the lock. rows_first: 300 is reported enabled
    // before that, else after it.
    const auto lock = [&](OverRig &r, bool rows_first) {
        if (rows_first)
            bank(r, 1);
        r.run(20);
        r.m.on_lost(kPanelScene, "unmapped", r.now);
        r.run(10);
        bank(r, 1);
        own(r, 0, 0);
        r.run(10);
    };
    // 0: KOMBI takes the pop-up off as asked; 1: the same, its row lags;
    // 2: the request does nothing.
    for (int kind = 0; kind < 3; ++kind)
        for (bool rows_first : {true, false}) {
            OverRig r;
            shown(r, true);
            comes(r);
            const std::string at_once = joined();
            ok("pop-up unmapped: asked for at its first callback, ours kept",
               has(at_once, "take over hud 0x1000600") && !has(at_once, "release hud") && r.m.hud_hidden(0));
            popup(r, 2, 1);
            if (kind < 2)
                r.m.on_turn_visibility(OverRig::popup, 0);
            lock(r, rows_first);
            ok("pop-up unmapped: ours stays fetched through the lock", has(joined(), "keep hud"));
            if (kind == 0)
                popup(r, 1, 0);
            r.run(700);
            ok("pop-up unmapped: nothing is asked of the disabled slot", joined().empty());
            own(r, 1, 0);
            r.run(50);
            const std::string back = joined();
            ok("pop-up unmapped: mapped again as soon as 323 is back, no fetch",
               has(back, "remap hud") && !has(back, "request hud") && !has(back, "take over"));
            r.m.on_shown(kPanelScene, r.now);
            bank(r, 0);
            own(r, 2, 1);
            if (kind == 2) {
                r.run(10);
                ok("pop-up unmapped: over a pop-up still there, transparent until it is parked", r.m.hud_hidden(0));
                r.m.on_turn_visibility(OverRig::popup, 0);
            }
            popup(r, 0, 0);
            r.run(20);
            ok("pop-up unmapped: ours shown again", r.state() == TargetState::Shown && !r.m.hud_hidden(0));
            popup(r, 1, 0);
            r.run(3000);
            ok("pop-up unmapped: and stays", r.state() == TargetState::Shown && !r.m.hud_hidden(0) &&
                                                 !has(joined(), "release hud"));
            // The next one, later, is a new episode.
            comes(r);
            ok("pop-up unmapped: the next one is unmapped too", has(joined(), "take over hud 0x1000600"));
        }
    /* The reports in other orders. 0: a tick before 323 is reported
     * disabled; 1: the bank still disabled when 323 is back; 2: the same, the
     * bank enabled after ours is asked for; 3: as 1, the pop-up still there;
     * 4: the pop-up gone again before a tick, its row late. */
    for (int n = 0; n < 5; ++n) {
        OverRig r;
        shown(r, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 2, 1);
        if (n == 4)
            r.m.on_turn_visibility(OverRig::popup, 0);
        if (n == 0)
            r.run(100);
        own(r, 0, 1);
        r.run(10);
        std::string s = joined();
        ok("pop-up unmapped, orders: ours kept, a pop-up already gone left alone",
           !has(s, "release hud") && has(s, "take over") == (n != 4));
        if (n != 3)
            r.m.on_turn_visibility(OverRig::popup, 0);
        r.m.on_lost(kPanelScene, "unmapped", r.now);
        own(r, 0, 0);
        r.run(700);
        if (n == 0 || n == 4)
            bank(r, 1);
        own(r, 1, 0);
        r.run(50);
        if (n == 2)
            bank(r, 1);
        s = joined();
        ok("pop-up unmapped, orders: mapped again at once", has(s, "remap hud") && !has(s, "release hud"));
        r.run(50);
        r.m.on_shown(kPanelScene, r.now);
        if (n == 0 || n == 2 || n == 4)
            bank(r, 0);
        own(r, 2, 1);
        r.m.on_turn_visibility(OverRig::popup, 0);
        popup(r, 1, 0);
        r.run(20);
        ok("pop-up unmapped, orders: shown again", r.state() == TargetState::Shown && !r.m.hud_hidden(0));
        r.run(5000);
        ok("pop-up unmapped, orders: and stays",
           r.state() == TargetState::Shown && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
    }
    // 323 is not disabled for it after all: given way to, not waited for.
    {
        OverRig r;
        shown(r, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 2, 1);
        r.run(280);
        ok("pop-up unmapped: 0.3 s for KOMBI to disable 323", !has(joined(), "release hud"));
        r.run(40);
        ok("pop-up unmapped: then the pop-up has the HUD", has(joined(), "release hud"));
    }
    // It comes while ours is only kept, not on the HUD: not unmapped.
    for (bool callback : {true, false}) {
        OverRig r;
        shown(r, true);
        comes(r);
        r.m.on_turn_visibility(OverRig::popup, 0);
        popup(r, 1, 0);
        lock(r, true);
        r.run(1900);
        joined();
        if (callback)
            r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 2, 1);
        r.run(100);
        ok("pop-up unmapped: not while ours is only kept", !has(joined(), "take over"));
    }
    // A list or the stock roadbook, which a scene without a turn gives way to,
    // stands in the way as well: both stay.
    for (bool road : {true, false}) {
        OverRig r;
        shown(r, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 2, 1);
        if (road)
            r.m.on_slots({{0x300, 2, OverRig::road, 0, 1}}, r.now);
        else
            r.m.on_slots({{0x322, 2, 0x01000001, 0, 1}}, r.now);
        own(r, 0, 1);
        r.run(20);
        const std::string s = joined();
        ok("pop-up unmapped: not with something else in our way", !has(s, "take over") && has(s, "release hud"));
    }
    // A turn offered over the roadbook and not visible yet: the pop-up is
    // left alone, by its callback as by its row. Without a callback, over a
    // visible picture, its row is enough, before 323's or after it.
    for (int n = 0; n < 5; ++n) {
        OverRig r;
        if (n < 3) {
            r.port.keeps = true;
            r.m.want(0, true, false, false, true);
            r.owner(47, true);
            r.route(false);
            r.run(1600);
            r.m.on_shown(kPanelScene, r.now);
            r.run(30);
            ok("pop-up unmapped: an offered turn, shown and not visible",
               r.state() == TargetState::Shown && r.m.hud_hidden(0));
            joined();
        } else {
            shown(r, true);
        }
        if (n == 0 || n == 2)
            r.m.on_turn_visibility(OverRig::popup, 1);
        if (n == 2 || n == 4)
            own(r, 0, 1);
        if (n)
            popup(r, 2, 1);
        r.run(100);
        ok(n < 3 ? "pop-up unmapped: not for a turn never visible" : "pop-up unmapped: by its row alone too",
           has(joined(), "take over") == (n >= 3));
    }
    // The HMI maps it again: not a second time, the attempt over it instead.
    {
        OverRig r;
        shown(r, true);
        comes(r);
        r.m.on_turn_visibility(OverRig::popup, 0);
        lock(r, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        popup(r, 2, 1);
        r.run(700);
        own(r, 1, 0);
        r.run(50);
        const std::string s = joined();
        ok("pop-up unmapped: mapped again by the HMI: one request to unmap, then the attempt",
           s.find("take over") == s.rfind("take over") && has(s, "remap hud") && r.m.hud_hidden(0));
        r.run(3000);
        ok("pop-up unmapped: the attempt not granted: ours gives way", !r.m.requested(0) && has(joined(), "release hud"));
        r.run(15000);
        const std::string rest = joined();
        ok("pop-up unmapped: and stays away", !has(rest, "request hud") && !has(rest, "take over"));
    }
    /* 25 Dec 2026, 16:23:23, with a route: our turn stands where the roadbook
     * was. The pop-up brings the compact roadbook forward in 300; ours is
     * offered in its place again 0.25 s after 323 is back, not 1.5 s. */
    for (bool honoured : {true, false}) {
        OverRig r;
        r.port.keeps = true;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.route(false);
        r.run(1600);
        r.grant_route(0, false);
        r.m.on_slots({{0x302, 0, OverRig::nav, 0, 0}}, r.now);
        r.run(3000);
        ok("pop-up unmapped, route: our turn shown before it", r.state() == TargetState::Shown && !r.m.hud_hidden(0));
        joined();
        comes(r);
        ok("pop-up unmapped, route: asked for at its first callback", has(joined(), "take over hud 0x1000600"));
        r.m.on_slots({{0x300, 1, OverRig::road, 0, 0}, {0x300, 1, OverRig::phone, 1024, 0}, {0x301, 0}, {0x302, 0},
                      {0x321, 2, OverRig::popup, 0, 1}, {0x323, 0, kPanelScene, 0, 0}}, r.now);
        r.run(390);
        if (honoured) {
            r.m.on_turn_visibility(OverRig::popup, 0);
            popup(r, 1, 0);
            // 17:14:01.735: the bank is enabled 0.11 s after it.
            r.m.on_slots({{0x301, 1}, {0x302, 1}}, r.now);
        }
        r.m.on_turn_visibility(OverRig::road, 3);
        r.m.on_turn_visibility(OverRig::phone, 1);
        r.m.on_other_foreground(OverRig::phone, r.now);
        r.m.on_slots({{0x300, 2, OverRig::road, 0, 3}, {0x300, 2, OverRig::phone, 1024, 1}}, r.now);
        r.run(390);
        ok("pop-up unmapped, route: nothing is asked of the disabled slot", !has(joined(), "request hud"));
        own(r, 1, 0);
        r.run(200);
        ok("pop-up unmapped, route: a short quiet interval first", !has(joined(), "request hud"));
        r.run(100);
        ok("pop-up unmapped, route: then ours is offered again, transparent",
           has(joined(), "request hud") && r.m.hud_hidden(0));
    }
    // Never: the setting off, a KOMBI warning, other content in its slot,
    // ours not on the HUD.
    for (int n = 0; n < 4; ++n) {
        OverRig r;
        if (n < 3)
            shown(r, n != 0);
        if (n == 1)
            r.m.on_turn_visibility(kGuideWarning, 1);
        if (n == 2)
            r.m.on_slots({{0x321, 2, 0x01000601, 0, 1}, {0x321, 2, OverRig::popup, 0, 3}}, r.now);
        if (n == 3) {
            r.m.want(0, true, false, false, true);
            r.m.hud_instruction(0, 0, false, true, 47);
        }
        r.m.on_turn_visibility(OverRig::popup, 1);
        if (n != 2)
            r.window(1);
        r.run(500);
        static const char *const names[] = {"pop-up unmapped: not with the setting off",
                                            "pop-up unmapped: not during a KOMBI warning",
                                            "pop-up unmapped: not with other content in its slot",
                                            "pop-up unmapped: not with nothing of ours shown"};
        ok(names[n], !has(joined(), "take over"));
    }
}

static void hud_over_warning()
{
    // 0: warning before the attempt; 1: during the attempt; 2: while shown.
    for (int when = 0; when < 3; ++when) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.window(1);
        if (when == 0) {
            r.m.on_turn_visibility(kGuideWarning, 1);
            r.run(4000);
            ok("hud over warning: no attempt during a KOMBI warning", !r.m.requested(0) && !has(joined(), "request hud"));
            r.m.on_turn_visibility(kGuideWarning, 0);
            r.run(1700);
            ok("hud over warning: the attempt is still available after it", r.m.requested(0) && has(joined(), "request hud"));
            continue;
        }
        r.run(1600);
        if (when == 2) {
            r.grant_window(1, 3);
            r.run(50);
            ok("hud over warning: shown before the warning", !r.m.hud_hidden(0));
        }
        r.m.on_turn_visibility(kGuideWarning, 1);
        ok("hud over warning: hidden at once", r.m.hud_hidden(0));
        r.run(10);
        ok("hud over warning: released at once", !r.m.requested(0) && has(joined(), "release hud"));
        r.m.on_turn_visibility(kGuideWarning, 0);
        r.run(5000);
        ok("hud over warning: the warning refused the episode", !r.m.requested(0) && !has(joined(), "request hud"));
    }
}

static void hud_over_fetch_retry()
{
    OverRig r;
    r.m.want(0, true, false, false, true);
    r.owner(47, true);
    r.m.on_turn_visibility(OverRig::popup, 1);
    r.window(1);
    r.run(1600);
    joined();
    r.run(90);
    r.m.on_refused(kPanelScene, Refusal::FetchFailed, "early fetch failed", r.now);
    for (int n = 0; n < 50 && !r.m.requested(0); ++n)
        r.run(10);
    ok("hud over: an early fetch failure is retried within the same attempt",
       r.m.requested(0) && r.m.hud_hidden(0) && has(joined(), "request hud"));
    r.grant_window(1, 3);
    r.run(50);
    ok("hud over: the retried attempt can be granted", !r.m.hud_hidden(0) && r.m.hud_over_shown(0));
}

// Only explicit evidence shows the turn: map 2, a stale callback or our
// row at status 0 never count as parked or granted.
static void hud_over_explicit()
{
    for (int n = 0; n < 3; ++n) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.window(1);
        r.run(1600);
        joined();
        r.m.on_shown(kPanelScene, r.now);
        if (n == 0) {
            r.m.on_turn_visibility(OverRig::popup, 2);
            r.m.on_slots({{0x321, 2, OverRig::popup, 0, 2}, {0x323, 2, kPanelScene, 0, 1}}, r.now);
        } else if (n == 1) {
            r.m.on_slots({{0x321, 2, OverRig::popup, 0, 3}, {0x323, 2, kPanelScene, 0, 1}}, r.now);
        } else {
            r.m.on_turn_visibility(OverRig::popup, 3);
            r.m.on_slots({{0x321, 2, OverRig::popup, 0, 3}, {0x323, 0, kPanelScene, 0, 1}}, r.now);
        }
        bool visible = false;
        for (int q = 0; q < 110; ++q) {
            visible |= r.m.requested(0) && !r.m.hud_hidden(0);
            r.run(10);
        }
        static const char *const names[] = {"hud over: map 2 is not parked: never shown, released",
                                            "hud over: a parked row without its fresh callback: never shown, released",
                                            "hud over: our row at status 0 is not a grant: never shown, released"};
        ok(names[n], !visible && !r.m.requested(0) && has(joined(), "release hud"));
    }
}

// Codex review f3b38fa, probes 2/3: content in the navigation bank that
// the attempt did not latch blocks a 321/322 attempt, before the request,
// while waiting and while shown.
static void hud_over_bank()
{
    for (int n = 0; n < 6; ++n) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.window(1);
        if (n == 0)
            r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}}, r.now);
        if (n == 1)
            r.m.on_slots({{0x301, 2, 0x12000321, 0, 1}}, r.now);
        r.run(1600);
        if (n <= 1) {
            r.run(3000);
            ok(n == 0 ? "hud over bank: mapped 302 navigation blocks a 321 attempt before the request"
                      : "hud over bank: other content in 301 blocks a 321 attempt before the request",
               !r.m.requested(0) && !has(joined(), "request hud"));
            continue;
        }
        joined();
        if (n == 2) {   // during the wait
            r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}}, r.now);
            r.grant_window(1, 3);
        } else {
            r.grant_window(1, 3);
            r.run(10);
            ok("hud over bank: shown before the bank conflict", !r.m.hud_hidden(0));
            if (n == 3)
                r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}}, r.now);
            else if (n == 4)
                r.m.on_slots({{0x302, 2, 0x01000201, 0, 1}}, r.now);
            else
                r.m.on_slots({{0x301, 2, 0x12000321, 0, 3}}, r.now);
        }
        const bool hidden = r.m.hud_hidden(0);
        r.run(50);
        static const char *const names[] = {"", "", "hud over bank: 302 navigation during the wait ends the attempt",
                                            "hud over bank: 302 navigation after the grant hides and releases",
                                            "hud over bank: other content in 302 after the grant hides and releases",
                                            "hud over bank: parked content in 301 after the grant hides and releases"};
        ok(names[n], hidden && !r.m.requested(0) && !r.m.hud_over_shown(0) && has(joined(), "release hud"));
    }
}

// Codex review f3b38fa, probes 0/1: a grant arriving after a deadline
// is never shown, even when no tick ran in between.
static void hud_over_deadlines()
{
    for (int n = 0; n < 2; ++n) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.window(1);
        r.run(1600);
        joined();
        if (n == 0) {
            r.now += 2300;
            r.grant_window(1, 3);
        } else {
            r.m.on_shown(kPanelScene, r.now);
            r.run(20);
            r.now += 1100;
            r.m.on_turn_visibility(OverRig::popup, 3);
            r.m.on_slots({{0x321, 2, OverRig::popup, 0, 3}, {0x323, 2, kPanelScene, 0, 1}}, r.now);
        }
        bool visible = r.m.requested(0) && !r.m.hud_hidden(0);
        for (int q = 0; q < 6; ++q) {
            r.run(10);
            visible |= r.m.requested(0) && !r.m.hud_hidden(0);
        }
        ok(n == 0 ? "hud over deadline: a grant 2300 ms after the request is refused unseen"
                  : "hud over deadline: a grant 1100 ms after shown is refused unseen",
           !visible && !r.m.requested(0) && !r.m.hud_over_shown(0) && has(joined(), "release hud"));
    }
}

// Codex review f3b38fa, gap.cpp: time without a slot table is not absence.
static void hud_over_offline()
{
    for (int n = 0; n < 2; ++n) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.window(1);
        r.run(1600);
        r.grant_window(1, 3);
        r.run(50);
        r.m.on_slots({{0x321, 2, OverRig::popup, 0, 1}}, r.now);
        r.m.on_turn_visibility(OverRig::popup, 1);
        r.run(50);
        r.window_gone();
        r.run(30);
        r.m.on_availability(false, r.now);
        r.now += n ? 2000 : 100;
        r.m.on_availability(true, r.now);
        r.owner(47, true);
        r.m.want(0, true, false, false, true);
        r.window_gone();
        r.run(20);
        r.window(1);
        r.m.on_turn_visibility(OverRig::popup, 1);
        joined();
        r.run(1700);
        ok(n ? "hud over offline: 2 s without the display is not absence: still refused"
             : "hud over offline: 100 ms without the display: still refused",
           !r.m.requested(0) && !has(joined(), "request hud"));
    }
}

// Codex review f3b38fa, probe 5: switching off hides at once.
static void hud_over_switch_off()
{
    OverRig r;
    r.m.want(0, true, false, false, true);
    r.owner(47, true);
    r.m.on_turn_visibility(OverRig::popup, 1);
    r.window(1);
    r.run(1600);
    r.grant_window(1, 3);
    r.run(10);
    ok("hud over off: shown before", !r.m.hud_hidden(0));
    r.owner(47, false);
    ok("hud over off: switching off hides before the next tick", r.m.hud_hidden(0));
    r.run(10);
    ok("hud over off: then released", !r.m.requested(0) && has(joined(), "release hud"));
}

// Warning-class content is never taken over, in any of the slots.
static void hud_over_warning_content()
{
    const uint64_t ids[] = {kGuideWarning, 0x01000312, 0x01000311, 0x01000310};
    for (int k = 1; k <= 2; ++k)
        for (uint64_t id : ids) {
            OverRig r;
            r.m.want(0, true, false, false, true);
            r.owner(47, true);
            r.window(k, id, k == 1 ? 0 : 512);
            r.run(4000);
            ok("hud over: warning-class content in 321/322 is never taken over",
               !r.m.requested(0) && !has(joined(), "request hud"));
        }
}

/* 23 Dec, 16:33:30 drive (Codex review 6c2e43c, camera.cpp): our turn
 * held 323 on the ordinary 030 offer; the 0x600 pop-up mapped in 321;
 * KOMBI disabled and emptied 323, brought the compact roadbook forward
 * and made 323 available again 1341 ms in, with 301 and 302 still
 * disabled and empty. Modes: 0 KOMBI refuses (as on the car), 1 grant and
 * park, 2 301 disabled with content, 3 301 disabled with map 1, 4 no
 * pop-up, 5 takeover off. Times are ms from the pop-up's fetch. */
static void hud_over_drive_popup()
{
    // 6, 7 (Codex review 46ae3f5, extra.cpp modes 2/5): granted, but 301
    // turns class 512 at the confirmation or while shown.
    // 8, 9 (Codex review a1bfd53, instant.cpp / instant302.cpp mode 0):
    // an available empty 301 or 302 row with a nonzero class before the
    // window attempt never sends a request.
    for (int mode = 0; mode < 10; ++mode) {
        OverRig r;
        auto &m = r.m;
        auto &n = r.now;
        const uint64_t road = OverRig::road, phone = OverRig::phone, p = OverRig::popup;
        const bool grant = mode == 1 || mode >= 6;
        m.want(0, true, false, false, true);
        r.owner(47, mode != 5);
        m.on_other_foreground(road, n);
        m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1}, {0x301, 1}, {0x302, 1}, {0x321, 1},
                    {0x322, 1}, {0x323, 1}}, n);
        r.run(1600);
        m.on_shown(kPanelScene, n);
        m.on_turn_visibility(road, 0);
        m.on_other_unmapped(road, n);
        m.on_slots({{0x300, 0, phone, 1024, 0}, {0x300, 0, road, 0, 0}, {0x301, 0}, {0x302, 0},
                    {0x323, 2, kPanelScene, 0, 1}}, n);
        r.run(162000);
        const bool before = m.requested(0) && !m.hud_hidden(0);
        joined();
        const int64_t start = n - 543;
        int visible = 0;
        int64_t first_request = -1;
        const auto until = [&](int64_t at) {
            while (n < start + at) {
                n = std::min<int64_t>(n + 10, start + at);
                m.tick(n);
                for (const auto &c : calls)
                    if (c == "request hud" && first_request < 0)
                        first_request = n - start;
                if (n >= start + 822 && m.requested(0) && !m.hud_hidden(0))
                    ++visible;
            }
        };
        if (mode != 4) {
            m.on_other_fetched(p);
            until(578);
            m.on_slots({{0x321, 1, p, 0, 0}}, n);
            until(581);
            m.on_turn_visibility(p, 1);
            m.on_other_foreground(p, n);
        }
        until(612);
        m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, n);
        until(623);
        m.on_slots({{0x300, 1, phone, 1024, 0}, {0x300, 1, road, 0, 0}}, n);
        until(816);
        m.on_slots({{0x300, 1, phone, 1024, 0}, {0x300, 1, road, 0, 3}, {0x323, 0, kPanelScene, 0, 0}}, n);
        until(819);
        m.on_turn_visibility(road, 3);
        m.on_turn_visibility(phone, 1);
        m.on_other_foreground(phone, n);
        until(822);
        if (mode != 4)
            m.on_slots({{0x321, 2, p, 0, 1}}, n);
        until(876);
        m.on_slots({{0x300, 2, phone, 1024, 1}, {0x300, 2, road, 0, 3}}, n);
        if (mode == 2)
            m.on_slots({{0x301, 0, 0x12000321, 0, 0}}, n);
        if (mode == 3)
            m.on_slots({{0x301, 0, 0, 0, 1}}, n);
        if (mode == 8 || mode == 9)
            m.on_slots({SlotInfo{mode == 8 ? 0x301u : 0x302u, 1, 0, 512, 0}}, n);
        until(1341);
        const bool early = first_request >= 0;
        m.on_slots({{0x323, 1, kPanelScene, 0, 0}}, n);
        until(3500);
        bool shown_before_change = false, hidden_at_change = false;
        if (grant && m.requested(0)) {
            ok("hud over drive: transparent until KOMBI's evidence", visible == 0);
            m.on_shown(kPanelScene, n);
            until(3550);
            m.on_turn_visibility(phone, 3);
            m.on_turn_visibility(p, 3);
            m.on_slots({{0x300, 0, phone, 1024, 3}, {0x300, 0, road, 0, 3},
                        SlotInfo{0x301, 0, 0, mode == 6 ? 512u : 0u, 0}, {0x302, 0},
                        {0x321, 2, p, 0, 3}, {0x323, 2, kPanelScene, 0, 1}}, n);
            until(3650);
            if (mode == 7) {
                shown_before_change = m.requested(0) && !m.hud_hidden(0);
                m.on_slots({{0x301, 0, 0, 512, 0}}, n);
                hidden_at_change = m.hud_hidden(0);
                visible = 0;
            }
        }
        until(40379);
        const long reqs = (long)std::count(calls.begin(), calls.end(), "request hud");
        ok("hud over drive: shown on the ordinary offer before the pop-up", before);
        if (mode == 0) {
            ok("hud over drive: one request once 323 is back, with 301/302 disabled and empty",
               !early && first_request >= 1341 && reqs == 1);
            ok("hud over drive: KOMBI refusing: never a visible pixel, released, no repeat",
               visible == 0 && !m.requested(0) && std::string(m.hud_wait(0)) == "refused");
            // The pop-up goes (16:33:31 + 40 s), the roadbook stays.
            m.on_turn_visibility(p, 0);
            m.on_slots({{0x321, 1, p, 0, 0}}, n);
            until(40900);
            ok("hud over drive: no request within 1000 ms of the pop-up going",
               (long)std::count(calls.begin(), calls.end(), "request hud") == 1);
        } else if (mode == 1) {
            ok("hud over drive: one request, then visible on KOMBI's grant and parking",
               reqs == 1 && visible > 0 && m.requested(0) && m.hud_over_shown(0));
        } else if (mode == 6) {
            ok("hud over drive: 301 class 512 at the confirmation: never shown, released, refused",
               reqs == 1 && visible == 0 && !m.requested(0) && std::string(m.hud_wait(0)) == "refused");
        } else if (mode == 7) {
            ok("hud over drive: 301 class 512 while shown: hidden at once, released, refused",
               shown_before_change && hidden_at_change && reqs == 1 && visible == 0 && !m.requested(0) &&
               std::string(m.hud_wait(0)) == "refused");
        } else {
            static const char *const names[] = {"", "",
                                                "hud over drive: a disabled 301 with content still blocks",
                                                "hud over drive: a disabled 301 with map 1 still blocks",
                                                "hud over drive: no latched pop-up: a disabled bank still blocks",
                                                "hud over drive: takeover off: a disabled bank still blocks",
                                                "", "",
                                                "hud over drive: an available empty 301 with class 512 sends no request",
                                                "hud over drive: an available empty 302 with class 512 sends no request"};
            ok(names[mode], reqs == 0 && !m.requested(0));
        }
        joined();
    }
}

static void hud_over_unknown()
{
    for (int n = 0; n < 5; ++n) {
        OverRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, true);
        if (n == 0) {
            r.route(true);
            r.m.on_slots({{0x301, 2, 0x12000321, 0, 1}}, r.now);
        } else if (n == 1) {
            r.route(false);
            r.m.on_slots({{0x302, 2, 0x01000201, 0, 1}}, r.now);
        } else if (n == 2) {
            r.window(1, 0x01000021, 0);
        } else if (n == 3) {
            r.window(1, OverRig::popup, 1);
        } else {
            r.route(true);
            r.m.on_slots({{0x302, 2, OverRig::nav, 0, 1}, {0x302, 2, 0x01000201, 0, 3}}, r.now);
        }
        r.run(4000);
        static const char *const names[] = {"hud over: unknown content in 301 still blocks",
                                            "hud over: other content in 302 still blocks",
                                            "hud over: unknown content in 321 still blocks",
                                            "hud over: 0x600 of another class still blocks",
                                            "hud over: 302 navigation with another row still blocks"};
        ok(names[n], !r.m.requested(0) && !has(joined(), "request hud"));
    }
}

static void hud_roadbook_unmapped_neighbour()
{
    const uint64_t road = 0x01000210, phone = 0x01000211;
    for (int mapped = 0; mapped < 2; ++mapped) {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        calls.clear();
        m.on_other_foreground(road, now);
        m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1},
                    {0x301, 1}, {0x302, mapped ? 2u : 1u, 0x01000200, 0, mapped ? 1u : 0u},
                    {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        m.want(0, true, false, false, true);
        m.hud_instruction(0, 47);
        run(1600);
        const auto actions = joined();
        if (!mapped)
            ok("HUD: an unmapped stock row in 302 does not block the ordinary 030 offer",
               m.requested(0) && m.hud_hidden(0) && actions.find("request hud") != std::string::npos);
        else
            ok("HUD: a mapped stock row in 302 still blocks the 030 offer",
               !m.requested(0) && actions.find("request hud") == std::string::npos);
    }
}

static void hud_roadbook_030()
{
    const uint64_t road = 0x01000210, phone = 0x01000211;
    for (int scenario = 0; scenario < 23; ++scenario) {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        auto normal = [&]() {
            if (scenario < 13 || scenario >= 17) m.on_other_foreground(road, now);
            m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1},
                        {0x301, 1}, {0x302, 1}, {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        };
        calls.clear();
        // Restart in the middle of a route: only the initial table was
        // delivered. A release or a previous table must rule out a stale seed.
        if (scenario == 14) m.on_other_unmapped(road, now);
        if (scenario == 15) m.on_slots({{0x300, 1}}, now);
        if (scenario == 16) m.on_turn_visibility(road, 3);
        normal();
        m.want(0, true, false, false, true);
        if (scenario != 0)
            m.hud_instruction(0, 47);
        if (scenario == 1) m.on_slots({{0x300, 2, phone, 1024, 1}, {0x300, 2, road, 0, 3}}, now);
        if (scenario == 2) m.on_slots({{0x301, 2, 0x12000321, 0, 1}}, now);
        if (scenario == 3) m.on_slots({{0x300, 2, phone, 1, 3}, {0x300, 2, road, 0, 1}}, now);
        if (scenario == 4) m.on_slots({{0x101, 2, 0x01000312, 1024, 1}}, now);
        if (scenario == 5) {
            m.on_turn_visibility(0x01000314, 1);
            m.on_slots({{0x105, 2, 0x01000314, 1024, 1}}, now);
        }
        if (scenario == 6) m.on_slots({{0x321, 2, 0x01000021, 0, 1}}, now);
        if (scenario == 4 || scenario == 5) {
            // The cluster's reduced layouts: KOMBI keeps its own turn on
            // the HUD beside them, so ours is offered as well.
            run(1700);
            ok("HUD: a reduced layout on the cluster does not keep our turn off the HUD",
               m.requested(0) && m.hud_hidden(0) && has(joined(), "request hud"));
            continue;
        }
        if (scenario < 7 || (scenario >= 14 && scenario <= 16)) {
            run(3000);
            ok("HUD: ordinary client, call and foreign content cannot request over guidance",
               !m.requested(0) && joined().find("request hud") == std::string::npos);
            continue;
        }
        run(1500);
        ok("HUD: no request while 300 settles", !m.requested(0));
        run(60);
        const auto actions = joined();
        ok("HUD: one ordinary request in 323, with no pixels over 300",
           m.requested(0) && m.hud_hidden(0) && actions.find("request hud") != std::string::npos &&
           actions.find("take-over") == std::string::npos && actions.find("unmap") == std::string::npos);
        if (scenario >= 17 && scenario <= 19) {
            // 030 failed to fetch the newly published scene after 98 ms.
            // No mapping was denied. Preserve all requirements for a grant.
            for (int attempt = 0; attempt <= SlotManager::kFreshRetries; ++attempt) {
                run(90);
                m.on_refused(kPanelScene, Refusal::FetchFailed, "early fetch failed", now);
                if (scenario == 18)
                    m.on_slots({{0x321, 2, 0x01000021, 0, 1}}, now);
                run(200);
                ok("HUD: wait before retrying an early fetch", !m.requested(0) && m.hud_hidden(0));
                if (scenario == 18 || attempt == SlotManager::kFreshRetries) {
                    joined();
                    run(6500);
                    ok("HUD: a warning or exhausted retries stop all further requests",
                       !m.requested(0) && joined().find("request hud") == std::string::npos);
                    break;
                }
                for (int tick = 0; tick < 300 && !m.requested(0); ++tick)
                    run(10);
                ok("HUD: a fresh transport retry is still transparent", m.requested(0) && m.hud_hidden(0));
                if (scenario == 17) break;
            }
            if (scenario != 17) continue;
        }
        if (scenario == 7) {
            m.on_parked(kPanelScene, now);
        } else {
            m.on_shown(kPanelScene, now);
            run(70);
            ok("HUD: a shown callback alone does not permit a single turn pixel", m.hud_hidden(0));
        }
        if (scenario <= 8) {
            run(5500);
            const auto retry = joined();
            ok("HUD: staying parked or missing 323 drops the offer without a retry loop",
               !m.requested(0) && retry.find("release hud") != std::string::npos &&
               retry.find("request hud") == std::string::npos);
            m.on_other_unmapped(road, now);
            m.on_slots({{0x300, 1, phone}, {0x300, 1, road}}, now);
            m.hud_instruction(0, 0);
            m.want(0, false, false);
            run(200);
            normal();
            m.hud_instruction(0, 48);
            m.want(0, true, false);
            run(1600);
            ok("HUD: a confirmed new route can be offered again", m.requested(0) && m.hud_hidden(0));
            continue;
        }
        m.on_turn_visibility(road, 3);
        m.on_slots({{0x300, 0, phone, 1024, 3}, {0x300, 0, road, 0, 3}, {0x301, 0}, {0x302, 0}}, now);
        run(30);
        ok("HUD: a parked roadbook without the 323 row remains hidden", m.hud_hidden(0));
        if (scenario == 20) {
            m.on_slots({{0x323, 2, kPanelScene, 0, 1}, {0x323, 2, 0x01000361, 0, 3}}, now);
            run(50);
            ok("HUD: a parked card before confirmation blocks the pending offer",
               !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
        run(2200);
        ok("HUD: KOMBI grants our HUD only with both slot and visibility evidence",
           m.requested(0) && !m.hud_hidden(0) && m.status(0).state == TargetState::Shown);
        if (scenario == 9) m.on_other_foreground(phone, now);
        if (scenario == 10) {
            m.on_turn_visibility(0x01000312, 1);
            run(50);
            ok("HUD: reduced cluster lanes alone do not release our verified turn", m.requested(0) && !m.hud_hidden(0));
            m.on_slots({{0x101, 2, 0x01000312, 1024, 1}}, now);
            run(2000);
            ok("HUD: kept over a cluster-only lane layout change", m.requested(0) && !m.hud_hidden(0));
            m.on_turn_visibility(0x01000314, 1);
            m.on_slots({{0x105, 2, 0x01000314, 1024, 1}, {0x105, 2, 0x01000310, 0, 3}}, now);
            run(2000);
            ok("HUD: kept beside the cluster's seat-belt layout", m.requested(0) && !m.hud_hidden(0));
            // KOMBI wants the HUD itself: it disables 323.
            m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
            ok("HUD: a disabled 323 hides our turn at once", m.hud_hidden(0));
        }
        if (scenario == 11) {
            m.on_slots({{0x323, 2, kPanelScene, 0, 1}, {0x323, 2, 0x01000361, 0, 3}}, now);
            run(1700);
            ok("HUD: keep 323 when only the stock turn card is parked", m.requested(0) && !m.hud_hidden(0));
            m.hud_instruction(0, 48);
        }
        if (scenario >= 21) {
            m.on_turn_visibility(0x01000312, 1);
            m.on_slots({{0x101, 2, 0x01000312, 1024, 1}}, now);
            run(50);
        }
        if (scenario == 12 || scenario == 13 || scenario == 17 || scenario >= 21) {
            m.on_other_foreground(road, now);
            run(100);
            ok("HUD: transient roadbook hides pixels without surrendering 323", m.requested(0) && m.hud_hidden(0));
            if (scenario == 12 || scenario == 21) {
                m.on_turn_visibility(road, 3);
                run(1500);
                ok("HUD: a parked repeat resumes without release or request", m.requested(0) && !m.hud_hidden(0) &&
                   !has(joined(), "release hud"));
                m.on_slots({{0x323, 2, kPanelScene, 0, 1}, {0x323, 2, 0x01000362, 0, 3}}, now);
            } else if (scenario == 22) {
                m.on_turn_visibility(0x01000314, 1);
                run(150);
            } else if (scenario == 13) {
                m.on_other_foreground(road, now);
                run(150);
            } else {
                m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1}}, now);
            }
        }
        run(10);
        ok("HUD: release on conflict, warning, owner change, timeout or active roadbook",
           !m.requested(0) && joined().find("release hud") != std::string::npos);
    }
}

// Drive journal 2026-12-23 16:33:30.612: KOMBI set slot 0x323 to status 0
// while our row still counted as mapped; the client released 6 ms later.
// A disabled HUD slot revokes our layer at once, in the ordinary offer
// (hud_normal) and over stock content alike. Other targets, and the
// ordinary flow without it, are unchanged.
static void hud_slot_disabled()
{
    const uint64_t road = 0x01000210, phone = 0x01000211;
    for (int over = 0; over < 2; ++over) {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        TargetSpec guide;
        guide.name = "guide"; guide.slot = kGuideSlot; guide.scene_id = kGuideScene;
        guide.width = 800; guide.height = 480;
        m.add(guide);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        calls.clear();
        m.on_other_foreground(road, now);
        m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1},
                    {0x301, 1}, {0x302, 1}, {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        m.want(0, true, false, false, true);
        m.hud_instruction(0, 47, over != 0, over != 0);
        run(1600);
        ok("hud 323 disabled: the ordinary offer as before", m.requested(0) && m.hud_hidden(0));
        m.on_shown(kPanelScene, now);
        m.on_turn_visibility(road, 3);
        m.on_slots({{0x300, 0, phone, 1024, 3}, {0x300, 0, road, 0, 3}, {0x301, 0}, {0x302, 0}}, now);
        m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
        run(2200);
        ok("hud 323 disabled: shown before", m.requested(0) && !m.hud_hidden(0) &&
                                             m.status(0).state == TargetState::Shown);
        logged();
        // Status 0 with our row still mapped: hidden in the same report,
        // before any tick and before the client releases.
        m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
        ok("hud 323 disabled: revoked at once, our row still mapped", m.hud_hidden(0) && m.hud_slot_revoked(0));
        ok("hud 323 disabled: logged", has(logged(), "slot 0x323 disabled (status 0, was 2): revoked"));
        ok("hud 323 disabled: another target is not affected", !m.hud_slot_revoked(1) && !m.hud_hidden(1));
        run(10);
        ok("hud 323 disabled: stays hidden while disabled", m.hud_hidden(0));
        m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
        ok("hud 323 disabled: enabled again: revoked until a tick sees it", m.hud_slot_revoked(0) && m.hud_hidden(0));
        run(10);
        ok("hud 323 disabled: a tick with our row mapped again ends it", !m.hud_slot_revoked(0) && !m.hud_hidden(0));
        // One drain: disabled with our row mapped, then enabled with it
        // unmapped, before any tick. Never shown in between.
        logged();
        m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
        m.on_slots({{0x323, 1, kPanelScene, 0, 0}}, now);
        ok("hud 323 disabled: 0 then 1 in one drain stays hidden", m.hud_hidden(0) && m.hud_slot_revoked(0));
        run(10);
        ok("hud 323 disabled: and after the tick, with our row unmapped", m.hud_hidden(0) && m.hud_slot_revoked(0));
        ok("hud 323 disabled: the batched revoke was logged", has(logged(), "slot 0x323 disabled (status 0, was 2)"));
    }
}

// 26 Dec 2026, 17:38:08 to 17:49:54: KOMBI changes its layout. 323 is
// reported disabled, 300 (which our scene had disabled) only a moment later,
// and our scene is unmapped 25 to 51 ms after that report, with ticks in
// between. 1.8 s dark when it was released, 0.8 s when kept.
static void hud_layout_lock_030()
{
    const uint64_t road = 0x01000210, popup = 0x01000600;
    // 0: unmapped by the lock; 1: 323 back without an unmap; 2: neither;
    // 3: a pop-up comes meanwhile; 4: a roadbook does; 5: the display does
    // not keep the fetch; 6: not wanted meanwhile; 7: 323 and the bank
    // enabled again, our row gone, no unmap reported; 8: the same, but the
    // bank stays and our row still mapped behind 323 disabled; 9: 323
    // enabled and disabled over and over between ticks; 10 to 12: stock
    // content in the bank, 300 still disabled or, 12 and 13, enabled, 13 with
    // our own row back before any tick; 14 to 17: 7, 9, 12 and 13 with the
    // owner of an instruction, as the car's HUD has.
    for (int k = 0; k < 18; ++k) {
        const int owned[] = {7, 9, 12, 13}, n = k < 14 ? k : owned[k - 14];
        FakePort port;
        FakeScenes scenes;
        port.keeps = n != 5;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        calls.clear();
        const auto bank = [&](uint32_t status) {
            m.on_slots({{0x300, status}, {0x301, status}, {0x302, status}}, now);
        };
        bank(1);
        m.on_slots({{0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        m.want(0, true, false, false, true);
        if (k >= 14)
            m.hud_instruction(0, 47, true, true);
        run(2500);
        m.on_shown(kPanelScene, now);
        bank(0);
        m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
        run(3000);
        ok("layout lock: shown before", m.requested(0) && !m.hud_hidden(0) && m.status(0).state == TargetState::Shown);
        joined();
        m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
        ok("layout lock: hidden at once", m.hud_hidden(0));
        run(20);
        const std::string sent = joined();
        ok("layout lock: still asked for, nothing sent, a timer running", m.requested(0) && m.hud_hidden(0) &&
           sent.find("hud") == std::string::npos && m.wake_in_ms(now) >= 0 && m.wake_in_ms(now) <= SlotManager::kHudLockMs);
        if (n == 3) {
            m.on_slots({{0x321, 2, popup, 0, 1}}, now);
            run(10);
            ok("layout lock: a pop-up releases at once", !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        if (n == 4) {
            m.on_other_foreground(road, now);
            run(10);
            ok("layout lock: a stock roadbook releases at once", !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        if (n == 7 || n == 8) {
            run(200);
            bank(1);
            if (n == 7)
                m.on_slots({{0x323, 1, 0, 0, 0}}, now);
            run(740);
            ok("layout lock: no unmap, no row of ours: still hidden, a timer running", m.requested(0) && m.hud_hidden(0) &&
               m.wake_in_ms(now) >= 0 && m.wake_in_ms(now) <= SlotManager::kHudConfirmMs);
            joined();
            run(40);
            ok("layout lock: released after a second", !m.requested(0) && has(joined(), "release hud"));
            if (n == 8)
                continue;
            run(2700);
            ok("layout lock: asked for again", m.requested(0) && has(joined(), "request hud"));
            m.on_shown(kPanelScene, now);
            run(1900);
            ok("layout lock: a grant's time for our row", m.requested(0) && m.hud_hidden(0));
            run(200);
            ok("layout lock: released when it does not come", !m.requested(0) && has(joined(), "release hud"));
            run(4500);
            ok("layout lock: and not asked for at once", !m.requested(0) && !has(joined(), "request hud"));
            run(2500);
            ok("layout lock: but later", m.requested(0));
            m.on_shown(kPanelScene, now);
            bank(0);
            m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
            run(20);
            ok("layout lock: shown once our row is there", m.requested(0) && !m.hud_hidden(0));
            continue;
        }
        if (n == 9) {
            for (int j = 0; j < 27; ++j) {
                m.on_slots({{0x323, 1, 0, 0, 0}}, now);
                m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
                run(10);
            }
            ok("layout lock: flapping: still waits", m.requested(0) && m.hud_hidden(0));
            m.on_slots({{0x323, 1, 0, 0, 0}}, now);
            m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
            run(20);
            ok("layout lock: flapping: from the first report on", !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        if (n >= 10) {
            if (n >= 12)
                m.on_slots({{0x300, 1}, {0x301, 1}}, now);
            m.on_slots({{n == 10 ? 0x301u : 0x302u, 2, n == 10 ? road : 0x01000200, 0, 1}}, now);
            if (n >= 12)
                m.on_slots({{0x323, n == 12 ? 0u : 2u, kPanelScene, 0, 1}}, now);
            ok("layout lock: beside stock content no pixel", m.hud_hidden(0));
            run(10);
            ok("layout lock: stock content in the bank releases at once", !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        if (n == 6) {
            m.want(0, false, false);
            run(10);
            ok("layout lock: hidden when not wanted any more", m.hud_hidden(0) || !m.requested(0));
            continue;
        }
        if (n == 2) {
            run(260);
            ok("layout lock: waits less than 0.3 s", m.requested(0) && m.hud_hidden(0));
            run(40);
            ok("layout lock: then released as before", !m.requested(0) && has(joined(), "release hud"));
            continue;
        }
        bank(1);
        if (n == 1) {
            m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
            bank(0);
            run(10);
            ok("layout lock: back without an unmap: shown again", m.requested(0) && !m.hud_hidden(0) && joined().empty());
            continue;
        }
        m.on_lost(kPanelScene, "unmapped", now);
        m.on_slots({{0x323, 0, kPanelScene, 0, 0}}, now);
        run(650);
        const std::string locked = joined();
        ok("layout lock: hidden while locked", m.hud_hidden(0));
        if (n == 5) {
            ok("layout lock: a fetch not kept is asked for anew", !has(locked, "remap hud"));
            continue;
        }
        ok("layout lock: kept fetched", has(locked, "keep hud") && !has(locked, "release hud") && !has(locked, "remap hud"));
        m.on_slots({{0x323, 1, kPanelScene, 0, 0}}, now);
        run(20);
        ok("layout lock: mapped again as soon as 323 is back", has(joined(), "remap hud") && m.hud_hidden(0));
        m.on_shown(kPanelScene, now);
        bank(0);
        m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now);
        run(20);
        ok("layout lock: shown again", m.requested(0) && !m.hud_hidden(0) && m.status(0).state == TargetState::Shown);
    }
}

// 030 after a shared pop-up. The compact navigation layout can be the
// surviving foreground, or briefly coexist with an older 210 callback.
static void hud_compact_030()
{
    const uint64_t road = 0x01000210, phone = 0x01000211;
    for (int n = 0; n < 12; ++n) {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        calls.clear();
        m.want(0, true, false, false, true);
        m.hud_instruction(0, n == 0 ? 0 : 47, n != 1);
        if (n == 2 || n == 3 || n == 4) m.on_other_foreground(road, now);
        if (n == 4) m.on_turn_visibility(road, 3);
        if (n != 5) m.on_other_foreground(phone, now);
        m.on_slots({{0x300, 2, road, 0, 3}, {0x300, 2, phone, 1024, 1},
                    {0x301, 1}, {0x302, 1}, {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        if (n == 6) m.on_turn_visibility(phone, 3);
        if (n == 7) m.on_slots({{0x300, 2, phone, 0, 1}, {0x300, 2, road, 0, 3}}, now);
        if (n <= 2 || n == 6 || n == 7) {
            run(3000);
            ok("compact: no stale, ambiguous, missing turn or Maps-only offer", !m.requested(0) && !has(joined(), "request hud"));
            continue;
        }
        if (n == 3) {
            run(2500);
            ok("compact: wait for old foreground to park", !m.requested(0));
            m.on_turn_visibility(road, 3);
        }
        if (n == 8) {
            m.on_slots({{0x321, 2, 0x01000600, 0, 1}}, now);
            run(2400);
            ok("compact: shared popup is never assumed to be a camera", !m.requested(0) &&
               std::string(m.hud_window()) == "popup600");
            m.on_slots({{0x321, 1}, {0x322, 2, 0x01000251, 512, 1}}, now);
            run(2400);
            ok("compact: media list retains priority", !m.requested(0) && std::string(m.hud_window()) == "list251");
            m.on_slots({{0x321, 2, 0x01000600, 0, 1}}, now);
            ok("compact: simultaneous windows ambiguous", std::string(m.hud_window()) == "other");
            m.on_slots({{0x321, 1}, {0x322, 1}}, now);
        }
        run(1500);
        ok("compact: settle first", !m.requested(0));
        run(60);
        const auto actions = joined();
        ok("compact: ordinary BRM request only", m.requested(0) && m.hud_hidden(0) &&
           has(actions, "request hud") && !has(actions, "take-over") && !has(actions, "unmap"));
        m.on_shown(kPanelScene, now);
        run(50);
        ok("compact: still transparent after callback", m.hud_hidden(0));
        if (n == 9) {
            run(5000);
            ok("compact: refusal never loops", !m.requested(0) && !has(joined(), "request hud"));
            continue;
        }
        if (n == 10) m.on_other_unmapped(phone, now);
        else m.on_turn_visibility(phone, 3);
        m.on_slots({{0x300, 0, phone, 1024, 3}, {0x300, 0, road, 0, 3}, {0x301, 0}, {0x302, 0},
                    {0x323, 2, kPanelScene, 0, 1}}, now);
        run(2000);
        ok("compact: confirmed grant and parked stock", m.requested(0) && !m.hud_hidden(0));
        if (n == 11) {
            m.on_turn_visibility(0x01000314, 1);
            m.on_slots({{0x105, 2, 0x01000314, 1024, 1}}, now);
            run(500);
            ok("compact: kept beside the cluster's seat-belt layout", m.requested(0) && !m.hud_hidden(0));
            m.on_slots({{0x323, 0, kPanelScene, 0, 1}}, now);
        }
        else if (n == 10) m.on_other_foreground(road, now);
        else if (n == 8) m.on_slots({{0x321, 2, 0x01000600, 0, 1}}, now);
        else m.hud_instruction(0, 0);
        run(10);
        ok("compact: immediate release on a disabled 323, conflict or withdrawal", !m.requested(0));
    }
}

// High3 drive, 19:14:46 to 19:22:05 UTC. The compact layout was moved
// behind the ordinary roadbook without ever receiving an unmap first.
static void hud_after_popup_030()
{
    const uint64_t road = 0x01000210, phone = 0x01000211, popup = 0x01000600;
    for (bool table_first : {false, true}) {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        const auto normal = [&]() {
            m.on_slots({{0x300, 2, phone, 1024, 3}, {0x300, 2, road, 0, 1},
                        {0x301, 1}, {0x302, 1}, {0x321, 1}, {0x322, 1}, {0x323, 1}}, now);
        };
        calls.clear();
        m.want(0, true, false, false, true);
        m.hud_instruction(0, 47);
        m.on_other_foreground(road, now);
        normal();
        run(1700);
        const auto grant = [&]() {
            m.on_shown(kPanelScene, now);
            m.on_other_unmapped(road, now);
            m.on_slots({{0x300, 0, phone, 1024, 0}, {0x300, 0, road}, {0x301, 0}, {0x302, 0},
                        {0x323, 2, kPanelScene, 0, 1}}, now);
            run(100);
        };
        ok("HUD popup replay: first instruction offered", m.requested(0));
        grant();
        ok("HUD popup replay: first instruction visible",
           m.requested(0) && !m.hud_hidden(0) && m.status(0).state == TargetState::Shown);
        // The popup disables 323 before its own foreground row arrives.
        m.on_slots({{0x323, 0, kPanelScene, 0, 1}, {0x321, 1, popup},
                    {0x300, 1, phone, 1024, 0}, {0x300, 1, road}}, now);
        run(80);
        ok("HUD popup replay: yield immediately", !m.requested(0));
        m.on_turn_visibility(road, 3);
        m.on_turn_visibility(phone, 1);
        m.on_other_foreground(phone, now);
        m.on_slots({{0x300, 2, phone, 1024, 1}, {0x300, 2, road, 0, 3},
                    {0x321, 2, popup, 0, 1}, {0x323, 1, kPanelScene}}, now);
        joined();
        run(9000);
        m.hud_instruction(0, 0);
        m.want(0, false, false);
        run(1500);
        m.hud_instruction(0, 48);
        m.want(0, true, false, false, true);
        run(14000);
        ok("HUD popup replay: never request during 321", !m.requested(0) && !has(joined(), "request hud"));
        ok("HUD popup replay: report 321 before the phone roadbook", std::string(m.hud_wait(0)) == "popup");
        m.on_slots({{0x321, 1, popup}, {0x302, 1}, {0x301, 1}}, now);
        if (table_first) {
            m.on_other_foreground(road, now);
            normal();
        } else {
            m.on_turn_visibility(phone, 3);
            m.on_slots({{0x300, 1, phone, 1024, 3}, {0x300, 1, road, 0, 3}}, now);
        }
        run(3000);
        ok("HUD popup replay: one observation cannot retire a foreground phone",
           !m.requested(0) && !has(joined(), "request hud"));
        if (table_first)
            m.on_turn_visibility(phone, 3);
        else {
            m.on_other_foreground(road, now);
            normal();
        }
        run(1500);
        ok("HUD popup replay: full quiet period after the last confirmation", !m.requested(0));
        run(100);
        const auto actions = joined();
        ok("HUD popup replay: reoffer through normal arbitration after 211 goes 1 to 3",
           m.requested(0) && m.hud_hidden(0) && has(actions, "request hud") &&
           !has(actions, "take-over") && !has(actions, "unmap"));
        grant();
        run(6000);
        ok("HUD popup replay: back on 323 with no re-request loop",
           m.requested(0) && !m.hud_hidden(0) && !has(joined(), "request hud"));
        m.on_other_foreground(phone, now);
        run(10);
        ok("HUD popup replay: the next foreground phone still revokes", !m.requested(0));
    }
}

/* The drive of 25 Dec 2026 (17:04-17:12 UTC, HUD 0.6.9, renderer 0.11.15):
 * what kept the HUD dark, row by row as KOMBI reported it. */
struct DriveRig : OverRig {
    void bank(unsigned status, bool rows = false)
    {
        m.on_slots({{0x300, status, rows ? road : 0}, {0x301, status}, {0x302, status}}, now);
    }
    void own(unsigned status, unsigned map) { m.on_slots({{0x323, status, kPanelScene, 0, map}}, now); }
    void free() { bank(1); m.on_slots({{0x321, 1}, {0x322, 1}, {0x323, 1}}, now); }
    bool asked() { return has(joined(), "request hud"); }
};

// Codex on da4277b5: the row enabled but never mapped is no grant either.
static void hud_bank_never_mapped()
{
    for (int kind = 0; kind < 3; ++kind) {
        DriveRig r;
        r.m.want(0, true, false, false, true);
        r.free();
        r.bank(0);
        int asked = 0, late = 0;
        for (int at = 0; at < 120000; at += 10) {
            const bool was = r.m.requested(0);
            r.run(10);
            if (!was && r.m.requested(0)) {
                asked++;
                late += at >= 60000;
                r.m.on_shown(kPanelScene, r.now);
                r.own(kind == 0 ? 2 : kind == 1 ? 0 : 1, 0);
            }
            if (was && !r.m.requested(0))
                r.own(1, 0);
        }
        ok("drive bank: enabled but never mapped: few requests, further and further apart", asked >= 2 && asked <= 6 && late <= 2);
    }
}

// Only the two reduced layouts the drives showed leave the HUD alone.
static void hud_unknown_cluster_warning()
{
    struct Case { uint64_t slot, content; unsigned klass; int kind; };
    for (const Case &c : {Case{0x105, 0x01000314, 0, 0}, Case{0x103, 0x01000314, 1024, 0}, Case{0x101, 0x01000312, 0, 0},
                          Case{0x105, 0x01000314, 1024, 1}, Case{0x101, 0x01000312, 1024, 1}, Case{0, 0x01000314, 0, 2},
                          Case{0x105, 0x01000314, 1024, 3},
                          Case{0x105, 0x01000314, 1024, 4}, Case{0x105, 0x01000314, 1024, 5}}) {
        DriveRig r;
        r.m.want(0, true, false, false, true);
        r.free();
        r.run(1600);
        r.m.hud_instruction(0, 47);
        r.run(2200);
        r.m.on_shown(kPanelScene, r.now);
        r.own(2, 1);
        r.run(1500);
        ok("cluster warning: our turn is up", r.m.requested(0) && !r.m.hud_hidden(0));
        if (c.kind >= 2) {
            // 4, 5: its row from before, parked or unmapped, proves nothing.
            if (c.kind >= 4)
                r.m.on_slots({{c.slot, 2, c.content, c.klass, c.kind == 4 ? 3u : 0u}}, r.now);
            r.m.on_turn_visibility(c.content, 1);
            r.run(600);
            ok("cluster warning: a callback hides our turn and waits for its row", r.m.requested(0) && r.m.hud_hidden(0));
            if (c.kind == 3)
                r.m.on_slots({{c.slot, 2, c.content, c.klass, 1}}, r.now);
            r.run(600);
            if (c.kind != 3)
                ok("cluster warning: no row to name it: hidden and released", r.m.hud_hidden(0) && !r.m.requested(0));
            else
                ok("cluster warning: the known layout, its row late: kept", r.m.requested(0) && !r.m.hud_hidden(0));
            continue;
        }
        r.m.on_slots({{c.slot, 2, c.content, c.klass, 1}}, r.now);
        ok("cluster warning: only an unknown one hides our turn at once", r.m.hud_hidden(0) == (c.kind == 0));
        r.run(1500);
        ok("cluster warning: and releases the HUD", r.m.requested(0) == (c.kind == 1));
    }
}

static void hud_drive_bank_left_disabled()
{
    // 17:04:23: mapped, the bank disabled, 323's row not there in 250 ms;
    // released, and KOMBI never enabled the bank again until 17:09:06.
    for (int kind = 0; kind < 3; ++kind) {
        DriveRig r;
        r.m.want(0, true, false, false, true);
        r.free();
        r.run(1600);
        ok("drive bank: asked for", r.m.requested(0) && r.asked());
        r.m.on_shown(kPanelScene, r.now);
        r.own(1, 0);
        r.bank(0);
        r.run(600);
        if (kind == 0) {
            ok("drive bank: 600 ms without 323's row is not a refusal", r.m.requested(0));
            r.own(2, 1);
            r.run(3000);
            ok("drive bank: granted late, kept", r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
            continue;
        }
        r.run(450);
        ok("drive bank: released after a second", !r.m.requested(0) && has(joined(), "release hud"));
        r.own(1, 0);
        if (kind == 2) {
            // Something of BMW's in the bank or beside it: never.
            r.m.on_slots({{0x300, 0, OverRig::road, 0, 3}}, r.now);
            r.run(60000);
            ok("drive bank: a parked roadbook in the disabled bank still blocks", !r.asked());
            r.m.on_slots({{0x300, 0}, {0x322, 2, OverRig::list, 512, 1}}, r.now);
            r.run(60000);
            ok("drive bank: a list still blocks", !r.asked());
            continue;
        }
        r.run(4000);
        ok("drive bank: not at once", !r.asked());
        for (int n = 0; n < 900 && !r.m.requested(0); ++n)
            r.run(10);
        ok("drive bank: asked for again though the bank stays disabled", r.m.requested(0) && r.asked());
        r.m.on_shown(kPanelScene, r.now);
        r.run(50);
        r.own(2, 1);
        r.run(20000);
        ok("drive bank: and kept", r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
        r.m.on_slots({{0x321, 2, OverRig::popup, 0, 1}}, r.now);
        r.run(10);
        ok("drive bank: a pop-up still takes it", !r.m.requested(0));
    }
    // KOMBI never grants: the requests thin out.
    DriveRig r;
    r.m.want(0, true, false, false, true);
    r.free();
    int asked = 0, late = 0;
    for (int64_t t = 0; t < 600000; t += 10) {
        const bool was = r.m.requested(0);
        r.run(10);
        if (r.m.requested(0) && !was) {
            asked++;
            late += t > 300000;
            r.m.on_shown(kPanelScene, r.now);
            r.own(1, 0);
            r.bank(0);
        }
    }
    ok("drive bank: never granted: few requests, further and further apart", asked >= 6 && asked <= 12 && late <= 5);
}

static void hud_drive_popup_row_late()
{
    // 17:09:52: KOMBI disabled 321, unmapped the pop-up's content 33 ms
    // later and granted 323 after 84 ms; 321's row said map 1 for 600 ms.
    DriveRig r;
    r.m.want(0, true, false, false, true);
    r.owner(47, true);
    r.m.on_other_foreground(OverRig::phone, r.now);
    r.m.on_turn_visibility(OverRig::popup, 1);
    r.m.on_slots({{0x300, 2, OverRig::phone, 1024, 1}, {0x300, 2, OverRig::road, 0, 3}, {0x301, 0}, {0x302, 0},
                  {0x321, 2, OverRig::popup, 0, 1}, {0x322, 1}, {0x323, 1}}, r.now);
    r.run(1600);
    ok("drive pop-up: one transparent request", r.m.requested(0) && r.m.hud_hidden(0) && r.asked());
    r.m.on_shown(kPanelScene, r.now);
    r.m.on_slots({{0x301, 0}, {0x302, 0}, {0x321, 0, OverRig::popup, 0, 1}, {0x300, 0, OverRig::road, 0, 0}, {0x300, 0, OverRig::phone, 1024, 1}}, r.now);
    r.run(30);
    ok("drive pop-up: transparent while it may still show", r.m.hud_hidden(0));
    r.m.on_turn_visibility(OverRig::popup, 0);
    r.m.on_other_unmapped(OverRig::phone, r.now);
    r.m.on_slots({{0x300, 0, OverRig::phone, 1024, 0}, {0x300, 0, OverRig::road, 0, 0}}, r.now);
    r.run(20);
    ok("drive pop-up: still, without 323's row", r.m.hud_hidden(0));
    r.own(2, 1);
    r.run(20);
    ok("drive pop-up: shown once 323 is granted, the row of 321 still behind", r.m.requested(0) && !r.m.hud_hidden(0));
    r.run(500);
    r.m.on_slots({{0x321, 0, OverRig::popup}}, r.now);
    r.run(2000);
    ok("drive pop-up: kept", r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
}

static void hud_drive_cluster_layout()
{
    // 17:12:09.412: the reduced lane strip came on the cluster (the
    // seat-belt reminder of a restart), no route: 27 s without the HUD.
    DriveRig r;
    r.m.want(0, true, false, false, true);
    r.free();
    r.run(1600);
    r.m.on_shown(kPanelScene, r.now);
    r.bank(0);
    r.own(2, 1);
    r.run(2700);
    joined();
    r.m.on_turn_visibility(0x01000312, 1);
    r.m.on_slots({{0x101, 2, 0x01000311, 0, 3}, {0x101, 2, 0x01000312, 1024, 1}}, r.now);
    r.run(20000);
    ok("drive cluster layout: the HUD stays, 323 granted all along",
       r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
    r.own(0, 1);
    ok("drive cluster layout: KOMBI's own word on 323 counts at once", r.m.hud_hidden(0));
}

static void hud_drive_route_over()
{
    // 17:11:40: the HMI unmapped the turn box and the roadbook; our turn
    // went at 17:11:42.166, and with it the whole HUD for 1852 ms.
    for (int kind = 0; kind < 4; ++kind) {
        DriveRig r;
        r.m.want(0, true, false, false, true);
        r.owner(47, false);
        r.m.on_slots({{0x105, 2, 0x01000310, 0, 3}, {0x105, 2, 0x01000314, 1024, 3}}, r.now);
        r.route(false);
        r.m.on_slots({{0x302, 1}}, r.now);
        r.run(1600);
        r.m.on_shown(kPanelScene, r.now);
        r.m.on_other_unmapped(OverRig::road, r.now);
        r.m.on_slots({{0x300, 0, OverRig::phone, 1024, 0}, {0x300, 0, OverRig::road, 0, 0}, {0x301, 0}, {0x302, 0}}, r.now);
        r.own(2, 1);
        r.run(5000);
        ok("drive route over: our turn shown", r.m.requested(0) && !r.m.hud_hidden(0));
        joined();
        if (kind != 1)
            r.m.on_slots({{0x105, 2, 0x01000314, 1024, 0}, {0x105, 2, 0x01000310, 0, 0}}, r.now);
        if (kind == 2)
            r.m.on_slots({{0x300, 0, OverRig::phone, 1024, 0}, {0x300, 0, OverRig::road, 0, 3}}, r.now);
        r.run(1900);
        r.owner(0, false);
        r.run(1000);
        if (kind == 1 || kind == 2) {
            ok(kind == 1 ? "drive route over: BMW still guides on the cluster: 323 handed back"
                         : "drive route over: a parked roadbook on the HUD: 323 handed back",
               has(joined(), "release hud"));
            continue;
        }
        ok("drive route over: the scene stays without a gap",
           r.m.requested(0) && !r.m.hud_hidden(0) && !has(joined(), "release hud"));
        if (kind == 0) {
            r.m.on_other_foreground(OverRig::road, r.now);
            r.run(10);
            ok("drive route over: BMW's next roadbook takes the HUD at once", !r.m.requested(0));
        } else {
            r.owner(48, false);
            r.run(3000);
            ok("drive route over: a new turn of ours joins the scene", r.m.requested(0) && !r.m.hud_hidden(0) &&
                                                                       !has(joined(), "release hud"));
        }
    }
}

static void hud_high3_interlock()
{
    const uint64_t road = 0x01000210, phone = 0x01000211;
    // On 23 Dec the inactive roadbook ID remained in 302 after guidance.
    for (int scenario = 0; scenario < 4; ++scenario) {
        const bool late = scenario & 1;
        const uint64_t retained = scenario >= 2 ? 0x01000200 : 0;
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = 0x323; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x300, 0x321, 0x322};
        m.add(hud);
        int64_t now = 100000;
        const auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        const auto empty = [&](unsigned s) {
            m.on_slots({{0x302, s, retained}, {0x301, s}, {0x300, s, phone, 1024, 0}, {0x300, s, road}}, now);
        };
        const auto own = [&]() { m.on_slots({{0x323, 2, kPanelScene, 0, 1}}, now); };
        const auto clear = [&]() {
            empty(1);
            m.on_slots({{0x321, 1}, {0x322, 1}, {0x323, 1, kPanelScene}}, now);
        };
        const auto released = [&]() { return joined().find("release hud") != std::string::npos; };
        const auto requested = [&]() { return joined().find("request hud") != std::string::npos; };
        calls.clear();
        m.want(0, true, false, false, false);
        clear();
        empty(0);
        run(3000);
        ok("HUD disabled navigation slots before a request remain blocked", !requested());
        clear();
        run(1600);
        ok("HUD asks after the quiet interval", requested());
        m.on_shown(kPanelScene, now);
        run(10);
        m.on_slots({{0x302, 0, retained}}, now);
        m.on_slots({{0x301, 0}}, now);
        run(20);
        m.on_slots({{0x300, 0, phone, 1024, 0}, {0x300, 0, road}}, now);
        if (late) run(60);
        own();
        run(5000);
        const std::string feedback = joined();
        ok(late ? "HUD keeps marker with a delayed 323 row" : "HUD keeps marker with an immediate 323 row",
           m.status(0).state == TargetState::Shown && feedback.find("release hud") == std::string::npos &&
           feedback.find("request hud") == std::string::npos);
        if (retained) {
            m.on_slots({{0x302, 0, retained, late ? 1u : 0u, late ? 0u : 1u}}, now);
            run(10);
            ok("HUD rejects a mapped or different-class 302 entry", released());
            continue;
        }
        if (late)
            m.on_other_foreground(road, now);
        else
            m.on_slots({{0x322, 2, 0x01000021, 0, 1}}, now);
        run(10);
        ok("HUD still yields immediately to a roadbook callback or list", released());
        m.on_other_unmapped(road, now);
        clear();
        run(1450);
        ok("HUD still waits out the entire quiet interval", !requested());
        run(200);
        ok("HUD recovers after the actual interruption", requested());
        m.on_shown(kPanelScene, now);
        empty(0);
        own();
        run(1000);
        ok("HUD interlock can follow a fresh request", !released());
        if (late)
            m.on_slots({{0x300, 0, phone, 1024, 3}}, now);
        else
            m.on_slots({{0x321, 0}}, now);
        run(10);
        ok("HUD never ignores parked phone guidance or a disabled popup slot", released());
        clear();
        run(1700);
        m.on_shown(kPanelScene, now);
        m.on_slots({{0x300, 0, road}}, now);
        own();
        run(10);
        ok("HUD a lone disabled 300 is not the High3 interlock", released());
        clear();
        run(1700);
        m.on_shown(kPanelScene, now);
        empty(0);
        run(900);
        ok("HUD waits a second for the own slot's row", !released());
        run(150);
        ok("HUD requires confirmation from the own slot after the callback", released());
        clear();
        run(4500);
        ok("HUD missing 323 cannot start another release loop on the next free table", !requested());
        m.want(0, false, false);
        run(200);
        m.want(0, true, false);
        run(1650);
        ok("HUD a new client can request after a missing 323", requested());
    }
}

int main()
{
    incident_lines();
    refcount_and_linger();
    timeout_and_ladder();
    stock_yield();
    stock_contend();
    foreign_always_yields();
    idle_precheck();
    busy_refusal_unknown_holder();
    availability();
    display_gone_callback();
    shared_scene_id();
    request_gap();
    lost_while_lingering();
    scene_failure();
    ladder_rechecks_the_table();
    lost_to_our_own_id();
    lock_is_not_evidence();
    slot_comes_back();
    multi_row_holder();
    parked_then_shown();
    hidden_slot();
    take_over();
    lock_then_take_overs();
    brief_shows_back_off();
    take_overs_restart_when_shown();
    not_mapped_map_after_lock();
    not_mapped_panel_and_hud();
    no_request_while_locked();
    fallback_and_lock();
    wake();
    warm_scenes();
    shared_scene_in_use();
    fresh_retry_cleared();
    release_confirmation();
    fresh_fetch_failed();
    removal_retry();
    rendering();
    quiet_console();
    guide_warm();
    guide_parked_warning();
    guide_quick_restart();
    guide_030_late_table();
    lane_prefetch_030();
    guide_foreground_refresh();
    guide_follows_the_map();
    map_gives_way_to_assisted_driving_view();
    table_in_status();
    guide_queue_order();
    guide_never_verified_out();
    guide_live_route();
    guide_yields();
    guide_not_mapped();
    guide_door_lock();
    guide_take_over_settle();
    guide_gives_up();
    guide_warning_cycles();
    guide_box_contention();
    guide_slot_disabled();
    guide_drops();
    guide_gives_up_twice();
    guide_no_flapping();
    guide_auto_slot();
    guide_box_comes_and_goes();
    hud_drops();
    panel_hud_map_together();
    panel_falls_back_on_refusal();
    panel_keeps_its_id_through_drops();
    panel_yields_to_speech_dialog();
    keep_group_lock();
    keep_door_lock();
    keep_take_over_after_lock();
    keep_falls_back();
    keep_limits();
    keep_flapping();
    keep_panel_and_hud();
    keep_guide();
    stalled_fetches();
    failed_fetches();
    boot_hold();
    preload_load_and_map();
    preload_untouched();
    preload_dropped();
    preload_shared_scene();
    preload_lock();
    shared_id_ladder_no_preload();
    preload_popup();
    preload_unmap_table();
    preload_stalls_no_reconnect();
    hud_auto();
    hud_high3_interlock();
    hud_drive_bank_left_disabled();
    hud_bank_never_mapped();
    hud_unknown_cluster_warning();
    hud_drive_popup_row_late();
    hud_drive_cluster_layout();
    hud_drive_route_over();
    hud_roadbook_030();
    hud_slot_disabled();
    hud_roadbook_unmapped_neighbour();
    hud_hidden_moment();
    hud_over_off_unchanged();
    hud_over_route_302();
    hud_over_route_refused();
    hud_over_windows();
    hud_over_scene();
    hud_over_popup_unmapped();
    hud_over_warning();
    hud_over_fetch_retry();
    hud_over_explicit();
    hud_over_unknown();
    hud_over_drive_popup();
    hud_over_bank();
    hud_over_deadlines();
    hud_over_offline();
    hud_over_switch_off();
    hud_over_warning_content();
    hud_after_popup_030();
    hud_layout_lock_030();
    hud_compact_030();
    {
        FakePort port;
        FakeScenes scenes;
        SlotManager m{&port, &scenes};
        TargetSpec hud;
        hud.name = "hud"; hud.slot = kHudSlot; hud.scene_id = kPanelScene;
        hud.width = 800; hud.height = 480;
        hud.yield_slots = {0x321, 0x322};
        ok("ordinary HUD keeps the stock yield policy", !hud.guarded_hud());
        hud.yield_slots.push_back(0x300);
        ok("explicit roadbook and both popup slots enable the guard", hud.guarded_hud());
        m.add(hud);
        int64_t now = 100000;
        auto run = [&](int ms) { for (int d = 0; d < ms; d += 10) m.tick(now += 10); };
        auto row = [&](uint64_t slot, unsigned state, uint64_t id, unsigned map) {
            SlotInfo s; s.slot = slot; s.status = state; s.content = id; s.map_status = map;
            m.on_slots({s}, now);
        };
        calls.clear();
        m.want(0, true, false, false, false);
        row(0x321, 1, 0, 0);
        row(0x322, 1, 0, 0);
        run(2000);
        ok("HUD polls for missing roadbook rows", joined().find("slots?") != std::string::npos);
        ok("HUD distinguishes an unknown table", std::string(m.hud_wait(0)) == "unknown");
        ok("HUD waits for the roadbook report even with yield off", joined().find("request hud") == std::string::npos);
        row(0x300, 1, 0, 0);
        m.want(0, false, false, false, false);
        run(2000);
        m.want(0, true, false, false, false);
        run(750);  // 030 roadbook appeared 747 ms after guidingProvider 1
        ok("no startup flash with a cached free table", joined().find("request hud") == std::string::npos);
        ok("HUD identifies the quiet interval", std::string(m.hud_wait(0)) == "quiet");
        row(0x300, 2, 0x01000210, 1);
        run(2000);
        ok("no request over BMW guidance", joined().find("request hud") == std::string::npos);
        ok("HUD identifies the occupied roadbook slot", std::string(m.hud_wait(0)) == "roadbook");
        row(0x300, 1, 0, 0);
        run(1400);
        ok("HUD waits out the cooldown", joined().find("request hud") == std::string::npos);
        run(350);
        ok("HUD available after the roadbook closes", joined().find("request hud") != std::string::npos);
        ok("HUD wait cause clears with the block", !*m.hud_wait(0));
        m.on_shown(kPanelScene, now);
        run(20);
        calls.clear();
        m.on_other_foreground(0x01000211, now);
        run(20);
        ok("HUD releases before BMW phone guidance row", joined().find("release hud") != std::string::npos);
        ok("HUD identifies the callback before its row", std::string(m.hud_wait(0)) == "roadbook");
        calls.clear();
        run(2300);
        ok("free table cannot override foreground callback", joined().find("request hud") == std::string::npos);
        row(0x300, 2, 0x01000211, 1);
        m.on_other_unmapped(0x01000211, now);
        run(2000);
        ok("HUD waits for the busy row after unmap", joined().find("request hud") == std::string::npos);
        row(0x300, 1, 0, 0);
        now += 3000;
        run(200);
        ok("quiet time starts on first clear tick", joined().find("request hud") == std::string::npos);
        run(1500);
        ok("HUD returns after both sources clear", joined().find("request hud") != std::string::npos);
        row(0x322, 2, 0x01000021, 1);
        run(20);
        ok("HUD identifies the list", std::string(m.hud_wait(0)) == "list");
        row(0x321, 2, 0x01000022, 1);
        row(0x322, 1, 0, 0);
        run(20);
        ok("HUD updates a wait cause without changing its state", std::string(m.hud_wait(0)) == "popup");
    }
    {
        /* The HUD's media pop-up (0x322): the HUD map gives way while it shows */
        TargetSpec hud2;
        FakePort port2;
        FakeScenes scenes2;
        SlotManager m2{&port2, &scenes2};
        hud2.name = "hud"; hud2.slot = kHudSlot; hud2.scene_id = kPanelScene; hud2.width = 800; hud2.height = 480;
        hud2.linger_ms = 3000;
        hud2.yield_slots = {0x322};
        hud2.yield_ms = 1500;
        m2.add(hud2);
        int64_t now = 100000;
        const auto run = [&](int64_t ms) { for (int64_t x = 0; x < ms; x += 10) { now += 10; m2.tick(now); } };
        const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
            SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map;
            m2.on_slots({si}, now);
        };
        calls.clear();
        m2.want(0, true, true);
        run(1200);
        m2.on_shown(kPanelScene, now);
        run(20);
        ok("popup: the HUD map asked for and shown", m2.status(0).state == TargetState::Shown);
        calls.clear();
        row(0x322, 2, 0x01000251, 1);          /* the media list opens in the HUD */
        row(kHudSlot, 0, kPanelScene, 1);      /* the KOMBI takes the map down for it */
        run(50);
        ok("popup: the map releases its slot and waits",
           m2.status(0).state == TargetState::Waiting && joined().find("release hud") != std::string::npos);
        row(kHudSlot, 1, kPanelScene, 0);      /* the HUD slot is free again while the pop-up shows */
        run(3000);
        ok("popup: not asked for while the pop-up shows, though the slot is free",
           m2.status(0).state == TargetState::Waiting && joined().find("request hud") == std::string::npos);
        row(0x322, 1, 0x01000251, 0);          /* the pop-up closes */
        run(1000);
        ok("popup: still waiting within yield_ms after it closed", joined().find("request hud") == std::string::npos);
        run(1500);
        ok("popup: asked for again once yield_ms has passed", joined().find("request hud") != std::string::npos);
    }
    {
        /* The HUD's yield slots as shipped (0x321, the pop-ups, and 0x322, the lists): it gives
         * way to an app's pop-up in 0x321 and a list in 0x322, is not asked for while they show, and comes back
         * yield_ms after they go; a row in 0x321 listed unmapped, or the slot free, leaves it shown; never to route
         * guidance, BMW's (0x01000210, in its own slot or one it gives way to) or the turn box (0x01000310); and
         * not at all while a layer has yield false */
        TargetSpec hud5;
        FakePort port5;
        FakeScenes scenes5;
        SlotManager m5{&port5, &scenes5};
        hud5.name = "hud"; hud5.slot = kHudSlot; hud5.scene_id = kPanelScene; hud5.width = 800; hud5.height = 480;
        hud5.linger_ms = 3000;
        hud5.yield_slots = {0x321, 0x322};
        hud5.yield_ms = 1500;
        m5.add(hud5);
        int64_t now = 400000;
        bool yield = true;
        const auto run = [&](int64_t ms) {
            for (int64_t x = 0; x < ms; x += 10) { now += 10; m5.want(0, true, true, true, yield); m5.tick(now); }
        };
        const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
            SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map;
            m5.on_slots({si}, now);
        };
        const auto shown_again = [&]() {
            run(1200);
            m5.on_shown(kPanelScene, now);
            row(kHudSlot, 2, kPanelScene, 1);
            run(20);
            return m5.status(0).state == TargetState::Shown;
        };
        calls.clear();
        ok("yield: the HUD map asked for and shown", shown_again());
        calls.clear();
        row(0x321, 1, 0x01000600, 0);          /* the pop-up's content listed, unmapped */
        run(3000);
        row(0x321, 1, 0, 0);                   /* the slot free */
        run(3000);
        ok("yield: a row in 0x321 listed unmapped, or the slot free, leaves the HUD map shown",
           m5.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        row(0x321, 2, 0x01000600, 1);          /* Traffic Camera Information's pop-up */
        run(50);
        ok("yield: an app's pop-up in 0x321 releases the HUD map",
           m5.status(0).state == TargetState::Waiting && joined().find("release hud") != std::string::npos);
        row(kHudSlot, 1, 0, 0);
        calls.clear();
        run(10000);
        ok("yield: not asked for while the pop-up shows", joined().find("request hud") == std::string::npos);
        row(0x321, 1, 0x01000600, 0);          /* the pop-up closes */
        run(1400);
        ok("yield: still waiting within yield_ms after the pop-up", joined().find("request hud") == std::string::npos);
        ok("yield: asked for again once yield_ms has passed after the pop-up",
           shown_again() && joined().find("request hud") != std::string::npos);
        calls.clear();
        row(0x322, 2, 0x01000251, 1);          /* the media source list */
        run(50);
        ok("yield: a list in 0x322 releases the HUD map",
           m5.status(0).state == TargetState::Waiting && joined().find("release hud") != std::string::npos);
        row(kHudSlot, 1, 0, 0);
        row(0x322, 1, 0x01000251, 0);          /* the list closes */
        calls.clear();
        run(1400);
        ok("yield: still waiting within yield_ms after the list", joined().find("request hud") == std::string::npos);
        ok("yield: asked for again once yield_ms has passed", shown_again() && joined().find("request hud") != std::string::npos);

        calls.clear();
        row(0x330, 2, 0x01000210, 1);          /* a route: BMW's HUD guidance in its own slot (a G05's) */
        row(0x300, 2, 0x01000210, 1);          /* or an X3's */
        row(0x105, 2, 0x01000310, 1);          /* the turn box on the cluster */
        run(3000);
        ok("never: BMW's guidance and the turn box leave the HUD map shown",
           m5.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        row(0x322, 2, 0x01000211, 1);          /* guidance in a slot it gives way to */
        run(3000);
        ok("never: guidance in a yield slot does not count either",
           m5.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        row(0x322, 1, 0x01000211, 0);

        yield = false;                          /* a layer keeps it shown */
        run(20);
        row(0x322, 2, 0x01000251, 1);
        run(3000);
        ok("keep shown: a list leaves the HUD map shown",
           m5.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        yield = true;
        run(50);
        ok("keep shown off: the list showing releases it", m5.status(0).state == TargetState::Waiting &&
                                                                 joined().find("release hud") != std::string::npos);
        row(kHudSlot, 1, 0, 0);
        calls.clear();
        yield = false;
        run(50);
        ok("keep shown on while it waits: asked for again at once, the list still showing",
           joined().find("request hud") != std::string::npos);
    }
    {
        /* hud_yield_slots = 0x322 in the local conf: a call's pop-up in 0x321 leaves the HUD map shown, a list in
         * 0x322 releases it */
        TargetSpec hud6;
        FakePort port6;
        FakeScenes scenes6;
        SlotManager m6{&port6, &scenes6};
        hud6.name = "hud"; hud6.slot = kHudSlot; hud6.scene_id = kPanelScene; hud6.width = 800; hud6.height = 480;
        hud6.linger_ms = 3000;
        hud6.yield_slots = {0x322};
        hud6.yield_ms = 1500;
        m6.add(hud6);
        int64_t now = 500000;
        const auto run = [&](int64_t ms) { for (int64_t x = 0; x < ms; x += 10) { now += 10; m6.tick(now); } };
        const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
            SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map;
            m6.on_slots({si}, now);
        };
        m6.want(0, true, true);
        run(1200);
        m6.on_shown(kPanelScene, now);
        row(kHudSlot, 2, kPanelScene, 1);
        run(20);
        calls.clear();
        row(0x321, 2, 0x01000600, 1);          /* an incoming call's pop-up */
        run(3000);
        ok("0x322 alone: a call's pop-up in 0x321 leaves the HUD map shown",
           m6.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        row(0x321, 1, 0x01000600, 0);
        row(0x322, 2, 0x01000251, 1);          /* the media source list */
        run(50);
        ok("0x322 alone: a list releases the HUD map",
           m6.status(0).state == TargetState::Waiting && joined().find("release hud") != std::string::npos);
        row(kHudSlot, 1, 0, 0);
        row(0x322, 1, 0x01000251, 0);
        calls.clear();
        run(1600);
        ok("0x322 alone: asked for again once yield_ms has passed", joined().find("request hud") != std::string::npos);
    }
    {
        /* Lost while the table names our id, the media pop-up showing before
         * the next report: the pop-up's wait settles that loss, so a later
         * wait (a request unanswered) is not taken for it */
        TargetSpec hud4;
        FakePort port4;
        FakeScenes scenes4;
        SlotManager m4{&port4, &scenes4};
        hud4.name = "hud"; hud4.slot = kHudSlot; hud4.scene_id = kPanelScene; hud4.width = 800; hud4.height = 480;
        hud4.linger_ms = 3000;
        hud4.yield_slots = {0x322};
        hud4.yield_ms = 1500;
        m4.add(hud4);
        std::vector<std::string> ev;
        m4.on_evidence = [&](Evidence e, const std::string &, int64_t) { ev.push_back(evidence_name(e)); };
        int64_t now = 300000;
        const auto run = [&](int64_t ms) { for (int64_t x = 0; x < ms; x += 10) { now += 10; m4.tick(now); } };
        const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
            SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map;
            m4.on_slots({si}, now);
        };
        m4.want(0, true, true);
        run(1200);
        m4.on_shown(kPanelScene, now);
        row(kHudSlot, 2, kPanelScene, 1);
        run(20);
        m4.on_lost(kPanelScene, "fetch removed", now);
        row(0x322, 2, 0x01000251, 1);
        row(kHudSlot, 1, 0, 0);
        run(50);
        row(0x322, 1, 0x01000251, 0);
        calls.clear();
        run(2000);
        const bool asked = joined().find("request hud") != std::string::npos;
        run(SlotManager::kStartTimeoutMs + 20);
        ok("popup over an undecided loss: asked for again after it, an unanswered request waits as that, no evidence",
           asked && m4.status(0).reason == "no answer from the display" && ev.empty());
    }
    for (int contending = 0; contending < 2; contending++) {
        /* Stock content parked behind ours in the HUD slot (Google Maps' turn cards while only an overlay holds
         * the HUD): a target that doesn't contend gives way and waits until the slot is free; one that contends
         * (the Waze map) keeps it */
        TargetSpec hud3;
        FakePort port3;
        FakeScenes scenes3;
        SlotManager m3{&port3, &scenes3};
        hud3.name = "hud"; hud3.slot = kHudSlot; hud3.scene_id = kPanelScene; hud3.width = 800; hud3.height = 480;
        hud3.linger_ms = 3000;
        hud3.yield_slots = {0x322};
        hud3.yield_ms = 1500;
        m3.add(hud3);
        int64_t now = 200000;
        const auto run = [&](int64_t ms) { for (int64_t x = 0; x < ms; x += 10) { now += 10; m3.tick(now); } };
        const auto rows = [&](std::vector<SlotInfo> v) { m3.on_slots(v, now); };
        const auto row = [&](uint64_t slot, uint32_t status, uint64_t content, uint32_t map) {
            SlotInfo si; si.slot = slot; si.status = status; si.content = content; si.map_status = map; return si;
        };
        calls.clear();
        m3.want(0, true, contending == 1);
        run(1200);
        m3.on_shown(kPanelScene, now);
        run(20);
        calls.clear();
        rows({row(kHudSlot, 2, kPanelScene, 1), row(kHudSlot, 2, 0x01000361, 3)});   /* cards mapped, parked behind ours */
        run(50);
        if (!contending) {
            ok("parked behind: an overlay-only HUD gives way to the stock content",
               m3.status(0).state == TargetState::Waiting && joined().find("release hud") != std::string::npos);
            rows({row(kHudSlot, 2, 0x01000361, 1)});                                /* the cards show */
            run(3000);
            ok("parked behind: not asked for while the stock content shows", joined().find("request hud") == std::string::npos);
            rows({row(kHudSlot, 1, 0x01000361, 0)});                                /* they go */
            run(3000);
            ok("parked behind: asked for again once the slot is free", joined().find("request hud") != std::string::npos);
        } else {
            ok("parked behind: a contending target (the Waze map) keeps its slot",
               m3.status(0).state == TargetState::Shown && joined().find("release hud") == std::string::npos);
        }
    }

    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    return failures ? 1 : 0;
}
