// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "msdk_nap.h"

#include <atomic>

#ifdef __linux__

#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <link.h>
#include <pthread.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

namespace {

const int kMaxThreads = 16;

typedef int (*TimedWait)(pthread_cond_t *, pthread_mutex_t *, const struct timespec *);

std::atomic<TimedWait> g_real{nullptr};
std::atomic<int> g_busy{0};
std::atomic<int> g_count{0};               /* scheduler threads known */
std::atomic<int> g_tids[kMaxThreads];
/* The condition variable and mutex a scheduler thread naps on, while it does. */
std::atomic<pthread_cond_t *> g_cond[kMaxThreads];
std::atomic<pthread_mutex_t *> g_mutex[kMaxThreads];
std::atomic<uint64_t> g_naps{0}, g_polls{0};

/* The library's code, [from, to): only a wait called from there may nap. */
std::atomic<uintptr_t> g_from{0}, g_to{0};

int g_before[256];
int g_before_n = -1;

thread_local int t_tid = 0;

int tid()
{
    if (!t_tid)
        t_tid = (int)syscall(SYS_gettid);
    return t_tid;
}

TimedWait real()
{
    TimedWait f = g_real.load(std::memory_order_acquire);
    if (!f) {
        /* By version: glibc on x86-64 also keeps the function of before 2.3.2,
         * for another condition variable, and a lookup by name alone finds it. */
        f = (TimedWait)dlvsym(RTLD_NEXT, "pthread_cond_timedwait", "GLIBC_2.3.2");
        if (!f)
            f = (TimedWait)dlsym(RTLD_NEXT, "pthread_cond_timedwait");
        if (!f)
            abort();
        g_real.store(f, std::memory_order_release);
    }
    return f;
}

/* The process's thread ids, n at most; how many there are. */
int list_threads(int *out, int n)
{
    DIR *d = opendir("/proc/self/task");
    if (!d)
        return -1;
    int got = 0;
    while (struct dirent *e = readdir(d)) {
        const int t = atoi(e->d_name);
        if (t > 0) {
            if (got < n)
                out[got] = t;
            got++;
        }
    }
    closedir(d);
    return got;
}

struct Code {
    uintptr_t at, from, to;
};

/* The executable segment that holds c->at. */
int find_code(struct dl_phdr_info *info, size_t, void *arg)
{
    Code *c = (Code *)arg;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        const ElfW(Phdr) &p = info->dlpi_phdr[i];
        const uintptr_t from = (uintptr_t)info->dlpi_addr + p.p_vaddr;
        if (p.p_type == PT_LOAD && (p.p_flags & PF_X) && c->at >= from && c->at - from < p.p_memsz) {
            c->from = from;
            c->to = from + p.p_memsz;
            return 1;
        }
    }
    return 0;
}

int64_t ns_until(const struct timespec *abs, clockid_t clock, struct timespec *now)
{
    clock_gettime(clock, now);
    return ((int64_t)abs->tv_sec - now->tv_sec) * 1000000000LL + (abs->tv_nsec - now->tv_nsec);
}

}  // namespace

