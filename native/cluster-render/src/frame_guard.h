/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The frame guard: what a target's canvases cost a second, held to a
 * budget by lowering how often they are drawn (README.md "Frame guard").
 * Both costs are proxies, not caps on the hardware: gpu an area count
 * (overdraw, pass and shader cost left out), cpu wall time.
 * Only the service's own canvases slow down; nothing of the stock
 * cluster's and nothing drawn on the target itself is touched, and the
 * service's own priority never changes.
 *
 * Two costs are summed in a sliding window (kWindowMs) of what a target
 * took. A canvas drawn every frame is counted over the time between two
 * samples, and only for the part of it inside the window; the time its
 * target was off the display (idle()) is not counted at all:
 *
 *   gpu  pixels the display's GPU draws in the target's canvases (each
 *        drawing its w x h x samples and its copy's w x h): a canvas
 *        drawn every frame counted at display_fps, one paced or drawn
 *        once as many times as it is drawn. The cluster gives no GPU
 *        time back to the head unit, so this is the model of it.
 *   cpu  the head unit's CPU the service spent staging and flushing the
 *        target (measured: microseconds of its render).
 *
 * A window full and over either budget steps the target's canvases down
 * the ladder: drawn every frame, then 30, 20, 15 and 10 a second (paced:
 * drawn once, and again at that rate). Steps down are kCooldownMs apart
 * and the window starts empty after each. A level is left upwards after
 * recover_ms with the window's cost, scaled to the rate above, under
 * kHeadroom of both budgets (after a step down for the CPU alone, the
 * canvas area under its whole budget: the area at the rate above is known
 * exactly and did not cause the step, so a frame within the budget every
 * frame comes back to every frame); a step down within kProbationMs of a step up
 * doubles recover_ms (to at most kRecoverMaxMs), kSettledMs with no step
 * down sets it back: down is quick and up is slow, as the upload
 * governor's (governor.h). */
#ifndef CRS_FRAME_GUARD_H
#define CRS_FRAME_GUARD_H

#include <stdint.h>
#include <deque>
#include <string>

namespace crs {

struct FrameGuardConfig {
    /* What a canvas drawn every frame is drawn at, a second. */
    uint32_t display_fps = 60;
    /* The budgets, a second; 0: that cost not held. */
    uint64_t gpu_px = 125829120;   /* area: a target's whole canvas area (2048x2048) 30 times a second */
    uint64_t cpu_us = 150000;      /* wall time of the target's render, a second */
    int64_t recover_ms = 60000;
};

class FrameGuard {
public:
    static const int64_t kWindowMs = 5000, kCooldownMs = 15000, kRecoverMaxMs = 480000, kProbationMs = 60000,
                         kSettledMs = 600000;
    static constexpr double kHeadroom = 0.8;
    static const int kLevels = 5;

    explicit FrameGuard(const FrameGuardConfig &c = FrameGuardConfig()) { configure(c); }
    void configure(const FrameGuardConfig &c);

    /* What the target took since the last sample: cpu_us of the head
     * unit's CPU, every_frame_px the pixels of its canvases drawn every
     * frame (a frame's worth, counted over the time since), drawn_px the
     * pixels of the canvases drawn once or paced that were drawn. True
     * when the level changed. */
    bool sample(int64_t now_ms, uint64_t cpu_us, uint64_t every_frame_px, uint64_t drawn_px);
    /* The target was not drawn since the last sample (off the display:
     * released, parked, giving way): the time up to now costs nothing. */
    void idle(int64_t now_ms);

    /* 0: drawn every frame; else drawn at most that many times a second. */
    uint32_t fps() const { return kFps[level_]; }
    int level() const { return level_; }
    /* Why the level is what it is (logged, in the status and in the
     * frame_cap event). */
    const std::string &reason() const { return reason_; }
    uint64_t generation() const { return generation_; }
    /* The window's cost, a second. */
    uint64_t gpu_px_per_s() const;
    uint64_t cpu_us_per_s() const;

private:
    static const uint32_t kFps[kLevels];
    /* every: the canvases drawn every frame over the dt before ms; gpu:
     * that and the redraws counted at ms */
    struct Sample {
        int64_t ms, dt;
        double every, gpu, cpu;
    };
    void trim(int64_t now_ms);
    double rate(int level) const { return kFps[level] ? kFps[level] : cfg_.display_fps; }
    void set(int level, int64_t now_ms, const std::string &why, bool for_cpu = false);

    FrameGuardConfig cfg_;
    std::deque<Sample> window_;
    double gpu_ = 0, cpu_ = 0;
    /* the part of the oldest sample's every that lies before the window */
    double before_ = 0;
    int64_t last_ms_ = -1, since_ms_ = -1, step_down_ms_ = -1, step_up_ms_ = -1;
    int64_t recover_ms_ = 0;
    int level_ = 0;
    /* the level was stepped down to for the CPU, the canvas area within its budget */
    bool for_cpu_[kLevels] = {};
    std::string reason_ = "within budget";
    uint64_t generation_ = 0;
};

}  // namespace crs

#endif
