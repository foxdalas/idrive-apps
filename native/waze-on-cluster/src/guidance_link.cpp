// SPDX-License-Identifier: GPL-3.0-or-later
#include "guidance_link.h"

#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <pwd.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

#include <cstring>
#include <fstream>

#include <vector>

#include <vsomeip/vsomeip.hpp>

#include "arrival.h"
#include "hud_sources.h"
#include "lane_guidance.h"
#include "cluster_nav_view.h"
#include "log.h"
#include "route_box.h"

namespace woc {

namespace {

const vsomeip::service_t kService = 0xFB1B;   /* GuidanceEventList */
const vsomeip::instance_t kInstance = 0x0080;
const vsomeip::major_version_t kMajor = 5;
const vsomeip::event_t kEvent = 0x8002;        /* the route box of each screen */
const vsomeip::eventgroup_t kGroup = 0x0002;
const vsomeip::service_t kGuidance = 0xFB1A;   /* Guidance */
const vsomeip::major_version_t kGuidanceMajor = 7;
const vsomeip::service_t kKombi = 0xB51B;   /* KombiIF */
const vsomeip::instance_t kKombiInstance = 0x0001;
const vsomeip::major_version_t kKombiMajor = 1;
const vsomeip::event_t kShowTimeDate = 0x801E;   /* statusShowTimeDate: the car's clock (arrival.h) */
const vsomeip::event_t kKombi5 = 0x8037;   /* statusConfigurationKombi5: the cluster's navigation view (cluster_nav_view.h) */
const vsomeip::eventgroup_t kKombiGroup = 0x0001;   /* every KombiIF field */
const vsomeip::service_t kVehicle = 0xB510;
const vsomeip::instance_t kVehicleInstance = 1;
const vsomeip::major_version_t kVehicleMajor = 1;
const vsomeip::event_t kUnits = 0x802E;   /* statusNewCurrentUnitsStatusExt (arrival.h) */
const vsomeip::eventgroup_t kVehicleGroup = 1;
const char kAppName[] = "woc-guidance";
const char kVsomeipLib[] = "libvsomeip3.so.3";
/* The users of carplay and aapd, whose hooks send to the socket */
const char *const kHookUsers[] = {"cia_13002", "cia_13006"};
/* The largest datagram a hook sends: aapd's payload and its header */
const size_t kHookDatagram = 60 * 1024 + 16;
/* Datagrams taken at most each pass */
const int kHookBurst = 64;
/* finalDestinationInfo in the log: its length and its fixed part, the
 * bytes the card reads (arrival.h), never what follows (the destination's
 * position and more); a change of that part at most once a minute, or
 * once every 10 s when what the card shows of it changes */
const std::chrono::seconds kDestinationLogEvery(60), kDestinationLogMin(10);
/* Route box event kinds and units not known yet, each logged once: at most
 * this many of each */
const size_t kMaxLogged = 64;

int64_t steady_ms()
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

/* vsomeip's runtime from the unit's library, loaded now (vsomeip_v3::
 * runtime::get(), the one function of it called by name); null and why when
 * it cannot be. */
std::shared_ptr<vsomeip::runtime> load_runtime(std::string *err)
{
    void *lib = dlopen(kVsomeipLib, RTLD_NOW | RTLD_GLOBAL);
    if (!lib) {
        const char *e = dlerror();
        *err = std::string(kVsomeipLib) + " not loaded (" + (e ? e : "no reason given") + ")";
        return nullptr;
    }
    using Get = std::shared_ptr<vsomeip::runtime> (*)();
    const Get get = reinterpret_cast<Get>(dlsym(lib, "_ZN10vsomeip_v37runtime3getEv"));
    if (!get) {
        *err = std::string(kVsomeipLib) + " has no vsomeip_v3::runtime::get()";
        return nullptr;
    }
    return get();
}

/* A big-endian u32 payload (an enum), or -1 when it is shorter. */
int u32_payload(const vsomeip::byte_t *d, vsomeip::length_t n)
{
    if (!d || n < 4)
        return -1;
    const uint32_t v = (uint32_t)d[0] << 24 | (uint32_t)d[1] << 16 | (uint32_t)d[2] << 8 | (uint32_t)d[3];
    return v > 0xFFFF ? 0xFFFF : (int)v;
}

std::string hex(const vsomeip::byte_t *d, size_t n)
{
    static const char digits[] = "0123456789abcdef";
    std::string out;
    out.reserve(n * 2);
    for (size_t i = 0; i < n; i++) {
        out += digits[d[i] >> 4];
        out += digits[d[i] & 15];
    }
    return out;
}

}  // namespace

const int64_t GuidanceLink::kSettleMs;

GuidanceLink::GuidanceLink()
{
    if (pipe2(wake_, O_NONBLOCK | O_CLOEXEC) < 0)
        wake_[0] = wake_[1] = -1;
}

GuidanceLink::~GuidanceLink()
{
    stop();
    if (hook_fd_ >= 0) {
        close(hook_fd_);
        unlink(hook_path_.c_str());
    }
    if (wake_[0] >= 0) close(wake_[0]);
    if (wake_[1] >= 0) close(wake_[1]);
}

void GuidanceLink::wake()
{
    char c = 0;
    ssize_t n = write(wake_[1], &c, 1);
    (void)n;
}

/* Only used with the target's own catalogue (patch/lane_profile.js).
 * The same Guidance major version has different event IDs across builds. */
void GuidanceLink::set_lane_profile(const std::string &profile)
{
    if (profile == "off")
        return;
    std::string selected = profile;
    if (profile == "auto") {
        std::ifstream in("/run/waze-on-cluster/lanes.profile");
        if (!(in >> selected) || selected.size() > 32) {
            log_warn("guidance: lane catalogue missing or unsupported, keeping default fields");
            return;
        }
    }
    GuidanceProfile ids;
    if (!lane_profile(selected, &ids)) {
        log_warn("guidance: invalid lane profile, keeping default fields");
        return;
    }
    fields_ = {{0x8002, 2, "guidanceState"}};
    auto add = [&](uint16_t group, const char *name) {
        fields_.push_back({static_cast<uint16_t>(0x8000 | group), group, name});
    };
    add(ids.provider, "guidingProvider");
    add(ids.destination, "finalDestinationInfo");
    add(ids.lanes, "currentLaneGuiding");
    lane_order_ = ids.order;
    log_info("guidance: lane profile %s", selected.c_str());
}

bool GuidanceLink::start(std::string *err)
{
    if (wake_[0] < 0) {
        *err = "pipe failed";
        return false;
    }
    const std::shared_ptr<vsomeip::runtime> rt = load_runtime(err);
    if (!rt)
        return false;
    std::string hook_err;
    if (!hook_path_.empty() && !open_hook(&hook_err))
        log_warn("guidance: no socket for the phone's own guidance (%s): the card shows the route box only", hook_err.c_str());
    /* No VSOMEIP_CONFIGURATION: the unit's /etc/vsomeip, as the HMI and
     * cluster-render have it. */
    app_ = rt->create_application(kAppName);
    if (!app_ || !app_->init()) {
        app_.reset();
        *err = "vsomeip application did not initialise";
        return false;
    }
    app_->register_availability_handler(
        kService, kInstance, [this](vsomeip::service_t, vsomeip::instance_t, bool up) { on_availability(up); },
        vsomeip::ANY_MAJOR, vsomeip::ANY_MINOR);
    app_->register_message_handler(kService, kInstance, kEvent,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_message(m); });
    app_->register_subscription_status_handler(
        kService, kInstance, kGroup, kEvent,
        [](const vsomeip::service_t, const vsomeip::instance_t, const vsomeip::eventgroup_t, const vsomeip::event_t,
           const uint16_t code) {
            if (code == 0)
                log_info("guidance: the navigation's route box subscribed");
            else
                log_warn("guidance: the route box's subscription refused (%u)", (unsigned)code);
        },
        true);
    app_->register_availability_handler(
        kGuidance, kInstance, [this](vsomeip::service_t, vsomeip::instance_t, bool up) { on_guide_availability(up); },
        vsomeip::ANY_MAJOR, vsomeip::ANY_MINOR);
    app_->register_message_handler(kGuidance, kInstance, fields_[0].event,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_guiding(m, false); });
    app_->register_message_handler(kGuidance, kInstance, fields_[1].event,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_guiding(m, true); });
    app_->register_message_handler(kGuidance, kInstance, fields_[2].event,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_destination(m); });
    if (fields_.size() == 4)
        app_->register_message_handler(kGuidance, kInstance, fields_[3].event,
                                       [this](const std::shared_ptr<vsomeip::message> &m) { on_lanes(m); });
    for (const auto &f : fields_) {
        const char *name = f.name;
        app_->register_subscription_status_handler(
            kGuidance, kInstance, f.group, f.event,
            [name](const vsomeip::service_t, const vsomeip::instance_t, const vsomeip::eventgroup_t,
                   const vsomeip::event_t, const uint16_t code) {
                if (code == 0)
                    log_info("guidance: the navigation's %s subscribed", name);
                else
                    log_warn("guidance: the navigation's %s: subscription refused (%u)", name, (unsigned)code);
            },
            true);
    }
    app_->register_availability_handler(
        kKombi, kKombiInstance, [this](vsomeip::service_t, vsomeip::instance_t, bool up) { on_kombi_availability(up); },
        vsomeip::ANY_MAJOR, vsomeip::ANY_MINOR);
    app_->register_message_handler(kKombi, kKombiInstance, kShowTimeDate,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_clock(m); });
    app_->register_message_handler(kKombi, kKombiInstance, kKombi5,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_nav_view(m); });
    app_->register_subscription_status_handler(
        kKombi, kKombiInstance, kKombiGroup, kShowTimeDate,
        [](const vsomeip::service_t, const vsomeip::instance_t, const vsomeip::eventgroup_t, const vsomeip::event_t,
           const uint16_t code) {
            if (code == 0)
                log_info("guidance: the car's clock (KombiIF statusShowTimeDate) subscribed");
            else
                log_warn("guidance: the car's clock: subscription refused (%u): no arrival time", (unsigned)code);
        },
        true);
    app_->register_availability_handler(
        kVehicle, kVehicleInstance,
        [this](vsomeip::service_t, vsomeip::instance_t, bool up) {
            std::lock_guard<std::mutex> lock(mutex_);
            if (up && !vehicle_up_)
                vehicle_up_since_ = std::chrono::steady_clock::now();
            vehicle_up_ = up;
        },
        kVehicleMajor, vsomeip::ANY_MINOR);
    app_->register_message_handler(kVehicle, kVehicleInstance, kUnits,
                                   [this](const std::shared_ptr<vsomeip::message> &m) { on_units(m); });
    if (observe_hud_)
        observe_start();
    app_->request_service(kService, kInstance, kMajor, vsomeip::ANY_MINOR);
    app_->request_service(kGuidance, kInstance, kGuidanceMajor, vsomeip::ANY_MINOR);
    app_->request_service(kKombi, kKombiInstance, kKombiMajor, vsomeip::ANY_MINOR);
    app_->request_service(kVehicle, kVehicleInstance, kVehicleMajor, vsomeip::ANY_MINOR);
    std::shared_ptr<vsomeip::application> app = app_;
    thread_ = std::thread([app] { app->start(); });
    log_info("guidance: vsomeip application %s, waiting for the navigation's route box (0x%04x.0x%04x)", kAppName,
             (unsigned)kService, (unsigned)kInstance);
    return true;
}

