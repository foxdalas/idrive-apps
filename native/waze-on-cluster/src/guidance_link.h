// SPDX-License-Identifier: GPL-3.0-or-later
/* The BMW navigation's route box on the cluster (route_box.h), read from
 * SOME/IP the way the HMI reads it: GuidanceEventList 0xFB1B major 5,
 * instance 0x0080, event 0x8002 in eventgroup 0x0002. The turn card shows
 * its next manoeuvre while the navigation guides, CarPlay's included.
 *
 * A vsomeip application of this process ("woc-guidance", not one of the
 * unit's fixed client ids), with the unit's own /etc/vsomeip: uid 5000's
 * security policy allows requests to 0xFB1A, 0xFB1B and 0xFB1C (the unit's
 * /etc/vsomeip/5000_5000/vsomeip_security.json; cluster-render's
 * dcsm/DCSM.md "Running as uid 5000"). It only reads: no method is
 * called, nothing is offered.
 *
 * The event is requested with no type of its own (ET_UNKNOWN) and its group
 * subscribed only once the navigation has offered the service for
 * kSettleMs: a request that comes before the provider's registration, and
 * names a type, can stand in the routing manager's table in its place.
 *
 * It also reads, from the Guidance service (0xFB1A major 7, instance
 * 0x0080), which uid 5000's policy allows too, subscribed the same way:
 * whether the navigation guides, its guidanceState (event 0x8002 in
 * eventgroup 0x0002) and guidingProvider (event 0x8015 in eventgroup
 * 0x0015), each a u32, with which the card holds its manoeuvre through the
 * box's empty spells (guided_card.h) and the map steps aside while BMW's
 * own route guides (GuidedCard::bmw_route, MapFeeds::set_bmw_route); and
 * the destination's arrival time and the time left, its finalDestinationInfo
 * (event 0x8005 in eventgroup 0x0005, arrival.h). They go with the
 * navigation's manoeuvre on the card, dropped when the navigation stops
 * guiding or guidance passes from one phone to another (ArrivalShown). The
 * arrival time shows only as it checks
 * against the car's clock, KombiIF's statusShowTimeDate (0xB51B major 1,
 * instance 1, event 0x801E in eventgroup 1, which uid 5000's policy allows
 * as well), plus the time left (arrival.h),
 * once as each payload comes, its outcome kept until the next; the clock's
 * first payload is logged in hex, and each change of the check's outcome. The log has that event's length and its
 * first 26 bytes in hex, the ones the card reads, never the rest (the
 * destination's position and more): a change of them at most once a
 * minute, or once every 10 s when what the card shows changes, to check
 * their layout against a drive. From KombiIF it also reads the cluster's
 * navigation view, statusConfigurationKombi5 (event 0x8037 in the same
 * eventgroup, cluster_nav_view.h), logged with its bytes (the first payload,
 * then each change), for main's status. The arrival time follows iDrive's
 * clock format from Vehicle (0xB510 major 1, instance 1),
 * statusNewCurrentUnitsStatusExt (event 0x802E in eventgroup 1).
 *
 * vsomeip is the unit's libvsomeip3.so.3, loaded at start(), which main
 * calls when it starts: the binary does not link it, so it
 * starts on head-unit software without vsomeip 3 too.
 *
 * vsomeip's thread parses each notification and keeps the box's manoeuvre,
 * the guiding and the arrival time; fd() turns readable when one comes, and
 * take() hands the card's manoeuvre to the main loop, each pass, as the
 * hold's time runs out too. The route box's service gone, the card shows
 * and holds nothing; the Guidance service's, the guiding and the arrival
 * time are not known.
 * The log names event kinds, directions and units the card does not know
 * yet (route_box.h; the first 64 of each), and guidanceState's and
 * guidingProvider's changes, never a road.
 *
 * The phone's own guidance. While libwocpatch's hook in carplay or aapd
 * reports (guidance_hook.h), the card's manoeuvre is the phone's, whatever
 * the cluster shows: from the hook of the phone guidingProvider names, and
 * only then. The hooks send their datagrams to a socket of this process
 * (guidance_socket, made at start() and removed when this link is
 * destroyed; writable by all, each datagram taken only
 * from carplay's or aapd's user, root or this process's own, by the
 * sender's credentials). A hook reports until its process ends (checked
 * once a second) or its phone says no route is set. Otherwise, and for
 * the car's own navigation, the card shows the route box as above. The log
 * has each change of where the card's manoeuvre comes from. */
#ifndef WOC_GUIDANCE_LINK_H
#define WOC_GUIDANCE_LINK_H

