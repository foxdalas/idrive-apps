/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The TCP connection that carries the upload to the display, as the head
 * unit's kernel lists it in /proc/net/tcp and tcp6 (Linux 4.14 on iDrive 7
 * has no TCP sock_diag): the bytes waiting to be acknowledged, its timer
 * (retransmission or window probe), its retransmission timeouts in a row
 * and its congestion window. Read every 100 ms while writes go, it shows
 * whether the queue drains between the writes; LinkTrace (link_trace.h)
 * puts it in the log beside the bytes written, second by second.
 *
 * The connection is the established one, loopback left out, whose send
 * queue held the most over a second in which the writes sent 64 KB or
 * more, its reads in that second adding up to kMinHeld or more: on the
 * head unit, vsomeipd's connection to the cluster. It is kept while it is
 * listed. Until one is found, take() reports none. */
#ifndef CRS_LINK_PROBE_H
#define CRS_LINK_PROBE_H

#include <stdint.h>

#include <map>
#include <string>
#include <vector>

#include "link_trace.h"

namespace crs {

struct TcpRow {
    std::string key;       /* local and remote address with ports, and the inode */
    std::string peer;      /* "a.b.c.d:port", or the IPv6 address in hex */
    uint64_t queue = 0;    /* bytes sent or waiting, not yet acknowledged */
    unsigned timer = 0;    /* 1 retransmission or loss probe, 2 keepalive, 4 window probe */
    unsigned timeouts = 0; /* retransmission timeouts in a row */
    int cwnd = -1;         /* congestion window, segments */
};

/* The established, non-loopback rows of a /proc/net/tcp or tcp6 table
 * added to out. */
void parse_tcp_rows(const std::string &table, std::vector<TcpRow> *out);

/* The whole table at path; "" when it cannot be read. */
std::string read_table(const std::string &path);

/* The row with key in the table at path, read no further than it: the
 * kernel walks every connection of the unit to list a whole table. false:
 * not listed. */
bool find_tcp_row(const std::string &path, const std::string &key, TcpRow *out);

class LinkProbe {
public:
    static const uint64_t kMinWritten = 64 * 1024;
    static const uint64_t kMinHeld = 64 * 1024;
    /* Reads further apart than this were not continuous (writes paused). */
    static const int64_t kGapMs = 500;
    /* One read stands for this long at most of a window probe pending. */
    static const int64_t kProbeReadMs = 200;
    /* The writes' connection among rows, into *out; false while none is
     * known or it is not listed. */
    bool take(const std::vector<TcpRow> &rows, TcpRow *out);
    /* A read at now_ms: the writes' connection among rows added to s's
     * connection fields (low_kb, undrained_ms, timeouts, probe_ms, cwnd). */
    void read(const std::vector<TcpRow> &rows, int64_t now_ms, LinkTrace::Second *s);
    /* A read of tables (paths) at now_ms, into s as read() has it: every
     * table while the writes' connection is not known or no longer where it
     * was, else only the table that lists it, as far as its row. */
    void poll(const std::vector<std::string> &tables, int64_t now_ms, LinkTrace::Second *s);
    /* The connection's send queue at the last read, when that was at most
     * kGapMs ago; -1: not known. */
    int64_t queue(int64_t now_ms) const
    {
        return !locked_.empty() && queue_ >= 0 && now_ms - read_ms_ <= kGapMs ? queue_ : -1;
    }
    /* A second ended in which the writes sent written bytes. */
    void second(uint64_t written);
    /* The writes' connection's peer, "" while none is known. */
    const std::string &peer() const { return peer_; }

private:
    std::map<std::string, uint64_t> held_;   /* each connection's summed queue in this second */
    std::map<std::string, std::string> peers_;
    std::string locked_, peer_;
    size_t table_ = 0;     /* the one that listed it last, of poll()'s */
    int64_t queue_ = -1;   /* bytes at the last read; -1: not listed */
    int64_t read_ms_ = -1;
    int64_t undrained_since_ms_ = -1;   /* its queue above LinkTrace::kDrainedKb since; -1: not */
};

}  // namespace crs

#endif