// A service has one availability handler and one lifetime, even when
// multiple fields share its event group. Guidance and KombiIF are
// already managed by the regular route-box and clock subscriptions.
bool GuidanceLink::owns_service(const Observer &o) const
{
    if (o.service == kKombi || o.service == kGuidance)
        return false;
    for (const auto &other : observers_) {
        if (&other == &o)
            break;
        if (other.service == o.service && other.instance == o.instance)
            return false;
    }
    return true;
}

void GuidanceLink::observe_start()
{
    for (auto &o : observers_) {
        app_->register_message_handler(o.service, o.instance, o.event,
            [this, &o](const std::shared_ptr<vsomeip::message> &m) { observe_sample(o, m); });
        if (!owns_service(o))
            continue;
        app_->register_availability_handler(o.service, o.instance,
            [this](vsomeip::service_t service, vsomeip::instance_t instance, bool up) {
                std::lock_guard<std::mutex> lock(mutex_);
                const int64_t offered = up ? steady_ms() : -1;
                bool changed = false;
                for (auto &field : observers_) {
                    if (field.service != service || field.instance != instance || up == (field.offered >= 0))
                        continue;
                    field.offered = offered;
                    field.last_log = -1;
                    changed = true;
                    log_info("hud030: %s %s", field.name, up ? "offered" : "gone");
                }
                if (changed) {
                    if (service == 0xfb0c)
                        marker_signal_.fix(-1, 0);
                    if (service == 0xb50e)
                        alerts_.disconnected();
                    wake();
                }
            }, o.major, vsomeip::ANY_MINOR);
        app_->request_service(o.service, o.instance, o.major, vsomeip::ANY_MINOR);
    }
    log_info("hud030: observing scene, gnss, speed, selection, checkControl, displayedCC, warningRequest and emergencyRequest");
}