#include <stdint.h>

#include <atomic>
#include <chrono>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "arrival.h"
#include "hud_events.h"
#include "hud_sources.h"
#include "route_box.h"
#include "guidance_hook.h"
#include "guided_card.h"
#include "turn_card.h"

namespace vsomeip_v3 { class application; class message; }

namespace woc {

class GuidanceLink {
public:
    static const int64_t kSettleMs = 5000;

    GuidanceLink();
    ~GuidanceLink();

    /* The hooks' socket (guidance_socket); "" none. Before start(). */
    void set_hook_socket(const std::string &path) { hook_path_ = path; }

    void observe_hud(bool enabled) { observe_hud_ = enabled; }
    struct HudState {
        HudMarkerSignal::State signal;
        int provider, guiding;
        bool hook, bmw, warning;
        Maneuver roadbook;
    };
    HudState hud_state();
    void set_preview_030(bool enabled) { preview_030_ = enabled; }
    void set_lane_profile(const std::string &profile);
    /* Starts the application and its thread. false (and why) if vsomeip
     * cannot be loaded or does not initialise: the card then shows only the
     * app's example. */
    bool start(std::string *err);
    void stop();

    /* Readable when a notification came, or a subscription may be due;
     * -1 before start. */
    int fd() const { return wake_[0]; }
    /* Readable when a hook's datagram came; -1 without the socket. */
    int hook_fd() const { return hook_fd_; }
    /* Whether the card's manoeuvre is the phone's own (a hook's), not the
     * route box's. Any thread. */
    bool on_hook() const { return on_hook_.load(); }
    // Snapshot taken on the main loop in take(), with the current instruction.
    int carplay_step() const { return carplay_step_; }
    /* The phone's next manoeuvres for other apps (PhoneGuidance::route()),
     * as of the last take(). */
    const std::string &route() const { return route_; }
    /* On the main loop, each pass: subscribes once due; true and the card's
     * manoeuvre when it changed since the last call. */
    bool take(Maneuver *m);
    /* The navigation's guidingProvider: 0 none, 1 CarPlay, 2 Android Auto,
     * ...; -1 not known. Any thread. */
    int provider() const { return provider_.load(); }
    /* Whether the navigation guides: 1, 0, -1 not known (guided_card.h).
     * Any thread. */
    int guiding() const { return guiding_.load(); }
    /* Whether BMW's own route guides (GuidedCard::bmw_route); false while
     * not known. Any thread. */
    bool bmw_route() const { return bmw_route_.load(); }
    /* The cluster's navigation view (cluster_nav_view.h), -1 not known.
     * Any thread. */
    int nav_view() const { return nav_view_.load(); }

private:
    void wake();
    void on_availability(bool up);
    void on_guide_availability(bool up);
    void on_message(const std::shared_ptr<vsomeip_v3::message> &msg);
    void on_guiding(const std::shared_ptr<vsomeip_v3::message> &msg, bool provider);
    void on_lanes(const std::shared_ptr<vsomeip_v3::message> &msg);
    void on_destination(const std::shared_ptr<vsomeip_v3::message> &msg);
    void on_kombi_availability(bool up);
    void on_clock(const std::shared_ptr<vsomeip_v3::message> &msg);
    void on_nav_view(const std::shared_ptr<vsomeip_v3::message> &msg);
    void on_units(const std::shared_ptr<vsomeip_v3::message> &msg);
    /* Logs a change of the arrival time's check (arrival.h); under mutex_. */
    void note_check();
    bool open_hook(std::string *err);
    /* Takes the hooks' datagrams; on the main loop. */
    void read_hook(int64_t now);

    int wake_[2] = {-1, -1};
    std::shared_ptr<vsomeip_v3::application> app_;
    std::thread thread_;

