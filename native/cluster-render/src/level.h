/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The G65 HUD app's share of the processor. Store apps run in BMW's
 * oap.slice, all of them together a quarter of standard.slice's weight,
 * where this service and Maps on cluster run: with the head unit loaded, the
 * app that draws the road waited up to 2.2 s for its turn (the drive of
 * 27 Dec 2026). This gives that one app's process a group of its own in
 * standard.slice that weighs no more than one of those two services does.
 * Only the cpu controller's group changes: its threads' nice, its memory
 * limit and the unit it belongs to stay BMW's. README.md "The HUD app's
 * processor share". */
#ifndef CRS_LEVEL_H
#define CRS_LEVEL_H

#include <sys/types.h>

#include <functional>
#include <string>

namespace crs {

extern const char *const kLevelApp;

/* The unit; tests stand in a directory and their own user for it. */
struct LevelUnit {
    std::string root;               // before /proc, /sys and /var
    uid_t manager = 12201;          // BMW's app manager: it alone writes the record of an app
    uid_t app_min = 12203;          // the users it gives to apps on the head unit (its base.json)
    uid_t app_max = 12450;
    uid_t admin = 0;                // the owner of the socket's directory
    /* Writes pid to a group's cgroup.procs; none: the real one. */
    std::function<bool(const std::string &procs, pid_t pid)> move;
};

/* The app's user in its record: the record must be one whole JSON object
 * with one "userId" at its top, a whole number, no other app's "appId" and
 * no key spelled with an escape there. -1: not so. */
long long json_user_id(const std::string &text);

/* The user the Store runs the app as, from the record at
 * /var/opt/public/oap/oap_12201/data/apps, or -1 and why. Each directory
 * down to it is opened from the one above and never through a link, and none
 * is an app's or open to everyone. /var/opt/public/oap itself apps may write
 * to (group mgu_persist), so from oap_12201 on all must be the manager's and
 * nobody else may write there: no other user or group, by mode or by ACL. */
long long level_app_user(const LevelUnit &unit, std::string *why);

struct LevelResult {
    bool ok = false;
    std::string from, to, error;
};

/* Moves process pid of user uid there, if it is that app's, and looks that
 * it is there and what the group weighs. */
LevelResult level_process(const LevelUnit &unit, pid_t pid, uid_t uid);

/* Answers those who connect to listen_fd with one line, the kernel's word
 * (SO_PEERCRED) saying who they are, until idle_ms pass without one. Reads
 * nothing from them. */
int level_serve(const LevelUnit &unit, int listen_fd, int idle_ms);

}  // namespace crs

#endif