void GuidanceLink::observe_poll(bool kombi, bool guide)
{
    const auto now = steady_ms();
    for (auto &o : observers_) {
        // Only this loop starts subscriptions. Never hold the callback
        // lock across a vsomeip call. The routing manager handles reconnects.
        if (o.requested)
            continue;
        if (o.service == kKombi) {
            if (!kombi)
                continue;
        } else if (o.service == kGuidance) {
            if (!guide)
                continue;
        } else {
            std::lock_guard<std::mutex> lock(mutex_);
            if (o.offered < 0 || now - o.offered < kSettleMs)
                continue;
        }
        o.requested = true;
        app_->request_event(o.service, o.instance, o.event, std::set<vsomeip::eventgroup_t>{o.group},
                            vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
        if (o.service != kKombi)
            app_->subscribe(o.service, o.instance, o.group, o.major, o.event);
        log_info("hud030: %s requested", o.name);
    }
}

GuidanceLink::HudState GuidanceLink::hud_state()
{
    std::lock_guard<std::mutex> lock(mutex_);
    const int64_t now = steady_ms();
    return {marker_signal_.state(now), card_.provider(), card_.guiding(), on_hook_.load(),
            card_.bmw_route(), alerts_.blocked(), hud_route_.current(now)};
}

void GuidanceLink::observe_sample(Observer &o, const std::shared_ptr<vsomeip::message> &msg)
{
    auto pl = msg ? msg->get_payload() : nullptr;
    const auto p = pl ? pl->get_data() : nullptr;
    const size_t n = p ? pl->get_length() : 0;
    HudSources::Scene scene{};
    const char *scene_failure = nullptr;
    int fix = -1;
    bool valid = false;
    switch (o.service) {
    case kGuidance: valid = n == 1 && p[0] <= 1; break;
    case 0xfb09: valid = HudSources::scene(p, n, &scene, &scene_failure); break;
    case 0xfb0c: fix = HudSources::fix(p, n); valid = fix >= 0; break;
    case 0xb519:
        // Only count two-byte Check Control reports. Do not retain or
        // log message numbers, or assume a particular idle number.
        valid = n == 2 && (o.event == 0x803d || !(p[0] == 255 && p[1] == 255));
        break;
    case kKombi:
        if (o.event == 0x801a)
            valid = n == 12 && p[0] <= 3 && p[3] <= 7 && p[11] <= 7;
        else
            valid = (o.event == 0x8001 && n == 10) || (o.event == 0x8036 && n == 8);
        break;
    }
    const char *warning_name = nullptr;
    bool blocked = false;
    unsigned seen, decoded;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        const auto now = steady_ms();
        seen = ++o.received;
        // Process every update before the logging rate limit. Ignore
        // delayed notifications after a service has gone away.
        const auto before = marker_signal_.state(now);
        bool changed = false;
        if (o.service == 0xfb0c)
            marker_signal_.fix(o.offered >= 0 ? fix : -1, now);
        if (o.service == kKombi && o.event == 0x801a)
            marker_signal_.selection(kombi_up_ ? p : nullptr, n);
        if (o.service == 0xb50e && o.event == 0x8041) {
            auto &warning = alerts_.warning;
            const int last = warning.symbol;
            valid = warning.update(o.offered >= 0 ? p : nullptr, n);
            warning_name = warning.name();
            changed = warning.symbol != last;
        } else if (o.service == 0xb50e && o.event == 0x8036) {
            auto &emergency = alerts_.emergency;
            const int last = emergency.display;
            valid = emergency.update(o.offered >= 0 ? p : nullptr, n);
            warning_name = emergency.name();
            changed = emergency.display != last;
        }
        blocked = alerts_.blocked();
        changed |= marker_signal_.state(now) != before;
        if (changed)
            wake();
        o.decoded += valid;
        decoded = o.decoded;
        const int interval = o.service == kKombi ? 500 : o.service == 0xfb09 ? 2000 : 10000;
        if (!changed && o.last_log >= 0 && now - o.last_log < interval)
            return;
        o.last_log = now;
    }
    // Never log a payload, GPS coordinates, object IDs or vehicle speed.
    log_info("hud030: %s seen=%u decoded=%u bytes=%zu layout=%s", o.name, seen, decoded, n, valid ? "ok" : "unknown");
    if (scene_failure)
        log_info("hud030: scene rejected at %s", scene_failure);
    if (warning_name)
        log_info("hud030: %s=%s blocked=%d", o.event == 0x8036 ? "emergency" : "warning", warning_name, int(blocked));
    if (!valid)
        return;
    if (o.service == kGuidance)
        log_info("hud030: %s=%u provider=%d", o.name, unsigned(p[0]), provider());
    else if (o.service == 0xfb09)
        log_info("hud030: display=%u lanes=%u available=%u objects=%u following=%u acc=%u maneuver=%u",
                 scene.display, scene.lanes, scene.available, scene.objects, scene.following, scene.acc, scene.maneuver);
    else if (o.service == kKombi && o.event == 0x801a)
        log_info("hud030: backlight=%u mode=%u additional=%u display=0x%08x standby=%u sport=%u",
                 unsigned(p[0]), unsigned(p[3]), unsigned(p[11]), unsigned(HudSources::word(p + 6)),
                 unsigned(p[5]), unsigned(p[10]));
    else if (o.service == 0xfb0c)
        log_info("hud030: fix=%d", fix);
}

