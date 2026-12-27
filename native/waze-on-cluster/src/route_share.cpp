// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "route_share.h"

#include <cerrno>
#include <sys/socket.h>
#include <unistd.h>

#include "log.h"
#include "share_socket.h"

namespace woc {

namespace {

const size_t kMaxClients = 8;

bool tell(int fd, const std::string &line)
{
    return ::send(fd, line.data(), line.size(), MSG_NOSIGNAL) == (ssize_t)line.size();
}

}  // namespace

RouteShare::~RouteShare()
{
    for (const Client &c : clients_)
        close(c.fd);
    if (listen_fd_ >= 0) {
        close(listen_fd_);
        unlink(path_.c_str());
    }
}

bool RouteShare::listen(std::string *err)
{
    listen_fd_ = listen_for_group(path_, group_, err);
    return listen_fd_ >= 0;
}

void RouteShare::poll_fds(std::vector<pollfd> *fds) const
{
    /* a negative descriptor is passed over */
    fds->push_back(pollfd{full_ || clients_.size() >= kMaxClients ? -1 : listen_fd_, POLLIN, 0});
    for (const Client &c : clients_)
        fds->push_back(pollfd{c.fd, 0, 0});   /* only its end: a client says nothing */
}

void RouteShare::poll(const std::vector<pollfd> &fds, size_t first, int64_t now_ms)
{
    for (size_t i = clients_.size(); i-- > 0;)
        if (fds[first + 1 + i].revents & (POLLHUP | POLLERR))
            drop(i);
    if (!(fds[first].revents & POLLIN))
        return;
    const int fd = accept4(listen_fd_, nullptr, nullptr, SOCK_CLOEXEC | SOCK_NONBLOCK);
    if (fd < 0) {
        full_ = !clients_.empty() && (errno == EMFILE || errno == ENFILE);
        return;
    }
    clients_.push_back(Client{fd, socket_peer(fd)});
    log_info("route: read by %s", clients_.back().who.c_str());
    if (!tell(fd, "{\"ev\":\"hello\",\"version\":1}\n" + line(now_ms)))
        drop(clients_.size() - 1);
}

std::string RouteShare::line(int64_t now_ms) const
{
    return "{\"ev\":\"route\",\"age_ms\":" + std::to_string(now_ms > since_ ? now_ms - since_ : 0) +
           (fields_.empty() ? "" : "," + fields_) + "}\n";
}

void RouteShare::set(const std::string &fields, int64_t now_ms)
{
    if (fields == fields_)
        return;
    fields_ = fields;
    since_ = now_ms;
    const std::string l = clients_.empty() ? std::string() : line(now_ms);
    for (size_t i = clients_.size(); i-- > 0;)
        if (!tell(clients_[i].fd, l))
            drop(i);
}

void RouteShare::drop(size_t i)
{
    log_info("route: %s left", clients_[i].who.c_str());
    close(clients_[i].fd);
    clients_.erase(clients_.begin() + (long)i);
    full_ = false;
}

}  // namespace woc