    std::mutex mutex_;   /* what follows: written by vsomeip's thread */
    bool up_ = false;    /* the route box's service */
    std::chrono::steady_clock::time_point up_since_;
    bool subscribed_ = false;
    bool guide_up_ = false;   /* the Guidance service */
    std::chrono::steady_clock::time_point guide_up_since_;
    bool guide_subscribed_ = false;
    bool kombi_up_ = false;   /* KombiIF, the car's clock */
    std::chrono::steady_clock::time_point kombi_up_since_;
    bool kombi_subscribed_ = false;
    bool vehicle_up_ = false;
    std::chrono::steady_clock::time_point vehicle_up_since_;
    bool vehicle_subscribed_ = false;
    bool clock_logged_ = false;
    struct Field {
        uint16_t event, group;
        const char *name;
    };
    std::vector<Field> fields_{{0x8002, 2, "guidanceState"}, {0x8015, 21, "guidingProvider"},
                               {0x8005, 5, "finalDestinationInfo"}};
    int lane_order_ = 0;   // 0 observe, +/-1 explicit order, 2/3 checked rows (with/without directions array)
    int last_lane_count_ = -1, reported_lane_count_ = -1;
    std::string reported_lane_reason_;
    int64_t lane_window_ms_ = -1;
    unsigned lane_events_ = 0, lane_nonempty_ = 0, lane_repeats_ = 0;
    std::vector<Lane> last_row_;
    std::string last_decode_, last_lane_marks_;
    size_t last_lane_bytes_ = 0;
    unsigned last_muted_ = 0;
    RouteBoxDelay box_delay_;
    bool preview_030_ = false;
    bool observe_hud_ = false;
    HudMarkerSignal marker_signal_;
    HudRoute hud_route_;
    HudAlerts alerts_;
    struct Observer {
        uint16_t service, instance, event, group;
        uint8_t major;
        const char *name;
        int64_t offered = -1, last_log = -1;
        bool requested = false;
        unsigned received = 0, decoded = 0;
    };
    // Same 030 uid 5000 policy and provider settle delay as Guidance.
    // KombiIF fields share the existing clock subscription.
    Observer observers_[13] = {
        {0xfb09, 128, 0x8005, 5, 1, "scene"},
        {0xfb0c, 128, 0x8004, 4, 4, "gnss"},
        {0xb519, 1, 0x8008, 3, 1, "speed"},
        {0xb519, 1, 0x803d, 3, 1, "displayedCC"},
        {0xfb1a, 128, 0x800f, 15, 7, "speedWarnings"},
        {0xfb1a, 128, 0x8010, 16, 7, "tpegOnly"},
        {0xfb1a, 128, 0x8011, 17, 7, "generalWarnings"},
        {0xfb1a, 128, 0x8012, 18, 7, "guidableRoad"},
        {0xb51b, 1, 0x801a, 1, 1, "selection"},
        {0xb51b, 1, 0x8001, 1, 1, "checkControl"},
        {0xb51b, 1, 0x8036, 1, 1, "hudConfig"},
        {0xb50e, 1, 0x8041, 1, 1, "warningRequest"},
        {0xb50e, 1, 0x8036, 1, 1, "emergencyRequest"}
    };
    bool owns_service(const Observer &o) const;
    void observe_start();
    void observe_poll(bool kombi, bool guide);
    HudEvents hud_events_;
    int hud_provider_ = -2;
    int64_t hud_log_ms_ = -1, hud_bad_ms_ = -1;
    void observe_views(const uint8_t *p, size_t n, const std::vector<RouteBoxEvent> &cluster);
    void observe_sample(Observer &o, const std::shared_ptr<vsomeip_v3::message> &msg);
    PhoneGuidance phone_;   /* shared with the lane callback under mutex_ */
    GuidedCard card_;
    LocalClock clock_;       /* the car's local time of day (arrival.h) */
    ArrivalShown arrival_;   /* the arrival time and time left (arrival.h) */
    int64_t arrival_ms_ = 0; /* when the last 0x8005 payload came (steady_ms) */
    ArrivalCheck noted_check_ = ArrivalCheck::None;
    std::string logged_destination_;   /* the 0x8005 payload last logged */
    std::chrono::steady_clock::time_point destination_logged_at_;
    Maneuver published_;   /* the card's manoeuvre take() last handed over */
    /* events (kind << 16 | direction) and units not known, not logged yet */
    std::set<uint32_t> new_events_, new_units_;
    std::set<uint32_t> logged_events_, logged_units_;
    uint64_t notifications_ = 0;
    bool first_logged_ = false;
    std::atomic<int> provider_{-1};
    std::atomic<int> guiding_{-1};
    std::atomic<bool> bmw_route_{false};
    std::atomic<int> nav_view_{-1};
    bool nav_view_logged_ = false;   /* on_nav_view's own */

    /* the hooks: on the main loop only */
    std::string hook_path_;
    int hook_fd_ = -1;
    std::set<uint32_t> hook_uids_;   /* the senders taken */
    std::vector<uint8_t> hook_buf_;
    int64_t alive_checked_ = 0;
    int carplay_step_ = -1;
    std::string route_, step_said_;
    int hook_source_ = -3;   /* -2 waiting for CarPlay, -1 the route box */
    std::atomic<bool> on_hook_{false};
};

}  // namespace woc

#endif