void GuidanceLink::stop()
{
    if (!app_)
        return;
    bool subscribed, guide_subscribed, kombi_subscribed, vehicle_subscribed;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        subscribed = subscribed_;
        guide_subscribed = guide_subscribed_;
        kombi_subscribed = kombi_subscribed_;
        vehicle_subscribed = vehicle_subscribed_;
    }
    if (vehicle_subscribed) {
        app_->unsubscribe(kVehicle, kVehicleInstance, kVehicleGroup, kUnits);
        app_->release_event(kVehicle, kVehicleInstance, kUnits);
    }
    if (kombi_subscribed) {
        app_->unsubscribe(kKombi, kKombiInstance, kKombiGroup);
        app_->release_event(kKombi, kKombiInstance, kShowTimeDate);
        app_->release_event(kKombi, kKombiInstance, kKombi5);
    }
    if (subscribed) {
        app_->unsubscribe(kService, kInstance, kGroup);
        app_->release_event(kService, kInstance, kEvent);
    }
    if (guide_subscribed) {
        for (const auto &f : fields_) {
            app_->unsubscribe(kGuidance, kInstance, f.group);
            app_->release_event(kGuidance, kInstance, f.event);
        }
    }
    if (observe_hud_) {
        for (auto &o : observers_) {
            if (o.requested) {
                if (o.service != kKombi)
                    app_->unsubscribe(o.service, o.instance, o.group, o.event);
                app_->release_event(o.service, o.instance, o.event);
            }
        }
        for (const auto &o : observers_) {
            if (owns_service(o))
                app_->release_service(o.service, o.instance);
        }
    }
    app_->release_service(kService, kInstance);
    app_->release_service(kGuidance, kInstance);
    app_->release_service(kKombi, kKombiInstance);
    app_->release_service(kVehicle, kVehicleInstance);
    app_->clear_all_handler();
    app_->stop();
    if (thread_.joinable())
        thread_.join();
    app_.reset();
}

bool GuidanceLink::open_hook(std::string *err)
{
    sockaddr_un a;
    std::memset(&a, 0, sizeof a);
    a.sun_family = AF_UNIX;
    if (hook_path_.size() >= sizeof a.sun_path) {
        *err = hook_path_ + ": too long";
        return false;
    }
    std::memcpy(a.sun_path, hook_path_.c_str(), hook_path_.size() + 1);
    const int fd = socket(AF_UNIX, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    const int on = 1;
    struct stat st;
    /* a socket an earlier run left: this one replaces it */
    if (lstat(hook_path_.c_str(), &st) == 0 && S_ISSOCK(st.st_mode))
        unlink(hook_path_.c_str());
    if (fd < 0 || bind(fd, reinterpret_cast<const sockaddr *>(&a), sizeof a) != 0 ||
        chmod(hook_path_.c_str(), 0666) != 0 || setsockopt(fd, SOL_SOCKET, SO_PASSCRED, &on, sizeof on) != 0) {
        *err = hook_path_ + ": " + std::strerror(errno);
        if (fd >= 0)
            close(fd);
        return false;
    }
    hook_fd_ = fd;
    hook_uids_ = {0, (uint32_t)getuid()};
    for (const char *u : kHookUsers)
        if (const passwd *pw = getpwnam(u))
            hook_uids_.insert((uint32_t)pw->pw_uid);
    hook_buf_.resize(kHookDatagram);
    log_info("guidance: listening for the phone's own guidance on %s", hook_path_.c_str());
    return true;
}

void GuidanceLink::read_hook(int64_t now)
{
    for (int i = 0; hook_fd_ >= 0 && i < kHookBurst; i++) {
        iovec iov = {hook_buf_.data(), hook_buf_.size()};
        union {
            cmsghdr h;
            char b[CMSG_SPACE(sizeof(ucred))];
        } c;
        msghdr m;
        std::memset(&m, 0, sizeof m);
        m.msg_iov = &iov;
        m.msg_iovlen = 1;
        m.msg_control = c.b;
        m.msg_controllen = sizeof c.b;
        const ssize_t n = recvmsg(hook_fd_, &m, MSG_DONTWAIT);
        if (n < 0)
            break;
        const cmsghdr *h = CMSG_FIRSTHDR(&m);
        if (!h || h->cmsg_level != SOL_SOCKET || h->cmsg_type != SCM_CREDENTIALS || (m.msg_flags & MSG_TRUNC))
            continue;
        ucred cr;
        std::memcpy(&cr, CMSG_DATA(h), sizeof cr);
        if (!hook_uids_.count((uint32_t)cr.uid))
            continue;
        const int pid = phone_.pid(PhoneGuidance::CarPlay);
        const int state = phone_.carplay_state();
        phone_.on_datagram(hook_buf_.data(), (size_t)n, (int)cr.pid, now);
        const int next_pid = phone_.pid(PhoneGuidance::CarPlay);
        if (pid != next_pid || state != phone_.carplay_state())
            log_info("guidance: CarPlay pid %d -> %d state %d -> %d list %zu provider %d",
                     pid, next_pid, state, phone_.carplay_state(),
                     phone_.list(PhoneGuidance::CarPlay).size(), card_.provider());
    }
    /* a hook whose process ended says nothing more */
    if (now - alive_checked_ >= 1000) {
        alive_checked_ = now;
        for (PhoneGuidance::Source s : {PhoneGuidance::CarPlay, PhoneGuidance::AndroidAuto}) {
            const int pid = phone_.pid(s);
            if (pid > 0 && kill(pid, 0) != 0 && errno == ESRCH) {
                phone_.gone(s);
                log_info("guidance: %s's hook ended with its process (%d)", s == PhoneGuidance::CarPlay ? "CarPlay" : "Android Auto",
                         pid);
            }
        }
    }
}

void GuidanceLink::on_availability(bool up)
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (up == up_)
            return;
        up_ = up;
        hud_route_.clear();
        if (up)
            up_since_ = std::chrono::steady_clock::now();
        else
            card_.clear_box();   /* no box: nothing to hold either */
    }
    log_info("guidance: the navigation's route box %s", up ? "offered" : "gone");
    wake();
}

