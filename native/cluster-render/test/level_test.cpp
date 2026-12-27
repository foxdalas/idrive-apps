/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The G65 HUD app's processor group (src/level.h) on a directory that stands
 * for the unit's /proc, /sys and /var; on Linux its answers over a
 * real socket too. */
#include "level.h"

#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#ifdef __linux__
#include <sys/xattr.h>
#endif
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
static const char kRecord[] = "/var/opt/public/oap/oap_12201/data/apps/robertn_g65_hud.json";
static const char kTo[] = "/standard.slice/robertn_g65_hud";

/* The unit in a directory: this program in a group of its own, the app
 * (this process and its user) in BMW's background group, a mover that does
 * what the kernel does with a number written to cgroup.procs. */
static LevelUnit unit(const std::string &root, const std::string &own = "/standard.slice/cluster-render-level.service")
{
    const std::string pid = std::to_string(getpid());
    put(root + "/proc/self/cgroup", "11:memory:/x\n4:cpu,cpuacct:" + own + "\n1:name=systemd:/standard.slice/y.service\n");
    put(root + "/proc/" + pid + "/cgroup", "7:cpuset:/\n4:cpu,cpuacct:/oap.slice/oap-background.slice\n");
    put(root + kRecord, "{\"appId\":\"robertn_g65_hud\",\"settings\":{\"userId\":1},\"userId\": " + std::to_string(getuid()) +
        ",\"x\":[]}\n");
    put(root + kSys + "/cluster-render-level.service/cpu.shares", "1024\n");
    put(root + kSys + "/robertn_g65_hud/cpu.shares", "1024\n");
    put(root + kSys + "/robertn_g65_hud/cgroup.procs", "");
    LevelUnit u;
    u.root = root;
    u.manager = u.app_min = u.app_max = u.admin = getuid();
    u.move = [root](const std::string &procs, pid_t p) {
        const size_t at = procs.find("/standard.slice");
        put(procs, std::to_string((long long)p));
        put(root + "/proc/" + std::to_string((long long)p) + "/cgroup",
            "4:cpu,cpuacct:" + procs.substr(at, procs.rfind('/') - at) + "\n");
        return true;
    };
    return u;
}

static LevelResult ask(const LevelUnit &u) { return level_process(u, getpid(), getuid()); }

static void user_id()
{
    ok("user: at the top", json_user_id("{\"userId\":12217}") == 12217);
    ok("user: not a nested one", json_user_id("{\"a\":{\"userId\":1},\"b\":[{\"userId\":2}],\"userId\" : 3 }\n") == 3);
    ok("user: not a value or an escaped key", json_user_id("{\"a\":\"userId\",\"\\\"userId\":5}") == -1);
    for (const char *bad : {"{\"userId\":\"7\"}", "{\"userId\":7.5}", "{\"userId\":-7}", "{\"userId\":7e1}", "{\"userId\":77", "", "7",
                            "{\"userId\":7,\"userId\":7}", "{\"userId\":7}{", "{\"userId\":7,}", "{\"userId\":7,\"a\":[1,}",
                            "{\"userId\":7,\"a\":\"x}", "{\"userId\":7 \"a\":1}", "{\"userId\":7,\"a\":nil}", "[{\"userId\":7}]",
                            "{\"userId\":1234567890}", "{\"userId\":07}", "{\"userId\":7,\"a\":01}", "{\"userId\":7,\"a\":1.}", "{\"userId\":7,\"a\":-}",
                            "{\"userId\":7,\"a\":\"\\u12g4\"}", "{\"userId\":7,\"\\u0075serId\":8}", "{\"userId\":7,\"a\":truex}", "{\"appId\":\"other\",\"userId\":7}"})
        if (json_user_id(bad) != -1)
            ok((std::string("user: refused: ") + bad).c_str(), false);
    ok("user: the rest may be any JSON", json_user_id("{\"a\":[-0.5e+3,true,null,\"\\u00fc\\n\",{}],\"userId\":7,\"b\":{\"\\u0061\":[]}}") == 7);
    ok("user: only a whole record, one number, no other app's", true);
}

static void record()
{
    TestDir d;
    LevelUnit u = unit(d.path());
    std::string why;
    ok("record: the app's user", level_app_user(u, &why) == (long long)getuid());
    chmod((d.path() + kRecord).c_str(), 0666);
    ok("record: not one everyone may write", level_app_user(u, &why) == -1 && why.find("mode 666") != std::string::npos);
    chmod((d.path() + kRecord).c_str(), 0640);
    chmod((d.path() + "/var/opt/public/oap").c_str(), 0777);
    ok("record: nor under a directory everyone may write", level_app_user(u, &why) == -1);
    chmod((d.path() + "/var/opt/public/oap").c_str(), 0770);
    ok("record: apps' group may write above the manager's", level_app_user(u, &why) == (long long)getuid());
    const std::string apps = d.path() + "/var/opt/public/oap/oap_12201/data/apps";
    chmod(apps.c_str(), 0770);
    ok("record: not where another group may write", level_app_user(u, &why) == -1 && why.find("mode 770") != std::string::npos);
    chmod(apps.c_str(), 0750);
    chmod((d.path() + kRecord).c_str(), 0660);
    ok("record: nor one it may write", level_app_user(u, &why) == -1);
    chmod((d.path() + kRecord).c_str(), 0640);
#ifdef __linux__
    /* An ACL: owner rw, user 6 with the rights given, group r, mask rw, others none. */
    for (const unsigned char rights : {4, 6}) {
        const unsigned char acl[] = {2, 0, 0, 0, 1, 0, 6, 0, 255, 255, 255, 255, 2, 0, rights, 0, 6, 0, 0, 0,
                                     4, 0, 4, 0, 255, 255, 255, 255, 16, 0, 6, 0, 255, 255, 255, 255,
                                     32, 0, 0, 0, 255, 255, 255, 255};
        if (setxattr((d.path() + kRecord).c_str(), "system.posix_acl_access", acl, sizeof acl, 0) != 0) {
            std::printf("     no ACLs on this file system: not tested\n");
            break;
        }
        ok(rights == 4 ? "record: an ACL that lets another read, with write in its mask" : "record: not one an ACL lets another write",
           (level_app_user(u, &why) == (long long)getuid()) == (rights == 4));
        removexattr((d.path() + kRecord).c_str(), "system.posix_acl_access");
        chmod((d.path() + kRecord).c_str(), 0640);
    }
#endif
    u.manager++;
    ok("record: not the manager's", level_app_user(u, &why) == -1);
    u.manager--;
    u.app_min = u.app_max = getuid() + 1;
    ok("record: not a user of an app", level_app_user(u, &why) == -1);
    u.app_min = u.app_max = getuid();
    const std::string data = d.path() + "/var/opt/public/oap/oap_12201/data";
    ok("record: never through a link", rename(data.c_str(), (data + "2").c_str()) == 0 &&
       symlink("data2", data.c_str()) == 0 && level_app_user(u, &why) == -1);
}

