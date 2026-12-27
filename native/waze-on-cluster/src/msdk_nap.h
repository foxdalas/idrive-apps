// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Lets the Media SDK's scheduler sleep while it has nothing to do.
 *
 * The unit's libmfxhw64 starts one scheduler thread per CPU with a session.
 * The first, its dedicated (hardware) thread, looks for work every
 * millisecond for as long as the session lives: a timed wait of 1 ms on its
 * condition variable, 1000 wake-ups a second, with a stream or without
 * (Intel's Media SDK of that time: mfxSchedulerCore::Wait, "timeout =
 * (curThreadNum) ? MFX_THREAD_TIME_TO_WAIT : 1"). On the car that thread
 * costs 41-49 ms of CPU a second (samples.log, the first of the four
 * threads that appear with the first stream).
 *
 * The decoder (decoder_msdk.h) hands the library work only from its own
 * thread, and waits for every task it queued (SyncOperation) before its
 * call returns. So between its calls the scheduler has no task, and the
 * poll finds nothing.
 *
 * This file defines pthread_cond_timedwait for the program, so the
 * library's calls come here (the program is first in the symbol lookup).
 * A call is passed on as it is, except one that
 *   - is called from the library's own code, and
 *   - comes from a thread started while its session was made
 *     (session_opening .. session_opened; another thread of the program
 *     may start then too, but does not wait from the library's code), and
 *   - would time out within kPollMs (the poll, not the other scheduler
 *     threads' one-second wait), and
 *   - comes while the decoder has no access unit in work and makes or
 *     ends no session (Busy):
 * that one waits up to kNapMs instead, on the same condition variable and
 * mutex, so the library's own signal (a task added) still ends it at once.
 * Busy's first instance also ends it, under the library's mutex so the
 * wake-up cannot be lost: the dedicated thread is polling every millisecond
 * again before the decoder queues its first task, and for as long as a
 * task is in flight nothing differs from the library alone.
 *
 * Whatever the library does at a wake-up without a task (nothing is known
 * of any) happens every kNapMs instead of every millisecond.
 *
 * Linux only; elsewhere, and in a program that makes no session, every
 * function here does nothing. Checked with the library of firmware 030, run
 * in a container without its graphics device: its scheduler thread woke 771
 * times a second alone, 9 to 10 with this, 773 while Busy. UNVERIFIED
 * (CAR-ONLY): what it saves on the head unit; probe.txt has the counts
 * ("scheduler:"), and naps=0 there says that nothing changed. */
#ifndef WOC_MSDK_NAP_H
#define WOC_MSDK_NAP_H

#include <stdint.h>

namespace woc {
namespace msdk_nap {

/* The longest remaining time of a wait that counts as the poll. */
const int kPollMs = 2;
/* The longest nap. */
const int kNapMs = 100;

/* Around MFXInit / MFXInitEx: the threads started in between are the
 * library's scheduler threads. code: an address in the library's code
 * (library_code), null when no session was made: then nothing naps. */
void session_opening();
void session_opened(const void *code);
/* Where a shared library the program loads has symbol, null for none. Not
 * &symbol: that can be the program's own jump to it. */
const void *library_code(const char *symbol);
/* Before MFXClose: its threads are forgotten. */
void session_closing();

/* While one lives, the library polls as it does alone. Nests; one thread. */
class Busy {
public:
    Busy();
    ~Busy();
    Busy(const Busy &) = delete;
    Busy &operator=(const Busy &) = delete;
};

/* Polls replaced by a nap, and polls passed on, since the start. */
uint64_t naps();
uint64_t polls();
/* The scheduler threads known (0: no session, or none seen). */
int threads();

}  // namespace msdk_nap
}  // namespace woc

#endif