void GuidanceLink::on_guide_availability(bool up)
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (up == guide_up_)
            return;
        guide_up_ = up;
        hud_route_.clear();
        on_hook_.store(false);
        if (up) {
            guide_up_since_ = std::chrono::steady_clock::now();
        } else {
            card_.set_state(-1);
            box_delay_.reset();
            card_.set_provider(-1);
            provider_.store(-1);
            guiding_.store(-1);
            bmw_route_.store(false);
            arrival_.clear();
            phone_.reset_lanes();
        }
    }
    log_info("guidance: the navigation's Guidance service %s", up ? "offered" : "gone");
    wake();
}

void GuidanceLink::on_kombi_availability(bool up)
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (up == kombi_up_)
            return;
        kombi_up_ = up;
        hud_route_.clear();
        marker_signal_.selection(nullptr, 0);
        if (up) {
            kombi_up_since_ = std::chrono::steady_clock::now();
        } else {
            clock_.clear();   /* not known: the next payload shows no arrival time */
            nav_view_.store(-1);
        }
    }
    log_info("guidance: KombiIF (the car's clock) %s", up ? "offered" : "gone");
}

void GuidanceLink::on_nav_view(const std::shared_ptr<vsomeip::message> &msg)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    if (!pl)
        return;
    const vsomeip::byte_t *d = pl->get_data();
    const size_t n = pl->get_length();
    const int v = cluster_nav_view(d, n);
    /* the first payload logged whatever it holds, then each change */
    if (nav_view_.exchange(v) == v && nav_view_logged_)
        return;
    nav_view_logged_ = true;
    log_info("guidance: the cluster's navigation view (statusConfigurationKombi5), %zu bytes: %s (%s)", n,
             hex(d, n < 16 ? n : 16).c_str(),
             v == kNavViewOff ? "Off" : v == kNavViewRoutePreview ? "Route preview" : v == kNavViewMap ? "Map view"
                                      : v == kNavViewAssisted ? "Assisted Driving View" : "not known");
    wake();
}

void GuidanceLink::on_clock(const std::shared_ptr<vsomeip::message> &msg)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    if (!pl)
        return;
    const vsomeip::byte_t *d = pl->get_data();
    const size_t n = pl->get_length();
    const int sod = show_time_date(d, n);
    bool first, changed;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        first = !clock_logged_;
        clock_logged_ = true;
        const int64_t now = steady_ms();
        if (sod < 0)
            clock_.clear();   /* out of range: no sample */
        else
            clock_.set(sod, now);
        /* a payload is checked as it comes; one that came before the clock
         * was known, once it is (ArrivalShown) */
        changed = sod >= 0 && arrival_.clock(clock_.now(arrival_ms_));
        note_check();
    }
    if (first)
        log_info("guidance: the car's clock (statusShowTimeDate), %zu bytes: %s (%s)", n,
                 hex(d, n < 16 ? n : 16).c_str(), sod < 0 ? "not a time" : "read");
    if (changed)
        wake();
}

void GuidanceLink::on_units(const std::shared_ptr<vsomeip::message> &msg)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    if (!pl)
        return;
    bool changed;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        changed = arrival_.units(pl->get_data(), pl->get_length());
    }
    if (changed)
        wake();
}

void GuidanceLink::note_check()
{
    const ArrivalCheck c = arrival_.last_check();
    if (c == noted_check_)
        return;
    noted_check_ = c;
    switch (c) {
    case ArrivalCheck::Matches:
        log_info("guidance: the arrival time agrees with the car's clock and the time left (%+d s)", arrival_.diff_s());
        break;
    case ArrivalCheck::Corrected:
        log_info("guidance: the arrival time is %+d s off the car's clock and the time left, a time zone's: the card "
                 "shows the car's clock plus the time left",
                 arrival_.diff_s());
        break;
    case ArrivalCheck::Mismatch:
        log_info("guidance: the arrival time is %+d s off the car's clock and the time left: none shown",
                 arrival_.diff_s());
        break;
    case ArrivalCheck::NoClock:
        log_info("guidance: the car's clock not known: no arrival time shown");
        break;
    case ArrivalCheck::None:
        break;
    }
}