static void moves()
{
    const std::string pid = std::to_string(getpid());
    {
        TestDir d;
        LevelUnit u = unit(d.path());
        const LevelResult r = ask(u);
        ok("move: to a group of its own", r.ok && r.to == kTo && r.from == "/oap.slice/oap-background.slice" &&
           get(d.path() + kSys + "/robertn_g65_hud/cgroup.procs") == pid);
        u.move = [](const std::string &, pid_t) { return false; };
        ok("move: there already, nothing moved", ask(u).ok);
        ok("move: another user is refused", !level_process(u, getpid(), getuid() + 1).ok);
        ok("move: a process that is gone", !level_process(u, 999999, getuid()).ok);
        put(d.path() + "/proc/" + pid + "/cgroup", "4:cpu,cpuacct:/interaction.slice/interaction-hmi.slice\n");
        ok("move: never out of another group", !ask(u).ok);
        put(d.path() + "/proc/" + pid + "/cgroup", "4:cpu,cpuacct:/oap.slice2\n");
        ok("move: nor out of one of a like name", !ask(u).ok);
    }
    {
        TestDir d;
        LevelUnit u = unit(d.path());
        u.move = [](const std::string &, pid_t) { return true; };
        ok("move: not said done when it is not", !ask(u).ok);
        u.move = [](const std::string &, pid_t) { return false; };
        ok("move: refused by the kernel", !ask(u).ok);
    }
}

static void weight()
{
    TestDir d;
    LevelUnit u = unit(d.path());
    const std::string mine = d.path() + kSys + "/robertn_g65_hud/cpu.shares";
    put(mine, "4096\n");
    ok("weight: a heavier group left over is set right", ask(u).ok && atoi(get(mine).c_str()) == 1024);
    put(d.path() + kSys + "/waze-on-cluster.service/cpu.shares", "512\n");
    ok("weight: no more than Maps on cluster", ask(u).ok && atoi(get(mine).c_str()) == 512);
    put(d.path() + kSys + "/waze-on-cluster.service/cpu.shares", "9999\n");
    ok("weight: nor than a service by default", ask(u).ok && atoi(get(mine).c_str()) == 1024);
    put(d.path() + kSys + "/waze-on-cluster.service/cpu.shares", "");
    ok("weight: not known, not moved", !ask(u).ok);
    TestDir e;
    u = unit(e.path(), "/standard.slice");
    ok("weight: a group of its own where services have none", ask(u).ok);
    put(e.path() + "/proc/self/cgroup", "4:cpu,cpuacct:/system.slice/x.service\n");
    ok("weight: this program elsewhere: refused", !ask(u).ok);
    put(e.path() + "/proc/self/cgroup", "0::/standard.slice/x.service\n");
    ok("weight: other control groups (iDrive 8): refused", !ask(u).ok);
}

#ifdef __linux__
static std::string answer(const std::string &path)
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

static void serves()
{
    TestDir d;
    const std::string dir = d.path() + "/run", sock = dir + "/s";
    const LevelUnit u = unit(d.path());
    mkdir(dir.c_str(), 0755);
    const int l = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un a = {};
    a.sun_family = AF_UNIX;
    sock.copy(a.sun_path, sizeof a.sun_path - 1);
    ok("serve: a socket for it", bind(l, (struct sockaddr *)&a, sizeof a) == 0 && listen(l, 4) == 0);
    chmod(dir.c_str(), 0777);
    ok("serve: nobody where everyone may put a socket", level_serve(u, l, 0) == 1);
    chmod(dir.c_str(), 0755);
    std::fflush(stdout);
    const pid_t child = fork();
    if (child == 0)
        _exit(level_serve(u, l, 1000));
    ok("serve: who connects, by the kernel's word", answer(sock) == std::string("ok ") + kTo +
       " from /oap.slice/oap-background.slice\n");
    put(d.path() + kRecord, "{\"userId\":4242}");
    ok("serve: another app is refused", answer(sock).find("no ") == 0);
    int st = 1;
    waitpid(child, &st, 0);
    ok("serve: ends when nobody asks", st == 0);
    close(l);
}
#endif

int main()
{
    /* A Store app never runs as root, and is refused if it does. */
    if (getuid() == 0 && (setgid(65533) != 0 || setuid(65534) != 0)) {
        std::perror("setuid");
        return 1;
    }
    umask(022);
    user_id();
    record();
    moves();
    weight();
#ifdef __linux__
    serves();
#endif
    std::printf(failures ? "FAILED\n" : "level ok\n");
    return failures != 0;
}
