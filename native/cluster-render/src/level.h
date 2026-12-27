/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The G65 HUD app's share of the processor. Store apps run in BMW's
 * oap.slice, all of them together a quarter of standard.slice's weight,
 * where this service and Maps on cluster run: with the head unit loaded, the
 * app that draws the road waited up to 2.2 s for its turn (the drive of
 * 27 Dec 2026). This puts that one app's process on the level of those two
 * services, and no higher: the same slice, the weight of one service, nice 0.
 * Only the cpu controller's group changes; its memory limit and the unit it
 * belongs to stay BMW's. README.md "The HUD app's processor share". */
#ifndef CRS_LEVEL_H
#define CRS_LEVEL_H

#include <sys/types.h>

#include <string>

namespace crs {

/* The app it is for, and its record in the Store's own directory. */
extern const char *const kLevelApp;

/* The value of the top-level "userId" of a JSON object; -1: none. */
long long json_user_id(const std::string &text);

/* The user the Store runs the app as; -1: not installed. */
long long level_app_user(const std::string &root);

/* The cpu controller's group of a process ("self" or its id), "" if there is
 * none (a head unit with other control groups). */
std::string cpu_group(const std::string &root, const std::string &proc);

/* Where an app on this service's level belongs, from this service's own
 * group: beside it, in a group of its own, if services have theirs; in the
 * slice itself if they do not. "": this service is not in standard.slice. */
std::string level_group(const std::string &own);

struct LevelResult {
    bool ok = false;
    std::string from, to, error;
};

/* Moves process pid of user uid there, if that is the app's. root: "" on the
 * unit, a directory in tests. */
LevelResult level_process(const std::string &root, pid_t pid, uid_t uid);

}  // namespace crs

#endif