void GuidanceLink::on_guiding(const std::shared_ptr<vsomeip::message> &msg, bool provider)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    const int v = pl ? u32_payload(pl->get_data(), pl->get_length()) : -1;
    if (v < 0)
        return;
    int was, now, before;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        was = card_.guiding();
        before = provider ? card_.provider() : card_.state();
        if (provider)
            card_.set_provider(v);
        else
            card_.set_state(v);
        if (before != v) {
            hud_route_.clear();
            // A new provider can arrive after take() published the old
            // phone instruction but before the HUD samples its state.
            // Revalidate the source at the next take() before projecting.
            on_hook_.store(false);
            if (provider)
                phone_.reset_lanes();
            else
                phone_.clear_lanes();
            card_.clear_lanes();
        }
        now = card_.guiding();
        guiding_.store(now);
        bmw_route_.store(card_.bmw_route());
        arrival_.guiding(was, now);
        if (provider) {
            if (before != v)
                box_delay_.reset();
            arrival_.provider(before, v);
            provider_.store(v);
        }
    }
    if (v == before)
        return;
    log_info("guidance: the navigation's %s %d", provider ? "guidingProvider" : "guidanceState", v);
    if (now != was)
        log_info("guidance: the navigation %s", now == 1 ? "guides" : now == 0 ? "does not guide" : "guiding not known");
    wake();
}

void GuidanceLink::on_lanes(const std::shared_ptr<vsomeip::message> &msg)
{
    const auto pl = msg ? msg->get_payload() : nullptr;
    const char *failure = "missing";
    auto rows = pl ? lane_rows(pl->get_data(), pl->get_length(), lane_order_ == 3, &failure) : LaneRows();
    const uint64_t event = rows.id;
    auto &row = rows.current;
    const bool two = !rows.next.empty();
    const size_t bytes = pl ? pl->get_length() : 0;
    const std::string marks = preview_030_ ? lane_marks(row) + "/" + lane_marks(rows.next) : "-";
    const char *reason = row.empty() ? (pl && pl->get_length() == 5 ? "empty" : failure ? failure : "unsupported") :
                         two ? "two-rows" : "one-row";
    if (two && (!preview_030_ || !rows.ordered)) {
        reason = "unconfirmed-sequence";
        row.clear();
    }
    if (lane_order_ >= 2 && !conventional_row(row)) {
        reason = "ambiguous-order";
        row.clear();
    }
    if (lane_order_ >= 2 && !conventional_row(rows.next))
        rows.next.clear();
    if (lane_order_ < 0) {
        std::reverse(row.begin(), row.end());
        std::reverse(rows.next.begin(), rows.next.end());
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!guide_up_ || card_.provider() != 1) {
            row.clear();
            reason = "inactive-provider";
        }
        if (last_decode_ != reason || last_muted_ != rows.muted || last_lane_marks_ != marks || last_lane_bytes_ != bytes) {
            last_decode_ = reason;
            last_muted_ = rows.muted;
            last_lane_marks_ = marks;
            last_lane_bytes_ = bytes;
            log_info("guidance: lane field %s, %zu bytes, muted=%u marks=%s", reason, bytes, rows.muted, marks.c_str());
        }
        if (lane_window_ms_ < 0)
            lane_window_ms_ = steady_ms();
        ++lane_events_;
        if (!row.empty()) {
            ++lane_nonempty_;
            if (row == last_row_)
                ++lane_repeats_;
        }
        last_row_ = row;
        if (last_lane_count_ != (int)row.size()) {
            last_lane_count_ = (int)row.size();
            log_info("guidance: currentLaneGuiding: %d supported lanes (%s)", last_lane_count_,
                     lane_order_ ? "experimental" : "observe only");
        }
        if (!lane_order_)
            return;
        const auto now = steady_ms();
        phone_.set_lanes(row, now, event, preview_030_, rows.next, rows.gap);
        if (phone_.pick(card_.provider()) < 0)
            card_.set_lanes(row, now, event);
        else
            card_.clear_lanes();
    }
    wake();
}

void GuidanceLink::on_destination(const std::shared_ptr<vsomeip::message> &msg)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    if (!pl)
        return;
    const vsomeip::byte_t *d = pl->get_data();
    const size_t n = pl->get_length();
    const size_t fixed = n < kArrivalFixedBytes ? n : kArrivalFixedBytes;
    const std::string bytes(reinterpret_cast<const char *>(d), fixed);
    const auto now = std::chrono::steady_clock::now();
    bool log_it, changed, has_distance, has_duration;
    std::string arrival;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        arrival_ms_ = steady_ms();
        changed = arrival_.set(d, n, clock_.now(arrival_ms_));
        note_check();
        arrival = arrival_.time();
        has_distance = !arrival_.distance().empty();
        has_duration = !arrival_.left().empty();
        const auto since = now - destination_logged_at_;
        log_it = bytes != logged_destination_ &&
                 (logged_destination_.empty() || since >= kDestinationLogEvery || (changed && since >= kDestinationLogMin));
        if (log_it) {
            logged_destination_ = bytes;
            destination_logged_at_ = now;
        }
    }
    if (log_it && observe_hud_)
        log_info("hud030: destinationValid=%d provider=%d", HudEvents::destination(d, n), provider());
    if (log_it)
        log_info("guidance: finalDestinationInfo, %zu bytes, the first %zu: %s (arrival %s, distance %s, duration %s)",
                 n, fixed, hex(d, fixed).c_str(), arrival.empty() ? "none" : arrival.c_str(),
                 has_distance ? "available" : "missing", has_duration ? "available" : "missing");
    if (changed)
        wake();
}

