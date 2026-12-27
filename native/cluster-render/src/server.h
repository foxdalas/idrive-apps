/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The service's socket: any number of clients (apps, native producers), each
 * owning the layers it makes, which go when it disconnects (PROTOCOL.md).
 *
 * A client names its layers with its own refs; the service tells it each
 * layer's state (shown, waiting and why, suspended, stalled, hidden, error)
 * and each target's (slots.h) whenever they change. Frames are taken as
 * they arrive and each replaces the layer's frame not yet written, so a
 * producer faster than the display skips ahead; a client that stops
 * reading its events is disconnected rather than buffered without bound. */
#ifndef CRS_SERVER_H
#define CRS_SERVER_H

#include <poll.h>

#include <functional>
#include <deque>
#include <algorithm>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "cluster_render/protocol.h"
#include "compositor.h"
#include "loss_guard.h"
#include "recv_buffer.h"
#include "slots.h"

namespace crs {

class Server {
public:
    static const size_t kMaxClients = 16;
    static const size_t kMaxOutput = 1 << 20;

    Server(Compositor *comp, SlotManager *slots, const std::string &backend);
    ~Server();

    /* The systemd-passed socket (fd 3) if there is one, else path. */
    bool listen(const std::string &path, unsigned mode, const std::string &group, std::string *err);

    /* Appends the listening socket and every client to fds (POLLOUT where
     * output waits); handle() takes the same entries back from first on. */
    void poll_fds(std::vector<pollfd> *fds) const;
    void handle(const std::vector<pollfd> &fds, size_t first, int64_t now_ms);
    /* The clock now_ms comes from, read again within a pass (read_ms()).
     * Unset: a pass takes no time. */
    std::function<int64_t()> clock;
    /* Sends what changed since the last call. */
    void report(int64_t now_ms);

    size_t clients() const { return clients_.size(); }
    /* Closes every client with anything on target (Compositor::uses), or
     * with nothing at all after its hello: the target moved to its alternate
     * slot and size (SlotManager::on_retarget), and the client connects
     * again with the new size in its hello. */
    void close_clients_on(int target);
    std::string status_text(int64_t now_ms) const;
    /* Stable state signature of status_text() (no ticking ages or routine
     * periodic counts), used to avoid rewriting status.txt when unchanged. */
    std::string status_key(int64_t now_ms) const;
    uint64_t status_generation() const { return status_gen_ + guard_.generation(); }
    /* Where the scene files clients name may come from (scene_file.h). */
    void set_scene_files(const SceneFiles &where) { scene_files_ = where; }
    /* The drop-ins' lines for the status (ServiceConfig::drop_ins). */
    void set_drop_ins(const std::vector<std::string> &lines)
    {
        drop_ins_ = lines;
        status_gen_++;
    }
    /* The remembered ceiling's line for the status (CeilingMemory). */
    std::function<std::string()> ceiling_text;

