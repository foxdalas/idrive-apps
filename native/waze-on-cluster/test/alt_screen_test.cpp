// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Host test for the alternate-screen connection (alt_screen.h): an
 * established row on port 6031 with carplay's uid counts, in tcp6 or tcp;
 * listening, another port, another uid or a table that cannot be read do
 * not. The stream is live with the connection, whatever the frames do;
 * without it, while frames come within stall_ms, counting after a connection
 * ended only frames over a second later: a later session on another port
 * shows, the frames still on their way from the one that ended do not. */
#include <unistd.h>

#include <cstdio>
#include <fstream>
#include <string>

#include "../src/alt_screen.h"

using namespace woc;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static const char kHeader6[] =
    "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when "
    "retrnsmt   uid  timeout inode\n";
static std::string row6(const char *port, const char *st, unsigned uid)
{
    char line[400];
    std::snprintf(line, sizeof line,
                  "   3: 0000000000000000FFFF00000A00A8C0:%s 0000000000000000FFFF00000200A8C0:C351 %s 00000000:00000000 "
                  "00:00000000 00000000 %5u        0 41187 1 0000000000000000 20 4 30 10 -1\n",
                  port, st, uid);
    return line;
}

int main()
{
    const std::string table = kHeader6 + row6("178E", "01", 13002) + row6("178F", "01", 13002);
    ok("established, port 6031, carplay's uid: connected", alt_screen_in(table, 6031, 13002));
    ok("listening only: not", !alt_screen_in(kHeader6 + row6("178F", "0A", 13002), 6031, 13002));
    ok("the main screen's 6030 only: not", !alt_screen_in(kHeader6 + row6("178E", "01", 13002), 6031, 13002));
    ok("another uid: not", !alt_screen_in(kHeader6 + row6("178F", "01", 5000), 6031, 13002));
    ok("the header alone: not", !alt_screen_in(kHeader6, 6031, 13002));
    const std::string v4 = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
                           "   0: 0A00A8C0:178F 0200A8C0:C351 01 00000000:00000000 00:00000000 00000000 13002        0 9 1 0\n";
    ok("an IPv4 row counts too", alt_screen_in(v4, 6031, 13002));

    const std::string a = "/tmp/woc-alt-" + std::to_string(getpid()), b = a + "-v4";
    std::ofstream(a) << kHeader6 + row6("178F", "0A", 13002);
    std::ofstream(b) << v4;
    ok("read: found in the second table", AltScreen(6031, 13002, {a, b}).read() == AltScreen::Connected);
    ok("read: absent from a readable table", AltScreen(6031, 13002, {a}).read() == AltScreen::Absent);
    ok("read: no table readable is unknown", AltScreen(6031, 13002, {a + "-none"}).read() == AltScreen::Unknown);
    unlink(a.c_str());
    unlink(b.c_str());

    {
        AltScreenPace p;
        int reads = 0;
        /* no phone: a read at once, then one every 10 s */
        for (int64_t t = 0; t < 60000; t += 250)
            reads += p.due(AltScreen::Absent, 0, t);
        ok("pace: no stream, a read every 10 s", reads == 6);
        /* the stream's first packets: read within a second, and every second until it is connected */
        ok("pace: the next read 10 s after the last", p.due(AltScreen::Absent, 0, 60000));
        ok("pace: a packet while absent, not within a second of a read", !p.due(AltScreen::Absent, 3, 60250));
        ok("pace: a packet while absent, read a second after the last", p.due(AltScreen::Absent, 3, 61000));
        reads = 0;
        uint64_t packets = 3;
        for (int64_t t = 61050; t < 121050; t += 50)   /* a moving map: packets all the time */
            reads += p.due(AltScreen::Connected, packets += 20, t);
        ok("pace: connected with packets, a read every second", reads >= 59 && reads <= 60);
        reads = 0;
        for (int64_t t = 121050; t < 131000; t += 50)   /* the packets stop */
            reads += p.due(AltScreen::Connected, packets, t);
        ok("pace: connected and still, a read every second", reads >= 9 && reads <= 10);
        reads = 0;
        for (int64_t t = 131000; t < 141000; t += 50)   /* Android Auto: packets, never connected */
            reads += p.due(AltScreen::Absent, packets += 20, t);
        ok("pace: packets while absent, a read every second", reads == 10);
    }
    {
        /* one phone's connection ends, another's packets follow at once */
        AltScreenPace p;
        StreamLiveness l(1500);
        AltScreen::State s = AltScreen::Unknown;
        int64_t gone = -1;
        for (int64_t t = 0; t <= 5000; t += 50) {
            if (p.due(s, (uint64_t)t / 50 + 1, t))
                s = t < 200 ? AltScreen::Connected : AltScreen::Absent;
            if (!l.live(s, t, t) && gone < 0)
                gone = t;
        }
        ok("pace: a handover without a gap is seen within a second", gone >= 0 && gone <= 1200);
    }
    StreamLiveness l(6000);
    ok("no connection yet: frames within stall_ms", l.live(AltScreen::Absent, 1000, 6000) &&
                                                    !l.live(AltScreen::Absent, 1000, 8000));
    ok("connected: live with no frame for minutes", l.live(AltScreen::Connected, 1000, 300000));
    ok("the connection gone: not live, though a frame just came", !l.live(AltScreen::Absent, 300000, 300000));
    ok("nor with a frame still on its way", !l.live(AltScreen::Absent, 300800, 301000));
    ok("a later session on another port: its frames make it live", l.live(AltScreen::Absent, 360000, 360000) &&
                                                                    !l.live(AltScreen::Absent, 360000, 367000));
    ok("tables unreadable: the frames", l.live(AltScreen::Unknown, 400000, 403000) &&
                                        !l.live(AltScreen::Unknown, 400000, 407000));
    ok("no frame ever and no connection: not live", !StreamLiveness(6000).live(AltScreen::Absent, -1, 1000));

    woc::NativeSession session;
    ok("native: no HUD from a connection alone", !session.live(AltScreen::Connected, -1, 1000, 6000));
    ok("native: first picture without a route", session.live(AltScreen::Connected, 1200, 1200, 6000));
    ok("native: disconnect and reconnect cannot restore the last picture",
       !session.live(AltScreen::Absent, 1200, 1300, 6000) && !session.live(AltScreen::Connected, 1200, 1400, 6000));
    ok("native: a new frame restores the map", session.live(AltScreen::Connected, 1500, 1500, 6000));
    ok("native: a delayed clock sample is not a wake",
       !session.resumed(1500, 1800, 1500) && !session.resumed(1510, 2450, 2150) &&
       session.live(AltScreen::Connected, 1500, 2150, 6000));
    ok("native: wake invalidates the picture even with a surviving connection",
       session.resumed(2200, 8600, 2201) && !session.live(AltScreen::Connected, 1500, 2202, 6000) &&
       !session.resumed(2300, 8700, 2300));
    ok("native: fresh data on another port, then a stalled stream",
       session.live(AltScreen::Unknown, 2400, 2500, 6000) && session.live(AltScreen::Connected, 2400, 12600, 6000) &&
       !session.live(AltScreen::Connected, 2400, 18000, 6000));

    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
