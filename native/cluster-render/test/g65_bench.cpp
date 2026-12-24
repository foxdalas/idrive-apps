/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The service's own cost under the G65 HUD's load, on the host: a trace of
 * what the app wrote to the socket during a drive (tools/g65_trace.js: the
 * 3D road scene fed a Traffic030 sample every 100 ms, the heartbeat, the
 * lease renewals, the turn card and the lane row) is replayed into the
 * whole service (service.h) over its socket, on a simulated clock and with
 * the fake display backends (fake_graph.h, fake_port.h; the guarded HUD of
 * 030, as host_service has it with CR_TEST_HIGH3).
 *
 *   g65_bench TRACE [--runs N] [--from MS] [--rest MS] [--log]
 *
 * The loop is the unit's (main.cpp): poll, the display's reports, then
 * Service::after_poll(); it sleeps what Service::timeout_ms() says or until
 * the trace's next write, so the wake-ups are the service's own. Counted
 * from --from on (10000: past the scene's making), a second of the trace:
 *
 *   cpu       thread CPU time in the service (timeout_ms, poll_fds,
 *             after_poll), the least of the runs
 *   wakes     passes of the loop
 *   allocs    heap allocations made in the service, and their bytes
 *   flushes   scene flushes that went, and the calls into the renderer
 *             behind them: uniforms set, shared values set, animations
 *             made, canvas redraws, bytes written
 *   canvases  what the display's GPU draws in the HUD's canvases, as an
 *             area (each draw its w x h x samples and its copy's w x h, the
 *             frame guard's proxy): counted from the renderer's own state
 *             (a canvas whose passes are not render-once and enabled, every
 *             frame at 60; the others, their redraws), and beside it what
 *             the frame guard counted, a sample a second. --rest sets
 *             canvas_rest_ms (0: canvases never rest)
 *
 * The fake renderer keeps what it is given in maps, so part of the CPU and
 * of the allocations is its own; its flush here copies nothing (the test
 * one copies every buffer). What the RAMSES client and the display's GPU
 * cost is not in these numbers. */
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>
#include <string>
#include <vector>

#include "../src/service.h"
#include "fake_graph.h"
#include "fake_port.h"
#include "log.h"

using namespace crs;

namespace {

bool g_counting = false;
uint64_t g_allocs = 0, g_alloc_bytes = 0;

void *counted(size_t n)
{
    if (g_counting) {
        g_allocs++;
        g_alloc_bytes += n;
    }
    void *p = std::malloc(n ? n : 1);
    if (!p)
        throw std::bad_alloc();
    return p;
}

}  // namespace

void *operator new(size_t n) { return counted(n); }
void *operator new[](size_t n) { return counted(n); }
void operator delete(void *p) noexcept { std::free(p); }
void operator delete[](void *p) noexcept { std::free(p); }
void operator delete(void *p, size_t) noexcept { std::free(p); }
void operator delete[](void *p, size_t) noexcept { std::free(p); }

namespace {

struct Calls {
    uint64_t flushes = 0, uniforms = 0, values = 0, animations = 0, redraws = 0, draws = 0, written = 0;
    uint64_t redrawn_px = 0;   /* what the redraws drew: each its canvas's area and its copy's */
    Calls operator-(const Calls &o) const
    {
        Calls d;
        d.flushes = flushes - o.flushes;
        d.uniforms = uniforms - o.uniforms;
        d.values = values - o.values;
        d.animations = animations - o.animations;
        d.redraws = redraws - o.redraws;
        d.draws = draws - o.draws;
        d.written = written - o.written;
        d.redrawn_px = redrawn_px - o.redrawn_px;
        return d;
    }
};

/* The test renderer, its flush counting only. */
class BenchGraph : public FakeGraph {
public:
    explicit BenchGraph(Calls *n) : n_(n) {}
    bool flush(uint64_t tag) override
    {
        make_animations();
        n_->written += written;
        flushed_bytes += written;
        shown_writes = writes;
        flushes++;
        n_->flushes++;
        last_tag = tag;
        written = 0;
        return true;
    }
    bool uniform(int quad, const char *name, const float *v, int n) override
    {
        n_->uniforms++;
        return FakeGraph::uniform(quad, name, v, n);
    }
    bool uniform_array(int quad, const char *name, UniformType t, const float *v, uint32_t elements) override
    {
        n_->uniforms++;
        return FakeGraph::uniform_array(quad, name, t, v, elements);
    }
    bool set_value(int value, const float *v) override
    {
        n_->values++;
        return FakeGraph::set_value(value, v);
    }
    int animate(int node, const Animation &a) override
    {
        n_->animations++;
        return FakeGraph::animate(node, a);
    }
    int replace(int anim, int node, const Animation &a, std::function<void()> restore) override
    {
        n_->animations++;
        return FakeGraph::replace(anim, node, a, restore);
    }
    bool redraw(int canvas) override
    {
        n_->redraws++;
        auto c = pending.canvases.find(canvas);
        if (c != pending.canvases.end())
            n_->redrawn_px += area(c->second.spec);
        return FakeGraph::redraw(canvas);
    }
    bool part_draw(int part, bool visible, uint32_t instances) override
    {
        n_->draws++;
        return FakeGraph::part_draw(part, visible, instances);
    }

    /* What a draw of the canvas is to the GPU, as the frame guard counts. */
    static uint64_t area(const CanvasSpec &c) { return (uint64_t)c.w * c.h * c.samples + (uint64_t)c.w * c.h; }
    /* What the display draws every frame: its canvases not drawn once
     * whose passes are enabled and not all render-once. */
    uint64_t every_frame_px() const
    {
        uint64_t px = 0;
        for (const auto &kv : pending.canvases)   /* this flush copies nothing to shown */
            if (!kv.second.spec.once && kv.second.enabled && (!kv.second.paced || kv.second.mixed))
                px += area(kv.second.spec);
        return px;
    }

    /* A frame of the canvases the display draws every frame, as the
     * RAMSES 19 backend makes its passes: a 3D pass a view, clearing depth
     * by view_clears_depth() (graph.h); idle: a view one of whose parts
     * tests depth with none of them drawn (the view hidden, or none of
     * those parts visible with geometry and a count), which cleared the
     * canvas's whole depth buffer for nothing before that rule. */
    struct Frame {
        int views = 0, depth_clears = 0, idle_clears = 0, parts = 0;
        uint64_t clear_px = 0, idle_clear_px = 0;
    };
    Frame frame() const
    {
        Frame f;
        for (const auto &vk : pending.views) {
            auto c = pending.canvases.find(vk.second.canvas);
            if (c == pending.canvases.end() || c->second.spec.once || !c->second.enabled ||
                (c->second.paced && !c->second.mixed))
                continue;
            f.views++;
            bool any = false, drawn_depth = false;
            int drawn = 0;
            for (const auto &pk : pending.parts) {
                const FakePart &p = pk.second;
                if (p.view != vk.first || p.pivot)
                    continue;
                const bool depth = p.look.depth_test() != DepthFunc::Off || p.look.depth_writes();
                const bool draws = vk.second.visible && p.visible && p.count > 0 && p.geometry;
                any = any || depth;
                drawn_depth = drawn_depth || (depth && draws);
                drawn += draws;
            }
            const uint64_t px = (uint64_t)c->second.spec.w * c->second.spec.h * c->second.spec.samples;
            f.parts += drawn;
            if (view_clears_depth(true, any, drawn_depth)) {
                f.depth_clears++;
                f.clear_px += px;
            }
            if (any && !drawn_depth) {
                f.idle_clears++;
                f.idle_clear_px += px;
            }
        }
        return f;
    }

private:
    Calls *n_;
};

class BenchGpu : public FakeGpu {
public:
    Calls calls;
    std::unique_ptr<Graph> scene(const TargetSpec &t, std::string *) override
    {
        BenchGraph *g = new BenchGraph(&calls);
        g->name = t.name;
        g->registry = &live;
        g->effect_attributes = &attrs;
        live[t.name] = g;
        scenes++;
        return std::unique_ptr<Graph>(g);
    }
};

struct Chunk {
    int64_t ms;
    std::string bytes;
};

const char kMagic[] = "CRTRACE1";

bool read_trace(const char *path, std::vector<Chunk> *out)
{
    FILE *f = std::fopen(path, "rb");
    if (!f)
        return false;
    std::string all;
    char buf[65536];
    size_t n;
    while ((n = std::fread(buf, 1, sizeof buf, f)) > 0)
        all.append(buf, n);
    std::fclose(f);
    if (all.compare(0, 8, kMagic) != 0)
        return false;
    auto u32 = [&all](size_t at) {
        const unsigned char *p = reinterpret_cast<const unsigned char *>(all.data()) + at;
        return (uint32_t)(p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24);
    };
    for (size_t at = 8; at + 8 <= all.size();) {
        const uint32_t ms = u32(at), len = u32(at + 4);
        if (at + 8 + len > all.size())
            return false;
        out->push_back(Chunk{ms, all.substr(at + 8, len)});
        at += 8 + len;
    }
    return !out->empty();
}

int64_t cpu_ns()
{
    timespec ts;
    clock_gettime(CLOCK_THREAD_CPUTIME_ID, &ts);
    return (int64_t)ts.tv_sec * 1000000000 + ts.tv_nsec;
}

struct Result {
    double seconds = 0;      /* of the trace, counted */
    int64_t cpu_ns = 0;
    uint64_t wakes = 0, allocs = 0, alloc_bytes = 0, events = 0, messages = 0;
    Calls calls;
    int errors = 0;
    bool connected = true;
    bool print_status = false;
    std::string frame_guard;   /* the HUD's frame guard at the end */
    int64_t rest_ms = -1;      /* canvas_rest_ms; -1: the service's default */
    double drawn_px = 0;       /* the canvases' area drawn, from the renderer's state */
    double guard_px_s = 0;     /* the mean of the frame guard's count, a second */
    /* a frame of the HUD's canvases, summed over the time counted (ms) */
    double f_views = 0, f_depth = 0, f_idle = 0, f_parts = 0, f_px = 0, f_idle_px = 0, f_ms = 0;
};

/* The whole trace once, into a new service. */
bool run(const std::vector<Chunk> &trace, int64_t from_ms, const std::string &dir, Result *res)
{
    BenchGpu gpu;
    FakePort port;
    ServiceConfig sc;
    TargetSpec m, p, h;
    m.name = "map"; m.slot = 0x100; m.scene_id = 0x010004f0; m.width = 1088; m.height = 480; m.linger_ms = 1500;
    m.take_over_stock = true;
    p.name = "panel"; p.slot = 0x203; p.scene_id = 0x010004f8; p.width = 1920; p.height = 720; p.linger_ms = 3000;
    h.name = "hud"; h.slot = 0x323; h.scene_id = 0x01000400; h.width = 800; h.height = 480; h.linger_ms = 3000;
    h.yield_slots = {0x300, 0x321, 0x322};
    h.yield_ms = 1500;
    sc.targets = {m, p, h};
    sc.socket_path = dir + "/render.sock";
    sc.status_path = dir + "/status.txt";
    sc.backend = "id7";
    if (res->rest_ms >= 0)
        sc.canvas_rest_ms = res->rest_ms;
    unlink(sc.socket_path.c_str());
    Service svc(&gpu, &port, sc);
    port.m = &svc.slots();
    std::string err;
    if (!svc.start(&err)) {
        std::fprintf(stderr, "g65_bench: %s\n", err.c_str());
        return false;
    }
    int64_t now = 100000;   /* the simulated clock, ms */
    const int64_t t0 = now;
    svc.server().boot_clock = [&now] { return now; };
    port.tick(now);
    for (auto slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
        TargetSpec free;
        free.slot = slot;
        port.free_slot(free);
    }
    const int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", sc.socket_path.c_str());
    if (fd < 0 || connect(fd, reinterpret_cast<sockaddr *>(&addr), sizeof addr) != 0) {
        std::fprintf(stderr, "g65_bench: connect: %s\n", std::strerror(errno));
        return false;
    }
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);

    const int64_t end = t0 + trace.back().ms + 100;
    size_t next = 0;
    std::string out;        /* written by the app, not yet taken by the socket */
    size_t out_off = 0;
    std::string in;         /* the service's events, not yet whole */
    std::vector<pollfd> fds;
    bool counted = false;
    Calls calls0;
    int errors0 = cld::log_errors;
    int64_t guard_at = 0;
    int guard_samples = 0;
    while (now < end && res->connected) {
        if (!counted && now - t0 >= from_ms) {
            counted = true;
            calls0 = gpu.calls;
            res->seconds = (double)(end - now) / 1000.0;
        }
        /* the app's writes due now, as far as the socket takes them */
        while (next < trace.size() && t0 + trace[next].ms <= now) {
            out += trace[next].bytes;
            if (counted)
                res->messages++;
            next++;
        }
        while (out_off < out.size()) {
            const ssize_t w = write(fd, out.data() + out_off, out.size() - out_off);
            if (w <= 0)
                break;
            out_off += (size_t)w;
        }
        if (out_off == out.size()) {
            out.clear();
            out_off = 0;
        }
        fds.clear();
        g_counting = counted;
        int64_t c0 = cpu_ns();
        const size_t first = svc.poll_fds(&fds);
        g_counting = false;
        int64_t spent = cpu_ns() - c0;
        poll(fds.data(), fds.size(), 0);
        port.tick(now);
        g_counting = counted;
        c0 = cpu_ns();
        svc.after_poll(fds, first, now);
        const int timeout = svc.timeout_ms(now);
        spent += cpu_ns() - c0;
        g_counting = false;
        if (counted) {
            res->cpu_ns += spent;
            res->wakes++;
        }
        /* the events, read and dropped as the app's client reads them */
        char buf[65536];
        for (;;) {
            const ssize_t r = read(fd, buf, sizeof buf);
            if (r == 0)
                res->connected = false;
            if (r <= 0)
                break;
            in.append(buf, (size_t)r);
        }
        size_t at = 0;
        while (in.size() - at >= 4) {
            const unsigned char *q = reinterpret_cast<const unsigned char *>(in.data()) + at;
            const size_t len = q[0] | q[1] << 8 | q[2] << 16 | (size_t)q[3] << 24;
            if (in.size() - at < 4 + len)
                break;
            if (counted)
                res->events++;
            at += 4 + len;
        }
        in.erase(0, at);
        /* asleep until the timeout or the app's next write; at once while
         * the socket still holds back what the app wrote */
        if (out_off < out.size())
            continue;
        int64_t wake = now + std::max(1, timeout);
        if (next < trace.size())
            wake = std::min(wake, std::max(now + 1, t0 + trace[next].ms));
        wake = std::min(wake, std::max(now + 1, end));
        if (counted) {
            /* until the next pass the display draws what it was last told */
            auto hud = gpu.live.find("hud");
            if (hud != gpu.live.end()) {
                const BenchGraph *bg = static_cast<BenchGraph *>(hud->second);
                const double dt = (double)(wake - now);
                res->drawn_px += (double)bg->every_frame_px() * 60.0 * dt / 1000.0;
                const BenchGraph::Frame f = bg->frame();
                res->f_views += f.views * dt;
                res->f_depth += f.depth_clears * dt;
                res->f_idle += f.idle_clears * dt;
                res->f_parts += f.parts * dt;
                res->f_px += (double)f.clear_px * 60.0 * dt / 1000.0;
                res->f_idle_px += (double)f.idle_clear_px * 60.0 * dt / 1000.0;
                res->f_ms += dt;
            }
            const FrameGuard *fg = svc.compositor().frame_guard(2);
            if (fg && now >= guard_at) {
                guard_at = now + 1000;
                res->guard_px_s += (double)fg->gpu_px_per_s();
                guard_samples++;
            }
        }
        now = wake;
    }
    res->calls = gpu.calls - calls0;
    res->drawn_px += (double)res->calls.redrawn_px;
    if (guard_samples)
        res->guard_px_s /= guard_samples;
    res->allocs = g_allocs;
    res->alloc_bytes = g_alloc_bytes;
    g_allocs = g_alloc_bytes = 0;
    res->errors = cld::log_errors - errors0;
    const std::string status = svc.server().status_text(now);
    if (res->print_status)
        std::printf("%s\n", status.c_str());
    const size_t fg = status.find("frames ");
    if (fg != std::string::npos)
        res->frame_guard = status.substr(fg, status.find('\n', fg) - fg);
    close(fd);
    svc.shutdown(now);
    unlink(sc.socket_path.c_str());
    unlink(sc.status_path.c_str());
    unlink((dir + "/counters.txt").c_str());
    unlink((dir + "/stages.txt").c_str());
    return true;
}

}  // namespace

int main(int argc, char **argv)
{
    const char *path = nullptr;
    int runs = 5;
    int64_t from_ms = 10000, rest_ms = -1;
    bool log = false;
    for (int i = 1; i < argc; i++) {
        const std::string a = argv[i];
        if (a == "--runs" && i + 1 < argc)
            runs = std::max(1, std::atoi(argv[++i]));
        else if (a == "--from" && i + 1 < argc)
            from_ms = std::atoll(argv[++i]);
        else if (a == "--rest" && i + 1 < argc)
            rest_ms = std::atoll(argv[++i]);
        else if (a == "--log")
            log = true;
        else if (!path)
            path = argv[i];
        else
            path = "";
    }
    if (!path || !*path) {
        std::fprintf(stderr, "usage: g65_bench TRACE [--runs N] [--from MS] [--rest MS] [--log]\n");
        return 2;
    }
    std::vector<Chunk> trace;
    if (!read_trace(path, &trace)) {
        std::fprintf(stderr, "g65_bench: %s is no trace (tools/g65_trace.js writes one)\n", path);
        return 2;
    }
    if (trace.back().ms <= from_ms) {
        std::fprintf(stderr, "g65_bench: the trace ends before --from %lld ms\n", (long long)from_ms);
        return 2;
    }
    signal(SIGPIPE, SIG_IGN);
    cld::log_name = "cluster-render";
    if (!log && !std::freopen("/dev/null", "w", stderr))
        return 1;
    char dir[] = "/tmp/g65_bench.XXXXXX";
    if (!mkdtemp(dir))
        return 1;
    Result best;
    std::vector<double> cpu;
    for (int i = 0; i < runs; i++) {
        Result r;
        r.print_status = log && i == 0;
        r.rest_ms = rest_ms;
        if (!run(trace, from_ms, dir, &r) || !r.connected) {
            std::printf("FAIL the service %s\n", r.connected ? "did not start" : "closed the connection");
            rmdir(dir);
            return 1;
        }
        cpu.push_back((double)r.cpu_ns / 1e6 / r.seconds);
        if (i == 0 || r.cpu_ns < best.cpu_ns)
            best = r;
    }
    rmdir(dir);
    std::sort(cpu.begin(), cpu.end());
    const double s = best.seconds;
    std::printf("g65_bench: %.1f s of the trace from %lld ms, %d runs\n", s, (long long)from_ms, runs);
    std::printf("  cpu       %.3f ms/s (median %.3f, worst %.3f)\n", cpu.front(), cpu[cpu.size() / 2], cpu.back());
    std::printf("  wakes     %.1f /s\n", (double)best.wakes / s);
    std::printf("  allocs    %.0f /s, %.1f KB/s\n", (double)best.allocs / s, (double)best.alloc_bytes / 1024.0 / s);
    std::printf("  flushes   %.1f /s: %.1f uniforms, %.1f values, %.1f animations, %.1f canvas redraws, "
                "%.1f part draws, %.1f KB written\n",
                (double)best.calls.flushes / s, (double)best.calls.uniforms / s, (double)best.calls.values / s,
                (double)best.calls.animations / s, (double)best.calls.redraws / s, (double)best.calls.draws / s,
                (double)best.calls.written / 1024.0 / s);
    std::printf("  canvases  %.1f Mpx/s drawn by the display (the frame guard counted %.1f)\n", best.drawn_px / 1e6 / s,
                best.guard_px_s / 1e6);
    if (best.f_ms > 0)
        std::printf("  a frame   %.1f parts drawn in %.1f 3D passes of those canvases; %.1f of them clear depth "
                    "(%.1f Mpx/s), %.1f more with a depth part and none drawn clear nothing (%.1f Mpx/s spared)\n",
                    best.f_parts / best.f_ms, best.f_views / best.f_ms, best.f_depth / best.f_ms,
                    best.f_px / 1e6 / s, best.f_idle / best.f_ms, best.f_idle_px / 1e6 / s);
    std::printf("  socket    %.1f writes/s in, %.1f events/s out\n", (double)best.messages / s,
                (double)best.events / s);
    std::printf("  %s\n", best.frame_guard.empty() ? "frame guard: no step (canvases drawn every frame)" : best.frame_guard.c_str());
    if (best.errors)
        std::printf("  %d errors logged (--log shows them)\n", best.errors);
    return 0;
}