    /* The loss guard (loss_guard.h, README.md "Loss guard"). */
    void set_loss_guard(const LossGuardConfig &cfg) { guard_ = LossGuard(cfg); }
    /* The display service going away or coming back (SlotManager::on_display). */
    void on_display(bool up, int64_t now_ms);
    /* Lets the next app in while the apps come back one at a time; after
     * the slot manager's tick. */
    void tick(int64_t now_ms);
    /* Milliseconds until tick() has work; -1: none. */
    int64_t wake_in_ms(int64_t now_ms) const;
    /* A layer of the client owner that waited for its shaders' turn is on
     * target now (Compositor::on_admitted). */
    void admitted(uint64_t owner, int target, int64_t now_ms);
    /* CLOCK_BOOTTIME in ms (-1: none); host tests set their own. */
    std::function<int64_t()> boot_clock;

private:
    struct Client {
        int fd = -1;
        uint64_t id = 0;
        std::string app;
        int64_t hud_alive_ms = -1;  // bounded lifetime for G65 layers, including static images
        bool hud_moving = false, hud_split = false;
        bool hud_test = false;   /* hud_test=1: its speed-cover test runs (layer.h) */
        int64_t hud_test_ms = -1;   /* its last hello or hud_alive with hud_test=1 */
        uint32_t hud_test_ref = 0;  /* the admitted cover's ref: the only layer expire_cover removes */
        /* silent for kHudAliveMs: nothing of it is drawn, its layers and
         * the display's slot are kept until kHudHoldMs (expire_hud) */
        bool hud_held = false;
        int64_t hud_deadline() const
        {
            return hud_alive_ms + (hud_held ? kHudHoldMs : !hud_moving ? kHudAliveMs : scene_lease ? kSceneLeaseMs : 500);
        }
        /* The lease of its 3D composites (PROTOCOL.md "3D lease"): renewed
         * by hud_alive and scene_refresh; lapsed, they are hidden
         * (scene_held) and their updates refused (scene_keep: taken) until a scene_refresh
         * of the epoch the scene_expired event gave. */
        int64_t scene_ms = -1;
        uint32_t scene_epoch = 0;
        bool scene_held = false;
        /* the deadline that passed with nothing to hide: no timer for it
         * until a renewal moves the deadline (a composite made meanwhile
         * is hidden as it comes, expire_scene() after each read) */
        int64_t scene_quiet_at = -1;
        bool scene_lease = false;   /* its hello has scene_lease=1 */
        /* its hello has scene_keep=1 too: while the lease is held its
         * composites stay hidden and take their updates */
        bool scene_keep = false;
        bool scene_refuses() const { return scene_held && !scene_keep; }
        /* When the composites made with scene_long go too, unless the lapse
         * is answered before (-1: gone, or none to go). Set at the lapse;
         * a heartbeat does not move it. */
        int64_t scene_long_until = -1;
        std::map<uint32_t, bool> scene_visible;   /* ref -> the visible the client set, while held */
        int64_t scene_deadline() const { return std::max(hud_alive_ms, scene_ms) + kSceneLeaseMs; }
        /* The test flag, renewed within kHudTestLeaseMs, on a live heartbeat. */
        bool hud_test_live(int64_t now_ms) const
        {
            return hud_test && hud_test_ms >= 0 && now_ms - hud_test_ms < kHudTestLeaseMs && hud_alive_ms >= 0 &&
                   !parked && !closing && !hud_held && now_ms < hud_deadline();
        }
        std::string hud_state;
        std::string hud_inputs;
        int64_t hud_input_ms = -1;
        int64_t hud_trace_ms = -1;
        int64_t hud_curve_ms = -1;
        int64_t hud_geo_ms = -1;
        int64_t hud_log_ms = -1;
        unsigned hud_refused = 0;   /* its refusals logged */
        RecvBuffer in;
        std::string out;
        size_t out_off = 0;
        std::map<uint32_t, uint32_t> refs;            /* the client's ref -> layer or scene content id */
        std::map<uint32_t, uint32_t> assets;          /* the client's ref -> asset id */
        struct LayerSent {
            bool valid = false;
            LayerState state = LayerState::Hidden;
            std::string reason;
        };
        struct TargetSent {
            bool valid = false;
            TargetState state = TargetState::Idle;
            Holder holder = Holder::None;
            Rendering rendering = Rendering::None;
            int64_t retry_ms = -1;
            std::string reason;
            std::string hud_wait;
            bool hud_over = false;
        };
        std::map<uint32_t, LayerSent> layer_sent;       /* by ref: the state last sent */
        std::vector<TargetSent> target_sent;            /* by target index: the status last sent */
        std::map<std::string, std::string> host_sent;   /* by hosted target: its host event last sent */
        uint64_t host_gen = 0;                          /* the Server's hosts_gen_ it was compared with */
        std::map<std::string, std::string> hosting_sent;   /* by target: its last hosting event (its host from layers) */
        std::map<uint32_t, std::string> frame_error;  /* by ref: the last frame error sent */
        bool budget_sent_valid = false;
        std::map<int, uint64_t> frame_cap_sent;   /* target -> its frame guard's generation sent */
        uint64_t budget_cap_sent = 0;
        std::string budget_reason_sent;
        uint32_t fps_cap_sent = 0;   /* the fps of its last fps_cap event; 0: none or none sent */
        bool closing = false;
        /* Its first op other than status came (the hello, or anything
         * else from a client that sends none). */
        bool greeted = false;
        /* Its app waits its turn or is quarantined (the loss guard): its
         * hello is not answered and everything it sends is dropped. */
        bool parked = false;
        /* By target: when it last made or showed something there. */
        std::map<int, int64_t> events;
        /* Descriptors it passed, not taken by an op yet (oldest first). */
        std::deque<int> fds;
        /* By video layer ref: its shared frames (PROTOCOL.md "Shared frames"). */
        struct Shm {
            std::shared_ptr<uint8_t> map;
            size_t slot_bytes = 0;
            unsigned slots = 0;
            uint64_t frames = 0;   /* taken from it */
        };
        std::map<uint32_t, Shm> shm;
    };
    /* A shared frame buffer for video layer ref, from the oldest descriptor
     * c passed ("shm"); and its slot k as the layer's next frame ("slot" or S). */
    void op_shm(Client &c, uint32_t ref, Layer *l, const cr::Json &j);
    void op_slot(Client &c, uint32_t ref, Layer *l, const cr::Json &j, int64_t now_ms);
    void on_slot(Client &c, const char *body, size_t n, int64_t now_ms);
    void handle_slot(Client &c, uint32_t ref, Layer *l, unsigned k, int64_t now_ms);

