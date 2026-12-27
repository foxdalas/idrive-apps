/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "level.h"

#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdlib>
#include <sstream>

namespace crs {

const char *const kLevelApp = "robertn_g65_hud";

namespace {

const char kCpu[] = "/sys/fs/cgroup/cpu,cpuacct";
const char kSlice[] = "/standard.slice";
const size_t kMaxFile = 256 * 1024;

/* A regular file, not through a link; "" if there is none or it is larger. */
std::string slurp(const std::string &path)
{
    const int fd = open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0)
        return "";
    std::string out;
    struct stat st;
    if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode)) {
        char buf[4096];
        ssize_t n;
        while ((n = read(fd, buf, sizeof buf)) > 0 && out.size() <= kMaxFile)
            out.append(buf, (size_t)n);
        if (n != 0)
            out.clear();
    }
    close(fd);
    return out;
}

}  // namespace

long long json_user_id(const std::string &s)
{
    int depth = 0;
    std::string word;
    bool key = false;   /* word is a string just read at depth 1 */
    for (size_t i = 0; i < s.size(); i++) {
        const char c = s[i];
        if (c == '"') {
            word.clear();
            for (i++; i < s.size() && s[i] != '"'; i++) {
                if (s[i] == '\\')
                    i++;
                if (i < s.size())
                    word += s[i];
            }
            key = depth == 1;
            continue;
        }
        if (c == ' ' || c == '\t' || c == '\n' || c == '\r')
            continue;
        if (c == ':' && key && word == "userId") {
            i = s.find_first_not_of(" \t\r\n", i + 1);
            size_t end = i;
            while (end < s.size() && s[end] >= '0' && s[end] <= '9')
                end++;
            const bool number = i != std::string::npos && end > i && end - i <= 9 && end < s.size() &&
                                strchr(",} \t\r\n", s[end]);
            return number ? atoll(s.substr(i, end - i).c_str()) : -1;
        }
        key = false;
        if (c == '{' || c == '[')
            depth++;
        else if (c == '}' || c == ']')
            depth--;
    }
    return -1;
}

long long level_app_user(const std::string &root)
{
    const long long uid = json_user_id(slurp(root + "/var/opt/public/oap/oap_12201/data/apps/" + kLevelApp + ".json"));
    return uid > 0 ? uid : -1;
}

std::string cpu_group(const std::string &root, const std::string &proc)
{
    std::istringstream in(slurp(root + "/proc/" + proc + "/cgroup"));
    for (std::string line; std::getline(in, line);) {
        const size_t a = line.find(':'), b = a == std::string::npos ? a : line.find(':', a + 1);
        if (b == std::string::npos)
            continue;
        if (("," + line.substr(a + 1, b - a - 1) + ",").find(",cpu,") != std::string::npos)
            return line.substr(b + 1);
    }
    return "";
}

std::string level_group(const std::string &own)
{
    if (own == kSlice)
        return own;
    const std::string in = std::string(kSlice) + "/";
    return own.compare(0, in.size(), in) == 0 ? in + kLevelApp : "";
}

LevelResult level_process(const std::string &root, pid_t pid, uid_t uid)
{
    LevelResult r;
    const std::string id = std::to_string((long long)pid);
    const long long app = level_app_user(root);
    if (app < 0 || pid <= 1 || (long long)uid != app) {
        r.error = "not the G65 HUD app";
        return r;
    }
    struct stat st;
    if (stat((root + "/proc/" + id).c_str(), &st) != 0 || st.st_uid != uid) {
        r.error = "its process is gone";
        return r;
    }
    r.from = cpu_group(root, id);
    r.to = level_group(cpu_group(root, "self"));
    if (r.from.empty() || r.to.empty()) {
        r.error = "no such processor groups here";
        return r;
    }
    if (r.from == r.to) {
        r.ok = true;
        return r;
    }
    /* Only out of BMW's group for Store apps, never from anywhere else. */
    if (r.from.compare(0, 11, "/oap.slice/") != 0 && r.from != "/oap.slice") {
        r.error = "in " + r.from + ", not a Store app's group";
        return r;
    }
    const std::string dir = root + kCpu + r.to;
    /* A new group's weight is the default, a service's. */
    if (mkdir(dir.c_str(), 0755) != 0 && errno != EEXIST) {
        r.error = "mkdir " + r.to + ": " + strerror(errno);
        return r;
    }
    const int fd = open((dir + "/cgroup.procs").c_str(), O_WRONLY | O_CLOEXEC);
    const bool moved = fd >= 0 && write(fd, id.data(), id.size()) == (ssize_t)id.size();
    if (!moved)
        r.error = "move to " + r.to + ": " + strerror(errno);
    if (fd >= 0)
        close(fd);
    r.ok = moved;
    return r;
}

}  // namespace crs