/* The program's definition, ahead of libpthread's for every library. */
extern "C" __attribute__((visibility("default"), used)) int pthread_cond_timedwait(pthread_cond_t *cond,
                                                                                   pthread_mutex_t *mutex,
                                                                                   const struct timespec *abs)
{
    const TimedWait wait = real();
    const int n = g_count.load(std::memory_order_acquire);
    if (n == 0)
        return wait(cond, mutex, abs);
    const uintptr_t caller = (uintptr_t)__builtin_return_address(0);
    if (caller < g_from.load(std::memory_order_relaxed) || caller >= g_to.load(std::memory_order_relaxed))
        return wait(cond, mutex, abs);
    const int me = tid();
    int slot = -1;
    for (int i = 0; i < n; i++)
        if (g_tids[i].load(std::memory_order_relaxed) == me) {
            slot = i;
            break;
        }
    if (slot < 0)
        return wait(cond, mutex, abs);
    /* The poll: a wait that ends within kPollMs, on the clock its time is of. */
    const int64_t poll_ns = (int64_t)woc::msdk_nap::kPollMs * 1000000;
    struct timespec now;
    int64_t rem = ns_until(abs, CLOCK_REALTIME, &now);
    if (rem < 0 || rem > poll_ns)
        rem = ns_until(abs, CLOCK_MONOTONIC, &now);
    if (rem < 0 || rem > poll_ns)
        return wait(cond, mutex, abs);
    if (g_busy.load(std::memory_order_seq_cst) > 0) {
        g_polls.fetch_add(1, std::memory_order_relaxed);
        return wait(cond, mutex, abs);
    }
    g_mutex[slot].store(mutex, std::memory_order_seq_cst);
    g_cond[slot].store(cond, std::memory_order_seq_cst);
    int r;
    if (g_busy.load(std::memory_order_seq_cst) > 0) {
        g_polls.fetch_add(1, std::memory_order_relaxed);
        r = wait(cond, mutex, abs);
    } else {
        struct timespec until = now;
        until.tv_nsec += (long)woc::msdk_nap::kNapMs * 1000000;
        until.tv_sec += until.tv_nsec / 1000000000;
        until.tv_nsec %= 1000000000;
        g_naps.fetch_add(1, std::memory_order_relaxed);
        r = wait(cond, mutex, &until);
    }
    g_cond[slot].store(nullptr, std::memory_order_seq_cst);
    return r;
}

namespace woc {
namespace msdk_nap {

void session_opening()
{
    real();
    g_count.store(0, std::memory_order_release);
    g_before_n = list_threads(g_before, (int)(sizeof g_before / sizeof g_before[0]));
}

const void *library_code(const char *symbol) { return dlsym(RTLD_NEXT, symbol); }

void session_opened(const void *code)
{
    Code lib = {(uintptr_t)code, 0, 0};
    if (!code || !dl_iterate_phdr(find_code, &lib))
        return;
    const int cap = (int)(sizeof g_before / sizeof g_before[0]);
    if (g_before_n < 0 || g_before_n > cap)
        return;
    int now[cap + kMaxThreads];
    const int n = list_threads(now, cap + kMaxThreads);
    if (n < 0 || n > cap + kMaxThreads)
        return;
    int count = 0;
    for (int i = 0; i < n && count < kMaxThreads; i++) {
        bool old = false;
        for (int j = 0; j < g_before_n && !old; j++)
            old = g_before[j] == now[i];
        if (!old) {
            g_cond[count].store(nullptr, std::memory_order_relaxed);
            g_tids[count++].store(now[i], std::memory_order_relaxed);
        }
    }
    g_before_n = -1;
    g_from.store(lib.from, std::memory_order_relaxed);
    g_to.store(lib.to, std::memory_order_relaxed);
    g_count.store(count, std::memory_order_release);
}

void session_closing()
{
    g_count.store(0, std::memory_order_release);
}

Busy::Busy()
{
    if (g_busy.fetch_add(1, std::memory_order_seq_cst) > 0)
        return;
    const int n = g_count.load(std::memory_order_acquire);
    for (int i = 0; i < n; i++) {
        if (!g_cond[i].load(std::memory_order_seq_cst))
            continue;
        /* Under the library's mutex: the thread is in its wait, or has yet to
         * look at g_busy again; a wake-up in between would be lost. */
        pthread_mutex_t *m = g_mutex[i].load(std::memory_order_seq_cst);
        pthread_mutex_lock(m);
        if (pthread_cond_t *c = g_cond[i].load(std::memory_order_seq_cst))
            pthread_cond_broadcast(c);
        pthread_mutex_unlock(m);
    }
}

Busy::~Busy() { g_busy.fetch_sub(1, std::memory_order_seq_cst); }

uint64_t naps() { return g_naps.load(std::memory_order_relaxed); }
uint64_t polls() { return g_polls.load(std::memory_order_relaxed); }
int threads() { return g_count.load(std::memory_order_acquire); }

}  // namespace msdk_nap
}  // namespace woc

#else

namespace woc {
namespace msdk_nap {

void session_opening() {}
const void *library_code(const char *) { return nullptr; }
void session_opened(const void *) {}
void session_closing() {}
Busy::Busy() {}
Busy::~Busy() {}
uint64_t naps() { return 0; }
uint64_t polls() { return 0; }
int threads() { return 0; }

}  // namespace msdk_nap
}  // namespace woc

#endif