    void accept_client(int64_t now_ms);
    void expire_hud(Client &c, int64_t now_ms, bool release);
    /* The speed-test cover (layer.h kHudTestCover) lives only while its client
     * keeps saying hud_test=1, at least every kHudTestLeaseMs, and its HUD
     * heartbeat holds: otherwise it is removed at once. */
    void expire_cover(Client &c, int64_t now_ms);
    static const int64_t kHudAliveMs = 2500, kHudHoldMs = 5000;
    /* The G65's watchdog empties its driving scene after 1200 ms without data. */
    static const int64_t kSceneLeaseMs = 1200;
    /* scene_long composites from the last renewal: below kHudAliveMs. */
    static const int64_t kSceneLongMs = 2400;
    static const unsigned kHudRefusedLines = 20;
    void log_refused(Client &c, const std::string &op, uint32_t ref, const std::string &why);
    bool binds_canvas(const Client &c, const cr::Json &j) const;
    /* When the message at hand is read: the pass's now_ms plus what the
     * pass has taken so far. A pass that compiles a scene's shaders takes
     * longer than the 3D lease; a renewal it reads at its end is not as old
     * as its start. */
    int64_t read_ms() const { return pass_ms_ + (clock ? std::max<int64_t>(0, clock() - pass_clock_) : 0); }
    int64_t pass_ms_ = 0, pass_clock_ = 0;
    /* Hides a G65 HUD client's 3D composites once their lease lapses. */
    void expire_scene(Client &c, int64_t now_ms);
    /* scene_keep: whatever a held client's messages made visible goes
     * hidden again before anything is drawn; what it asked for is kept for
     * the refresh. */
    void hold_scene(Client &c);
    /* The client's layer is one of its 3D composites (Compositor::composite_3d()). */
    bool composite_3d(const Client &c, uint32_t id) const;
    /* The refusal an update gets while the 3D lease is held. */
    std::string scene_stale_text(const Client &c) const;
    /* A new part's count, visible and order, checked before the part is
     * made (instances: its look's), as part_set() would refuse them: a
     * part op refused for them leaves no part. */
    static bool draw_fields(const cr::Json &j, uint32_t instances, std::string *err);
    /* scene_refresh: renews the lease, or with the epoch given shows what
     * it hid again. */
    void op_scene_refresh(Client &c, const cr::Json &j);
    /* Refused while the lease is held; true, with the error sent, when so. */
    bool scene_stale(Client &c, const std::string &op, uint32_t ref);
    /* A part_set refused: the error carries the part, the update's seq
     * and the part's drawn state as held, so the client keeps for a
     * reconnect only what was taken (PROTOCOL.md "Instance data"). */
    void part_set_error(Client &c, uint32_t ref, Layer *l, uint32_t part, const cr::Json &j, const std::string &why);
    void read_client(Client &c, int64_t now_ms);
    void write_client(Client &c);
    void drop_client(size_t i);
    void on_json(Client &c, const std::string &body, int64_t now_ms);
    void on_frame(Client &c, const char *body, size_t n, int64_t now_ms);
    void on_mesh(Client &c, const char *body, size_t n, int64_t now_ms);
    void send(Client &c, const std::string &json);
    void error(Client &c, const std::string &op, uint32_t ref, const std::string &why);
    /* With the edit line it is about. */
    void error(Client &c, const std::string &op, uint32_t ref, const std::string &why, const std::string &line);
    /* A layer of c waiting for the scene file on its target ("scene"): the
     * scene's ref when it is c's, else its client's app. */
    std::string scene_reason(const Client &c, uint32_t layer) const;
    uint32_t required_ref(Client &c, const char *op, const cr::Json &j, bool fresh);
    int draw_target(Client &c, const char *op, uint32_t ref, const cr::Json &j);
    void op_layer(Client &c, const cr::Json &j, int64_t now_ms);
    void op_asset(Client &c, const cr::Json &j, int64_t now_ms);
    void op_canvas(Client &c, const cr::Json &j, int64_t now_ms);
    void op_value(Client &c, const cr::Json &j);
    void op_font(Client &c, const cr::Json &j);
    /* A layer in a canvas with a depth-stencil buffer may test the stencil. */
    bool stencil_ok(const LayerParams &p) const;
    /* A scene file on a target (PROTOCOL.md "Scene files"), and its edits. */
    void op_scene(Client &c, const cr::Json &j, int64_t now_ms);
    void op_cutout(Client &c, const cr::Json &j);
    void op_edit(Client &c, uint32_t ref, const cr::Json &j);
    /* The scene ref, or with into the client's layers there, hosts a target
     * (PROTOCOL.md "host", "Hosting from layers"). */
    void op_host(Client &c, uint32_t ref, const cr::Json &j);
    void op_unhost(Client &c, uint32_t ref, const cr::Json &j);
    /* For the status and the log: owner's host from layers of target
     * hosted, and whether it is live or why not. */
    std::string layer_host_text(int hosted, uint64_t owner) const;
public:
    /* A host's layout: <owner>/<name> (PROTOCOL.md "host"). */
    static bool valid_layout(const std::string &s);
private:
    /* set, uniform, bind, part, transform, animate and stop. */
    void op_on_layer(Client &c, const std::string &op, uint32_t ref, Layer *l, const cr::Json &j);
    /* A part's visible and count (PROTOCOL.md "Instance data"), from a part
     * or part_set message; false with *err. */
    bool part_set(Client &c, Layer *l, uint32_t part, const cr::Json &j, std::string *err);
    void op_uniform(Client &c, uint32_t ref, Layer *l, uint32_t part, const cr::Json &j);
    bool apply(Layer *l, const cr::Json &j, std::string *err);
    /* The loss guard's name for c's app: its hello's, "?" for none. */
    static std::string app_key(const Client &c) { return c.app.empty() ? std::string("?") : c.app; }
    /* The targets c draws on: a visible layer or scene content there. */
    std::vector<int> targets_drawn(const Client &c) const;
    /* c made or showed something on target now. */
    void note(Client &c, int target, int64_t now_ms);
    /* At c's first op: parks it while its app waits its turn or is
     * quarantined; true when it did. */
    bool park_if_held(Client &c);
    /* Every client of app closes; it reconnects and makes everything again. */
    void close_app(const std::string &app);
    /* Starts letting the apps back one at a time. */
    void stagger(int64_t now_ms);
    void end_stagger();
    /* The app let in last is back with its content on the display; the
     * latest mapping of its targets since the display service came back
     * raised into *last_mapping. */
    bool turn_ready(int64_t *last_mapping) const;
    /* Every quarantine in released ends and every app is let back at once
     * (an ignition cycle). */
    void let_all_back(const std::vector<std::string> &released);
    /* The head unit slept since the last call (CLOCK_BOOTTIME went on, the
     * loop's clock did not): events before it are not counted, and a sleep
     * of ignition_ms or more is an ignition cycle. */
    bool slept(int64_t now_ms);
    /* The app name of the client with this id; "?" for none. */
    std::string app_of(uint64_t id) const;
    std::string format_status(int64_t now_ms, bool live) const;

