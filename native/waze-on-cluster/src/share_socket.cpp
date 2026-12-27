// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "share_socket.h"

#include <cerrno>
#include <cstdio>
#include <cstring>
#include <grp.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

namespace woc {

bool give_to_group(const std::string &path, const std::string &group, mode_t mode)
{
    if (!group.empty()) {
        const struct group *g = getgrnam(group.c_str());
        if (!g || chown(path.c_str(), (uid_t)-1, g->gr_gid) != 0)
            return false;
    }
    return chmod(path.c_str(), mode) == 0;
}

int listen_for_group(const std::string &path, const std::string &group, std::string *err)
{
    struct sockaddr_un addr;
    std::memset(&addr, 0, sizeof addr);
    addr.sun_family = AF_UNIX;
    if (path.size() >= sizeof addr.sun_path) {
        *err = "socket path too long";
        return -1;
    }
    std::strcpy(addr.sun_path, path.c_str());
    unlink(path.c_str());
    const int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0 || bind(fd, (struct sockaddr *)&addr, sizeof addr) != 0 || !give_to_group(path, group, 0660) ||
        ::listen(fd, 16) != 0) {
        *err = path + ": " + std::strerror(errno);
        if (fd >= 0) {
            close(fd);
            unlink(path.c_str());
        }
        return -1;
    }
    return fd;
}

std::string socket_peer(int fd)
{
    struct ucred c;
    socklen_t n = sizeof c;
    if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &c, &n) != 0)
        return "unknown";
    char name[64] = "?";
    if (FILE *f = std::fopen(("/proc/" + std::to_string(c.pid) + "/comm").c_str(), "r")) {
        if (std::fgets(name, sizeof name, f))
            name[std::strcspn(name, "\n")] = 0;
        std::fclose(f);
    }
    return std::string(name) + " (pid " + std::to_string(c.pid) + ", uid " + std::to_string(c.uid) + ")";
}

}  // namespace woc
