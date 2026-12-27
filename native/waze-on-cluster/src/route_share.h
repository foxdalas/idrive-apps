// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* RouteShare: the phone's next manoeuvres for other tools and apps
 * (README.md "The phone's next manoeuvres"). BMW's navigation passes on a
 * distance in steps of up to 100 m and one angle of a roundabout; the phone
 * says more (guidance_hook.h).
 *
 * A client connects to the socket and reads lines of JSON, the newest first
 * and then each change. A client that leaves its socket full is dropped.
 * Main thread only. */
#ifndef WOC_ROUTE_SHARE_H
#define WOC_ROUTE_SHARE_H

#include <poll.h>
#include <stddef.h>
#include <stdint.h>

#include <string>
#include <vector>

namespace woc {

class RouteShare {
public:
    /* The socket path, for group. */
    RouteShare(const std::string &path, const std::string &group) : path_(path), group_(group) {}
    ~RouteShare();
    RouteShare(const RouteShare &) = delete;
    RouteShare &operator=(const RouteShare &) = delete;

    bool listen(std::string *err);

    /* For poll(): the listening socket and each client's, appended; then
     * what came on them, from fds[first..]. */
    void poll_fds(std::vector<pollfd> *fds) const;
    void poll(const std::vector<pollfd> &fds, size_t first, int64_t now_ms);

    /* The fields of the newest route line (PhoneGuidance::route()), "" for
     * no route of a phone's; told to the clients when they change. */
    void set(const std::string &fields, int64_t now_ms);

private:
    std::string line(int64_t now_ms) const;
    void drop(size_t i);

    std::string path_, group_, fields_;
    int64_t since_ = 0;      /* when fields_ came */
    int listen_fd_ = -1;
    bool full_ = false;      /* no descriptor for another client, until one leaves */
    struct Client {
        int fd;
        std::string who;     /* for the log */
    };
    std::vector<Client> clients_;
};

}  // namespace woc

#endif
