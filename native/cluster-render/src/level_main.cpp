/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* cluster-render-level: started by its socket when the G65 HUD app connects,
 * moves that app's process (level.h), answers with one line and ends after
 * some seconds without another. Runs as root, since only root may move
 * another user's process. It reads nothing from a client: who connected is the
 * kernel's word (SO_PEERCRED), and any other app is refused. */
#include <dirent.h>
#include <errno.h>
#include <poll.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <string>

#include "level.h"

namespace {

const int kListenFd = 3;        /* systemd's first socket */
const int kIdleMs = 10000;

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

/* Every thread at nice 0, as the services on that level; the first's before. */
int even_nice(const std::string &root, pid_t pid)
{
    errno = 0;
    const int was = getpriority(PRIO_PROCESS, (id_t)pid);
    DIR *d = opendir((root + "/proc/" + std::to_string((long long)pid) + "/task").c_str());
    if (!d)
        return was;
    while (struct dirent *e = readdir(d)) {
        const int tid = atoi(e->d_name);
        if (tid > 0 && getpriority(PRIO_PROCESS, (id_t)tid) != 0)
            setpriority(PRIO_PROCESS, (id_t)tid, 0);
    }
    closedir(d);
    return was;
}

void serve(int fd, const std::string &root)
{
    pid_t pid = 0;
    uid_t uid = 0;
    crs::LevelResult r;
    if (peer(fd, &pid, &uid))
        r = crs::level_process(root, pid, uid);
    else
        r.error = "who asks is not known";
    std::string line;
    if (r.ok) {
        const int nice = even_nice(root, pid);
        line = "ok " + r.to + " from " + r.from + " nice " + std::to_string(nice);
    } else {
        line = "no " + r.error;
    }
    std::fprintf(stderr, "level: process %lld of user %lld: %s\n", (long long)pid, (long long)uid, line.c_str());
    line += "\n";
    if (send(fd, line.data(), line.size(), MSG_DONTWAIT | MSG_NOSIGNAL) < 0)
        std::fprintf(stderr, "level: answer: %s\n", strerror(errno));
}

}  // namespace

int main(int argc, char **argv)
{
    /* --root DIR: the tests' /proc, /sys and /var. */
    const std::string root = argc == 3 && !strcmp(argv[1], "--root") ? argv[2] : "";
    const char *fds = getenv("LISTEN_FDS");
    if (!fds || atoi(fds) != 1) {
        std::fprintf(stderr, "level: started by cluster-render-level.socket only\n");
        return 2;
    }
    struct pollfd p = {kListenFd, POLLIN, 0};
    while (poll(&p, 1, kIdleMs) > 0) {
        const int fd = accept(kListenFd, nullptr, nullptr);
        if (fd < 0)
            return 1;
        serve(fd, root);
        close(fd);
    }
    return 0;
}
