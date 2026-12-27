/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* cluster-render-level: started by its socket when the G65 HUD app connects,
 * gives that app's process its processor share (level.h) and ends after some
 * seconds without another request. Runs as root, since only root may move
 * another user's process. */
#include <cstdio>
#include <cstdlib>

#include "level.h"

int main()
{
    const char *fds = std::getenv("LISTEN_FDS");
    if (!fds || std::atoi(fds) != 1) {
        std::fprintf(stderr, "level: started by cluster-render-level.socket only\n");
        return 2;
    }
    return crs::level_serve(crs::LevelUnit(), 3 /* systemd's first socket */, 10000);
}
