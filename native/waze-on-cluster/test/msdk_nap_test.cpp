// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* msdk_nap.h against a model of the Media SDK's scheduler (Linux only).
 *
 * The model, after Intel's mfxSchedulerCore of 2018: N threads on one mutex,
 * each with a condition variable; thread 0 waits 1 ms for a task, the others
 * 1000 ms. A task is "hardware" work: thread 0 takes it and finds it BUSY
 * until kHardwareUs after it was queued, looking again at every wake-up; then
 * it is done and the waiter is signalled. Queuing signals thread 0, or not
 * (signal_on_add false: only msdk_nap's own wake-up can end a nap early). */
#include <algorithm>
#include <vector>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

#include "../src/msdk_nap.h"

using namespace woc;

namespace {

const int kThreads = 4;
const int64_t kHardwareUs = 2500;

int64_t now_us(clockid_t c = CLOCK_MONOTONIC)
{
    struct timespec t;
    clock_gettime(c, &t);
    return (int64_t)t.tv_sec * 1000000 + t.tv_nsec / 1000;
}

struct Model {
    bool monotonic = false, signal_on_add = true;
    pthread_mutex_t guard;
    pthread_cond_t added[kThreads], done;
    pthread_t threads[kThreads];
    bool quit = false, pending = false, finished = false;
    int64_t ready_us = 0;
    uint64_t wakes = 0;   /* thread 0's */
    struct Arg {
        Model *m;
        int i;
    } args[kThreads];

    void wait(int i, int ms)
    {
        struct timespec t;
        clock_gettime(monotonic ? CLOCK_MONOTONIC : CLOCK_REALTIME, &t);
        t.tv_nsec += (long)(ms % 1000) * 1000000;
        t.tv_sec += ms / 1000 + t.tv_nsec / 1000000000;
        t.tv_nsec %= 1000000000;
        pthread_cond_timedwait(&added[i], &guard, &t);
    }
    static void *run(void *p)
    {
        Arg *a = (Arg *)p;
        Model &m = *a->m;
        pthread_mutex_lock(&m.guard);
        while (!m.quit) {
            if (a->i == 0 && m.pending && now_us() >= m.ready_us) {
                m.pending = false;
                m.finished = true;
                pthread_cond_broadcast(&m.done);
                continue;
            }
            m.wait(a->i, a->i ? 1000 : 1);
            if (a->i == 0)
                m.wakes++;
        }
        pthread_mutex_unlock(&m.guard);
        return nullptr;
    }
    void start(bool nap, const void *code = (const void *)&run)
    {
        pthread_mutex_init(&guard, nullptr);
        pthread_condattr_t at;
        pthread_condattr_init(&at);
        if (monotonic)
            pthread_condattr_setclock(&at, CLOCK_MONOTONIC);
        for (auto &c : added)
            pthread_cond_init(&c, &at);
        pthread_cond_init(&done, nullptr);
        if (nap)
            msdk_nap::session_opening();
        for (int i = 0; i < kThreads; i++) {
            args[i] = Arg{this, i};
            pthread_create(&threads[i], nullptr, run, &args[i]);
        }
        if (nap)
            msdk_nap::session_opened(code);
    }
    void stop()
    {
        msdk_nap::session_closing();
        pthread_mutex_lock(&guard);
        quit = true;
        for (auto &c : added)
            pthread_cond_broadcast(&c);
        pthread_mutex_unlock(&guard);
        for (auto &t : threads)
            pthread_join(t, nullptr);
    }
    /* A task queued and waited for, as the decoder does: its µs. */
    int64_t frame()
    {
        msdk_nap::Busy busy;
        const int64_t t0 = now_us();
        pthread_mutex_lock(&guard);
        pending = true;
        finished = false;
        ready_us = t0 + kHardwareUs;
        if (signal_on_add)
            pthread_cond_signal(&added[0]);
        while (!finished)
            pthread_cond_wait(&done, &guard);
        pthread_mutex_unlock(&guard);
        return now_us() - t0;
    }
    int64_t cpu_us()
    {
        clockid_t c;
        pthread_getcpuclockid(threads[0], &c);
        return now_us(c);
    }
    uint64_t wakes_now()
    {
        pthread_mutex_lock(&guard);
        const uint64_t w = wakes;
        pthread_mutex_unlock(&guard);
        return w;
    }
};

struct Run {
    double idle_wakes, idle_cpu_us, video_wakes, video_cpu_us, frame_us, frame_max_us;
};

/* A second idle, then two of 16 frames a second: thread 0's wake-ups and CPU µs a second, a frame's µs. */
Run measure(bool nap, bool monotonic, bool signal_on_add)
{
    Model m;
    m.monotonic = monotonic;
    m.signal_on_add = signal_on_add;
    m.start(nap);
    usleep(50000);
    Run r{};
    uint64_t w = m.wakes_now();
    int64_t c = m.cpu_us();
    usleep(1000000);
    r.idle_wakes = (double)(m.wakes_now() - w);
    r.idle_cpu_us = (double)(m.cpu_us() - c);
    w = m.wakes_now();
    c = m.cpu_us();
    const int frames = 32;
    std::vector<int64_t> took;
    for (int i = 0; i < frames; i++) {
        const int64_t us = m.frame();
        took.push_back(us);
        usleep(62500 - (us < 62500 ? (useconds_t)us : 0));
    }
    r.video_wakes = (double)(m.wakes_now() - w) / 2;
    r.video_cpu_us = (double)(m.cpu_us() - c) / 2;
    /* the median: a busy computer delays single frames, the nap would all */
    std::sort(took.begin(), took.end());
    r.frame_us = (double)took[frames / 2];
    r.frame_max_us = (double)took.back();
    m.stop();
    return r;
}

int fails = 0;
void check(bool ok, const char *what)
{
    if (!ok) {
        printf("FAIL  %s\n", what);
        fails++;
    }
}

}  // namespace

int main()
{
    const Run base = measure(false, false, true);
    printf("library alone:      idle %4.0f wake-ups/s %6.0f us CPU/s; 16 fps %4.0f wake-ups/s %6.0f us CPU/s; "
                "a frame %5.0f us (max %5.0f)\n",
                base.idle_wakes, base.idle_cpu_us, base.video_wakes, base.video_cpu_us, base.frame_us, base.frame_max_us);
    check(msdk_nap::naps() == 0, "no nap without a session");
    check(base.idle_wakes > 300, "the model polls every millisecond");
    /* Threads that start with the session but wait from other code than the
     * library's, and a session that was not made: nothing naps. */
    for (const void *code : {msdk_nap::library_code("snprintf"), (const void *)nullptr}) {
        Model m;
        m.start(true, code);
        check(msdk_nap::threads() == (code ? kThreads : 0), "threads are known only with a session");
        const uint64_t w = m.wakes_now();
        usleep(300000);
        check(msdk_nap::naps() == 0 && m.wakes_now() - w > 90, "a wait from other code is left as it is");
        m.stop();
    }
    struct {
        const char *name;
        bool monotonic, signal;
    } cases[] = {{"nap", false, true}, {"nap, monotonic", true, true}, {"nap, no signal", false, false}};
    for (auto &c : cases) {
        const uint64_t naps = msdk_nap::naps();
        const Run r = measure(true, c.monotonic, c.signal);
        printf("%-19s idle %4.0f wake-ups/s %6.0f us CPU/s; 16 fps %4.0f wake-ups/s %6.0f us CPU/s; "
                    "a frame %5.0f us (max %5.0f)\n",
                    c.name, r.idle_wakes, r.idle_cpu_us, r.video_wakes, r.video_cpu_us, r.frame_us, r.frame_max_us);
        check(msdk_nap::naps() > naps, "the poll naps");
        check(r.idle_wakes <= 1000.0 / msdk_nap::kNapMs + 5, "idle: a wake-up every kNapMs");
        check(r.video_wakes < base.video_wakes / 2, "16 fps: fewer than half the wake-ups");
        /* a frame is not slower: the poll is back before its task is queued */
        check(r.frame_us < base.frame_us + 1500, "a frame takes as long as with the library alone");
        check(r.frame_max_us < (double)kHardwareUs + msdk_nap::kNapMs * 1000 / 2, "no frame waits for a nap to end");
    }
    check(msdk_nap::threads() == 0, "the session's threads forgotten");
    if (fails)
        return 1;
    printf("PASS  msdk_nap\n");
    return 0;
}
