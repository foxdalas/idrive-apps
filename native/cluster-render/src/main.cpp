/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* cluster-render: the one process that draws on the instrument cluster and
 * the HUD for every app (README.md). It is the RAMSES participant and the
 * display client (Dcsm2 on iDrive 7, RAMSES 27's DCSM on iDrive 8); apps and
 * native producers are its clients over a socket. Built three times
 * (unit.h): cluster-render starts the service for the head unit's
 * generation, which takes the same arguments.
 *
 *   cluster-render [-c FILE] [-s key=value]...          serve
 *   cluster-render [-c FILE] [-s key=value]... status   print the service's status */
#include "carplay_030.h"
#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#include "ceiling_memory.h"
#include "cluster_render/protocol.h"
#include "config.h"
#include "head_unit.h"
#include "log.h"
#include "refused.h"
#include "settings.h"
#include "unit.h"

using namespace crs;

/* component.json's version, given by the target build. */
#ifndef CR_VERSION
#define CR_VERSION ""
#endif

namespace {

/* The drop-ins read with the settings (main()), for the log and the
 * status once the service starts (service_config). */
std::vector<std::string> drop_in_report;

/* The mapping guard's strikes, as cluster-render 0.5.11 and older keep
 * them: nothing reads them, and the service removes the file at start. */
const char kOldStateFile[] = "/var/opt/cluster-render/state/guard.txt";

/* upload_kb_per_s set in local_conf or with -s: the ceiling, the
 * remembered one not used (ceiling_memory.h). */
bool ceiling_set = false;

}  // namespace

bool crs::service_config(const cld::Config &cfg, int generation, ServiceConfig *out, std::string *err)
{
    if (cfg.has("log_file"))
        cld::log_to_file(cfg.str("log_file"), cld::log_file_cap(cfg.num("log_file_kb")), "cluster-render", CR_VERSION);
    ServiceConfig &sc = *out;
    for (const std::string &line : drop_in_report)
        cld::log(line.compare(0, 8, "skipped ") ? 'I' : 'W', "drop-in %s", line.c_str());
    sc.drop_ins = drop_in_report;
    if (cfg.has("guard_path"))
        cld::log('W', "setting guard_path is not used; ignored");
    if (unlink(kOldStateFile) == 0)
        cld::log('I', "%s removed: its strikes are not used", kOldStateFile);
    else if (errno != ENOENT)
        cld::log('W', "%s: not removed: %s", kOldStateFile, strerror(errno));
    const bool preview030 = generation == 7 && woc::carplay_030("/usr/bin/carplay");
    if (!load_targets(cfg, generation, &sc.targets, err, preview030))
        return false;
    // Enlarge only the existing automatic hold. Its slot and lifetime
    // are still determined exclusively by the stock turn box and map.
    if (preview030) {
        for (TargetSpec &t : sc.targets)
            if (t.name == "guide_auto" && t.follows == "map" && t.scene_id == 0x010004f1) {
                t.trip_preview = true;
                t.width = 1920;
                t.height = 720;
            }
    }
    if (!load_budget(cfg, &sc.budget, err))
        return false;
    const char *const instancing_key = generation == 8 ? "id8_instancing" : "instancing";
    const long instancing = cfg.num(instancing_key);
    if (cfg.num("upload_burst_ms") < 1 || cfg.num("upload_burst_ms") > 1000 || cfg.num("fps") < 1 ||
        cfg.num("fps") > 60 || cfg.num("slow_flush_ms") < 10 || cfg.num("slow_flush_ms") > 10000 ||
        cfg.num("fade_ms") < 0 || cfg.num("fade_ms") > 5000 || (instancing != 0 && instancing != 1) ||
        std::labs(cfg.num("scene_realtime_offset_ms")) > 86400000) {
        *err = std::string("upload_burst_ms (1-1000), slow_flush_ms (10-10000), fps (1-60), fade_ms "
                           "(0-5000), scene_realtime_offset_ms (-86400000 to 86400000) or ") +
               instancing_key + " (0, 1) out of range";
        return false;
    }
    const long guard_window = cfg.num("loss_guard_window_ms"), guard_strikes = cfg.num("loss_guard_strikes"),
               guard_span = cfg.num("loss_guard_span_ms"), guard_ignition = cfg.num("loss_guard_ignition_ms");
    if (guard_window < 0 || guard_window > 60000 || guard_strikes < 0 || guard_strikes > 10 || guard_span < 1000 ||
        guard_span > 86400000 || guard_ignition < 1000 || guard_ignition > 86400000) {
        *err = "loss_guard_window_ms (0-60000), loss_guard_strikes (0-10), loss_guard_span_ms (1000-86400000) or "
               "loss_guard_ignition_ms (1000-86400000) out of range";
        return false;
    }
    const long vertex_vectors = cfg.num("uniform_vectors"), fragment_vectors = cfg.num("fragment_uniform_vectors");
    if (vertex_vectors < 128 || vertex_vectors > 4096 || fragment_vectors < 16 || fragment_vectors > 4096) {
        *err = "uniform_vectors (128-4096) or fragment_uniform_vectors (16-4096) out of range";
        return false;
    }
    const long display_fps = cfg.num("frame_display_fps"), budget_mpx = cfg.num("frame_budget_mpx_per_s"),
               budget_cpu = cfg.num("frame_budget_cpu_ms_per_s"), recover = cfg.num("frame_recover_ms");
    if (display_fps < 1 || display_fps > 240 || budget_mpx < 0 || budget_mpx > 100000 || budget_cpu < 0 ||
        budget_cpu > 1000 || recover < 1000 || recover > 3600000) {
        *err = "frame_display_fps (1-240), frame_budget_mpx_per_s (0-100000), frame_budget_cpu_ms_per_s (0-1000) or "
               "frame_recover_ms (1000-3600000) out of range";
        return false;
    }
    sc.frame_guard.display_fps = (uint32_t)display_fps;
    sc.frame_guard.gpu_px = (uint64_t)budget_mpx * 1000000;
    sc.frame_guard.cpu_us = (uint64_t)budget_cpu * 1000;
    sc.frame_guard.recover_ms = recover;
    const long canvas_rest = cfg.num("canvas_rest_ms");
    if (canvas_rest < 0 || canvas_rest > 60000) {
        *err = "canvas_rest_ms (0-60000) out of range";
        return false;
    }
    sc.canvas_rest_ms = canvas_rest;
    if (cfg.str("canvas_resolve") != "fetch" && cfg.str("canvas_resolve") != "filter") {
        *err = "canvas_resolve is fetch or filter";
        return false;
    }
    sc.vertex_uniform_vectors = (uint32_t)vertex_vectors;
    sc.fragment_uniform_vectors = (uint32_t)fragment_vectors;
    const long shader_pace = cfg.num("shader_pace_ms"), shader_burst = cfg.num("shader_burst");
    if (shader_pace < 0 || shader_pace > 2000 || shader_burst < 1 || shader_burst > 256) {
        *err = "shader_pace_ms (0-2000) or shader_burst (1-256) out of range";
        return false;
    }
    sc.shader_burst = (int)shader_burst;
    sc.shader_pace_ms = generation == 8 ? 0 : (int)shader_pace;   /* the iDrive 7 KOMBI's (README.md) */
    sc.loss_guard.window_ms = guard_window;
    sc.loss_guard.strikes = (int)guard_strikes;
    sc.loss_guard.span_ms = guard_span;
    sc.loss_guard.ignition_ms = guard_ignition;
    sc.slow_flush_ms = (int)cfg.num("slow_flush_ms");
    sc.upload_burst_ms = (int)cfg.num("upload_burst_ms");
    sc.fps = (int)cfg.num("fps");
    sc.fade_ms = (int)cfg.num("fade_ms");
    sc.instancing = instancing == 1;
    sc.socket_path = cfg.str("socket_path");
    sc.socket_mode = (unsigned)std::strtoul(cfg.str("socket_mode").c_str(), nullptr, 8);
    sc.socket_group = cfg.str("socket_group");
    sc.status_path = cfg.str("status_path");
    sc.backend = generation == 8 ? "id8" : "id7";
    sc.ceiling.path = "/var/opt/cluster-render/state/upload-ceiling";
    sc.ceiling.user_set = ceiling_set;
    sc.ceiling.firmware = firmware_id("/etc");
    sc.tcp_tables = {"/proc/net/tcp", "/proc/net/tcp6"};
    if (generation != 8) {
        sc.link_probe = true;
        sc.snmp_path = "/proc/net/snmp";
    }
    return true;
}

namespace {

/* Prints the service's status: its targets and every client's layers. */
int status(const cld::Config &cfg)
{
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un addr;
    std::memset(&addr, 0, sizeof addr);
    addr.sun_family = AF_UNIX;
    std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", cfg.str("socket_path").c_str());
    if (fd < 0 || connect(fd, (struct sockaddr *)&addr, sizeof addr) < 0) {
        std::fprintf(stderr, "cluster-render: %s: %s\n", addr.sun_path, strerror(errno));
        return 1;
    }
    const std::string m = cr::encode(cr::kJson, "{\"op\":\"status\"}");
    if (write(fd, m.data(), m.size()) != (ssize_t)m.size())
        return 1;
    std::string in;
    char buf[4096];
    for (;;) {
        ssize_t r = read(fd, buf, sizeof buf);
        if (r <= 0)
            return 1;
        in.append(buf, (size_t)r);
        size_t used = 0, len = 0;
        uint8_t type = 0;
        const char *body = nullptr;
        bool bad = false;
        while (cr::next_message(in.data(), in.size(), &used, &type, &body, &len, &bad)) {
            cr::Json j;
            if (type == cr::kJson && cr::parse_json(std::string(body, len), &j) && j["ev"] == "status") {
                std::fputs(j["text"].c_str(), stdout);
                return 0;
            }
            in.erase(0, used);
        }
        if (bad)
            return 1;
    }
}

}  // namespace

int main(int argc, char **argv)
{
    cld::log_name = "cluster-render";
    cld::Config cfg;
    define_keys(&cfg);
    std::string err;
    bool conf = false;
    int i = 1;
    for (; i + 1 < argc; i += 2) {
        const bool file = !std::strcmp(argv[i], "-c");
        if (!file && std::strcmp(argv[i], "-s"))
            break;
        if (!load_option(&cfg, file, argv[i + 1], &ceiling_set, &err)) {
            std::fprintf(stderr, "cluster-render: %s\n", err.c_str());
            return 2;
        }
        conf = conf || file;
    }
    cld::log_verbose = (int)cfg.num("verbose");
    signal(SIGPIPE, SIG_IGN);
    if (i == argc) {
        /* The drop-ins with a settings file, as local_conf, but after the
         * whole command line: -s drop_ins= reads none (settings.h). */
        if (conf)
            load_drop_ins(&cfg, 0, &drop_in_report);
        /* Before anything that reaches the cluster: the generation's
         * service, Dcsm2, vsomeip, RAMSES. */
        const std::string why = cld::head_unit_refused();
        return why.empty() ? start(cfg, argv) : serve_refused(cfg, why);
    }
    if (i + 1 == argc && !std::strcmp(argv[i], "status"))
        return status(cfg);
    std::fprintf(stderr, "usage: cluster-render [-c FILE] [-s key=value]... [status]\n");
    return 2;
}
