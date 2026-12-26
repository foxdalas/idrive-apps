/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Host test of the whole service over its socket (service.h, server.h,
 * PROTOCOL.md) with the C++ client (cluster_render/client.h), on fake
 * display backends: the hello; a video layer stalled until its first frame,
 * then mapped and shown with that frame; a second client's overlay in the
 * same scene with no second request; the stock HMI taking the slot from a
 * contending layer and the retry; a client going away taking its layers
 * and nothing else; the last one going releasing the slot after the linger;
 * the service restarting under a client, which makes its layers again and
 * sends its image whole; refusals reported to the client; the status;
 * assets, binds, uniform arrays, a turned image, a mesh layer with a part,
 * its geometry and transform, and animations, all made again after a
 * restart; malformed and oversized mesh messages and bad animation keys
 * refused without harm; on a KOMBI that parks a map behind the one it
 * shows: the map parked behind the stock map, which is unmapped as the HMI,
 * then shown and faded in, the stock map parked behind it; when the stream
 * ends the map fades out, is released and the stock map is shown again; the
 * stream back at once, the map is asked for again in the same scene as soon
 * as the KOMBI confirms the release; a target that does not take over stays parked, with no timeout, reported
 * as parked behind the stock HMI, and is shown when the stock content goes.
 * A hold of the guidance slot (slots.h): no client's target; held, with
 * the box taken over and parked behind it, while the map is shown, and with
 * the seat-belt panel parked there; released with the map and at stop; the
 * map's layer choosing it with guide_hold, and a client without the field
 * getting it. Cluster restarts right after the hold's mapping, again and
 * again: the map and the hold shown again after each. A video frame repeated: a few bytes
 * that keep the layer from stalling, to a service that takes repeats; the
 * last frame whole again to one that does not, to one that restarted and
 * after the service refuses the layer; a refused layer's still map answered
 * with one error; repeats waiting behind a whole frame sent as one, or not
 * at all once a newer frame is queued. The service's reads: a frame split
 * across reads, several messages in one, one of the largest length, and one
 * longer or empty disconnecting only its client. Scene files: refused on a
 * target that takes none, with a resource file's hash not its, from outside
 * the root and without a hash for each file; a synthetic one parked behind
 * the stock content, loaded with its edits, an edit held while parked and
 * flushed once shown; made again with its edits by the client after a
 * service restart; layers there waiting for it, named by its client or its
 * ref, and a second scene refused; unpublished for the HUD's shared scene
 * id and loaded again with every kept edit; dropped, the layers back; a
 * file of another scene id in error, the layers back; edit lines refused or
 * changing nothing reported; another file in place, the slot neither
 * released nor asked for again; its client gone, kept through the linger
 * and then released. The HUD's layers choose whether it gives way to the
 * stock pop-ups (yield), a client without the field getting it. A scene
 * with layers and a host of the map (layers_and_hosting); a host from a
 * client's layers, with no scene (hosting_from_layers, hosting_from_layers_more, holding_into). A layer's
 * preload, end to end (preload). A layer's others_fps holding another
 * client's video and releasing it (others_fps). Render state and samplers
 * (render_state_and_samplers). Canvases (canvases_over_socket). Eased curves
 * and part hierarchies (motion_over_socket). The loss guard on a KOMBI that
 * restarts 2 s after it shows an app's heavy layer: the heavy app alone
 * quarantined, on its own, beside another app on another target or on the
 * same one, with the boot hold, and let back by an ignition cycle; its
 * target parked through its turn and shown during another app's, which is
 * never struck; three apps, the heavy one's content late in its turn; a
 * restart 2.8 s after the heavy layer shows, and one away 60 s; an app whose
 * heavy layer comes after its turn's cap, ahead of waze; waze with only a
 * hidden layer beside the heavy app; a suspend between the mapping and
 * the loss, and one ending a quarantine; a drop
 * long after the last mapping leaving every app connected; the HUD moved
 * by hud_slot auto leaving a quarantined app's parked connection alone
 * (loss_guard).
 * Shader pacing: a burst of new shaders at once, then one every
 * shader_pace_ms, again after the display service came back, an app with a
 * burst's worth as without pacing, a burst counting once across targets
 * being fetched, a parked target holding nothing back, a failed fetch
 * (its scene kept or published again) bringing a burst at most at the
 * next, a shown mesh's new parts and an exclusive
 * layer waiting their turns, the exclusive one suspending nothing until
 * shown, shared ones and pacing 0 at once (shader_pacing). */
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstring>

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include "../kit/yuv_atlas.h"
#include "../src/log.h"
#include "../src/service.h"
#include "cluster_render/client.h"
#include "cluster_render/text.h"
#include "fake_graph.h"
#include "fake_port.h"

using namespace crs;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

struct Events {
    std::map<uint32_t, std::string> layer;    /* ref -> last state */
    std::map<std::string, std::string> target, holder;
    std::vector<std::string> errors;
    int ready = 0;
    void wire(cr::Client &c)
    {
        c.on_ready = [this] { ready++; };
        c.on_layer = [this](uint32_t r, const std::string &s, const std::string &) { layer[r] = s; };
        c.on_target = [this](const std::string &t, const std::string &s, const std::string &h, const std::string &) {
            target[t] = s;
            holder[t] = h;
        };
        c.on_error = [this](const std::string &op, uint32_t, const std::string &why) {
            errors.push_back(op + ": " + why);
        };
    }
};

static int next_rig()
{
    static int rigs;
    return ++rigs;
}

struct Rig {
    std::string path = "/tmp/crs-service-test-" + std::to_string(getpid()) + "-" + std::to_string(next_rig()) + ".sock";
    FakeGpu gpu;
    struct : FakePort {
        std::set<uint64_t> remembered;
        void set_remember(uint64_t content, bool enabled) override
        {
            if (enabled)
                remembered.insert(content);
            else
                remembered.erase(content);
        }
    } port;
    ServiceConfig sc;
    std::unique_ptr<Service> svc;
    std::vector<cr::Client *> clients;
    int64_t now = 100000;

    explicit Rig(uint64_t budget_bps = 0)
    {
        TargetSpec m;
        m.name = "map"; m.slot = 0x100; m.scene_id = 0x010004f0; m.width = 1088; m.height = 480; m.linger_ms = 1500;
        m.take_over_stock = true;
        TargetSpec p;
        p.name = "panel"; p.slot = 0x203; p.scene_id = 0x01000400; p.width = 1920; p.height = 720; p.linger_ms = 3000;
        sc.targets = {m, p};
        sc.socket_path = path;
        sc.backend = "fake";
        sc.budget.max_bps = budget_bps;
        sc.budget.floor_bps = budget_bps / 3;
        start();
    }
    ~Rig() { svc.reset(); }
    void start()
    {
        port.m = nullptr;
        port.watchdog();
        svc.reset(new Service(&gpu, &port, sc));
        port.m = &svc->slots();
        std::string err;
        if (!svc->start(&err))
            std::printf("start: %s\n", err.c_str());
    }
    /* Each step of simulated time runs the socket exchange until it is
     * idle, as the event-driven loops on the unit do within a few ms. */
    void pump(int64_t ms, int64_t step = 5)
    {
        for (int64_t t = 0; t < ms; t += step) {
            now += step;
            for (int round = 0; round < 400; round++) {
                bool pending = false;
                for (cr::Client *c : clients)
                    pending = pending || c->wants_write();
                std::vector<pollfd> fds;
                size_t first = 0;
                if (svc)
                    first = svc->poll_fds(&fds);
                const int n = ::poll(fds.data(), fds.size(), 0);
                if (svc) {
                    port.tick(now);
                    svc->after_poll(fds, first, now);
                }
                for (cr::Client *c : clients)
                    c->poll(now);
                if (round > 0 && n <= 0 && !pending)
                    break;
            }
        }
    }
};

/* A client that writes protocol bytes as given, to send what the clients
 * never would. */
struct Raw {
    int fd = -1;
    std::string in;
    explicit Raw(const std::string &path)
    {
        struct sockaddr_un a;
        std::memset(&a, 0, sizeof a);
        a.sun_family = AF_UNIX;
        std::snprintf(a.sun_path, sizeof a.sun_path, "%s", path.c_str());
        fd = socket(AF_UNIX, SOCK_STREAM, 0);
        connect(fd, (struct sockaddr *)&a, sizeof a);
    }
    ~Raw() { close(fd); }
    void send(const std::string &json) { send_message(cr::encode(cr::kJson, json)); }
    void send_message(const std::string &m)
    {
        if (write(fd, m.data(), m.size()) != (ssize_t)m.size())
            std::printf("raw write failed\n");
    }
    std::string events()
    {
        char b[4096];
        pollfd p{fd, POLLIN, 0};
        while (::poll(&p, 1, 0) > 0) {
            ssize_t n = read(fd, b, sizeof b);
            if (n <= 0)
                break;
            in.append(b, (size_t)n);
        }
        return in;
    }
};

/* A mesh message body: header and then raw bytes as given. */
static std::string mesh_body(uint32_t ref, uint32_t part, uint32_t vertices, uint32_t indices, uint8_t mask,
                             const std::string &rest)
{
    std::string b;
    for (uint32_t v : {ref, part, vertices, indices})
        for (int i = 0; i < 4; i++)
            b.push_back((char)(v >> (8 * i)));
    b.push_back((char)mask);
    return cr::encode(cr::kMesh, b + rest);
}

static cr::Geometry cube()
{
    static const float n[6][3] = {{0, 0, 1}, {0, 0, -1}, {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}};
    cr::Geometry g;
    for (int f = 0; f < 6; f++) {
        const float *N = n[f];
        const float a[3] = {N[1], N[2], N[0]};
        const float b[3] = {N[1] * a[2] - N[2] * a[1], N[2] * a[0] - N[0] * a[2], N[0] * a[1] - N[1] * a[0]};
        const uint16_t base = (uint16_t)(g.positions.size() / 3);
        for (int v = 0; v < 4; v++) {
            const float sa = (v & 1) ? 1.0f : -1.0f, sb = (v & 2) ? 1.0f : -1.0f;
            for (int c = 0; c < 3; c++) {
                g.positions.push_back(N[c] + sa * a[c] + sb * b[c]);
                g.normals.push_back(N[c]);
            }
        }
        for (uint16_t k : {0, 1, 2, 2, 1, 3})
            g.indices.push_back((uint16_t)(base + k));
    }
    return g;
}

static std::vector<uint8_t> atlas(int seed)
{
    std::vector<uint8_t> f(1088 * 720);
    for (size_t i = 0; i < f.size(); i++)
        f[i] = (uint8_t)(i < 1088 * 480 ? (i / 7 + seed * 13) & 0xff : 128);
    return f;
}

/* The atlas quad's opacity as shown; -1: no such quad. */
static float atlas_opacity(FakeGraph *g)
{
    if (!g)
        return -1.0f;
    for (auto &kv : g->shown.quads) {
        auto t = kv.second.textures.find("u_image");
        if (t != kv.second.textures.end() && g->shown.buffers.at(t->second).f == TexFormat::R8)
            return kv.second.uniforms["u_opacity"].empty() ? -1.0f : kv.second.uniforms["u_opacity"][0];
    }
    return -1.0f;
}

static void take_over_and_fall_back()
{
    Rig r;
    r.sc.targets[0].linger_ms = 0;   /* as the map's default */
    r.start();
    const uint64_t kHmiMap = 0x01000300;
    r.port.stock_map(0x100, kHmiMap);   /* Map view: the HMI's map shown */
    cr::Client a("waze", r.path);
    Events ea;
    ea.wire(a);
    std::vector<std::string> states;
    a.on_target = [&](const std::string &t, const std::string &st, const std::string &h, const std::string &why) {
        ea.target[t] = st;
        ea.holder[t] = h;
        if (t == "map")
            states.push_back(st + (why.empty() ? "" : " (" + why + ")"));
    };
    r.clients = {&a};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    const uint32_t map = a.video(lo, cr::VideoOptions());
    const std::vector<uint8_t> f = atlas(1);
    a.frame(map, f.data(), f.size(), 1);
    r.pump(100);
    bool parked = false;
    for (const std::string &st : states)
        parked = parked || st.find("parked") == 0;
    const SlotInfo *ours = r.port.row(0x100, 0x010004f0), *hmi = r.port.row(0x100, kHmiMap);
    ok("the map parked behind the stock map, which is unmapped as the HMI: ours shown, the HMI's parked behind",
       parked && r.port.taken_over == std::vector<uint64_t>{kHmiMap} && ea.target["map"] == "shown" && ours &&
           ours->map_status == 1 && hmi && hmi->map_status == 3);
    const float early = atlas_opacity(r.gpu.graph("map"));
    r.pump(300);
    ok("shown: faded in", early >= 0.0f && early < 1.0f && atlas_opacity(r.gpu.graph("map")) == 1.0f &&
                              ea.layer[map] == "shown");
    for (int k = 0; k < 20; k++) {
        a.frame(map, f.data(), f.size(), 2 + k);
        r.pump(500);
    }
    ok("the HMI's map parked behind ours: no more take-overs", r.port.taken_over.size() == 1 &&
                                                                   ea.target["map"] == "shown");

    /* The stream ends: the app hides the map. */
    lo.visible = false;
    a.set(map, lo);
    r.pump(150);
    const float mid = atlas_opacity(r.gpu.graph("map"));
    ok("the stream ended: the map fades out, the slot still ours", ea.target["map"] == "shown" && mid > 0.0f &&
                                                                       mid < 1.0f);
    for (int k = 0; k < 60 && ea.target["map"] != "idle"; k++)
        r.pump(5);
    hmi = r.port.row(0x100, kHmiMap);
    ok("then released: idle, the stock map shown again", ea.target["map"] == "idle" && hmi && hmi->map_status == 1 &&
                                                             !r.port.row(0x100, 0x010004f0));
    const int scenes = r.gpu.scenes, requests = r.port.requests;
    lo.visible = true;
    a.set(map, lo);
    a.frame(map, f.data(), f.size(), 100);
    r.pump(100);
    const int64_t after = r.port.last_request_ms - r.port.last_release_ms;
    ok("the stream back at once: asked for again in the same scene once the KOMBI confirms the release",
       r.port.requests == requests + 1 && r.gpu.scenes == scenes && after >= r.port.confirm_ms &&
           after < r.port.confirm_ms + 20);
    lo.visible = false;
    a.set(map, lo);
    r.pump(500);
    ok("and released again", ea.target["map"] == "idle");
    const size_t overs = r.port.taken_over.size();

    /* The panel does not take over: parked until the stock content goes. */
    cr::LayerOptions pl;
    pl.target = "panel";
    pl.contend = true;
    a.effect(pl, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
    r.pump(10);   /* requested; the HMI maps its speech dialog before the answer */
    r.port.stock_map(0x203, 0x01000401);
    r.pump(7000);
    const std::string text = r.svc->server().status_text(r.now);
    ok("a target that does not take over: parked, no timeout, in the events and the status",
       ea.target["panel"] == "parked" && ea.holder["panel"] == "stock" && r.port.taken_over.size() == overs &&
           text.find("target panel: slot 0x203 scene 0x1000400 1920x720: parked (stock) parked behind stock") !=
               std::string::npos);
    ok("the status: the map's released scene still published, subscriptions not observable",
       text.find("target map: slot 0x100 scene 0x10004f0 1088x480: idle; scene published") != std::string::npos &&
           text.find("renderer: subscription not observable") != std::string::npos);
    r.port.stock_unmap(0x203, 0x01000401);
    r.pump(50);
    ok("the stock content gone: shown", ea.target["panel"] == "shown");
}

static const uint64_t kHmiMap = 0x01000300, kBox = 0x01000310, kGuide = 0x010004f1;

/* The rig with a hold of the guidance slot following the map (slots.h), on
 * a KOMBI that shows the HMI's map and its turn-by-turn box. */
static void hold_rig(Rig &r)
{
    r.sc.targets[0].linger_ms = 0;
    TargetSpec g;
    g.name = "guide_0x105"; g.slot = 0x105; g.scene_id = kGuide; g.width = g.height = 16; g.linger_ms = 0;
    g.take_over_stock = true; g.follows = "map"; g.take_over_contents = {kBox};
    r.sc.targets.push_back(g);
    r.start();
    r.port.stock_map(0x100, kHmiMap);
    r.port.stock_map(0x105, kBox);
}

static bool has(const std::string &text, const std::string &line)
{
    return text.find(line) != std::string::npos;
}

/* The box's map status in the guidance slot; -1: not mapped. */
static int box_status(const Rig &r)
{
    const SlotInfo *box = r.port.row(0x105, kBox);
    return box ? (int)box->map_status : -1;
}

/* The map shown by a's video layer, its frames never stalling. */
static uint32_t show_map(Rig &r, cr::Client &a, const cr::LayerOptions &lo)
{
    cr::VideoOptions vo;
    vo.stall_ms = 600000;
    const uint32_t map = a.video(lo, vo);
    const std::vector<uint8_t> f = atlas(1);
    a.frame(map, f.data(), f.size(), 1);
    r.pump(400);
    return map;
}

static void layer_remember()
{
    Rig r;
    const uint64_t widget = 43204001;
    r.sc.targets[0].content = widget;
    r.sc.fade_ms = 200;
    r.start();
    cr::Client client("widget", r.path);
    r.clients = {&client};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "map";
    cr::ImageOptions image;
    image.w = image.h = 4;
    const uint32_t first = client.image(lo, image);
    const uint8_t pixels[4 * 4 * 4] = {};
    client.pixels(first, {}, pixels, sizeof pixels);
    r.pump(400);
    ok("a ready layer defaults to remember 0", r.port.requests == 1 && r.port.remembered.empty());

    cr::LayerOptions other = lo;
    other.remember = other.prewarm = true;
    const uint32_t second = client.video(other, cr::VideoOptions());
    r.pump(100);
    ok("a prewarmed layer opts an existing offer in", r.port.remembered.count(widget));
    other.prewarm = false;
    client.set(second, other);
    r.pump(100);
    ok("a layer without a frame or prewarm does not opt in", r.port.remembered.empty());
    lo.remember = true;
    client.set(first, lo);
    r.pump(100);
    ok("set on a ready layer updates the same offer", r.port.requests == 1 && r.port.remembered.count(widget));

    r.svc.reset();
    r.port.remembered.clear();
    r.start();
    r.pump(2000);
    ok("reconnect offers the target with the latest layer option", r.port.remembered.count(widget));
    other.prewarm = true;
    other.visible = false;
    client.set(second, other);
    lo.visible = false;
    client.set(first, lo);
    r.pump(50);
    ok("hiding the last visible layer opts out during the fade", r.port.remembered.empty());
    r.pump(300);
    ok("hidden layers remain opted out after the fade", r.port.remembered.empty());
}

/* A hold of the guidance slot following the map. */
static void guide_hold()
{
    const uint64_t kBelt = 0x01000314;
    Rig r;
    hold_rig(r);
    cr::Client a("waze", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    cr::LayerOptions gl;
    gl.target = "guide_0x105";
    a.effect(gl, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
    r.pump(20);
    ok("hold: not one of the clients' targets, and no layer can go on it",
       a.targets == "map:1088x480,panel:1920x720" && !ea.errors.empty() &&
           ea.errors.back() == "layer: unknown target guide_0x105" && r.port.requests == 0);

    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    const uint32_t map = a.video(lo, cr::VideoOptions());
    const std::vector<uint8_t> f = atlas(1);
    a.frame(map, f.data(), f.size(), 1);
    r.pump(400);
    const SlotInfo *ours = r.port.row(0x105, kGuide), *box = r.port.row(0x105, kBox);
    ok("the map shown: the hold shown in the guidance slot, the box parked behind it",
       ea.target["map"] == "shown" && ours && ours->map_status == 1 && box && box->map_status == 3 &&
           r.port.taken_over == std::vector<uint64_t>{kHmiMap, kBox});
    ok("its scene never drawn, its state in no client's events",
       r.gpu.graph("guide_0x105") && r.gpu.graph("guide_0x105")->visible().empty() && !ea.target.count("guide_0x105"));

    lo.visible = false;
    a.set(map, lo);
    for (int k = 0; k < 100 && ea.target["map"] != "idle"; k++)
        r.pump(5);
    r.pump(20);
    box = r.port.row(0x105, kBox);
    ok("the map gone: the hold released with it, the box shown again",
       ea.target["map"] == "idle" && !r.port.row(0x105, kGuide) && box && box->map_status == 1);

    lo.visible = true;
    a.set(map, lo);
    a.frame(map, f.data(), f.size(), 2);
    r.pump(4000);
    ours = r.port.row(0x105, kGuide);
    ok("the map back: held again", ea.target["map"] == "shown" && ours && ours->map_status == 1);
    r.port.stock_map(0x105, kBelt);   /* the seat-belt panel parked behind ours, as the HMI keeps it */
    r.pump(20);
    ours = r.port.row(0x105, kGuide);
    ok("the seat-belt panel parked there: still held, the panel never taken over",
       ea.target["map"] == "shown" && ours && ours->map_status == 1 &&
           r.port.taken_over == std::vector<uint64_t>{kHmiMap, kBox, kHmiMap, kBox});
    r.svc->shutdown(r.now);
    box = r.port.row(0x105, kBox);
    ok("stop: the hold released with the map", !r.port.row(0x105, kGuide) && !r.port.row(0x100, 0x010004f0) &&
                                                   box && box->map_status == 1);
}

/* The map's layers decide: guide_hold 0 releases the hold and takes nothing
 * over, 1 holds again; a client that never sends the field gets the hold. */
static void guide_hold_choice()
{
    Rig r;
    hold_rig(r);
    cr::Client a("waze", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    lo.guide_hold = false;
    const uint32_t map = show_map(r, a, lo);
    r.pump(4000);
    ok("guide_hold 0: the map shown, the hold never asked for, the box shown, only the stock map taken over",
       ea.target["map"] == "shown" && !r.port.row(0x105, kGuide) && box_status(r) == 1 &&
           r.port.taken_over == std::vector<uint64_t>{kHmiMap});
    ok("the status names the layer's guide_hold 0",
       has(r.svc->server().status_text(r.now), "layer 1 video of waze on map, content z 0, guide_hold 0: shown"));

    lo.guide_hold = true;
    a.set(map, lo);
    r.pump(400);
    const SlotInfo *ours = r.port.row(0x105, kGuide);
    ok("guide_hold 1: held, the box taken over and parked behind it",
       ours && ours->map_status == 1 && box_status(r) == 3 &&
           r.port.taken_over == std::vector<uint64_t>{kHmiMap, kBox});

    lo.guide_hold = false;
    a.set(map, lo);
    r.pump(400);
    ok("guide_hold 0 again: released, the box shown, the map still shown",
       !r.port.row(0x105, kGuide) && box_status(r) == 1 && ea.target["map"] == "shown");
    r.pump(40000);
    ok("and no take-over of the box since", r.port.taken_over.size() == 2 && !r.port.row(0x105, kGuide));
    a.drop(map);
    r.pump(400);

    Raw old(r.path);
    old.send("{\"op\":\"hello\",\"app\":\"old\",\"proto\":1}");
    old.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"map\",\"kind\":\"effect\",\"fs\":\"x\",\"contend\":1}");
    r.pump(4000);
    ours = r.port.row(0x105, kGuide);
    ok("a client that never sends guide_hold: the map shown and held",
       r.svc->slots().status(0).state == TargetState::Shown && ours && ours->map_status == 1 && box_status(r) == 3);
}

enum class HudRun { Morning, Restart, SwitchOff, Recovered, Suspended };

/* Store #371. The afternoon trace averaged 504 KB/s with no holds.
 * Model four 126 KB frames a second. The morning log lacks per-second
 * samples, so model writes stopping at the last reply. */
static void hud_link_loss(HudRun run)
{
    char dir[] = "/tmp/crs-hud-loss.XXXXXX";
    if (!mkdtemp(dir)) {
        ok("HUD loss state directory", false);
        return;
    }
    Rig r(5500 * 1024);
    TargetSpec &hud = r.sc.targets[1];
    hud.name = "hud";
    hud.slot = 0x323;
    hud.width = 800;
    hud.height = 480;
    hud.share = true;
    const std::string file = std::string(dir) + "/upload-ceiling";
    r.sc.ceiling.path = file;
    r.svc.reset();
    r.start();
    int64_t boot = 1000000;
    r.svc->server().boot_clock = [&] { return boot + r.now; };
    cr::Client c("map", r.path);
    r.clients = {&c};
    cr::LayerOptions lo;
    lo.target = "hud";
    cr::VideoOptions vo;
    vo.w = 384;
    vo.h = 224;
    const uint32_t video = c.video(lo, vo);
    std::vector<uint8_t> frame(vo.w * vo.h * 3 / 2);
    int seq = 0;
    auto draw = [&](int frames) {
        while (frames--) {
            ++seq;
            std::fill(frame.begin(), frame.end(), (uint8_t)(seq * 37));
            c.frame(video, frame.data(), frame.size(), seq);
            r.pump(250, 10);
        }
    };
    draw(4);   /* leave the initial fetch out of the 30 seconds */
    const WriteStats start = r.svc->compositor().write_stats(1);
    draw(120);
    Governor &gov = r.svc->compositor().governor();
    const WriteStats writes = r.svc->compositor().write_stats(1);
    ok("HUD video alone: shown, writing without holds, outside the ordinary upload score",
       r.svc->slots().status(1).state == TargetState::Shown && writes.bytes - start.bytes == 30 * 504 * 1024 &&
           writes.holds == start.holds && !gov.active(r.now));
    if (run == HudRun::SwitchOff) {
        /* Dec 2: map hidden, HUD released, silence 24.7 s after hide,
         * service gone 413 ms later, then a long absence. */
        c.drop(video);
        r.pump(24659, 1);
        ok("HUD released before the silence", r.svc->slots().status(1).state == TargetState::Idle);
        r.svc->heartbeat(true, r.now);
        r.pump(413, 1);
        r.port.set_up(false);
        r.pump(180000, 1000);
        ok("ordinary switch-off leaves no loss or lower cap", !gov.lost_level() && gov.cap() == 5500u * 1024);
    } else {
        const bool morning = run == HudRun::Morning;
        if (morning) {
            r.pump(2244 - 250, 1);
        } else {
            draw(8);
            r.pump(3, 3);
        }
        r.svc->heartbeat(true, r.now);
        if (!morning)
            draw(6);
        r.pump(morning ? 344 : 94, 1);
        r.port.set_up(false);
        ok("after the reply gap the HUD loss is pending without scoring a stall",
           gov.score(r.now) == 0 && gov.lost_level() == 5500u * 1024);
        r.pump(52000, 1000);
        ok("52 seconds away: only the pending loss is on disk",
           gov.cap() == 5500u * 1024 && access(file.c_str(), F_OK) != 0 && !access((file + ".lost").c_str(), F_OK));
        if (morning) {
            r.pump(160000, 1000);
            ok("212 seconds away: one step down", gov.cap() == 5000u * 1024 && gov.removal_level() == 5500u * 1024);
        } else if (run == HudRun::Recovered) {
            r.port.set_up(true);
        } else if (run == HudRun::Suspended) {
            r.pump(67000, 1000);
            boot += 300000;
            r.pump(1000, 1000);
            ok("wake on the confirmation tick cancels the loss", !gov.lost_level() && !gov.removal_level());
        }
    }
    r.svc.reset();
    r.start();
    const bool lost = run == HudRun::Morning || run == HudRun::Restart;
    ok(lost ? "restart remembers the HUD loss once" : "restart after recovery or sleep keeps the full ceiling",
       r.svc->compositor().governor().cap() == (lost ? 5000u : 5500u) * 1024 && access((file + ".lost").c_str(), F_OK) != 0);
    r.svc.reset();
    unlink(file.c_str());
    unlink((file + ".lost").c_str());
    rmdir(dir);
}

static void link_loss_controls()
{
    enum Case { Still, Settle, Stale, Background, Released, Shutdown, Resumed, Slept, Back };
    for (Case test : {Still, Settle, Stale, Background, Released, Shutdown, Resumed, Slept, Back}) {
        Rig r(5500 * 1024);
        int64_t boot = 1000000;
        r.svc->server().boot_clock = [&] { return boot + r.now; };
        cr::Client c("map", r.path);
        r.clients = {&c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "map";
        const uint32_t map = show_map(r, c, lo);
        r.pump(2000);
        Governor &gov = r.svc->compositor().governor();
        if (test == Settle) {
            auto f = atlas(1);
            f[0] += 100;
            f[256] += 4;   /* another tile, below the noise threshold */
            c.frame(map, f.data(), f.size(), 2);
            r.pump(1000);
            const auto before = r.svc->compositor().write_stats(0);
            c.repeat(map, 3);
            c.poll(r.now);
            r.pump(10);
            const auto after = r.svc->compositor().write_stats(0);
            ok("repeat at the settle deadline writes the quiet tile", after.bytes > before.bytes &&
                                                                      after.frames > before.frames);
        } else {
            for (int i = 2; i <= (test == Still ? 2 : 3); i++) {
                const auto f = atlas(i * 5);
                c.frame(map, f.data(), f.size(), i);
                r.pump(250);
            }
        }
        if (test == Slept)
            boot += 3600000;
        r.pump(test == Stale || test == Background ? 3100 : 1800);
        if (test == Background) {
            lo.target = "panel";
            lo.visible = false;
            lo.preload = true;
            const uint32_t panel = show_map(r, c, lo);
            r.port.stock_map(0x203, 0x02000001);
            lo.visible = true;
            c.set(panel, lo);
            r.pump(200);
            const auto f = atlas(6);
            c.frame(panel, f.data(), f.size(), 2);
            r.pump(200);
            ok("the panel writes behind stock content while the map is still",
               gov.active(r.now) && r.svc->slots().loaded(1));
        }
        r.svc->heartbeat(true, r.now);
        if (test == Resumed)
            r.svc->heartbeat(false, r.now);
        if (test == Released)
            c.drop(map);
        r.pump(700);
        if (test == Shutdown)
            r.svc->shutdown(r.now);
        r.port.set_up(false);
        if (test == Back) {
            ok("recent map frames qualify across a two-second gap", gov.lost_level() == 5500u * 1024);
            r.pump(10000, 100);
            r.port.set_up(true);
        }
        const char *names[] = {"one still frame", "settling repeat", "stale video", "unrelated upload",
                               "map released", "shutdown", "replies resumed", "slept before silence",
                               "display back in 10 s"};
        ok((std::string(names[test]) + ": no pending loss").c_str(), !gov.lost_level());
    }
}

/* The KOMBI restarting: our mappings dropped and the display service gone,
 * then back. */
static void kombi_restart(Rig &r)
{
    r.port.watchdog();
    r.port.set_up(false);
    r.pump(100);
    r.port.set_up(true);
}

/* Cluster restarts right after the hold's mapping, again and again: each
 * logged naming the target mapped last, and the map and the hold shown
 * again after each; the map's client never told either is disabled, the
 * status has no line about it; after a service restart the same. */
static void display_drops()
{
    Rig r;
    r.sc.loss_guard.window_ms = 0;   /* the loss guard: loss_guard() */
    hold_rig(r);
    cr::Client a("waze", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    const uint32_t map = show_map(r, a, lo);
    const SlotInfo *ours = r.port.row(0x105, kGuide);
    ok("drops: the map and the hold shown", ea.target["map"] == "shown" && ours && ours->map_status == 1);

    uint64_t log_seq = 0;
    std::vector<std::string> lines;
    cld::log_lines_since(&log_seq, &lines);
    for (int k = 0; k < 4; k++) {
        lines.clear();
        kombi_restart(r);
        cld::log_lines_since(&log_seq, &lines);
        bool logged = false;
        for (const std::string &l : lines)
            logged = logged || l.find("the display service went away") != std::string::npos;
        r.pump(5000);
        ours = r.port.row(0x105, kGuide);
        ok(("drop " + std::to_string(k + 1) + " right after a mapping: logged; the map and the hold shown again")
               .c_str(),
           logged && ea.target["map"] == "shown" && ours && ours->map_status == 1);
    }
    ok("the map's client never told the hold or the map is disabled; no such status line",
       !a.guide_disabled["map"] && !a.disabled["map"] &&
           !has(r.svc->server().status_text(r.now), "guard") && !has(r.svc->server().status_text(r.now), "strike"));

    r.svc.reset();
    r.start();
    const std::vector<uint8_t> f = atlas(2);
    for (int k = 0; k < 60; k++) {
        a.frame(map, f.data(), f.size(), 2 + k);
        r.pump(50);
    }
    ours = r.port.row(0x105, kGuide);
    ok("a service restart: the map and the hold shown", ea.target["map"] == "shown" && ours && ours->map_status == 1);
}

/* The loss guard. The heavy app's layers have z kHeavyZ: the fake KOMBI
 * restarts kKombiMs after it shows one, and is away away_ms. */
static const int32_t kHeavyZ = 77;
static const int64_t kKombiMs = 2000;

static bool heavy_shown(Rig &r)
{
    for (const Layer *l : r.svc->compositor().layers())
        if (l->params.z == kHeavyZ && l->attached() && l->ready(r.now) &&
            r.svc->slots().status(l->target()).state == TargetState::Shown)
            return true;
    return false;
}

static bool heavy_made(Rig &r)
{
    for (const Layer *l : r.svc->compositor().layers())
        if (l->params.z == kHeavyZ)
            return true;
    return false;
}

/* Runs ms of the drive on the KOMBI above, up to max_losses restarts (0:
 * any); the restarts it made. */
static int64_t crash_ms = kKombiMs;   /* the KOMBI restarts this long after it shows a heavy layer */

static int drive(Rig &r, int64_t ms, int64_t away_ms = 9000, int max_losses = 0,
                 const std::function<void()> &each = nullptr)
{
    int losses = 0;
    int64_t since = -1;
    for (int64_t t = 0; t < ms && (!max_losses || losses < max_losses); t += 50) {
        if (each)
            each();
        r.pump(50);
        if (!r.port.up || !heavy_shown(r)) {
            since = -1;
            continue;
        }
        if (since < 0)
            since = r.now;
        if (r.now - since < crash_ms)
            continue;
        losses++;
        since = -1;
        r.port.watchdog();
        r.port.set_up(false);
        r.pump(away_ms, 50);
        r.port.set_up(true);
    }
    return losses;
}

static uint32_t effect_on(cr::Client &c, const std::string &target, int32_t z)
{
    cr::LayerOptions lo;
    lo.target = target;
    lo.z = z;
    lo.contend = true;
    return c.effect(lo, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
}

/* waze draws on map, heavy on heavy_target (map or panel), both started
 * together, heavy connected first or second. */
static void loss_guard_two_apps(const std::string &heavy_target, bool boot_hold, bool heavy_first = false,
                                int64_t crash = kKombiMs, int64_t away = 9000)
{
    const std::string name = "two apps, heavy on " + heavy_target + (boot_hold ? ", boot hold" : "") +
                             (heavy_first ? ", heavy first" : "") + ", restart " + std::to_string(crash) +
                             " ms after it is shown, away " + std::to_string(away / 1000) + " s: ";
    crash_ms = crash;
    Rig r;
    r.port.has_table = boot_hold;
    cr::Client w("waze", r.path), h("heavy", r.path);
    Events ew, eh;
    ew.wire(w);
    eh.wire(h);
    std::vector<std::string> told;
    h.on_quarantine = [&told](const std::string &why) { told.push_back(why); };
    std::string waze_told;
    w.on_quarantine = [&waze_told](const std::string &why) { waze_told += why; };
    if (heavy_first)
        r.clients = {&h, &w};
    else
        r.clients = {&w, &h};
    r.pump(50);
    effect_on(w, "map", 1);
    effect_on(h, heavy_target, kHeavyZ);
    const int losses = drive(r, 240000 + 6 * away, away);
    const std::string st = r.svc->server().status_text(r.now);
    ok((name + "the loop ends after 3 losses (" + std::to_string(losses) + ")").c_str(), losses == 3);
    ok((name + "heavy quarantined and told why; its layers gone").c_str(),
       !told.empty() && h.quarantine == told.back() && has(told.back(), "the display service went away") &&
           !heavy_made(r) && has(st, "loss guard: heavy quarantined until the next ignition cycle"));
    ok((name + "waze never struck nor told; the map shown").c_str(),
       waze_told.empty() && w.quarantine.empty() && !has(st, "loss guard: waze") && ew.target["map"] == "shown" &&
           r.svc->slots().status(0).state == TargetState::Shown);
    ok((name + "every app let back").c_str(), !has(st, "one at a time"));

    /* An ignition cycle: heavy back. */
    r.port.watchdog();
    r.port.set_up(false);
    r.pump(200000, 1000);
    r.port.set_up(true);
    r.pump(1500, 50);
    ok((name + "an ignition cycle lets heavy back").c_str(),
       h.quarantine.empty() && heavy_made(r) && !has(r.svc->server().status_text(r.now), "loss guard: heavy"));
    crash_ms = kKombiMs;
}

/* waze with only a hidden layer on the map (no phone yet) beside a heavy
 * app there: waze is never a suspect of the map's mapping and never struck;
 * its layer shown afterwards draws. */
static void loss_guard_hidden_waze()
{
    Rig r;
    cr::Client w("waze", r.path), h("heavy", r.path);
    r.clients = {&w, &h};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "map";
    lo.z = 1;
    lo.visible = false;
    lo.contend = true;
    const uint32_t wl = w.effect(lo, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
    effect_on(h, "map", kHeavyZ);
    const int losses = drive(r, 240000);
    const std::string st = r.svc->server().status_text(r.now);
    ok(("hidden waze: heavy quarantined, waze never struck (" + std::to_string(losses) + " losses)").c_str(),
       has(st, "loss guard: heavy quarantined") && !has(st, "loss guard: waze") && w.quarantine.empty());
    lo.visible = true;
    w.set(wl, lo);
    r.pump(3000);
    ok("  its layer shown then: the map shown", r.svc->slots().status(0).state == TargetState::Shown);
}

/* Three apps: theme (first), late (its heavy layer 35 s after each connect,
 * past its turn's 30 s cap) and waze, theme and waze drawing from 30 s:
 * late's layer comes during waze's turn, and waze is never struck. */
static void loss_guard_late_app()
{
    Rig r;
    cr::Client t("theme", r.path), l("late", r.path), w("waze", r.path);
    int64_t ready_at = -1;
    uint32_t ref = 0;
    l.on_ready = [&] {
        if (ref)
            l.drop(ref);   /* made again by the client: it comes late each time */
        ref = 0;
        ready_at = r.now;
    };
    r.clients = {&t, &l, &w};
    r.pump(50);
    const int64_t start = r.now;
    bool others = false;
    const int losses = drive(r, 600000, 9000, 0, [&] {
        if (!others && r.now - start >= 30000) {
            others = true;
            effect_on(t, "hud", 2);
            effect_on(w, "map", 1);
        }
        if (l.connected() && !ref && ready_at >= 0 && r.now - ready_at >= 35000)
            ref = effect_on(l, "panel", kHeavyZ);
    });
    const std::string st = r.svc->server().status_text(r.now);
    ok(("late heavy app ahead of waze: late quarantined, waze and theme never struck (" + std::to_string(losses) +
        " losses)")
           .c_str(),
       has(st, "loss guard: late quarantined") && !has(st, "loss guard: waze") && !has(st, "loss guard: theme") &&
           w.quarantine.empty() && t.quarantine.empty());
}

/* The head unit asleep 4 h between an app's mapping and the display
 * service going away (CLOCK_BOOTTIME on, the loop's clock not): no
 * suspect, and the sleep ends a quarantine. */
static void loss_guard_sleep()
{
    Rig r;
    int64_t boot = 1000000;
    r.svc->server().boot_clock = [&] { return boot + r.now; };
    cr::Client h("heavy", r.path);
    r.clients = {&h};
    r.pump(50);
    effect_on(h, "panel", kHeavyZ);
    r.pump(1500);
    boot += 4 * 3600 * 1000;
    r.port.watchdog();
    r.port.set_up(false);
    r.pump(9000, 50);
    r.port.set_up(true);
    r.pump(3000);
    ok("asleep between the mapping and the loss: no strike",
       !has(r.svc->server().status_text(r.now), "loss guard: heavy"));
    const int losses = drive(r, 60000);
    ok("then quarantined by its losses", losses == 2 && !h.quarantine.empty());
    boot += 3 * 60 * 1000;
    r.pump(1500, 50);
    ok("a sleep of ignition_ms or more ends the quarantine", h.quarantine.empty() && heavy_made(r));
}

/* hud_slot = auto moving the HUD while heavy is quarantined: its parked
 * connection is left alone (told nothing again), waze's too. */
static void loss_guard_hud_move()
{
    Rig r;
    TargetSpec hs;
    hs.name = "hud"; hs.slot = 0x323; hs.scene_id = 0x010004f9; hs.width = 800; hs.height = 480; hs.linger_ms = 3000;
    hs.yield_slots = {0x321, 0x322};
    hs.alt_slot = 0x373; hs.alt_width = 480; hs.alt_height = 240; hs.alt_yield_slots = {0x371, 0x372};
    r.sc.targets.push_back(hs);
    r.start();
    cr::Client w("waze", r.path), h("heavy", r.path);
    Events ew;
    ew.wire(w);
    int told = 0;
    h.on_quarantine = [&told](const std::string &) { told++; };
    r.clients = {&w, &h};
    r.pump(50);
    effect_on(w, "map", 1);
    effect_on(h, "map", kHeavyZ);
    drive(r, 240000);
    const int before = told;
    const int ready = ew.ready;
    std::vector<SlotInfo> f40;
    for (const auto &e : std::vector<std::pair<uint64_t, uint32_t>>{
             {0x321, 0}, {0x322, 0}, {0x323, 0}, {0x371, 1}, {0x372, 1}, {0x373, 1}}) {
        SlotInfo s;
        s.slot = e.first;
        s.status = e.second;
        f40.push_back(s);
    }
    r.svc->slots().on_slots(f40, r.now);
    r.pump(12000);
    ok(("hud move while heavy is quarantined: its parked connection left alone (" + std::to_string(before) + ", " +
        std::to_string(told) + "), waze's too")
           .c_str(),
       !h.quarantine.empty() && before >= 1 && told == before && ew.ready == ready &&
           has(r.svc->server().status_text(r.now), "(auto: moved from 0x323)"));
}

/* heavy's panel parked behind the stock HMI's content through its turn,
 * shown only during waze's: waze is never struck. */
static void loss_guard_parked_turn()
{
    const uint64_t kStockPanel = 0x01000401;
    Rig r;
    cr::Client h("heavy", r.path), w("waze", r.path);
    Events ew;
    ew.wire(w);
    r.clients = {&h, &w};
    r.pump(50);
    effect_on(w, "map", 1);
    effect_on(h, "panel", kHeavyZ);
    int losses = drive(r, 20000, 9000, 1);
    r.port.stock_map(0x203, kStockPanel);
    losses += drive(r, 35000);
    ok("parked turn: heavy's turn ends unsettled at 30 s, waze let in, no loss meanwhile",
       losses == 1 && ew.target["map"] == "shown" && r.svc->slots().status(1).state == TargetState::Parked);
    r.port.stock_unmap(0x203, kStockPanel);
    losses += drive(r, 120000);
    const std::string end = r.svc->server().status_text(r.now);
    ok(("parked turn: heavy shown later, waze never struck, heavy quarantined (" + std::to_string(losses) +
        " losses)")
           .c_str(),
       w.quarantine.empty() && !has(end, "loss guard: waze") &&
           has(end, "loss guard: heavy quarantined until the next ignition cycle") && ew.target["map"] == "shown");
}

/* Three apps; heavy's video on the map waze shows, its phone sending a
 * frame only every 9 s: each turn waits for its content to be on the
 * display, and neither waze nor the third app is ever struck. */
static void loss_guard_late_content()
{
    Rig r;
    cr::Client w("waze", r.path), h("heavy", r.path), t("theme", r.path);
    r.clients = {&w, &h, &t};
    r.pump(50);
    effect_on(w, "map", 1);
    cr::LayerOptions lo;
    lo.target = "map";
    lo.z = kHeavyZ;
    lo.contend = true;
    cr::VideoOptions vo;
    vo.stall_ms = 600000;
    const uint32_t video = h.video(lo, vo);
    effect_on(t, "panel", 2);
    const std::vector<uint8_t> f = atlas(3);
    int64_t next_frame = r.now;
    uint32_t seq = 1;
    const int losses = drive(r, 300000, 9000, 0, [&] {
        if (r.now >= next_frame) {
            h.frame(video, f.data(), f.size(), seq++);
            next_frame = r.now + 9000;
        }
    });
    const std::string st = r.svc->server().status_text(r.now);
    ok(("late content: heavy quarantined, waze and theme never struck (" + std::to_string(losses) + " losses)")
           .c_str(),
       has(st, "loss guard: heavy quarantined") && !has(st, "loss guard: waze") && !has(st, "loss guard: theme") &&
           w.quarantine.empty() && t.quarantine.empty() && losses <= 5);
}

/* Shader pacing: 60 layers with 60 shaders of their own reach the display
 * one new shader every shader_pace_ms, the others waiting with the reason;
 * 60 layers sharing one shader at once; after the display service went
 * away and came back, paced again; with 0, all at once. */
static int shown(const Events &e)
{
    int n = 0;
    for (const auto &kv : e.layer)
        n += kv.second == "shown";
    return n;
}

static void shader_pacing()
{
    const auto fs = [](int i) {
        return "#version 100\nprecision mediump float;\nvoid main(){gl_FragColor=vec4(" + std::to_string(i) +
               ".0/1000.0,0.2,0.3,1.0);}";
    };
    {
        Rig r;
        cr::Client c("theme", r.path);
        Events ec;
        ec.wire(c);
        r.clients = {&c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 60; i++) {
            lo.x = (i % 16) * 120;
            lo.y = (i / 16) * 90;
            lo.w = 110;
            lo.h = 80;
            c.effect(lo, cr::EffectOptions{fs(i), "", 0});
        }
        r.pump(1000);
        const int first = shown(ec);
        const std::string st = r.svc->server().status_text(r.now);
        ok(("pacing: 60 shaders of their own, 1 s in: a burst of 16 and a few more shown (" + std::to_string(first) +
            "), the rest wait why")
               .c_str(),
           first >= 16 && first <= 26 && has(st, Compositor::kShaderWaitReason));
        r.pump(8000);
        ok(("  all shown within 60 x 125 ms (" + std::to_string(shown(ec)) + ")").c_str(), shown(ec) == 60);

        r.port.watchdog();
        r.port.set_up(false);
        r.pump(9000, 50);
        r.port.set_up(true);
        r.pump(3000);
        const int again = shown(ec);
        ok(("  the display service back: paced again (" + std::to_string(again) + " shown 3 s in)").c_str(),
           again < 60 && again >= 1);
        r.pump(9000);
        ok("  and all shown again", shown(ec) == 60);
    }
    {
        Rig r;
        cr::Client c("theme", r.path);
        Events ec;
        ec.wire(c);
        r.clients = {&c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 60; i++) {
            lo.x = (i % 16) * 120;
            lo.y = (i / 16) * 90;
            lo.w = 110;
            lo.h = 80;
            c.effect(lo, cr::EffectOptions{fs(1), "", 0});
        }
        r.pump(1000);
        ok("pacing: 60 layers sharing one shader: all shown at once", shown(ec) == 60);
    }
    {
        /* A burst counts once across targets being fetched: while the
         * panel's scene with 16 new shaders is still being fetched, another
         * app's 16 on the map wait, and go once the panel is shown. */
        Rig r;
        r.port.grant_ms = 3000;
        cr::Client p("theme", r.path), c("cluster", r.path);
        Events ep, ec;
        ep.wire(p);
        ec.wire(c);
        r.clients = {&p, &c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 16; i++)
            p.effect(lo, cr::EffectOptions{fs(800 + i), "", 0});
        r.pump(2500);
        cr::LayerOptions mo;
        mo.target = "map";
        mo.contend = true;
        for (int i = 0; i < 16; i++)
            c.effect(mo, cr::EffectOptions{fs(900 + i), "", 0});
        r.pump(300);
        int turn = 0;
        {
            std::istringstream st(r.svc->server().status_text(r.now));
            std::string line;
            while (std::getline(st, line))
                turn += has(line, "of cluster on map") && has(line, Compositor::kShaderWaitReason);
        }
        ok(("pacing: a burst counts once across targets being fetched: the map's 16 wait their turn while the panel "
            "is fetched (" + std::to_string(turn) + ")")
               .c_str(),
           r.svc->slots().status(1).state == TargetState::Acquiring && turn == 16);
        r.pump(8000);
        ok("  and all show once it is", shown(ep) == 16 && shown(ec) == 16);
    }
    {
        /* A target the KOMBI parks behind the stock HMI's content holds
         * nothing back: another app's new shaders still go. */
        Rig r;
        r.port.stock_map(0x203, 0x01000401);
        cr::Client p("theme", r.path), c("cluster", r.path);
        Events ep, ec;
        ep.wire(p);
        ec.wire(c);
        r.clients = {&p, &c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 16; i++)
            p.effect(lo, cr::EffectOptions{fs(600 + i), "", 0});
        r.pump(4000);
        cr::LayerOptions mo;
        mo.target = "map";
        mo.contend = true;
        for (int i = 0; i < 8; i++)
            c.effect(mo, cr::EffectOptions{fs(700 + i), "", 0});
        r.pump(1500);
        ok("pacing: a parked target holds nothing back: another app's new shaders show",
           r.svc->slots().status(1).state == TargetState::Parked && shown(ec) == 8);
    }
    {
        /* An app with a burst of shaders of its own shows as without pacing. */
        Rig r;
        cr::Client c("cluster", r.path);
        Events ec;
        ec.wire(c);
        r.clients = {&c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 16; i++) {
            lo.x = (i % 8) * 200;
            lo.y = (i / 8) * 200;
            lo.w = 180;
            lo.h = 180;
            c.effect(lo, cr::EffectOptions{fs(500 + i), "", 0});
        }
        r.pump(1000);
        ok("pacing: an app with 16 shaders of its own: all shown at once, none waiting",
           shown(ec) == 16 && !has(r.svc->server().status_text(r.now), Compositor::kShaderWaitReason));
    }
    {
        /* A mesh on the display given parts with new shaders: it waits whole
         * for their turns, then shows them. An exclusive layer waiting for
         * its turn blanks nothing below it. */
        Rig r;
        cr::Client c("mesh", r.path), w("waze", r.path);
        Events ec, ew;
        ec.wire(c);
        ew.wire(w);
        r.clients = {&c, &w};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        lo.z = 1;
        const uint32_t below = w.effect(lo, cr::EffectOptions{fs(1), "", 0});
        r.pump(1500);
        cr::LayerOptions ml = lo;
        ml.z = 2;
        ml.w = 400;
        ml.h = 300;
        cr::MeshOptions mo;
        mo.cz = 6;
        const uint32_t box = c.mesh(ml, mo);
        r.pump(500);
        for (int i = 0; i < 16; i++)   /* the burst spent */
            c.effect(lo, cr::EffectOptions{fs(400 + i), "", 0});
        r.pump(100);
        cr::PartOptions po;
        po.vs = "#version 100\nattribute vec3 a_position;\nuniform mat4 u_mvp;\nvoid main(){gl_Position=u_mvp*vec4(a_position,1.0);}";
        for (int k = 1; k <= 5; k++) {
            po.fs = fs(100 + k);
            c.part(box, (uint32_t)k, po);
            c.geometry(box, (uint32_t)k, cube());
        }
        r.pump(100);
        ok("pacing: a shown mesh given 5 parts with new shaders waits for their turns",
           ec.layer[box] == "waiting" && has(r.svc->server().status_text(r.now), Compositor::kShaderWaitReason));
        r.pump(3000);
        FakeGraph *g = r.gpu.graph("panel");
        ok("  then shown, each part once in the scene",
           ec.layer[box] == "shown" && g && g->shown.parts.size() == 5);
        for (int i = 0; i < 36; i++)
            c.effect(lo, cr::EffectOptions{fs(200 + i), "", 0});
        cr::LayerOptions ex = lo;
        ex.z = 50;
        ex.exclusive = true;
        const uint32_t top = c.effect(ex, cr::EffectOptions{fs(300), "", 0});
        r.pump(500);
        ok("  an exclusive layer waiting its turn suspends nothing below it",
           ec.layer[top] == "waiting" && ew.layer[below] == "shown");
        r.pump(9000);
        ok("  shown at its turn, then the layers below wait under it",
           ec.layer[top] == "shown" && ew.layer[below] == "suspended");
    }
    {
        /* The panel's fetch fails once, then twice in a row (its scene
         * published again): the shaders sent into it while it was fetched
         * wait their turn again, so the fetch that shows it brings a burst
         * of new shaders at most. */
        for (int fails = 1; fails <= 2; fails++) {
            Rig r;
            r.port.grant_ms = 600000;
            cr::Client c("theme", r.path);
            Events ec;
            ec.wire(c);
            r.clients = {&c};
            r.pump(50);
            cr::LayerOptions lo;
            lo.target = "panel";
            lo.contend = true;
            for (int i = 0; i < 40; i++) {
                lo.x = (i % 16) * 120;
                lo.y = (i / 16) * 90;
                lo.w = 110;
                lo.h = 80;
                c.effect(lo, cr::EffectOptions{fs(300 + i), "", 0});
            }
            const uint64_t scene = r.sc.targets[1].scene_id;
            bool failed = true;
            for (int f = 0; f < fails; f++) {
                for (int i = 0; i < 2000 && r.svc->slots().status(1).state != TargetState::Acquiring; i++)
                    r.pump(5);
                r.pump(1500);
                failed = failed && r.svc->slots().status(1).state == TargetState::Acquiring;
                r.port.pending.erase(scene);
                r.svc->slots().on_refused(scene, Refusal::FetchFailed, "E_FETCH_STATUS_FAILED", r.now);
                r.pump(5);
                failed = failed && r.svc->slots().status(1).state == TargetState::Waiting;
                r.pump(3000);   /* the burst whole again */
            }
            r.port.grant_ms = 50;
            for (int i = 0; i < 4000 && r.svc->slots().status(1).state != TargetState::Shown; i++)
                r.pump(5);
            r.pump(20);
            const int first = shown(ec);
            ok(("pacing: a fetch failed " + std::to_string(fails) +
                (fails == 1 ? " time, its scene kept" : " times, its scene published again") +
                ": the fetch that shows it brings a burst at most (" + std::to_string(first) + ")")
                   .c_str(),
               failed && r.svc->slots().status(1).state == TargetState::Shown && first >= 1 && first <= 16);
            r.pump(8000);
            ok("  and all shown in their turns", shown(ec) == 40);
        }
    }
    {
        Rig r;
        r.sc.shader_pace_ms = 0;
        r.start();
        cr::Client c("theme", r.path);
        Events ec;
        ec.wire(c);
        r.clients = {&c};
        r.pump(50);
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        for (int i = 0; i < 60; i++) {
            lo.x = (i % 16) * 120;
            lo.y = (i / 16) * 90;
            lo.w = 110;
            lo.h = 80;
            c.effect(lo, cr::EffectOptions{fs(i), "", 0});
        }
        r.pump(1000);
        ok("pacing 0: 60 shaders of their own all shown at once", shown(ec) == 60);
    }
}

static void loss_guard()
{
    loss_guard_two_apps("panel", false);
    loss_guard_two_apps("map", false);
    loss_guard_two_apps("panel", true);
    loss_guard_two_apps("map", false, true);
    loss_guard_two_apps("panel", true, false, 2800, 9000);
    loss_guard_two_apps("panel", true, false, 2000, 60000);
    loss_guard_parked_turn();
    loss_guard_late_content();
    loss_guard_late_app();
    loss_guard_hidden_waze();
    loss_guard_sleep();

    {
        Rig r;
        cr::Client h("heavy", r.path);
        r.clients = {&h};
        r.pump(50);
        effect_on(h, "panel", kHeavyZ);
        const int losses = drive(r, 120000);
        ok("one heavy app: quarantined after 2 losses", losses == 2 && !h.quarantine.empty() && !heavy_made(r));
        /* Its reconnects stay parked: nothing reaches the display. */
        {
            cr::Client h2("heavy", r.path);
            r.clients = {&h, &h2};
            effect_on(h2, "panel", kHeavyZ);
            r.pump(1000);
            ok("  a second connection of it: parked, told, nothing made", !h2.quarantine.empty() && !heavy_made(r));
            r.clients = {&h};
        }
        r.pump(100);
    }
    {
        /* A drop long after the last mapping: nobody suspected, nothing
         * changes. */
        Rig r;
        cr::Client w("waze", r.path);
        Events ew;
        ew.wire(w);
        r.clients = {&w};
        r.pump(50);
        effect_on(w, "map", 1);
        r.pump(15000);
        const int ready = ew.ready;
        uint64_t log_seq = 0;
        std::vector<std::string> lines;
        cld::log_lines_since(&log_seq, &lines);
        lines.clear();
        r.port.watchdog();
        r.port.set_up(false);
        r.pump(9000, 50);
        r.port.set_up(true);
        r.pump(3000);
        cld::log_lines_since(&log_seq, &lines);
        bool guard = false;
        for (const std::string &l : lines)
            guard = guard || l.find("loss guard") != std::string::npos;
        ok("a drop 15 s after the mapping: no strike, the app kept connected, the map shown again",
           !guard && ew.ready == ready && ew.target["map"] == "shown");
    }
    {
        /* Off: the loop goes on. */
        Rig r;
        r.sc.loss_guard.window_ms = 0;
        r.start();
        cr::Client h("heavy", r.path);
        r.clients = {&h};
        r.pump(50);
        effect_on(h, "panel", kHeavyZ);
        const int losses = drive(r, 60000);
        ok("loss_guard_window_ms 0: no guard, the loop goes on", losses >= 4 && h.quarantine.empty() && heavy_made(r));
    }
}

/* A service that answers the hello as told and keeps what the client
 * sends. */
struct Answering {
    std::string path = "/tmp/crs-answering-" + std::to_string(getpid()) + "-" + std::to_string(next_rig()) + ".sock";
    int lfd = -1, fd = -1;
    std::string hello, in;
    explicit Answering(const std::string &h) : hello(h)
    {
        struct sockaddr_un a;
        std::memset(&a, 0, sizeof a);
        a.sun_family = AF_UNIX;
        std::snprintf(a.sun_path, sizeof a.sun_path, "%s", path.c_str());
        unlink(path.c_str());
        lfd = socket(AF_UNIX, SOCK_STREAM, 0);
        if (bind(lfd, (struct sockaddr *)&a, sizeof a) < 0 || listen(lfd, 1) < 0)
            std::printf("answering: %s\n", std::strerror(errno));
    }
    ~Answering()
    {
        close(fd);
        close(lfd);
        unlink(path.c_str());
    }
    void pump(cr::Client &c, int64_t *now)
    {
        for (int i = 0; i < 20; i++) {
            *now += 5;
            c.poll(*now);
            pollfd p{lfd, POLLIN, 0};
            if (fd < 0 && ::poll(&p, 1, 0) > 0) {
                fd = accept(lfd, nullptr, nullptr);
                const std::string m = cr::encode(cr::kJson, hello);
                if (write(fd, m.data(), m.size()) != (ssize_t)m.size())
                    std::printf("answering: write failed\n");
            }
            char b[65536];
            pollfd q{fd, POLLIN, 0};
            while (fd >= 0 && ::poll(&q, 1, 0) > 0) {
                const ssize_t n = read(fd, b, sizeof b);
                if (n <= 0)
                    break;
                in.append(b, (size_t)n);
            }
        }
    }
    void send(const std::string &json)
    {
        const std::string m = cr::encode(cr::kJson, json);
        if (write(fd, m.data(), m.size()) != (ssize_t)m.size())
            std::printf("answering: write failed\n");
    }
    /* What came since the last call: J bodies as they are, F as "F <id> <pixel bytes>". */
    std::vector<std::string> take()
    {
        std::vector<std::string> out;
        size_t off = 0, used = 0, n = 0;
        uint8_t type = 0;
        const char *body = nullptr;
        bool bad = false;
        while (cr::next_message(in.data() + off, in.size() - off, &used, &type, &body, &n, &bad)) {
            cr::FrameHeader h;
            if (type == cr::kFrame && cr::parse_frame(body, n, &h))
                out.push_back("F " + std::to_string(h.id) + " " + std::to_string(h.pixel_bytes));
            else
                out.push_back(std::string(body, n));
            off += used;
        }
        in.erase(0, off);
        return out;
    }
};

static bool has(const std::vector<std::string> &m, const std::string &s)
{
    for (const std::string &x : m)
        if (x.find(s) != std::string::npos)
            return true;
    return false;
}

static void repeats()
{
    const std::vector<uint8_t> f1 = atlas(1);
    const std::string frame = "F 1 " + std::to_string(f1.size());
    cr::LayerOptions lo;
    lo.target = "map";
    cr::VideoOptions vo;
    vo.stall_ms = 1000;
    {
        Rig r;
        cr::Client a("waze", r.path);
        Events ea;
        ea.wire(a);
        r.clients = {&a};
        r.pump(50);
        const uint32_t map = a.video(lo, vo);
        ok("repeat: refused before the layer's first frame", !a.repeat(map, 1));
        a.frame(map, f1.data(), f1.size(), 1);
        r.pump(200);
        bool taken = true, shown = true;
        for (int i = 0; i < 40; i++) {
            taken = taken && a.repeat(map, (uint64_t)i + 2);
            r.pump(50);
            shown = shown && ea.layer[map] == "shown";
        }
        const std::vector<const Layer *> v = r.svc->compositor().layers();
        ok("repeats keep a video layer shown past its stall_ms, counted as unchanged frames",
           taken && shown && v.size() == 1 && v[0]->stats().find("1 sent, 40 unchanged") == 0);
        r.pump(1100);
        ok("and with neither frames nor repeats it stalls", ea.layer[map] == "stalled");
    }
#ifdef __linux__
    {
        /* Frames through the layer's shared buffer reach the layer as
         * frames sent whole do. */
        Rig r;
        cr::Client a("waze", r.path);
        Events ea;
        ea.wire(a);
        r.clients = {&a};
        r.pump(50);
        cr::VideoOptions opts = vo;
        opts.map_updates = true;
        const uint32_t map = a.video(lo, opts);
        r.pump(100);
        std::vector<uint8_t> last;
        for (int i = 0; i < 6; i++) {
            last = atlas(10 + i * 40);
            a.frame(map, last.data(), last.size(), (uint64_t)i + 1);
            r.pump(50);
        }
        std::vector<uint8_t> got;
        const std::string st = r.svc->server().status_text(r.now);
        const std::vector<const Layer *> v = r.svc->compositor().layers();
        ok("shared frames: each frame through the layer's buffer, shown and written",
           has(st, "6 frames through its shared buffer of 2 slots") && ea.layer[map] == "shown" && v.size() == 1 &&
               static_cast<const VideoLayer *>(v[0])->video().map_updates &&
               v[0]->write_stats().frames >= 1 && a.latest(map, &got) && got == last);
        /* Legacy JSON "slot" notification stays accepted for older clients. */
        {
            Raw raw(r.path);
            raw.send("{\"op\":\"hello\",\"app\":\"legacy\",\"proto\":1}");
            r.pump(20);
            raw.send("{\"op\":\"slot\",\"ref\":99,\"slot\":0}");
            r.pump(20);
            ok("shared frames: legacy JSON slot op remains accepted", has(raw.events(), "no shared frames for this layer"));
        }
    }
#endif
    {
        /* A layer the service refuses, with a still map: one error for its
         * frames and repeats, however many come. */
        Rig r;
        cr::Client a("waze", r.path);
        Events ea;
        ea.wire(a);
        r.clients = {&a};
        r.pump(50);
        cr::LayerOptions nowhere = lo;
        nowhere.target = "cockpit";
        const uint32_t map = a.video(nowhere, vo);
        a.frame(map, f1.data(), f1.size(), 1);
        r.pump(50);
        for (int i = 0; i < 40; i++) {
            a.repeat(map, (uint64_t)i + 2);
            r.pump(35);
        }
        int frame_errors = 0;
        for (const std::string &e : ea.errors)
            frame_errors += e.find("frame: ") == 0 || e.find("repeat: ") == 0;
        ok("a refused layer's still map: one error for its frames and repeats", frame_errors == 1 &&
                                                                                  ea.errors.size() == 2);
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
        for (int i = 0; i < 20; i++)
            raw.send("{\"op\":\"repeat\",\"ref\":7}");
        r.pump(50);
        const std::string ev = raw.events();
        size_t n = 0;
        for (size_t at = ev.find("no such layer"); at != std::string::npos; at = ev.find("no such layer", at + 1))
            n++;
        ok("repeats for a ref the service has not got: answered once", n == 1);
    }
    int64_t now = 0;
    const std::string with_repeats =
        "{\"ev\":\"hello\",\"proto\":1,\"backend\":\"fake\",\"targets\":\"map:1920x720\",\"repeat\":1}";
    {
        Answering s(with_repeats);
        cr::Client c("waze", s.path);
        s.pump(c, &now);
        const uint32_t map = c.video(lo, vo);
        c.frame(map, f1.data(), f1.size(), 1);
        s.pump(c, &now);
        s.send("{\"ev\":\"error\",\"op\":\"frame\",\"ref\":" + std::to_string(map) + ",\"reason\":\"no such layer\"}");
        s.pump(c, &now);
        s.take();
        c.repeat(map, 2);
        s.pump(c, &now);
        const std::vector<std::string> m = s.take();
        ok("the service refuses the layer: its next repeat goes as the last frame whole",
           m.size() == 1 && m[0] == "F 2 " + std::to_string(f1.size()));
    }
    {
        /* Behind whole frames the service has not read yet: seven other
         * layers' frames, more than any socket buffer takes. */
        cr::VideoOptions big = vo;
        big.w = 1920;
        big.h = 720;
        const std::vector<uint8_t> f(1920 * 1080, 7);
        Answering s(with_repeats);
        cr::Client c("waze", s.path);
        s.pump(c, &now);
        std::vector<uint32_t> refs;
        for (int i = 0; i < 8; i++)
            refs.push_back(c.video(lo, big));
        const uint32_t map = refs[0];
        c.frame(map, f.data(), f.size(), 1);
        for (int i = 0; i < 10; i++)
            s.pump(c, &now);
        s.take();
        auto count_repeats = [&](std::vector<std::string> m) {
            int n = 0;
            for (const std::string &x : m)
                n += x.find("\"op\":\"repeat\"") != std::string::npos;
            return n;
        };
        for (size_t i = 1; i < refs.size(); i++)
            c.frame(refs[i], f.data(), f.size(), 2);
        for (int i = 0; i < 5; i++)
            c.repeat(map, (uint64_t)i + 3);
        for (int i = 0; i < 20; i++)
            s.pump(c, &now);
        std::vector<std::string> m = s.take();
        ok("repeats waiting behind whole frames go as one", m.size() == 8 && count_repeats(m) == 1);
        for (size_t i = 1; i < refs.size(); i++)
            c.frame(refs[i], f.data(), f.size(), 9);
        c.repeat(map, 10);
        c.frame(map, f.data(), f.size(), 11);
        for (int i = 0; i < 20; i++)
            s.pump(c, &now);
        m = s.take();
        ok("a repeat waiting when a newer whole frame is queued is dropped",
           m.size() == 8 && count_repeats(m) == 0 && has(m, "F 11 " + std::to_string(f.size())));
        for (size_t i = 1; i < refs.size(); i++)
            c.frame(refs[i], f.data(), f.size(), 12);
        c.repeat(map, 13);
        s.send("{\"ev\":\"error\",\"op\":\"repeat\",\"ref\":" + std::to_string(map) + ",\"reason\":\"no such layer\"}");
        now += 5;
        c.poll(now);
        c.repeat(map, 14);
        for (int i = 0; i < 20; i++)
            s.pump(c, &now);
        m = s.take();
        ok("a repeat waiting when the layer is refused: dropped for the last frame whole",
           m.size() == 8 && count_repeats(m) == 0 && has(m, "F 14 " + std::to_string(f.size())));
    }
    {
        Answering s(with_repeats);
        cr::Client c("waze", s.path);
        s.pump(c, &now);
        const uint32_t map = c.video(lo, vo);
        c.frame(map, f1.data(), f1.size(), 1);
        s.pump(c, &now);
        s.take();
        c.repeat(map, 2);
        s.pump(c, &now);
        const std::vector<std::string> m = s.take();
        ok("to a service that takes repeats: a repeat message, no frame", m.size() == 1 && has(m, "\"op\":\"repeat\""));
    }
    {
        Answering s("{\"ev\":\"hello\",\"proto\":1,\"backend\":\"fake\",\"targets\":\"map:1088x480\"}");
        cr::Client c("waze", s.path);
        s.pump(c, &now);
        const uint32_t map = c.video(lo, vo);
        std::vector<uint8_t> b = f1;
        c.frame(map, &b, 1);
        s.pump(c, &now);
        ok("to a service without repeats: the frame", has(s.take(), frame));
        /* A send buffer far smaller than a frame, as on the car's kernel: the
         * first repeat's frame is still on its way when the second comes. */
        const int small = 32 * 1024;
        setsockopt(c.fd(), SOL_SOCKET, SO_SNDBUF, &small, sizeof small);
        c.repeat(map, 2);
        c.repeat(map, 3);
        for (int i = 0; i < 40; i++)
            s.pump(c, &now);
        const std::vector<std::string> m = s.take();
        ok("and each repeat as the last frame whole again, newest id, the second while the first is on its way",
           m.size() == 2 && m[0] == "F 2 " + std::to_string(f1.size()) && m[1] == "F 3 " + std::to_string(f1.size()));
        std::vector<uint8_t> copy;
        ok("the last frame is kept", c.latest(map, &copy) && copy == f1);
    }
    {
        /* A restart: the first service takes repeats, the next one has not
         * had the frame. */
        Answering s("{\"ev\":\"hello\",\"proto\":1,\"backend\":\"fake\",\"targets\":\"map:1088x480\",\"repeat\":1}");
        cr::Client c("waze", s.path);
        s.pump(c, &now);
        const uint32_t map = c.video(lo, vo);
        c.frame(map, f1.data(), f1.size(), 1);
        s.pump(c, &now);
        close(s.fd);
        s.fd = -1;
        s.pump(c, &now);
        ok("the service gone", !c.connected());
        s.in.clear();
        for (int i = 0; i < 20 && !c.connected(); i++)
            s.pump(c, &now);
        c.repeat(map, 4);
        s.pump(c, &now);
        const std::vector<std::string> m = s.take();
        ok("after a reconnect: the layer made again, and the repeat as the last frame whole",
           has(m, "\"op\":\"layer\"") && has(m, "F 4 " + std::to_string(f1.size())) && !has(m, "\"op\":\"repeat\""));
    }
}

/* The service's reads (recv_buffer.h): a frame split across reads, its
 * length too, shown byte for byte; several messages in one write; a
 * message of the largest length taken; one longer and one empty
 * disconnecting their client and nobody else. */
static void framing()
{
    Rig r;
    Raw raw(r.path);
    fcntl(raw.fd, F_SETFL, fcntl(raw.fd, F_GETFL) | O_NONBLOCK);
    /* All of m, a piece at a time, the service running between pieces. */
    auto put = [&](const std::string &m, size_t piece) {
        for (size_t off = 0; off < m.size();) {
            const ssize_t k = write(raw.fd, m.data() + off, std::min(piece, m.size() - off));
            if (k > 0)
                off += (size_t)k;
            r.pump(5);
        }
    };
    auto gone = [&](int fd) {
        char b[4096];
        for (int i = 0; i < 100; i++) {
            const ssize_t n = read(fd, b, sizeof b);
            if (n == 0)
                return true;
            if (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)
                return true;
            r.pump(5);
        }
        return false;
    };
    put(cr::encode(cr::kJson, "{\"op\":\"hello\",\"app\":\"raw\"}") +
            cr::encode(cr::kJson, "{\"op\":\"layer\",\"ref\":1,\"target\":\"map\",\"kind\":\"video\"}") +
            cr::encode(cr::kJson, "{\"op\":\"status\"}"),
        1 << 20);
    r.pump(20);
    std::string ev = raw.events();
    ok("several messages in one write: each answered in order",
       ev.find("\"ev\":\"hello\"") < ev.find("\"ev\":\"status\"") && ev.find("\"ev\":\"status\"") != std::string::npos &&
           r.svc->compositor().layers().size() == 1);

    const std::vector<uint8_t> f = atlas(5);
    const std::string frame = cr::frame_head(1, 1, {}, f.size()) + std::string(f.begin(), f.end());
    put(frame.substr(0, 2), 1);
    put(frame.substr(2, 9), 3);
    put(frame.substr(11, 70000), 70000);
    put(frame.substr(70011), 300000);
    r.pump(200);
    std::vector<uint8_t> rounded(f.size());
    crk::round_levels(rounded.data(), f.data(), f.size(), 2);
    bool shown = false;
    if (FakeGraph *g = r.gpu.graph("map"))
        for (const auto &kv : g->shown.buffers)
            shown = shown || (kv.second.f == TexFormat::R8 && kv.second.px == rounded);
    ok("a frame split across reads, its length too, is shown byte for byte", shown);

    const std::vector<uint8_t> f2 = atlas(6);
    std::string two = cr::frame_head(1, 2, {}, f.size()) + std::string(f.begin(), f.end()) +
                      cr::frame_head(1, 3, {}, f2.size()) + std::string(f2.begin(), f2.end()) +
                      cr::encode(cr::kJson, "{\"op\":\"status\"}");
    put(two, two.size());
    r.pump(200);
    crk::round_levels(rounded.data(), f2.data(), f2.size(), 2);
    shown = false;
    if (FakeGraph *g = r.gpu.graph("map"))
        for (const auto &kv : g->shown.buffers)
            shown = shown || (kv.second.f == TexFormat::R8 && kv.second.px == rounded);
    ok("two frames and a message in one write: the newer frame shown", shown);

    std::string largest(4, '\0');
    for (int i = 0; i < 4; i++)
        largest[i] = (char)(cr::kMaxMessage >> (8 * i));
    largest += (char)cr::kFrame;
    largest += std::string(4, '\x09');   /* ref 0x09090909: none */
    largest += std::string(cr::kMaxMessage - 5, '\0');
    raw.in.clear();
    put(largest + cr::encode(cr::kJson, "{\"op\":\"status\"}"), 1 << 20);
    r.pump(50);
    ev = raw.events();
    ok("a message of the largest length is taken: answered, the client kept",
       ev.find("no such layer") != std::string::npos && ev.find("\"ev\":\"status\"") != std::string::npos &&
           r.svc->server().clients() == 1);

    Raw other(r.path);
    other.send("{\"op\":\"hello\",\"app\":\"other\"}");
    r.pump(20);
    std::string longer(4, '\0');
    for (int i = 0; i < 4; i++)
        longer[i] = (char)((cr::kMaxMessage + 1) >> (8 * i));
    put(longer + "F", 5);
    ok("a message longer than the largest: its client disconnected, its layer removed",
       gone(raw.fd) && r.svc->compositor().layers().empty() && r.svc->server().clients() == 1);
    Raw empty(r.path);
    empty.send_message(std::string(4, '\0') + "J{}");
    r.pump(20);
    ok("an empty message: its client disconnected, the other kept",
       gone(empty.fd) && r.svc->server().clients() == 1 && other.events().find("\"ev\":\"hello\"") != std::string::npos);
}

/* A synthetic scene file of a gauge (fake_graph.h FakeFileScene): a needle
 * turning on a pivot, a bar, a plain quad, an animation sequence. */
static const char *const kGaugeScene = "scene 0x01000400\n"
                                       "node gauge -\n"
                                       "node needle_pivot gauge\n"
                                       "mesh needle needle_pivot u_color\n"
                                       "mesh bar gauge u_level\n"
                                       "mesh quad - u_color\n"
                                       "camera main_cam -\n"
                                       "pass main_pass\n"
                                       "data level 1\n"
                                       "sequence sweep 1000\n";

static std::string written(const std::string &path, const std::string &text)
{
    std::ofstream(path) << text;
    chmod(path.c_str(), 0644);
    return path;
}

static bool gauge_edited_turn(const FakeFileScene *s, float turn)
{
    return s && s->shown.pose.count("needle_pivot r") && s->shown.pose.at("needle_pivot r")[2] == turn;
}

static bool gauge_edited(const FakeFileScene *s, float turn)
{
    return s && s->shown.pose.count("needle_pivot r") && s->shown.pose.at("needle_pivot r")[2] == turn &&
           s->shown.values.count("bar:u_level") && s->shown.values.at("bar:u_level")[0] == 0.5f &&
           s->shown.visible.count("quad") && !s->shown.visible.at("quad");
}

/* hud_slot = auto on an F40-like slot table (0x323 disabled, 0x371-0x373
 * enabled): the hello says hud:800x480 until the HUD moves to 0x373 10 s
 * on; then the client with a layer on the HUD, and one with nothing yet,
 * are closed, connect again with hud:480x240 in their hello, and the HUD's
 * layer is shown in 0x373; the map's client is left alone; the status's
 * target line names the move. */
static void hud_auto_move()
{
    Rig r;
    TargetSpec h;
    h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
    h.yield_slots = {0x321, 0x322};
    h.alt_slot = 0x373; h.alt_width = 480; h.alt_height = 240; h.alt_yield_slots = {0x371, 0x372};
    r.sc.targets.push_back(h);
    r.start();
    std::vector<SlotInfo> f40;
    for (const auto &e : std::vector<std::pair<uint64_t, uint32_t>>{
             {0x321, 0}, {0x322, 0}, {0x323, 0}, {0x371, 1}, {0x372, 1}, {0x373, 1}}) {
        SlotInfo s;
        s.slot = e.first;
        s.status = e.second;
        f40.push_back(s);
    }
    r.svc->slots().on_slots(f40, r.now);
    cr::Client a("waze-hud", r.path), b("waze-map", r.path), c("later", r.path);
    Events ea, eb, ec;
    ea.wire(a);
    eb.wire(b);
    ec.wire(c);
    r.clients = {&a, &b, &c};
    r.pump(50);
    const cr::EffectOptions white{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0};
    cr::LayerOptions lo;
    lo.target = "hud";
    a.effect(lo, white);
    lo.target = "map";
    b.effect(lo, white);
    r.pump(3000);
    ok("hud auto: hud:800x480 in the hello before the move, not asked for in 0x323 (disabled)",
       a.targets.find("hud:800x480") != std::string::npos && !r.port.row(0x323, 0x01000400) && ea.ready == 1);
    r.pump(8000);
    ok("hud auto: moved; the HUD's client closed and back with hud:480x240 in its hello",
       ea.ready == 2 && a.targets.find("hud:480x240") != std::string::npos);
    ok("hud auto: the map's client left alone", eb.ready == 1);
    ok("hud auto: a client with nothing yet after its hello closed too, back with hud:480x240",
       ec.ready == 2 && c.targets.find("hud:480x240") != std::string::npos);
    r.pump(2000);
    ok("hud auto: its layer shown in 0x373", ea.target["hud"] == "shown" && r.port.row(0x373, 0x01000400));
    ok("hud auto: the status names the move",
       has(r.svc->server().status_text(r.now), "target hud: slot 0x373 scene 0x1000400 480x240: shown") &&
           r.svc->server().status_text(r.now).find("(auto: moved from 0x323)") != std::string::npos);
}

/* The HUD's layers decide whether it gives way: by default it does, to a
 * pop-up in a yield slot, and is asked for again yield_ms after it goes;
 * yield 0 keeps it shown over pop-ups, 1 gives way again; a client that
 * never sends the field gets the default. */
static void hud_yield_choice()
{
    Rig r;
    TargetSpec h;
    h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
    h.yield_slots = {0x321, 0x322};   /* as cluster-render.conf ships it */
    h.yield_ms = 1500;
    r.sc.targets.push_back(h);
    r.start();
    cr::Client a("waze", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    const cr::EffectOptions white{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0};
    cr::LayerOptions lo;
    lo.target = "hud";
    lo.contend = true;
    const uint32_t hud = a.effect(lo, white);
    r.pump(1500);
    ok("hud: shown", ea.target["hud"] == "shown");
    r.port.stock_map(0x322, 0x01000251);   /* the media source list */
    r.pump(100);
    ok("hud: gives way to the list", ea.target["hud"] == "waiting" && !r.port.row(0x323, 0x01000400));
    r.port.stock_unmap(0x322, 0x01000251);
    r.pump(3000);
    ok("hud: shown again after it", ea.target["hud"] == "shown");

    lo.yield = false;
    a.set(hud, lo);
    r.pump(20);
    r.port.stock_map(0x322, 0x01000251);   /* the media source list */
    r.pump(3000);
    ok("yield 0: kept shown over the list", ea.target["hud"] == "shown" && r.port.row(0x323, 0x01000400));
    ok("the status names the layer's yield 0",
       has(r.svc->server().status_text(r.now), "effect of waze on hud, content z 0, yield 0: shown"));
    lo.yield = true;
    a.set(hud, lo);
    r.pump(100);
    ok("yield 1: gives way to the list", ea.target["hud"] == "waiting");
    r.port.stock_unmap(0x322, 0x01000251);
    a.drop(hud);
    r.pump(5000);

    Raw old(r.path);
    old.send("{\"op\":\"hello\",\"app\":\"old\",\"proto\":1}");
    old.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"hud\",\"kind\":\"effect\",\"fs\":\"x\",\"contend\":1}");
    r.pump(1500);
    const int k = r.svc->slots().index("hud");
    ok("a client that never sends yield: shown", r.svc->slots().status(k).state == TargetState::Shown);
    r.port.stock_map(0x322, 0x01000251);
    r.pump(100);
    ok("and gives way", r.svc->slots().status(k).state == TargetState::Waiting);
}

/* KOMBI disables the HUD slot (0x323 status 0) while our HUD stands over
 * a 0x321 pop-up (0x01000600) and our row still counts as mapped: the
 * layer is suspended in the same report and the client is told at the
 * next exchange, before any release. A 0 then 1 (our row unmapped) in one
 * drain never shows it in between. */
static void hud_slot_revoked_live()
{
    for (int batched = 0; batched < 2; ++batched) {
        Rig r;
        TargetSpec h;
        h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
        h.yield_slots = {0x321, 0x322};
        h.yield_ms = 1500;
        r.sc.targets.push_back(h);
        r.start();
        cr::Client a("g65", r.path);
        std::vector<std::string> seen;
        Events ea;
        ea.wire(a);
        a.on_layer = [&](uint32_t ref, const std::string &st, const std::string &) { ea.layer[ref] = st; seen.push_back(st); };
        r.clients = {&a};
        r.pump(50);
        const cr::EffectOptions white{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0};
        cr::LayerOptions lo;
        lo.target = "hud";
        lo.contend = true;
        lo.yield = false;   /* stands over the pop-up */
        const uint32_t hud = a.effect(lo, white);
        r.pump(1500);
        r.port.stock_map(0x321, 0x01000600);   /* the Traffic Camera Information pop-up */
        r.pump(200);
        const int k = r.svc->slots().index("hud");
        ok("hud revoke: shown over the 0x321 pop-up", ea.target["hud"] == "shown" && ea.layer[hud] == "shown" &&
                                                     r.port.row(0x321, 0x01000600) && r.port.row(0x323, 0x01000400));
        seen.clear();
        std::vector<SlotInfo> off(1), on(1);
        off[0].slot = on[0].slot = 0x323;
        off[0].content = on[0].content = 0x01000400;
        off[0].status = 0; off[0].map_status = 1;   /* disabled, our row still mapped */
        on[0].status = 1; on[0].map_status = 0;     /* enabled again, ours unmapped */
        r.svc->slots().on_slots(off, r.now);
        if (batched)
            r.svc->slots().on_slots(on, r.now);
        std::string why;
        ok(batched ? "hud revoke, 0 then 1 in one drain: suspended before any tick"
                   : "hud revoke: suspended in the same report, before any tick",
           r.svc->slots().hud_hidden(k) && r.svc->slots().status(k).state == TargetState::Shown);
        r.pump(5);
        ok(batched ? "hud revoke, 0 then 1 in one drain: the client told suspended, never shown in between"
                   : "hud revoke: the client told at the next exchange",
           ea.layer[hud] == "suspended" && std::find(seen.begin(), seen.end(), "shown") == seen.end());
        r.pump(100);
        ok(batched ? "hud revoke, 0 then 1 in one drain: still not shown with our row unmapped"
                   : "hud revoke: stays suspended while disabled",
           std::find(seen.begin(), seen.end(), "shown") == seen.end());
        (void)why;
    }
}

/* A sequence of an animation system without a clock of its own, played on
 * a scene file whose upload overdrew the budget: the service sets the
 * system's time once a tick until the sequence's end, leaves ticks out
 * while the budget is overdrawn and catches up after; the hello says
 * scene_anim 0 where the display cannot play sequences. */
static void scene_sequence_ticks()
{
    char tmpl[] = "/tmp/crs-service-ticks-XXXXXX";
    const std::string root = mkdtemp(tmpl) ? tmpl : "/nonexistent";
    /* 3 MB of blank lines: its upload charged at 2 MB/s */
    const std::string file =
        written(root + "/big.scene", std::string(kGaugeScene) + "sequence intro 3200\n" + std::string(3 << 20, ' ') + "\n");
    Rig r(2 << 20);
    r.sc.targets[1].scene_files = true;
    r.sc.scene_files.root = root;
    r.sc.scene_files.owner = getuid();
    r.start();
    cr::Client a("ticks", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    cr::SceneOptions so;
    so.target = "panel";
    so.file = file;
    so.sha256 = {sha256_file(file)};
    const uint32_t sc = a.scene(so);
    r.pump(400);
    a.edit(sc, "--play intro");
    r.pump(5000);
    const FakeFileScene *f = r.gpu.file("panel");
    ok("ticks: the scene shown, the hello says scene_anim 1", ea.layer[sc] == "shown" && a.takes_scene_anim() && f);
    if (!f)
        return;
    const std::vector<uint64_t> &t = f->times;
    bool steady = t.size() > 3;
    for (size_t i = 2; steady && i + 1 < t.size(); i++)   /* the last one: the end */
        steady = t[i] > t[i - 1] && t[i] - t[i - 1] == uint64_t(f->ticked[i - 1] - f->ticked[i - 2]) &&
                 f->ticked[i - 1] - f->ticked[i - 2] <= 40;
    char name[200];
    std::snprintf(name, sizeof name,
                  "ticks: %zu times set; left out while the upload overdrew the budget (the first a %llu ms jump), "
                  "then once a tick",
                  t.size(), (unsigned long long)(t.size() > 1 ? t[1] - t[0] : 0));
    ok(name, t.size() > 1 && t[0] == 600000 && t[1] - t[0] >= 500 && t.size() < 3200 / 33 && steady);
    ok("ticks: the last at the sequence's end exactly, then none", t.back() == 603200 && !f->ticking());
    const size_t sets = t.size();
    r.pump(1000);
    ok("ticks: nothing set once it ended", f->times.size() == sets);

    r.gpu.no_sequences = true;
    cr::Client b("other", r.path);
    r.clients = {&a, &b};
    r.pump(100);
    ok("a display that cannot play sequences: the hello says scene_anim 0", !b.takes_scene_anim());
    const int removed = std::system(("rm -rf " + root).c_str());
    (void)removed;
}

static void scene_files()
{
    char tmpl[] = "/tmp/crs-service-scenes-XXXXXX";
    const std::string root = mkdtemp(tmpl) ? tmpl : "/nonexistent";
    const std::string gauge = written(root + "/gauge.scene", kGaugeScene);
    const std::string res = written(root + "/gauge.res", "resources");
    const std::string other = written(root + "/other.scene", "scene 0x010004f0\nnode a -\n");
    const std::string outside = written("/tmp/crs-service-outside-" + std::to_string(getpid()) + ".scene", kGaugeScene);
    Rig r;
    r.sc.targets[1].scene_files = true;
    TargetSpec h;
    h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
    r.sc.targets.push_back(h);
    r.sc.scene_files.root = root;
    r.sc.scene_files.owner = getuid();
    r.start();
    const TargetSpec panel = r.sc.targets[1];

    cr::SceneOptions so;
    so.target = "panel";
    so.file = gauge;
    so.res = {res};
    const std::string gsha = sha256_file(gauge), rsha = sha256_file(res);
    so.sha256 = {gsha, rsha};
    {
        Raw raw(r.path);
        raw.send("{\"op\":\"scene\",\"ref\":1,\"target\":\"map\",\"file\":\"" + gauge + "\",\"sha256\":\"" + gsha + "\"}");
        raw.send("{\"op\":\"scene\",\"ref\":2,\"target\":\"panel\",\"file\":\"" + gauge + "\",\"res\":\"" + res +
                 "\",\"sha256\":\"" + gsha + " " + std::string(64, '0') + "\"}");
        raw.send("{\"op\":\"scene\",\"ref\":3,\"target\":\"panel\",\"file\":\"" + outside + "\",\"sha256\":\"" + gsha + "\"}");
        raw.send("{\"op\":\"scene\",\"ref\":4,\"target\":\"panel\",\"file\":\"" + gauge + "\",\"res\":\"" + res +
                 "\",\"sha256\":\"" + gsha + "\"}");
        raw.send("{\"op\":\"edit\",\"ref\":5,\"lines\":\"--hide x\"}");
        /* its layers stay above every canvas's passes (graph.h kCanvasBase) */
        raw.send("{\"op\":\"scene\",\"ref\":6,\"target\":\"panel\",\"file\":\"" + gauge + "\",\"res\":\"" + res +
                 "\",\"sha256\":\"" + gsha + " " + rsha + "\",\"layers\":1,\"layers_order\":-1000000000}");
        r.pump(20);
        const std::string said = raw.events();
        ok("scene files: layers_order below the canvases' render orders refused",
           said.find("\"ref\":6,\"reason\":\"layers_order must be a number from -999737856") != std::string::npos);
        ok("scene files: refused on a target without them, with a resource file's hash not its, from outside the "
           "root, without a hash for each file; edits of none",
           said.find("target map takes no scene files (map_scene_files)") != std::string::npos &&
               said.find("gauge.res's SHA-256 is " + rsha) != std::string::npos &&
               said.find(outside + " is not under") != std::string::npos && said.find("2 SHA-256s") != std::string::npos &&
               said.find("no such scene") != std::string::npos && r.port.requests == 0);
    }

    std::unique_ptr<cr::Client> gone(new cr::Client("gauge", r.path));
    cr::Client &a = *gone, b("other", r.path);
    Events ea, eb;
    ea.wire(a);
    eb.wire(b);
    r.clients = {&a, &b};
    r.pump(50);
    const uint32_t sc = a.scene(so);
    a.edit(sc, "--rotate ^needle_pivot$=0,0,30\n--uniform ^bar$:u_level=0.5\n--hide ^quad$");
    r.pump(10);   /* requested; the HMI maps its own content there before the answer */
    r.port.stock_map(0x203, 0x01000401);
    r.pump(200);
    FakeFileScene *f = r.gpu.file("panel");
    ok("parked behind the stock content: the file loaded, its edits in its first flush, the scene waiting",
       ea.target["panel"] == "parked" && ea.layer[sc] == "waiting" && r.gpu.loads == 1 && gauge_edited(f, 30) &&
           !r.gpu.graph("panel"));
    a.edit(sc, "--rotate ^needle_pivot$=0,0,60");
    r.pump(200);
    ok("an edit while parked is held", gauge_edited(r.gpu.file("panel"), 30));
    r.port.stock_unmap(0x203, 0x01000401);
    r.pump(100);
    ok("the stock content gone: the scene shown, the held edit flushed", ea.target["panel"] == "shown" &&
                                                                             ea.layer[sc] == "shown" &&
                                                                             gauge_edited(r.gpu.file("panel"), 60));
    /* Edits faster than the tick (fps 30): at most a flush a tick, the last one in. */
    FakeFileScene *g = r.gpu.file("panel");
    const uint64_t before = g->flushes;
    for (int i = 1; i <= 10; i++) {
        a.edit(sc, "--rotate ^needle_pivot$=0,0," + std::to_string(60 + i));
        r.pump(5);
    }
    const uint64_t burst = g->flushes - before;
    r.pump(100);
    char burst_name[160];
    std::snprintf(burst_name, sizeof burst_name, "ten edits 5 ms apart: %llu flushes in their 50 ms (a tick 33 ms), the last edit in",
                  (unsigned long long)burst);
    ok(burst_name, burst >= 1 && burst <= 2 && gauge_edited(g, 70));
    a.edit(sc, "--rotate ^needle_pivot$=0,0,60");
    r.pump(100);
    a.edit(sc, "--play sweep\n--play nowhere");
    r.pump(100);
    ok("--play: the hello says the service takes it; the file's sequence started once, an unknown one reported",
       a.takes_scene_anim() && r.gpu.file("panel") &&
           r.gpu.file("panel")->played == std::vector<std::string>({"play sweep"}) &&
           has(ea.errors, "edit: '--play nowhere' changed nothing: no animation sequence nowhere"));

    /* The service restarts: the client makes the scene again with its edits. */
    r.svc.reset();
    r.pump(100);
    r.start();
    ea.layer.clear();
    r.pump(1500);
    ok("after a restart the client's scene and kept edits are back", ea.layer[sc] == "shown" && r.gpu.loads == 2 &&
                                                                         gauge_edited(r.gpu.file("panel"), 60));
    ok("and its --play not sent again", r.gpu.file("panel") && r.gpu.file("panel")->played.empty());
    a.edit(sc, "--play sweep");   /* the service keeps none either (published again, below) */
    r.pump(100);

    cr::LayerOptions pl;
    pl.target = "panel";
    const cr::EffectOptions red{"#version 100\nvoid main(){gl_FragColor=vec4(1.0,0.0,0.0,1.0);}", "", 0};
    const uint32_t fx = b.effect(pl, red);
    Raw raw(r.path);
    raw.send("{\"op\":\"scene\",\"ref\":1,\"target\":\"panel\",\"file\":\"" + gauge + "\",\"sha256\":\"" + gsha + "\"}");
    r.pump(100);
    ok("another client's layer on the panel waits for the scene, named by its client; a second scene there is refused",
       eb.layer[fx] == "waiting" &&
           has(r.svc->server().status_text(r.now), "layer 2 effect of other on panel, content z 0: waiting - scene of gauge") &&
           raw.events().find("the target has a scene file already") != std::string::npos && ea.layer[sc] == "shown");
    cr::LayerOptions own = pl;
    own.klass = "overlay";
    const uint32_t ofx = a.effect(own, red);
    r.pump(50);
    ok("the scene's own client's layer there waits for it, named by its ref",
       has(r.svc->server().status_text(r.now), "effect of gauge on panel, overlay z 0: waiting - scene " + std::to_string(sc)));
    a.drop(ofx);

    /* Published again: the stock HMI takes the slot, the HUD (the same scene
     * id) is shown meanwhile, then the panel's slot is free again. */
    r.port.steal(panel);
    r.pump(100);
    cr::LayerOptions hl;
    hl.target = "hud";
    const uint32_t hfx = b.effect(hl, red);
    r.pump(1500);
    ok("the HUD shown in the meantime: the panel's file scene unpublished for its scene id",
       eb.target["hud"] == "shown" && !r.gpu.file("panel") && ea.layer[sc] == "waiting");
    b.drop(hfx);
    r.pump(3500);
    r.port.free_slot(panel);
    r.pump(1500);
    ok("the panel published again: the file loaded again with every kept edit", ea.layer[sc] == "shown" &&
                                                                                r.gpu.loads == 3 &&
                                                                                gauge_edited(r.gpu.file("panel"), 60));
    ok("and no sequence played again", r.gpu.file("panel") && r.gpu.file("panel")->played.empty());

    a.drop(sc);
    r.pump(1500);
    ok("the scene dropped: the panel published again with the layers, the other client's shown",
       eb.layer[fx] == "shown" && r.gpu.graph("panel") && !r.gpu.file("panel"));

    cr::SceneOptions wrong = so;
    wrong.file = other;
    wrong.res.clear();
    wrong.sha256 = {sha256_file(other)};
    const uint32_t bad = a.scene(wrong);
    r.pump(5000);
    ok("a file of another scene id: the scene in error, the layers back", ea.layer[bad] == "error" &&
                                                                          eb.layer[fx] == "shown" && r.gpu.graph("panel"));
    a.drop(bad);
    const uint32_t sc2 = a.scene(so);
    a.edit(sc2, "--hide ^nothing$\n--spin x\n--rotate ^needle_pivot$=0,0,10");
    r.pump(1500);
    ok("edits: a malformed line refused and one that changes nothing reported, each named; the rest applied",
       has(ea.errors, "edit: '--spin x': unknown kind --spin") &&
           has(ea.errors, "edit: '--hide ^nothing$' changed nothing: no node matches") && ea.layer[sc2] == "shown" &&
           r.gpu.file("panel") && r.gpu.file("panel")->shown.pose.at("needle_pivot r")[2] == 10);

    /* Another file for the scene, in place. */
    const std::string gauge2 = written(root + "/gauge2.scene", std::string(kGaugeScene) + "node extra -\n");
    cr::SceneOptions so2 = so;
    so2.file = gauge2;
    so2.sha256 = {sha256_file(gauge2), rsha};
    const int requests = r.port.requests, releases = r.port.releases, loads = r.gpu.loads;
    ea.layer[sc2] = "";
    a.scene(sc2, so2);
    a.edit(sc2, "--rotate ^needle_pivot$=0,0,5");
    r.pump(200);
    const FakeFileScene *f2 = r.gpu.file("panel");
    ok("a file replaced in place: loaded, the slot neither released nor asked for again, the old edits gone, "
       "shown told again",
       r.port.requests == requests && r.port.releases == releases && r.gpu.loads == loads + 1 && f2 &&
           f2->names[FileScene::Node].size() == 7 && f2->shown.pose.at("needle_pivot r")[2] == 5 &&
           ea.layer[sc2] == "shown" && has(r.svc->server().status_text(r.now), "gauge2.scene and 1 resource files") &&
           has(r.svc->server().status_text(r.now), "1 edit lines kept"));

    /* The client goes, nothing else wants the panel: the scene lingers. */
    b.drop(fx);
    r.clients = {&b};
    gone.reset();
    r.pump(1000);
    ok("the client gone: the scene kept through the linger", eb.target["panel"] == "lingering" && r.gpu.file("panel"));
    r.pump(2500);
    ok("then released and unpublished", eb.target["panel"] == "idle" && !r.gpu.file("panel") && !r.gpu.graph("panel"));
    unlink(outside.c_str());
    const int removed = std::system(("rm -rf " + root).c_str());
    (void)removed;
}

/* over_order (PROTOCOL.md "Layers over a scene file"): the overlay layer in
 * the graph's over band from that order, the content layer under it from
 * layers_order; without over_order, no band and both from layers_order. */
static void over_band()
{
    char tmpl[] = "/tmp/crs-service-band-XXXXXX";
    const std::string root = mkdtemp(tmpl) ? tmpl : "/nonexistent";
    const std::string gauge = written(root + "/gauge.scene", kGaugeScene);
    Rig r;
    r.sc.targets[1].scene_files = true;
    r.sc.scene_files.root = root;
    r.sc.scene_files.owner = getuid();
    r.start();
    cr::Client a("design", r.path);
    Events ea;
    ea.wire(a);
    r.clients = {&a};
    r.pump(50);
    for (int with = 1; with >= 0; with--) {
        cr::SceneOptions so;
        so.target = "panel";
        so.file = gauge;
        so.sha256 = {sha256_file(gauge)};
        so.layers = true;
        so.layers_order_set = true;
        so.layers_order = -100;
        so.over_order_set = with != 0;
        so.over_order = 100000;
        const uint32_t sc = a.scene(so);
        const cr::EffectOptions fill{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0};
        cr::LayerOptions cl, ol;
        cl.target = ol.target = "panel";
        cl.x = ol.x = 100; cl.y = ol.y = 100; cl.w = ol.w = 200; cl.h = ol.h = 100;
        ol.klass = "overlay";
        const uint32_t content = a.effect(cl, fill), overlay = a.effect(ol, fill);
        r.pump(1500);
        FakeGraph *g = r.gpu.graph("panel");
        int under = 0, over = 0;
        if (g)
            for (const auto &kv : g->pending.quads)
                (kv.second.order >= kOverBand ? over : under)++;
        ok(with ? "over_order: the band from it, the overlay layer in it, the content layer under it"
                : "no over_order: no band, both layers from layers_order",
           ea.layer[sc] == "shown" && ea.layer[content] == "shown" && ea.layer[overlay] == "shown" && g && g->over_file &&
               g->over_order == -100 && g->band_on == (with != 0) && (!with || g->band_base == 100000) &&
               under == (with ? 1 : 2) && over == (with ? 1 : 0));
        if (with)
            ok("the status names the band", has(r.svc->server().status_text(r.now), "overlay and alert from 100000"));
        a.drop(content);
        a.drop(overlay);
        a.drop(sc);
        r.pump(1500);
    }
}

/* A scene with layers 1 (PROTOCOL.md "Layers over a scene file", "host"):
 * the target's layers drawn over the file in a graph of its own past the
 * file's passes, edits flushed with them; a host of the map told to every
 * client, refused for the scene's own target, outside its target, by a
 * second scene's host and without layers, ended by layers 0; a producer
 * moving its video from the map to the host's rect, drawn over the file, the
 * map released; hidden; the scene, its edits and host back after a service
 * restart; dropped, the host ended and the layers in a plain scene again; a
 * backend drawing nothing over files: the layers wait, the file shown. */
static void layers_and_hosting()
{
    char tmpl[] = "/tmp/crs-service-hosting-XXXXXX";
    const std::string root = mkdtemp(tmpl) ? tmpl : "/nonexistent";
    const std::string gauge = written(root + "/gauge.scene", kGaugeScene);
    Rig r;
    r.sc.targets[1].scene_files = true;
    r.sc.scene_files.root = root;
    r.sc.scene_files.owner = getuid();
    r.start();
    cr::Client a("design", r.path), b("producer", r.path);
    Events ea, eb;
    ea.wire(a);
    eb.wire(b);
    std::vector<cr::Host> told;
    b.on_host = [&told](const cr::Host &h) { told.push_back(h); };
    r.clients = {&a, &b};
    r.pump(50);

    cr::LayerOptions ml;
    ml.target = "map";
    ml.contend = true;
    uint32_t video = b.video(ml, cr::VideoOptions());
    const std::vector<uint8_t> f1 = atlas(1);
    b.frame(video, f1.data(), f1.size(), 1);
    r.pump(1500);
    ok("hosting: the producer's map shown", eb.layer[video] == "shown" && eb.target["map"] == "shown");

    cr::SceneOptions so;
    so.target = "panel";
    so.file = gauge;
    so.sha256 = {sha256_file(gauge)};
    so.layers = true;
    const uint32_t sc = a.scene(so);
    a.edit(sc, "--rotate ^needle_pivot$=0,0,30");
    cr::LayerOptions pl;
    pl.target = "panel";
    pl.klass = "overlay";
    pl.x = 700; pl.y = 160; pl.w = 560; pl.h = 400;
    const cr::EffectOptions fade{"#version 100\nvoid main(){gl_FragColor=vec4(0.0);}", "", 0};
    const uint32_t edge = a.effect(pl, fade);
    r.pump(1500);
    FakeGraph *g = r.gpu.graph("panel");
    ok("layers 1: the file loaded, the layers drawn over it past its one pass, its edits flushed",
       ea.layer[sc] == "shown" && ea.layer[edge] == "shown" && r.gpu.file("panel") && g && g->over_file &&
           g->over_order == 1 && g->visible().size() == 1 && gauge_edited_turn(r.gpu.file("panel"), 30));
    ok("the status names it",
       has(r.svc->server().status_text(r.now), "1 edit lines kept; layers over it: shown"));

    cr::Host h;
    h.target = "map";
    h.x = 700; h.y = 160; h.w = 560; h.h = 400;
    h.src_x = 264; h.src_y = 40; h.src_w = 560; h.src_h = 400;
    a.host(sc, h);
    r.pump(50);
    ok("it hosts the map: the producer told where",
       b.hosts.count("map") && b.hosts["map"].into == "panel" && b.hosts["map"].w == 560 &&
           b.hosts["map"].src_x == 264 && b.hosts["map"].shown && !told.empty());
    {
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
        raw.send("{\"op\":\"host\",\"ref\":9,\"target\":\"map\",\"x\":0,\"y\":0,\"w\":10,\"h\":10}");
        r.pump(50);
        ok("a client after it is told too; a host without a scene refused",
           raw.events().find("\"ev\":\"host\",\"target\":\"map\",\"into\":\"panel\"") != std::string::npos &&
               raw.in.find("no such scene") != std::string::npos);
    }
    cr::Host own = h;
    own.target = "panel";
    ok("its own target: refused by the client, nothing sent", !a.host(sc, own));
    cr::Host outside = h;
    outside.x = 1800;
    a.host(sc, outside);
    r.pump(50);
    ok("a rect outside the panel refused, and the scene's host of the map ended with it",
       has(ea.errors, "host: x, y, w, h must lie inside panel") && !b.hosts.count("map") && told.back().into.empty());
    cr::Host past = h;
    past.src_x = 800;
    a.host(sc, past);
    r.pump(50);
    ok("a part outside the map refused", has(ea.errors, "host: src_x, src_y, src_w, src_h must lie inside map"));
    a.host(sc, h);
    r.pump(50);
    ok("hosted again", b.hosts.count("map") && b.hosts["map"].x == 700);

    /* The producer moves its video to the host's rect: one layer, cropped. */
    b.drop(video);
    cr::LayerOptions hl;
    hl.target = "panel";
    hl.x = h.x; hl.y = h.y; hl.w = h.w; hl.h = h.h;
    cr::VideoOptions crop;
    crop.w = 560;
    crop.h = 400;
    crop.stall_ms = 600000;   /* one frame for the whole test */
    video = b.video(hl, crop);
    std::vector<uint8_t> f2(560 * 600, 90);
    b.frame(video, f2.data(), f2.size(), 2);
    r.pump(2000);
    g = r.gpu.graph("panel");
    ok("the producer's video over the file in the host's rect, under the scene owner's overlay; the map released",
       eb.layer[video] == "shown" && g && g->over_file && g->visible().size() == 2 && eb.target["map"] == "idle" &&
           r.gpu.file("panel"));
    a.edit(sc, "--rotate ^needle_pivot$=0,0,45");
    r.pump(100);
    ok("edits flush with the layers", gauge_edited_turn(r.gpu.file("panel"), 45));

    /* The host's edge: two quads over the producer's video draw its rows 2
     * in from its top and bottom on past its rect, held within the panel
     * (160 below it), the picture fading into them; out of range refused;
     * without it, none. */
    cr::Host eh = h;
    eh.edge_top = 50;
    eh.edge_bottom = 400;
    eh.edge_fade = 36;
    eh.edge_dim = 160;
    eh.edge_blur = 9;
    a.host(sc, eh);
    r.pump(100);
    g = r.gpu.graph("panel");
    std::vector<FakeQuad> edges;
    for (int q : g->visible())
        if (g->shown.quads.at(q).uniforms.count("u_edge"))
            edges.push_back(g->shown.quads.at(q));
    ok("an edge: two quads over the video, 50 up and 160 down (the panel's end), the picture fading into them over 36",
       g->visible().size() == 4 && edges.size() == 2 && edges[0].r.x == 700 && edges[0].r.w == 560 && edges[0].r.y == 110 &&
           edges[0].r.h == 86 && edges[1].r.y == 524 && edges[1].r.h == 196 &&
           edges[0].uniforms["u_edge"] == std::vector<float>({2.5f, 50, -36, 36}) &&
           edges[1].uniforms["u_edge"] == std::vector<float>({397.5f, -36, 160, 36}) &&
           edges[0].uniforms["u_look"] == std::vector<float>({160, 9}) && edges[0].uniforms["u_opacity"][0] > 0 &&
           eb.layer[video] == "shown" && has(r.svc->server().status_text(r.now), "its edge 50 up and 400 down"));
    cr::Host blurry = eh;
    blurry.edge_blur = 33;
    a.host(sc, blurry);
    r.pump(100);
    ok("an edge out of range refused", has(ea.errors, "host: edge_blur must be a number from 0 to 32"));
    a.host(sc, h);
    r.pump(100);
    ok("hosted again without an edge: no edge quads", b.hosts.count("map") && g->visible().size() == 2);

    /* The video's write refused: it holds the target (a half-written
     * buffer); the file's edits flush all the same. */
    g->write_budget = 0;
    std::vector<uint8_t> f3(560 * 600, 160);
    b.frame(video, f3.data(), f3.size(), 3);
    r.pump(100);
    const uint64_t held_flushes = g->flushes;
    a.edit(sc, "--rotate ^needle_pivot$=0,0,50");
    r.pump(100);
    ok("a video holding the target over the file: the file's edits flush all the same",
       gauge_edited_turn(r.gpu.file("panel"), 50) && g->flushes > held_flushes);
    g->write_budget = -1;
    b.frame(video, f2.data(), f2.size(), 4);
    r.pump(300);
    ok("its writes allowed again: the video whole again", eb.layer[video] == "shown");
    a.edit(sc, "--rotate ^needle_pivot$=0,0,45");
    r.pump(100);

    h.shown = false;
    a.host(sc, h);
    r.pump(50);
    ok("hidden: told", b.hosts.count("map") && !b.hosts["map"].shown);
    h.shown = true;
    a.host(sc, h);

    r.svc.reset();
    r.pump(100);
    ok("the service gone: no host known", b.hosts.empty());
    r.start();
    ea.layer.clear();
    r.pump(1000);
    b.frame(video, f2.data(), f2.size(), 3);   /* the producer's next frame: the last one whole again */
    r.pump(1000);
    ok("after a restart: the scene, its edits and its host back, the video over it",
       ea.layer[sc] == "shown" && gauge_edited_turn(r.gpu.file("panel"), 45) && b.hosts.count("map") &&
           b.hosts["map"].shown && r.gpu.graph("panel") && r.gpu.graph("panel")->over_file &&
           eb.layer[video] == "shown");

    so.layers = false;
    a.scene(sc, so);
    r.pump(1500);
    ok("layers 0: the host ended, the layers waiting, a host refused by the client",
       !b.hosts.count("map") && told.back().into.empty() && eb.layer[video] == "waiting" && !a.host(sc, h));
    /* What the client keeps: not the ended host (replaced, layers 0). */
    r.svc.reset();
    r.pump(100);
    r.start();
    r.pump(1500);
    ok("after a restart the client sends no host the scene's replacement ended",
       !has(ea.errors, "host: a scene hosts only with layers 1") && !b.hosts.count("map"));
    so.layers = true;
    a.scene(sc, so);
    a.host(sc, h);
    r.pump(1500);
    b.frame(video, f2.data(), f2.size(), 5);
    r.pump(300);
    ok("layers 1 again: hosted, the video shown", b.hosts.count("map") && eb.layer[video] == "shown");

    /* A host refused is not kept by the client either: not sent again. */
    a.host(sc, outside);
    r.pump(50);
    const auto refusals = [&ea]() {
        return std::count(ea.errors.begin(), ea.errors.end(), std::string("host: x, y, w, h must lie inside panel"));
    };
    const long before_restart = refusals();
    r.svc.reset();
    r.pump(100);
    r.start();
    r.pump(1500);
    ok("a refused host: the host ended, and not sent again after a restart",
       before_restart == 2 && refusals() == 2 && !b.hosts.count("map"));
    b.frame(video, f2.data(), f2.size(), 6);   /* the producer's next frame after the restart */
    r.pump(100);

    /* A file that fails to load ends what the scene hosted. */
    a.host(sc, h);
    r.pump(1500);
    const bool hosted_before = b.hosts.count("map") != 0;
    r.gpu.fail_loads = true;
    a.scene(sc, so);
    a.host(sc, h);
    r.pump(1500);
    ok("a file that fails to load: its host ended, told, and gone from the status",
       hosted_before && ea.layer[sc] == "error" && !b.hosts.count("map") &&
           !has(r.svc->server().status_text(r.now), "hosts map"));
    r.gpu.fail_loads = false;
    a.scene(sc, so);
    r.pump(1500);
    ok("the file replaced: shown, nothing hosted until it says so", ea.layer[sc] == "shown" && !b.hosts.count("map"));

    a.drop(sc);
    r.pump(1500);
    g = r.gpu.graph("panel");
    ok("the scene dropped: the host ended, the layers in a plain scene",
       !b.hosts.count("map") && told.back().into.empty() && g && !g->over_file && eb.layer[video] == "shown" &&
           !r.gpu.file("panel"));

    r.gpu.refuse_layers = true;
    const uint32_t sc2 = a.scene(so);
    r.pump(1500);
    ok("a backend drawing nothing over files: the file shown, the layers waiting for it",
       ea.layer[sc2] == "shown" && eb.layer[video] == "waiting" && r.gpu.file("panel") && !r.gpu.graph("panel"));
    a.host(sc2, h);
    r.pump(100);
    ok("and a host there refused, nobody told: the producer stays where it is drawn",
       has(ea.errors, "host: the display draws no layers over this scene") && !b.hosts.count("map"));
    {
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw3\",\"proto\":1}");
        raw.send("{\"op\":\"host\",\"ref\":7,\"target\":\"map\",\"x\":0,\"y\":0,\"w\":10,\"h\":10,\"src_x\":0}");
        r.pump(50);
        ok("a host's error names its target", raw.events().find("\"op\":\"host\",\"ref\":7,\"target\":\"map\"") !=
                                                  std::string::npos);
    }
    const int removed = std::system(("rm -rf " + root).c_str());
    (void)removed;
}

/* Preload with the C++ client: the hello says the service knows it; a
 * hidden preload layer has its target fetched and not mapped (loaded, in
 * the status too); shown, the target is mapped with no second fetch;
 * hidden again, unmapped after the linger and loaded, not released; the
 * service restarting under the client, the field is sent again and the
 * target loaded again; preload 0 releases it. A loaded target with nothing
 * to flush leaves the loop at four ticks a second; wanted and waiting for
 * its slot, a write the budget holds ticks it at the frame rate. */
static void preload()
{
    Rig r;
    cr::Client c("preload", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("preload: the hello says the service knows preload", e.ready == 1 && c.takes_preload());
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = lo.h = 64;
    lo.visible = false;
    lo.preload = true;
    cr::ImageOptions io;
    io.w = io.h = 64;
    const uint32_t img = c.image(lo, io);
    std::vector<uint8_t> px(64 * 64 * 4, 200);
    c.pixels(img, {}, px.data(), px.size());
    r.pump(300);
    ok("preload: a hidden preload layer: its target loaded, fetched and not mapped",
       e.target["panel"] == "loaded" && e.layer[img] == "hidden" && r.port.loads == 1 && r.port.requests == 0 &&
           !r.port.row(0x203, 0x01000400));
    ok("preload: the status names the target loaded",
       has(r.svc->server().status_text(r.now), "target panel: slot 0x203 scene 0x1000400 1920x720: loaded; scene "
                                               "fetched, not mapped (preload)"));
    lo.visible = true;
    c.set(img, lo);
    r.pump(1000);   /* the map spaced 1 s from the load */
    ok("preload: made visible: shown, mapped with no second fetch", e.layer[img] == "shown" &&
                                                                      e.target["panel"] == "shown" &&
                                                                      r.port.remaps == 1 && r.port.loads == 1 &&
                                                                      r.port.requests == 0);
    lo.visible = false;
    c.set(img, lo);
    r.pump(4000);
    ok("preload: hidden again: unmapped after the linger, loaded, not released",
       e.target["panel"] == "loaded" && r.port.releases == 0 && !r.port.row(0x203, 0x01000400));
    ok("preload: loaded with nothing to flush: the loop ticks four times a second",
       r.svc->timeout_ms(r.now) == 250 && !r.svc->compositor().pending(1));
    r.svc.reset();
    r.start();
    e.target.clear();
    r.pump(2000);
    ok("preload: the service restarted: the client sends preload again, the target loaded again",
       e.ready == 2 && e.target["panel"] == "loaded" && r.port.loads == 2 && r.port.requests == 0);
    lo.preload = false;
    c.set(img, lo);
    r.pump(100);
    ok("preload: preload 0: released", e.target["panel"] == "idle" && r.port.releases == 1);

    /* Wanted while loaded, its slot held by another app's content: its
     * writes the budget holds wait at the pacer's deadline until they go. */
    Rig b(100 * 1024);
    cr::Client d("preload", b.path);
    Events f;
    f.wire(d);
    b.clients = {&d};
    b.pump(50);
    cr::LayerOptions big = lo;
    big.preload = true;
    big.visible = false;
    big.w = big.h = 256;
    io.w = io.h = 256;
    const uint32_t pic = d.image(big, io);
    std::vector<uint8_t> whole(256 * 256 * 4, 90);
    d.pixels(pic, {}, whole.data(), whole.size());
    b.pump(300);
    b.port.stock_map(0x203, 0x02000001);
    big.visible = true;
    d.set(pic, big);
    b.pump(1500);
    const bool waits = f.target["panel"] == "waiting" && b.svc->slots().loaded(1);
    whole.assign(whole.size(), 91);
    d.pixels(pic, {}, whole.data(), whole.size());
    b.pump(10);
    const bool held = b.svc->compositor().pending(1), paced = b.svc->timeout_ms(b.now) == 250;
    b.pump(700);
    const bool soon = b.svc->compositor().pending(1) && b.svc->timeout_ms(b.now) < 250;
    ok("preload: wanted while loaded, the slot another app's: a write held by the budget wakes at its pacer deadline",
       waits && held && paced && soon);
    b.pump(5000);
    ok("preload: once it has gone, idle again", !b.svc->compositor().pending(1) && b.svc->timeout_ms(b.now) == 250);
}

/* The updates a second the service's only video layer is clocked at now;
 * 999: none. */
static uint32_t video_clock(Rig &r)
{
    for (const Layer *l : r.svc->compositor().layers())
        if (!std::strcmp(l->kind(), "video"))
            return static_cast<const VideoLayer *>(l)->clock_fps();
    return 999;
}

/* others_fps with the C++ client: the hello says the service knows it; a
 * video alone keeps its own rate and its client gets no fps_cap event; a
 * hidden layer with others_fps holds nothing; shown, the other client's
 * video is written at most that often and its client told (with the app),
 * the requesting client's own video not held and it told nothing; below 15
 * counts as 15; hidden, set back to 0, dropped, or its client gone: the
 * video back at its own rate and its client told 0. The service
 * restarting: the held client told 0 as its connection goes, and held
 * again once the request is shown again. */
static void others_fps()
{
    Rig r;
    cr::Client w("waze", r.path);
    std::unique_ptr<cr::Client> k(new cr::Client("cluster", r.path));
    Events ew, ek;
    ew.wire(w);
    ek.wire(*k);
    std::vector<std::string> caps;
    int cluster_caps = 0;
    w.on_fps_cap = [&](unsigned fps, const std::string &app) { caps.push_back(std::to_string(fps) + " " + app); };
    k->on_fps_cap = [&](unsigned, const std::string &) { cluster_caps++; };
    r.clients = {&w, k.get()};
    r.pump(50);
    ok("others_fps: the hello says the service knows others_fps", w.takes_others_fps() && k->takes_others_fps());
    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    const uint32_t map = w.video(lo, cr::VideoOptions());
    int seed = 1;
    /* frames offered 100 a second for ms: the map's writes a second */
    auto rate = [&](int64_t ms) {
        const uint64_t before = r.svc->compositor().write_stats(0).frames;
        for (int64_t t = 0; t < ms; t += 10) {
            const std::vector<uint8_t> f = atlas(seed++);
            w.frame(map, f.data(), f.size(), (uint64_t)seed);
            r.pump(10);
        }
        return (unsigned)((r.svc->compositor().write_stats(0).frames - before) * 1000 / (uint64_t)ms);
    };
    rate(600);
    unsigned alone = rate(2000);
    ok("others_fps: a video alone: at its own 30 a second, no fps_cap event", ew.layer[map] == "shown" &&
                                                                                 alone >= 28 && alone <= 31 &&
                                                                                 caps.empty() &&
                                                                                 video_clock(r) == 30);

    cr::LayerOptions pl;
    pl.target = "panel";
    pl.w = pl.h = 64;
    pl.visible = false;
    pl.others_fps = 20;
    cr::ImageOptions io;
    io.w = io.h = 64;
    const uint32_t img = k->image(pl, io);
    std::vector<uint8_t> px(64 * 64 * 4, 200);
    k->pixels(img, {}, px.data(), px.size());
    unsigned hidden = rate(1000);
    ok("others_fps: the request hidden: nothing held", hidden >= 28 && caps.empty() && video_clock(r) == 30);

    pl.visible = true;
    k->set(img, pl);
    for (int i = 0; i < 100 && ek.layer[img] != "shown"; i++)
        r.pump(10);
    const unsigned held = rate(2000);
    ok("others_fps: shown: the other client's video written at most 20 a second, its client told who asks",
       ek.layer[img] == "shown" && held >= 18 && held <= 21 && video_clock(r) == 20 &&
           caps == std::vector<std::string>{"20 cluster"} && w.fps_cap == 20 && w.fps_cap_app == "cluster");
    ok("others_fps: the requesting client told nothing", k->fps_cap == 0 && cluster_caps == 0);
    ok("others_fps: the status names the request",
       r.svc->server().status_text(r.now).find("others_fps: cluster layer ") != std::string::npos);

    pl.others_fps = 5;
    k->set(img, pl);
    r.pump(50);
    ok("others_fps: below 15 counts as 15", w.fps_cap == 15 && video_clock(r) == 15);

    pl.visible = false;
    k->set(img, pl);
    r.pump(50);
    ok("others_fps: hidden: released, its client told 0",
       w.fps_cap == 0 && caps.back() == "0 " && video_clock(r) == 30);
    const unsigned back = rate(1000);
    ok("others_fps: and back at 30 a second", back >= 28 && back <= 31);

    pl.visible = true;
    pl.others_fps = 20;
    k->set(img, pl);
    r.pump(100);
    const bool again = w.fps_cap == 20;
    pl.others_fps = 0;
    k->set(img, pl);
    r.pump(50);
    ok("others_fps: set back to 0: released", again && w.fps_cap == 0 && video_clock(r) == 30);

    pl.others_fps = 20;
    k->set(img, pl);
    r.pump(100);
    const bool third = w.fps_cap == 20;
    k->drop(img);
    r.pump(50);
    ok("others_fps: the layer dropped: released", third && w.fps_cap == 0 && video_clock(r) == 30);

    const uint32_t img2 = k->image(pl, io);
    k->pixels(img2, {}, px.data(), px.size());
    r.pump(200);
    const bool fourth = w.fps_cap == 20 && video_clock(r) == 20;
    r.svc.reset();
    r.start();
    r.pump(10);
    const bool restart_released = caps.back() == "0 ";
    for (int i = 0; i < 300 && w.fps_cap != 20; i++)
        r.pump(10);
    ok("others_fps: the service restarted: told 0 as the connection goes, held again once the request is shown",
       fourth && restart_released && w.fps_cap == 20);
    r.clients = {&w};
    k.reset();
    r.pump(100);
    ok("others_fps: its client gone: released", w.fps_cap == 0 && caps.back() == "0 " && video_clock(r) == 30);
}

/* PROTOCOL.md "Render state" and "Mipmaps", over the socket with the C++
 * client: the hello says the service takes them; an asset with a
 * mipmapped, mirrored, anisotropic sampler, an effect layer blending
 * premultiplied without writing alpha, changed in place, and a mesh part
 * with its own depth test and blending, made again with all of it after a
 * service restart; malformed fields refused with an error event and
 * nothing made. */
static void render_state_and_samplers()
{
    Rig r;
    cr::Client c("gauges", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("render state: the hello says the service takes render state and samplers",
       c.takes_render_state() && c.takes_samplers());
    cr::AssetOptions ao;
    ao.target = "panel";
    ao.w = 64;
    ao.h = 32;
    cr::SamplerOptions so;
    so.sampling = "trilinear";
    so.wrap_u = "mirror";
    so.wrap_v = "repeat";
    so.anisotropy = 8;
    const uint32_t dial = c.asset(ao, so);
    std::vector<uint8_t> px(64 * 32 * 4, 180);
    c.pixels(dial, {}, px.data(), px.size());
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.x = 100;
    lo.y = 100;
    lo.w = 64;
    lo.h = 32;
    cr::RenderState glow;
    glow.blend = "premultiplied";
    glow.color_mask = "rgb";
    const uint32_t fx = c.effect(lo,
                                 cr::EffectOptions{"#version 100\nprecision mediump float;\nuniform sampler2D u_dial;\n"
                                                   "varying vec2 v_uv;\nvoid main(){gl_FragColor=texture2D(u_dial,v_uv);}",
                                                   "", 0},
                                 false, glow);
    c.bind(fx, "u_dial", dial);
    cr::LayerOptions ml = lo;
    ml.x = 600;
    ml.w = 400;
    ml.h = 300;
    cr::MeshOptions mo;
    mo.cz = 6;
    const uint32_t box = c.mesh(ml, mo);
    cr::PartOptions po;
    po.vs = "#version 100\nattribute vec3 a_position;\nattribute vec3 a_normal;\nuniform mat4 u_mvp;\n"
            "varying vec3 v_n;\nvoid main(){v_n=a_normal;gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 100\nprecision mediump float;\nvarying vec3 v_n;\nvoid main(){gl_FragColor=vec4(v_n,1.0);}";
    cr::RenderState decal;
    decal.depth_func = "greater_equal";
    decal.depth_write = 0;
    decal.blend_src = "one";
    decal.blend_dst = "one";
    decal.blend_op = "max";
    ok("render state: a part with its own render state is taken",
       c.part(box, 1, po, decal) && c.geometry(box, 1, cube()));
    r.pump(400);
    auto check = [&](const char *when, bool rgb_only) {
        FakeGraph *g = r.gpu.graph("panel");
        const FakeBuffer *b = nullptr;
        const FakeQuad *q = nullptr;
        const FakePart *p = nullptr;
        if (g) {
            for (const auto &kv : g->shown.buffers)
                if (kv.second.w == 64 && kv.second.h == 32)
                    b = &kv.second;
            for (const auto &kv : g->shown.quads)
                if (kv.second.textures.count("u_dial"))
                    q = &kv.second;
            for (const auto &kv : g->shown.parts)
                p = &kv.second;
        }
        const uint8_t mask = rgb_only ? (kMaskR | kMaskG | kMaskB) : kMaskRGBA;
        ok((std::string("render state: ") + when + ": the asset with every level and its sampler").c_str(),
           b && b->levels == 7 && b->sampler.sampling == Sampling::Trilinear && b->sampler.u == Wrap::Mirror &&
               b->sampler.v == Wrap::Repeat && b->sampler.anisotropy == 8 && b->mips.back().size() == 4 &&
               b->mips.back()[0] == 180);
        ok((std::string("render state: ") + when + ": the effect layer blends as asked").c_str(),
           q && q->look.blending() == blend_state(Blend::Premultiplied) && q->look.color_mask == mask);
        ok((std::string("render state: ") + when + ": the part drawn as asked").c_str(),
           p && p->look.depth_test() == DepthFunc::GreaterEqual && !p->look.depth_writes() &&
               p->look.blending().src == BlendFactor::One && p->look.blending().op == BlendOp::Max);
    };
    check("made", true);
    cr::RenderState all;
    all.blend = "premultiplied";
    c.set_look(fx, all);
    r.pump(50);
    check("set_look", false);
    r.svc.reset();
    r.start();
    r.pump(3000);
    check("after a service restart", false);
    ok("render state: no error so far", e.errors.empty());

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"blend_src\":\"src_color\"}");
    raw.send("{\"op\":\"layer\",\"ref\":2,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"color_mask\":\"rgbx\"}");
    raw.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"blend\":\"none\",\"blend_op\":\"max\"}");
    raw.send("{\"op\":\"asset\",\"ref\":4,\"target\":\"panel\",\"w\":8,\"h\":8,\"sampling\":\"anisotropic\"}");
    raw.send("{\"op\":\"asset\",\"ref\":5,\"target\":\"panel\",\"w\":8,\"h\":8,\"anisotropy\":2.5}");
    raw.send("{\"op\":\"asset\",\"ref\":6,\"target\":\"panel\",\"w\":8,\"h\":8,\"wrap_v\":\"spiral\"}");
    raw.send("{\"op\":\"layer\",\"ref\":7,\"target\":\"panel\",\"kind\":\"mesh\"}");
    raw.send("{\"op\":\"part\",\"ref\":7,\"part\":1,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\",\"depth\":0,\"depth_func\":\"less\"}");
    raw.send("{\"op\":\"part\",\"ref\":7,\"part\":2,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\",\"depth_func\":\"sometimes\"}");
    r.pump(50);
    const std::string ev = raw.events();
    auto refused = [&](const char *op, int ref, const char *why) {
        return ev.find(std::string("\"op\":\"") + op + "\",\"ref\":" + std::to_string(ref) + ",\"reason\":\"" + why) !=
               std::string::npos;
    };
    ok("render state: a colour blend factor RAMSES 19 lacks is refused",
       refused("layer", 1, "blend_src must be zero, one, src_alpha"));
    ok("render state: a malformed colour mask is refused", refused("layer", 2, "color_mask must be"));
    ok("render state: blend factors with blend none are refused", refused("layer", 3, "blend none takes no"));
    ok("render state: an unknown sampling is refused", refused("asset", 4, "sampling must be nearest, bilinear"));
    ok("render state: a fractional anisotropy is refused", refused("asset", 5, "anisotropy must be a whole number"));
    ok("render state: an unknown wrap is refused", refused("asset", 6, "wrap_v must be clamp, repeat or mirror"));
    ok("render state: a depth test without depth is refused", refused("part", 7, "depth 0 takes no depth_func"));
    ok("render state: an unknown depth test is refused", refused("part", 7, "depth_func must be less"));
    size_t layers = 0;
    for (const Layer *l : r.svc->compositor().layers())
        layers += std::string(l->kind()) == "effect";
    ok("render state: nothing refused was made", layers == 1 && r.svc->compositor().assets().size() == 1);
}

/* The visible quads of g, bottom to top, each named by the first entry of
 * names whose rect it has ("?": none). */
static std::string stack_of(FakeGraph *g, const std::vector<std::pair<std::string, Rect>> &names)
{
    std::string out;
    if (!g)
        return out;
    for (int q : g->visible()) {
        const Rect &r = g->shown.quads.at(q).r;
        std::string name = "?";
        for (const auto &n : names)
            if (n.second.x == r.x && n.second.y == r.y && n.second.w == r.w && n.second.h == r.h) {
                name = n.first;
                break;
            }
        out += (out.empty() ? "" : " ") + name;
    }
    return out;
}

/* A host from layers (PROTOCOL.md "Hosting from layers"): a theme drawing
 * the panel with layers only hosts the map at a rect; the producer, told,
 * moves its video there marked as the hosted map (as waze-on-cluster does)
 * and it is drawn just under the theme's lowest drawn layer, over another
 * client's layers below that and under its layers above; another client's
 * unmarked video inside the rect keeps its place; a hidden theme layer is
 * no anchor; an exclusive lowest theme layer: the map just over it, still
 * shown; the edge; refusals (its own target, ref with into, an unknown
 * into), each ending the client's host of the target, also a refused move,
 * which the client forgets too (not sent again after a restart); a host
 * with no layer drawn waits and blocks nobody; of two live themes the one
 * sent first is live, the other waits, told why, and takes over while the
 * first is hidden; live only while a theme layer is drawn and the panel is
 * on screen (hidden, or the stock HMI taking the panel: the producer is
 * told the map is not hosted, the theme why); a scene file with layers 1 on
 * the panel keeps it live and the scene's own host wins over it, one
 * without layers makes it wait; unhost; kept by the client across a service
 * restart; the theme's client gone or crashed (its socket closed with
 * nothing said): the map not hosted any more. */
static void hosting_from_layers()
{
    char tmpl[] = "/tmp/crs-service-layerhost-XXXXXX";
    const std::string root = mkdtemp(tmpl) ? tmpl : "/nonexistent";
    const std::string gauge = written(root + "/gauge.scene", kGaugeScene);
    Rig r;
    r.sc.targets[1].scene_files = true;
    r.sc.scene_files.root = root;
    r.sc.scene_files.owner = getuid();
    r.start();
    cr::Client a("theme", r.path), b("producer", r.path), o("other", r.path);
    Events ea, eb, eo;
    ea.wire(a);
    eb.wire(b);
    eo.wire(o);
    std::vector<cr::Host> told;
    b.on_host = [&told](const cr::Host &h) { told.push_back(h); };
    std::map<std::string, std::string> hosting;   /* the theme's hosting events: state[: reason] */
    a.on_hosting = [&hosting](const std::string &t, const std::string &, const std::string &state,
                              const std::string &why) { hosting[t] = state + (why.empty() ? "" : ": " + why); };
    r.clients = {&a, &b, &o};
    r.pump(50);
    ok("layer hosts: the hello says the service takes them", a.takes_host_layers());

    /* The producer's map on its own slot. */
    cr::LayerOptions ml;
    ml.target = "map";
    ml.contend = true;
    uint32_t video = b.video(ml, cr::VideoOptions());
    const std::vector<uint8_t> f1 = atlas(1);
    b.frame(video, f1.data(), f1.size(), 1);
    r.pump(1500);
    ok("layer hosts: the producer's map shown on its slot", eb.layer[video] == "shown" && eb.target["map"] == "shown");

    /* The theme: a background over the whole panel and a frame, layers
     * only; another client's layers below and above them. */
    const cr::EffectOptions fx{"#version 100\nvoid main(){gl_FragColor=vec4(0.0);}", "", 0};
    const Rect R_BG{0, 0, 1920, 720}, R_FRAME{690, 150, 580, 420}, R_MAP{700, 160, 560, 400}, R_LOW{10, 10, 100, 100},
               R_HIGH{20, 20, 50, 50}, R_MID{30, 600, 80, 80}, R_OVID{760, 200, 128, 96}, R_AMB{40, 40, 60, 60},
               R_T2{620, 500, 50, 50};
    auto lo_at = [](const Rect &q, const char *klass, int z) {
        cr::LayerOptions l;
        l.target = "panel";
        l.klass = klass;
        l.z = z;
        l.x = q.x; l.y = q.y; l.w = q.w; l.h = q.h;
        return l;
    };
    const cr::LayerOptions bg_lo = lo_at(R_BG, "content", 0), frame_lo = lo_at(R_FRAME, "content", 0);
    const uint32_t low = o.effect(lo_at(R_LOW, "ambient", 0), fx);
    const uint32_t mid = o.effect(lo_at(R_MID, "content", -1), fx);
    const uint32_t bg = a.effect(bg_lo, fx);
    const uint32_t frame = a.effect(frame_lo, fx);
    const uint32_t high = o.effect(lo_at(R_HIGH, "overlay", 0), fx);
    r.pump(1500);
    ok("layer hosts: the theme and the other client shown on the panel",
       ea.layer[bg] == "shown" && ea.layer[frame] == "shown" && eo.layer[low] == "shown" && eo.layer[mid] == "shown" &&
           eo.layer[high] == "shown");

    cr::Host h;
    h.into = "panel";
    h.target = "map";
    h.x = 700; h.y = 160; h.w = 560; h.h = 400;
    h.src_x = 264; h.src_y = 40; h.src_w = 560; h.src_h = 400;
    /* A background client hosting first, a tiny layer of its own under the
     * theme's over its rect: live alone, but the theme, drawn higher over
     * the map, wins. */
    cr::Host gh = h;
    gh.x = 640;
    std::map<std::string, std::string> hosting_bg;
    {
        cr::Client bgc("background", r.path);
        bgc.on_hosting = [&hosting_bg](const std::string &t, const std::string &, const std::string &state,
                                       const std::string &why) { hosting_bg[t] = state + (why.empty() ? "" : ": " + why); };
        r.clients.push_back(&bgc);
        r.pump(50);
        bgc.effect(lo_at(Rect{710, 170, 1, 1}, "ambient", 0), fx);
        bgc.host(gh);
        r.pump(300);
        ok("layer hosts: a background client's early host with a tiny layer: live while alone",
           b.hosts.count("map") && b.hosts["map"].x == 640 && hosting_bg["map"] == "live");
        ok("layer hosts: the client keeps and sends it", a.host(h));
        r.pump(300);
        ok("layer hosts: the visible theme, drawn higher over the map, wins over the host sent first",
           b.hosts.count("map") && b.hosts["map"].x == 700 &&
               hosting_bg["map"] == "waiting: target map is hosted by another client's layers, drawn higher over it");
        r.clients.pop_back();
    }
    r.pump(100);
    ok("layer hosts: the producer told the map is hosted in the panel at the rect, the theme that it is live",
       b.hosts.count("map") && b.hosts["map"].into == "panel" && b.hosts["map"].x == 700 &&
           b.hosts["map"].src_x == 264 && b.hosts["map"].shown && !told.empty() && hosting["map"] == "live");
    ok("layer hosts: the status names it, live",
       has(r.svc->server().status_text(r.now), "theme hosts map from its layers on panel at 560x400+700+160 from "
                                               "560x400+264+40; live"));

    /* The producer moves its video into the rect, as waze-on-cluster does:
     * marked as the hosted map, made after the theme's layers, content z 0,
     * which alone would be on top of the frame. */
    b.drop(video);
    cr::LayerOptions hl = lo_at(R_MAP, "content", 0);
    hl.hosted = "map";
    cr::VideoOptions crop;
    crop.w = 560;
    crop.h = 400;
    crop.stall_ms = 600000;
    video = b.video(hl, crop);
    std::vector<uint8_t> f2(560 * 600, 90);
    b.frame(video, f2.data(), f2.size(), 2);
    r.pump(2000);
    const std::vector<std::pair<std::string, Rect>> names = {{"low", R_LOW},     {"mid", R_MID}, {"bg", R_BG},
                                                             {"frame", R_FRAME}, {"map", R_MAP}, {"high", R_HIGH},
                                                             {"ovid", R_OVID},   {"t2", R_T2}};
    FakeGraph *g = r.gpu.graph("panel");
    ok("layer hosts: the map under the theme's layers, over the other client's below them, under its overlay",
       eb.layer[video] == "shown" && eb.target["map"] == "idle" && stack_of(g, names) == "low mid map bg frame high");
    cr::LayerOptions unmarked = hl;
    unmarked.hosted.clear();
    b.set(video, unmarked);
    r.pump(200);
    ok("layer hosts: the mark cleared with set(): the video at its own place, over the frame",
       stack_of(r.gpu.graph("panel"), names) == "low mid bg frame map high");
    b.set(video, hl);
    r.pump(200);
    ok("layer hosts: marked again: under the theme again", stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high");

    /* A client drawing over the theme at its rect wins; the map is then
     * drawn over the theme's layers there too, never under them, though its
     * lowest layer is below them. */
    {
        cr::Client top("top", r.path);
        r.clients.push_back(&top);
        r.pump(50);
        top.effect(lo_at(Rect{710, 170, 1, 1}, "ambient", 0), fx);
        top.effect(lo_at(Rect{712, 172, 1, 1}, "overlay", 0), fx);
        top.host(gh);
        r.pump(300);
        ok("layer hosts: a client drawing over the theme wins, the theme told why, the map over the theme's layers",
           b.hosts["map"].x == 640 &&
               hosting["map"] == "waiting: target map is hosted by another client's layers, drawn higher over it" &&
               stack_of(r.gpu.graph("panel"), names) == "low ? mid bg frame map high ?");
        r.clients.pop_back();
    }
    r.pump(300);
    /* An image at opacity 0 over the rect is not seen: it wins nothing,
     * however high it is. */
    {
        cr::Client ghost("ghost", r.path);
        std::map<std::string, std::string> hosting_ghost;
        ghost.on_hosting = [&hosting_ghost](const std::string &t, const std::string &, const std::string &state,
                                            const std::string &why) { hosting_ghost[t] = state + (why.empty() ? "" : ": " + why); };
        r.clients.push_back(&ghost);
        r.pump(50);
        cr::LayerOptions clear = lo_at(Rect{712, 172, 4, 4}, "overlay", 0);
        clear.opacity = 0;
        cr::ImageOptions io4;
        io4.w = io4.h = 4;
        const uint32_t img = ghost.image(clear, io4);
        std::vector<uint8_t> px4(4 * 4 * 4, 255);
        ghost.pixels(img, {}, px4.data(), px4.size());
        ghost.host(gh);
        r.pump(300);
        ok("layer hosts: a client whose only layer over its rect is an image at opacity 0: not eligible, the theme live",
           b.hosts["map"].x == 700 && hosting["map"] == "live" &&
               hosting_ghost["map"] == "waiting: no layer of the client is drawn over its rect on panel");
        r.clients.pop_back();
    }
    r.pump(300);
    /* Clients whose hosts are not eligible (shown 0; a rect its layers are
     * not over) never move the picture, an alert layer of theirs over the
     * rect included: it stays by the theme's anchor. */
    {
        cr::Client off("off", r.path), away("away", r.path);
        r.clients.push_back(&off);
        r.clients.push_back(&away);
        r.pump(50);
        off.effect(lo_at(Rect{720, 180, 4, 4}, "alert", 0), fx);
        cr::Host hidden_host = gh;
        hidden_host.shown = false;
        off.host(hidden_host);
        away.effect(lo_at(Rect{730, 190, 4, 4}, "alert", 0), fx);
        cr::Host elsewhere = gh;
        elsewhere.x = 100; elsewhere.y = 40; elsewhere.w = 100; elsewhere.h = 50;
        away.host(elsewhere);
        r.pump(300);
        ok("layer hosts: hosts not eligible, with alert layers over the rect: the map still under the theme",
           b.hosts["map"].x == 700 && hosting["map"] == "live" &&
               stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high ? ?");
        r.clients.pop_back();
        r.clients.pop_back();
    }
    r.pump(300);
    ok("layer hosts: that client gone: the theme live again", b.hosts["map"].x == 700 && hosting["map"] == "live" &&
                                                                  stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high");

    /* shown 0: a host from layers shows the map nowhere, so it is not live:
     * the map goes back to its own slot. */
    cr::Host nowhere = h;
    nowhere.shown = false;
    a.host(nowhere);
    r.pump(100);
    ok("layer hosts: shown 0: not live, the producer told the map is not hosted, the theme why",
       !b.hosts.count("map") && hosting["map"] == "waiting: it shows the target nowhere (shown 0)");

    /* shown 0 with hide: hosted and shown nowhere while the panel is on
     * screen with a theme layer drawn there (none needed over the rect);
     * every theme layer hidden, back on its own target; the panel taken,
     * back on its own target; the panel back, hidden again. */
    ok("layer hosts: the hello says the service takes hide", a.takes_host_hide());
    cr::Host hidden_map = nowhere;
    hidden_map.hide = true;
    a.host(hidden_map);
    r.pump(100);
    ok("layer hosts: shown 0 with hide: live, the producer told the map is in the panel, shown 0",
       b.hosts.count("map") && b.hosts["map"].into == "panel" && !b.hosts["map"].shown && hosting["map"] == "live");
    {
        cr::LayerOptions off_bg = bg_lo, off_frame = frame_lo;
        off_bg.visible = off_frame.visible = false;
        a.set(bg, off_bg);
        a.set(frame, off_frame);
        r.pump(100);
        ok("layer hosts: hidden with hide, every theme layer hidden (a background theme): not hosted, the theme why",
           !b.hosts.count("map") && hosting["map"] == "waiting: no layer of the client is drawn on panel");
        a.set(bg, bg_lo);
        a.set(frame, frame_lo);
        r.pump(100);
        ok("layer hosts: a theme layer shown again: hosted and hidden again",
           b.hosts.count("map") && b.hosts["map"].into == "panel" && !b.hosts["map"].shown);
    }
    r.port.steal(r.sc.targets[1]);
    r.pump(200);
    ok("layer hosts: hidden with hide, the stock HMI takes the panel: the map back on its own target",
       !b.hosts.count("map") && told.back().into.empty() && hosting["map"].find("waiting: panel is not on screen") == 0);
    r.port.free_slot(r.sc.targets[1]);
    r.pump(2000);
    ok("layer hosts: the panel back: hosted and hidden again",
       b.hosts.count("map") && b.hosts["map"].into == "panel" && !b.hosts["map"].shown && hosting["map"] == "live");
    a.host(h);
    r.pump(100);
    ok("layer hosts: shown 1 again: hosted and shown", b.hosts.count("map") && b.hosts["map"].shown);

    /* Another client's video inside the rect, not marked: its own place. */
    cr::VideoOptions small;
    small.w = 128;
    small.h = 96;
    small.stall_ms = 600000;
    const uint32_t ovid = o.video(lo_at(R_OVID, "overlay", 0), small);
    std::vector<uint8_t> f3(128 * 144, 60);
    o.frame(ovid, f3.data(), f3.size(), 1);
    r.pump(1000);
    ok("layer hosts: another client's overlay video inside the rect keeps its place, over the theme",
       eo.layer[ovid] == "shown" && stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high ovid");
    o.drop(ovid);
    r.pump(200);

    /* A hidden theme layer is no anchor: one of a lower class leaves the
     * map where it was, over the other client's content. */
    cr::LayerOptions amb_lo = lo_at(R_AMB, "ambient", 0);
    amb_lo.visible = false;
    const uint32_t amb = a.effect(amb_lo, fx);
    r.pump(200);
    ok("layer hosts: a hidden ambient theme layer: the map still by the lowest drawn one",
       stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high");
    a.drop(amb);
    r.pump(200);

    /* An exclusive lowest theme layer: the map just over it, so it is not
     * suspended with what is below. */
    cr::LayerOptions ex = bg_lo;
    ex.exclusive = true;
    a.set(bg, ex);
    r.pump(500);
    ok("layer hosts: an exclusive background: the map just over it, shown, still hosted",
       eb.layer[video] == "shown" && b.hosts.count("map") && stack_of(r.gpu.graph("panel"), names) == "bg map frame high");
    a.set(bg, bg_lo);
    r.pump(500);
    ok("layer hosts: not exclusive again: back under it", stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high");

    /* The edge works as for a scene's host. */
    cr::Host eh = h;
    eh.edge_top = 40;
    eh.edge_bottom = 40;
    eh.edge_dim = 160;
    a.host(eh);
    r.pump(100);
    int edges = 0;
    g = r.gpu.graph("panel");
    for (int q : g->visible())
        edges += g->shown.quads.at(q).uniforms.count("u_edge") ? 1 : 0;
    ok("layer hosts: an edge drawn on the hosted video", edges == 2);
    a.host(h);
    r.pump(100);

    /* Refusals; a host with no layer drawn waits and blocks nobody. */
    cr::Host own = h;
    own.target = "panel";
    ok("layer hosts: its own target refused by the client", !a.host(own));
    {
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
        raw.send("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"map\",\"x\":0,\"y\":0,\"w\":10,\"h\":10}");
        raw.send("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"map\",\"x\":0,\"y\":0,\"w\":100,\"h\":50,"
                 "\"src_x\":0,\"src_y\":0,\"src_w\":32,\"src_h\":16}");
        raw.send("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"panel\",\"x\":0,\"y\":0,\"w\":10,\"h\":10}");
        raw.send("{\"op\":\"host\",\"into\":\"panel\",\"ref\":3,\"target\":\"map\",\"x\":0,\"y\":0,\"w\":10,\"h\":10}");
        raw.send("{\"op\":\"host\",\"into\":\"nowhere\",\"target\":\"hud\",\"x\":0,\"y\":0,\"w\":10,\"h\":10}");
        raw.send("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"map\",\"x\":0,\"y\":0,\"w\":100,\"h\":50}");
        r.pump(100);
        const std::string got = raw.events();
        ok("layer hosts: refused: a rect or part under 64x32, its own target, ref with into, an unknown into, naming into",
               got.find("a host from layers is at least 64x32 (w, h and src_w, src_h)") != std::string::npos &&
               got.find("a host shows other targets, not its own") != std::string::npos &&
               got.find("ref or into, not both") != std::string::npos &&
               got.find("unknown target nowhere") != std::string::npos &&
               got.find("\"into\":\"panel\"") != std::string::npos);
        ok("layer hosts: a host with no layer drawn: taken, waiting and told why, the theme's still live",
           got.find("\"ev\":\"hosting\",\"target\":\"map\",\"into\":\"panel\",\"state\":\"waiting\","
                    "\"reason\":\"no layer of the client is drawn over its rect on panel\"") != std::string::npos &&
               b.hosts.count("map") && b.hosts["map"].x == 700 && hosting["map"] == "live");
    }

    /* Two live themes: the one drawn higher over its rect (the newer, here)
     * is live, the other waits; it hidden, the first takes over: a hidden
     * theme blocks nothing. */
    {
        cr::Client t2("theme2", r.path);
        std::map<std::string, std::string> hosting2;
        t2.on_hosting = [&hosting2](const std::string &t, const std::string &, const std::string &state,
                                    const std::string &why) { hosting2[t] = state + (why.empty() ? "" : ": " + why); };
        r.clients.push_back(&t2);
        r.pump(50);
        const uint32_t t2_layer = t2.effect(lo_at(R_T2, "content", 0), fx);
        cr::Host h2 = h;
        h2.x = 600;
        t2.host(h2);
        r.pump(500);
        ok("layer hosts: a second theme drawn higher over its rect is live; the first waits, told why",
           b.hosts["map"].x == 600 && hosting2["map"] == "live" &&
               hosting["map"] == "waiting: target map is hosted by another client's layers, drawn higher over it" &&
               has(r.svc->server().status_text(r.now), "(theme2)"));
        cr::LayerOptions t2_hidden = lo_at(R_T2, "content", 0);
        t2_hidden.visible = false;
        t2.set(t2_layer, t2_hidden);
        r.pump(500);
        ok("layer hosts: the second theme hidden: it blocks nothing, the first is live again",
           b.hosts.count("map") && b.hosts["map"].x == 700 && hosting["map"] == "live" &&
               hosting2["map"] == "waiting: no layer of the client is drawn over its rect on panel");
        r.clients.pop_back();
    }
    r.pump(200);

    /* Live only while a theme layer is drawn. */
    cr::LayerOptions hidden = bg_lo;
    hidden.visible = false;
    a.set(bg, hidden);
    r.pump(100);
    ok("layer hosts: one theme layer hidden, the other shown: still hosted", b.hosts.count("map"));
    hidden = frame_lo;
    hidden.visible = false;
    a.set(frame, hidden);
    r.pump(100);
    ok("layer hosts: every theme layer hidden: the producer told the map is not hosted, the status says why",
       !b.hosts.count("map") && told.back().into.empty() &&
           has(r.svc->server().status_text(r.now), "waiting: no layer of the client is drawn over its rect on panel"));
    a.set(bg, bg_lo);
    a.set(frame, frame_lo);
    r.pump(100);
    ok("layer hosts: shown again: hosted again", b.hosts.count("map") && b.hosts["map"].into == "panel");

    /* The stock HMI taking the panel: nobody sees it, so not hosted. */
    r.port.steal(r.sc.targets[1]);
    r.pump(200);
    ok("layer hosts: the stock HMI takes the panel: the map not hosted, the theme told why",
       !b.hosts.count("map") && hosting["map"].find("waiting: panel is not on screen") == 0);
    r.port.free_slot(r.sc.targets[1]);
    r.pump(2000);
    ok("layer hosts: the panel back: hosted again", b.hosts.count("map") && hosting["map"] == "live");

    /* A scene file on the panel: with layers 1 the layers are drawn over
     * it, so the theme's host can be live, but the scene's own host of the
     * map wins (as without hosts from layers); without layers they wait. */
    cr::SceneOptions so;
    so.target = "panel";
    so.file = gauge;
    so.sha256 = {sha256_file(gauge)};
    so.layers = true;
    const uint32_t sc = o.scene(so);
    r.pump(1500);
    ok("layer hosts: another client's scene with layers 1: still hosted by the theme",
       eo.layer[sc] == "shown" && b.hosts.count("map") && b.hosts["map"].x == 700);
    cr::Host sh = h;
    sh.into.clear();
    sh.x = 600;
    o.host(sc, sh);
    r.pump(200);
    ok("layer hosts: the scene's host of the map taken and live, the theme's waits, told why",
       !has(eo.errors, "host:") && b.hosts.count("map") && b.hosts["map"].x == 600 &&
           hosting["map"] == "waiting: target map is hosted by a scene");
    so.layers = false;
    o.scene(sc, so);
    r.pump(1500);
    ok("layer hosts: the scene without layers: the theme's layers wait, the map not hosted, the theme told why",
       ea.layer[bg] == "waiting" && !b.hosts.count("map") &&
           hosting["map"] == "waiting: panel's layers wait for a scene file there");
    o.drop(sc);
    r.pump(1500);
    ok("layer hosts: the scene dropped: hosted by the theme again",
       b.hosts.count("map") && b.hosts["map"].x == 700 && ea.layer[bg] == "shown");

    /* unhost. */
    a.unhost("map");
    r.pump(100);
    ok("layer hosts: unhost: the producer told the map is not hosted, nothing in the status",
       !b.hosts.count("map") && told.back().into.empty() && !has(r.svc->server().status_text(r.now), "hosts map"));

    /* A refused move to another into ends the host, and the client forgets
     * it: not sent again after a restart. */
    a.host(h);
    r.pump(100);
    cr::Host moved = h;
    moved.into = "nowhere";
    a.host(moved);
    r.pump(100);
    ok("layer hosts: a move to an unknown into refused: the host ended, the producer told",
       has(ea.errors, "host: unknown target nowhere") && !b.hosts.count("map") && told.back().into.empty());
    r.svc.reset();
    r.pump(100);
    r.start();
    r.pump(1500);
    ok("layer hosts: after a restart the client sends no host it was refused", !b.hosts.count("map"));

    /* Kept by the client across a restart, its layout too (PROTOCOL.md "The host's layout"). */
    h.layout = "my_app/wide";
    a.host(h);
    r.pump(100);
    ok("layer hosts: the host's layout told to the producer, the hello saying the service takes it",
       a.takes_host_layout() && b.hosts.count("map") && b.hosts["map"].layout == "my_app/wide");
    r.svc.reset();
    r.pump(100);
    ok("layer hosts: the service gone: nothing hosted", b.hosts.empty());
    r.start();
    r.pump(1500);
    b.frame(video, f2.data(), f2.size(), 3);
    r.pump(1000);
    ok("layer hosts: after a restart the client sends it again: hosted, the map under the theme again",
       b.hosts.count("map") && b.hosts["map"].into == "panel" && b.hosts["map"].layout == "my_app/wide" &&
           stack_of(r.gpu.graph("panel"), names) == "low mid map bg frame high");
    h.layout = "my_app/wide.x";
    a.host(h);
    r.pump(100);
    ok("layer hosts: a layout name with a dot refused, the host ended", !b.hosts.count("map"));
    h.layout.clear();
    a.host(h);
    r.pump(100);
    ok("layer hosts: hosted again with no layout: the event says none",
       b.hosts.count("map") && b.hosts["map"].layout.empty());

    /* A place for the producer's turn card (PROTOCOL.md "The host's turn
     * card"): in the event only when the host gives one; the producer's
     * marked image is then by its video, over it, else at its own place. */
    const Rect R_CARD{800, 170, 360, 56};
    std::vector<std::pair<std::string, Rect>> cards = names;
    cards.push_back({"card", R_CARD});
    cr::LayerOptions card_lo = lo_at(R_CARD, "content", 1);
    card_lo.hosted = "map";
    cr::ImageOptions card_io;
    card_io.w = R_CARD.w;
    card_io.h = R_CARD.h;
    const uint32_t card = b.image(card_lo, card_io);
    const std::vector<uint8_t> card_px((size_t)R_CARD.w * R_CARD.h * 4, 200);
    b.pixels(card, {}, card_px.data(), card_px.size());
    r.pump(500);
    const auto stacked = [&]() { return stack_of(r.gpu.graph("panel"), cards); };
    const auto host_event = [&r]() {
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
        r.pump(100);
        const std::string got = raw.events();
        const size_t from = got.find("{\"ev\":\"host\",");
        return from == std::string::npos ? std::string() : got.substr(from, got.find('}', from) + 1 - from);
    };
    const std::string plain = "{\"ev\":\"host\",\"target\":\"map\",\"into\":\"panel\",\"shown\":1,\"x\":700,\"y\":160,"
                              "\"w\":560,\"h\":400,\"src_x\":264,\"src_y\":40,\"src_w\":560,\"src_h\":400,\"layout\":\"\"";
    ok("layer hosts: no place for a turn card: the event as before, a marked image at its own place",
       a.takes_host_card() && host_event() == plain + "}" && eb.layer[card] == "shown" &&
           stacked() == "low mid map bg frame card high");
    h.card_x = 980; h.card_top = 170; h.card_w = 360;
    a.host(h);
    r.pump(200);
    ok("layer hosts: a place at the top: told, the marked image just over the video, under the theme",
       b.hosts["map"].card_x == 980 && b.hosts["map"].card_top == 170 && b.hosts["map"].card_w == 360 &&
           b.hosts["map"].card_bottom == 0 &&
           host_event() == plain + ",\"card_x\":980,\"card_top\":170,\"card_w\":360}" &&
           stacked() == "low mid map card bg frame high" &&
           has(r.svc->server().status_text(r.now), ", turn card 360 wide at 980, top 170; live"));
    b.drop(video);
    video = b.video(hl, crop);
    b.frame(video, f2.data(), f2.size(), 4);
    r.pump(1000);
    ok("layer hosts: the video made again after the image: still under it", stacked() == "low mid map card bg frame high");
    a.set(bg, ex);
    r.pump(500);
    ok("layer hosts: an exclusive background: the video just over it, the card over that",
       stacked() == "bg map card frame high");
    a.set(bg, bg_lo);
    h.card_x = 1080; h.card_top = 160; h.card_bottom = 560;
    a.host(h);
    r.pump(500);
    ok("layer hosts: another place, to the rect's edges, with one at the bottom: told",
       b.hosts["map"].card_x == 1080 && b.hosts["map"].card_top == 160 && b.hosts["map"].card_bottom == 560 &&
           host_event() == plain + ",\"card_x\":1080,\"card_top\":160,\"card_w\":360,\"card_bottom\":560}" &&
           stacked() == "low mid map card bg frame high");
    r.svc.reset();
    r.pump(100);
    r.start();
    r.pump(1500);
    b.frame(video, f2.data(), f2.size(), 4);
    r.pump(1000);
    ok("layer hosts: after a restart the client sends the place again, the card over the video again",
       b.hosts.count("map") && b.hosts["map"].card_w == 360 && b.hosts["map"].card_bottom == 560 &&
           stacked() == "low mid map card bg frame high");
    {
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
        size_t sent = 0, refused = 0;
        for (const char *place :
             {"\"card_x\":980,\"card_top\":170", "\"card_x\":980,\"card_w\":360", "\"card_top\":170,\"card_w\":360",
              "\"card_bottom\":550", "\"card_x\":879,\"card_top\":170,\"card_w\":360",
              "\"card_x\":1081,\"card_top\":170,\"card_w\":360", "\"card_x\":980,\"card_top\":159,\"card_w\":360",
              "\"card_x\":980,\"card_top\":560,\"card_w\":360",
              "\"card_x\":980,\"card_top\":170,\"card_w\":360,\"card_bottom\":160",
              "\"card_x\":980,\"card_top\":170,\"card_w\":360,\"card_bottom\":561",
              "\"card_x\":-1,\"card_top\":170,\"card_w\":360"}) {
            raw.send(std::string("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"map\",\"x\":700,\"y\":160,\"w\":560,"
                                 "\"h\":400,") + place + "}");
            sent++;
        }
        r.pump(100);
        const std::string got = raw.events();
        for (size_t p = 0; (p = got.find("\"op\":\"host\"", p)) != std::string::npos; p++)
            refused++;
        ok("layer hosts: refused: a part of a turn card's place, a place outside the rect on any side",
           sent == 11 && refused == sent && has(got, "card_x, card_top, card_w go together, card_bottom only with them") &&
               has(got, "the turn card's place must lie within the host's x, y, w, h") &&
               has(got, "card_x must be a number from 0 to 65535"));
    }
    h.card_x = h.card_top = h.card_bottom = 0;
    h.card_w = 0;
    a.host(h);
    r.pump(200);
    ok("layer hosts: no place any more: the event as before, the image at its own place",
       host_event() == plain + "}" && stacked() == "low mid map bg frame card high");
    b.drop(card);

    /* The theme's client gone (it exits). */
    a.unhost("map");
    r.pump(100);
    {
        std::unique_ptr<cr::Client> t(new cr::Client("theme2", r.path));
        r.clients.push_back(t.get());
        r.pump(50);
        t->effect(bg_lo, fx);
        t->host(h);
        r.pump(1500);
        ok("layer hosts: another theme hosts the map once the first ended its host",
           b.hosts.count("map") && b.hosts["map"].into == "panel" &&
               has(r.svc->server().status_text(r.now), "theme2 hosts map"));
        r.clients.pop_back();
    }
    r.pump(100);
    ok("layer hosts: that theme's client gone: the map not hosted", !b.hosts.count("map") && told.back().into.empty());

    /* Crashed: a socket that closes with nothing more said. */
    {
        Raw crash(r.path);
        crash.send("{\"op\":\"hello\",\"app\":\"crash\",\"proto\":1}");
        crash.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"effect\",\"x\":0,\"y\":0,"
                   "\"w\":1920,\"h\":720,\"fs\":\"#version 100\\nvoid main(){gl_FragColor=vec4(0.0);}\"}");
        crash.send("{\"op\":\"host\",\"into\":\"panel\",\"target\":\"map\",\"x\":700,\"y\":160,\"w\":560,\"h\":400}");
        r.pump(1500);
        ok("layer hosts: a raw client hosts the map", b.hosts.count("map") && b.hosts["map"].into == "panel");
    }
    r.pump(100);
    ok("layer hosts: its socket closed with nothing said: the map not hosted",
       !b.hosts.count("map") && told.back().into.empty());
    const int removed = std::system(("rm -rf " + root).c_str());
    (void)removed;
}

/* Hosts from layers with a third target, hud: two hosted targets, each with
 * its producer's marked video, into one target, each video by its own
 * host's anchor (the second restack finds its anchor after the first moved
 * layers); hosts on different intos: the into that holds the target keeps
 * it while it has an eligible host, a host on another into sent later
 * waits, told why, and does not take it by unhost and host again; it takes
 * over once the live one is hidden, and keeps it when that one is shown
 * again. */
static void hosting_from_layers_more()
{
    Rig r;
    TargetSpec u;
    u.name = "hud"; u.slot = 0x323; u.scene_id = 0x010004f9; u.width = 800; u.height = 480; u.linger_ms = 3000;
    r.sc.targets.push_back(u);
    r.start();
    cr::Client a("themeA", r.path), bb("themeB", r.path), pm("mapper", r.path), ph("hudder", r.path);
    std::map<std::string, std::string> hosting_a, hosting_b;
    a.on_hosting = [&hosting_a](const std::string &t, const std::string &, const std::string &state,
                                const std::string &why) { hosting_a[t] = state + (why.empty() ? "" : ": " + why); };
    bb.on_hosting = [&hosting_b](const std::string &t, const std::string &, const std::string &state,
                                 const std::string &why) { hosting_b[t] = state + (why.empty() ? "" : ": " + why); };
    r.clients = {&a, &bb, &pm, &ph};
    r.pump(50);
    const cr::EffectOptions fx{"#version 100\nvoid main(){gl_FragColor=vec4(0.0);}", "", 0};
    auto lo_at = [](const char *target, const Rect &q, const char *klass) {
        cr::LayerOptions l;
        l.target = target;
        l.klass = klass;
        l.x = q.x; l.y = q.y; l.w = q.w; l.h = q.h;
        return l;
    };
    const Rect R_A{0, 0, 1920, 720}, R_B{1000, 100, 600, 400}, R_MV{100, 100, 560, 400}, R_HV{1040, 140, 400, 240};
    const uint32_t a_layer = a.effect(lo_at("panel", R_A, "content"), fx);
    bb.effect(lo_at("panel", R_B, "content"), fx);
    r.pump(1500);
    cr::Host hm;
    hm.into = "panel"; hm.target = "map";
    hm.x = 100; hm.y = 100; hm.w = 560; hm.h = 400;
    a.host(hm);
    cr::Host hh;
    hh.into = "panel"; hh.target = "hud";
    hh.x = 1040; hh.y = 140; hh.w = 400; hh.h = 240;
    bb.host(hh);
    r.pump(300);
    /* the producers' marked videos, made after the themes' layers */
    cr::LayerOptions mv = lo_at("panel", R_MV, "content");
    mv.hosted = "map";
    cr::VideoOptions vm;
    vm.w = 560; vm.h = 400; vm.stall_ms = 600000;
    const uint32_t mvid = pm.video(mv, vm);
    std::vector<uint8_t> fm(560 * 600, 90);
    pm.frame(mvid, fm.data(), fm.size(), 1);
    cr::LayerOptions hv = lo_at("panel", R_HV, "content");
    hv.hosted = "hud";
    cr::VideoOptions vh;
    vh.w = 400; vh.h = 240; vh.stall_ms = 600000;
    const uint32_t hvid = ph.video(hv, vh);
    std::vector<uint8_t> fh(400 * 360, 120);
    ph.frame(hvid, fh.data(), fh.size(), 1);
    r.pump(1500);
    const std::vector<std::pair<std::string, Rect>> names = {{"A", R_A}, {"B", R_B}, {"mv", R_MV}, {"hv", R_HV}};
    ok("layer hosts: two hosted targets into one target: each video by its own host's anchor",
       hosting_a["map"] == "live" && hosting_b["hud"] == "live" && stack_of(r.gpu.graph("panel"), names) == "mv A hv B");
    pm.drop(mvid);
    ph.drop(hvid);
    bb.unhost("hud");
    r.pump(300);

    /* Hosts on different intos: themeA holds the map on the panel; themeB,
     * a layer on the hud over its rect, hosts the map into the hud later. */
    bb.effect(lo_at("hud", Rect{0, 0, 800, 480}, "content"), fx);
    cr::Host hb;
    hb.into = "hud"; hb.target = "map";
    hb.x = 100; hb.y = 100; hb.w = 400; hb.h = 240;
    bb.host(hb);
    r.pump(1500);
    ok("layer hosts: a host on another into sent later waits, told why; the live one keeps the map",
       hosting_a["map"] == "live" &&
           hosting_b["map"] == "waiting: target map is hosted by another client's layers on panel, there first" &&
           pm.hosts.count("map") && pm.hosts["map"].into == "panel");
    for (int k = 0; k < 3; k++) {
        bb.unhost("map");
        r.pump(100);
        bb.host(hb);
        r.pump(300);
    }
    ok("layer hosts: unhost and host again does not take it", hosting_a["map"] == "live" &&
                                                             pm.hosts["map"].into == "panel" &&
                                                             hosting_b["map"].find("waiting") == 0);
    cr::LayerOptions a_hidden = lo_at("panel", R_A, "content");
    a_hidden.visible = false;
    a.set(a_layer, a_hidden);
    r.pump(500);
    ok("layer hosts: the live one hidden: the one waiting takes over",
       hosting_b["map"] == "live" && pm.hosts["map"].into == "hud" &&
           hosting_a["map"] == "waiting: no layer of the client is drawn over its rect on panel");
    a.set(a_layer, lo_at("panel", R_A, "content"));
    r.pump(1500);
    ok("layer hosts: shown again, it does not take the map back: the one live keeps it",
       hosting_b["map"] == "live" && pm.hosts["map"].into == "hud" &&
           hosting_a["map"] == "waiting: target map is hosted by another client's layers on hud, there first");
    bb.unhost("map");
    r.pump(500);
    ok("layer hosts: that one gone: the first live again", hosting_a["map"] == "live" && pm.hosts["map"].into == "panel");
}

/* The holding into keeps the map: themeA (panel, live), themeB (hud,
 * waiting) and themeC (panel, eligible, drawn lower than themeA). themeA
 * hidden, unhosted, or gone: themeC on the same into takes the map, not
 * themeB; themeA back (shown, hosting again) wins again on the panel. */
static void holding_into()
{
    Rig r;
    TargetSpec u;
    u.name = "hud"; u.slot = 0x323; u.scene_id = 0x010004f9; u.width = 800; u.height = 480; u.linger_ms = 3000;
    r.sc.targets.push_back(u);
    r.start();
    std::unique_ptr<cr::Client> a(new cr::Client("themeA", r.path));
    cr::Client bb("themeB", r.path), cc("themeC", r.path), pm("mapper", r.path);
    std::map<std::string, std::string> hosting_b, hosting_c;
    bb.on_hosting = [&hosting_b](const std::string &t, const std::string &, const std::string &state,
                                 const std::string &why) { hosting_b[t] = state + (why.empty() ? "" : ": " + why); };
    cc.on_hosting = [&hosting_c](const std::string &t, const std::string &, const std::string &state,
                                 const std::string &why) { hosting_c[t] = state + (why.empty() ? "" : ": " + why); };
    r.clients = {a.get(), &bb, &cc, &pm};
    r.pump(50);
    const cr::EffectOptions fx{"#version 100\nvoid main(){gl_FragColor=vec4(0.0);}", "", 0};
    auto lo_at = [](const char *target, const Rect &q, const char *klass) {
        cr::LayerOptions l;
        l.target = target;
        l.klass = klass;
        l.x = q.x; l.y = q.y; l.w = q.w; l.h = q.h;
        return l;
    };
    auto host = [](const char *into, int x, unsigned w, unsigned h) {
        cr::Host o;
        o.into = into; o.target = "map";
        o.x = x; o.y = 100; o.w = w; o.h = h;
        return o;
    };
    const cr::LayerOptions a_lo = lo_at("panel", Rect{0, 0, 1920, 720}, "content");
    const uint32_t a_layer = a->effect(a_lo, fx);
    bb.effect(lo_at("hud", Rect{0, 0, 800, 480}, "content"), fx);
    cc.effect(lo_at("panel", Rect{800, 100, 560, 400}, "ambient"), fx);
    r.pump(1500);
    const cr::Host ha = host("panel", 100, 560, 400);
    a->host(ha);
    r.pump(300);
    bb.host(host("hud", 100, 400, 240));
    r.pump(300);
    cc.host(host("panel", 800, 560, 400));
    r.pump(500);
    auto at = [&pm](const char *into, int x) { return pm.hosts.count("map") && pm.hosts["map"].into == into && pm.hosts["map"].x == x; };
    ok("holding: themeA live on the panel, themeB on the hud waits, themeC lower on the panel waits",
       at("panel", 100) && hosting_b["map"] == "waiting: target map is hosted by another client's layers on panel, there first" &&
           hosting_c["map"] == "waiting: target map is hosted by another client's layers, drawn higher over it");

    cr::LayerOptions hidden = a_lo;
    hidden.visible = false;
    a->set(a_layer, hidden);
    r.pump(500);
    ok("holding: themeA hidden: themeC on the panel takes the map, not themeB",
       at("panel", 800) && hosting_c["map"] == "live" && hosting_b["map"].find("waiting") == 0);
    a->set(a_layer, a_lo);
    r.pump(500);
    ok("holding: themeA shown again: live again", at("panel", 100));

    a->unhost("map");
    r.pump(500);
    ok("holding: themeA unhosts: themeC on the panel takes the map, not themeB",
       at("panel", 800) && hosting_c["map"] == "live" && hosting_b["map"].find("waiting") == 0);
    a->host(ha);
    r.pump(500);
    ok("holding: themeA hosts again: live again on the panel", at("panel", 100));

    r.clients = {&bb, &cc, &pm};
    a.reset();
    r.pump(500);
    ok("holding: themeA gone: themeC on the panel takes the map, not themeB",
       at("panel", 800) && hosting_c["map"] == "live" && hosting_b["map"].find("waiting") == 0);
}

/* PROTOCOL.md "Canvases", over the socket with the C++ client: the hello
 * says the service takes canvases; a depth canvas with an effect drawn in
 * it with stencil state, sampled by a layer on screen; made again after a
 * service restart; stencil on screen, a canvas of another client, an image
 * in a canvas and a canvas past its limits refused with nothing made. */
static void canvases_over_socket()
{
    Rig r;
    cr::Client c("theme", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("canvas: the hello says the service takes canvases", c.takes_canvas());
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = 320;
    co.h = 160;
    co.depth = true;
    co.clear[3] = 1;
    const uint32_t cv = c.canvas(co);
    cr::LayerOptions in;
    in.w = 320;
    in.h = 160;
    cr::RenderState mask;
    mask.stencil_func = "always";
    mask.stencil_ref = 1;
    mask.stencil_pass = "replace";
    const uint32_t art = c.effect_in(cv, in,
                                     cr::EffectOptions{"#version 100\nprecision mediump float;\nvoid main(){"
                                                       "gl_FragColor=vec4(1.0,0.5,0.0,1.0);}",
                                                       "", 0},
                                     false, mask);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.x = 100;
    lo.y = 100;
    lo.w = 320;
    lo.h = 160;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                          "uniform sampler2D u_canvas;\nvarying vec2 v_uv;\n"
                                                          "void main(){gl_FragColor=texture2D(u_canvas,v_uv);}",
                                                          "", 0});
    c.bind(shown, "u_canvas", cv);
    r.pump(400);
    auto check = [&](const char *when) {
        FakeGraph *g = r.gpu.graph("panel");
        int handle = 0;
        const FakeQuad *aq = nullptr, *sq = nullptr;
        if (g) {
            for (const auto &kv : g->shown.canvases)
                handle = kv.first;
            for (const auto &kv : g->shown.quads)
                (kv.second.canvas ? aq : sq) = &kv.second;
        }
        ok((std::string("canvas: ") + when + ": made in the panel's scene, with depth").c_str(),
           handle && g->shown.canvases.at(handle).spec.depth && g->shown.canvases.at(handle).spec.w == 320);
        ok((std::string("canvas: ") + when + ": the effect drawn in it, with its stencil state").c_str(),
           aq && aq->canvas == handle && aq->look.stencil.func == StencilFunc::Always &&
               aq->look.stencil.ref == 1 && aq->look.stencil.pass == StencilOp::Replace);
        ok((std::string("canvas: ") + when + ": sampled by the layer on screen").c_str(),
           sq && sq->textures.count("u_canvas") && sq->textures.at("u_canvas") == handle);
    };
    check("made");
    ok("canvas: both layers shown", e.layer[art] == "shown" && e.layer[shown] == "shown");
    r.svc.reset();
    r.start();
    r.pump(3000);
    check("after a service restart");
    ok("canvas: no error so far", e.errors.empty());

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"stencil_func\":\"always\"}");
    raw.send("{\"op\":\"layer\",\"ref\":2,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"canvas\":" + std::to_string(cv) + "}");
    raw.send("{\"op\":\"canvas\",\"ref\":3,\"target\":\"panel\",\"w\":64,\"h\":64}");
    raw.send("{\"op\":\"layer\",\"ref\":4,\"target\":\"panel\",\"kind\":\"image\",\"canvas\":3}");
    raw.send("{\"op\":\"layer\",\"ref\":5,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"canvas\":3,\"stencil_func\":\"always\"}");
    raw.send("{\"op\":\"canvas\",\"ref\":6,\"target\":\"panel\",\"w\":4096,\"h\":64}");
    raw.send("{\"op\":\"canvas\",\"ref\":7,\"target\":\"panel\",\"w\":64,\"h\":64,\"sampling\":\"trilinear\"}");
    raw.send("{\"op\":\"canvas\",\"ref\":8,\"target\":\"panel\",\"w\":64,\"h\":64,\"clear\":\"1 1\"}");
    r.pump(50);
    const std::string ev = raw.events();
    auto refused = [&](const char *op, int ref, const char *why) {
        return ev.find(std::string("\"op\":\"") + op + "\",\"ref\":" + std::to_string(ref) + ",\"reason\":\"" + why) !=
               std::string::npos;
    };
    ok("canvas: stencil on screen refused", refused("layer", 1, "stencil fields are for layers in a canvas with depth"));
    ok("canvas: another client's canvas is not one's own", refused("layer", 2, "no such canvas"));
    ok("canvas: an image does not draw in a canvas", refused("layer", 4, "only effect and mesh layers"));
    ok("canvas: stencil in a canvas without depth refused", refused("layer", 5, "stencil fields are for layers"));
    ok("canvas: past 2048 refused", refused("canvas", 6, "w must be a number from 1 to 2048"));
    ok("canvas: mipmapped sampling refused", refused("canvas", 7, "a canvas has no mip levels"));
    ok("canvas: a clear colour of two numbers refused", refused("canvas", 8, "clear is four numbers"));
    ok("canvas: the raw client's one canvas made, nothing else",
       r.svc->compositor().canvases().size() == 2 && r.svc->compositor().layers().size() == 2);

    /* Stencil state kept field by field: stencil_func only as sent, off
     * taken. */
    raw.send("{\"op\":\"canvas\",\"ref\":9,\"target\":\"panel\",\"w\":32,\"h\":32,\"depth\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":10,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\","
             "\"canvas\":9,\"stencil_ref\":2}");
    r.pump(50);
    auto stencil = [&]() {
        for (const crs::Canvas *c : r.svc->compositor().canvases())
            if (c->spec().depth && c->spec().w == 32)
                for (const crs::Layer *l : r.svc->compositor().layers())
                    if (l->params.canvas == c->id())
                        return static_cast<const crs::EffectLayer *>(l)->look().stencil;
        return crs::StencilState();
    };
    ok("stencil: stencil_ref alone leaves the stencil off", stencil().func == crs::StencilFunc::Off &&
                                                             stencil().ref == 2);
    raw.send("{\"op\":\"set\",\"ref\":10,\"stencil_func\":\"equal\"}");
    r.pump(50);
    ok("stencil: stencil_func sent: on, the ref kept", stencil().func == crs::StencilFunc::Equal && stencil().ref == 2);
    raw.send("{\"op\":\"set\",\"ref\":10,\"stencil_ref\":3}");
    r.pump(50);
    ok("stencil: a set without stencil_func keeps it", stencil().func == crs::StencilFunc::Equal &&
                                                         stencil().ref == 3);
    raw.send("{\"op\":\"set\",\"ref\":10,\"stencil_func\":\"off\"}");
    r.pump(50);
    ok("stencil: stencil_func off turns it off", stencil().func == crs::StencilFunc::Off &&
                                                  raw.events().find("\"ref\":10,\"reason\"") == std::string::npos);
    raw.send("{\"op\":\"set\",\"ref\":10,\"stencil_ref\":7,\"stencil_pass\":\"replace\"}");
    r.pump(50);
    raw.send("{\"op\":\"set\",\"ref\":10,\"stencil_func\":\"always\"}");
    r.pump(50);
    ok("stencil: fields set while it is off kept, then used when it is turned on",
       stencil().func == crs::StencilFunc::Always && stencil().ref == 7 &&
           stencil().pass == crs::StencilOp::Replace);
}

/* What a fake service listening at path read from one client connection:
 * its JSON messages' bodies, and the number of binary ones. */
struct FakeService {
    std::string path;
    int ls = -1, fd = -1;
    std::string in;
    std::vector<std::string> json;
    int binary = 0;
    explicit FakeService(const std::string &p) : path(p)
    {
        unlink(path.c_str());
        struct sockaddr_un a;
        std::memset(&a, 0, sizeof a);
        a.sun_family = AF_UNIX;
        std::snprintf(a.sun_path, sizeof a.sun_path, "%s", path.c_str());
        ls = socket(AF_UNIX, SOCK_STREAM, 0);
        if (bind(ls, (struct sockaddr *)&a, sizeof a) < 0 || listen(ls, 1) < 0)
            std::printf("fake service: no socket\n");
        fcntl(ls, F_SETFL, O_NONBLOCK);
    }
    ~FakeService()
    {
        if (fd >= 0)
            close(fd);
        close(ls);
        unlink(path.c_str());
    }
    void pump(cr::Client &c, int64_t *now, int ms)
    {
        for (int i = 0; i < ms; i += 10) {
            *now += 10;
            c.poll(*now);
            if (fd < 0)
                fd = accept(ls, nullptr, nullptr);
            char b[65536];
            pollfd p{fd, POLLIN, 0};
            while (fd >= 0 && ::poll(&p, 1, 0) > 0) {
                const ssize_t n = read(fd, b, sizeof b);
                if (n <= 0)
                    break;
                in.append(b, (size_t)n);
            }
            size_t off = 0, used = 0, len = 0;
            uint8_t type = 0;
            const char *body = nullptr;
            bool bad = false;
            while (cr::next_message(in.data() + off, in.size() - off, &used, &type, &body, &len, &bad)) {
                if (type == cr::kJson)
                    json.push_back(std::string(body, len));
                else
                    binary++;
                off += used;
            }
            in.erase(0, off);
        }
    }
    void hello(const std::string &extra)
    {
        const std::string m = cr::encode(cr::kJson, "{\"ev\":\"hello\",\"proto\":1,\"backend\":\"id7\","
                                                    "\"targets\":\"map:1088x480,panel:1920x720\"" + extra + "}");
        if (write(fd, m.data(), m.size()) != (ssize_t)m.size())
            std::printf("fake service: hello not written\n");
    }
    /* The connection gone: the client connects again. */
    void hang_up()
    {
        close(fd);
        fd = -1;
        json.clear();
        in.clear();
    }
    bool sent(const std::string &part) const
    {
        for (const std::string &j : json)
            if (j.find(part) != std::string::npos)
                return true;
        return false;
    }
};

/* Rolled back to a service without canvases (its hello without canvas):
 * the client sends none of its canvases, nothing drawn in them (which that
 * service would draw on screen at canvas coordinates) and no bind of a
 * canvas, made before the connection or while connected, its other layers
 * as before; a service that takes canvases gets them all after its hello. */
static void canvases_to_an_older_service()
{
    FakeService old("/tmp/crs-old-service-" + std::to_string(getpid()));
    cr::Client c("theme", old.path);
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = co.h = 64;
    const uint32_t cv = c.canvas(co);
    cr::LayerOptions in;
    in.w = in.h = 64;
    cr::RenderState mask;
    mask.stencil_func = "always";
    const uint32_t art = c.effect_in(cv, in, cr::EffectOptions{"void main(){}", "", 0}, false, mask);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = lo.h = 64;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"void main(){}", "", 0});
    c.bind(shown, "u_canvas", cv);
    c.uniform(art, "u_level", {0.5f});
    int64_t now = 1000;
    old.pump(c, &now, 100);
    old.hello("");
    old.pump(c, &now, 100);
    const uint32_t mesh = c.mesh_in(cv, in, cr::MeshOptions());
    c.part(mesh, 1, cr::PartOptions{"void main(){}", "void main(){}", false, "back", "alpha"});
    cr::Geometry g;
    g.positions = {0, 0, 0, 1, 0, 0, 0, 1, 0};
    g.indices = {0, 1, 2};
    c.geometry(mesh, 1, g);
    c.uniform(art, "u_level", {0.7f});
    old.pump(c, &now, 100);
    const std::string ref_art = "\"ref\":" + std::to_string(art) + ",", ref_mesh = "\"ref\":" + std::to_string(mesh) + ",";
    ok("older service: no canvas, nothing drawn in one, no bind of one sent, before or after its hello",
       !c.takes_canvas() && old.sent("\"op\":\"layer\"") && !old.sent("\"op\":\"canvas\"") &&
           !old.sent("\"canvas\":") && !old.sent(ref_art) && !old.sent(ref_mesh) && !old.sent("\"op\":\"bind\"") &&
           !old.sent("stencil") && old.binary == 0);
    ok("older service: the layer on screen sent", old.sent("\"op\":\"layer\",\"ref\":" + std::to_string(shown) + ","));
    old.hang_up();
    old.pump(c, &now, 1000);   /* past the client's backoff: connected again */
    old.hello(",\"canvas\":1");
    old.pump(c, &now, 100);
    ok("a service that takes canvases: the canvas, the layers in it, their parts, geometry and uniforms, and the "
       "bind sent after its hello",
       c.takes_canvas() && old.sent("\"op\":\"canvas\",\"ref\":" + std::to_string(cv) + ",") &&
           old.sent("\"canvas\":" + std::to_string(cv)) && old.sent("\"op\":\"part\",\"ref\":" + std::to_string(mesh)) &&
           old.binary == 1 && old.sent("\"op\":\"uniform\",\"ref\":" + std::to_string(art)) &&
           old.sent("\"op\":\"bind\",\"ref\":" + std::to_string(shown)));
}

/* A part's second and third texture coordinates and second colour
 * (a_texcoord1, a_texcoord2, a_color1): the hello says the service takes
 * them, geometry with all six attributes reaches the renderer whole, a
 * vertex shader reading one the geometry lacks is refused by name, and an
 * M message's mask bits 8, 16 and 32 lay the arrays out after the colours. */
static void extra_attributes()
{
    Rig r;
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("attributes: the hello says the service takes a_texcoord1, a_texcoord2 and a_color1", c.takes_attributes2());
    cr::LayerOptions ml;
    ml.target = "panel";
    ml.w = 400;
    ml.h = 300;
    const uint32_t box = c.mesh(ml, cr::MeshOptions());
    cr::PartOptions po;
    po.vs = "#version 300 es\nin vec3 a_position;\nin vec3 a_normal;\nin vec2 a_texcoord;\nin vec4 a_color;\n"
            "in vec2 a_texcoord1;\nin vec2 a_texcoord2;\nin vec4 a_color1;\nuniform mat4 u_mvp;\nout vec4 v_c;\n"
            "void main(){v_c=a_color*a_color1+vec4(a_texcoord+a_texcoord1+a_texcoord2,a_normal.x,0.0);"
            "gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 300 es\nprecision mediump float;\nin vec4 v_c;\nout vec4 o;\nvoid main(){o=v_c;}";
    cr::Geometry g = cube();
    const size_t v = g.positions.size() / 3;
    g.texcoords.assign(v * 2, 0.25f);
    g.colors.assign(v * 4, 1.0f);
    g.texcoords1.assign(v * 2, 0.5f);
    g.texcoords2.assign(v * 2, 0.75f);
    g.colors1.assign(v * 4, 0.5f);
    ok("attributes: a part reading all seven, given geometry with all seven",
       c.part(box, 1, po) && c.geometry(box, 1, g));
    r.pump(400);
    FakeGraph *fg = r.gpu.graph("panel");
    unsigned has = 0;
    if (fg)
        for (const auto &kv : fg->shown.parts)
            has |= kv.second.attributes;
    ok("attributes: the renderer has every attribute of it",
       has == (crs::kAttrPosition | crs::kAttrNormal | crs::kAttrTexcoord | crs::kAttrColor | crs::kAttrTexcoord1 |
               crs::kAttrTexcoord2 | crs::kAttrColor1));
    ok("attributes: no error so far", e.errors.empty());

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":1,\"vs\":\"#version 300 es\\nin vec3 a_position;\\n"
             "in vec4 a_color1;\\nvoid main(){gl_Position=vec4(a_position,1.0)*a_color1;}\",\"fs\":\"#version 300 "
             "es\\nprecision mediump float;out vec4 o;void main(){o=vec4(1.0);}\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":2,\"vs\":\"#version 300 es\\nin vec3 a_position;\\n"
             "in vec2 a_texcoord2;\\nvoid main(){gl_Position=vec4(a_position,a_texcoord2.x);}\",\"fs\":\"#version "
             "300 es\\nprecision mediump float;out vec4 o;void main(){o=vec4(1.0);}\"}");
    /* three vertices: positions, then a_texcoord2 (mask 16) alone */
    std::string tri;
    for (float f : {0.f, 0.f, 0.f, 1.f, 0.f, 0.f, 0.f, 1.f, 0.f, 0.1f, 0.2f, 0.3f, 0.4f, 0.5f, 0.6f}) {
        char b[4];
        std::memcpy(b, &f, 4);
        tri.append(b, 4);
    }
    const std::string idx = std::string("\0\0\1\0\2\0", 6);
    raw.send_message(mesh_body(1, 1, 3, 3, 16, tri + idx));
    raw.send_message(mesh_body(1, 2, 3, 3, 16, tri + idx));
    raw.send_message(mesh_body(1, 2, 3, 3, 128, tri + idx));
    r.pump(100);
    const std::string ev = raw.events();
    ok("attributes: a vertex shader reading a_color1 refused geometry without it, by name",
       ev.find("reads a_color1, which the geometry lacks") != std::string::npos);
    ok("attributes: a_texcoord2 alone, mask 16, taken",
       ev.find("\"op\":\"mesh\",\"ref\":1,\"reason\":\"the part's vertex shader reads a_texcoord2") ==
           std::string::npos);
    ok("attributes: mask bit 128 refused", ev.find("32 (colors1)") != std::string::npos);
    const crs::MeshLayer *rm = nullptr;
    for (const crs::Layer *l : r.svc->compositor().layers())
        if (std::string(l->kind()) == "mesh" && (!rm || l->id() > rm->id()))
            rm = static_cast<const crs::MeshLayer *>(l);
    ok("attributes: the service holds a_texcoord2's bytes after the positions", rm && rm->part_bytes(2) == 3 * 5 * 4 + 6);
}

/* The frame guard (README.md "Frame guard") over the socket: a canvas
 * drawn every frame past a GPU budget of 1 Mpx/s is paced at 30 a second
 * once the window is full, the client told (frame_cap) and the status
 * saying so; the renderer then draws it about 30 times a second; a canvas
 * drawn once and the layers on screen are not paced. */
static void frame_guard_over_socket()
{
    Rig r;
    r.sc.frame_guard.gpu_px = 1000000;
    r.sc.canvas_rest_ms = 0;   /* drawn every frame, as a canvas something moves in */
    r.start();
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    std::string cap_target, cap_reason;
    unsigned cap_fps = 999;
    c.on_frame_cap = [&](const std::string &t, unsigned fps, const std::string &why) {
        cap_target = t;
        cap_fps = fps;
        cap_reason = why;
    };
    r.clients = {&c};
    r.pump(50);
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = 320;
    co.h = 160;
    const uint32_t cv = c.canvas(co);
    cr::CanvasOptions still = co;
    still.once = true;
    const uint32_t sv = c.canvas(still);
    cr::LayerOptions in;
    in.w = 320;
    in.h = 160;
    c.effect_in(cv, in, cr::EffectOptions{"#version 100\nprecision mediump float;\nvoid main(){gl_FragColor=vec4(1.0);}",
                                          "", 0});
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.w = 320;
    lo.h = 160;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                          "uniform sampler2D u_a;\nuniform sampler2D u_b;\nvarying vec2 v_uv;\n"
                                                          "void main(){gl_FragColor=texture2D(u_a,v_uv)+texture2D(u_b,v_uv);}",
                                                          "", 0});
    c.bind(shown, "u_a", cv);
    c.bind(shown, "u_b", sv);
    r.pump(2000);
    FakeGraph *g = r.gpu.graph("panel");
    auto find = [&](bool once) -> const FakeCanvas * {
        if (g)
            for (const auto &kv : g->shown.canvases)
                if (kv.second.spec.once == once)
                    return &kv.second;
        return nullptr;
    };
    ok("frame guard: drawn every frame before the window is full", find(false) && !find(false)->paced && cap_fps == 999);
    r.pump(4000);
    g = r.gpu.graph("panel");
    const FakeCanvas *fc = find(false);
    ok("frame guard: past the budget, the canvas paced, the client told 30 a second and why",
       fc && fc->paced && cap_target == "panel" && cap_fps == 30 && cap_reason.find("canvas area") != std::string::npos);
    ok("frame guard: the canvas drawn once not paced", find(true) && !find(true)->paced);
    const int before = fc ? fc->redraws : 0;
    r.pump(2000);
    g = r.gpu.graph("panel");
    fc = find(false);
    const int drawn = fc ? fc->redraws - before : 0;
    ok("frame guard: paced, the renderer draws it about 30 times a second", drawn >= 54 && drawn <= 62);
    if (drawn < 54 || drawn > 62)
        std::printf("     %d redraws in 2 s\n", drawn);
    const std::string st = r.svc->server().status_text(r.now);
    ok("frame guard: the status says so",
       st.find("frames panel: canvases drawn 30 a second") != std::string::npos);
    ok("frame guard: no error", e.errors.empty());
}

/* A canvas drawn every frame within the GPU budget stays so when its
 * target is off the display for a while (the stock HMI's content over its
 * slot): the time away is not counted as drawn, nor counted whole once the
 * window has moved past its start. */
static void frame_guard_off_screen()
{
    Rig r;
    /* a 320x160 canvas and its copy at 60 a second: 6.1 Mpx/s */
    r.sc.frame_guard.gpu_px = 6500000;
    r.sc.canvas_rest_ms = 0;   /* drawn every frame, as a canvas something moves in */
    r.start();
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    unsigned cap_fps = 999;
    c.on_frame_cap = [&](const std::string &, unsigned fps, const std::string &) { cap_fps = fps; };
    r.clients = {&c};
    r.pump(50);
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = 320;
    co.h = 160;
    const uint32_t cv = c.canvas(co);
    cr::LayerOptions in;
    in.w = 320;
    in.h = 160;
    c.effect_in(cv, in, cr::EffectOptions{"#version 100\nprecision mediump float;\nvoid main(){gl_FragColor=vec4(1.0);}",
                                          "", 0});
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.w = 320;
    lo.h = 160;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                          "uniform sampler2D u_a;\nvarying vec2 v_uv;\n"
                                                          "void main(){gl_FragColor=texture2D(u_a,v_uv);}",
                                                          "", 0});
    c.bind(shown, "u_a", cv);
    r.pump(7000);
    const FrameGuard *fg = r.svc->compositor().frame_guard(1);
    ok("frame guard: within the budget, drawn every frame", fg && fg->fps() == 0 && cap_fps == 999);
    r.port.steal(r.sc.targets[1]);
    r.pump(1600);
    ok("frame guard: the target off the display", !r.svc->slots().flushing(1));
    r.port.free_slot(r.sc.targets[1]);
    r.pump(300);
    ok("frame guard: the window has less for the time away",
       r.svc->slots().flushing(1) && fg->gpu_px_per_s() > 3500000 && fg->gpu_px_per_s() < 5000000);
    uint64_t most = 0;
    for (int i = 0; i < 70; i++) {
        r.pump(100);
        most = std::max(most, fg->gpu_px_per_s());
    }
    ok("frame guard: back on it, the time away never counted as drawn", fg->fps() == 0 && cap_fps == 999 && most <= 6200000);
    if (most > 6200000)
        std::printf("     %.2f Mpx/s at the most\n", most / 1e6);
    ok("frame guard: no error off the display", e.errors.empty());
}

/* cr::Geometry as an aggregate of its first five members, as written
 * before the extra attributes came, still means positions, normals,
 * texcoords, colors and indices: drawn as such. */
static void legacy_geometry_aggregate()
{
    const cr::Geometry g{{0, 0, 0, 1, 0, 0, 0, 1, 0}, {}, {}, {}, {0, 1, 2}};
    ok("geometry: the five-member aggregate's fifth is the indices",
       g.indices.size() == 3 && g.texcoords1.empty() && g.texcoords2.empty() && g.colors1.empty());
    Rig r;
    cr::Client c("legacy", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = 100;
    lo.h = 100;
    const uint32_t m = c.mesh(lo, cr::MeshOptions());
    cr::PartOptions po;
    po.vs = "#version 100\nattribute vec3 a_position;uniform mat4 u_mvp;void main(){gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 100\nprecision mediump float;void main(){gl_FragColor=vec4(1.0);}";
    ok("geometry: the legacy aggregate taken by the client", c.part(m, 1, po) && c.geometry(m, 1, g));
    r.pump(300);
    FakeGraph *fg = r.gpu.graph("panel");
    bool drawn = false;
    if (fg)
        for (const auto &kv : fg->shown.parts)
            drawn = drawn || kv.second.indices == 3;
    ok("geometry: drawn as one triangle", drawn && e.errors.empty());
}

/* part_set kept whole: a count and an order, then visibility alone, come
 * back together after a service restart; an update the service refuses
 * (a count past the part's instances) changes nothing, its order neither. */
static void part_set_replay()
{
    Rig r;
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = 100;
    lo.h = 100;
    const uint32_t m = c.mesh(lo, cr::MeshOptions());
    cr::PartOptions po;
    po.vs = "#version 300 es\nin vec3 a_position;uniform mat4 u_mvp;void main(){gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 300 es\nprecision mediump float;out vec4 o;void main(){o=vec4(1.0);}";
    cr::RenderState look;
    look.instances = 8;
    c.part(m, 1, po, look) && c.geometry(m, 1, cube());
    c.part(m, 2, po, look) && c.geometry(m, 2, cube());
    cr::PartSet a;
    a.count = 5;
    a.order = -3;
    c.part_set(m, 2, a);
    cr::PartSet hide;
    hide.visible = false;
    c.part_set(m, 2, hide);
    r.pump(300);
    /* the drawing parts as shown, in the order they were made */
    auto shown = [&](size_t k) -> const FakePart * {
        FakeGraph *g = r.gpu.graph("panel");
        size_t at = 0;
        if (g)
            for (const auto &kv : g->shown.parts)
                if (!kv.second.pivot && at++ == k)
                    return &kv.second;
        return nullptr;
    };
    auto part2 = [&] { return shown(1); };
    const FakePart *p = part2();
    ok("part_set replay: hidden, at 5, first in the order", p && !p->visible && p->count == 5 && p->rank == 0);
    /* refused by the client: nothing sent or kept */
    cr::PartSet bad;
    bad.count = 9;
    bad.order = 7;
    cr::PartSet far;
    far.order = 1001;
    cr::PartSet below;
    below.count = -2;
    ok("part_set replay: a count past the part's 8 instances, an order past 1000 or a count below -1 refused",
       !c.part_set(m, 2, bad) && !c.part_set(m, 2, far) && !c.part_set(m, 2, below));
    /* refused by the service: part 3 draws its 196605 indices once at
     * most; 2 instances go past the part's bound */
    c.part(m, 3, po, look);
    cr::PartSet one;
    one.count = 1;
    one.order = 5;
    c.part_set(m, 3, one);
    cr::Geometry big;
    big.positions = {0, 0, 0, 1, 0, 0, 0, 1, 0};
    big.indices.assign(crs::kMaxPartIndices, 0);
    for (size_t i = 0; i < big.indices.size(); i++)
        big.indices[i] = (uint16_t)(i % 3);
    c.geometry(m, 3, big);
    c.part_set(m, 3, hide);
    cr::PartSet twice;
    twice.count = 2;
    twice.order = -7;
    c.part_set(m, 3, twice);
    /* then one the service takes, after the refused one */
    cr::PartSet still;
    still.visible = false;
    c.part_set(m, 3, still);
    /* and a pivot, which draws nothing: refused, nothing kept for it */
    c.pivot(m, 4, 0);
    cr::PartSet pivot_set;
    pivot_set.visible = false;
    c.part_set(m, 4, pivot_set);
    r.pump(300);
    p = part2();
    const FakePart *p3 = shown(2);
    ok("part_set replay: the bad updates changed nothing", p && !p->visible && p->count == 5 && p->rank == 0);
    ok("part_set replay: the service refused part 3's 2 instances and the pivot's update",
       e.errors.size() == 2 && e.errors[0].find("a part draws at most 196605 indices") != std::string::npos &&
           e.errors[1].find("a pivot draws nothing") != std::string::npos);
    ok("part_set replay: part 3 hidden, once, last in the order", p3 && !p3->visible && p3->count == 1 && p3->rank == 2);
    r.svc.reset();
    r.start();
    r.pump(3000);
    p = part2();
    p3 = shown(2);
    ok("part_set replay: after a restart the count and order come back with the visibility",
       p && !p->visible && p->count == 5 && p->rank == 0);
    ok("part_set replay: after a restart part 3 is as the service took it, the refused update left out",
       p3 && !p3->visible && p3->count == 1 && p3->rank == 2 && p3->indices == crs::kMaxPartIndices);
    ok("part_set replay: nothing refused again after the restart", e.errors.size() == 2);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    std::string vs;
    for (char ch : po.vs)
        vs += ch == '\n' ? std::string("\\n") : std::string(1, ch);
    std::string fs;
    for (char ch : po.fs)
        fs += ch == '\n' ? std::string("\\n") : std::string(1, ch);
    for (int k = 1; k <= 2; k++)
        raw.send("{\"op\":\"part\",\"ref\":1,\"part\":" + std::to_string(k) + ",\"vs\":\"" + vs + "\",\"fs\":\"" + fs +
                 "\",\"instances\":4}");
    raw.send("{\"op\":\"part_set\",\"ref\":1,\"part\":2,\"order\":-9,\"count\":5}");
    r.pump(200);
    const std::string ev = raw.events();
    Compositor &comp = r.svc->compositor();
    (void)comp;
    ok("part_set replay: an update with a count past the instances refused",
       ev.find("count is 0 to the part's instances (4)") != std::string::npos);
    /* its order unchanged: a later valid update's rank shows it */
    bool same_order = true;
    FakeGraph *g = r.gpu.graph("panel");
    if (g)
        for (const auto &kv : g->shown.parts)
            if (kv.second.look.instances == 4 && kv.second.rank == 0 && kv.first == std::prev(g->shown.parts.end())->first)
                same_order = false;
    ok("part_set replay: the refused update changed no order", same_order);
}

/* uniform_vectors() never counts less than a shader declares: arrays by a
 * number, a #define or a const int (the largest), matrices by columns,
 * every #if branch; what it cannot size (a struct, a block, an array of
 * arrays, a size of anything else) and what the preprocessor could turn
 * into a declaration (a function-like #define, one of or holding a word
 * declarations are made of, #undef, a continued line) is refused, and so
 * is a part with such a shader. */
static void uniform_count()
{
    auto count = [](const std::string &src, uint32_t *n) {
        std::string why;
        return crs::uniform_vectors(src, n, &why);
    };
    uint32_t n = 0;
    ok("uniforms: vec4[42], mat4, float[3], a sampler: 49",
       count("uniform vec4 u_a[42];\nuniform highp mat4 u_m;\nuniform float u_f[3];uniform sampler2D u_s;", &n) && n == 49);
    ok("uniforms: a #define size, the largest of two branches",
       count("#if A\n#define N 10\n#else\n#define N 40\n#endif\nuniform vec4 u_a[N];", &n) && n == 40);
    ok("uniforms: both #if branches counted",
       count("#ifdef A\nuniform vec4 u_a[100];\n#else\nuniform vec4 u_b[100];\n#endif\n", &n) && n == 200);
    ok("uniforms: two names in one declaration", count("uniform mat3 u_a, u_b[2];", &n) && n == 9);
    ok("uniforms: hex and u sizes", count("uniform vec4 u_a[0x10];uniform vec4 u_b[4u];", &n) && n == 20);
    ok("uniforms: a struct refused", !count("struct S { vec4 a[200]; };\nuniform S u_s;", &n));
    ok("uniforms: a block refused", !count("layout(std140) uniform B { vec4 a[200]; };", &n));
    ok("uniforms: a size by expression refused", !count("#define N 4\nuniform vec4 u_a[N*2];", &n));
    ok("uniforms: a size by an undefined name refused", !count("uniform vec4 u_a[M];", &n));
    ok("uniforms: an array of arrays refused", !count("uniform vec4 u_a[2][3];", &n));
    /* a #define is a single literal or it sizes nothing */
    ok("uniforms: a #define of an expression refused, not counted at its first token",
       !count("#define LANES 2 + 1\nuniform vec4 paint[LANES];\n", &n));
    ok("uniforms: one of two #if branches an expression: refused",
       !count("#if A\n#define N 4\n#else\n#define N (2*3)\n#endif\nuniform vec4 u_a[N];", &n));
    ok("uniforms: a #define with comments after it counted",
       count("#define N 12 // lanes\n#define M /* rows */ 3 /* more */\nuniform vec4 u_a[N];uniform vec4 u_b[M];", &n) &&
           n == 15);
    ok("uniforms: # define, spaced, counted", count("  #  define N 7\nuniform vec4 u_a[N];", &n) && n == 7);
    ok("uniforms: a function-like, empty or continued #define sizes nothing",
       !count("#define N(x) 4\nuniform vec4 u_a[N];", &n) && !count("#define N\nuniform vec4 u_a[N];", &n) &&
           !count("#define N 4 \\\n + 1\nuniform vec4 u_a[N];", &n));
    ok("uniforms: a #define past 32 bits, or signed, refused",
       !count("#define N 4294967296\nuniform vec4 u_a[N];", &n) &&
           !count("#define N 99999999999999999999999\nuniform vec4 u_a[N];", &n) &&
           !count("#define N -1\nuniform vec4 u_a[N];", &n) && !count("uniform vec4 u_a[0x100000000];", &n));
    ok("uniforms: the largest 32-bit sizes saturate, never wrap",
       count("uniform mat4 u_a[4294967295];uniform mat4 u_b[4294967295];", &n) && n == UINT32_MAX);
    ok("uniforms: a #define unused elsewhere does not matter", count("#define K 2 + 1\nuniform vec4 u_a[3];", &n) && n == 3);
    /* the preprocessor declares nothing that is not counted */
    ok("uniforms: a #define that holds uniform refused", !count("#define U uniform\nU vec4 u_a[1000];", &n));
    ok("uniforms: a function-like #define refused",
       !count("#define D(n) uniform vec4 n[1000];\nD(u_a)", &n) &&
           !count("#define X(a,b) a[1000] b\nX(uniform vec4 u_a, ;)", &n) &&
           !count("#define sq(x) ((x)*(x))\nuniform vec4 u_a;", &n));
    ok("uniforms: a #define of a uniform's name refused", !count("#define u_a u_a[1000]\nuniform vec4 u_a;", &n));
    ok("uniforms: a #define of a type, or holding one, refused",
       !count("#define vec4 mat4\nuniform vec4 u_a[200];", &n) && !count("#define V mat4\nuniform vec4 u_a;", &n) &&
           !count("#define highp\nuniform highp vec4 u_a;", &n));
    ok("uniforms: #undef refused", !count("#define N 1\n#undef N\nconst int N = 1000;\nuniform vec4 u_a[N];", &n));
    ok("uniforms: #if 0 is a branch as any other, counted",
       count("#if 0\n#define N 1\n#endif\nconst int N = 1000;\nuniform vec4 u_a[N];", &n) && n == 1000 &&
           count("#if 0\nuniform vec4 u_a[100];\n#endif\nuniform vec4 u_b;", &n) && n == 101);
    ok("uniforms: a backslash refused, wherever it is",
       !count("uni\\\nform vec4 u_a[1000];", &n) && !count("uniform vec4 u_a; // a \\ b\n", &n));
    ok("uniforms: a directive after a comment is a directive",
       count("#define N 1\n/**/#define N 1000\nuniform vec4 u_a[N];", &n) && n == 1000 &&
           !count("#define N 1\n/* */ # undef N\nuniform vec4 u_a[N];", &n));
    ok("uniforms: a carriage return ends a line comment",
       count("// hidden\runiform vec4 u_a[1000];\r\nuniform vec4 u_b;", &n) && n == 1001);
    ok("uniforms: a declaration cut short, or in parentheses, refused",
       !count("uniform vec4 u_a[1000]", &n) && !count("uniform", &n) && !count("f(uniform vec4 u_a[9];)", &n));
    /* the legal forms it sizes exactly */
    ok("uniforms: type[size] name", count("uniform vec4[4] u_a, u_b;uniform mat3[2] u_m;", &n) && n == 14);
    ok("uniforms: type[size] name[size] is an array of arrays", !count("uniform vec4[4] u_a[2];", &n));
    ok("uniforms: a #define in parentheses", count("#define N (4)\nuniform vec4 u_a[N];", &n) && n == 4);
    ok("uniforms: a const int as a size",
       count("const int N = 4;\nuniform vec4 u_a[N];\nvoid main(){for(int i=0;i<N;i++){if(i==N)break;}}", &n) && n == 4 &&
           count("const uint N = 6u;\nuniform vec4 u_a[N];", &n) && n == 6);
    ok("uniforms: the largest of a const and a #define of one name",
       count("#ifdef A\n#define N 1000\n#else\nconst int N = 4;\n#endif\nuniform vec4 u_a[N];", &n) && n == 1000);
    ok("uniforms: a const not a literal's, or given a value twice in other words, refused",
       !count("const int N = 2 * 2;\nuniform vec4 u_a[N];", &n) &&
           !count("const int M = 1, N = 1000;\nuniform vec4 u_a[N];", &n) &&
           !count("#if A\nconst int N = 4;\n#else\nconst highp int N = 1000;\n#endif\nuniform vec4 u_a[N];", &n));
    ok("uniforms: a const beside a #define that is no literal refused",
       !count("#define EQ =\nconst int N = 4;\nuniform vec4 u_a[N];", &n));
    Rig r;
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":1,\"vs\":\"#version 300 es\\nin vec3 a_position;struct S{vec4 a[300];};"
             "uniform S u_s;void main(){gl_Position=vec4(a_position,1.0)+u_s.a[0];}\",\"fs\":\"#version 300 es\\n"
             "precision mediump float;out vec4 o;void main(){o=vec4(1.0);}\"}");
    r.pump(200);
    ok("uniforms: a part whose shader declares a struct uniform refused",
       raw.events().find("a uniform of type S (a struct or a block) is not counted") != std::string::npos);
}

/* The renderer refusing to pace a canvas (its passes not all taking
 * render-once, put back as they were): the canvas goes on drawn every
 * frame, counted so, and is asked again until it takes; then it is drawn
 * paced. */
static void frame_guard_pace_refused()
{
    Rig r;
    r.sc.frame_guard.gpu_px = 1000000;
    r.sc.canvas_rest_ms = 0;   /* drawn every frame, as a canvas something moves in */
    r.start();
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = 320;
    co.h = 160;
    const uint32_t cv = c.canvas(co);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.w = 320;
    lo.h = 160;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                          "uniform sampler2D u_a;\nvarying vec2 v_uv;\n"
                                                          "void main(){gl_FragColor=texture2D(u_a,v_uv);}",
                                                          "", 0});
    c.bind(shown, "u_a", cv);
    r.pump(500);
    FakeGraph *g = r.gpu.graph("panel");
    if (g)
        g->refuse_pace = 3;
    r.pump(5600);
    auto canvas = [&]() -> const FakeCanvas * {
        FakeGraph *fg = r.gpu.graph("panel");
        return fg && !fg->shown.canvases.empty() ? &fg->shown.canvases.begin()->second : nullptr;
    };
    const FakeCanvas *fc = canvas();
    const Canvas *own = nullptr;
    for (const Canvas *x : r.svc->compositor().canvases())
        own = x;
    ok("pace refused: the guard stepped down, the canvas asked again and paced once it took",
       fc && fc->paced && fc->pace_calls == 4 && own && own->paced() == 30 && !own->pace_pending());
    const int before = fc ? fc->redraws : 0;
    r.pump(1000);
    fc = canvas();
    const int drawn = fc ? fc->redraws - before : 0;
    ok("pace refused: then drawn about 30 a second", drawn >= 27 && drawn <= 31);
    if (g)
        g->refuse_pace = 1000;
    r.svc->compositor().set_frame_guard(FrameGuardConfig());   /* no budget held: the guard may go back up */
    for (const Canvas *x : r.svc->compositor().canvases())
        const_cast<Canvas *>(x)->pace(0);
    r.pump(500);
    own = nullptr;
    for (const Canvas *x : r.svc->compositor().canvases())
        own = x;
    fc = canvas();
    ok("pace refused: a return to every frame refused keeps it paced at its last rate, asked again",
       own && own->paced() == 30 && own->pace_pending() && fc && fc->paced && fc->pace_calls > 5);
    if (g)
        g->refuse_pace = 0;
    r.pump(300);
    own = nullptr;
    for (const Canvas *x : r.svc->compositor().canvases())
        own = x;
    ok("pace refused: once taken, drawn every frame", own && own->paced() == 0 && !own->pace_pending() &&
                                                         canvas() && !canvas()->paced);
}

/* A pace whose passes do not all take it and whose putting back fails
 * too (Graph::pace_mixed()): the canvas knows its passes are mixed,
 * redraws them at each stage so none stops drawing, and asks again
 * kPaceRetryMs apart until a call takes on every pass, also when the
 * guard has gone back to every frame meanwhile; on both the way to
 * paced and the way back. */
static void frame_guard_pace_mixed()
{
    CanvasSpec spec;
    spec.w = 320;
    spec.h = 160;
    FakeGraph g;
    Canvas cv(99, 0, spec);
    ok("pace mixed: attached", cv.attach(&g));
    auto fc = [&]() -> const FakeCanvas & { return g.pending.canvases.begin()->second; };
    /* from every frame: one pass refuses, and putting it back refuses */
    g.refuse_pass = 100;
    g.refuse_rollback = 100;
    cv.pace(20);
    int64_t t = 100;
    for (int i = 0; i < 3; i++, t += 100)
        cv.stage(t);
    ok("pace mixed: its passes mixed, known so, asked again", cv.pace_mixed() && cv.pace_pending() &&
                                                                  fc().mixed && fc().pace_calls == 4);
    ok("pace mixed: redrawn at each stage meanwhile, counted as drawn every frame",
       fc().redraws == 3 && cv.drew() && cv.paced() == 0);
    ok("pace mixed: woken a frame apart", cv.wake_in_ms(t) == Canvas::kMixedRedrawMs);
    /* staged every frame, asked no more often than kPaceRetryMs */
    const int calls = fc().pace_calls;
    for (int i = 0; i < 5; i++)
        cv.stage(t - 90 + 16 * i);
    ok("pace mixed: redrawn each frame, asked again 100 ms apart at most",
       fc().redraws == 8 && fc().pace_calls == calls);
    /* the guard back to every frame: want and the last pace taken agree,
     * yet the passes are still mixed (the one paced now refusing), so it
     * is not left there */
    g.refuse_pass_at = 0;
    cv.pace(0);
    t += 100;
    cv.stage(t);
    ok("pace mixed: back to every frame refused too, still mixed and asked",
       cv.pace_mixed() && cv.pace_pending() && fc().pace_calls == calls + 2 && fc().redraws == 9);
    /* the renderer takes the next call: every pass every frame again */
    g.refuse_pass = g.refuse_rollback = 0;
    g.refuse_pass_at = -1;
    t += 200;
    cv.stage(t);
    ok("pace mixed: repaired, every pass drawn every frame", !cv.pace_mixed() && !cv.pace_pending() && !fc().mixed &&
                                                                 !fc().paced && fc().once == std::vector<bool>(3, false));
    const int redraws = fc().redraws;
    cv.stage(t + 100);
    ok("pace mixed: then no redraw is asked", fc().redraws == redraws && cv.wake_in_ms(t + 100) == -1);
    /* the way back: paced, then a return to every frame left mixed */
    cv.pace(20);
    cv.stage(t += 100);
    ok("pace mixed: paced", cv.paced() == 20 && !cv.pace_pending() && fc().once == std::vector<bool>(3, true));
    g.refuse_pass = 2;
    g.refuse_rollback = 2;
    cv.pace(0);
    ok("pace mixed: a return to every frame left mixed, redrawn", cv.pace_mixed() && cv.paced() == 0 && fc().mixed);
    const int before = fc().redraws;
    cv.stage(t += 16);
    ok("pace mixed: redrawn while mixed", fc().redraws == before + 1);
    cv.stage(t += 100);
    ok("pace mixed: then every frame, all passes agreeing", !cv.pace_mixed() && !cv.pace_pending() &&
                                                               fc().once == std::vector<bool>(3, false));
    /* a refusal put back whole is not mixed: drawn as it was, asked again */
    g.refuse_pass = 1;
    cv.pace(20);
    ok("pace mixed: a refusal put back whole is not mixed", !cv.pace_mixed() && cv.pace_pending() && cv.paced() == 0 &&
                                                                fc().once == std::vector<bool>(3, false));
    cv.detach(true);
}

/* The frame guard holds canvases drawn once too: one redrawn for each
 * change of its layer, changes every 10 ms past a budget of 1 Mpx/s, is
 * redrawn at most 30 times a second once the guard steps (the changes in
 * between drawn together), on a target with no other canvas; and one
 * sampling a paced canvas is drawn again only when that one is drawn,
 * not at every flush between. */
static void frame_guard_once_canvases()
{
    Rig r;
    r.sc.frame_guard.gpu_px = 1000000;
    r.start();
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    cr::CanvasOptions co;
    co.target = "panel";
    co.w = 320;
    co.h = 160;
    co.once = true;
    const uint32_t cv = c.canvas(co);
    cr::LayerOptions in;
    in.w = 320;
    in.h = 160;
    const uint32_t art = c.effect_in(cv, in, cr::EffectOptions{"#version 100\nprecision mediump float;\nuniform float u_t;\n"
                                                               "void main(){gl_FragColor=vec4(u_t);}",
                                                               "", 0});
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.w = 320;
    lo.h = 160;
    const uint32_t shown = c.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                          "uniform sampler2D u_a;\nvarying vec2 v_uv;\n"
                                                          "void main(){gl_FragColor=texture2D(u_a,v_uv);}",
                                                          "", 0});
    c.bind(shown, "u_a", cv);
    auto run = [&](int ms) {
        for (int t = 0; t < ms; t += 10) {
            c.uniform(art, "u_t", {(float)(t % 1000) / 1000.0f});
            r.pump(10);
        }
    };
    auto redraws = [&]() {
        FakeGraph *g = r.gpu.graph("panel");
        return g && !g->shown.canvases.empty() ? g->shown.canvases.begin()->second.redraws : -1;
    };
    run(1000);
    const int a0 = redraws();
    run(1000);
    const int fast = redraws() - a0;
    run(5000);
    const int b0 = redraws();
    run(2000);
    const int held = redraws() - b0;
    const FrameGuard *fg = r.svc->compositor().frame_guard(1);
    ok("once: a canvas drawn once, changed every 10 ms, past the budget: the guard steps",
       fg && fg->fps() == 30 && fast > 60);
    ok("once: then redrawn at most 30 times a second, its changes drawn together", held >= 50 && held <= 62);
    if (fast <= 60 || held < 50 || held > 62)
        std::printf("     %d redraws a second before, %d in 2 s after\n", fast, held);

    /* a paced canvas P, a canvas Q drawn once sampling it, flushes every
     * 10 ms from a layer on screen */
    Rig r2;
    r2.sc.frame_guard.gpu_px = 1000000;
    r2.sc.canvas_rest_ms = 0;   /* drawn every frame, as a canvas something moves in */
    r2.start();
    cr::Client c2("g65", r2.path);
    r2.clients = {&c2};
    r2.pump(50);
    cr::CanvasOptions pc;
    pc.target = "panel";
    pc.w = 320;
    pc.h = 160;
    const uint32_t P = c2.canvas(pc);
    pc.once = true;
    const uint32_t Q = c2.canvas(pc);
    c2.effect_in(P, in, cr::EffectOptions{"#version 100\nprecision mediump float;\nvoid main(){gl_FragColor=vec4(1.0);}",
                                          "", 0});
    const uint32_t q = c2.effect_in(Q, in, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                             "uniform sampler2D u_p;\nvarying vec2 v_uv;\n"
                                                             "void main(){gl_FragColor=texture2D(u_p,v_uv);}",
                                                             "", 0});
    c2.bind(q, "u_p", P);
    const uint32_t s2 = c2.effect(lo, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                         "uniform sampler2D u_a;\nuniform float u_t;\nvarying vec2 v_uv;\n"
                                                         "void main(){gl_FragColor=texture2D(u_a,v_uv)*u_t;}",
                                                         "", 0});
    c2.bind(s2, "u_a", Q);
    auto run2 = [&](int ms) {
        for (int t = 0; t < ms; t += 10) {
            c2.uniform(s2, "u_t", {(float)(t % 1000) / 1000.0f});
            r2.pump(10);
        }
    };
    auto counts = [&](int *p, int *qq) {
        FakeGraph *g = r2.gpu.graph("panel");
        *p = *qq = -1;
        if (g)
            for (const auto &kv : g->shown.canvases)
                (kv.second.spec.once ? *qq : *p) = kv.second.redraws;
    };
    run2(7000);
    int p0, q0, p1, q1;
    counts(&p0, &q0);
    run2(2000);
    counts(&p1, &q1);
    ok("once: a canvas drawn once sampling a paced one drawn again only with it",
       p1 - p0 >= 50 && p1 - p0 <= 62 && q1 - q0 <= p1 - p0 && q1 - q0 >= (p1 - p0) / 2);
    if (!(p1 - p0 >= 50 && p1 - p0 <= 62 && q1 - q0 <= p1 - p0))
        std::printf("     P %d, Q %d redraws in 2 s\n", p1 - p0, q1 - q0);
}

/* A client gone takes its canvases, the ones sharing another's buffers
 * before the one they share: ten owners in a row, each with a shared pair
 * of 4 samples, leave no canvas and no pixel memory behind, and the next
 * owner has its whole share; over the socket, ten clients in a row
 * disconnecting with such a pair leave the next one room for its own. */
static void shared_canvases_owner_gone()
{
    Rig r;
    Compositor &comp = r.svc->compositor();
    CanvasSpec spec;
    spec.w = 320;
    spec.h = 160;
    spec.samples = 4;
    bool all = true;
    for (uint64_t owner = 1001; owner <= 1010; owner++) {
        std::string err;
        const uint32_t base = comp.add_canvas(owner, 1, spec, &err);
        const uint32_t child = base ? comp.add_canvas(owner, 1, spec, &err, base) : 0;
        comp.remove_owner(owner);
        all = all && base && child && !comp.canvas(base) && !comp.canvas(child);
    }
    ok("owner gone: each shared pair dropped, the shared one after the one sharing it",
       all && comp.canvases().empty());
    std::string err;
    bool four = true;
    for (int k = 0; k < 4; k++)
        four = comp.add_canvas(2000, 1, spec, &err) != 0 && four;
    ok("owner gone: the next owner makes its four canvases", four && err.empty());
    comp.remove_owner(2000);

    bool clean = true;
    for (int k = 0; k < 10; k++) {
        cr::Client c("g65", r.path);
        Events e;
        e.wire(c);
        r.clients = {&c};
        r.pump(50);
        cr::CanvasOptions co;
        co.target = "panel";
        co.w = 800;
        co.h = 240;
        co.depth = true;
        co.samples = 4;
        const uint32_t rc = c.canvas(co);
        co.share = rc;
        c.canvas(co);
        r.pump(100);
        clean = clean && e.errors.empty();
        r.clients.clear();
    }
    r.pump(200);
    ok("owner gone: ten clients in a row with a shared pair, each taken in full",
       clean && comp.canvases().empty());
}

/* A G65 HUD rig: the guarded HUD target on id7 (TargetSpec::guarded_hud). */
static void g65_rig(Rig &r)
{
    TargetSpec h;
    h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
    h.yield_slots = {0x300, 0x321, 0x322};
    r.sc.targets.push_back(h);
    r.sc.backend = "id7";
    r.start();
}

/* The client's 3D composites (mesh layers) and nav instruction images, by
 * whether each is visible. */
struct LeaseView {
    int mesh_on = 0, mesh_off = 0, nav_on = 0, nav_off = 0;
};
static LeaseView lease_view(Rig &r)
{
    LeaseView v;
    for (const crs::Layer *l : r.svc->compositor().layers()) {
        if (std::string(l->kind()) == "mesh")
            (l->params.visible ? v.mesh_on : v.mesh_off)++;
        else if (l->params.hud_instruction)
            (l->params.visible ? v.nav_on : v.nav_off)++;
    }
    return v;
}

static size_t count_of(const std::string &s, const std::string &what)
{
    size_t n = 0;
    for (size_t at = s.find(what); at != std::string::npos; at = s.find(what, at + 1))
        n++;
    return n;
}

/* The 3D lease (PROTOCOL.md "3D lease"): a G65 HUD client whose hello has
 * scene_lease 1 and that renews neither by scene_refresh nor by hud_alive
 * for 1200 ms has its 3D composites hidden, not dropped, and is told
 * (scene_expired with an epoch); updates to them read after that, its
 * heartbeat and a refresh without the epoch included, are refused and
 * show nothing; scene_refresh with the epoch shows them as they were. Its
 * nav instruction layers keep their own rules throughout. */
static void scene_lease()
{
    Rig r;
    g65_rig(r);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1}");
    r.pump(20);
    ok("lease: the hello reply gives scene_lease 1200", raw.events().find("\"scene_lease\":1200") != std::string::npos);
    ok("lease: and scene_discard 1", raw.events().find("\"scene_discard\":1") != std::string::npos);
    raw.send("{\"op\":\"canvas\",\"ref\":1,\"target\":\"hud\",\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"layer\",\"ref\":2,\"target\":\"hud\",\"kind\":\"mesh\",\"canvas\":1,\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"layer\",\"ref\":4,\"target\":\"hud\",\"kind\":\"image\",\"hud_instruction\":1,"
             "\"x\":465,\"y\":117,\"w\":310,\"h\":110}");
    raw.send("{\"op\":\"layer\",\"ref\":5,\"target\":\"hud\",\"kind\":\"mesh\",\"visible\":0,\"y\":46,\"w\":800,"
             "\"h\":240}");
    for (int i = 0; i < 4; i++) {
        raw.send("{\"op\":\"scene_refresh\"}");
        r.pump(100);
    }
    LeaseView v = lease_view(r);
    ok("lease: renewed, the composites and the nav layer shown", v.mesh_on == 2 && v.mesh_off == 1 && v.nav_on == 1);
    ok("lease: no error so far", raw.events().find("\"ev\":\"error\"") == std::string::npos);

    /* the producer stalls after a last refresh: still shown just short of
     * 1200 ms, hidden by about 1200 ms */
    raw.send("{\"op\":\"scene_refresh\"}");
    r.pump(5);
    r.pump(1160);
    v = lease_view(r);
    ok("lease: shown 1160 ms into a stall", v.mesh_on == 2 && raw.events().find("scene_expired") == std::string::npos);
    r.pump(45);
    v = lease_view(r);
    ok("lease: hidden by 1210 ms into the stall", v.mesh_on == 0 && v.mesh_off == 3);
    ok("lease: hidden, not dropped", r.svc->compositor().layers().size() == 4);
    ok("lease: the client told, with the epoch",
       raw.events().find("{\"ev\":\"scene_expired\",\"epoch\":1}") != std::string::npos);
    ok("lease: the nav instruction layer is left as it was", v.nav_on == 1 && v.nav_off == 0);

    /* what the producer had queued before it saw the event, read late */
    raw.in.clear();
    raw.send("{\"op\":\"set\",\"ref\":3,\"visible\":1}");
    raw.send("{\"op\":\"uniform\",\"ref\":3,\"part\":1,\"name\":\"u_k\",\"type\":\"float\",\"v\":\"1\"}");
    raw.send("{\"op\":\"transform\",\"ref\":2,\"part\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":6,\"target\":\"hud\",\"kind\":\"mesh\",\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"canvas\",\"ref\":7,\"target\":\"hud\",\"w\":100,\"h\":100}");
    raw.send_message(mesh_body(3, 1, 3, 3, 0, std::string(36 + 6, '\0')));
    /* what follows for the layer just refused is as stale as it is */
    raw.send("{\"op\":\"part\",\"ref\":6,\"part\":1,\"vs\":\"v\",\"fs\":\"f\"}");
    raw.send("{\"op\":\"uniform\",\"ref\":6,\"part\":1,\"name\":\"u_k\",\"v\":\"1\"}");
    raw.send_message(mesh_body(6, 1, 3, 3, 0, std::string(36 + 6, '\0')));
    /* a flat layer made meanwhile takes its sheet, and no canvas */
    raw.send("{\"op\":\"asset\",\"ref\":20,\"target\":\"hud\",\"w\":8,\"h\":8}");
    raw.send("{\"op\":\"layer\",\"ref\":21,\"target\":\"hud\",\"kind\":\"effect\",\"w\":8,\"h\":8,"
             "\"fs\":\"#version 100\\nprecision mediump float;uniform sampler2D u_sheet;uniform sampler2D u_canvas;"
             "varying vec2 v_uv;void main(){gl_FragColor=texture2D(u_sheet,v_uv)+texture2D(u_canvas,v_uv);}\"}");
    raw.send("{\"op\":\"bind\",\"ref\":21,\"sampler\":\"u_sheet\",\"asset\":20}");
    raw.send("{\"op\":\"bind\",\"ref\":21,\"sampler\":\"u_canvas\",\"asset\":1}");
    raw.send("{\"op\":\"bind\",\"ref\":21,\"sampler\":\"u_canvas\",\"asset\":7}");
    raw.send("{\"op\":\"hud_alive\"}");
    raw.send("{\"op\":\"scene_refresh\"}");
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":0}");
    raw.send("{\"op\":\"set\",\"ref\":4,\"opacity\":0.5}");
    r.pump(100);
    std::string ev = raw.events();
    v = lease_view(r);
    ok("lease: stale updates refused, each told",
       count_of(ev, "the 3D lease lapsed: refused until scene_refresh with epoch 1") == 11);
    ok("lease: what follows a refused layer is stale, not unknown", ev.find("no such") == std::string::npos);
    ok("lease: a flat layer's sheet is bound, a canvas is not", count_of(ev, "\"op\":\"bind\",\"ref\":21") == 2);
    raw.send("{\"op\":\"drop\",\"ref\":21}");
    raw.send("{\"op\":\"drop\",\"ref\":20}");
    r.pump(5);
    ok("lease: a refresh without the epoch, or an older one, refused",
       count_of(ev, "\"op\":\"scene_refresh\",\"ref\":0,\"reason\":\"stale: the lease lapsed at epoch 1") == 2);
    ok("lease: nothing stale shown or made", v.mesh_on == 0 && v.mesh_off == 3 &&
                                               r.svc->compositor().layers().size() == 4);
    ok("lease: the nav instruction layer still takes its updates",
       ev.find("\"ref\":4,") == std::string::npos && v.nav_on == 1);

    /* the producer answers the event: shown as before, the hidden one hidden */
    raw.in.clear();
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":1}");
    r.pump(20);
    v = lease_view(r);
    ok("lease: a fresh refresh shows them again", v.mesh_on == 2 && v.mesh_off == 1);
    raw.send("{\"op\":\"set\",\"ref\":3,\"opacity\":0.5}");
    r.pump(20);
    ok("lease: updates taken again", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    /* hud_alive alone renews it too */
    for (int i = 0; i < 6; i++) {
        raw.send("{\"op\":\"hud_alive\"}");
        r.pump(100);
    }
    v = lease_view(r);
    ok("lease: hud_alive renews it", v.mesh_on == 2 && raw.events().find("scene_expired") == std::string::npos);
    r.pump(1220);
    ok("lease: a second stall, a new epoch",
       lease_view(r).mesh_on == 0 && raw.events().find("{\"ev\":\"scene_expired\",\"epoch\":2}") != std::string::npos);
    r.pump(300);
    ok("lease: hidden, the client is not released before its heartbeat expiry",
       r.svc->compositor().layers().size() == 4 && lease_view(r).nav_on == 1);

    /* answered with discard: the hold ends, the composites stay hidden
     * whatever comes later, updates and drops are taken */
    raw.in.clear();
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":2,\"discard\":1}");
    r.pump(20);
    v = lease_view(r);
    ok("lease: a discard refresh leaves them hidden", v.mesh_on == 0 && v.mesh_off == 3 && v.nav_on == 1);
    for (int i = 0; i < 3; i++) {
        raw.send("{\"op\":\"scene_refresh\"}");
        r.pump(100);
    }
    ok("lease: still hidden after more refreshes", lease_view(r).mesh_on == 0);
    raw.send("{\"op\":\"set\",\"ref\":3,\"opacity\":0.5}");
    raw.send("{\"op\":\"drop\",\"ref\":3}");
    raw.send("{\"op\":\"layer\",\"ref\":8,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
    r.pump(20);
    v = lease_view(r);
    ok("lease: after discard, updates and drops taken, a new composite shown",
       raw.events().find("\"ev\":\"error\"") == std::string::npos && v.mesh_on == 1 && v.mesh_off == 2);

    /* a client without scene_lease in its hello keeps the old rules: its
     * composites stay through a 600 ms stall */
    Rig r2;
    g65_rig(r2);
    Raw old(r2.path);
    old.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}");
    old.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
    old.send("{\"op\":\"scene_refresh\"}");
    r2.pump(1400);
    ev = old.events();
    ok("lease: without scene_lease nothing is hidden",
       lease_view(r2).mesh_on == 1 && ev.find("scene_expired") == std::string::npos);
    ok("lease: and scene_refresh is refused",
       ev.find("for the G65 HUD client whose hello has scene_lease 1") != std::string::npos);
}

/* scene_keep (PROTOCOL.md "3D lease"): a client that asks for it is not
 * made to build its scene again for a stall. Hidden and told as ever, its
 * composites take what it sends meanwhile, and the refresh with the epoch
 * shows them as the client has them by then. */
static void scene_keep()
{
    Rig r;
    g65_rig(r);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1,"
             "\"scene_keep\":1}");
    r.pump(20);
    ok("keep: the hello reply says so", raw.events().find("\"scene_keep\":1") != std::string::npos);
    raw.send("{\"op\":\"canvas\",\"ref\":1,\"target\":\"hud\",\"w\":800,\"h\":240}");
    for (int ref = 2; ref <= 5; ref++)
        raw.send("{\"op\":\"layer\",\"ref\":" + std::to_string(ref) + ",\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,"
                 "\"visible\":" + (ref == 5 ? "0" : "1") + ",\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"scene_refresh\"}");
    r.pump(20);
    ok("keep: shown", lease_view(r).mesh_on == 3 && lease_view(r).mesh_off == 1);
    r.pump(1220);
    ok("keep: hidden by the lapse, and told", lease_view(r).mesh_on == 0 && lease_view(r).mesh_off == 4 &&
       raw.events().find("{\"ev\":\"scene_expired\",\"epoch\":1}") != std::string::npos);
    /* queued before the client knew, and its catching up */
    raw.in.clear();
    raw.send("{\"op\":\"hud_alive\"}");
    raw.send("{\"op\":\"scene_refresh\"}");
    raw.send("{\"op\":\"set\",\"ref\":2,\"opacity\":0.5}");
    raw.send("{\"op\":\"set\",\"ref\":3,\"visible\":0}");
    raw.send("{\"op\":\"set\",\"ref\":4,\"visible\":1}");
    raw.send("{\"op\":\"set\",\"ref\":5,\"visible\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":6,\"target\":\"hud\",\"kind\":\"mesh\",\"canvas\":1,\"w\":800,\"h\":240}");
    raw.send("{\"op\":\"drop\",\"ref\":4}");
    r.pump(20);
    LeaseView v = lease_view(r);
    ok("keep: nothing shows before the answer, whatever is set or made", v.mesh_on == 0 && v.mesh_off == 4);
    const std::string ev = raw.events();
    ok("keep: only the refresh without the epoch is refused",
       count_of(ev, "\"ev\":\"error\"") == 1 && ev.find("stale: the lease lapsed at epoch 1") != std::string::npos);
    float opacity = 0;
    for (const crs::Layer *l : r.svc->compositor().layers())
        opacity += l->params.opacity == 0.5f;
    ok("keep: the updates are taken while hidden", opacity == 1);
    r.pump(1000);
    ok("keep: still hidden without an answer", lease_view(r).mesh_on == 0);
    /* a refused set changes nothing, nor what the refresh brings back */
    raw.in.clear();
    raw.send("{\"op\":\"set\",\"ref\":2,\"visible\":1,\"opacity\":99}");
    r.pump(20);
    ok("keep: a bad set is refused", count_of(raw.events(), "\"ev\":\"error\"") == 1);
    raw.in.clear();
    /* one write: made visible, answered, and made hidden after it */
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":1}");
    r.pump(20);
    v = lease_view(r);
    ok("keep: shown as the client has them now (2, 5 and 6; 3 it hid itself)", v.mesh_on == 3 && v.mesh_off == 1);
    ok("keep: no error", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    raw.send("{\"op\":\"set\",\"ref\":2,\"visible\":0}");
    r.pump(20);
    ok("keep: plain updates again", lease_view(r).mesh_on == 2);
    r.pump(1220);
    raw.send("{\"op\":\"set\",\"ref\":2,\"visible\":1}");
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":2}");
    r.pump(20);
    ok("keep: caught up and answered in one read: shown at once", lease_view(r).mesh_on == 4 - 1);
}

/* A leasing client with no 3D composite past its lease: the deadline is
 * checked once and the loop does not wake every millisecond for it; a
 * composite made later, still unrenewed, is hidden as it comes, and a
 * renewal brings the lease's timer back. */
static void scene_lease_quiet()
{
    Rig r;
    g65_rig(r);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1}");
    r.pump(20);
    raw.send("{\"op\":\"hud_alive\"}");
    r.pump(700);
    const int renewed = r.svc->timeout_ms(r.now);
    ok("lease quiet: renewed, woken by the lease's deadline", renewed > 400 && renewed <= 520);
    r.pump(600);
    const int quiet = r.svc->timeout_ms(r.now);
    ok("lease quiet: past it with nothing to hide, no 1 ms wake", quiet < 0 || quiet > 100);
    ok("lease quiet: nothing told", raw.events().find("scene_expired") == std::string::npos);
    raw.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
    r.pump(10);
    ok("lease quiet: a composite made unrenewed is hidden as it comes",
       lease_view(r).mesh_off == 1 && raw.events().find("{\"ev\":\"scene_expired\",\"epoch\":1}") != std::string::npos);
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":1}");
    r.pump(700);
    const int again = r.svc->timeout_ms(r.now);
    ok("lease quiet: renewed, shown and the lease's timer back", lease_view(r).mesh_on == 1 && again > 400 && again <= 520);
}

/* A turn that comes, ends and comes again beside the client's own 3D
 * scene already shown on a clear HUD: the hand-off owner changes, the
 * target stays shown throughout, never released. A stock pop-up still
 * takes the HUD at once, and an owner change while the target is out
 * still settles (out for yield_ms more). */
static void hud_turn_beside_shown_scene()
{
    {
        Rig r;
        g65_rig(r);
        std::vector<SlotInfo> rows;
        for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
            SlotInfo si;
            si.slot = slot;
            si.status = 1;
            rows.push_back(si);
        }
        r.port.has_table = true;
        r.svc->slots().on_slots(rows, r.now);
        const int hud = r.svc->slots().index("hud");
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}");
        bool always = true;   /* shown at every 100 ms */
        auto alive = [&](int ms) {
            for (int t = 0; t < ms; t += 100) {
                raw.send("{\"op\":\"hud_alive\"}");
                r.pump(100);
                always = always && r.svc->slots().status(hud).state == TargetState::Shown;
            }
        };
        auto turn = [&]() {
            raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"hud\",\"kind\":\"image\",\"hud_instruction\":1,"
                     "\"guide_hold\":0,\"x\":465,\"y\":117,\"w\":310,\"h\":110}");
            const std::string px(310 * 110 * 4, '\x7f');
            const std::string m = cr::frame_head(1, 1, {cr::FrameRect{0, 0, 310, 110}}, px.size()) + px;
            fcntl(raw.fd, F_SETFL, fcntl(raw.fd, F_GETFL) | O_NONBLOCK);
            for (size_t at = 0; at < m.size();) {
                const ssize_t n = write(raw.fd, m.data() + at, m.size() - at);
                if (n > 0)
                    at += (size_t)n;
                r.pump(5);
            }
            fcntl(raw.fd, F_SETFL, fcntl(raw.fd, F_GETFL) & ~O_NONBLOCK);
        };
        raw.send("{\"op\":\"layer\",\"ref\":12,\"target\":\"hud\",\"kind\":\"effect\",\"y\":46,\"w\":800,\"h\":240,"
                 "\"fs\":\"#version 100\\nprecision mediump float;void main(){gl_FragColor=vec4(1.0);}\"}");
        alive(4000);
        const std::string tag = "turn beside scene: ";
        ok((tag + "the scene alone is shown, no owner").c_str(),
           r.svc->slots().status(hud).state == TargetState::Shown && !r.svc->slots().hud_instruction_owner(hud));
        const int releases = r.port.releases;
        always = true;
        turn();
        alive(2500);
        ok((tag + "the turn appears: owner set, shown throughout, no release").c_str(),
           r.svc->slots().hud_instruction_owner(hud) != 0 && always && r.port.releases == releases);
        raw.send("{\"op\":\"drop\",\"ref\":1}");
        alive(2500);
        ok((tag + "the turn ends: no owner, shown throughout, no release").c_str(),
           !r.svc->slots().hud_instruction_owner(hud) && always && r.port.releases == releases);
        turn();
        alive(2500);
        ok((tag + "the turn comes again: owner set, shown throughout, no release").c_str(),
           r.svc->slots().hud_instruction_owner(hud) != 0 && always && r.port.releases == releases);
        /* a pop-up still takes the HUD at once, with the owner or without */
        rows[3].content = 0x01000600;
        rows[3].status = 2;
        rows[3].map_status = 1;
        r.svc->slots().on_slots(rows, r.now);
        alive(300);
        ok((tag + "a stock pop-up still takes the HUD").c_str(),
           r.svc->slots().status(hud).state != TargetState::Shown && r.port.releases == releases + 1);
        rows[3].content = 0;
        rows[3].status = 1;
        rows[3].map_status = 0;
        r.svc->slots().on_slots(rows, r.now);
        raw.send("{\"op\":\"drop\",\"ref\":1}");
        alive(300);
        ok((tag + "the turn ending while yielded keeps the target out for the settle").c_str(),
           r.svc->slots().status(hud).state != TargetState::Shown);
        alive(4000);
        ok((tag + "and the scene is back after it").c_str(), r.svc->slots().status(hud).state == TargetState::Shown);
        ok((tag + "no error").c_str(), raw.events().find("\"ev\":\"error\"") == std::string::npos);
    }
}

/* A client with scene_keep that falls silent (its one thread stands still)
 * is hidden at 2500 ms and kept with its slot until 5000 ms: its next
 * hud_alive shows it again without a release. A stock pop-up takes the HUD
 * meanwhile as ever; a client that never comes back, one without
 * scene_keep and one that closes its socket are released. */
static void heartbeat_hold()
{
    enum { Back, Popup, Never, Closed, Plain, Twice, Other };
    for (int how : {Back, Popup, Never, Closed, Plain, Twice, Other}) {
        const std::string tag = "heartbeat hold " + std::to_string(how) + ": ";
        Rig r;
        g65_rig(r);
        std::vector<SlotInfo> rows;
        for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
            SlotInfo si;
            si.slot = slot;
            si.status = 1;
            rows.push_back(si);
        }
        r.port.has_table = true;
        r.svc->slots().on_slots(rows, r.now);
        const int hud = r.svc->slots().index("hud");
        std::unique_ptr<Raw> raw(new Raw(r.path));
        raw->send(std::string("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1") +
                  (how == Plain ? "}" : ",\"scene_keep\":1}"));
        const auto image = [&](Raw &to, const char *more) {
            to.send(std::string("{\"op\":\"layer\",\"ref\":12,\"target\":\"hud\",\"kind\":\"image\",\"x\":465,\"y\":117,\"w\":310,"
                                "\"h\":110") + more + "}");
            const std::string px(310 * 110 * 4, '\x7f');
            const std::string m = cr::frame_head(12, 1, {cr::FrameRect{0, 0, 310, 110}}, px.size()) + px;
            fcntl(to.fd, F_SETFL, fcntl(to.fd, F_GETFL) | O_NONBLOCK);
            for (size_t at = 0; at < m.size();) {
                const ssize_t n = write(to.fd, m.data() + at, m.size() - at);
                if (n > 0)
                    at += (size_t)n;
                r.pump(5);
            }
            fcntl(to.fd, F_SETFL, fcntl(to.fd, F_GETFL) & ~O_NONBLOCK);
        };
        image(*raw, ",\"hud_instruction\":1,\"guide_hold\":0");
        const auto alive = [&](int ms) {
            for (int t = 0; t < ms; t += 100) {
                raw->send("{\"op\":\"hud_alive\"}");
                r.pump(100);
            }
        };
        const auto shown = [&]() { return r.svc->slots().status(hud).state == TargetState::Shown; };
        const auto layers = [&]() { return r.svc->compositor().layers().size(); };
        const auto told = [](Raw &to) {   /* its layer's state, the last it was told */
            const std::string ev = to.events(), key = "\"state\":\"";
            const size_t at = ev.rfind("\"ev\":\"layer\""), from = at == std::string::npos ? at : ev.find(key, at);
            return from == std::string::npos ? std::string() : ev.substr(from + key.size(), ev.find('"', from + key.size()) - from - key.size());
        };
        const auto state = [&]() { return told(*raw); };
        alive(4000);
        ok((tag + "shown, the owner of the turn").c_str(), shown() && layers() == 1 && state() == "shown" &&
           r.svc->slots().hud_instruction_owner(hud) != 0);
        const int releases = r.port.releases;
        r.pump(2350);
        ok((tag + "2.4 s of silence: still shown").c_str(), shown() && state() == "shown");
        r.pump(200);
        if (how == Plain) {
            ok((tag + "without scene_keep: gone at 2.5 s").c_str(), layers() == 0);
            continue;
        }
        ok((tag + "hidden at 2.5 s, the slot kept").c_str(),
           shown() && layers() == 1 && state() == "suspended" && r.port.releases == releases);
        ok((tag + "woken in time for the end").c_str(),
           r.svc->timeout_ms(r.now) <= 2500);
        if (how == Other) {
            /* another app's picture goes before the G65 HUD's, silent or not */
            Raw app(r.path);
            app.send("{\"op\":\"hello\",\"app\":\"example\",\"proto\":1}");
            image(app, "");
            int wait = 0;
            while (wait < 2000 && told(app) != "shown") {
                r.pump(100);
                wait += 100;
            }
            ok((tag + "another app's picture is shown meanwhile").c_str(), told(app) == "shown" && layers() == 2);
            alive(200);
            ok((tag + "and stays when the client is back").c_str(), told(app) == "shown" && state() != "shown");
            continue;
        }
        if (how == Popup) {
            rows[3].content = 0x01000600;
            rows[3].status = 2;
            rows[3].map_status = 1;
            r.svc->slots().on_slots(rows, r.now);
            r.pump(300);
            ok((tag + "a stock pop-up takes the HUD").c_str(), !shown() && r.port.releases == releases + 1);
            continue;
        }
        if (how == Closed) {
            raw.reset();
            r.pump(20);
            ok((tag + "its end: released at once").c_str(), layers() == 0);
            continue;
        }
        r.pump(2300);
        ok((tag + "kept to 4.9 s").c_str(), shown() && layers() == 1 && r.port.releases == releases);
        if (how == Never) {
            r.pump(200);
            ok((tag + "gone at 5 s").c_str(), layers() == 0);
            continue;
        }
        alive(100);
        ok((tag + "back: shown at once, never released").c_str(),
           shown() && layers() == 1 && state() == "shown" && r.port.releases == releases);
        if (how == Twice) {
            r.pump(2550);
            ok((tag + "and held again").c_str(), layers() == 1 && state() == "suspended");
            alive(1000);
            ok((tag + "and back").c_str(), state() == "shown" && r.port.releases == releases);
        }
    }
}

/* The heartbeat is judged after what the client already sent is read,
 * like the 3D lease: a pass that comes late (the service busy with a
 * scene build) finds the hud_alive queued and does not release the
 * client. A client that sent none is released at that pass, and one
 * that then stays silent 2500 ms after it. */
static void heartbeat_after_stall()
{
    const char *hello = "{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}";
    const char *mesh = "{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}";
    for (int queued = 0; queued < 2; queued++) {
        Rig r;
        g65_rig(r);
        Raw raw(r.path);
        raw.send(hello);
        raw.send(mesh);
        r.pump(20);
        raw.send("{\"op\":\"hud_alive\"}");
        r.pump(100);
        const size_t made = r.svc->compositor().layers().size();
        if (queued)
            raw.send("{\"op\":\"hud_alive\"}");   /* in time: 100 ms after the last one read */
        usleep(20000);
        r.now += 2600;   /* the service itself away 2600 ms */
        r.pump(10);
        if (queued) {
            ok("heartbeat after a stall: the hud_alive queued in time is read first, no release",
               made == 1 && r.svc->compositor().layers().size() == 1);
            r.pump(2300);
            ok("heartbeat after a stall: still held 2300 ms on", r.svc->compositor().layers().size() == 1);
            r.pump(400);
            ok("heartbeat after a stall: a client then silent is released 2500 ms after the pass",
               r.svc->compositor().layers().empty());
        } else {
            ok("heartbeat after a stall: none queued, released at that pass",
               made == 1 && r.svc->compositor().layers().empty());
        }
    }
    /* Moving vehicles past their 500 ms go before the queued writes are
     * read, whatever the gap: a hud_alive queued behind them does not
     * keep their old pixels (a first pass at 600 ms and at 2600 ms). */
    for (int stall : {600, 2600}) {
        Rig r;
        g65_rig(r);
        Raw raw(r.path);
        raw.send(hello);
        raw.send("{\"op\":\"hud_alive\",\"traffic\":1}");
        raw.send("{\"op\":\"layer\",\"target\":\"hud\",\"kind\":\"image\",\"x\":124,\"y\":100,\"w\":224,"
                 "\"h\":80,\"ref\":1,\"hud_instruction\":1}");
        r.pump(100);
        const size_t before = r.svc->compositor().layers().size();
        raw.send("{\"op\":\"hud_alive\"}");
        usleep(20000);
        r.now += stall;
        r.pump(10);
        ok((std::string("heartbeat after a stall: the old moving vehicle goes at ") + std::to_string(stall) +
            " ms, the queued hud_alive keeps the client").c_str(),
           before == 1 && r.svc->compositor().layers().empty() &&
               raw.events().find("hud_context_expired") != std::string::npos);
    }
}

/* geo16, the G65 HUD's road recording in hud_alive: logged only from the
 * split G65 client, only as plain integers within the caps, no more than
 * one record every 140 ms; whatever else comes, the heartbeat holds. */
static void geo16_records()
{
    const char *mesh = "{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}";
    uint64_t seq = 0;
    std::vector<std::string> lines;
    auto logged = [&](const std::string &what) {
        lines.clear();
        cld::log_lines_since(&seq, &lines);
        int n = 0;
        for (const std::string &l : lines)
            n += l.find("G65 geo16 " + what) != std::string::npos;
        return n;
    };
    auto alive = [](const std::string &geo) { return "{\"op\":\"hud_alive\",\"geo16\":\"" + geo + "\"}"; };
    {
        Rig r;
        g65_rig(r);
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}");
        raw.send(mesh);
        r.pump(20);
        ok("geo16: the hello offers it to the split G65 client", raw.events().find("\"geo16\":1") != std::string::npos);
        logged("");
        const std::string pair = "1,42,7,3,511,63,511,480,2047,0,7,3,512,63,510,470,2047,12,-1500,1,2780";
        raw.send(alive(pair));
        r.pump(150);
        ok("geo16: a record of integers is logged as it came", logged(pair) == 1);
        /* the longest one taken: 24 fields, 128 bytes */
        std::string longest = "9";
        for (int k = 0; k < 23; k++)
            longest += k < 12 ? ",-99999" : ",9999";
        longest = longest.substr(0, 128);
        while (longest.back() == ',' || longest.back() == '-')
            longest.pop_back();
        raw.send(alive(longest));
        r.pump(150);
        ok("geo16: up to 24 fields and 128 bytes", logged(longest) == 1);
        std::string fields25 = "1";
        for (int k = 0; k < 24; k++)
            fields25 += ",1";
        const std::string bad[] = {"", "1", "0,1", "10,1", "-1,1", "1,", ",1", "1,,2", "1,01", "1,-0", "1,-", "1,1.5",
                                   "1,1e3", "1,0x10", "1, 2", "1,2;3,4", "1,abc", "1,1234567", "1,-1234567", "1,+2",
                                   fields25, std::string("1,") + std::string(127, '1'),
                                   "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25", "1,2\\n3"};
        int taken = 0;
        for (const std::string &b : bad) {
            raw.send(alive(b));
            r.pump(150);
            taken += logged("");
        }
        ok("geo16: anything but plain integers within the caps is not logged", taken == 0);
        raw.send("{\"op\":\"hud_alive\",\"geo16\":7}");
        r.pump(150);
        ok("geo16: a bare number is no record", logged("") == 0);
        /* the rate: of ten sent 20 ms apart only the first and the one 140 ms on */
        for (int k = 0; k < 10; k++) {
            raw.send(alive("2,10," + std::to_string(k)));
            r.pump(20);
        }
        const int burst = logged("2,10,");
        ok("geo16: one record every 140 ms at the soonest", burst == 2);
        /* a refused record costs the next one nothing, and nothing of this
         * touched the heartbeat or the scene */
        r.pump(150);
        raw.send(alive("x"));
        raw.send(alive("3,1,2"));
        r.pump(150);
        ok("geo16: a refused record does not hold back the next", logged("3,1,2") == 1);
        ok("geo16: the client and its scene stay, no error",
           r.svc->compositor().layers().size() == 1 && raw.events().find("\"ev\":\"error\"") == std::string::npos);
        r.pump(2000);
        raw.send(alive("x"));
        r.pump(1000);
        ok("geo16: a heartbeat with a bad record still renews", r.svc->compositor().layers().size() == 1);
    }
    {
        /* not the split client: nothing is logged, and the hello says so */
        Rig r;
        g65_rig(r);
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1}");
        r.pump(20);
        logged("");
        raw.send(alive("1,2,3"));
        r.pump(150);
        ok("geo16: only with g65_split", logged("") == 0 && raw.events().find("\"geo16\":0") != std::string::npos);
    }
}

/* The 3D lease is judged after what the client already sent is read: a
 * pass that comes late (the service's own stall) finds the renewal queued
 * and declares no lapse. A client that sent none still lapses, at that
 * pass and at the deadline of a pass on time. */
static void lease_after_stall()
{
    const char *hello = "{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1}";
    const char *mesh = "{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}";
    for (int renewal = 0; renewal < 2; renewal++) {
        Rig r;
        g65_rig(r);
        Raw raw(r.path);
        raw.send(hello);
        raw.send(mesh);
        r.pump(20);
        raw.send("{\"op\":\"scene_refresh\"}");
        r.pump(100);
        if (renewal)
            raw.send("{\"op\":\"scene_refresh\"}");   /* in time: 100 ms after the last one read */
        raw.send("{\"op\":\"set\",\"ref\":3,\"opacity\":0.5}");
        usleep(20000);
        r.now += 1110;   /* the service itself away 1110 ms: 1210 since the renewal it read */
        r.pump(10);
        const LeaseView v = lease_view(r);
        if (renewal) {
            ok("lease after a stall: the renewal queued in time is read first, no lapse",
               raw.events().find("scene_expired") == std::string::npos && v.mesh_on == 1 && v.mesh_off == 0 &&
                   raw.events().find("\"ev\":\"error\"") == std::string::npos);
            /* and the lease runs from that pass: 1200 ms on, nothing sent, it lapses */
            r.pump(1100);
            ok("lease after a stall: still held 1100 ms on", raw.events().find("scene_expired") == std::string::npos);
            r.pump(110);
            ok("lease after a stall: a client then silent lapses 1200 ms after the pass",
               raw.events().find("scene_expired") != std::string::npos && lease_view(r).mesh_off == 1);
        } else {
            ok("lease after a stall: no renewal among what was queued, lapsed at that pass",
               raw.events().find("\"ev\":\"scene_expired\",\"epoch\":1") != std::string::npos && v.mesh_off == 1);
        }
    }
}

/* A pass slower than the lease (a scene's shaders compiled in it): a
 * renewal is as old as when it was read, not as the pass's start, so the
 * next pass, with nothing more to read, declares no lapse. A client silent
 * for the lease after that still lapses, and moving vehicles' lease runs
 * from the pass's start as ever. */
static void lease_slow_pass()
{
    const char *renewals[] = {"{\"op\":\"scene_refresh\"}", "{\"op\":\"hud_alive\"}", nullptr};
    for (const char *renewal : renewals) {
        const std::string what = renewal ? renewal : "none";
        Rig r;
        g65_rig(r);
        int calls = 0;
        bool slow = false;
        /* a slow pass: 1210 ms gone by the time it reads the renewal */
        r.svc->server().clock = [&]() { return r.now + (slow && calls++ ? 1210 : 0); };
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1}");
        raw.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
        r.pump(20);
        raw.send("{\"op\":\"set\",\"ref\":3,\"opacity\":0.5}");
        if (renewal)
            raw.send(renewal);
        usleep(20000);
        std::vector<pollfd> fds;
        const size_t first = r.svc->poll_fds(&fds);
        ::poll(fds.data(), fds.size(), 0);
        slow = true;
        r.svc->after_poll(fds, first, r.now);
        slow = false;
        r.now += 1210;
        r.pump(5);
        const bool lapsed = raw.events().find("scene_expired") != std::string::npos;
        if (!renewal) {
            ok("lease in a slow pass: no renewal, lapsed", lapsed && lease_view(r).mesh_off == 1);
            continue;
        }
        ok(("lease in a slow pass: held after " + what).c_str(), !lapsed && lease_view(r).mesh_on == 1);
        r.pump(1150);
        ok(("lease in a slow pass: still held 1155 ms on after " + what).c_str(),
           raw.events().find("scene_expired") == std::string::npos);
        r.pump(60);
        ok(("lease in a slow pass: then silent, lapsed after " + what).c_str(),
           raw.events().find("scene_expired") != std::string::npos && lease_view(r).mesh_off == 1);
    }
}

/* While the 3D lease is held, pixels a composite would show are refused
 * as its other updates are: a frame for an asset a composite samples (the
 * composites themselves take no frames). An asset no composite samples
 * keeps taking its own. One error a ref, as frames'. */
static void lease_hold_refuses_pixels()
{
    Rig r;
    g65_rig(r);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1,\"scene_lease\":1}");
    raw.send("{\"op\":\"asset\",\"ref\":2,\"target\":\"hud\",\"w\":4,\"h\":4}");
    raw.send("{\"op\":\"asset\",\"ref\":7,\"target\":\"hud\",\"w\":4,\"h\":4}");
    raw.send("{\"op\":\"canvas\",\"ref\":5,\"target\":\"hud\",\"w\":64,\"h\":64}");
    raw.send("{\"op\":\"layer\",\"ref\":6,\"target\":\"hud\",\"kind\":\"effect\",\"canvas\":5,\"w\":64,\"h\":64,\"fs\":\"#version 100\\n"
             "precision mediump float;uniform sampler2D u_a;varying vec2 v_uv;void main(){gl_FragColor=texture2D(u_a,v_uv);}\"}");
    raw.send("{\"op\":\"bind\",\"ref\":6,\"sampler\":\"u_a\",\"asset\":2}");
    const std::string px(4 * 4 * 4, '\x7f');
    auto frame = [&](uint32_t ref) {
        raw.send_message(cr::frame_head(ref, 1, {cr::FrameRect{0, 0, 4, 4}}, px.size()) + px);
    };
    r.pump(50);
    frame(2);
    frame(7);
    r.pump(50);
    ok("lease hold: before the lapse the frames are taken", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    for (int k = 0; k < 14; k++) {   /* the heartbeat kept, the lease not: hud_alive renews both, so none */
        r.pump(100);
    }
    ok("lease hold: lapsed", raw.events().find("scene_expired") != std::string::npos);
    raw.in.clear();
    frame(2);
    frame(2);
    r.pump(20);
    const std::string a = raw.events();
    const std::string stale = "the 3D lease lapsed: refused until scene_refresh with epoch 1";
    ok("lease hold: a frame for an asset a composite samples is refused, once",
       a.find("\"op\":\"frame\",\"ref\":2") != std::string::npos && a.find(stale) != std::string::npos &&
           a.find(stale) == a.rfind(stale));
    raw.in.clear();
    frame(7);
    r.pump(20);
    ok("lease hold: an asset no composite samples takes its frame",
       raw.events().find("\"ev\":\"error\"") == std::string::npos);
    raw.send("{\"op\":\"scene_refresh\",\"epoch\":1}");
    frame(2);
    r.pump(20);
    ok("lease hold: after scene_refresh the frames are taken again",
       raw.events().find("\"ev\":\"error\"") == std::string::npos);
}

/* A part op refused for its count, visible or order leaves no part: the
 * same op without the fault is taken, not answered with "exists". */
static void refused_part_leaves_nothing()
{
    Rig r;
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    const std::string part = "{\"op\":\"part\",\"ref\":1,\"part\":1,\"vs\":\"#version 300 es\\nin vec3 a_position;\\n"
                             "void main(){gl_Position=vec4(a_position,1.0);}\",\"fs\":\"#version 300 es\\n"
                             "precision mediump float;out vec4 o;void main(){o=vec4(1.0);}\"";
    raw.send(part + ",\"count\":5}");
    r.pump(50);
    ok("part: a count past its instances refused",
       raw.events().find("count is 0 to the part's instances (1)") != std::string::npos);
    raw.send(part + ",\"instances\":4,\"count\":2.5}");
    raw.send(part + ",\"order\":5000}");
    raw.send(part + ",\"visible\":7}");
    r.pump(50);
    ok("part: a count not whole, an order and a visible out of range refused",
       raw.events().find("count and order are whole numbers") != std::string::npos &&
           raw.events().find("order must be a number") != std::string::npos &&
           raw.events().find("visible must be a number") != std::string::npos);
    raw.in.clear();
    raw.send(part + ",\"instances\":4,\"count\":2,\"order\":3,\"visible\":0}");
    r.pump(50);
    bool made = false;
    for (const crs::Layer *l : r.svc->compositor().layers())
        if (std::string(l->kind()) == "mesh")
            made = static_cast<const crs::MeshLayer *>(l)->has_part(1);
    ok("part: the refused ops left no part: made now, no error",
       made && raw.events().find("\"ev\":\"error\"") == std::string::npos);
}

/* The speed-test cover's ref is the cover's only while it is: dropped by
 * its client, or made again as another layer, it reserves nothing, and a
 * new cover under another ref is taken. */
static void cover_ref_reused()
{
    Rig r;
    g65_rig(r);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}");
    auto alive = [&](int ms) {
        for (int t = 0; t < ms; t += 100) {
            raw.send("{\"op\":\"hud_alive\",\"hud_test\":1}");
            r.pump(100);
        }
    };
    auto cover = [&](int ref) {
        raw.send("{\"op\":\"layer\",\"ref\":" + std::to_string(ref) +
                 ",\"target\":\"hud\",\"kind\":\"image\",\"hud_instruction\":1,\"guide_hold\":0,"
                 "\"x\":148,\"y\":277,\"w\":322,\"h\":110}");
    };
    alive(200);
    cover(4);
    alive(100);
    ok("cover: made while the test runs", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    cover(5);
    alive(100);
    ok("cover: a second one beside it refused", raw.events().find("reserved HUD test rectangle") != std::string::npos);
    raw.in.clear();
    raw.send("{\"op\":\"drop\",\"ref\":4}");
    /* the ref another layer's now */
    raw.send("{\"op\":\"layer\",\"ref\":4,\"target\":\"hud\",\"kind\":\"image\",\"hud_instruction\":1,"
             "\"guide_hold\":0,\"x\":465,\"y\":117,\"w\":310,\"h\":110}");
    alive(100);
    cover(5);
    alive(100);
    ok("cover: its ref dropped and reused, a new cover is taken", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    /* and it is the new one that the lapse removes */
    for (int t = 0; t < 4000; t += 100) {
        raw.send("{\"op\":\"hud_alive\"}");
        r.pump(100);
    }
    ok("cover: the lapse removes the new cover, not the layer that took the old ref",
       raw.events().find("\"ev\":\"hud_test_expired\",\"ref\":5") != std::string::npos &&
           raw.events().find("\"ev\":\"hud_test_expired\",\"ref\":4") == std::string::npos);
}

/* A canvas of 4 samples is drawn at twice each side: past 1024 a side its
 * buffers would pass the 2048 every GLES 3.0 GPU makes, so it is refused;
 * with 1 sample it goes to 2048. */
static void canvas_samples_side()
{
    Rig r;
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"canvas\",\"ref\":1,\"target\":\"panel\",\"w\":1025,\"h\":64,\"samples\":4}");
    raw.send("{\"op\":\"canvas\",\"ref\":2,\"target\":\"panel\",\"w\":64,\"h\":2048,\"samples\":4}");
    r.pump(50);
    const std::string e = raw.events();
    const std::string why = "a canvas of 4 samples is at most 1024x1024";
    ok("canvas: 4 samples past 1024 a side refused, either side",
       e.find("\"op\":\"canvas\",\"ref\":1") != std::string::npos && e.find("\"op\":\"canvas\",\"ref\":2") != std::string::npos &&
           e.find(why) != e.rfind(why));
    raw.in.clear();
    raw.send("{\"op\":\"canvas\",\"ref\":3,\"target\":\"panel\",\"w\":1024,\"h\":256,\"samples\":4}");
    raw.send("{\"op\":\"canvas\",\"ref\":4,\"target\":\"panel\",\"w\":2048,\"h\":64}");
    r.pump(50);
    ok("canvas: 1024 with 4 samples and 2048 with 1 taken", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    /* resolve and rest_ms, the canvas's own (hello canvas_light 1) */
    raw.in.clear();
    raw.send("{\"op\":\"canvas\",\"ref\":5,\"target\":\"panel\",\"w\":64,\"h\":64,\"samples\":4,\"resolve\":\"filter\",\"rest_ms\":1000}");
    raw.send("{\"op\":\"canvas\",\"ref\":6,\"target\":\"panel\",\"w\":64,\"h\":64,\"samples\":4,\"resolve\":\"fetch\",\"rest_ms\":0}");
    /* something to draw on the panel, so that it has a scene */
    raw.send("{\"op\":\"layer\",\"kind\":\"effect\",\"ref\":20,\"target\":\"panel\",\"class\":\"overlay\",\"x\":0,\"y\":0,\"w\":64,\"h\":64,"
             "\"fs\":\"#version 100\\nvoid main(){gl_FragColor=vec4(1.0);}\"}");
    r.pump(300);
    ok("canvas: resolve and rest_ms taken", raw.events().find("\"ev\":\"error\"") == std::string::npos);
    raw.send("{\"op\":\"canvas\",\"ref\":7,\"target\":\"panel\",\"w\":64,\"h\":64,\"resolve\":\"blur\"}");
    raw.send("{\"op\":\"canvas\",\"ref\":8,\"target\":\"panel\",\"w\":64,\"h\":64,\"rest_ms\":60001}");
    raw.send("{\"op\":\"canvas\",\"ref\":9,\"target\":\"panel\",\"w\":64,\"h\":64,\"rest_ms\":1.5}");
    r.pump(50);
    const std::string bad = raw.events();
    ok("canvas: another resolve, a rest_ms past 60000 or not whole refused",
       bad.find("\"ref\":7") != std::string::npos && bad.find("\"ref\":8") != std::string::npos &&
           bad.find("\"ref\":9") != std::string::npos);
    FakeGraph *g = r.gpu.graph("panel");
    int light = 0, plain = 0;
    if (g)
        for (const auto &kv : g->shown.canvases)
            if (kv.second.spec.w == 64 && kv.second.spec.samples == 4)
                (kv.second.spec.filtered && kv.second.spec.rest_ms == 1000 ? light : plain)++;
    ok("canvas: and reach the display's canvas", light == 1 && plain == 1);
}

/* The guarded HUD's hand-off with the G65 3D scene (PROTOCOL.md "3D
 * composites and the hand-off"): the turn shown alone hands off; the
 * standalone client's mesh, effect and in-canvas layers made before or
 * after it, in either id order, and made again, leave the hand-off as it
 * was, with no settle and no release ("yielded to a pop-up"); an ordinary
 * client's mesh on the HUD still disqualifies it. */
static void hud_handoff_with_scene()
{
    for (int order = 0; order < 2; order++) {
        Rig r;
        g65_rig(r);
        std::vector<SlotInfo> rows;
        for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
            SlotInfo si;
            si.slot = slot;
            si.status = 1;
            rows.push_back(si);
        }
        r.port.has_table = true;
        r.svc->slots().on_slots(rows, r.now);
        const int hud = r.svc->slots().index("hud");
        Raw raw(r.path);
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1}");
        uint64_t owner_was = 0;
        int flips = 0;   /* changes of the hand-off owner seen */
        auto alive = [&](int ms) {
            for (int t = 0; t < ms; t += 100) {
                raw.send("{\"op\":\"hud_alive\"}");
                r.pump(100);
                const uint64_t o = r.svc->slots().hud_instruction_owner(hud);
                if (o != owner_was)
                    flips++;
                owner_was = o;
            }
        };
        auto scene = [&](int base) {
            raw.send("{\"op\":\"canvas\",\"ref\":" + std::to_string(base) + ",\"target\":\"hud\",\"w\":800,\"h\":240}");
            raw.send("{\"op\":\"layer\",\"ref\":" + std::to_string(base + 1) +
                     ",\"target\":\"hud\",\"kind\":\"mesh\",\"canvas\":" + std::to_string(base) + ",\"w\":800,\"h\":240}");
            raw.send("{\"op\":\"layer\",\"ref\":" + std::to_string(base + 2) +
                     ",\"target\":\"hud\",\"kind\":\"mesh\",\"y\":46,\"w\":800,\"h\":240}");
            raw.send("{\"op\":\"layer\",\"ref\":" + std::to_string(base + 3) +
                     ",\"target\":\"hud\",\"kind\":\"effect\",\"y\":46,\"w\":800,\"h\":240,\"fs\":\"#version 100\\n"
                     "precision mediump float;uniform sampler2D u_road;varying vec2 v_uv;void main(){gl_FragColor="
                     "texture2D(u_road,v_uv);}\"}");
            raw.send("{\"op\":\"bind\",\"ref\":" + std::to_string(base + 3) + ",\"sampler\":\"u_road\",\"asset\":" +
                     std::to_string(base) + "}");
        };
        auto drop_scene = [&](int base) {
            for (int k = 3; k >= 0; k--)
                raw.send("{\"op\":\"drop\",\"ref\":" + std::to_string(base + k) + "}");
        };
        /* order 1: the scene first, so its layers have the lower ids */
        if (order == 1)
            scene(10);
        raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"hud\",\"kind\":\"image\",\"hud_instruction\":1,"
                 "\"guide_hold\":0,\"x\":465,\"y\":117,\"w\":310,\"h\":110}");
        const std::string px(310 * 110 * 4, '\x7f');
        {
            /* more than the socket holds: written as the service reads it */
            const std::string m = cr::frame_head(1, 1, {cr::FrameRect{0, 0, 310, 110}}, px.size()) + px;
            fcntl(raw.fd, F_SETFL, fcntl(raw.fd, F_GETFL) | O_NONBLOCK);
            for (size_t at = 0; at < m.size();) {
                const ssize_t n = write(raw.fd, m.data() + at, m.size() - at);
                if (n > 0)
                    at += (size_t)n;
                r.pump(5);
            }
            fcntl(raw.fd, F_SETFL, fcntl(raw.fd, F_GETFL) & ~O_NONBLOCK);
        }
        alive(3000);
        const std::string tag = order ? "scene first: " : "turn first: ";
        if (order == 0) {
            ok(("handoff: " + tag + "the turn alone hands off").c_str(),
               r.svc->slots().hud_instruction_owner(hud) != 0 &&
                   r.svc->slots().status(hud).state == TargetState::Shown);
            scene(10);
        }
        const int releases = r.port.releases;
        alive(2500);
        ok(("handoff: " + tag + "the turn beside the scene still hands off").c_str(),
           r.svc->slots().hud_instruction_owner(hud) != 0 && r.svc->slots().status(hud).state == TargetState::Shown);
        /* the scene made again */
        drop_scene(10);
        scene(20);
        alive(2500);
        ok(("handoff: " + tag + "the scene made again: still a hand-off, never released").c_str(),
           r.svc->slots().hud_instruction_owner(hud) != 0 &&
               r.svc->slots().status(hud).state == TargetState::Shown && r.port.releases == releases);
        ok(("handoff: " + tag + "no error").c_str(), raw.events().find("\"ev\":\"error\"") == std::string::npos);
        ok(("handoff: " + tag + "the owner set once, never changed by the scene (no settle)").c_str(), flips == 1);
        if (order == 1) {
            /* another client's mesh on the HUD: no hand-off */
            Raw other(r.path);
            other.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
            other.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"hud\",\"kind\":\"mesh\",\"w\":100,\"h\":100}");
            alive(300);
            ok("handoff: an ordinary client's mesh on the HUD still disqualifies it",
               r.svc->slots().hud_instruction_owner(hud) == 0);
        }
    }
}

/* The G65 scene without a turn under BMW's pop-up (PROTOCOL.md "Standing
 * over stock HUD content"): asked for once with over_stock, given way to
 * without it, or while another client's picture is on the HUD. */
static void hud_scene_over_popup()
{
    for (int mode = 0; mode < 3; mode++) {
        Rig r;
        g65_rig(r);
        const auto table = [&](bool popup) {
            std::vector<SlotInfo> rows;
            for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
                SlotInfo si;
                si.slot = slot;
                si.status = 1;
                if (popup && slot == 0x321) {
                    si.status = 2;
                    si.content = 0x01000600;
                    si.map_status = 1;
                }
                rows.push_back(si);
            }
            r.port.has_table = true;
            r.svc->slots().on_slots(rows, r.now);
        };
        table(false);
        const int hud = r.svc->slots().index("hud");
        Raw raw(r.path), other(r.path);
        const std::string over = mode == 1 ? "" : ",\"over_stock\":1";
        raw.send("{\"op\":\"hello\",\"app\":\"robertn_g65_hud\",\"proto\":1,\"g65_split\":1" + over + "}");
        const std::string px(40 * 20 * 4, '\x7f');
        const auto picture = [&](Raw &c) {
            c.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"hud\",\"kind\":\"image\",\"w\":40,\"h\":20}");
            const std::string m = cr::frame_head(1, 1, {cr::FrameRect{0, 0, 40, 20}}, px.size()) + px;
            ok("scene over a pop-up: the picture is sent", write(c.fd, m.data(), m.size()) == (ssize_t)m.size());
        };
        picture(raw);
        if (mode == 2) {
            other.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
            picture(other);
        }
        bool asked = false, away = false;
        const auto alive = [&](int ms) {
            for (int t = 0; t < ms; t += 100) {
                raw.send("{\"op\":\"hud_alive\"" + over + "}");
                r.pump(100);
                asked |= away && r.svc->slots().requested(hud);
                away |= !r.svc->slots().requested(hud);
            }
        };
        alive(2500);
        ok("scene over a pop-up: shown before it", r.svc->slots().status(hud).state == TargetState::Shown);
        table(true);
        r.pump(20);
        // Asked off the HUD at once. This display does not take the pop-up
        // off, nor disable 323 for it: ours gives way after 0.3 s.
        const auto &taken = r.port.taken_over;
        ok("scene over a pop-up: only the standalone client's request takes it off",
           (std::count(taken.begin(), taken.end(), (uint64_t)0x01000600) == 1) == (mode == 0));
        ok("scene over a pop-up: given way to at once without it", mode == 0 || !r.svc->slots().requested(hud));
        asked = false;
        away = !r.svc->slots().requested(hud);
        alive(2500);
        ok("scene over a pop-up: BMW's pop-up has the HUD first", away);
        static const char *const names[] = {"scene over a pop-up: asked for without a turn",
                                            "scene over a pop-up: without over_stock it gives way",
                                            "scene over a pop-up: not with another client's picture on the HUD"};
        ok(names[mode], asked == (mode == 0) && r.svc->slots().hud_instruction_owner(hud) == 0);
    }
}

/* The G65 passes (PROTOCOL.md "Canvas passes"): the road canvas, 800x240
 * with depth and 4 samples, and the driving canvas sharing its buffers fit
 * a client's half of the pixel memory together (7,680,000 bytes) where two
 * of their own would not; a share of another kind, of a canvas that
 * shares, or of none is refused, and the canvas shared is dropped only
 * after the one sharing it. A layer's parts are drawn by their order, then
 * their numbers, the renderer told each part's place. */
static void canvas_passes()
{
    Rig r;
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    Raw hello(r.path);
    hello.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    r.pump(20);
    const std::string h = hello.events();
    ok("passes: the hello gives canvas_samples, canvas_share and part_order",
       h.find("\"canvas_samples\":4") != std::string::npos && h.find("\"canvas_share\":1") != std::string::npos &&
           h.find("\"canvas_light\":1") != std::string::npos &&
           h.find("\"part_order\":1") != std::string::npos);
    cr::CanvasOptions road;
    road.target = "panel";
    road.w = 800;
    road.h = 240;
    road.depth = true;
    road.samples = 4;
    road.clear[3] = 1;
    const uint32_t rc = c.canvas(road);
    cr::CanvasOptions driving = road;
    driving.clear[3] = 0;
    driving.share = rc;
    const uint32_t dc = c.canvas(driving);
    /* the HUD frame on screen: the road, then the driving canvas over it */
    cr::LayerOptions frame;
    frame.target = "panel";
    frame.klass = "overlay";
    frame.y = 46;
    frame.w = 800;
    frame.h = 240;
    const uint32_t shown = c.effect(frame, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                             "uniform sampler2D u_road;\nuniform sampler2D u_drive;\n"
                                                             "varying vec2 v_uv;\nvoid main(){vec4 d=texture2D(u_drive,v_uv);"
                                                             "gl_FragColor=d+texture2D(u_road,v_uv)*(1.0-d.a);}",
                                                             "", 0});
    c.bind(shown, "u_road", rc);
    c.bind(shown, "u_drive", dc);
    r.pump(300);
    FakeGraph *g = r.gpu.graph("panel");
    int rh = 0, dh = 0;
    if (g)
        for (const auto &kv : g->shown.canvases)
            (kv.second.spec.share ? dh : rh) = kv.first;
    ok("passes: both canvases made, 4 samples, the second drawing in the first's buffers",
       rc && dc && rh && dh && g->shown.canvases.at(rh).spec.samples == 4 && g->shown.canvases.at(dh).spec.share == rh &&
           g->shown.canvases.at(dh).spec.clear[3] == 0.0f);
    ok("passes: no error so far", e.errors.empty());
    cr::CanvasOptions third = road;
    c.canvas(third);
    r.pump(100);
    ok("passes: a third of its own goes past the client's half of the pixel memory",
       e.errors.size() == 1 && e.errors[0].find("a client's canvases together are at most half") != std::string::npos);
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"canvas\",\"ref\":1,\"target\":\"panel\",\"w\":100,\"h\":50,\"samples\":4}");
    raw.send("{\"op\":\"canvas\",\"ref\":2,\"target\":\"panel\",\"w\":100,\"h\":50,\"share\":1}");
    raw.send("{\"op\":\"canvas\",\"ref\":3,\"target\":\"panel\",\"w\":100,\"h\":50,\"samples\":4,\"share\":1}");
    raw.send("{\"op\":\"canvas\",\"ref\":4,\"target\":\"panel\",\"w\":100,\"h\":50,\"samples\":4,\"share\":3}");
    raw.send("{\"op\":\"canvas\",\"ref\":5,\"target\":\"panel\",\"w\":100,\"h\":50,\"share\":9}");
    raw.send("{\"op\":\"canvas\",\"ref\":6,\"target\":\"panel\",\"w\":100,\"h\":50,\"samples\":2}");
    raw.send("{\"op\":\"drop\",\"ref\":1}");
    raw.send("{\"op\":\"drop\",\"ref\":3}");
    raw.send("{\"op\":\"drop\",\"ref\":1}");
    r.pump(200);
    const std::string ev = raw.events();
    auto count = [&](const std::string &what) {
        int n = 0;
        for (size_t at = ev.find(what); at != std::string::npos; at = ev.find(what, at + 1))
            n++;
        return n;
    };
    ok("passes: a share of another kind refused",
       ev.find("\"ref\":2,\"reason\":\"a canvas shares one of its own that shares none") != std::string::npos);
    ok("passes: a share of a canvas that shares refused",
       ev.find("\"ref\":4,\"reason\":\"a canvas shares one of its own that shares none") != std::string::npos);
    ok("passes: a share of no canvas refused",
       ev.find("\"ref\":5,\"reason\":\"share is the ref of a canvas of the client's") != std::string::npos);
    ok("passes: 2 samples refused", ev.find("a canvas's samples are 1 or 4") != std::string::npos);
    ok("passes: the canvas shared dropped only after the one sharing it",
       count("canvas in use: the canvases sharing it go first") == 1 && count("\"op\":\"drop\"") == 1);

    /* part order */
    cr::LayerOptions in;
    in.w = 800;
    in.h = 240;
    const uint32_t m = c.mesh_in(dc, in, cr::MeshOptions());
    cr::PartOptions po;
    po.vs = "#version 300 es\nin vec3 a_position;uniform mat4 u_mvp;void main(){gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 300 es\nprecision mediump float;out vec4 o;void main(){o=vec4(1.0);}";
    for (uint32_t k = 1; k <= 3; k++)
        c.part(m, k, po) && c.geometry(m, k, cube());
    cr::PartSet first;
    first.order = -5;
    c.part_set(m, 3, first);
    r.pump(300);
    g = r.gpu.graph("panel");
    std::vector<std::pair<int32_t, int>> ranks;   /* rank, made */
    if (g)
        for (const auto &kv : g->shown.parts)
            if (kv.second.look.instances <= 1 && !kv.second.pivot)
                ranks.push_back({kv.second.rank, kv.first});
    std::sort(ranks.begin(), ranks.end(), [](const std::pair<int32_t, int> &a, const std::pair<int32_t, int> &b) {
        return a.second < b.second;
    });
    ok("passes: part 3 at order -5 drawn first, then 1 and 2",
       ranks.size() == 3 && ranks[2].first == 0 && ranks[0].first == 1 && ranks[1].first == 2);
    r.svc.reset();
    r.start();
    r.pump(3000);
    g = r.gpu.graph("panel");
    ranks.clear();
    int shares = 0;
    if (g) {
        for (const auto &kv : g->shown.parts)
            if (!kv.second.pivot)
                ranks.push_back({kv.second.rank, kv.first});
        for (const auto &kv : g->shown.canvases)
            shares += kv.second.spec.share != 0 && g->shown.canvases.count(kv.second.spec.share);
    }
    std::sort(ranks.begin(), ranks.end(), [](const std::pair<int32_t, int> &a, const std::pair<int32_t, int> &b) {
        return a.second < b.second;
    });
    ok("passes: after a service restart, the share and the order made again",
       shares == 1 && ranks.size() == 3 && ranks[2].first == 0 && ranks[0].first == 1 && ranks[1].first == 2);
}

/* Instance data as uniform arrays (PROTOCOL.md "Instance data"): the hello
 * gives the uniform vectors a part's shaders may take; a part of 41
 * instances whose vertex shader reads 6 vec4s each from one array by
 * gl_InstanceID (246 vectors and u_mvp's 4) is taken with its array, one a
 * vector past the budget is refused before the display sees it; a part
 * draws only the instances in use (count), hidden draws nothing, the index
 * bounds count what is drawn, a layer takes more than 16 parts, and all of
 * it comes back after a service restart. */
static void instance_arrays()
{
    Rig r;
    cr::Client c("g65", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    Raw hello(r.path);
    hello.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    r.pump(20);
    const std::string h = hello.events();
    ok("instances: the hello gives part_set and the uniform vectors",
       h.find("\"part_set\":1") != std::string::npos && h.find("\"uniform_vectors\":256") != std::string::npos &&
           h.find("\"fragment_uniform_vectors\":224") != std::string::npos);
    cr::LayerOptions ml;
    ml.target = "panel";
    ml.w = 800;
    ml.h = 240;
    const uint32_t road = c.mesh(ml, cr::MeshOptions());
    auto lane_vs = [](int vectors) {
        return std::string("#version 300 es\nin vec3 a_position;\nuniform mat4 u_mvp;\n"
                           "uniform vec4 u_seg[") + std::to_string(vectors) + "];\n"
               "void main(){vec4 a=u_seg[gl_InstanceID*6];gl_Position=u_mvp*vec4(a_position+a.xyz,1.0);}";
    };
    cr::PartOptions po;
    po.vs = lane_vs(246);
    po.fs = "#version 300 es\nprecision mediump float;\nuniform vec4 u_color;\nout vec4 o;\nvoid main(){o=u_color;}";
    cr::RenderState look;
    look.instances = 41;
    ok("instances: 41 lane pieces of 6 vectors each in one part", c.part(road, 1, po, look) && c.geometry(road, 1, cube()));
    std::vector<float> seg(246 * 4);
    for (size_t i = 0; i < seg.size(); i++)
        seg[i] = (float)i;
    c.uniform(road, "u_seg", cr::UniformType::Vec4, seg, 1);
    cr::PartSet ps;
    ps.count = 10;
    ok("instances: 10 of them drawn", c.part_set(road, 1, ps));
    /* 30 parts more: a layer takes past 16 */
    bool many = true;
    for (uint32_t k = 2; k <= 31; k++)
        many = c.part(road, k, po, look) && c.geometry(road, k, cube()) && many;
    r.pump(400);
    FakeGraph *g = r.gpu.graph("panel");
    auto lane = [&]() -> const FakePart * {
        if (g)
            for (const auto &kv : g->shown.parts)
                if (kv.second.look.instances == 41 && kv.second.uniforms.count("u_seg"))
                    return &kv.second;
        return nullptr;
    };
    const FakePart *p1 = lane();
    ok("instances: the renderer draws 10 of 41, its array whole",
       p1 && p1->count == 10 && p1->visible && p1->uniforms.at("u_seg").size() == 984 &&
           p1->uniforms.at("u_seg")[983] == 983.0f);
    size_t parts = 0;
    if (g)
        for (const auto &kv : g->shown.parts)
            parts += kv.second.look.instances == 41;
    ok("instances: 31 parts in one mesh layer", many && parts == 31);
    ok("instances: no error so far", e.errors.empty());
    ps.visible = false;
    ps.count = 0;
    c.part_set(road, 1, ps);
    r.pump(100);
    p1 = lane();
    ok("instances: hidden at none, it draws nothing", p1 && !p1->visible && p1->count == 0);
    ps.visible = true;
    ps.count = 41;
    c.part_set(road, 1, ps);
    r.svc.reset();
    r.start();
    r.pump(3000);
    g = r.gpu.graph("panel");
    p1 = lane();
    ok("instances: after a service restart, all 41 drawn again", p1 && p1->visible && p1->count == 41);

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    auto part_json = [](int part, const std::string &vs, const std::string &extra) {
        std::string q;
        for (char ch : vs)
            q += ch == '\n' ? std::string("\\n") : std::string(1, ch);
        return "{\"op\":\"part\",\"ref\":1,\"part\":" + std::to_string(part) + ",\"vs\":\"" + q +
               "\",\"fs\":\"#version 300 es\\nprecision mediump float;out vec4 o;void main(){o=vec4(1.0);}\"" + extra +
               "}";
    };
    raw.send(part_json(1, lane_vs(253), ",\"instances\":42"));
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":2,\"node\":1}");
    raw.send("{\"op\":\"part_set\",\"ref\":1,\"part\":9,\"count\":1}");
    raw.send("{\"op\":\"part_set\",\"ref\":1,\"part\":2,\"count\":1}");
    r.pump(100);
    const std::string ev = raw.events();
    ok("instances: a vertex shader of 257 vectors refused by its count",
       ev.find("the part's vertex shader's uniforms take 257 vectors; the display takes 256") != std::string::npos);
    ok("instances: part_set of no such part refused",
       ev.find("\"op\":\"part_set\",\"ref\":1,\"reason\":\"no such part") != std::string::npos);
    ok("instances: part_set of a pivot refused", ev.find("a pivot draws nothing") != std::string::npos);

    /* 65,535 indices (through the client, which never blocks): 3 instances
     * fill a part's bound, 4 go past it; two such parts fill the layer's */
    cr::Geometry big;
    big.positions = {0, 0, 0, 1, 0, 0, 0, 1, 0};
    for (int i = 0; i < 65535; i++)
        big.indices.push_back((uint16_t)(i % 3));
    const uint32_t wide = c.mesh(ml, cr::MeshOptions());
    po.vs = lane_vs(6);
    look.instances = 4;
    cr::PartSet none;
    none.count = 0;
    c.part(wide, 1, po, look);
    c.part_set(wide, 1, none);
    c.geometry(wide, 1, big);
    look.instances = 3;
    c.part(wide, 2, po, look);
    c.geometry(wide, 2, big);
    r.pump(300);
    ok("instances: geometry at count 0 taken", e.errors.empty());
    cr::PartSet four;
    four.count = 4;
    c.part_set(wide, 1, four);
    r.pump(100);
    ok("instances: 4 of 65535 indices refused",
       e.errors.size() == 1 && e.errors[0].find("a part draws at most 196605 indices: its indices times its instances drawn") !=
                                   std::string::npos);
    cr::PartSet five;
    five.count = 5;
    ok("instances: the client refuses a count past the part's instances, nothing sent",
       !c.part_set(wide, 1, five));
    r.pump(100);
    ok("instances: count 5 of 4 never reaches the service", e.errors.size() == 1);
    cr::PartSet three;
    three.count = 3;
    c.part_set(wide, 1, three);
    r.pump(300);
    ok("instances: two parts of 196605 indices drawn fill the layer's bound and are taken", e.errors.size() == 1);
    g = r.gpu.graph("panel");
    int drawn3 = 0;
    if (g)
        for (const auto &kv : g->shown.parts)
            drawn3 += kv.second.indices == 65535 && kv.second.count == 3 && kv.second.visible;
    ok("instances: the renderer draws both at 3", drawn3 == 2);
}

/* Eased curves and part hierarchies over the socket with the C++ client:
 * the hello says the service takes them; a pivot numbered after the parts
 * following it, turned by an eased animation; all made again after a
 * service restart in the order they were made; an unknown interp, a
 * missing parent and a pivot's geometry refused. */
static void motion_over_socket()
{
    Rig r;
    cr::Client c("gauge", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("motion: the hello says the service takes curves and pivots", c.takes_curves() && c.takes_nodes());
    cr::LayerOptions ml;
    ml.target = "panel";
    ml.w = 400;
    ml.h = 300;
    cr::MeshOptions mo;
    mo.cz = 6;
    const uint32_t box = c.mesh(ml, mo);
    cr::PartOptions po;
    po.vs = "#version 100\nattribute vec3 a_position;\nuniform mat4 u_mvp;\n"
            "void main(){gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 100\nprecision mediump float;\nvoid main(){gl_FragColor=vec4(1.0);}";
    ok("motion: a pivot numbered 5, part 1 following it, part 2 following part 1",
       c.pivot(box, 5) && c.part(box, 1, po, cr::RenderState(), 5) && c.part(box, 2, po, cr::RenderState(), 1) &&
           c.geometry(box, 1, cube()) && c.geometry(box, 2, cube()));
    ok("motion: a parent not made yet refused here", !c.part(box, 3, po, cr::RenderState(), 4));
    cr::AnimationOptions spin;
    spin.part = 5;
    spin.property = "rotate";
    spin.keys = "0:0,0,0 1000:0,90,0 2000:0,180,0";
    spin.loop = true;
    ok("motion: the pivot turned by a smooth curve", c.animate(box, spin, 0, "smooth") != 0);
    r.pump(400);
    auto check = [&](const char *when) {
        FakeGraph *g = r.gpu.graph("panel");
        int pivot = 0, p1 = 0, p2 = 0;
        if (g)
            for (const auto &kv : g->shown.parts)
                if (kv.second.pivot)
                    pivot = kv.first;
        if (g)
            for (const auto &kv : g->shown.parts)
                if (!kv.second.pivot && kv.second.parent == pivot)
                    p1 = kv.first;
        if (g)
            for (const auto &kv : g->shown.parts)
                if (p1 && kv.second.parent == p1)
                    p2 = kv.first;
        size_t keys = 0;
        if (g)
            for (const auto &kv : g->shown.animations)
                if (kv.second.node == pivot)
                    keys = kv.second.a.t.size();
        ok((std::string("motion: ") + when + ": the pivot, the parts following it, its animation sampled").c_str(),
           pivot && p1 && p2 && keys == 2 * 16 + 1);
    };
    check("made");
    r.svc.reset();
    r.start();
    r.pump(3000);
    check("after a service restart");
    ok("motion: no error so far", e.errors.empty());

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":1,\"node\":1}");
    raw.send("{\"op\":\"animate\",\"ref\":1,\"part\":1,\"anim\":1,\"property\":\"rotate\",\"keys\":\"0:0,0,0 9:1,1,1\","
             "\"interp\":\"bounce\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":2,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\",\"parent\":7}");
    raw.send_message(mesh_body(1, 1, 3, 3, 0, std::string(36, '\0') + std::string("\0\0\1\0\2\0", 6)));
    r.pump(50);
    const std::string ev = raw.events();
    auto refused = [&](const char *op, int ref, const char *why) {
        return ev.find(std::string("\"op\":\"") + op + "\",\"ref\":" + std::to_string(ref) + ",\"reason\":\"" + why) !=
               std::string::npos;
    };
    ok("motion: an unknown interp refused", refused("animate", 1, "interp must be linear, step, ease_in"));
    const crs::MeshLayer *rm = nullptr;
    for (const crs::Layer *l : r.svc->compositor().layers())
        if (std::string(l->kind()) == "mesh" && (!rm || l->id() > rm->id()))
            rm = static_cast<const crs::MeshLayer *>(l);
    ok("motion: a parent that is not there refused, the part not made",
       refused("part", 1, "a part's parent is another part") && rm && rm->has_part(1) && !rm->has_part(2));
    raw.send("{\"op\":\"animate\",\"ref\":1,\"part\":1,\"anim\":2,\"property\":\"rotate\","
             "\"keys\":\"0:0,0,3.4e38 10:0,0,3.4e38 20:0,0,-3.4e38\",\"interp\":\"smooth\"}");
    r.pump(50);
    ok("motion: a curve past the float range refused",
       raw.events().find("the curve leaves the numbers a key holds") != std::string::npos);
    ok("motion: a pivot's geometry refused", ev.find("a pivot draws nothing") != std::string::npos);
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":3,\"node\":1,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":4,\"node\":1,\"fs\":\"void main(){}\"}");
    r.pump(50);
    const std::string later = raw.events();
    size_t n = 0;
    for (size_t at = later.find("a pivot (node 1) has no shaders"); at != std::string::npos;
         at = later.find("a pivot (node 1) has no shaders", at + 1))
        n++;
    ok("motion: a pivot sent with shaders refused, nothing made", n == 2 && rm && !rm->has_part(3) && !rm->has_part(4));

    /* Draw modes and instances over the socket. */
    ok("draw: the hello says the service takes draw modes", c.takes_draw());
    cr::RenderState lines;
    lines.draw = "lines";
    lines.instances = 4;
    cr::Geometry seg;
    seg.positions = {0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0};
    seg.indices = {0, 1, 2, 3};
    ok("draw: instances on by default, the hello says so", c.takes_instances());
    r.svc->compositor().set_instancing(false);
    ok("draw: instances off refuses a part of instances above 1",
       c.part(box, 7, po, lines) && (r.pump(100), true) &&
           std::any_of(e.errors.begin(), e.errors.end(), [](const std::string &x) {
               return x.find("instances are off") != std::string::npos;
           }));
    r.svc->compositor().set_instancing(true);
    ok("draw: a part of 4 instances of lines", c.part(box, 3, po, lines) && c.geometry(box, 3, seg));
    r.pump(300);
    FakeGraph *g = r.gpu.graph("panel");
    bool drawn = false;
    if (g)
        for (const auto &kv : g->shown.parts)
            drawn = drawn || (kv.second.look.draw == Draw::Lines && kv.second.look.instances == 4 &&
                              kv.second.geometry && kv.second.indices == 4);
    ok("draw: drawn as asked", drawn);
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":4,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\",\"draw\":\"quads\"}");
    raw.send("{\"op\":\"part\",\"ref\":1,\"part\":5,\"vs\":\"attribute vec3 a_position;void main(){}\","
             "\"fs\":\"void main(){}\",\"instances\":300}");
    r.pump(50);
    const std::string ev2 = raw.events();
    ok("draw: an unknown draw mode refused", ev2.find("draw must be triangles, triangle_strip") != std::string::npos);
    ok("draw: past 256 instances refused", ev2.find("instances must be a number from 1 to 256") != std::string::npos);

    /* A cube map over the socket. */
    ok("cube: the hello says the service takes cube maps", c.takes_cube());
    cr::AssetOptions ca;
    ca.target = "panel";
    ca.w = 8;
    const uint32_t sky = c.cube(ca);
    std::vector<uint8_t> faces(6 * 8 * 8 * 4, 90);
    ok("cube: made, its six faces taken; a rect, and the faces again, refused here",
       sky && c.pixels(sky, {}, faces.data(), faces.size()) &&
           !c.pixels(sky, {cr::FrameRect{0, 0, 1, 1}}, faces.data(), 4) &&
           !c.pixels(sky, {}, faces.data(), faces.size()));
    cr::LayerOptions env;
    env.target = "panel";
    env.klass = "overlay";
    env.w = env.h = 16;
    const uint32_t mirror = c.effect(env, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                            "uniform samplerCube u_sky;\nvarying vec2 v_uv;\n"
                                                            "void main(){gl_FragColor=textureCube(u_sky,vec3(v_uv,1.0));}",
                                                            "", 0});
    c.bind(mirror, "u_sky", sky);
    r.pump(300);
    FakeGraph *gc = r.gpu.graph("panel");
    bool made = false;
    if (gc)
        for (const auto &kv : gc->shown.buffers)
            made = made || (kv.second.cube && kv.second.w == 8 && kv.second.px == faces);
    ok("cube: made in the panel's scene with its six faces", made);
    raw.send("{\"op\":\"asset\",\"ref\":9,\"target\":\"panel\",\"w\":8,\"h\":4,\"cube\":1}");
    r.pump(50);
    ok("cube: a face that is not square refused", raw.events().find("a cube map's faces are square") != std::string::npos);
}

/* A reconnect under a small upload budget: the client sends every animation
 * again at once, past what the target's key share allows in a second; each
 * is made in the next flushes it allows, none refused, all as before. */
static void animations_after_a_reconnect()
{
    Rig r(320 * 1024);   /* keys: an eighth of the cap, about 20 KB/s a target */
    cr::Client c("needles", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    const char *fs = "#version 100\nprecision mediump float;\nuniform float u_level;\nvoid main(){gl_FragColor=vec4(u_level);}";
    cr::AnimationOptions sweep;
    sweep.property = "uniform";
    sweep.name = "u_level";
    for (int k = 0; k < 256; k++)
        sweep.keys += (sweep.keys.empty() ? "" : " ") + std::to_string(k * 10) + ":" + std::to_string(k % 2);
    sweep.loop = true;
    const int kLayers = 16;
    for (int i = 0; i < kLayers; i++) {
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.klass = "overlay";
        lo.x = 40 * i;
        lo.w = lo.h = 32;
        c.animate(c.effect(lo, cr::EffectOptions{fs, "", 0}), sweep);
    }
    auto made = [&]() {
        FakeGraph *g = r.gpu.graph("panel");
        int n = 0;
        for (const auto &kv : g ? g->shown.animations : std::map<int, FakeAnimation>())
            n += kv.second.made && kv.second.a.t.size() == 256;
        return n;
    };
    r.pump(6000);
    ok("animations: sixteen of 2 KB each made within the target's key share", made() == kLayers);
    r.svc.reset();
    r.start();
    r.pump(6000);
    ok("animations: after a reconnect every one made again, none refused", made() == kLayers && e.errors.empty());
}

/* Shared values over the socket (PROTOCOL.md "Shared values"), with the C++
 * client: a float two effect layers' u_level follow, set and animated once
 * for both, all made again after a service restart; refusals with nothing
 * made. */
static void values_over_socket()
{
    Rig r;
    cr::Client c("theme", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    ok("values: the hello says the service takes shared values", c.takes_values());
    const uint32_t v = c.value("panel", cr::UniformType::Float, {0.5f});
    const char *fs = "#version 100\nprecision mediump float;\nuniform float u_level;\nvarying vec2 v_uv;\n"
                     "void main(){gl_FragColor=vec4(u_level);}";
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.w = lo.h = 32;
    const uint32_t a = c.effect(lo, cr::EffectOptions{fs, "", 0});
    lo.x = 100;
    const uint32_t b = c.effect(lo, cr::EffectOptions{fs, "", 0});
    ok("values: made, two layers' uniforms linked", v && c.link(a, "u_level", v) && c.link(b, "u_level", v) &&
                                                       !c.link(a, "u_level", a));
    cr::AnimationOptions pulse;
    pulse.property = "value";
    pulse.keys = "0:0 500:1 1000:0";
    pulse.loop = true;
    r.pump(300);
    auto check = [&](const char *when, float want) {
        FakeGraph *g = r.gpu.graph("panel");
        int handle = 0, links = 0;
        if (g)
            for (const auto &kv : g->shown.values)
                handle = kv.first;
        for (const auto &kv : g ? g->shown.quads : std::map<int, FakeQuad>())
            links += kv.second.links.count("u_level") && kv.second.links.at("u_level") == handle;
        ok((std::string("values: ") + when + ": one value, both layers' u_level following it").c_str(),
           handle && g->shown.values.at(handle).v[0] == want && links == 2);
        return g;
    };
    check("made", 0.5f);
    ok("values: set", c.set_value(v, {0.9f}));
    /* refused by the client, so neither sent nor kept for the restart below */
    ok("values: a set not finite refused, as a value made so",
       !c.set_value(v, {std::nanf("")}) && !c.set_value(v, {0.1f, 0.2f}) &&
           !c.value("panel", cr::UniformType::Float, {INFINITY}));
    const uint32_t anim = c.animate(v, pulse);
    r.pump(200);
    FakeGraph *g = check("set", 0.9f);
    ok("values: one animation of it", anim && g && g->shown.animations.size() == 1 &&
                                          g->shown.animations.begin()->second.a.property == Animated::Value);
    r.svc.reset();
    r.start();
    r.pump(3000);
    g = check("after a service restart", 0.9f);
    ok("values: its animation made again", g && g->shown.animations.size() == 1 && e.errors.empty());

    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"value\",\"ref\":1,\"target\":\"panel\",\"type\":\"vec3\",\"v\":\"1 2\"}");
    raw.send("{\"op\":\"value\",\"ref\":2,\"target\":\"panel\",\"type\":\"float\",\"v\":\"0.5\"}");
    raw.send("{\"op\":\"layer\",\"ref\":3,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"uniform float "
             "u_level; void main(){gl_FragColor=vec4(u_level);}\"}");
    raw.send("{\"op\":\"link\",\"ref\":3,\"name\":\"u_level\",\"value\":9}");
    raw.send("{\"op\":\"animate\",\"ref\":2,\"anim\":1,\"property\":\"rotate\",\"keys\":\"0:0 9:1\"}");
    raw.send("{\"op\":\"value\",\"ref\":2,\"type\":\"vec4\",\"v\":\"1 1 1 1\"}");
    raw.send("{\"op\":\"link\",\"ref\":3,\"name\":\"u_level\",\"value\":2}");
    /* malformed: refused, the link kept */
    raw.send("{\"op\":\"link\",\"ref\":3,\"name\":\"u_level\",\"value\":\"x\"}");
    raw.send("{\"op\":\"link\",\"ref\":3,\"name\":\"u_level\"}");
    raw.send("{\"op\":\"link\",\"ref\":3,\"name\":\"u_level\",\"value\":2.5}");
    raw.send("{\"op\":\"animate\",\"ref\":3,\"anim\":1,\"property\":\"uniform\",\"name\":\"u_level\",\"keys\":\"0:0 9:1\"}");
    r.pump(50);
    const std::string ev = raw.events();
    auto refused = [&](const char *op, int ref, const char *why) {
        return ev.find(std::string("\"op\":\"") + op + "\",\"ref\":" + std::to_string(ref) + ",\"reason\":\"" + why) !=
               std::string::npos;
    };
    ok("values: v not of the type's width refused", refused("value", 1, "v is 3 finite numbers"));
    ok("values: a link to no value refused", refused("link", 3, "no such value"));
    size_t malformed = 0;
    for (size_t at = ev.find("value is a value's ref, or 0 to unlink"); at != std::string::npos;
         at = ev.find("value is a value's ref, or 0 to unlink", at + 1))
        malformed++;
    ok("values: a link's value not a ref refused, all three", malformed == 3);
    ok("values: a value animated as a node refused", refused("animate", 2, "a value's animation has no property"));
    ok("values: its type set when made", refused("value", 2, "a value's type and target are set when it is made"));
    ok("values: a linked uniform's own animation refused", refused("animate", 3, "the uniform follows a value"));
}

/* The text helper (include/cluster_render/text.h, PROTOCOL.md "Text"): a
 * font's atlas packed from a grid, glyph bitmaps or a BMFont, its table and
 * what a line measures; a Text over the socket: its atlas an r8 asset with
 * a font over it, its string drawn by the service as a glyph run, laid out
 * (advances, kerning, alignment, cut to the rect) and written again when it
 * changes, at most 30 times a second; everything an app sends checked. */
static void text_helper()
{
    /* Two 8x16 cells: "1" all 255, "2" all 128. */
    std::vector<uint8_t> grid(16 * 16, 0);
    for (int y = 0; y < 16; y++)
        for (int x = 0; x < 16; x++)
            grid[y * 16 + x] = x < 8 ? 255 : 128;
    const cr::Font font = cr::Font::from_grid(grid.data(), 16, 16, 2, 1, "12");
    const cr::FontOptions fo = font.options();
    ok("text: a grid font's atlas: glyphs packed with a column and a row of 0 around each",
       font.ok() && font.width() == 32 && font.height() == 18 && font.line_height() == 16 &&
           font.pixels()[0] == 0 && font.pixels()[32 + 1] == 255 && font.pixels()[32 + 9] == 0 &&
           font.pixels()[32 + 10] == 128 && font.pixels()[17 * 32 + 1] == 0);
    ok("text: its table, glyph by glyph", fo.line == 16 && fo.sdf == 0 && fo.kerning.empty() &&
                                              fo.glyphs == "49:1,1,8,16,0,0,8 50:10,1,8,16,0,0,8");
    unsigned n = 0;
    ok("text: a line measured at twice the font's height", font.measure("12", 32, 0, &n) == 32 && n == 2);
    ok("text: a character the font lacks (UTF-8 e-acute) takes nothing without a space",
       font.measure("1\xC3\xA9" "2", 16, 0, &n) == 16 && n == 2);
    ok("text: spacing between characters only, none after the last", font.measure("12", 16, 2) == 18);
    std::vector<cr::GlyphBitmap> gs(2);
    gs[0].code = 'A';
    gs[0].w = 4;
    gs[0].h = 2;
    gs[0].top = 3;
    gs[0].advance = 5;
    gs[0].pixels.assign(8, 200);
    gs[1].code = ' ';
    gs[1].advance = 3;
    const cr::Font kerned = cr::Font::from_glyphs(8, gs, {{{'A', 'A'}, -2}, {{'A', 'B'}, 1}});
    ok("text: glyph bitmaps, their offsets in the table; kerning of glyphs it lacks left out",
       kerned.ok() && kerned.options().glyphs == "32:6,1,0,0,0,0,3 65:1,1,4,2,0,3,5" &&
           kerned.options().kerning == "65,65:-2");
    ok("text: kerning; a missing euro takes a space's advance; a space draws nothing",
       kerned.measure("A A\xE2\x82\xAC" "AA", 8, 0, &n) == 24 && n == 4);
    const std::string fnt = "info face=\"t\" size=8\ncommon lineHeight=8 base=6\npage id=0 file=\"t.png\"\n"
                            "char id=65 x=0 y=0 width=4 height=6 xoffset=1 yoffset=2 xadvance=6 page=0\n"
                            "char id=66 x=4 y=0 width=4 height=6 xoffset=0 yoffset=2 xadvance=5 page=0\n"
                            "kerning first=65 second=66 amount=-1\n";
    std::vector<uint8_t> page(8 * 6 * 4, 0);
    for (size_t i = 3; i < page.size(); i += 4)
        page[i] = 90;   /* alpha */
    const cr::Font bm = cr::Font::from_bmfont(fnt, page.data(), 8, 6, 4, 4);
    ok("text: a BMFont, its alpha, offsets, advances, kerning and distance range",
       bm.ok() && bm.line_height() == 8 && bm.pixels()[1 * bm.width() + 1] == 90 &&
           bm.options().glyphs == "65:1,1,4,6,1,2,6 66:6,1,4,6,0,2,5" && bm.options().kerning == "65,66:-1" &&
           bm.options().sdf == 4 && bm.measure("AB", 8, 0) == 10);
    std::vector<cr::GlyphBitmap> plain(1);
    plain[0].code = 'x';
    plain[0].w = 4;
    plain[0].h = 8;
    plain[0].pixels.assign(32, 9);
    ok("text: a glyph bitmap's advance its width when not given", cr::Font::from_glyphs(8, plain).measure("xx", 8, 0) == 8);
    plain[0].advance = -5;
    ok("text: a glyph bitmap's negative advance its width, as in Node",
       cr::Font::from_glyphs(8, plain).measure("xx", 8, 0) == 8);
    const std::string one_char = "char id=65 x=0 y=0 width=4 height=6 xoffset=0 yoffset=0 xadvance=5";
    auto bmfont = [&](const std::string &common, const std::string &chr) {
        return cr::Font::from_bmfont("common lineHeight=8 " + common + "\n" + chr + "\n", page.data(), 8, 6, 4).ok();
    };
    ok("text: a BMFont of one page, its glyphs in every channel, taken",
       bmfont("pages=1 packed=0", one_char + " page=0 chnl=15"));
    ok("text: a BMFont of several pages, packed in channels, a glyph on another page or in one channel refused",
       !bmfont("pages=2", one_char) && !bmfont("packed=1", one_char) && !bmfont("", one_char + " page=1") &&
           !bmfont("", one_char + " chnl=4"));
    ok("text: a BMFont glyph outside the page, of a negative xadvance, width or height, refused",
       !bmfont("", "char id=65 x=6 y=0 width=4 height=6 xoffset=0 yoffset=0 xadvance=5") &&
           !bmfont("", "char id=65 x=0 y=0 width=4 height=6 xoffset=0 yoffset=0 xadvance=-3") &&
           !bmfont("", "char id=65 x=0 y=0 width=-4 height=6 xoffset=0 yoffset=0 xadvance=5") &&
           !bmfont("", "char id=65 x=0 y=0 width=4 height=-6 xoffset=0 yoffset=0 xadvance=5"));
    std::vector<cr::GlyphBitmap> many(300);
    for (size_t i = 0; i < many.size(); i++) {
        many[i].code = (uint32_t)i;
        many[i].w = many[i].h = 8;
        many[i].pixels.assign(64, 1);
    }
    const cr::Font packed = cr::Font::from_glyphs(8, many);
    ok("text: 300 glyphs packed in rows of a square atlas", packed.ok() && packed.width() == 256 && packed.height() <= 256);
    std::vector<cr::GlyphBitmap> huge(70);
    for (size_t i = 0; i < huge.size(); i++) {
        huge[i].code = (uint32_t)i;
        huge[i].w = huge[i].h = 300;
        huge[i].pixels.assign(300 * 300, 1);
    }
    ok("text: glyphs past a 2048 x 2048 atlas refused", !cr::Font::from_glyphs(300, huge).ok());

    Rig r;
    cr::Client c("theme", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    const uint32_t font_ref = font.asset(c, "panel");
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.klass = "overlay";
    lo.x = 100;
    lo.y = 100;
    lo.w = 200;
    lo.h = 32;
    cr::TextOptions to;
    to.align = "right";
    to.max_glyphs = 4;
    /* the Text holds the font: it goes on once the app's own is gone */
    std::shared_ptr<const cr::Font> held = std::make_shared<const cr::Font>(font);
    cr::Text label(c, held, font_ref, lo, to);
    held.reset();
    const bool fits = label.set("12");
    r.pump(300);
    FakeGraph *g = r.gpu.graph("panel");
    auto run_of = [&](uint32_t cap) -> const FakeQuad * {
        if (g)
            for (const auto &kv : g->shown.quads)   /* the graph's own map: points into it */
                if (kv.second.glyph_cap == cap)
                    return &kv.second;
        return nullptr;
    };
    const FakeQuad *q = run_of(4);
    bool r8 = false;
    for (const auto &kv : g ? g->shown.buffers : std::map<int, FakeBuffer>())
        r8 = r8 || (kv.second.f == TexFormat::R8 && kv.second.w == 32 && kv.second.h == 18);
    /* "12" at twice the font's size, right-aligned in 200: x 168 to 200;
     * the second glyph's top-right corner (x, y, u, v) at the rect's
     * top-right and its atlas box's */
    ok("text: the atlas an r8 asset, the string a glyph run of 4 drawn premultiplied, aligned right",
       fits && font_ref && label.ref() && r8 && q && q->glyphs.size() == 2 * 16 && q->look.blend == Blend::Premultiplied &&
           std::fabs(q->glyphs[0] - 168.0f / 200) < 1e-6f && std::fabs(q->glyphs[16 + 12] - 1.0f) < 1e-6f &&
           std::fabs(q->glyphs[16 + 13] - 1.0f) < 1e-6f && std::fabs(q->glyphs[16 + 14] - 18.0f / 32) < 1e-6f &&
           std::fabs(q->glyphs[16 + 15] - 1.0f / 18) < 1e-6f && q->textures.count("u_atlas") &&
           q->uniforms.count("u_color") && q->visible && e.layer[label.ref()] == "shown");
    const int writes = q ? q->glyph_writes : 0;
    ok("text: more glyphs than the layer holds: false, the first ones shown",
       !label.set("12121") && (r.pump(100), q && q->glyphs.size() == 4 * 16 && q->glyph_writes == writes + 1) &&
           e.errors.empty());
    /* a readout changing every 5 ms: written at most 30 times a second,
     * the newest always shown */
    const int before = q ? q->glyph_writes : 0;
    for (int i = 0; i < 200; i++) {
        label.set(i % 2 ? "1" : "22");
        r.pump(5);
    }
    label.set("2");
    r.pump(100);
    ok("text: a string changing every 5 ms written at most 30 times a second, the newest shown",
       q && q->glyph_writes - before <= 32 && q->glyph_writes - before >= 25 && q->glyphs.size() == 16 &&
           std::fabs(q->glyphs[2] - 10.0f / 32) < 1e-6f);
    const int settled = q ? q->glyph_writes : 0;
    const float red[4] = {1, 0, 0, 0.5f};
    label.color(red);
    r.pump(100);
    ok("text: its colour a uniform, the glyphs not written again",
       q && q->uniforms.at("u_color") == std::vector<float>({0.5f, 0, 0, 0.5f}) && q->glyph_writes == settled);

    /* A string the service would refuse is refused here, the last one
     * kept, and after the service restarts the layer comes back with it. */
    const bool long_refused = !c.set_text(label.ref(), std::string(1100, '1'));
    const bool latin1_refused = !label.set("\xB0" "C") && !c.set_text(label.ref(), "1\xED\xA0\x80");
    const bool kept_fits = label.set("12");
    r.pump(100);
    r.start();
    r.pump(3000);
    g = r.gpu.graph("panel");
    q = run_of(4);
    ok("text: a string past 1024 bytes or not UTF-8 refused by the client, the last kept over a restart",
       long_refused && latin1_refused && kept_fits && q && q->glyphs.size() == 2 * 16 &&
           e.layer[label.ref()] == "shown" && e.errors.empty() &&
           std::fabs(q->glyphs[0] - 168.0f / 200) < 1e-6f);

    /* The renderer refusing a glyph write: that layer hidden, in error,
     * the target's other layers flushing on; a new string draws it again. */
    cr::LayerOptions io;
    io.target = "panel";
    io.x = 0;
    io.y = 0;
    io.w = 4;
    io.h = 4;
    cr::ImageOptions imo;
    const uint32_t img = c.image(io, imo);
    std::vector<uint8_t> px(4 * 4 * 4, 10);
    c.pixels(img, {}, px.data(), px.size());
    r.pump(200);
    g->refuse_glyph_writes = true;
    label.set("21");
    r.pump(200);
    std::fill(px.begin(), px.end(), 77);
    c.pixels(img, {}, px.data(), px.size());
    r.pump(200);
    bool image_moved = false;
    for (const auto &kv : g->shown.buffers)
        image_moved = image_moved || (kv.second.f == TexFormat::RGBA8 && kv.second.w == 4 && !kv.second.px.empty() &&
                                      kv.second.px[0] == 77);
    q = run_of(4);   /* the fake's maps are copied at each flush */
    ok("text: a glyph write the renderer refuses: the layer hidden, in error, the target's other layers flushed",
       e.layer[label.ref()] == "error" && q && !q->visible && image_moved);
    g->refuse_glyph_writes = false;
    label.set("12");
    r.pump(200);
    q = run_of(4);
    ok("text: a new string after it drawn again", e.layer[label.ref()] == "shown" && q && q->visible &&
                                                    q->glyphs.size() == 2 * 16);
    /* After a refused write only a colour change comes: the layer is
     * drawn again only with its glyphs rewritten (the buffers may hold the
     * refused write's half), and stays hidden while the renderer refuses. */
    g->refuse_glyph_writes = true;
    label.set("21");
    r.pump(200);
    const float green[4] = {0, 1, 0, 1};
    label.color(green);
    r.pump(200);
    q = run_of(4);
    const bool hidden_while_refused = e.layer[label.ref()] == "error" && q && !q->visible;
    g->refuse_glyph_writes = false;
    const int before_rewrite = q ? q->glyph_writes : 0;
    const float blue[4] = {0, 0, 1, 1};
    label.color(blue);
    r.pump(200);
    q = run_of(4);
    ok("text: after a refused write a colour change alone rewrites the glyphs before the layer is shown, "
       "and keeps it hidden while the renderer refuses",
       hidden_while_refused && q && q->visible && e.layer[label.ref()] == "shown" &&
           q->glyph_writes == before_rewrite + 1 && q->glyphs.size() == 2 * 16 &&
           std::fabs(q->glyphs[2] - 10.0f / 32) < 1e-6f);
    /* The same with the client's change handled in the very next loop of
     * the service, before it arranges its layers again: the refusal is
     * cleared before the compositor ever hid the layer for it. The service
     * runs one loop at a time (handle, arrange, render) until a loop
     * refuses the write; the change is on the socket before the next. */
    auto service_once = [&]() {
        r.now += 5;
        std::vector<pollfd> fds;
        const size_t first = r.svc->poll_fds(&fds);
        ::poll(fds.data(), fds.size(), 0);
        r.port.tick(r.now);
        r.svc->after_poll(fds, first, r.now);
    };
    g->refuse_glyph_writes = true;
    const int refusals = g->glyph_refusals;
    label.set("12");
    for (int k = 0; k < 200 && g->glyph_refusals == refusals; k++)
        service_once();
    g->refuse_glyph_writes = false;
    const float white[4] = {1, 1, 1, 1};
    label.color(white);   /* written to the socket at once */
    service_once();
    r.pump(200);
    q = run_of(4);
    ok("text: a change handled right after a refused write, before the next arrange: the glyphs rewritten and "
       "shown, the layer shown",
       g->glyph_refusals == refusals + 1 && q && q->visible && e.layer[label.ref()] == "shown" &&
           q->glyphs.size() == 2 * 16 && std::fabs(q->glyphs[2] - 1.0f / 32) < 1e-6f);
    c.drop(img);

    /* Where the cluster draws no GLSL ES 3.00, a distance-field font's
     * u_sdf follows the layer's scale, set and animated; where it does, its
     * shader takes the edge from derivatives and no u_sdf. */
    r.svc->compositor().set_instancing(false);
    std::vector<cr::GlyphBitmap> dg(1);
    dg[0].code = '1';
    dg[0].w = dg[0].h = 8;
    dg[0].pixels.assign(64, 128);
    const auto sdf_font = std::make_shared<const cr::Font>(cr::Font::from_glyphs(8, dg, {}, 4));
    const uint32_t sdf_ref = sdf_font->asset(c, "panel");
    cr::LayerOptions so = lo;
    so.y = 400;
    so.w = 100;
    so.h = 16;
    cr::Text sharp(c, sdf_font, sdf_ref, so);
    sharp.set("1");
    r.pump(200);
    auto sdf_of = [&]() {
        for (const auto &kv : g->shown.quads)
            if (kv.second.uniforms.count("u_sdf") && kv.second.uniforms.at("u_sdf")[0] > 0)
                return kv.second.uniforms.at("u_sdf")[0];
        return 0.0f;
    };
    const float base = sdf_of();   /* 2 x 4 x 16 / 8 */
    so.sx = so.sy = 4;
    c.set(sharp.ref(), so);
    r.pump(100);
    const float scaled = sdf_of();
    so.sx = so.sy = 1;
    c.set(sharp.ref(), so);
    cr::AnimationOptions grow;
    grow.property = "scale";
    grow.keys = "0:1,1,1 1000:3,3,1";
    c.animate(sharp.ref(), grow);
    r.pump(100);
    const float animated = sdf_of();
    ok("text: a distance font's edge factor follows the layer's scale, set (4x) and animated (to 3x)",
       sdf_font->ok() && std::fabs(base - 16) < 1e-4f && std::fabs(scaled - 64) < 1e-4f &&
           std::fabs(animated - 48) < 1e-4f);
    sharp.drop();
    r.svc->compositor().set_instancing(true);
    cr::Text derived(c, sdf_font, sdf_ref, so);
    derived.set("1");
    r.pump(200);
    const FakeQuad *dq = nullptr;
    for (const auto &kv : g->shown.quads)
        if (r.gpu.effects[kv.second.effect].find("fwidth") != std::string::npos)
            dq = &kv.second;
    ok("text: with GLSL ES 3.00 a distance font drawn by the derivatives shader, no u_sdf, its glyphs written",
       dq && !dq->uniforms.count("u_sdf") && dq->glyphs.size() == 16 && e.layer[derived.ref()] == "shown");
    derived.drop();
    c.drop(sdf_ref);

    /* A typical line: 64 glyphs by default, up to 256; 257 or a rect of no
     * height refused, nothing sent for them. */
    auto shared = std::make_shared<const cr::Font>(font);
    lo.y = 200;
    lo.w = 1600;
    lo.h = 16;
    to.align = "left";
    to.max_glyphs = cr::kDefaultTextGlyphs;
    cr::Text line(c, shared, font_ref, lo, to);
    const std::string sixty_four(64, '1');
    const bool line_fits = line.set(sixty_four);
    to.max_glyphs = cr::kMaxTextGlyphs;
    cr::Text longest(c, shared, font_ref, lo, to);
    to.max_glyphs = cr::kMaxTextGlyphs + 1;
    cr::LayerOptions flat = lo;
    flat.h = 0;
    r.pump(100);
    const FakeQuad *lq = run_of(64);
    ok("text: a line of 64 glyphs in one layer, made in the shown scene with its atlas bound; a layer of 256, 257 "
       "and a rect of no height refused",
       line_fits && lq && lq->glyphs.size() == 64 * 16 && lq->textures.count("u_atlas") && run_of(256) && !cr::Text(c, shared, font_ref, lo, to).ref() &&
           !cr::Text(c, shared, font_ref, flat).ref() && e.errors.empty());
    /* centred, spaced and cut: "121" with 2 between in a rect of 20 is 28
     * wide, from x -4: its first glyph cut at the rect's left, the atlas
     * box with it */
    cr::TextOptions sp;
    sp.align = "center";
    sp.spacing = 2;
    sp.max_glyphs = 3;
    cr::LayerOptions narrow = lo;
    narrow.y = 300;
    narrow.w = 20;
    narrow.h = 16;
    cr::Text tight(c, shared, font_ref, narrow, sp);
    const bool tight_fits = tight.set("121");
    r.pump(100);
    const FakeQuad *tq = run_of(3);
    ok("text: centred and spaced, wider than its rect: false, cut at both edges, the atlas box with it",
       !tight_fits && tq && tq->glyphs.size() == 3 * 16 && tq->glyphs[0] == 0 &&
           std::fabs(tq->glyphs[2] - 5.0f / 32) < 1e-6f && std::fabs(tq->glyphs[32 + 4] - 1.0f) < 1e-6f);

    /* What the service checks, sent as no helper would. */
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\",\"proto\":1}");
    raw.send("{\"op\":\"asset\",\"ref\":1,\"target\":\"panel\",\"format\":\"r8\",\"w\":16,\"h\":16}");
    raw.send_message(cr::frame_head(1, 1, {}, 256) + std::string(256, '\xff'));
    raw.send("{\"op\":\"asset\",\"ref\":2,\"target\":\"panel\",\"w\":16,\"h\":16}");
    raw.send("{\"op\":\"font\",\"ref\":3,\"asset\":1,\"line\":16,\"glyphs\":\"65:0,0,8,16,0,0,8 66:8,0,8,16,0,0,8\","
             "\"kerning\":\"65,66:-1\"}");
    raw.send("{\"op\":\"font\",\"ref\":4,\"asset\":2,\"line\":16,\"glyphs\":\"65:0,0,8,16,0,0,8\"}");
    raw.send("{\"op\":\"font\",\"ref\":5,\"asset\":1,\"line\":16,\"glyphs\":\"65:9,0,8,16,0,0,8\"}");
    raw.send("{\"op\":\"font\",\"ref\":6,\"asset\":1,\"line\":16,\"glyphs\":\"65:0,0,8,16,0,0,8 65:0,0,8,16,0,0,8\"}");
    raw.send("{\"op\":\"font\",\"ref\":7,\"asset\":1,\"line\":16,\"glyphs\":\"65:0,0,8,16,0,0,8\",\"kerning\":\"65,67:1\"}");
    raw.send("{\"op\":\"font\",\"ref\":8,\"asset\":1,\"line\":16,\"glyphs\":\"55296:0,0,8,16,0,0,8\"}");
    raw.send("{\"op\":\"font\",\"ref\":9,\"asset\":1,\"line\":16,\"glyphs\":\"65:0,0,8\"}");
    raw.send("{\"op\":\"layer\",\"ref\":10,\"target\":\"panel\",\"kind\":\"text\",\"font\":3,\"w\":100,\"h\":16,"
             "\"text\":\"AB\"}");
    raw.send("{\"op\":\"layer\",\"ref\":11,\"target\":\"map\",\"kind\":\"text\",\"font\":3}");
    raw.send("{\"op\":\"layer\",\"ref\":12,\"target\":\"panel\",\"kind\":\"text\",\"font\":3,\"max\":257}");
    raw.send("{\"op\":\"layer\",\"ref\":13,\"target\":\"panel\",\"kind\":\"text\",\"font\":2}");
    raw.send("{\"op\":\"text\",\"ref\":10,\"text\":\"A\xC0\xAF\"}");
    raw.send("{\"op\":\"text\",\"ref\":10,\"text\":\"A\\ud800B\"}");
    raw.send("{\"op\":\"text\",\"ref\":10,\"text\":\"" + std::string(1025, 'A') + "\"}");
    raw.send("{\"op\":\"text\",\"ref\":10,\"color\":\"1 0 0 2\"}");
    raw.send("{\"op\":\"text\",\"ref\":10,\"align\":\"middle\"}");
    raw.send("{\"op\":\"font\",\"ref\":15,\"asset\":1,\"line\":16,\"glyphs\":\"128512:0,0,16,16,0,0,16\"}");
    raw.send("{\"op\":\"layer\",\"ref\":16,\"target\":\"panel\",\"kind\":\"text\",\"font\":15,\"y\":40,"
             "\"w\":100,\"h\":16,\"max\":7,\"text\":\"\\ud83d\\ude00\"}");
    raw.send("{\"op\":\"layer\",\"ref\":17,\"target\":\"panel\",\"kind\":\"text\",\"font\":15,\"y\":80,"
             "\"w\":100,\"h\":16,\"max\":5,\"text\":\"" + std::string(1100, 'A') + "\"}");
    raw.send("{\"op\":\"text\",\"ref\":16,\"text\":\"\\ude00\"}");
    raw.send("{\"op\":\"layer\",\"ref\":14,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"void main(){}\"}");
    raw.send("{\"op\":\"text\",\"ref\":14,\"text\":\"A\"}");
    raw.send("{\"op\":\"drop\",\"ref\":3}");
    raw.send("{\"op\":\"drop\",\"ref\":1}");
    raw.send("{\"op\":\"uniform\",\"ref\":10,\"name\":\"u_color\",\"v\":\"1 1 1 1\"}");
    r.pump(100);
    const std::string ev = raw.events();
    auto refused = [&](const std::string &op, uint32_t ref, const std::string &why) {
        return ev.find("\"op\":\"" + op + "\",\"ref\":" + std::to_string(ref) + ",\"reason\":\"" + why) !=
               std::string::npos;
    };
    ok("text: a font over an rgba asset, a glyph outside the atlas or twice, a pair of a glyph it lacks, a "
       "surrogate, a short glyph, refused",
       refused("font", 4, "a font's atlas is an r8 asset") && refused("font", 5, "glyph 65: its box is outside") &&
           refused("font", 6, "glyph 65 comes twice") && refused("font", 7, "kerning 65,67: a glyph the font lacks") &&
           refused("font", 8, "glyph 55296: not a Unicode scalar value") &&
           refused("font", 9, "a font's glyphs are code:x,y,w,h,left,top,advance"));
    ok("text: a text layer on another target than its font, of 257 glyphs, of no font, refused",
       refused("layer", 11, "the font's atlas is on another target") &&
           refused("layer", 12, "max must be a number from 1 to 256") && refused("layer", 13, "no such font"));
    size_t not_json = 0;
    for (size_t at = ev.find("not a flat JSON object"); at != std::string::npos;
         at = ev.find("not a flat JSON object", at + 1))
        not_json++;
    ok("text: overlong UTF-8, lone surrogates (high, low), past 1024 bytes, a colour past 1, an unknown alignment, "
       "refused",
       refused("text", 10, "text is not UTF-8") && not_json == 2 && refused("text", 10, "text is at most 1024 bytes") &&
           refused("text", 10, "color is 4 numbers") && refused("text", 10, "align must be"));
    const FakeQuad *emoji = run_of(7), *empty = run_of(5);
    ok("text: an escaped surrogate pair one character (U+1F600), drawn",
       emoji && emoji->glyphs.size() == 16 && emoji->textures.count("u_atlas"));
    ok("text: a layer whose first string is refused made empty, the string refused alone",
       empty && empty->glyphs.empty() && empty->glyph_writes == 1 && refused("text", 17, "text is at most 1024 bytes") &&
           ev.find("\"op\":\"layer\",\"ref\":17") == std::string::npos);
    ok("text: text to an effect layer, a uniform to a text layer, the font and its atlas in use, refused",
       refused("text", 14, "only a text layer takes text") && refused("drop", 3, "font in use") &&
           refused("drop", 1, "asset in use") && refused("uniform", 10, ""));
    const FakeQuad *rq = run_of(64);
    for (const auto &kv : g ? g->shown.quads : std::map<int, FakeQuad>())
        if (kv.second.glyph_cap == 64 && &kv.second != lq)
            rq = &kv.second;
    ok("text: the raw layer drew AB, kerned, through all that",
       rq && rq->glyphs.size() == 2 * 16 && std::fabs(rq->glyphs[16] - 7.0f / 100) < 1e-6f);
}

/* A service whose hello has no text: the client holds fonts and text
 * layers, sends nothing of them, and sends them once a service that takes
 * them says hello. */
static void text_held()
{
    Rig r;
    r.gpu.reject = "u_sdf";   /* the text shader refused: no text */
    r.start();
    cr::Client c("theme", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c};
    r.pump(50);
    std::vector<uint8_t> grid(16 * 16, 255);
    const auto font = std::make_shared<const cr::Font>(cr::Font::from_grid(grid.data(), 16, 16, 2, 1, "12"));
    const uint32_t f = font->asset(c, "panel");
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = 100;
    lo.h = 16;
    cr::Text t(c, font, f, lo);
    t.set("12");
    r.pump(200);
    std::string status;
    c.on_status = [&](const std::string &text) { status = text; };
    auto assets = [&]() {
        status.clear();
        c.request_status();
        r.pump(50);
        size_t n = 0;
        for (size_t at = status.find("\nasset "); at != std::string::npos; at = status.find("\nasset ", at + 1))
            n++;
        return n + (status.compare(0, 6, "asset ") == 0);
    };
    FakeGraph *g = r.gpu.graph("panel");
    bool runs = false;
    for (const auto &kv : g ? g->shown.quads : std::map<int, FakeQuad>())
        runs = runs || kv.second.glyph_cap;
    ok("text held: no text in the hello, nothing sent (the atlas neither), no error, the layer never on screen",
       !c.takes_text() && f && t.ref() && !runs && e.errors.empty() && !e.layer.count(t.ref()) && assets() == 0);
    r.gpu.reject.clear();
    r.start();
    r.pump(3000);
    g = r.gpu.graph("panel");
    const FakeQuad *q = nullptr;
    for (const auto &kv : g ? g->shown.quads : std::map<int, FakeQuad>())
        if (kv.second.glyph_cap)
            q = &kv.second;
    ok("text held: sent with the font and its atlas once a service with text says hello, its string drawn",
       c.takes_text() && q && q->glyphs.size() == 2 * 16 && e.layer[t.ref()] == "shown" && e.errors.empty() &&
           assets() == 1);
    t.drop();
    c.drop(f);
    r.pump(100);
    ok("text held: the font dropped, its atlas with it", assets() == 0 && e.errors.empty());
}

/* A hidden host (hide) and a shown one on another target: the shown wins,
 * whichever came first and whichever holds the target; the shown one's
 * layers hidden, the hidden host is live again. */
static void hidden_host_across_targets()
{
    Rig r;
    TargetSpec u;
    u.name = "hud"; u.slot = 0x323; u.scene_id = 0x01000401; u.width = 800; u.height = 480; u.linger_ms = 3000;
    r.sc.targets.push_back(u);
    r.start();
    cr::Client theme("theme", r.path), app("hud_app", r.path), producer("producer", r.path);
    Events ep;
    ep.wire(producer);
    std::map<std::string, std::string> hosting_theme;
    theme.on_hosting = [&hosting_theme](const std::string &t, const std::string &, const std::string &state,
                                        const std::string &why) { hosting_theme[t] = state + (why.empty() ? "" : ": " + why); };
    r.clients = {&theme, &app, &producer};
    r.pump(50);
    cr::LayerOptions ml;
    ml.target = "map";
    ml.contend = true;
    const uint32_t video = producer.video(ml, cr::VideoOptions());
    const std::vector<uint8_t> f1 = atlas(41);
    producer.frame(video, f1.data(), f1.size(), 1);
    const cr::EffectOptions fx{"#version 100\nvoid main(){gl_FragColor=vec4(0.0);}", "", 0};
    cr::LayerOptions tl;
    tl.target = "panel";
    theme.effect(tl, fx);
    cr::LayerOptions al;
    al.target = "hud";
    al.x = 100; al.y = 100; al.w = 400; al.h = 200;
    const uint32_t hud_layer = app.effect(al, fx);
    r.pump(1500);
    cr::Host hidden;
    hidden.into = "panel";
    hidden.target = "map";
    hidden.x = 700; hidden.y = 160; hidden.w = 560; hidden.h = 400;
    hidden.shown = false;
    hidden.hide = true;
    theme.host(hidden);
    r.pump(300);
    ok("hide across targets: the theme's hidden host live, the map hidden in the panel",
       producer.hosts.count("map") && producer.hosts["map"].into == "panel" && !producer.hosts["map"].shown);
    cr::Host shown;
    shown.into = "hud";
    shown.target = "map";
    shown.x = 100; shown.y = 100; shown.w = 400; shown.h = 200;
    app.host(shown);
    r.pump(300);
    ok("hide across targets: another app's shown host on the HUD wins over it, though sent later",
       producer.hosts.count("map") && producer.hosts["map"].into == "hud" && producer.hosts["map"].shown &&
           hosting_theme["map"] == "waiting: target map is shown by another client's layers on hud");
    cr::LayerOptions off = al;
    off.visible = false;
    app.set(hud_layer, off);
    r.pump(300);
    ok("hide across targets: the HUD app's layer hidden: the hidden host live again",
       producer.hosts.count("map") && producer.hosts["map"].into == "panel" && !producer.hosts["map"].shown &&
           hosting_theme["map"] == "live");
    app.set(hud_layer, al);
    r.pump(300);
    ok("hide across targets: shown again: the shown host wins again, also over the hidden host holding the target",
       producer.hosts.count("map") && producer.hosts["map"].into == "hud" && producer.hosts["map"].shown);
}

/* fresh_ms gives way to the target: a held video with tiles left unwritten
 * under an opaque image (a frame that changed there while covered), the
 * image hidden while the target was off screen: on resume the video's
 * uncovering write goes at once, its frame from before with it, so the
 * hide is flushed without waiting fresh_ms. */
static void fresh_frames_give_way()
{
    const uint64_t kStock = 0x01000201;
    const std::vector<uint8_t> f1 = atlas(51), f3 = atlas(53);
    std::vector<uint8_t> f2 = f1;   /* f1 changed under the image, and a little outside it */
    for (size_t y = 0; y < 256; y++)
        for (size_t x = 0; x < 256; x++)
            f2[y * 1088 + x] ^= 0x40;
    for (size_t y = 320; y < 384; y++)
        for (size_t x = 640; x < 704; x++)
            f2[y * 1088 + x] ^= 0x40;
    Rig r;
    cr::Client c("fresh", r.path), cover("cover", r.path);
    Events e;
    e.wire(c);
    r.clients = {&c, &cover};
    r.pump(50);
    cr::LayerOptions lo;
    lo.target = "panel";
    lo.contend = true;
    lo.w = 1088;
    lo.h = 480;
    cr::VideoOptions vo;
    vo.stall_ms = 600000;
    vo.level_bits = 0;
    vo.pan_blocks = false;
    vo.dirty_threshold = 0;
    vo.settle_ms = 0;
    vo.fresh_ms = 1000;
    const uint32_t vid = c.video(lo, vo);
    c.frame(vid, f1.data(), f1.size(), 1);
    cr::LayerOptions il;
    il.target = "panel";
    il.klass = "overlay";
    il.w = il.h = 256;
    cr::ImageOptions io;
    io.w = io.h = 256;
    const uint32_t img = cover.image(il, io);
    const std::vector<uint8_t> opaque(256 * 256 * 4, 255);
    cover.pixels(img, {}, opaque.data(), opaque.size());
    r.pump(2000);
    c.frame(vid, f2.data(), f2.size(), 2);   /* its tiles under the image left unwritten */
    r.pump(500);
    const auto image_drawn = [&r]() {
        FakeGraph *g = r.gpu.graph("panel");
        bool on = false;
        if (g)
            for (int q : g->visible())
                on = on || (g->shown.quads.at(q).r.w == 256 && g->shown.quads.at(q).r.h == 256);
        return on;
    };
    const bool covered = e.target["panel"] == "shown" && image_drawn();
    r.port.steal(r.sc.targets[1], kStock);
    c.frame(vid, f3.data(), f3.size(), 3);
    r.pump(1000);
    cr::LayerOptions hidden = il;
    hidden.visible = false;
    cover.set(img, hidden);
    r.pump(200);
    r.port.stock_unmap(0x203, kStock);
    int steps = 0;
    for (; steps < 400 && e.target["panel"] != "shown"; steps++)
        r.pump(5);
    r.pump(100);
    ok("fresh_ms: a held video with tiles under an image hidden while off screen: its uncovering write goes, the "
       "hide flushed at once, not after fresh_ms",
       covered && steps < 400 && !image_drawn());
}

/* fresh_ms (PROTOCOL.md): a video's frame that came while its target was
 * not written (parked behind the stock HMI) waits, once the target is shown
 * again, up to fresh_ms for a newer frame: one that comes is written first,
 * the older never; with none, the older is written once fresh_ms have
 * passed, and another client's layer on the target is written meanwhile.
 * Without fresh_ms the older is written at once. */
static void fresh_frames()
{
    const uint64_t kStock = 0x01000201;
    const std::vector<uint8_t> f1 = atlas(31), f2 = atlas(32), f3 = atlas(33);
    const auto holds = [](FakeGraph *g, const std::vector<uint8_t> &f) {
        bool on = false;
        if (g)
            for (const auto &kv : g->shown.buffers)
                on = on || (kv.second.f == TexFormat::R8 && kv.second.px == f);
        return on;
    };
    for (int fresh = 1; fresh >= 0; fresh--) {
        Rig r;
        cr::Client c("fresh", r.path), img_client("image", r.path);
        Events e;
        e.wire(c);
        r.clients = {&c, &img_client};
        r.pump(50);
        cr::LayerOptions il;
        il.target = "panel";
        il.klass = "overlay";
        il.x = 1500; il.y = 20; il.w = 4; il.h = 4;
        cr::ImageOptions io;
        io.w = io.h = 4;
        const uint32_t img = img_client.image(il, io);
        const std::vector<uint8_t> px0(4 * 4 * 4, 200);
        img_client.pixels(img, {}, px0.data(), px0.size());
        if (fresh)
            ok("fresh_ms: the hello says the service takes it", c.takes_fresh_ms());
        cr::LayerOptions lo;
        lo.target = "panel";
        lo.contend = true;
        lo.w = 1088;
        lo.h = 480;
        cr::VideoOptions vo;
        vo.stall_ms = 600000;
        vo.level_bits = 0;      /* written as sent */
        vo.pan_blocks = false;  /* exact */
        vo.fresh_ms = fresh ? 250 : 0;
        const uint32_t vid = c.video(lo, vo);
        c.frame(vid, f1.data(), f1.size(), 1);
        r.pump(1500);
        ok(fresh ? "fresh_ms: the first frame shown" : "no fresh_ms: the first frame shown",
           e.target["panel"] == "shown" && holds(r.gpu.graph("panel"), f1));
        for (int round = 0; round < 2; round++) {
            /* a frame right as the stock HMI takes the slot: never written there */
            r.port.steal(r.sc.targets[1], kStock);
            c.frame(vid, f2.data(), f2.size(), 2);
            r.pump(1000);
            const bool parked = e.target["panel"] != "shown" && holds(r.gpu.graph("panel"), f1);
            r.port.stock_unmap(0x203, kStock);
            int steps = 0;
            for (; steps < 400 && e.target["panel"] != "shown"; steps++)
                r.pump(5);
            bool older = holds(r.gpu.graph("panel"), f2);
            if (round == 0) {
                /* a newer frame as the client hears it is shown again */
                c.frame(vid, f3.data(), f3.size(), 3);
                for (int i = 0; i < 20; i++) {
                    r.pump(5);
                    older = older || holds(r.gpu.graph("panel"), f2);
                }
                const bool newer = holds(r.gpu.graph("panel"), f3);
                if (fresh)
                    ok("fresh_ms: shown again with a newer frame: that written first, the older never",
                       parked && steps < 400 && newer && !older);
                else
                    ok("no fresh_ms: shown again: the older frame written at once", parked && steps < 400 && older);
                c.frame(vid, f1.data(), f1.size(), 4);
                r.pump(500);
            } else if (fresh) {
                /* another client's image on the panel, changed during the hold:
                 * written at once, only the video's frame waits */
                const std::vector<uint8_t> px(4 * 4 * 4, 77);
                img_client.pixels(img, {}, px.data(), px.size());
                bool image_written = false;
                for (int i = 0; i < 30; i++) {
                    r.pump(5);
                    older = older || holds(r.gpu.graph("panel"), f2);
                    if (FakeGraph *g = r.gpu.graph("panel"))
                        for (const auto &kv : g->shown.buffers)
                            image_written = image_written || (kv.second.f == TexFormat::RGBA8 && kv.second.px == px);
                }
                ok("fresh_ms: during the hold another layer on the target is written at once", image_written);
                r.pump(300);
                ok("fresh_ms: shown again with no newer frame: the older waits, then is written after fresh_ms",
                   parked && !older && holds(r.gpu.graph("panel"), f2));
            }
        }
    }
}

/* Static shown targets idle at 250 ms; active work (time_fps, fade, video
 * frame clock) tightens timeout_ms; status.txt is written on state change and
 * skipped while only ages or periodic counts tick. */
static void idle_cadence_and_status_file()
{
    char tmpl[] = "/tmp/crs-status-XXXXXX";
    const std::string dir = mkdtemp(tmpl) ? tmpl : "/tmp";
    const std::string status_path = dir + "/status.txt";
    Rig r;
    r.sc.status_path = status_path;
    r.sc.fade_ms = 200;
    r.svc.reset();
    r.start();
    int periodic_lines = 0;
    r.svc->slots().console_text = [&periodic_lines](int64_t now_ms) {
        return std::to_string(periodic_lines) + " lines (ramses.Periodic " + std::to_string(periodic_lines) +
               "), the last " + std::to_string((now_ms / 1000) % 2) + " s ago";
    };
    r.svc->slots().console_live_since = [](int64_t) { return 0; };

    cr::Client c("static-app", r.path);
    Events ev;
    ev.wire(c);
    r.clients = {&c};
    r.pump(50);

    cr::LayerOptions lo;
    lo.target = "panel";
    lo.w = 200;
    lo.h = 100;
    cr::EffectOptions eo;
    eo.fs = "#version 100\nprecision mediump float;\nvoid main() { gl_FragColor = vec4(1.0); }\n";
    const uint32_t fx = c.effect(lo, eo);
    r.pump(500);   /* shown and faded in */
    ok("static shown target: does not spin at 30 Hz",
       ev.layer[fx] == "shown" && r.svc->timeout_ms(r.now) == 250);

    /* Advance past 1 s so status.txt is written once, then record inode/mtime. */
    r.pump(1100);
    struct stat st0, st1;
    const bool written0 = stat(status_path.c_str(), &st0) == 0;
    for (int i = 0; i < 6; i++) {
        periodic_lines++;
        r.port.refresh_slots();
        r.pump(1100);
    }
    const bool written1 = stat(status_path.c_str(), &st1) == 0;
    ok("status.txt: not rewritten across seconds while only ages and periodic counts tick",
       written0 && written1 && st0.st_ino == st1.st_ino && st0.st_size == st1.st_size);

    /* Adding a timed effect tightens timeout_ms and changes status.txt. */
    cr::EffectOptions timed = eo;
    timed.time_fps = 30;
    const uint32_t anim = c.effect(lo, timed);
    r.pump(100);
    const int fast_timeout = r.svc->timeout_ms(r.now);
    r.pump(1100);
    struct stat st2;
    const bool written2 = stat(status_path.c_str(), &st2) == 0;
    ok("active time_fps effect tightens timeout_ms and updates status.txt",
       anim != 0 && fast_timeout > 0 && fast_timeout < 250 && written2 && st2.st_ino != st1.st_ino);

    c.drop(anim);
    r.pump(100);
    ok("dropping timed effect returns shown static target to 250 ms cadence", r.svc->timeout_ms(r.now) == 250);

    /* counters.txt: every layer's writes since the start, a dropped layer's
     * kept, rewritten only in a second something was written. */
    const std::string counters_path = dir + "/counters.txt";
    auto counters = [&counters_path]() {
        std::ifstream in(counters_path);
        std::string line;
        std::getline(in, line);
        return line;
    };
    ok("counters.txt: written once nothing was written yet", counters() == "upload: bytes=0 frames=0 holds=0");
    cr::LayerOptions vl;
    vl.target = "map";
    const uint32_t video = c.video(vl, cr::VideoOptions());
    const std::vector<uint8_t> f = atlas(1);
    uint64_t sent = 0;
    for (int k = 0; k < 3; k++) {
        c.frame(video, f.data(), f.size(), 1 + k);
        r.pump(400);
    }
    r.pump(1100);
    unsigned long long bytes = 0, frames = 0, holds = 0;
    const std::string after = counters();
    const bool parsed = std::sscanf(after.c_str(), "upload: bytes=%llu frames=%llu holds=%llu", &bytes, &frames, &holds) == 3;
    sent = frames;
    ok("counters.txt: the video's frames and bytes counted", parsed && frames >= 1 && bytes > 0);
    c.drop(video);
    r.pump(1100);
    struct stat sc0, sc1;
    const bool c0 = stat(counters_path.c_str(), &sc0) == 0;
    r.pump(2200);
    const bool c1 = stat(counters_path.c_str(), &sc1) == 0;
    unsigned long long bytes2 = 0, frames2 = 0, holds2 = 0;
    std::sscanf(counters().c_str(), "upload: bytes=%llu frames=%llu holds=%llu", &bytes2, &frames2, &holds2);
    ok("counters.txt: a dropped layer's writes kept, not rewritten while nothing is written",
       c0 && c1 && sc0.st_ino == sc1.st_ino && frames2 == sent && bytes2 == bytes);

    /* stages.txt: the video's steps in a closed window. */
    r.pump(11000);
    const std::string stages_path = dir + "/stages.txt";
    std::ifstream in(stages_path);
    const std::string stages((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    long long unix_s = 0, window_ms = 0;
    unsigned long long stage_frames = 0;
    ok("stages.txt: a window with the video's frames, its take, tiles, write and stage steps and the flushes",
       std::sscanf(stages.c_str(), "window: unix=%lld ms=%lld frames=%llu", &unix_s, &window_ms, &stage_frames) == 3 &&
           window_ms >= 10000 && stage_frames >= 1 &&
           stages.find("\ntake: n=") != std::string::npos && stages.find("\ntiles: n=") != std::string::npos &&
           stages.find("\nwrite: n=") != std::string::npos && stages.find("\nstage: n=") != std::string::npos &&
           stages.find("\nflush: n=") != std::string::npos);

    r.svc.reset();
    unlink(status_path.c_str());
    unlink(counters_path.c_str());
    unlink(stages_path.c_str());
    rmdir(dir.c_str());
}

int main()
{
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, nullptr, _IONBF, 0);
    Rig r;
    cr::Client a("waze", r.path), b("overlay", r.path);
    Events ea, eb;
    ea.wire(a);
    eb.wire(b);
    r.clients = {&a, &b};
    r.pump(50);
    ok("hello: both clients ready, the backend and targets named",
       ea.ready == 1 && eb.ready == 1 && a.backend == "fake" && a.targets == "map:1088x480,panel:1920x720");


    cr::LayerOptions lo;
    lo.target = "map";
    lo.contend = true;
    const uint32_t map = a.video(lo, cr::VideoOptions());
    r.pump(100);
    ok("a video layer without frames is stalled and asks for nothing",
       ea.layer[map] == "stalled" && r.port.requests == 0 && ea.target["map"] == "idle");
    const std::vector<uint8_t> f1 = atlas(1);
    ok("a frame of the wrong size is refused by the client", !a.frame(map, f1.data(), 100, 1));
    ok("its first frame is taken", a.frame(map, f1.data(), f1.size(), 1));
    r.pump(20);
    ok("the target is requested, the layer waits for it", r.port.requests == 1 && ea.layer[map] == "waiting");
    r.pump(100);
    FakeGraph *g = r.gpu.graph("map");
    std::vector<uint8_t> rounded(f1.size());
    crk::round_levels(rounded.data(), f1.data(), f1.size(), 2);
    bool atlas_shown = false;
    if (g)
        for (const auto &kv : g->shown.buffers)
            atlas_shown = atlas_shown || (kv.second.f == TexFormat::R8 && kv.second.px == rounded);
    ok("granted: shown, with the frame in the scene", ea.layer[map] == "shown" && ea.target["map"] == "shown" &&
                                                         atlas_shown);
    cr::LayerOptions turned = lo;
    turned.rotate = 10;
    turned.sx = 0.75f;
    a.set(map, turned);
    r.pump(20);
    const Layer *video = nullptr;
    for (const Layer *x : r.svc->compositor().layers())
        if (std::string(x->kind()) == "video")
            video = x;
    ok("the C++ client turns a video layer", video && video->params.rotate == 10 && video->params.sx == 0.75f);

    cr::LayerOptions ov;
    ov.target = "map";
    ov.klass = "overlay";
    ov.x = 900;
    ov.y = 400;
    ov.w = 64;
    ov.h = 64;
    cr::ImageOptions io;
    io.w = io.h = 64;
    const uint32_t badge = b.image(ov, io);
    std::vector<uint8_t> px(64 * 64 * 4, 255);
    b.pixels(badge, {}, px.data(), px.size());
    r.pump(100);
    ok("a second client's overlay joins the same scene: shown, no second request",
       eb.layer[badge] == "shown" && r.port.requests == 1 && g && g->visible().size() == 2);

    r.port.steal(r.sc.targets[0]);
    r.pump(20);
    ok("the stock HMI takes the slot: both layers wait, the target names the stock HMI",
       ea.layer[map] == "waiting" && eb.layer[badge] == "waiting" && ea.target["map"] == "waiting" &&
           ea.holder["map"] == "stock");
    a.frame(map, f1.data(), f1.size(), 2);   /* frames keep coming while it waits */
    r.pump(2100);
    ok("the contending video asks again after 2 s and both are shown",
       r.port.requests == 2 && ea.layer[map] == "shown" && eb.layer[badge] == "shown");
    {
        std::vector<uint8_t> f2 = atlas(2), wrong(100);
        const std::vector<uint8_t> want = f2;
        ok("a frame handed over without a copy: a wrong size is refused and left as it was",
           !a.frame(map, &wrong, 3) && wrong.size() == 100);
        ok("a frame handed over: taken, and a buffer of its size comes back",
           a.frame(map, &f2, 3) && f2.size() == want.size());
        r.pump(100);
        std::vector<uint8_t> rounded2(want.size());
        crk::round_levels(rounded2.data(), want.data(), want.size(), 2);
        bool shown2 = false;
        g = r.gpu.graph("map");
        if (g)
            for (const auto &kv : g->shown.buffers)
                shown2 = shown2 || (kv.second.f == TexFormat::R8 && kv.second.px == rounded2);
        ok("and the scene shows it", shown2);
    }

    /* The video's client goes; the overlay keeps the target up. */
    r.clients = {&b};
    {
        cr::Client *pa = new cr::Client("waze2", r.path);
        Events e;
        e.wire(*pa);
        r.clients.push_back(pa);
        r.pump(50);
        cr::LayerOptions l2;
        l2.target = "panel";
        const uint32_t ref = pa->effect(l2, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
        r.pump(100);
        ok("an effect layer on another target is shown", e.layer[ref] == "shown");
        r.clients.pop_back();
        delete pa;
        r.pump(50);
    }
    ok("its client gone: its layer is removed, the panel lingers", r.svc->compositor().layers().size() == 2 &&
                                                                     eb.target["panel"] == "lingering");
    const int releases = r.port.releases;
    a.drop(map);
    r.clients = {&a, &b};
    r.pump(50);
    r.clients = {&b};
    ok("the video dropped: the overlay keeps the map up, no release",
       r.port.releases == releases && eb.target["map"] == "shown");
    b.drop(badge);
    r.pump(1400);
    ok("the last layer gone: the map lingers", eb.target["map"] == "lingering");
    r.pump(200);
    ok("then is released", eb.target["map"] == "idle");
    {
        const SlotInfo *stock = r.port.row(0x100, 0x01000101);
        ok("the stock map, parked behind ours since the take-over, is shown again",
           r.port.taken_over.size() == 1 && stock && stock->map_status == 1 && !r.port.row(0x100, 0x010004f0));
    }
    r.port.free_slot(r.sc.targets[0]);   /* the HMI leaves the map slot */

    /* Errors reach the client. */
    cr::LayerOptions bad;
    bad.target = "nowhere";
    b.effect(bad, cr::EffectOptions{"x", "", 0});
    r.pump(20);
    ok("a layer on an unknown target is refused with a reason",
       !eb.errors.empty() && eb.errors.back().find("unknown target") != std::string::npos);

    /* The service restarts under the client: its layers are made again and
     * its image sent whole. */
    const uint32_t badge2 = b.image(ov, io);
    px.assign(px.size(), 77);
    b.pixels(badge2, {}, px.data(), px.size());
    r.pump(100);
    ok("before the restart: shown", eb.layer[badge2] == "shown");
    r.svc.reset();
    r.pump(100);
    r.start();
    eb.layer.clear();
    r.pump(1500);
    g = r.gpu.graph("map");
    bool resent = false;
    if (g)
        for (const auto &kv : g->shown.buffers)
            resent = resent || (kv.second.f == TexFormat::RGBA8 && kv.second.px[0] == 77);
    ok("after it: the client reconnected, its layer made again and its image sent whole",
       eb.ready >= 2 && eb.layer[badge2] == "shown" && resent);

    /* What a client could send that the clients never do. */
    Raw raw(r.path);
    raw.send("{\"op\":\"hello\",\"app\":\"raw\"}");
    raw.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"x\","
             "\"opacity\":nan}");
    raw.send("{\"op\":\"layer\",\"ref\":2,\"target\":\"panel\",\"kind\":\"effect\",\"fs\":\"x\"}");
    for (int k = 0; k < 40; k++)
        raw.send("{\"op\":\"uniform\",\"ref\":2,\"name\":\"u_" + std::to_string(k) + "\",\"v\":\"1\"}");
    raw.send("{\"op\":\"uniform\",\"ref\":2,\"name\":\"u_x\",\"v\":\"inf\"}");
    r.pump(50);
    const std::string got = raw.events();
    ok("NaN is not a number in range", got.find("opacity must be a number") != std::string::npos);
    ok("a layer's uniform names are limited", got.find("at most 32 uniforms") != std::string::npos);
    ok("a uniform must be finite", got.find("finite numbers") != std::string::npos);

    /* A target waiting on a timer is reported once, not every pass. */
    r.port.grant_ms = 100000;   /* requests go unanswered: the 5 s timeout, then the ladder */
    cr::Client w("waiter", r.path);
    Events ew;
    ew.wire(w);
    r.clients.push_back(&w);
    int target_events = 0;
    w.on_target = [&](const std::string &t, const std::string &, const std::string &, const std::string &) {
        if (t == "map")
            target_events++;
    };
    r.pump(50);
    cr::LayerOptions wl;
    wl.target = "map";
    w.effect(wl, cr::EffectOptions{"#version 100\nvoid main(){gl_FragColor=vec4(1.0);}", "", 0});
    r.pump(5100);
    target_events = 0;
    r.pump(1900);
    ok("waiting for its retry: no repeated target events", target_events == 0);

    /* An image layer the app has not drawn yet is not sent, so it asks for
     * nothing; overlapping updates bigger than the image go whole. */
    cr::LayerOptions il;
    il.target = "panel";
    il.w = 1920;
    il.h = 720;
    cr::Client big("big", r.path);
    Events ebig;
    ebig.wire(big);
    const uint32_t full = big.image(il, cr::ImageOptions());
    r.clients.push_back(&big);
    r.pump(200);
    ok("an image layer never drawn stays stalled", ebig.layer[full] == "stalled");
    /* The whole image is still being written when two updates of 3 MB
     * follow: together they would be a 6.1 MB message, over the service's
     * limit, so they go as the whole image. */
    std::vector<uint8_t> whole(1920 * 720 * 4, 20), rows(1920 * 400 * 4, 50);
    big.pixels(full, {}, whole.data(), whole.size());
    big.pixels(full, {cr::FrameRect{0, 0, 1920, 400}}, rows.data(), rows.size());
    big.pixels(full, {cr::FrameRect{0, 300, 1920, 400}}, rows.data(), rows.size());
    r.pump(300);
    ok("updates outgrowing the image go whole: the client is not disconnected",
       ebig.ready == 1 && ebig.layer[full] == "shown");
    r.clients.pop_back();
    r.clients.pop_back();

    /* Assets, binds, uniform arrays, a turned image, a mesh layer and
     * animations, over the socket. */
    r.port.grant_ms = 50;
    cr::Client dash("dash", r.path);
    Events ed;
    ed.wire(dash);
    r.clients.push_back(&dash);
    r.pump(50);
    cr::AssetOptions ga;
    ga.target = "panel";
    ga.r8 = true;
    ga.w = 64;
    ga.h = 32;
    const uint32_t glyphs = dash.asset(ga);
    std::vector<uint8_t> gpx(64 * 32, 200);
    ok("an asset is taken and its pixels too", glyphs && dash.pixels(glyphs, {}, gpx.data(), gpx.size()));
    cr::LayerOptions tl;
    tl.target = "panel";
    tl.klass = "overlay";
    tl.x = 100;
    tl.y = 100;
    tl.w = 64;
    tl.h = 32;
    const uint32_t label = dash.effect(tl, cr::EffectOptions{"#version 100\nprecision mediump float;\n"
                                                            "uniform sampler2D u_atlas;\nuniform vec4 u_cells[2];\n"
                                                            "uniform float u_time;\nvarying vec2 v_uv;\nvoid main(){"
                                                            "gl_FragColor=texture2D(u_atlas,v_uv)*u_cells[1]*u_time;}",
                                                            "", 0},
                                      true);
    dash.bind(label, "u_atlas", glyphs);
    dash.uniform(label, "u_cells", cr::UniformType::Vec4, {0, 0, 1, 1, 1, 1, 1, 1});
    cr::LayerOptions nl;
    nl.target = "panel";
    nl.klass = "overlay";
    nl.x = 1500;
    nl.y = 100;
    nl.w = nl.h = 32;
    nl.rotate = 45;
    nl.pivot = true;
    nl.px = 16;
    nl.py = 30;
    cr::ImageOptions nio;
    const uint32_t needle = dash.image(nl, nio);
    std::vector<uint8_t> npx(32 * 32 * 4, 128);
    dash.pixels(needle, {}, npx.data(), npx.size());
    cr::AnimationOptions sweep;
    sweep.property = "rotate";
    sweep.keys = "0:0 1000:90 2000:0";
    sweep.loop = true;
    const uint32_t sweep_id = dash.animate(needle, sweep);
    cr::LayerOptions ml;
    ml.target = "panel";
    ml.x = 600;
    ml.y = 200;
    ml.w = 400;
    ml.h = 300;
    cr::MeshOptions mo;
    mo.cz = 6;
    const uint32_t box = dash.mesh(ml, mo);
    cr::PartOptions po;
    po.vs = "#version 100\nattribute vec3 a_position;\nattribute vec3 a_normal;\nuniform mat4 u_mvp;\n"
            "uniform mat4 u_normal;\nvarying vec3 v_n;\nvoid main(){v_n=(u_normal*vec4(a_normal,0.0)).xyz;"
            "gl_Position=u_mvp*vec4(a_position,1.0);}";
    po.fs = "#version 100\nprecision mediump float;\nuniform vec4 u_color;\nvarying vec3 v_n;\n"
            "void main(){gl_FragColor=u_color*max(v_n.z,0.2);}";
    ok("a mesh layer's part and its geometry are taken", box && dash.part(box, 1, po) && dash.geometry(box, 1, cube()));
    cr::Transform tf;
    tf.ry = 30;
    dash.transform(box, 1, tf);
    dash.uniform(box, "u_color", cr::UniformType::Vec4, {1, 0.5f, 0, 1}, 1);
    cr::AnimationOptions spin;
    spin.part = 1;
    spin.property = "rotate";
    spin.keys = "0:0,0,0 4000:0,360,0";
    spin.loop = true;
    dash.animate(box, spin);
    r.pump(300);
    FakeGraph *pg = r.gpu.graph("panel");
    auto check_dash = [&](const char *when) {
        pg = r.gpu.graph("panel");
        const FakeQuad *tq = nullptr, *nq = nullptr;
        const FakePart *part = nullptr;
        const FakeBuffer *ab = nullptr;
        if (pg) {
            for (const auto &kv : pg->shown.quads) {
                if (kv.second.textures.count("u_atlas"))
                    tq = &kv.second;
                if (kv.second.turn.rotate == 45)
                    nq = &kv.second;
            }
            for (const auto &kv : pg->shown.parts)
                part = &kv.second;
            if (tq)
                ab = &pg->shown.buffers.at(tq->textures.at("u_atlas"));
        }
        int clock = 0, sweeps = 0, spins = 0;
        if (pg)
            for (const auto &kv : pg->shown.animations) {
                clock += kv.second.a.uniform == "u_time";
                sweeps += kv.second.a.property == crs::Animated::Rotate && kv.second.a.width == 1;
                spins += kv.second.a.property == crs::Animated::Rotate && kv.second.a.width == 3;
            }
        ok((std::string(when) + ": every layer shown").c_str(),
           ed.layer[label] == "shown" && ed.layer[needle] == "shown" && ed.layer[box] == "shown");
        ok((std::string(when) + ": the effect samples the asset, written whole, with its uniform array").c_str(),
           tq && tq->visible && ab && ab->px == gpx && tq->types.count("u_cells") &&
               tq->uniforms.at("u_cells").size() == 8);
        ok((std::string(when) + ": the image turned about its pivot").c_str(),
           nq && nq->turn.px == 16 && nq->turn.py == 30);
        ok((std::string(when) + ": the part with its geometry, transform and uniform").c_str(),
           part && part->geometry && part->vertices == 24 && part->indices == 36 && part->pose.r[1] == 30 &&
               part->uniforms.count("u_color"));
        ok((std::string(when) + ": u_time, the sweep and the spin played by the renderer").c_str(),
           clock == 1 && sweeps == 1 && spins == 1);
    };
    check_dash("over the socket");
    dash.drop(glyphs);
    r.pump(20);
    ok("an asset a layer samples is not dropped", !ed.errors.empty() && ed.errors.back() == "drop: asset in use");
    dash.stop(needle, sweep_id);
    r.pump(20);
    int sweeping = 0;
    for (const auto &kv : pg->shown.animations)
        sweeping += kv.second.a.width == 1 && kv.second.a.property == crs::Animated::Rotate;
    ok("a stopped animation leaves the scene", sweeping == 0);
    dash.animate(needle, sweep);
    r.pump(20);

    /* The service restarts: everything is made again from the client. */
    r.svc.reset();
    r.pump(100);
    r.start();
    ed.layer.clear();
    r.pump(1500);
    check_dash("after a restart");
    r.clients.pop_back();

    /* What a client could send that the clients never do. */
    Raw rawm(r.path);
    rawm.send("{\"op\":\"hello\",\"app\":\"bad\"}");
    rawm.send("{\"op\":\"layer\",\"ref\":1,\"target\":\"panel\",\"kind\":\"mesh\"}");
    rawm.send("{\"op\":\"part\",\"ref\":1,\"part\":1,\"vs\":\"attribute vec3 a_position;\",\"fs\":\"x\"}");
    const std::string tri(3 * 12, '\0');
    const std::string idx = std::string("\0\0\1\0\2\0", 6);
    rawm.send_message(mesh_body(1, 1, 3, 3, 0, tri.substr(0, 10)));
    rawm.send_message(mesh_body(1, 1, 3, 3, 64, tri + idx));
    rawm.send_message(mesh_body(1, 1, 1000000, 3, 0, tri + idx));
    rawm.send_message(mesh_body(1, 1, 3, 4, 0, tri + idx + std::string(2, '\0')));
    rawm.send_message(mesh_body(1, 1, 3, 3, 0, tri + std::string("\0\0\1\0\7\0", 6)));
    std::string nan = tri;
    const uint32_t qnan = 0x7fc00000;
    std::memcpy(&nan[4], &qnan, 4);
    rawm.send_message(mesh_body(1, 1, 3, 3, 0, nan + idx));
    rawm.send_message(cr::encode(cr::kMesh, "abc"));
    rawm.send_message(mesh_body(9, 1, 3, 3, 0, tri + idx));
    rawm.send_message(mesh_body(1, 1, 3, 3, 0, tri + idx));
    rawm.send_message(mesh_body(1, 1, 3, 3, 0, tri + idx));
    rawm.send("{\"op\":\"animate\",\"ref\":1,\"anim\":1,\"part\":1,\"property\":\"rotate\",\"keys\":\"5:1 2:1\"}");
    rawm.send("{\"op\":\"animate\",\"ref\":1,\"anim\":1,\"part\":1,\"property\":\"rotate\",\"keys\":\"0:1,2\"}");
    rawm.send("{\"op\":\"uniform\",\"ref\":1,\"part\":1,\"name\":\"u_m\",\"type\":\"mat4\",\"v\":\"1 2 3\"}");
    rawm.send("{\"op\":\"asset\",\"ref\":2,\"target\":\"panel\",\"w\":4096,\"h\":4}");
    rawm.send("{\"op\":\"asset\",\"ref\":3,\"target\":\"panel\",\"format\":\"etc2rgba\",\"w\":250,\"h\":280}");
    rawm.send("{\"op\":\"asset\",\"ref\":4,\"target\":\"panel\",\"format\":\"etc2rgba\",\"w\":8,\"h\":8}");
    {
        const std::string blk(16, '\x55');
        rawm.send_message(cr::frame_head(4, 1, {cr::FrameRect{0, 0, 4, 4}}, blk.size()) + blk);
        const std::string four(64, '\x55');
        rawm.send_message(cr::frame_head(4, 2, {}, four.size()) + four);
        rawm.send("{\"op\":\"asset\",\"ref\":5,\"target\":\"panel\",\"format\":\"etc2rgb\",\"w\":8,\"h\":8}");
        const std::string rgb(32, '\x55');
        rawm.send_message(cr::frame_head(5, 1, {}, rgb.size()) + rgb);
    }
    rawm.send("{\"op\":\"status\"}");
    r.pump(100);
    const std::string said = rawm.events();
    ok("a short mesh message is refused", said.find("this mesh is") != std::string::npos);
    ok("unknown mask bits are refused", said.find("mask bits") != std::string::npos);
    ok("too many vertices are refused", said.find("1 to 65535 vertices") != std::string::npos);
    ok("indices that are not whole triangles are refused", said.find("whole triangles") != std::string::npos);
    ok("an index past the vertices is refused", said.find("past its vertices") != std::string::npos);
    ok("a value that is not finite is refused", said.find("must be finite") != std::string::npos);
    ok("a header too short is refused", said.find("header is 17 bytes") != std::string::npos);
    ok("geometry for no layer is refused", said.find("no such layer") != std::string::npos);
    ok("a part's geometry replaced within a second is refused", said.find("once a second") != std::string::npos);
    ok("keys out of order or of the wrong width are refused",
       said.find("keys are t:v") != std::string::npos && said.find("3 values") != std::string::npos);
    ok("a uniform of part elements is refused", said.find("whole elements") != std::string::npos);
    ok("an asset too big is refused", said.find("w must be a number from 1 to 2048") != std::string::npos);
    ok("an etc2rgba asset not of 4x4 blocks is refused", said.find("multiples of 4") != std::string::npos);
    ok("its frames have no rects", said.find("sent whole, with no rects") != std::string::npos);
    ok("whole, it is taken, and status names it",
       said.find("sent once") == std::string::npos && said.find("etc2rgba 8x8") != std::string::npos);
    ok("an etc2rgb asset is taken whole at 8 bytes a block",
       said.find("etc2rgb 8x8") != std::string::npos && said.find("a whole asset is") == std::string::npos);
    ok("and the service still answers", said.find("\"ev\":\"status\"") != std::string::npos);
    {
        Rig r8;
        r8.sc.backend = "id8";
        r8.svc.reset();
        r8.start();
        Raw raw8(r8.path);
        raw8.send("{\"op\":\"hello\",\"app\":\"etc2\"}");
        raw8.send("{\"op\":\"asset\",\"ref\":1,\"target\":\"panel\",\"format\":\"etc2rgba\",\"w\":8,\"h\":8}");
        r8.pump(50);
        const std::string said8 = raw8.events();
        ok("iDrive 8 takes etc2rgba too", said8.find("\"ev\":\"error\"") == std::string::npos);
    }

    {
        /* The shared cap, steered by the governor, reaches every client. */
        Rig lr(6000 * 1024);
        cr::Client c("budget", lr.path);
        int budgets = 0;
        unsigned cap = 0;
        std::string why, status;
        c.on_budget = [&](unsigned kb, unsigned, const std::string &reason) {
            budgets++;
            cap = kb;
            why = reason;
        };
        c.on_status = [&](const std::string &t) { status = t; };
        lr.clients = {&c};
        lr.pump(50);
        ok("nothing barred: the status shows the configured ceiling",
           lr.svc->server().status_text(lr.now).find("upload: cap 6000 KB/s (ceiling 6000, floor 2000)") !=
               std::string::npos);
        lr.svc->compositor().governor().activity(lr.now);   /* evidence counts while writes go */
        lr.svc->compositor().governor().evidence(Evidence::Removal, lr.now);
        lr.pump(50);
        c.request_status();
        lr.pump(50);
        ok("the C++ client hears the cap at hello and when the governor lowers it, and gets the status",
           budgets == 2 && cap == 5500 && why.find("1 x scene removed") != std::string::npos &&
               status.find("upload: cap 5500 KB/s") != std::string::npos);
        ok("the status shows the run's ceiling once a removal barred a level",
           status.find("upload: cap 5500 KB/s (ceiling 5500, configured 6000, floor 2000)") !=
               std::string::npos);
    }

    {
        /* The remembered ceiling: the run starts there, the status shows it,
         * a removal lowers it and the 30 s before go to the log. */
        char tmpl[] = "/tmp/crs-ceiling.XXXXXX";
        const std::string dir = mkdtemp(tmpl) ? tmpl : "/tmp";
        const std::string file = dir + "/upload-ceiling";
        { std::ofstream(file) << "ceiling_kb 5000\nclean_runs 1\n"; }
        Rig lr(6000 * 1024);
        lr.sc.ceiling.path = file;
        lr.svc.reset();
        lr.start();
        lr.pump(50);
        const std::string st = lr.svc->server().status_text(lr.now);
        ok("a remembered 5000 under a configured 6000: the run starts at it, the status says so",
           lr.svc->compositor().governor().cap() == 5000u * 1024 &&
               st.find("upload: cap 5000 KB/s (ceiling 5000, configured 6000, floor 2000): remembered ceiling\n"
                       "upload ceiling: 5000 KB/s remembered, 1 of 3 clean runs before a probe\n") != std::string::npos);
        lr.pump(2000);
        uint64_t seq = 0;
        std::vector<std::string> lines;
        cld::log_lines_since(&seq, &lines);
        lr.svc->compositor().governor().activity(lr.now);
        lr.svc->compositor().governor().evidence(Evidence::Removal, lr.now);
        lr.svc->slots().on_evidence(Evidence::Removal, "map: taken: fetch removed", lr.now);
        lr.pump(1100);
        lines.clear();
        cld::log_lines_since(&seq, &lines);
        bool trace = false;
        for (const std::string &l : lines)
            trace = trace || l.find("upload: the ") != std::string::npos;
        std::ifstream in(file);
        std::string first;
        std::getline(in, first);
        ok("a removal at 5000: the 30 s before logged, 4500 remembered", trace && first == "ceiling_kb 4500");
        const uint64_t cap = lr.svc->compositor().governor().cap();
        lines.clear();
        cld::log_lines_since(&seq, &lines);
        lr.svc->slots().on_display_gone(lr.now);
        lines.clear();
        cld::log_lines_since(&seq, &lines);
        int traces = 0;
        for (const std::string &l : lines)
            traces += l.find("upload: the ") != std::string::npos && l.find(" s before, oldest first:") != std::string::npos;
        lr.pump(1100);
        std::ifstream in2(file);
        std::string first2;
        std::getline(in2, first2);
        ok("the display service gone with a target shown: the 30 s before logged once, the cap and the ceiling kept",
           traces == 1 && lr.svc->compositor().governor().cap() == cap && first2 == "ceiling_kb 4500");
        lr.svc.reset();
        if (std::system(("rm -rf " + dir).c_str()) != 0)
            std::printf("cleanup failed\n");
    }

    {
        /* The display service gone with a target shown, heartbeat replies
         * silent just before while writes went, and away 2 min: the link
         * lost, a removal at the cap, remembered; the head unit asleep
         * while it waits: not counted. */
        char tmpl[] = "/tmp/crs-ceiling.XXXXXX";
        const std::string dir = mkdtemp(tmpl) ? tmpl : "/tmp";
        const std::string file = dir + "/upload-ceiling";
        { std::ofstream(file) << "ceiling_kb 5000\nclean_runs 1\n"; }
        Rig lr(5500 * 1024);
        lr.sc.ceiling.path = file;
        lr.svc.reset();
        lr.start();
        lr.pump(2000);
        Governor &gov = lr.svc->compositor().governor();
        cr::Client c("map", lr.path);
        lr.clients = {&c};
        lr.pump(50);
        cr::LayerOptions lo;
        lo.target = "map";
        const uint32_t map = show_map(lr, c, lo);
        auto disconnect = [&](int seq) {
            const auto frame = atlas(seq);
            c.frame(map, frame.data(), frame.size(), seq);
            lr.pump(200);
            lr.svc->heartbeat(true, lr.now);
            /* The two #395 withdrawals followed silence by 820 and 671 ms. */
            lr.pump(seq == 2 ? 820 : 671, 1);
            lr.port.watchdog();
            lr.port.set_up(false);
            ok("loss during active upload is pending", gov.lost_level() == gov.cap());
        };
        disconnect(2);
        lr.pump(60000);
        std::string first;
        std::ifstream in(file);
        std::getline(in, first);
        const bool waited = gov.cap() == 5000u * 1024 && first == "ceiling_kb 5000";
        lr.pump(61000);
        std::ifstream in2(file);
        std::getline(in2, first);
        ok("the display link lost at 5000: not counted for 2 min, then the cap 4500 and 4500 remembered",
           waited && gov.cap() == 4500u * 1024 && gov.ceiling() == 4500u * 1024 && first == "ceiling_kb 4500");
        int64_t boot = 1000000;
        lr.svc->server().boot_clock = [&] { return boot + lr.now; };
        lr.port.set_up(true);
        lr.pump(2000);
        disconnect(3);
        lr.pump(40000);
        boot += 4 * 3600 * 1000;
        lr.pump(180000);
        std::ifstream in3(file);
        std::getline(in3, first);
        ok("the head unit asleep while the display is away: not counted",
           gov.cap() == 4500u * 1024 && first == "ceiling_kb 4500");
        lr.svc.reset();
        if (std::system(("rm -rf " + dir).c_str()) != 0)
            std::printf("cleanup failed\n");
    }

    std::string text = r.svc->server().status_text(r.now);
    ok("the status names the targets and the layers",
       text.find("target map") != std::string::npos && text.find("image of overlay") != std::string::npos);
    take_over_and_fall_back();
    guide_hold();
    guide_hold_choice();
    layer_remember();
    hud_yield_choice();
    hud_slot_revoked_live();
    hud_auto_move();
    for (HudRun run : {HudRun::Morning, HudRun::Restart, HudRun::SwitchOff, HudRun::Recovered, HudRun::Suspended})
        hud_link_loss(run);
    link_loss_controls();
    display_drops();
    loss_guard();
    loss_guard_hud_move();
    shader_pacing();
    repeats();
    fresh_frames();
    fresh_frames_give_way();
    hidden_host_across_targets();
    framing();
    scene_files();
    scene_sequence_ticks();
    layers_and_hosting();
    hosting_from_layers();
    hosting_from_layers_more();
    holding_into();
    preload();
    others_fps();
    render_state_and_samplers();
    canvases_over_socket();
    canvases_to_an_older_service();
    motion_over_socket();
    extra_attributes();
    instance_arrays();
    canvas_passes();
    scene_lease();
    scene_lease_quiet();
    scene_keep();
    hud_handoff_with_scene();
    hud_scene_over_popup();
    hud_turn_beside_shown_scene();
    lease_after_stall();
    lease_slow_pass();
    heartbeat_after_stall();
    heartbeat_hold();
    geo16_records();
    lease_hold_refuses_pixels();
    refused_part_leaves_nothing();
    cover_ref_reused();
    canvas_samples_side();
    shared_canvases_owner_gone();
    legacy_geometry_aggregate();
    part_set_replay();
    uniform_count();
    frame_guard_pace_refused();
    frame_guard_pace_mixed();
    frame_guard_once_canvases();
    frame_guard_over_socket();
    frame_guard_off_screen();
    animations_after_a_reconnect();
    values_over_socket();
    text_helper();
    text_held();
    over_band();
    idle_cadence_and_status_file();
    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    return failures ? 1 : 0;
}