void GuidanceLink::observe_views(const uint8_t *p, size_t n, const std::vector<RouteBoxEvent> &cluster)
{
    HudEvents sample;
    HudEvents::Span main;
    if (!HudEvents::parse(p, n, &sample, &main)) {
        // Keep fallback tags separate from the complete ViewsUpdate counts.
        const auto now = steady_ms();
        std::lock_guard<std::mutex> lock(mutex_);
        if (hud_bad_ms_ < 0 || now - hud_bad_ms_ >= 5000) {
            std::string tags;
            for (const auto &event : cluster)
                tags += " " + std::to_string(event.kind);
            log_info("hud030: views layout unknown bytes=%zu provider=%d cluster tags%s", n, provider(), tags.c_str());
            hud_bad_ms_ = now;
        }
        sample.bad = 1;
    }
    std::lock_guard<std::mutex> lock(mutex_);
    const auto now = steady_ms();
    const int source = provider();
    if (sample.bad || !up_ || !guide_up_ || card_.guiding() != 1) {
        if (hud_route_.current(now).kind != Maneuver::None)
            wake();
        hud_route_.clear();
    } else if (hud_route_.update(p, n, main, now)) {
        wake();
    }
    if (hud_provider_ != source) {
        hud_events_ = {};
        hud_provider_ = source;
        hud_log_ms_ = -1;
    }
    auto &v = hud_events_;
    const bool first = (sample.links && !v.links) || (sample.valid && !v.valid) || (sample.bad && !v.bad) ||
                       (sample.main_views && !v.main_views) || (sample.all_views && !v.all_views);
    bool new_kind = false;
    for (unsigned i = 0; i < 23; ++i)
        new_kind |= sample.kinds[i] && !v.kinds[i];
    v.add(sample);
    if (!first && !new_kind && hud_log_ms_ >= 0 && now - hud_log_ms_ < 10000)
        return;
    hud_log_ms_ = now;
    log_info("hud030: route provider=%d main=%u all=%u maneuver=%d", source,
             v.main_views, v.all_views, int(hud_route_.current(now).kind));
    std::string counts;
    for (unsigned i = 0; i < 23; ++i)
        if (v.kinds[i])
            counts += " " + std::to_string(i) + "=" + std::to_string(v.kinds[i]);
    log_info("hud030: provider=%d views=%u events=%u bad=%u nil=%u links=%u valid=%u other=%u tags%s",
             source, v.views, v.events, v.bad, v.nil, v.links, v.valid, v.other, counts.c_str());
}

void GuidanceLink::on_message(const std::shared_ptr<vsomeip::message> &msg)
{
    const std::shared_ptr<vsomeip::payload> pl = msg ? msg->get_payload() : nullptr;
    if (!pl) {
        if (observe_hud_)
            observe_views(nullptr, 0, {});
        return;
    }
    std::vector<RouteBoxEvent> events;
    const bool cluster = parse_route_box(pl->get_data(), pl->get_length(), kClusterRouteBox, &events);
    if (observe_hud_)
        observe_views(pl->get_data(), pl->get_length(), events);
    if (!cluster)
        return;   /* about other screens only */
    Maneuver m;
    const bool whole = route_box_maneuver(events, &m);
    {
        std::lock_guard<std::mutex> lock(mutex_);
        notifications_++;
        if (!events.empty()) {
            const RouteBoxEvent &e = events.front();
            const uint32_t key = (e.kind & 0xFFFF) << 16 | (e.direction & 0xFFFF);
            if (!event_known(e.kind, e.direction) && !logged_events_.count(key) &&
                logged_events_.size() + new_events_.size() < kMaxLogged)
                new_events_.insert(key);
            if (e.kind != kRouteBoxEmpty && !unit_known(e.unit) && !logged_units_.count(e.unit) &&
                logged_units_.size() + new_units_.size() < kMaxLogged)
                new_units_.insert(e.unit);
        }
        /* the list mid-rebuild: the box keeps what it had */
        if (whole)
            card_.set_box(m, steady_ms());
    }
    wake();
}

