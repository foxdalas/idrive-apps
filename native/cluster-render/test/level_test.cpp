/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The G65 HUD app's processor group (src/level.h) on a directory that stands
 * for the unit's /proc, /sys and /var; on Linux the program too, started as
 * its socket unit starts it (argv[1]). */
#include "level.h"

#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

#include <cstdlib>
#include <fstream>
#include <sstream>

#include "test_dir.h"
#include "test_ok.h"

using namespace crs;

static void put(const std::string &path, const std::string &text)
{
    for (size_t i = path.find('/', 1); i != std::string::npos; i = path.find('/', i + 1))
        mkdir(path.substr(0, i).c_str(), 0755);
    std::ofstream(path) << text;
}

static std::string get(const std::string &path)
{
    std::ifstream f(path);
    std::stringstream s;
    s << f.rdbuf();
    return s.str();
}

static const char kSys[] = "/sys/fs/cgroup/cpu,cpuacct/standard.slice";

/* The unit: this service in a group of its own, the app (this process's
 * user) in BMW's background group. */
static void unit(const std::string &root, const std::string &pid, const std::string &own)
{
    put(root + "/proc/self/cgroup", "11:memory:/x\n4:cpu,cpuacct:" + own + "\n1:name=systemd:/standard.slice/y.service\n");
    put(root + "/proc/" + pid + "/cgroup", "7:cpuset:/\n4:cpu,cpuacct:/oap.slice/oap-background.slice\n");
    put(root + "/var/opt/public/oap/oap_12201/data/apps/robertn_g65_hud.json",
        "{\"id\":\"robertn_g65_hud\",\"settings\":{\"userId\":1},\"userId\": " + std::to_string(getuid()) + ",\"x\":[]}");
    put(root + kSys + "/cgroup.procs", "");
    put(root + kSys + "/robertn_g65_hud/cgroup.procs", "");
}

static void user_id()
{
    ok("user: at the top", json_user_id("{\"userId\":12217}") == 12217);
    ok("user: not a nested one", json_user_id("{\"a\":{\"userId\":1},\"b\":[{\"userId\":2}],\"userId\" : 3 }") == 3);
    ok("user: not a value or an escaped key", json_user_id("{\"a\":\"userId\",\"\\\"userId\":5}") == -1);
    ok("user: not a string, a fraction or cut off", json_user_id("{\"userId\":\"7\"}") == -1 &&
       json_user_id("{\"userId\":7.5}") == -1 && json_user_id("{\"userId\":77") == -1 && json_user_id("") == -1);
}

static void groups()
{
    ok("group: beside a service that has its own", level_group("/standard.slice/cluster-render-level.service") ==
       "/standard.slice/robertn_g65_hud");
    ok("group: in the slice where services have none", level_group("/standard.slice") == "/standard.slice");
    ok("group: nowhere else", level_group("/system.slice/x.service").empty() && level_group("/").empty() &&
       level_group("").empty() && level_group("/standard.slice2/x").empty());
}

static void moves()
{
    const std::string pid = std::to_string(getpid());
    {
        TestDir d;
        unit(d.path(), pid, "/standard.slice/cluster-render-level.service");
        const LevelResult r = level_process(d.path(), getpid(), getuid());
        ok("move: to a group of its own", r.ok && r.to == "/standard.slice/robertn_g65_hud" &&
           r.from == "/oap.slice/oap-background.slice" &&
           get(d.path() + kSys + "/robertn_g65_hud/cgroup.procs") == pid && get(d.path() + kSys + "/cgroup.procs").empty());
        ok("move: another user is refused", !level_process(d.path(), getpid(), getuid() + 1).ok);
        ok("move: a process that is gone", !level_process(d.path(), 999999, getuid()).ok);
        put(d.path() + "/proc/" + pid + "/cgroup", "4:cpu,cpuacct:/interaction.slice/interaction-hmi.slice\n");
        ok("move: never out of another group", !level_process(d.path(), getpid(), getuid()).ok);
        put(d.path() + "/proc/" + pid + "/cgroup", "4:cpu,cpuacct:/standard.slice/robertn_g65_hud\n");
        ok("move: there already", level_process(d.path(), getpid(), getuid()).ok);
        std::remove((d.path() + "/var/opt/public/oap/oap_12201/data/apps/robertn_g65_hud.json").c_str());
        ok("move: refused with no such app", !level_process(d.path(), getpid(), getuid()).ok);
    }
    {
        TestDir d;
        unit(d.path(), pid, "/standard.slice");
        ok("move: to the slice itself", level_process(d.path(), getpid(), getuid()).ok &&
           get(d.path() + kSys + "/cgroup.procs") == pid);
        put(d.path() + "/proc/self/cgroup", "0::/standard.slice/x.service\n");
        ok("move: other control groups (iDrive 8): refused", !level_process(d.path(), getpid(), getuid()).ok);
    }
}

#ifdef __linux__
static std::string ask(const std::string &path)
{
    const int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un a = {};
    a.sun_family = AF_UNIX;
    path.copy(a.sun_path, sizeof a.sun_path - 1);
    std::string out;
    if (connect(fd, (struct sockaddr *)&a, sizeof a) == 0) {
        char buf[256];
        for (ssize_t n; (n = read(fd, buf, sizeof buf)) > 0;)
            out.append(buf, (size_t)n);
    }
    close(fd);
    return out;
}

static void program(const char *exe)
{
    TestDir d;
    const std::string pid = std::to_string(getpid()), sock = d.path() + "/s";
    unit(d.path(), pid, "/standard.slice/cluster-render-level.service");
    const int l = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un a = {};
    a.sun_family = AF_UNIX;
    sock.copy(a.sun_path, sizeof a.sun_path - 1);
    ok("program: a socket for it", bind(l, (struct sockaddr *)&a, sizeof a) == 0 && listen(l, 4) == 0);
    const pid_t child = fork();
    if (child == 0) {
        if (l != 3) {
            dup2(l, 3);
            close(l);
        }
        setenv("LISTEN_FDS", "1", 1);
        execl(exe, exe, "--root", d.path().c_str(), (char *)nullptr);
        _exit(127);
    }
    ok("program: moves who connects, by the kernel's word",
       ask(sock).find("ok /standard.slice/robertn_g65_hud from /oap.slice/oap-background.slice nice ") == 0 &&
       get(d.path() + kSys + "/robertn_g65_hud/cgroup.procs") == pid);
    put(d.path() + "/var/opt/public/oap/oap_12201/data/apps/robertn_g65_hud.json", "{\"userId\":4242}");
    ok("program: refuses another app", ask(sock) == "no not the G65 HUD app\n");
    kill(child, SIGTERM);
    waitpid(child, nullptr, 0);
    close(l);
}
#endif

int main(int argc, char **argv)
{
    /* A Store app never runs as root, and is refused if it does. */
    if (getuid() == 0 && (setgid(65534) != 0 || setuid(65534) != 0)) {
        std::perror("setuid");
        return 1;
    }
    user_id();
    groups();
    moves();
#ifdef __linux__
    if (argc > 1)
        program(argv[1]);
#else
    (void)argc, (void)argv;
#endif
    std::printf(failures ? "FAILED\n" : "level ok\n");
    return failures != 0;
}
