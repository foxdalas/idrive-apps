/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "link_probe.h"

#include <fcntl.h>
#include <unistd.h>

#include <algorithm>

#include "log.h"

namespace crs {

namespace {

/* Reads path piece by piece into *out until it ends or enough() says so. */
template <class Enough>
void read_until(const std::string &path, std::string *out, Enough enough)
{
    const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return;
    char buf[16384];
    for (;;) {
        const ssize_t r = ::read(fd, buf, sizeof buf);
        if (r <= 0 || out->size() > (4u << 20))
            break;
        out->append(buf, (size_t)r);
        if (enough())
            break;
    }
    close(fd);
}

}  // namespace

std::string read_table(const std::string &path)
{
    std::string out;
    read_until(path, &out, [] { return false; });
    return out;
}

bool find_tcp_row(const std::string &path, const std::string &key, TcpRow *out)
{
    /* "local>remote#inode"; a row has "local remote" */
    const size_t gt = key.find('>'), hash = key.find('#');
    if (gt == std::string::npos || hash == std::string::npos || hash < gt)
        return false;
    const std::string want = " " + key.substr(0, gt) + " " + key.substr(gt + 1, hash - gt - 1) + " ";
    std::string table;
    size_t from = 0;   /* searched as far as here */
    bool found = false;
    read_until(path, &table, [&] {
        for (;;) {
            const size_t at = table.find(want, from);
            if (at == std::string::npos) {
                from = table.size() > want.size() ? table.size() - want.size() : 0;
                return false;
            }
            const size_t end = table.find('\n', at);
            if (end == std::string::npos) {   /* the row's rest is still to come */
                from = at;
                return false;
            }
            const size_t start = table.rfind('\n', at);
            std::vector<TcpRow> rows;
            if (start != std::string::npos)
                parse_tcp_rows(table.substr(start, end + 1 - start), &rows);
            if (rows.size() == 1 && rows[0].key == key) {
                *out = rows[0];
                return found = true;
            }
            from = end;   /* the same addresses on an older socket */
        }
    });
    return found;
}

void LinkProbe::poll(const std::vector<std::string> &tables, int64_t now_ms, LinkTrace::Second *s)
{
    std::vector<TcpRow> rows;
    TcpRow mine;
    if (!locked_.empty() && table_ < tables.size() && find_tcp_row(tables[table_], locked_, &mine)) {
        rows.push_back(mine);
    } else {
        for (size_t i = 0; i < tables.size(); i++) {
            const size_t before = rows.size();
            parse_tcp_rows(read_table(tables[i]), &rows);
            for (size_t r = before; r < rows.size(); r++)
                if (!locked_.empty() && rows[r].key == locked_)
                    table_ = i;
        }
    }
    read(rows, now_ms, s);
}

bool LinkProbe::take(const std::vector<TcpRow> &rows, TcpRow *out)
{
    const TcpRow *mine = nullptr;
    for (const TcpRow &r : rows) {
        if (locked_.empty()) {
            held_[r.key] += r.queue;
            peers_[r.key] = r.peer;
        } else if (r.key == locked_) {
            mine = &r;
        }
    }
    if (!locked_.empty() && !mine) {
        log_info("upload: the TCP connection to %s is gone", peer_.c_str());
        locked_.clear();
        peer_.clear();
    }
    if (!mine)
        return false;
    *out = *mine;
    return true;
}

void LinkProbe::read(const std::vector<TcpRow> &rows, int64_t now_ms, LinkTrace::Second *s)
{
    /* the time since the last read, when reads went on; else not seen in between */
    const int64_t gap = read_ms_ >= 0 && now_ms - read_ms_ <= kGapMs ? now_ms - read_ms_ : -1;
    read_ms_ = now_ms;
    if (gap < 0)
        undrained_since_ms_ = -1;
    TcpRow r;
    queue_ = -1;
    if (!take(rows, &r)) {
        undrained_since_ms_ = -1;
        return;
    }
    queue_ = (int64_t)r.queue;
    const int64_t kb = queue_ / 1024;
    s->low_kb = s->low_kb < 0 || kb < s->low_kb ? kb : s->low_kb;
    if (kb <= LinkTrace::kDrainedKb)
        undrained_since_ms_ = -1;
    else if (undrained_since_ms_ < 0)
        undrained_since_ms_ = now_ms;
    const int64_t undrained = undrained_since_ms_ < 0 ? 0 : now_ms - undrained_since_ms_;
    s->undrained_ms = undrained > s->undrained_ms ? undrained : s->undrained_ms;
    s->timeouts = (int64_t)r.timeouts > s->timeouts ? (int64_t)r.timeouts : s->timeouts;
    s->probe_ms = (s->probe_ms > 0 ? s->probe_ms : 0) + (r.timer == 4 && gap > 0 ? std::min(gap, kProbeReadMs) : 0);
    if (r.cwnd >= 0)
        s->cwnd = s->cwnd < 0 || r.cwnd < s->cwnd ? r.cwnd : s->cwnd;
}

void LinkProbe::second(uint64_t written)
{
    std::string best;
    uint64_t most = 0;
    for (const auto &kv : held_)
        if (kv.second > most) {
            most = kv.second;
            best = kv.first;
        }
    const std::string peer = best.empty() ? "" : peers_[best];
    held_.clear();
    peers_.clear();
    if (written < kMinWritten || most < kMinHeld || !locked_.empty())
        return;
    locked_ = best;
    peer_ = peer;
    log_info("upload: the writes go over the TCP connection to %s", peer_.c_str());
}

}  // namespace crs
