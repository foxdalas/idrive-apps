/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "level.h"

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#ifdef __linux__
#include <sys/xattr.h>
#endif
#include <unistd.h>

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <sstream>

namespace crs {

const char *const kLevelApp = "robertn_g65_hud";

namespace {

const char kCpu[] = "/sys/fs/cgroup/cpu,cpuacct";
const char kSlice[] = "/standard.slice";
const long kServiceShares = 1024;    /* the weight systemd leaves a service */
const size_t kMaxFile = 256 * 1024;
const int kMaxLines = 20;            /* logged in one run, whoever connects how often */
const int kPaceMs = 100;             /* between two answers */

struct Fd {
    int fd;
    explicit Fd(int f) : fd(f) {}
    ~Fd() { if (fd >= 0) close(fd); }
    Fd(const Fd &) = delete;
    Fd &operator=(const Fd &) = delete;
};

/* The file name in the directory at (or a path, at AT_FDCWD); "" if there is
 * none, it is a link or it is larger than any that is read here. */
std::string slurp(int at, const std::string &name, const std::function<bool(int)> &trusted = nullptr)
{
    const Fd f(openat(at, name.c_str(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    struct stat s;
    if (f.fd < 0 || fstat(f.fd, &s) != 0 || !S_ISREG(s.st_mode))
        return "";
    if (trusted && !trusted(f.fd))
        return "";
    std::string out;
    char buf[4096];
    ssize_t n;
    while ((n = read(f.fd, buf, sizeof buf)) > 0 && out.size() <= kMaxFile)
        out.append(buf, (size_t)n);
    return n == 0 ? out : "";
}

/* Reads one JSON value to its end; the record's two members on the way. */
struct Reader {
    const std::string &s;
    size_t i = 0;
    int users = 0;
    long long user = -1;
    bool other = false;

    explicit Reader(const std::string &text) : s(text) {}
    void blank() { while (i < s.size() && strchr(" \t\r\n", s[i]) && s[i]) i++; }
    bool take(char c)
    {
        blank();
        if (i >= s.size() || s[i] != c)
            return false;
        i++;
        return true;
    }
    bool string(std::string *out)
    {
        if (!take('"'))
            return false;
        for (; i < s.size() && s[i] != '"'; i++) {
            if ((unsigned char)s[i] < 0x20)
                return false;
            if (s[i] == '\\') {
                if (++i >= s.size() || !s[i] || !strchr("\"\\/bfnrtu", s[i]))
                    return false;
                if (s[i] == 'u' && !(i + 4 < s.size() && isxdigit((unsigned char)s[i + 1]) && isxdigit((unsigned char)s[i + 2]) &&
                                     isxdigit((unsigned char)s[i + 3]) && isxdigit((unsigned char)s[i + 4])))
                    return false;
                *out += '\\';     /* kept as written */
            }
            *out += s[i];
        }
        return i < s.size() && s[i++] == '"';
    }
    /* true, false, null or a number as JSON writes one. */
    bool word(std::string *out)
    {
        const size_t from = i;
        for (const char *w : {"true", "false", "null"})
            if (s.compare(i, strlen(w), w) == 0)
                i += strlen(w);
        if (i == from) {
            const auto digits = [&] {
                const size_t a = i;
                while (i < s.size() && s[i] >= '0' && s[i] <= '9')
                    i++;
                return i - a;
            };
            if (s[i] == '-')
                i++;
            const size_t a = i, n = digits();
            if (!n || (n > 1 && s[a] == '0'))
                return false;
            if (i < s.size() && s[i] == '.' && (i++, !digits()))
                return false;
            if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
                i++;
                if (i < s.size() && (s[i] == '+' || s[i] == '-'))
                    i++;
                if (!digits())
                    return false;
            }
        }
        *out = s.substr(from, i - from);
        return true;
    }
    bool value(int depth, std::string *text)
    {
        blank();
        if (i >= s.size() || depth > 32)
            return false;
        if (s[i] == '"')
            return string(text);
        if (s[i] != '{' && s[i] != '[')
            return word(text);
        const bool object = s[i++] == '{';
        const char close = object ? '}' : ']';
        if (take(close))
            return true;
        do {
            std::string key, v;
            if (object && !(string(&key) && take(':')))
                return false;
            blank();
            const bool quoted = i < s.size() && s[i] == '"';
            if (!value(depth + 1, &v))
                return false;
            if (!object || depth)
                continue;
            if (key.find('\\') != std::string::npos)
                other = true;       /* could be one of the two, spelled another way */
            if (key == "appId")
                other |= !quoted || v != kLevelApp;
            if (key == "userId") {
                const bool number = !quoted && !v.empty() && v.size() <= 9 &&
                                    v.find_first_not_of("0123456789") == std::string::npos;
                user = number ? atoll(v.c_str()) : -1;
                users++;
            }
        } while (take(','));
        return take(close);
    }
};

std::string group_in(const std::string &cgroup)
{
    std::istringstream in(cgroup);
    for (std::string line; std::getline(in, line);) {
        const size_t a = line.find(':'), b = a == std::string::npos ? a : line.find(':', a + 1);
        if (b != std::string::npos && ("," + line.substr(a + 1, b - a - 1) + ",").find(",cpu,") != std::string::npos)
            return line.substr(b + 1);
    }
    return "";
}

/* A group's weight; -1: it cannot be read. */
long shares(const std::string &dir)
{
    const std::string s = slurp(AT_FDCWD, dir + "/cpu.shares");
    const long v = s.empty() ? 0 : atol(s.c_str());
    return v > 0 ? v : -1;
}

bool write_to(const std::string &path, const std::string &text)
{
    const Fd f(open(path.c_str(), O_WRONLY | O_NOFOLLOW | O_CLOEXEC));
    return f.fd >= 0 && write(f.fd, text.data(), text.size()) == (ssize_t)text.size();
}

/* Whether the open file or directory is the manager's and nobody else may
 * write to it. Its ACL is read, not the mode's group bits, which are its mask
 * where there is one. */
bool managers_alone(int fd, const struct stat &st, uid_t manager)
{
    if (st.st_uid != manager || (st.st_mode & S_IWOTH))
        return false;
#ifdef __linux__
    /* version 2, then tag, rights and id of each entry, little-endian */
    unsigned char acl[4 + 8 * 64];
    const ssize_t n = fgetxattr(fd, "system.posix_acl_access", acl, sizeof acl);
    if (n >= 0) {
        if (n < 4 || (n - 4) % 8 || acl[0] != 2 || acl[1] || acl[2] || acl[3])
            return false;
        for (ssize_t i = 4; i < n; i += 8) {
            const unsigned tag = acl[i] | acl[i + 1] << 8, rights = acl[i + 2] | acl[i + 3] << 8;
            const uint32_t id = acl[i + 4] | acl[i + 5] << 8 | acl[i + 6] << 16 | (uint32_t)acl[i + 7] << 24;
            const bool other = tag == 0x20 || ((tag == 0x02 || tag == 0x08) && id != manager) ||
                               (tag == 0x04 && st.st_gid != manager);
            if (other && (rights & 2))
                return false;
        }
        return true;
    }
    if (errno != ENODATA && errno != EOPNOTSUPP)
        return false;
#else
    (void)fd;
#endif
    return !(st.st_mode & S_IWGRP) || st.st_gid == manager;
}

bool under(const std::string &group, const std::string &slice)
{
    return group == slice || group.compare(0, slice.size() + 1, slice + "/") == 0;
}

/* What one service here weighs, no more than systemd's default: the least of
 * this program's own group and Maps on cluster's. Where services have no
 * groups they are in the slice itself, each thread with the default. */
long service_shares(const std::string &cpu, const std::string &own)
{
    long w = kServiceShares;
    for (const std::string &g : {own, std::string(kSlice) + "/waze-on-cluster.service"}) {
        if (g == kSlice)
            continue;
        if (g != own && access((cpu + g).c_str(), F_OK) != 0) {
            if (errno == ENOENT)
                continue;
            return -1;
        }
        const long v = shares(cpu + g);
        if (v < 0)
            return -1;
        w = std::min(w, v);
    }
    return w;
}

}  // namespace

long long json_user_id(const std::string &text)
{
    Reader r(text);
    std::string none;
    r.blank();
    if (r.i >= text.size() || text[r.i] != '{' || !r.value(0, &none))
        return -1;
    r.blank();
    return r.i == text.size() && r.users == 1 && !r.other ? r.user : -1;
}

long long level_app_user(const LevelUnit &unit, std::string *why)
{
    int at = open((unit.root + "/").c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    std::string path;
    /* Any app's number, the rear seats' too (12453 to 12700). */
    const auto apps = [](uid_t u) { return u > 12201 && u < 13000; };
    const auto trusted = [&](int fd, bool managers) {
        struct stat st;
        if (fstat(fd, &st) != 0) {
            *why = path + ": " + strerror(errno);
            return false;
        }
        if (managers ? managers_alone(fd, st, unit.manager) : !apps(st.st_uid) && !(st.st_mode & S_IWOTH))
            return true;
        char text[96];
        std::snprintf(text, sizeof text, ": user %lld, group %lld, mode %o", (long long)st.st_uid, (long long)st.st_gid,
                      (unsigned)st.st_mode & 07777);
        *why = path + text;
        return false;
    };
    bool managers = false;
    for (const char *name : {"var", "opt", "public", "oap", "oap_12201", "data", "apps"}) {
        const Fd up(at);
        path += std::string("/") + name;
        managers |= !strcmp(name, "oap_12201");
        at = up.fd < 0 ? -1 : openat(up.fd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        if (at < 0) {
            *why = path + ": " + strerror(errno);
            return -1;
        }
        if (!trusted(at, managers)) {
            close(at);
            return -1;
        }
    }
    const Fd dir(at);
    path += std::string("/") + kLevelApp + ".json";
    *why = path + ": not there or not a file";
    const std::string text = slurp(dir.fd, std::string(kLevelApp) + ".json", [&](int fd) { return trusted(fd, true); });
    if (text.empty())
        return -1;
    const long long uid = json_user_id(text);
    if (uid < (long long)unit.app_min || uid > (long long)unit.app_max) {
        *why = path + ": no app's user in it";
        return -1;
    }
    return uid;
}

LevelResult level_process(const LevelUnit &unit, pid_t pid, uid_t uid)
{
    LevelResult r;
    if (pid <= 1 || uid < unit.app_min || uid > unit.app_max) {
        r.error = "not the G65 HUD app";
        return r;
    }
    const long long app = level_app_user(unit, &r.error);
    if (app < 0 || (long long)uid != app) {
        if (app >= 0)
            r.error = "not the G65 HUD app";
        return r;
    }
    /* This directory stays that process's: once it ends, nothing in it can
     * be read, even if another gets its number. */
    const std::string id = std::to_string((long long)pid);
    const Fd proc(open((unit.root + "/proc/" + id).c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC));
    const auto group = [&] {
        struct stat st;
        return proc.fd >= 0 && fstat(proc.fd, &st) == 0 && st.st_uid == uid ? group_in(slurp(proc.fd, "cgroup")) : "";
    };
    const std::string cpu = unit.root + kCpu;
    const std::string own = group_in(slurp(AT_FDCWD, unit.root + "/proc/self/cgroup"));
    if (!under(own, kSlice)) {
        r.error = "this helper is not in standard.slice: " + (own.empty() ? "no cpu groups here" : own);
        return r;
    }
    r.to = std::string(kSlice) + "/" + kLevelApp;
    r.from = group();
    if (r.from != r.to && !under(r.from, "/oap.slice")) {
        r.error = r.from.empty() ? "its process is gone" : "in " + r.from + ", not a Store app's group";
        return r;
    }
    const long weight = service_shares(cpu, own);
    const std::string dir = cpu + r.to;
    if (weight < 0) {
        r.error = "what a service weighs is not known";
        return r;
    }
    if (mkdir(dir.c_str(), 0755) != 0 && errno != EEXIST) {
        r.error = "mkdir " + r.to + ": " + strerror(errno);
        return r;
    }
    if (shares(dir) != weight && (!write_to(dir + "/cpu.shares", std::to_string(weight) + "\n") || shares(dir) != weight)) {
        r.error = r.to + ": its weight cannot be set to " + std::to_string(weight);
        return r;
    }
    if (r.from != r.to) {
        /* Still the same process, right before its number is used. The
         * kernel gives numbers out in turn, so another cannot have it
         * within the moment that is left. */
        if (group() != r.from) {
            r.error = "its process changed meanwhile";
            return r;
        }
        const std::string procs = dir + "/cgroup.procs";
        if (!(unit.move ? unit.move(procs, pid) : write_to(procs, id))) {
            r.error = "move to " + r.to + ": " + strerror(errno);
            return r;
        }
    }
    const std::string now = group();
    if (now != r.to) {
        r.error = "moved, but it is in " + (now.empty() ? "no group: gone" : now);
        return r;
    }
    r.ok = true;
    return r;
}

namespace {

bool peer(int fd, pid_t *pid, uid_t *uid)
{
#ifdef SO_PEERCRED
    struct ucred c;
    socklen_t n = sizeof c;
    if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &c, &n) != 0)
        return false;
    *pid = c.pid;
    *uid = c.uid;
    return true;
#else
    (void)fd, (void)pid, (void)uid;
    return false;
#endif
}

/* The socket's directory: the administrator's, writable by no one else, so
 * no app can put another socket in its place. */
bool own_directory(const LevelUnit &unit, int listen_fd)
{
    struct sockaddr_un a = {};
    socklen_t n = sizeof a;
    if (getsockname(listen_fd, (struct sockaddr *)&a, &n) != 0 || a.sun_family != AF_UNIX || a.sun_path[0] != '/')
        return false;
    a.sun_path[sizeof a.sun_path - 1] = 0;
    const std::string path = a.sun_path;
    struct stat st;
    return lstat(path.substr(0, path.rfind('/')).c_str(), &st) == 0 && S_ISDIR(st.st_mode) && st.st_uid == unit.admin &&
           !(st.st_mode & (S_IWGRP | S_IWOTH));
}

}  // namespace

int level_serve(const LevelUnit &unit, int listen_fd, int idle_ms)
{
    if (!own_directory(unit, listen_fd)) {
        std::fprintf(stderr, "level: the socket's directory is not root's alone: nobody is served\n");
        return 1;
    }
    int lines = 0;
    struct pollfd p = {listen_fd, POLLIN, 0};
    while (poll(&p, 1, idle_ms) > 0) {
        const Fd c(accept(listen_fd, nullptr, nullptr));
        if (c.fd < 0)
            return 1;
        pid_t pid = 0;
        uid_t uid = 0;
        LevelResult r;
        if (peer(c.fd, &pid, &uid))
            r = level_process(unit, pid, uid);
        else
            r.error = "who asks is not known";
        const std::string line = r.ok ? "ok " + r.to + " from " + r.from : "no " + r.error;
        if (lines++ < kMaxLines)
            std::fprintf(stderr, "level: process %lld of user %lld: %s\n", (long long)pid, (long long)uid, line.c_str());
        if (send(c.fd, (line + "\n").data(), line.size() + 1, MSG_DONTWAIT | MSG_NOSIGNAL) < 0 && lines++ < kMaxLines)
            std::fprintf(stderr, "level: answer: %s\n", strerror(errno));
        poll(nullptr, 0, kPaceMs);
    }
    return 0;
}

}  // namespace crs
