// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Host test for the phone's next manoeuvres shared with other apps
 * (route_share.h): the newest line, with its age, for a client that joins;
 * each change once; the end of the route; a client that never reads dropped
 * without holding up the others; the end of the service and its next run. */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#include <vector>

#include "../src/route_share.h"
#include "check.h"

using namespace woc;

static int join(const std::string &path)
{
    struct sockaddr_un a;
    std::memset(&a, 0, sizeof a);
    a.sun_family = AF_UNIX;
    std::strcpy(a.sun_path, path.c_str());
    const int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK, 0);
    return fd >= 0 && connect(fd, (struct sockaddr *)&a, sizeof a) == 0 ? fd : -1;
}

static void turn(RouteShare *s, int64_t now)
{
    std::vector<pollfd> fds(2, pollfd{-1, 0, 0});   /* others' before it */
    s->poll_fds(&fds);
    ::poll(fds.data(), fds.size(), 0);
    s->poll(fds, 2, now);
}

static std::string heard(int fd)
{
    char b[4096];
    const ssize_t n = read(fd, b, sizeof b);
    return n > 0 ? std::string(b, (size_t)n) : n == 0 ? "end" : "";
}

int main()
{
    char dir[] = "/tmp/route_share_XXXXXX";
    if (!mkdtemp(dir))
        return 2;
    const std::string path = std::string(dir) + "/route.sock";
    std::string err;
    {
        RouteShare s(path, "");
        struct stat st;
        ok("it listens, for its group only", s.listen(&err) && stat(path.c_str(), &st) == 0 && (st.st_mode & 0777) == 0660);
        const int a = join(path);
        turn(&s, 1000);
        ok("no route: a line that says so", heard(a) == "{\"ev\":\"hello\",\"version\":1}\n{\"ev\":\"route\",\"age_ms\":1000}\n");
        s.set("\"metres\":300", 2000);
        s.set("\"metres\":300", 2100);
        ok("a change, told once", heard(a) == "{\"ev\":\"route\",\"age_ms\":0,\"metres\":300}\n");
        const int b = join(path);
        turn(&s, 4500);
        ok("one that joins later is told how old the newest is", heard(b) ==
           "{\"ev\":\"hello\",\"version\":1}\n{\"ev\":\"route\",\"age_ms\":2500,\"metres\":300}\n" && heard(a).empty());
        s.set("", 5000);
        ok("the route's end", heard(a) == "{\"ev\":\"route\",\"age_ms\":0}\n" && heard(b) == "{\"ev\":\"route\",\"age_ms\":0}\n");
        size_t told = 0;
        for (int i = 0; i < 20000; i++) {
            s.set("\"metres\":" + std::to_string(i), 6000 + i);
            told += heard(a).empty() ? 0 : 1;
        }
        std::string last;
        for (std::string x; !(x = heard(b)).empty() && x != "end";)
            last = x;
        ok("one that never reads is dropped, the other hears each", told == 20000 && !last.empty() && heard(b) == "end");
        close(b);
        close(a);
        turn(&s, 30000);
        std::vector<pollfd> fds;
        s.poll_fds(&fds);
        ok("nobody left", fds.size() == 1);
        std::vector<int> many;
        for (int i = 0; i < 12; i++) {
            many.push_back(join(path));
            turn(&s, 31000);
        }
        fds.clear();
        s.poll_fds(&fds);
        ok("no more than eight at a time", fds.size() == 9 && fds[0].fd == -1);
        for (int fd : many)
            close(fd);
    }
    ok("gone with the service", access(path.c_str(), F_OK) != 0);
    {
        RouteShare s(path, "");
        FILE *f = std::fopen(path.c_str(), "w");   /* left by a run that crashed */
        std::fclose(f);
        ok("the next run takes the place", s.listen(&err));
    }
    RouteShare none(std::string(200, 'x'), "");
    ok("a path too long is refused", !none.listen(&err) && !err.empty());
    rmdir(dir);
    return failures ? 1 : 0;
}
