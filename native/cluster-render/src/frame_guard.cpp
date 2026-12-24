/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "frame_guard.h"

#include <algorithm>
#include <cstdio>

#include "log.h"

namespace crs {

const uint32_t FrameGuard::kFps[FrameGuard::kLevels] = {0, 30, 20, 15, 10};

void FrameGuard::configure(const FrameGuardConfig &c)
{
    cfg_ = c;
    if (!cfg_.display_fps)
        cfg_.display_fps = 60;
    recover_ms_ = cfg_.recover_ms;
}

void FrameGuard::trim(int64_t now_ms)
{
    while (!window_.empty() && window_.front().ms <= now_ms - kWindowMs) {
        gpu_ -= window_.front().gpu;
        cpu_ -= window_.front().cpu;
        window_.pop_front();
    }
    before_ = 0;
    if (window_.empty()) {
        gpu_ = cpu_ = 0;
        return;
    }
    /* the oldest sample's time reaches back past the window: what its
     * canvases drew every frame then is not the window's */
    const Sample &s = window_.front();
    const int64_t out = (now_ms - kWindowMs) - (s.ms - s.dt);
    if (out > 0 && s.dt > 0)
        before_ = s.every * (double)std::min(out, s.dt) / (double)s.dt;
}

void FrameGuard::idle(int64_t now_ms)
{
    if (last_ms_ < 0 || now_ms <= last_ms_)
        return;
    /* nor does it fill the window or count towards recover_ms */
    if (since_ms_ >= 0)
        since_ms_ += now_ms - last_ms_;
    last_ms_ = now_ms;
}

uint64_t FrameGuard::gpu_px_per_s() const
{
    return (uint64_t)(std::max(0.0, gpu_ - before_) * 1000.0 / kWindowMs);
}

uint64_t FrameGuard::cpu_us_per_s() const { return (uint64_t)(cpu_ * 1000.0 / kWindowMs); }

void FrameGuard::set(int level, int64_t now_ms, const std::string &why, bool for_cpu)
{
    const bool down = level > level_;
    level_ = level;
    if (down)
        for_cpu_[level] = for_cpu;
    reason_ = why;
    generation_++;
    window_.clear();
    gpu_ = cpu_ = before_ = 0;
    since_ms_ = now_ms;
    if (down) {
        if (step_up_ms_ >= 0 && now_ms - step_up_ms_ < kProbationMs)
            recover_ms_ = std::min<int64_t>(recover_ms_ * 2, kRecoverMaxMs);
        step_down_ms_ = now_ms;
        log_warn("frame guard: canvases drawn %s: %s", fps() ? (std::to_string(fps()) + " a second").c_str()
                                                             : "every frame", why.c_str());
    } else {
        step_up_ms_ = now_ms;
        log_info("frame guard: canvases drawn %s: %s", fps() ? (std::to_string(fps()) + " a second").c_str()
                                                             : "every frame", why.c_str());
    }
}

bool FrameGuard::sample(int64_t now_ms, uint64_t cpu_us, uint64_t every_frame_px, uint64_t drawn_px)
{
    if (last_ms_ < 0 || since_ms_ < 0) {
        last_ms_ = since_ms_ = now_ms;
        return false;
    }
    const int64_t dt = now_ms - last_ms_;
    last_ms_ = now_ms;
    Sample s;
    s.ms = now_ms;
    s.dt = dt > 0 ? dt : 0;
    s.every = (double)every_frame_px * cfg_.display_fps * (double)s.dt / 1000.0;
    s.gpu = s.every + (double)drawn_px;
    s.cpu = (double)cpu_us;
    window_.push_back(s);
    gpu_ += s.gpu;
    cpu_ += s.cpu;
    trim(now_ms);
    if (step_down_ms_ >= 0 && now_ms - step_down_ms_ >= kSettledMs)
        recover_ms_ = cfg_.recover_ms;
    const bool full = now_ms - since_ms_ >= kWindowMs;
    const uint64_t gpu = gpu_px_per_s(), cpu = cpu_us_per_s();
    char why[160];
    if (full && level_ + 1 < kLevels && (step_down_ms_ < 0 || now_ms - step_down_ms_ >= kCooldownMs)) {
        if (cfg_.gpu_px && gpu > cfg_.gpu_px) {
            std::snprintf(why, sizeof why, "canvas area (the GPU's proxy) %.1f Mpx/s over %.1f", gpu / 1e6, cfg_.gpu_px / 1e6);
            set(level_ + 1, now_ms, why);
            return true;
        }
        if (cfg_.cpu_us && cpu > cfg_.cpu_us) {
            std::snprintf(why, sizeof why, "render wall time %llu ms/s over %llu", (unsigned long long)(cpu / 1000),
                          (unsigned long long)(cfg_.cpu_us / 1000));
            set(level_ + 1, now_ms, why, true);
            return true;
        }
    }
    if (full && level_ > 0 && now_ms - since_ms_ >= recover_ms_) {
        /* what the level above would cost: the canvases drawn that much more often */
        const double up = rate(level_ - 1) / rate(level_);
        const bool gpu_ok = !cfg_.gpu_px || gpu * up <= cfg_.gpu_px * (for_cpu_[level_] ? 1.0 : kHeadroom);
        const bool cpu_ok = !cfg_.cpu_us || cpu * up <= cfg_.cpu_us * kHeadroom;
        if (gpu_ok && cpu_ok) {
            std::snprintf(why, sizeof why, "back within budget (canvas area %.1f Mpx/s, render %llu ms/s)", gpu / 1e6,
                          (unsigned long long)(cpu / 1000));
            set(level_ - 1, now_ms, why);
            return true;
        }
    }
    return false;
}

}  // namespace crs
