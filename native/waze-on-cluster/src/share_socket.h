// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* What the sockets other tools and apps read from have in common
 * (picture_share.h, route_share.h). */
#ifndef WOC_SHARE_SOCKET_H
#define WOC_SHARE_SOCKET_H

#include <sys/types.h>

#include <string>

namespace woc {

/* Mode and group of a path made for the readers. */
bool give_to_group(const std::string &path, const std::string &group, mode_t mode);
/* A listening stream socket at path, mode 0660 for group, replacing what an
 * earlier run left there; -1 and err if it can't be. */
int listen_for_group(const std::string &path, const std::string &group, std::string *err);
/* Who a client is, for the log. */
std::string socket_peer(int fd);

}  // namespace woc

#endif