bool GuidanceLink::take(Maneuver *m)
{
    if (!app_)
        return false;
    char buf[64];
    while (read(wake_[0], buf, sizeof buf) > 0) {
    }
    bool subscribe = false, guide_subscribe = false, kombi_subscribe = false, vehicle_subscribe = false;
    bool changed = false, first = false;
    int source = -1;
    std::set<uint32_t> events, units;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        const auto now = std::chrono::steady_clock::now();
        if (up_ && !subscribed_ && now - up_since_ >= std::chrono::milliseconds(kSettleMs)) {
            subscribed_ = true;
            subscribe = true;
        }
        if (guide_up_ && !guide_subscribed_ && now - guide_up_since_ >= std::chrono::milliseconds(kSettleMs)) {
            guide_subscribed_ = true;
            guide_subscribe = true;
        }
        if (kombi_up_ && !kombi_subscribed_ && now - kombi_up_since_ >= std::chrono::milliseconds(kSettleMs)) {
            kombi_subscribed_ = true;
            kombi_subscribe = true;
        }
        if (vehicle_up_ && !vehicle_subscribed_ && now - vehicle_up_since_ >= std::chrono::milliseconds(kSettleMs)) {
            vehicle_subscribed_ = true;
            vehicle_subscribe = true;
        }
        if (notifications_ && !first_logged_) {
            first_logged_ = true;
            first = true;
        }
        events.swap(new_events_);
        units.swap(new_units_);
        logged_events_.insert(events.begin(), events.end());
        logged_units_.insert(units.begin(), units.end());
        /* the phone's own guidance while its hook reports, else the box's,
         * each pass, as a hold's time runs out too (guided_card.h) */
        const int64_t now_ms = steady_ms();
        read_hook(now_ms);
        source = phone_.pick(card_.provider());
        const int pid = phone_.pid(PhoneGuidance::CarPlay);
        const bool waiting = preview_030_ &&
            box_delay_.waiting(card_.provider(), source == PhoneGuidance::CarPlay, pid, now_ms);
        if (waiting)
            source = -2;   // no instruction until CarPlay resumes or the delay ends
        if (hook_source_ != source)
            log_info("guidance: source %d -> %d, provider %d, CarPlay pid %d state %d list %zu",
                     hook_source_, source, card_.provider(), pid, phone_.carplay_state(),
                     phone_.list(PhoneGuidance::CarPlay).size());
        Maneuver shown;
        if (source >= 0) {
            card_.clear_lanes();
            const std::vector<Maneuver> &list = phone_.list((PhoneGuidance::Source)source);
            if (!list.empty())
                shown = list.front();
            if (source == PhoneGuidance::CarPlay) {
                shown.lanes = phone_.lanes(now_ms);
                if (shown.has_lanes())
                    shown.next_lanes = phone_.next_lanes();
            }
        } else if (!waiting) {
            shown = card_.shown(now_ms);
        }
        carplay_step_ = source == PhoneGuidance::CarPlay && !phone_.list(PhoneGuidance::CarPlay).empty()
                            ? phone_.carplay_step() : -1;
        route_ = phone_.route(card_.provider());
        const std::string step = source == PhoneGuidance::CarPlay ? phone_.step_log() : std::string();
        if (!step.empty() && step + std::to_string(carplay_step_) != step_said_) {
            step_said_ = step + std::to_string(carplay_step_);
            log_info("guidance: CarPlay's next step: %s", step.c_str());
        }
        on_hook_.store(source >= 0);
        // The destination still belongs to the same provider during
        // a short transition. Never retain the previous instruction.
        const bool carplay_trip = preview_030_ && card_.provider() == 1 && card_.guiding() == 1;
        if ((shown.kind != Maneuver::None || waiting || carplay_trip) && card_.guiding() != 0) {
            shown.arrival = arrival_.time();
            shown.remaining = arrival_.left();
            shown.trip_distance = arrival_.distance();
        }
        // A decoded row may still be rejected or expire before the next
        // turn. Record that decision even if the image stays unchanged.
        const char *reason = waiting ? "source-gap" :
                             source == PhoneGuidance::CarPlay ? phone_.lane_reason(now_ms) :
                             source < 0 ? card_.lane_reason(now_ms) : "other-provider";
        if (last_lane_count_ != reported_lane_count_ || shown.lanes != published_.lanes ||
            shown.next_lanes != published_.next_lanes || reported_lane_reason_ != reason || (last_lane_count_ > 0 && shown.kind != published_.kind)) {
            reported_lane_count_ = last_lane_count_;
            reported_lane_reason_ = reason;
            log_info("guidance: card input: maneuver %d, received %d lanes, selected %zu, following %zu, source %d, %s",
                     (int)shown.kind, last_lane_count_, shown.lanes.size(), shown.next_lanes.size(), source, reason);
        }
        if (lane_window_ms_ >= 0 && (now_ms - lane_window_ms_ >= 60000 || card_.provider() != 1)) {
            log_info("guidance: lanes over %lld ms: %u notifications, %u supported rows, %u identical repeats",
                     (long long)(now_ms - lane_window_ms_), lane_events_, lane_nonempty_, lane_repeats_);
            lane_events_ = lane_nonempty_ = lane_repeats_ = 0;
            lane_window_ms_ = -1;
            if (card_.provider() != 1)
                last_row_.clear();
        }
        if (shown != published_) {
            published_ = shown;
            *m = shown;
            changed = true;
        }
    }
    if (subscribe) {
        /* outside the lock: vsomeip may call the handlers from here */
        app_->request_event(kService, kInstance, kEvent, std::set<vsomeip::eventgroup_t>{kGroup},
                            vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
        app_->subscribe(kService, kInstance, kGroup, kMajor);
        log_info("guidance: asking for the route box, its service offered %lld s ago",
                 (long long)(kSettleMs / 1000));
    }
    if (guide_subscribe) {
        for (const auto &f : fields_) {
            app_->request_event(kGuidance, kInstance, f.event, std::set<vsomeip::eventgroup_t>{f.group},
                                vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
            app_->subscribe(kGuidance, kInstance, f.group, kGuidanceMajor);
        }
        log_info("guidance: asking for whether the navigation guides and its arrival time, its Guidance service "
                 "offered %lld s ago",
                 (long long)(kSettleMs / 1000));
    }
    if (observe_hud_)
        observe_poll(kombi_subscribe, guide_subscribe);
    if (kombi_subscribe) {
        app_->request_event(kKombi, kKombiInstance, kShowTimeDate, std::set<vsomeip::eventgroup_t>{kKombiGroup},
                            vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
        app_->request_event(kKombi, kKombiInstance, kKombi5, std::set<vsomeip::eventgroup_t>{kKombiGroup},
                            vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
        app_->subscribe(kKombi, kKombiInstance, kKombiGroup, kKombiMajor);
        log_info("guidance: asking for the car's clock, KombiIF offered %lld s ago", (long long)(kSettleMs / 1000));
    }
    if (vehicle_subscribe) {
        app_->request_event(kVehicle, kVehicleInstance, kUnits, std::set<vsomeip::eventgroup_t>{kVehicleGroup},
                            vsomeip::event_type_e::ET_UNKNOWN, vsomeip::reliability_type_e::RT_UNKNOWN);
        app_->subscribe(kVehicle, kVehicleInstance, kVehicleGroup, kVehicleMajor, kUnits);
    }
    if (first)
        log_info("guidance: the first route box for the cluster came");
    if (source != hook_source_) {
        hook_source_ = source;
        if (source == -2)
            log_info("guidance: waiting for CarPlay before using the route box");
        else
            log_info("guidance: the turn card follows %s", source == PhoneGuidance::CarPlay       ? "CarPlay's own guidance"
                                                       : source == PhoneGuidance::AndroidAuto ? "Android Auto's own guidance"
                                                                                              : "the navigation's route box");
    }
    for (uint32_t k : events)
        log_info("guidance: route box event kind %u, direction %u, not known yet: a plain mark on the card",
                 (unsigned)(k >> 16), (unsigned)(k & 0xFFFF));
    for (uint32_t u : units)
        log_info("guidance: route box distance unit %u not known yet: the number alone", (unsigned)u);
    return changed;
}

}  // namespace woc