    Compositor *comp_;
    SlotManager *slots_;
    std::string backend_;
    SceneFiles scene_files_;
    std::vector<std::string> drop_ins_;
    int listen_fd_ = -1;
    bool own_path_ = false;
    std::string path_;
    std::vector<Client> clients_;
    uint64_t next_client_ = 1;
    /* The host events as of the compositor's host_serial(); hosts_gen_
     * counts each time they were made again (report()). */
    std::map<std::string, std::string> hosts_;
    uint64_t hosts_serial_ = 0, hosts_gen_ = 0;
    /* The others_fps requests as last logged (report()). */
    std::vector<Compositor::FpsRequest> fps_requests_last_;
    std::string fps_requests_;
    uint64_t status_gen_ = 0;

    LossGuard guard_;
    /* When the display service went away (the loop's clock and
     * CLOCK_BOOTTIME, which counts a suspend), and when it came back last;
     * -1: not since the start. */
    int64_t gone_ms_ = -1, gone_boot_ms_ = -1, back_ms_ = -1;
    /* The last tick() on both clocks. */
    int64_t tick_ms_ = -1, tick_boot_ms_ = -1;
    /* When the head unit last woke from a suspend; -1: not since the start. */
    int64_t woke_ms_ = -1;
    /* The apps let back one at a time: those still waiting, in order, the
     * one let in last and when, and those let in. */
    bool staggering_ = false;
    std::deque<std::string> turns_;
    std::string turn_;
    int64_t turn_ms_ = -1;
    int64_t turn_ready_ms_ = -1;   /* since when its content has been on the display; -1: not */
    std::vector<std::string> let_in_;
    std::vector<std::string> unsettled_;   /* let in when their turn's cap ran out, not settled */
};

}  // namespace crs

#endif
