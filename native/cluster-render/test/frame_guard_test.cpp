/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Host test for the frame guard (frame_guard.h): canvases drawn every
 * frame are counted at the display's rate; a full window over the GPU
 * budget steps them down one level (every frame, 30, 20, 15, 10 a second),
 * the window then starting empty, the next step a cooldown later; the
 * head unit's CPU over its budget does the same; the bottom level holds;
 * a level is left upwards only after recover_ms with the cost scaled to
 * the level above within 80% of the budget; a step down within a minute
 * of a step up doubles recover_ms; a budget of 0 holds nothing; the reason
 * names the cost. */
#include <cstdio>
#include <string>

#include "../src/frame_guard.h"

using namespace crs;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

/* The G65 frame: the road and driving canvases, 4 samples, and their copies. */
static const uint64_t kG65 = 2 * (800 * 240 * 4 + 800 * 240);

struct Rig {
    FrameGuard g;
    int64_t now = 1000000;
    int changes = 0;
    explicit Rig(const FrameGuardConfig &c = FrameGuardConfig()) : g(c) { g.sample(now, 0, 0, 0); }
    /* ms of frames 33 ms apart: every frame px drawn every frame, or
     * drawn px a frame (paced), cpu us a frame */
    void run(int64_t ms, uint64_t every, uint64_t drawn, uint64_t cpu)
    {
        for (int64_t t = 0; t < ms; t += 33) {
            now += 33;
            changes += g.sample(now, cpu, every, drawn);
        }
    }
};

int main()
{
    {
        FrameGuardConfig c;
        Rig r(c);
        r.run(20000, kG65, 0, 2000);
        ok("the G65 frame every frame (115 Mpx/s at 60) is within the default budget", r.g.fps() == 0 && !r.changes);
        ok("its cost counted at the display's 60", r.g.gpu_px_per_s() > 113000000 && r.g.gpu_px_per_s() < 118000000);
    }
    {
        FrameGuardConfig c;
        c.gpu_px = 80000000;
        Rig r(c);
        r.run(4900, kG65, 0, 0);
        ok("over budget, nothing before the window is full", r.g.fps() == 0);
        r.run(200, kG65, 0, 0);
        ok("a full window over the GPU budget: 30 a second", r.g.fps() == 30 && r.changes == 1);
        ok("the reason names the GPU", r.g.reason().find("the display's GPU") != std::string::npos);
        /* paced at 30: what is drawn is counted as drawn */
        r.run(30000, 0, kG65 * 30 / 30, 0);
        ok("drawn 30 a second (57.6 Mpx/s), it stays: 60 would be over", r.g.fps() == 30 && r.changes == 1);
        ok("the window counts what is drawn", r.g.gpu_px_per_s() > 50000000 && r.g.gpu_px_per_s() < 65000000);
    }
    {
        FrameGuardConfig c;
        c.gpu_px = 20000000;
        Rig r(c);
        r.run(5100, kG65, 0, 0);
        ok("first step", r.g.fps() == 30);
        /* drawn at 30 a frame of 33 ms: 57.6 Mpx/s, still over */
        r.run(9000, 0, kG65, 0);
        ok("over again, the next step waits out the cooldown", r.g.fps() == 30);
        r.run(7000, 0, kG65, 0);
        ok("then 20", r.g.fps() == 20 && r.changes == 2);
        r.run(16000, 0, kG65, 0);
        r.run(16000, 0, kG65, 0);
        r.run(16000, 0, kG65, 0);
        ok("down to 10 and held there", r.g.fps() == 10 && r.g.level() == 4);
    }
    {
        FrameGuardConfig c;
        c.gpu_px = 0;
        c.cpu_us = 100000;
        Rig r(c);
        r.run(6000, kG65 * 100, 0, 1000);
        ok("a budget of 0 holds nothing of that cost", r.g.fps() == 0);
        r.run(6000, kG65, 0, 5000);
        ok("the head unit's CPU over its budget: a step",
           r.g.fps() == 30 && r.g.reason().find("the head unit's CPU") != std::string::npos);
    }
    {
        FrameGuardConfig c;
        c.gpu_px = 80000000;
        c.recover_ms = 60000;
        Rig r(c);
        r.run(5100, kG65, 0, 0);
        ok("stepped down", r.g.fps() == 30);
        /* the scene got smaller: a frame of a quarter */
        r.run(59000, 0, kG65 / 4, 0);
        ok("within budget, but not for recover_ms yet", r.g.fps() == 30);
        r.run(2000, 0, kG65 / 4, 0);
        ok("after recover_ms with the cost at 60 within 80% of the budget: every frame again",
           r.g.fps() == 0 && r.g.reason().find("back within budget") != std::string::npos);
        /* the big frame again within a minute of the step up */
        r.run(5100, kG65, 0, 0);
        ok("over again soon after: 30", r.g.fps() == 30);
        r.run(61000, 0, kG65 / 4, 0);
        ok("recover_ms doubled: not up after 60 s", r.g.fps() == 30);
        r.run(60000, 0, kG65 / 4, 0);
        ok("up after 120 s", r.g.fps() == 0);
    }
    {
        FrameGuardConfig c;
        c.gpu_px = 80000000;
        Rig r(c);
        r.run(5100, kG65, 0, 0);
        /* drawn at 30: 57.6 Mpx/s; at 60 it would be 115: over 80% of 80 */
        r.run(120000, 0, kG65, 0);
        ok("no step up where the level above would be over 80% of the budget", r.g.fps() == 30);
    }
    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    return failures ? 1 : 0;
}
