/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "slots.h"

#include <algorithm>
#include <cstdio>

#include "log.h"

namespace crs {

namespace {

/* Retries of a contending target, and after a refusal or no answer. */
const int64_t kLadder[] = {2000, 5000, 10000, 20000, 30000};
const int kLadderSteps = sizeof kLadder / sizeof kLadder[0];

/* HmiMain3D publishes its cluster and HUD scenes with ids 0x0100xxxx. */
bool stock_scene(uint64_t id) { return (id >> 16) == 0x0100; }

std::string parked_reason(Holder h)
{
    return h == Holder::None ? std::string("parked") : std::string("parked behind ") + holder_name(h);
}

/* A stalled fetch at kStartTimeoutMs, for its INCIDENT line. */
std::string stall_text(bool accepted)
{
    return std::string(accepted ? "fetch accepted but never completed"
                                : "no answer after a stalled fetch") +
           " in " + std::to_string((long long)SlotManager::kStartTimeoutMs) + " ms";
}

}  // namespace

const int64_t SlotManager::kTakeOverMs[6] = {1500, 1500, 1500, 1500, 10000, 30000};
static const int kTakeOverSteps = sizeof SlotManager::kTakeOverMs / sizeof SlotManager::kTakeOverMs[0];

const char *holder_name(Holder h)
{
    switch (h) {
    case Holder::Us: return "us";
    case Holder::Stock: return "stock";
    case Holder::Foreign: return "foreign";
    default: return "none";
    }
}

const char *rendering_name(Rendering r)
{
    switch (r) {
    case Rendering::Checking: return "checking";
    case Rendering::Verified: return "verified";
    case Rendering::Unobservable: return "unobservable";
    default: return "none";
    }
}

const char *target_state_name(TargetState s)
{
    switch (s) {
    case TargetState::Acquiring: return "acquiring";
    case TargetState::Parked: return "parked";
    case TargetState::Shown: return "shown";
    case TargetState::Lingering: return "lingering";
    case TargetState::Waiting: return "waiting";
    case TargetState::Unavailable: return "unavailable";
    case TargetState::Loading: return "loading";
    case TargetState::Loaded: return "loaded";
    default: return "idle";
    }
}

SlotManager::SlotManager(Port *port, Scenes *scenes) : port_(port), scenes_(scenes)
{
}

void SlotManager::add(const TargetSpec &t)
{
    specs_.push_back(t);
    t_.push_back(Target());
}

int SlotManager::index(const std::string &name) const
{
    for (size_t i = 0; i < specs_.size(); i++)
        if (specs_[i].name == name)
            return (int)i;
    return -1;
}

int SlotManager::by_scene(uint64_t scene_id) const
{
    /* A scene id belongs to at most one requested or loaded target
     * (scene_busy). */
    for (size_t i = 0; i < specs_.size(); i++)
        if (specs_[i].scene_id == scene_id && (t_[i].requested || t_[i].loaded))
            return (int)i;
    return -1;
}

int SlotManager::by_held(uint64_t scene_id) const
{
    for (size_t i = 0; i < specs_.size(); i++)
        if (specs_[i].scene_id == scene_id && (t_[i].requested || t_[i].kept || (t_[i].loaded && t_[i].unmapping)))
            return (int)i;
    return -1;
}

int SlotManager::by_published(uint64_t scene_id) const
{
    /* and to at most one published target (acquire) */
    for (size_t i = 0; i < specs_.size(); i++)
        if (specs_[i].scene_id == scene_id && t_[i].scene)
            return (int)i;
    return -1;
}

bool SlotManager::scene_busy(int i) const
{
    for (size_t j = 0; j < specs_.size(); j++)
        if ((int)j != i && specs_[j].scene_id == specs_[i].scene_id && (t_[j].requested || t_[j].kept || t_[j].loaded))
            return true;
    return false;
}

bool SlotManager::scene_wanted(int i) const
{
    for (size_t j = 0; j < specs_.size(); j++)
        if ((int)j != i && specs_[j].scene_id == specs_[i].scene_id && t_[j].wanted)
            return true;
    return false;
}

void SlotManager::give_way(int i, int64_t now_ms)
{
    for (size_t k = 0; k < specs_.size(); k++) {
        const int j = (int)k;
        if (j == i || specs_[j].scene_id != specs_[i].scene_id || !t_[j].loaded || t_[j].wanted)
            continue;
        log_info("target %s: its loaded scene 0x%llx released for target %s, which shares its scene id",
                 specs_[j].name.c_str(), (unsigned long long)specs_[j].scene_id, specs_[i].name.c_str());
        take_down(j, now_ms);
        set(j, TargetState::Waiting, Holder::None, "scene id in use by another target", now_ms, now_ms);
    }
}

int SlotManager::slot_status(uint64_t id) const
{
    auto it = slots_.find(id);
    return it == slots_.end() || it->second.empty() ? -1 : (int)it->second.front().status;
}

const SlotInfo *SlotManager::holder_row(int i) const
{
    auto it = slots_.find(specs_[i].slot);
    if (it == slots_.end())
        return nullptr;
    for (const SlotInfo &s : it->second)
        if ((s.map_status == 1 || s.map_status == 2) && s.content && holder_of(s.content, s.slot) != Holder::Us)
            return &s;
    return nullptr;
}

bool SlotManager::named(int i) const
{
    auto it = slots_.find(specs_[i].slot);
    if (it == slots_.end())
        return false;
    for (const SlotInfo &s : it->second)
        if ((s.map_status == 1 || s.map_status == 2) && s.content == specs_[i].scene_id)
            return true;
    return false;
}

Holder SlotManager::holder_of(uint64_t content, uint64_t slot) const
{
    if (content == 0)
        return Holder::None;
    const int i = by_held(content);
    if (i >= 0 && specs_[i].slot == slot)
        return Holder::Us;
    return stock_scene(content) ? Holder::Stock : Holder::Foreign;
}

Holder SlotManager::other_holder(int i) const
{
    const SlotInfo *s = holder_row(i);
    return s ? holder_of(s->content, s->slot) : Holder::None;
}

static const char kPopupReason[] = "a stock pop-up shows in its place";

const char *SlotManager::hud_wait(int i) const
{
    const auto &s = t_[i].status;
    const bool offering = t_[i].hud_offer && !t_[i].hud_confirmed;
    if (!specs_[i].guarded_hud() || (!offering && (s.state != TargetState::Waiting || s.reason != kPopupReason)))
        return "";
    if (hud_unknown_warning(i))
        return "popup";
    // KOMBI kept stock content over our attempt: give way until it goes.
    if (hud_over_on(i))
        for (int k = 0; k < 3; ++k)
            if (t_[i].hud_ep[k].state == Target::HudEpisode::State::Refused && over_present(k) == 1)
                return "refused";
    // The phone's roadbook is often foreground at the same time as
    // a list or pop-up. Report the latter until it actually goes away.
    bool unknown = false, roadbook = false, list = false;
    for (uint64_t slot : specs_[i].yield_slots) {
        const int status = slot_status(slot);
        bool busy = status == 2;
        const auto rows = slots_.find(slot);
        if (rows != slots_.end())
            for (const SlotInfo &row : rows->second)
                busy |= row.content && (row.map_status == 1 || row.map_status == 2);
        if (busy) {
            if (slot == 0x300)
                roadbook = true;
            else if (slot == 0x322)
                list = true;
            else
                return "popup";
        }
        unknown |= status != 1;
    }
    if (list)
        return "list";
    if (offering)
        return "roadbook";
    if (t_[i].hud_unconfirmed)
        return "unknown";
    if (roadbook || !hud_roadbooks_.empty())
        return "roadbook";
    if (unknown)
        return "unknown";
    return t_[i].hud_settle ? "occupied" : "quiet";
}

/* The HMI's route guidance (HmiMain3D's roadbook scenes,
 * CRbIcRemoteActivityBase::getSceneID): on the HUD 0x01000200, 0x01000201,
 * 0x01000210 (BMW's guidance) and 0x01000211; on the cluster 0x01000300,
 * 0x01000301 and 0x01000310-0x01000314 (0x01000310: the turn box). No
 * target gives way to them in its yield slots. The HMI's assisted driving
 * view (0x01000360, Kombi_SichtAbsichtScene, in 0x111) is not guidance. */
static bool is_guidance(uint64_t content)
{
    switch (content) {
    case 0x01000200: case 0x01000201: case 0x01000210: case 0x01000211:
    case 0x01000300: case 0x01000301: case 0x01000310: case 0x01000311:
    case 0x01000312: case 0x01000313: case 0x01000314:
        return true;
    default:
        return false;
    }
}

// After a route ends High3 can keep the inactive HUD roadbook ID in 302,
// unmapped, enabled or not (23 Dec, 14:48:34-15:01:38). Nothing shows.
static bool retained_roadbook(uint64_t slot, const SlotInfo &r)
{
    return slot == 0x302 && r.status <= 1 && r.content == 0x01000200 && !r.klass && !r.map_status;
}

static const struct {
    uint64_t slot, content;
    uint32_t klass;
} kOverSlots[3] = {{0x302, 0x01000200, 0}, {0x321, 0x01000600, 0}, {0x322, 0x01000251, 512}};

static int over_index(uint64_t slot)
{
    for (int k = 0; k < 3; ++k)
        if (kOverSlots[k].slot == slot)
            return k;
    return -1;
}

// Content that is or may carry a KOMBI warning or the priority turn
// (kGuideWarning, the 0x310-0x314 roadbook IC scenes). Never taken over,
// whatever kOverSlots says.
static bool warning_class(uint64_t content)
{
    return content == kGuideWarning || (content >= 0x01000310 && content <= 0x01000314);
}

static bool over_row(int k, const SlotInfo &r)
{
    return r.content == kOverSlots[k].content && r.klass == kOverSlots[k].klass && !warning_class(r.content);
}

static bool empty_row(const SlotInfo &r)
{
    return !r.content && !r.map_status;
}

// High3 disables the empty roadbook bank (302, 301, 300) as a consequence
// of showing our BRM in 323. Waiting for 300 to be enabled at that point
// releases our own scene, re-enables 300 and repeats every quiet interval.
// Recognise only that feedback, never use it to start a request or to
// override a roadbook callback, parked guidance, a list or a phone call.
bool SlotManager::hud_owns_navigation(int i, int64_t now_ms, bool handoff, bool recheck) const
{
    const auto &spec = specs_[i];
    const auto &t = t_[i];
    if (!spec.guarded_hud() || spec.scene_id != 0x01000400 || !t.requested ||
        t.status.state != TargetState::Shown || (!recheck && !hud_roadbooks_.empty()))
        return false;
    for (uint64_t id : {0x300, 0x301, 0x302}) {
        const auto d = disabled_.find(id);
        const auto rows = slots_.find(id);
        // Asked for over a bank left disabled (hud_bank_try): it stays so.
        if (d == disabled_.end() || (d->second < t.last_request_ms && !t.hud_bank_try) || rows == slots_.end() || rows->second.empty())
            return false;
        for (const auto &r : rows->second) {
            // After guidance ends High3 can retain the old ID in the
            // disabled 302 row. It is empty only for this exact tuple.
            if (id == 0x302 && !r.status && retained_roadbook(id, r))
                continue;
            // Stock navigation KOMBI parked behind a pending attempt.
            if (id == 0x302 && !r.status && over_row(0, r) && r.map_status == 3 &&
                t.hud_ep[0].state == Target::HudEpisode::State::Pending)
                continue;
            const bool known = id == 0x300 &&
                ((r.content == 0x01000210 && !r.klass) || (r.content == 0x01000211 && r.klass == 1024));
            if (r.status || (r.content && !known) || (r.map_status && !(handoff && known && r.map_status == 3)))
                return false;
        }
    }
    // The map callback led 323's row by up to 88 ms on the 030. Allow
    // that one transition from available to ours, never a conflicting row.
    const auto own = slots_.find(spec.slot);
    if (own == slots_.end() || own->second.empty())
        return false;
    bool confirmed = false;
    for (const auto &r : own->second) {
        if (r.status == 2 && r.content == spec.scene_id && r.map_status == 1)
            confirmed = true;
        else if (!hud_parked_card(i, r) && (r.status != 1 || r.map_status || (r.content && r.content != spec.scene_id)))
            return false;
    }
    return confirmed || (!handoff && now_ms >= t.shown_ms && now_ms - t.shown_ms < kHudConfirmMs);
}

// Keep a verified turn when a stock turn card is already parked behind
// it. Never request an occupied slot or ignore a foreground/unknown row.
bool SlotManager::hud_parked_card(int i, const SlotInfo &r) const
{
    const auto &t = t_[i];
    return r.slot == 0x323 && r.status == 2 && r.content == 0x01000361 && !r.klass && r.map_status == 3 &&
           t.hud_owner && t.requested && t.status.state == TargetState::Shown &&
           !t.hud_unconfirmed && (!t.hud_offer || t.hud_confirmed) &&
           specs_[i].guarded_hud() && specs_[i].scene_id == 0x01000400 && named(i);
}

/* The instrument cluster's reduced layouts (class 1024: 312 in 101, 314 in
 * 103 or 105), which KOMBI shows beside a Check Control message such as the
 * seat-belt reminder. They say nothing about the HUD: KOMBI keeps 323
 * granted meanwhile and shows its own ordinary turn there (25 Dec 2026,
 * 16:20:38-16:21:17: 314 in front on the cluster, 0x01000210 in front in
 * 300), and it disables 323 itself when it wants the HUD (hud_revoked). So
 * they veto only standing over stock content (hud_over), never our turn or
 * scene in a HUD slot KOMBI grants. That holds for the two rows seen
 * (reduced_layout) alone: any other keeps its veto (hud_unknown_warning). */
bool SlotManager::hud_warning(int i) const
{
    // 312 is a reduced lane strip on the instrument cluster. It remains
    // a veto for a new grant. On an independently confirmed HUD keep
    // guidance unless an actual warning or HUD conflict is reported.
    const auto &t = t_[i];
    const bool keep = (t.hud_owner || (t.hud_over_by && t.hud_over_granted)) && !t.hud_unconfirmed && (!t.hud_offer || t.hud_confirmed) &&
                      hud_owns_navigation(i, t.shown_ms, true, t.hud_recheck_ms >= 0);
    if (visible_turns_.count(kGuideWarning) || (!keep && visible_turns_.count(0x01000312)))
        return true;
    for (uint64_t id : {0x101, 0x103, 0x105}) {
        const auto rows = slots_.find(id);
        if (rows == slots_.end())
            continue;
        for (const auto &r : rows->second)
            if (!(keep && id == 0x101 && r.klass == 1024) &&
                r.content == (id == 0x101 ? 0x01000312 : kGuideWarning) &&
                (r.map_status == 1 || r.map_status == 2))
                return true;
    }
    return false;
}

static bool reduced_layout(const SlotInfo &r)
{
    return r.klass == 1024 && ((r.slot == 0x101 && r.content == 0x01000312) || (r.slot == 0x105 && r.content == kGuideWarning));
}

/* A callback says the seat-belt layout stands in front, and no row in front
 * names it as the one known to leave the HUD alone (a parked or unmapped
 * row says nothing of what is shown now). Our turn is hidden meanwhile;
 * for how long is hud_unknown_warning's. */
bool SlotManager::hud_unnamed_warning() const
{
    if (!visible_turns_.count(kGuideWarning))
        return false;
    const auto rows = slots_.find(0x105);
    if (rows != slots_.end())
        for (const auto &r : rows->second)
            if (r.content == kGuideWarning && reduced_layout(r) && (r.map_status == 1 || r.map_status == 2))
                return false;
    return true;
}

/* One of the two contents shown in any other way: in another slot, with
 * another class, or, the seat-belt layout, for kHudConfirmMs with no row to tell (the row follows
 * the callback by up to 600 ms; popup_blocks() keeps the time). */
bool SlotManager::hud_unknown_warning(int i) const
{
    if (t_[i].hud_unnamed && hud_unnamed_warning())
        return true;
    for (uint64_t id : {0x101, 0x103, 0x105}) {
        const auto rows = slots_.find(id);
        if (rows == slots_.end())
            continue;
        for (const auto &r : rows->second)
            if ((r.content == 0x01000312 || r.content == kGuideWarning) && !reduced_layout(r) &&
                (r.map_status == 1 || r.map_status == 2))
                return true;
    }
    return false;
}

// Diagnostic labels only. 600 is a multipurpose container, not proof
// of a camera. Never use these labels to authorize a handoff.
const char *SlotManager::hud_window() const
{
    const char *label = nullptr;
    for (uint64_t slot : {0x321, 0x322}) {
        const auto rows = slots_.find(slot);
        if (rows == slots_.end())
            continue;
        for (const auto &row : rows->second) {
            if (row.map_status != 1 && row.map_status != 2)
                continue;
            if (label || row.status != 2 || row.map_status != 1)
                return "other";
            if (slot == 0x321 && row.content == 0x01000600 && !row.klass)
                label = "popup600";
            else if (slot == 0x322 && row.content == 0x01000251 && row.klass == 512)
                label = "list251";
            else
                return "other";
        }
    }
    return label ? label : "none";
}

void SlotManager::hud_instruction(int i, uint64_t owner, bool standalone, bool over, uint64_t scene)
{
    Target &t = t_[i];
    // The turn's client, or without a turn the one whose scene is shown.
    const uint64_t by = !over ? 0 : owner ? (standalone ? owner : 0) : scene;
    if (!owner && t.hud_owner && hud_route_ended(i)) {
        /* The route is over: BMW's roadbook is gone from the cluster as
         * from the HUD, so nothing waits for 323. Our scene stays, by the
         * plain rules from now on, without the settle's 2 s of dark HUD
         * (25 Dec 2026, 17:11:42). */
        log_info("target hud: route over, no stock roadbook left: 323 kept");
        t.hud_offer = 0;
        t.hud_confirmed = false;
        t.hud_owner = 0;
        t.hud_standalone = false;
    }
    if (owner != t.hud_owner || (owner && standalone != t.hud_standalone)) {
        /* The settle (a quiet yield_ms off the display before the target
         * is asked for again, popup_blocks()) is for the stock roadbook:
         * a hand-off is offered only from a target not requested, after
         * the display has been clear that long, and one that loses its
         * owner must be out before the roadbook is back. A turn that
         * comes or goes beside our own content, the target shown by the
         * plain rules with no stock content in play, hands nothing over:
         * the rules it is shown by are the same with and without an
         * owner, so it stays, and whatever stock shows next blocks it as
         * ever. */
        bool plain = t.requested && t.status.state == TargetState::Shown && t.popup_ms < 0 && !t.hud_settle &&
                     !t.hud_offer && !t.hud_declined && !t.hud_unconfirmed && t.hud_recheck_ms < 0 &&
                     hud_roadbooks_.empty() && hud_parked_.empty() && (!owner || !t.hud_owner);
        // A granted attempt over a pop-up or a list goes on with the same
        // client's picture, whether a turn has joined it or left it.
        const bool kept = hud_over_pending(i) && t.hud_over_granted && by && by == t.hud_over_owner;
        for (const auto &ep : t.hud_ep)
            plain = plain && ((!ep.content && ep.state == Target::HudEpisode::State::Free) ||
                              (kept && ep.state == Target::HudEpisode::State::Pending));
        t.hud_owner = owner;
        t.hud_standalone = owner && standalone;
        if (!plain)
            t.hud_settle = true;
    }
    t.hud_over_by = by;
}

/* Our confirmed turn stood where the stock roadbook was, and the HMI has
 * taken that roadbook away everywhere: no callback of it left on the HUD,
 * its rows there unmapped, and the turn box of the cluster, which it keeps
 * mapped (shown or parked) for as long as it guides, unmapped too. */
bool SlotManager::hud_route_ended(int i) const
{
    const Target &t = t_[i];
    if (!t.hud_offer || !t.hud_confirmed || t.hud_declined || t.hud_settle || t.popup_ms >= 0 ||
        t.hud_recheck_ms >= 0 || hud_over_pending(i) || !hud_parked_.empty() || !hud_owns_navigation(i, t.shown_ms) ||
        slot_status(specs_[i].slot) != 2)
        return false;
    if (visible_turns_.count(0x01000310) || visible_turns_.count(kGuideWarning))
        return false;
    bool box = false;
    for (uint64_t id : {0x103, 0x105}) {
        const auto rows = slots_.find(id);
        if (rows == slots_.end())
            continue;
        for (const auto &r : rows->second) {
            if (r.content != 0x01000310 && r.content != kGuideWarning)
                continue;
            if (r.map_status)
                return false;
            box = true;
        }
    }
    return box;
}

/* KOMBI can leave the navigation bank (300-302) disabled and empty after a
 * release of ours, with 323, 321 and 322 available and nothing in any of
 * them (25 Dec 2026, 17:04:23: until a pop-up came 4 min 45 s later). The
 * bank's own rows then block every request, although KOMBI is free to
 * grant 323: standing so for kHudBankMs, it blocks no longer. */
bool SlotManager::hud_bank_idle(int i) const
{
    if (!hud_roadbooks_.empty() || slot_status(specs_[i].slot) != 1 || slot_status(0x321) != 1 ||
        slot_status(0x322) != 1)
        return false;
    bool disabled = false;
    for (uint64_t id : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
        const auto rows = slots_.find(id);
        if (rows == slots_.end() || rows->second.empty())
            return false;
        for (const auto &r : rows->second) {
            if (r.status > 1 || r.map_status)
                return false;
            disabled |= id == 0x300 && !r.status;
        }
    }
    return disabled;
}

bool SlotManager::hud_hidden(int i) const
{
    const auto &t = t_[i];
    // KOMBI disabled the HUD slot (status 0): our layer is revoked at
    // once, whatever our row still says, without waiting for the client
    // to release it (drive journal 2026-12-23 16:33:30.612).
    if (hud_slot_revoked(i))
        return true;
    if (t.hud_offer && (!t.hud_confirmed || t.hud_offer != t.hud_owner || t.hud_declined))
        return true;
    // An attempt over stock content stays transparent until KOMBI has
    // parked or unmapped each occupant and granted our own row.
    // Only a grant validated within the deadlines (hud_over_fail, each
    // tick) and still matching the rows now shows a pixel.
    if (hud_over_pending(i) && (!t.hud_over_granted || !hud_over_on(i) || t.hud_over_by != t.hud_over_owner ||
                                hud_warning(i) || !hud_over_evidence(i)))
        return true;
    return t.hud_recheck_ms >= 0 || (t.hud_owner && (!hud_roadbooks_.empty() || hud_unnamed_warning() || hud_unknown_warning(i) || slot_status(0x300) == 2));
}

/* hud_over: the standalone G65 HUD stands over stock HUD content instead
 * of giving way to it, when its owner asks (hud_instruction). Exactly
 * these occupants, one a slot. Anything else in 301, 302, 321 or 322
 * blocks as before, and a KOMBI warning (hud_warning) always wins.
 *
 * One attempt per occupant episode (Target::HudEpisode), latched before
 * the request. The layer stays transparent until our own 323 row is
 * granted (status 2, map 1) and each occupant is explicitly parked or
 * unmapped (map 0 or 3), with a fresh callback of the same content when
 * that content reports any. Within the handoff limits (kHudGrantMs from
 * the request, kHudConfirmMs from shown), else on a refusal, a lost owner, a
 * warning, contradictory rows or the occupant back in the foreground,
 * the attempt ends: hidden, released, and the episode refused. A refused
 * episode gives way exactly as before until its occupant has gone. */
// The rows a takeover decision depends on, for the drive log.
std::string SlotManager::over_rows_text() const
{
    std::string s;
    for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322, 0x323}) {
        char b[24];
        std::snprintf(b, sizeof b, "%sslot 0x%llx ", s.empty() ? "" : "; ", (unsigned long long)slot);
        s += b + rows_text(slot);
    }
    return s;
}

// Outside the 030 offer nothing of the navigation bank may show: every
// row of 300, 301 and 302 reported and unmapped. The offer checks the
// bank itself (hud_normal, hud_handoff, hud_owns_navigation).
bool SlotManager::over_bank_clear() const
{
    for (uint64_t slot : {0x300, 0x301, 0x302}) {
        const auto rows = slots_.find(slot);
        if (rows == slots_.end() || rows->second.empty())
            return false;
        for (const auto &r : rows->second)
            if (r.map_status)
                return false;
    }
    return true;
}

// Within the 030 offer, 301 and 302 for the whole of an attempt: each row
// exactly empty (content 0, class 0, map 0), disabled once granted and
// at most available before; 302's retained roadbook; or 302's latched
// navigation (status 0 and parked or unmapped once granted). Anything
// else, a class on an empty row included, ends the attempt.
bool SlotManager::over_bank_exact(int i, bool granted) const
{
    const auto &t = t_[i];
    for (uint64_t slot : {0x301, 0x302}) {
        const auto rows = slots_.find(slot);
        if (rows == slots_.end() || rows->second.empty())
            return false;
        for (const auto &r : rows->second) {
            if (retained_roadbook(slot, r))
                continue;
            if (!r.content && !r.klass && !r.map_status && (granted ? !r.status : r.status <= 1))
                continue;
            if (slot == 0x302 && t.hud_ep[0].state == Target::HudEpisode::State::Pending && over_row(0, r) &&
                (granted ? !r.status && (r.map_status == 0 || r.map_status == 3) : r.map_status != 2))
                continue;
            return false;
        }
    }
    return true;
}

bool SlotManager::hud_over_on(int i) const
{
    const auto &t = t_[i];
    return t.hud_over_by && specs_[i].guarded_hud() &&
           specs_[i].scene_id == 0x01000400;
}

// 1: the occupant is mapped in its slot (foreground, background or
// parked); 0: the slot's rows say it is not; -1: no rows reported.
int SlotManager::over_present(int k) const
{
    const auto rows = slots_.find(kOverSlots[k].slot);
    if (rows == slots_.end() || rows->second.empty())
        return -1;
    for (const auto &r : rows->second)
        if (over_row(k, r) && r.map_status)
            return 1;
    return 0;
}

// A new attempt may stand over slot k: exactly one occupant there, in
// the foreground, and the other rows empty. Also the fetch retry of a
// pending attempt (Target::hud_over_keep).
bool SlotManager::over_new(int i, int k) const
{
    const auto &t = t_[i];
    const auto &ep = t.hud_ep[k];
    const bool retry = ep.state == Target::HudEpisode::State::Pending && t.hud_over_keep &&
                       t.status.state == TargetState::Waiting && t.fresh_retry;
    if (!hud_over_on(i) || !ep.content || (ep.state != Target::HudEpisode::State::Free && !retry) ||
        hud_warning(i))
        return false;
    // A pop-up or list attempt without a route needs a clear bank; with
    // a route only the offer can ask, and it checks the bank itself.
    if (k && hud_roadbooks_.empty() && !over_bank_clear())
        return false;
    const auto rows = slots_.find(kOverSlots[k].slot);
    if (rows == slots_.end() || rows->second.empty())
        return false;
    bool front = false;
    for (const auto &r : rows->second) {
        if (over_row(k, r) && r.status == 2 && r.map_status == 1 && !front)
            front = true;
        else if (!empty_row(r) && !retained_roadbook(r.slot, r))
            return false;
    }
    return front;
}

// The rows of slot k an attempt pending on it tolerates while KOMBI
// arbitrates: the occupant in any map state, or empty rows.
bool SlotManager::over_held(int i, int k) const
{
    const auto &t = t_[i];
    if (t.hud_ep[k].state != Target::HudEpisode::State::Pending)
        return false;
    const auto rows = slots_.find(kOverSlots[k].slot);
    if (rows == slots_.end() || rows->second.empty())
        return false;
    for (const auto &r : rows->second)
        if (!(over_row(k, r) && r.map_status != 2) && !empty_row(r) && !retained_roadbook(r.slot, r))
            return false;
    return true;
}

bool SlotManager::hud_over_pending(int i) const
{
    for (const auto &ep : t_[i].hud_ep)
        if (ep.state == Target::HudEpisode::State::Pending)
            return true;
    return false;
}

// Explicit evidence only: our complete 323 row granted, each pending
// occupant parked or unmapped in a complete row set, and its own latest
// callback, if it has ever reported one, newer than the request and
// saying the same. A missing row, a status other than 2, map 2 or an
// old callback is never taken for parked.
bool SlotManager::hud_over_evidence(int i) const
{
    const auto &t = t_[i];
    const auto &spec = specs_[i];
    if (!t.requested || t.status.state != TargetState::Shown)
        return false;
    const auto own = slots_.find(spec.slot);
    if (own == slots_.end() || own->second.empty())
        return false;
    bool granted = false;
    for (const auto &r : own->second) {
        if (r.status == 2 && r.content == spec.scene_id && r.map_status == 1)
            granted = true;
        else if (!empty_row(r) && !hud_parked_card(i, r))
            return false;
    }
    if (!granted)
        return false;
    // Nothing the attempt did not latch may show in the navigation bank.
    if (t.hud_offer ? !hud_owns_navigation(i, t.shown_ms, true) || !over_bank_exact(i, true) : !over_bank_clear())
        return false;
    for (int k = 0; k < 3; ++k) {
        const auto &ep = t.hud_ep[k];
        if (ep.state != Target::HudEpisode::State::Pending)
            continue;
        const auto rows = slots_.find(kOverSlots[k].slot);
        if (rows == slots_.end() || rows->second.empty())
            return false;
        const auto cb = over_cb_.find(kOverSlots[k].content);
        // KOMBI disables the slot and unmaps its content at once, and the
        // row follows up to 600 ms later (25 Dec 2026, 17:09:52): the
        // content's own fresh callback stands for the row of a slot that
        // is disabled.
        const bool gone = cb != over_cb_.end() && cb->second.second > ep.cb_seq &&
                          (cb->second.first == 0 || cb->second.first == 3);
        for (const auto &r : rows->second)
            if (!(over_row(k, r) && (r.map_status == 0 || r.map_status == 3 || (!r.status && r.map_status == 1 && gone))) &&
                !empty_row(r) && !retained_roadbook(r.slot, r))
                return false;
        if (cb != over_cb_.end() &&
            (cb->second.second <= ep.cb_seq || (cb->second.first != 0 && cb->second.first != 3)))
            return false;
    }
    return true;
}

// A pending occupant is in the foreground again, by its row or its own
// callback since the request.
bool SlotManager::hud_over_reasserted(int i) const
{
    const auto &t = t_[i];
    for (int k = 0; k < 3; ++k) {
        const auto &ep = t.hud_ep[k];
        if (ep.state != Target::HudEpisode::State::Pending)
            continue;
        const auto rows = slots_.find(kOverSlots[k].slot);
        if (rows != slots_.end())
            for (const auto &r : rows->second)
                if (over_row(k, r) && (r.map_status == 1 || r.map_status == 2))
                    return true;
        const auto cb = over_cb_.find(kOverSlots[k].content);
        if (cb != over_cb_.end() && cb->second.second > ep.cb_seq &&
            (cb->second.first == 1 || cb->second.first == 2))
            return true;
    }
    return false;
}

bool SlotManager::hud_over_shown(int i) const
{
    return hud_over_pending(i) && t_[i].hud_over_granted && !hud_hidden(i);
}

// The ordinary 030 offer (hud_normal) with stock content a new attempt
// may stand over: navigation in the foreground of 302, or a pop-up or
// list (16:33:31 on 23 Dec: KOMBI had brought the roadbook forward for
// 0x600 and left 301 and 302 disabled and empty). hud_normal itself
// stays strict.
bool SlotManager::hud_over_normal(int i) const
{
    const bool nav = over_new(i, 0), window = over_new(i, 1) || over_new(i, 2);
    // Without 302 navigation to latch, hold the bank to the exact rows
    // the attempt will require throughout, so no request is sent that
    // over_bank_exact would reject on the next tick.
    return (nav || window) && hud_normal_rows(i, nav, window) && (nav || over_bank_exact(i, false));
}

// Episodes follow the rows. A slot not reported says nothing. A pending
// attempt keeps its episode whatever the rows say; once it has ended the
// occupant must stay away kOverGoneMs before another attempt.
void SlotManager::hud_over_track(int i, int64_t now_ms)
{
    auto &t = t_[i];
    bool ended = false;
    for (int k = 0; k < 3; ++k) {
        auto &ep = t.hud_ep[k];
        const int p = over_present(k);
        if (ep.state == Target::HudEpisode::State::Pending)
            continue;
        // No rows reported (the display away or not yet listed): absence
        // is unknown, so it starts over. The episode stays as it is.
        if (p < 0) {
            ep.gone_ms = -1;
            continue;
        }
        if (p) {
            if (!ep.content) {
                ep = Target::HudEpisode{};
                ep.content = kOverSlots[k].content;
            }
            ep.gone_ms = -1;
            continue;
        }
        if (!ep.content)
            continue;
        if (ep.gone_ms < 0) {
            ep.gone_ms = now_ms;
        } else if (now_ms - ep.gone_ms > kOverGoneMs) {
            if (ep.state == Target::HudEpisode::State::Refused) {
                log_info("target hud: takeover 0x%llx episode over: 0x%llx away %lld ms; slot 0x%llx %s",
                         (unsigned long long)kOverSlots[k].slot, (unsigned long long)ep.content,
                         (long long)(now_ms - ep.gone_ms), (unsigned long long)kOverSlots[k].slot,
                         rows_text(kOverSlots[k].slot).c_str());
                ended = true;
            }
            ep = Target::HudEpisode{};
        }
    }
    if (!ended || !t.hud_over_declined)
        return;
    for (const auto &ep : t.hud_ep)
        if (ep.state == Target::HudEpisode::State::Refused)
            return;
    // The refusal was about the occupant, which has gone: the roadbook
    // offer is back where it was before the attempt.
    t.hud_over_declined = false;
    t.hud_declined = false;
}

// Before the request: every occupant a new attempt may stand over is
// latched. 302 only with the 030 offer; without it 302 does not block.
void SlotManager::hud_over_latch(int i, int64_t now_ms)
{
    auto &t = t_[i];
    for (int k = 0; k < 3; ++k) {
        if ((k == 0 && !t.hud_offer) || (k == 1 && hud_popup_left(i, now_ms)) || !over_new(i, k))
            continue;
        auto &ep = t.hud_ep[k];
        const bool retry = ep.state == Target::HudEpisode::State::Pending;
        ep.state = Target::HudEpisode::State::Pending;
        ep.gone_ms = -1;
        ep.cb_seq = over_seq_;
        if (!retry) {
            t.hud_over_granted = false;
            t.hud_over_past_ms = -1;
            t.hud_over_ms = now_ms;
        }
        t.hud_over_owner = t.hud_over_by;
        log_info("target hud: takeover 0x%llx %s (0x%llx); %s",
                 (unsigned long long)kOverSlots[k].slot, retry ? "requested again after a failed fetch" : "requested",
                 (unsigned long long)ep.content, over_rows_text().c_str());
    }
    t.hud_over_keep = false;
}

/* Shown is not yet visible: a turn just offered stays transparent until KOMBI
 * has parked the roadbook. Kept for kHudLockMs from 323 being disabled. */
void SlotManager::hud_note_seen(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const bool shown = t.requested && t.status.state == TargetState::Shown;
    if (shown && !hud_hidden(i))
        t.hud_seen = true;
    else if (!shown || !t.hud_revoked || t.hud_revoked_ms < 0 || now_ms - t.hud_revoked_ms >= kHudLockMs)
        t.hud_seen = false;
}

/* The pop-up 0x01000600 came up over our shown scene. KOMBI disables 323
 * for 0.75 s then, and nothing of ours can be shown before that ends, but the
 * pop-up need not be on the glass meanwhile: it is unmapped as the HMI, as
 * the cluster's take-overs do, at the first word of it. Once an episode: when
 * the HMI maps it again, the attempt below decides. Only when ours is to
 * come back in its place: a picture of ours was shown, and nothing but the
 * pop-up stands in its way. */
void SlotManager::hud_popup_unmap(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const bool there = over_present(1) == 1;
    const auto cb = over_cb_.find(kOverSlots[1].content);
    const bool left = cb != over_cb_.end() && !cb->second.first;
    // By its row, when the callback is missing or came after 323's row.
    hud_note_seen(i, now_ms);
    const bool came = t.hud_popup_came || (t.hud_seen && !left && !t.hud_popup_sent && over_new(i, 1));
    t.hud_popup_came = false;
    if (there || came) {
        t.hud_popup_gone_ms = -1;
    } else if (t.hud_popup_sent) {
        if (t.hud_popup_gone_ms < 0)
            t.hud_popup_gone_ms = now_ms;
        else if (now_ms - t.hud_popup_gone_ms > kOverGoneMs)
            t.hud_popup_sent = false;
    }
    if (!came || t.hud_popup_sent || !t.wanted || !port_->available() || !hud_over_on(i) || t.hud_declined ||
        t.hud_unconfirmed || t.hud_ep[1].state != Target::HudEpisode::State::Free || hud_warning(i) ||
        hud_unknown_warning(i) || hud_unnamed_warning())
        return;
    // Other content in its slot, a list, or stock navigation that only a
    // turn of ours may take the place of.
    for (uint64_t slot : {0x300, 0x301, 0x302, 0x321, 0x322}) {
        const auto rows = slots_.find(slot);
        if (rows == slots_.end() || (slot == 0x322 && slot_status(slot) == 2))
            return;
        for (const auto &r : rows->second)
            if (slot == 0x321 ? !empty_row(r) && !over_row(1, r)
                              : r.map_status && (!t.hud_owner || slot == 0x301 || slot == 0x322))
                return;
    }
    if (!t.hud_owner && !hud_roadbooks_.empty())
        return;
    t.hud_popup_ms = now_ms;
    if (left)
        return;   /* gone again by itself */
    t.hud_popup_sent = true;
    log_info("target hud: pop-up 0x%llx over our scene: unmapping it as the HMI; %s",
             (unsigned long long)kOverSlots[1].content, over_rows_text().c_str());
    port_->take_over(specs_[i], kOverSlots[1].content);
}

/* It came over ours a moment ago, and its slot has nothing else. */
bool SlotManager::hud_popup_alone(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    if (t.hud_popup_ms < 0 || now_ms - t.hud_popup_ms >= kOverQuickMs || !hud_over_on(i) || hud_warning(i))
        return false;
    const auto rows = slots_.find(kOverSlots[1].slot);
    if (rows != slots_.end())
        for (const auto &r : rows->second)
            if (!empty_row(r) && !over_row(1, r))
                return false;
    return true;
}

/* Gone, by its own latest callback, and its row still says mapped: the rows
 * follow the callbacks by up to 600 ms. */
bool SlotManager::hud_popup_left(int i, int64_t now_ms) const
{
    const auto cb = over_cb_.find(kOverSlots[1].content);
    return cb != over_cb_.end() && !cb->second.first && hud_popup_alone(i, now_ms);
}

/* The pop-up is reported, and 323 not yet disabled for it: ours waits for
 * that, kHudLockMs at most, not to be released the moment before. */
bool SlotManager::hud_popup_prelock(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    return t.requested && t.status.state == TargetState::Shown && !t.hud_revoked && hud_popup_alone(i, now_ms) &&
           slot_status(specs_[i].slot) == 2 && now_ms - t.hud_popup_ms < kHudLockMs;
}

/* A pop-up or a list, and not the stock roadbook, is what the target waits
 * for: no need of the whole quiet interval. With a turn of ours only once
 * the roadbook it takes the place of is in the table. */
bool SlotManager::hud_over_quick(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    return hud_over_on(i) && !hud_warning(i) && (!t.hud_owner || hud_normal(i) || hud_over_normal(i)) &&
           (hud_popup_alone(i, now_ms) || over_new(i, 1) || over_new(i, 2));
}

/* Ours was kept through the pop-up's lock, 323 is back, and the bank our own
 * scene had disabled is not reported enabled yet: empty, it holds up nothing
 * (as hud_bank_idle, without the wait). */
bool SlotManager::hud_bank_quick(int i, int64_t now_ms) const
{
    if (!t_[i].kept || !hud_popup_alone(i, now_ms) || !hud_roadbooks_.empty() || !over_bank_clear() ||
        slot_status(specs_[i].slot) != 1 || slot_status(0x322) != 1)
        return false;
    for (uint64_t slot : {0x300, 0x301, 0x302})
        if (slot_status(slot) > 1)
            return false;
    return !slot_status(0x300);
}

// Before a request or a re-map: what it is offered in place of, or over.
void SlotManager::hud_latch(int i, int64_t now_ms)
{
    Target &t = t_[i];
    t.hud_refreshed = false;
    if (hud_normal(i) || hud_over_normal(i)) {
        t.hud_offer = t.hud_owner;
        t.hud_offered_layout = *hud_roadbooks_.begin();
        log_info("target hud: offering 030 turn in 323, layout=%s, waiting for KOMBI arbitration",
                 t.hud_offered_layout == 0x01000211 ? "compact" : "ordinary");
    }
    hud_over_latch(i, now_ms);
}

// Ends the pending attempt: each pending episode is refused (latched)
// until its occupant has gone.
void SlotManager::hud_over_end(int i, const char *why, bool refused)
{
    auto &t = t_[i];
    std::string which;
    for (int k = 0; k < 3; ++k) {
        auto &ep = t.hud_ep[k];
        if (ep.state != Target::HudEpisode::State::Pending)
            continue;
        ep.state = Target::HudEpisode::State::Refused;
        ep.gone_ms = -1;
        char b[24];
        std::snprintf(b, sizeof b, "%s0x%llx", which.empty() ? "" : ",", (unsigned long long)kOverSlots[k].slot);
        which += b;
    }
    if (which.empty())
        return;
    log_info("target hud: takeover %s %s: %s; %s", which.c_str(),
             refused ? "refused" : "ended", why, over_rows_text().c_str());
    t.hud_over_granted = false;
    t.hud_over_keep = false;
}

// What a granted attempt stood over has left its slot, and nothing stands
// where the target would give way: it is shown by the ordinary rules. A
// roadbook handed over (hud_offer) keeps its own.
bool SlotManager::hud_over_past(int i, int64_t now_ms) const
{
    if (!t_[i].hud_over_granted || t_[i].hud_offer || !hud_roadbooks_.empty())
        return false;
    for (int k = 0; k < 3; ++k)
        if (over_present(k))
            return false;
    for (uint64_t slot : specs_[i].yield_slots)
        if (slot_status(slot) != 1 && !(slot == 0x300 && hud_owns_navigation(i, now_ms)))
            return false;
    return true;
}

// Checks a pending attempt each tick. True: it has just ended, and the
// target must give way at once.
bool SlotManager::hud_over_fail(int i, int64_t now_ms)
{
    auto &t = t_[i];
    if (!hud_over_pending(i))
        return false;
    const char *why = nullptr;
    const bool retry = t.hud_over_keep && t.status.state == TargetState::Waiting && t.fresh_retry;
    if (!hud_over_on(i) || t.hud_over_by != t.hud_over_owner)
        why = "owner lost or takeover switched off";
    else if (hud_warning(i))
        why = "BMW warning";
    else if (!t.requested && !retry)
        why = "not requested";
    else if (!t.requested && now_ms - t.hud_over_ms >= kHudGrantMs)
        why = "fetch retry not in time";
    if (!why && t.requested) {
        const SlotInfo *row = holder_row(i);
        bool held = true;
        for (int k = 0; k < 3; ++k)
            held &= t.hud_ep[k].state != Target::HudEpisode::State::Pending || over_held(i, k);
        const bool evidence = hud_over_evidence(i);
        // The deadlines come first: evidence that arrives after them,
        // even before a tick could see it late, is never accepted.
        const bool late = now_ms - t.hud_over_ms >= kHudGrantMs ||
                          (t.status.state == TargetState::Shown && now_ms - t.shown_ms >= kHudConfirmMs);
        if (t.status.state == TargetState::Parked)
            why = "not granted, our scene parked";
        else if (row && !hud_parked_card(i, *row))
            why = "contradictory 323 rows";
        else if (t.hud_offer ? !over_bank_exact(i, t.hud_over_granted) : !over_bank_clear())
            why = "BMW content in the navigation bank";
        else if (!t.hud_over_granted && late)
            why = hud_over_reasserted(i) ? "occupant not parked in time" : "323 not granted in time";
        else if (evidence && !t.hud_over_granted) {
            t.hud_over_granted = true;
            log_info("target hud: takeover granted, stock parked; %s",
                     over_rows_text().c_str());
        } else if (!evidence && hud_over_reasserted(i) && t.hud_over_granted) {
            log_info("target hud: takeover stock reasserted; %s",
                     over_rows_text().c_str());
            why = "stock reasserted";
        } else if (!evidence && t.hud_over_granted) {
            why = "evidence lost";
        } else if (!held) {
            why = "contradictory rows";
        }
    }
    if (!why) {
        // The episode of an occupant away for kOverGoneMs is over: the next
        // pop-up is a new one, with an attempt of its own.
        int64_t &gone = t.hud_over_past_ms;
        if (!hud_over_past(i, now_ms)) {
            gone = -1;
        } else if (gone < 0) {
            gone = now_ms;
        } else if (now_ms - gone > kOverGoneMs) {
            log_info("target hud: takeover over, stock content gone; %s", over_rows_text().c_str());
            for (auto &ep : t.hud_ep)
                if (ep.state == Target::HudEpisode::State::Pending)
                    ep = Target::HudEpisode{};
            t.hud_over_granted = false;
            gone = -1;
        }
        return false;
    }
    hud_over_end(i, why, true);
    return true;
}

// One foreground navigation layout and its parked counterpart, in
// either row order. No other occupants, classes or background states.
static uint64_t hud_roadbook_pair(const std::vector<SlotInfo> &rows)
{
    if (rows.size() != 2)
        return 0;
    const auto &front = rows[rows[0].map_status == 1 ? 0 : 1];
    const auto &back = rows[rows[0].map_status == 1 ? 1 : 0];
    if (front.status != 2 || back.status != 2 || front.map_status != 1 || back.map_status != 3)
        return 0;
    const auto &road = front.content == 0x01000210 ? front : back;
    const auto &phone = front.content == 0x01000210 ? back : front;
    if (road.content != 0x01000210 || road.klass || phone.content != 0x01000211 || phone.klass != 1024)
        return 0;
    return front.content;
}

bool SlotManager::hud_normal(int i) const
{
    return hud_normal_rows(i, false, false);
}

// over: 302 may hold the stock navigation a new attempt stands over
// (over_new). disabled: with a 321/322 occupant latched for the attempt,
// a 301 or 302 row disabled and empty (status 0, content 0, map 0) does
// not block; content, a map status or a missing row still does. Every
// other requirement is hud_normal's.
bool SlotManager::hud_normal_rows(int i, bool over, bool disabled) const
{
    const auto &t = t_[i];
    if (!t.hud_owner || t.hud_declined || t.contend || !t.yield || t.preload ||
        specs_[i].scene_id != 0x01000400 || hud_roadbooks_.size() != 1)
        return false;
    const auto rows = slots_.find(0x300);
    const auto layout = rows == slots_.end() ? 0 : hud_roadbook_pair(rows->second);
    if (!layout || !hud_roadbooks_.count(layout) || hud_parked_.count(layout) ||
        (layout == 0x01000211 && !t.hud_standalone))
        return false;
    for (uint64_t slot : {0x301, 0x302, 0x323}) {
        const auto f = slots_.find(slot);
        if (f == slots_.end() || f->second.empty())
            return false;
        for (const auto &r : f->second)
            if (!retained_roadbook(slot, r) && !(over && slot == 0x302 && (over_row(0, r) || empty_row(r))) &&
                !(disabled && slot != 0x323 && !r.status && !r.content && !r.klass && !r.map_status) &&
                (r.status != 1 || r.map_status || (r.content && (slot != 0x323 || r.content != specs_[i].scene_id))))
                return false;
    }
    return true;
}

// Let KOMBI decide whether to park ordinary navigation when it grants
// 323. Keep the scene transparent until both callbacks and the complete
// slot table agree. Stop after a single refused mapping per route.
bool SlotManager::hud_handoff(int i, int64_t now_ms)
{
    auto &t = t_[i];
    // Either layout can go directly from foreground to parked. Require
    // both the callback and matching table, in either order.
    if (!t.requested && !t.hud_offer && !hud_parked_.empty()) {
        const auto rows = slots_.find(0x300);
        const auto front = rows == slots_.end() ? 0 : hud_roadbook_pair(rows->second);
        const uint64_t back = front == 0x01000210 ? 0x01000211 : 0x01000210;
        if (front && hud_roadbooks_.count(front) && !hud_parked_.count(front) && hud_parked_.erase(back)) {
            hud_roadbooks_.erase(back);
            t.hud_settle = true;
        }
    }
    if (!t.hud_offer)
        return !t.requested && (hud_normal(i) || hud_over_normal(i));
    const bool compact = t.hud_offered_layout == 0x01000211;
    if (!t.requested || t.hud_offer != t.hud_owner || t.hud_declined || (compact && !t.hud_standalone) ||
        hud_roadbooks_.count(compact ? 0x01000210 : 0x01000211))
        return false;
    // Keep an existing grant briefly with hidden pixels while waiting
    // for a repeat of the same layout to return to parked.
    if (t.hud_recheck_ms >= 0) {
        if (now_ms - t.hud_recheck_ms >= 250 || !hud_owns_navigation(i, now_ms, true, true)) {
            t.hud_declined = true;
            return false;
        }
        if (!hud_roadbooks_.empty())
            return true;
        t.hud_recheck_ms = -1;
        log_info("target hud: 030 roadbook parked again, retained 323");
    }
    if (hud_owns_navigation(i, now_ms, true) && (!hud_over_pending(i) || hud_over_evidence(i))) {
        if (!t.hud_confirmed)
            log_info("target hud: 030 turn confirmed, KOMBI granted 323 and parked navigation");
        t.hud_confirmed = true;
        t.hud_fetch_retries = 0;
        return true;
    }
    if (t.hud_confirmed || t.status.state == TargetState::Parked ||
        now_ms - t.last_request_ms >= kHudGrantMs ||
        (t.status.state == TargetState::Shown && now_ms - t.shown_ms >= kHudConfirmMs))
        return false;
    // During the handoff the rows can change one at a time. Any new
    // occupant or different foreground layout ends the attempt immediately.
    for (uint64_t slot : {0x300, 0x301, 0x302, 0x323}) {
        const auto f = slots_.find(slot);
        if (f == slots_.end() || f->second.empty())
            return false;
        for (const auto &r : f->second) {
            if ((!r.content && !r.map_status && r.status <= 1) || retained_roadbook(slot, r))
                continue;
            if (slot == 0x323 && r.content == specs_[i].scene_id && r.map_status <= 1)
                continue;
            if (slot == 0x302 && over_held(i, 0))
                continue;
            if (slot == 0x300 && r.content == 0x01000210 && !r.klass &&
                (r.map_status == 0 || (!compact && r.map_status == 1) || r.map_status == 3))
                continue;
            if (slot == 0x300 && r.content == 0x01000211 && r.klass == 1024 &&
                (r.map_status == 0 || (compact && r.map_status == 1) || r.map_status == 3))
                continue;
            return false;
        }
    }
    return true;
}

/* A grant that did not come: the next request waits, longer each time. */
void SlotManager::hud_missed(int i, int64_t now_ms)
{
    Target &t = t_[i];
    t.hud_unconfirmed = true;
    t.hud_retry_ms = now_ms + (kHudBankMs << std::min(t.hud_misses, 4));
    t.hud_misses++;
    log_info("target hud: own 323 row not confirmed, not asked for again for %lld s",
             (long long)((t.hud_retry_ms - now_ms) / 1000));
}

/* KOMBI has just disabled 323 under our shown scene, as it does for 0.7 s
 * when it changes its layout, and is about to unmap it. The bank's 300, which
 * our own scene had disabled, is reported enabled only after that: until then
 * it is no pop-up. Released for it, the scene is fetched anew and is back
 * after 1.8 s; unmapped by the lock it is kept and back after 0.8 s (26 Dec
 * 2026: 16 of 20 went the long way). Hidden all the while (hud_revoked). */
bool SlotManager::hud_lock_due(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    return hud_lock_waits(i) && !slot_status(kHudSlotId) && t.hud_revoked_ms >= 0 &&
           now_ms - t.hud_revoked_ms < kHudLockMs;
}

/* Shown and asked for, but hidden: 323 was disabled, and neither our own row
 * in the enabled slot nor our unmap has come since. A turn handed over and an
 * attempt over stock content have their own deadlines. */
bool SlotManager::hud_lock_waits(int i) const
{
    const Target &t = t_[i];
    return specs_[i].guarded_hud() && t.wanted && t.requested && t.status.state == TargetState::Shown &&
           t.hud_revoked && !t.hud_offer && !hud_over_pending(i);
}

/* A scene mapped only after 323 was disabled has the time of a grant. */
int64_t SlotManager::hud_lock_end_ms(int i) const
{
    const Target &t = t_[i];
    return t.hud_revoked_ms >= 0 ? t.hud_revoked_ms + kHudConfirmMs : t.shown_ms + kHudGrantMs;
}

/* Stock content came into the navigation bank since 323 was disabled: ours
 * gives way, though 300 be free and our own row back by now. Not after a
 * re-map: KOMBI parks what it showed meanwhile behind ours. */
bool SlotManager::hud_lock_stock(int i) const
{
    if (!hud_lock_waits(i) || t_[i].hud_revoked_ms < 0)
        return false;
    for (uint64_t id : {0x300, 0x301, 0x302}) {
        const auto rows = slots_.find(id);
        if (rows != slots_.end())
            for (const SlotInfo &r : rows->second)
                if (r.content && (r.map_status == 1 || r.map_status == 2))
                    return true;
    }
    return false;
}

/* It has waited long enough, whatever 323's status says now. */
bool SlotManager::hud_lock_over(int i, int64_t now_ms) const
{
    return hud_lock_waits(i) && (hud_lock_stock(i) || now_ms >= hud_lock_end_ms(i));
}

bool SlotManager::popup_blocks(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    const bool guarded = spec.guarded_hud();
    if (!guarded && !t.yield) {
        if (t.popup_ms >= 0)
            log_info("target %s: a layer keeps it shown (yield 0); asking again", spec.name.c_str());
        t.popup_ms = -1;
        return false;
    }
    // A cached free table can precede the stock roadbook at route start.
    // Wait a full quiet interval from the first clear tick, even after a
    // gap in ticks or a reconnect, and never time out a foreground event.
    if (guarded) {
        if (!hud_unnamed_warning())
            t.hud_unnamed_ms = -1;
        else if (t.hud_unnamed_ms < 0)
            t.hud_unnamed_ms = now_ms;
        t.hud_unnamed = t.hud_unnamed_ms >= 0 && now_ms - t.hud_unnamed_ms >= kHudConfirmMs;
        const auto own = slots_.find(spec.slot);
        if (t.requested && own != slots_.end())
            for (const SlotInfo &r : own->second)
                if (r.status == 2 && r.content == spec.scene_id && r.map_status == 1) {
                    t.hud_misses = 0;
                    t.hud_bank_own = true;
                }
        // Asked for over the disabled bank and gone again without our row
        // ever mapped, whatever its status said: missed as well.
        if (!t.requested && t.hud_bank_asked) {
            t.hud_bank_try = false;
            if (!t.hud_bank_own)
                hud_missed(i, now_ms);
            t.hud_bank_ms = -1;
        }
        t.hud_bank_asked = t.requested && t.hud_bank_try;
        if (!t.requested)
            t.hud_bank_own = false;
    }
    if (guarded && !t.hud_offer && t.hud_refreshed && !t.hud_unconfirmed &&
        t.status.state == TargetState::Shown && now_ms - t.shown_ms >= kHudConfirmMs &&
        slot_status(spec.slot) == 1 && slot_status(0x300) == 0 &&
        slot_status(0x301) == 0 && slot_status(0x302) == 0) {
        // A refresh still did not confirm the own row. Never start a
        // second flashing loop when the display enables 300 on release:
        // the next request waits, longer each time.
        t.hud_bank_try = t.hud_bank_asked = false;
        hud_missed(i, now_ms);
    }
    if (t.hud_unconfirmed && !t.requested && now_ms >= t.hud_retry_ms)
        t.hud_unconfirmed = false;
    if (guarded && !t.requested) {
        if (!hud_bank_idle(i))
            t.hud_bank_ms = -1;
        else if (t.hud_bank_ms < 0)
            t.hud_bank_ms = now_ms;
        const bool idle = t.hud_bank_ms >= 0 && now_ms - t.hud_bank_ms >= kHudBankMs && !t.hud_unconfirmed;
        if (idle && !t.hud_bank_try)
            log_info("target hud: navigation bank left disabled and empty: 323 may be asked for");
        t.hud_bank_try = idle || hud_bank_quick(i, now_ms);
    }
    const bool over_failed = guarded && hud_over_fail(i, now_ms);
    const bool offer = guarded && hud_handoff(i, now_ms);
    bool shown = guarded && (over_failed || t.hud_unconfirmed || hud_unknown_warning(i) ||
                             (!offer && (!hud_roadbooks_.empty() || t.hud_offer)));
    /* Stock content parked behind ours in our own slot (the HMI mapped its
     * content after ours: Google Maps' turn cards on the HUD) - a target
     * that doesn't contend gives way to it, or the HMI moves that content
     * elsewhere (the cluster). A contending one (the Waze map) keeps it. */
    if (!t.contend) {
        auto rows = slots_.find(spec.slot);
        if (rows != slots_.end())
            for (const SlotInfo &r : rows->second)
                shown = shown || (r.content != 0 && r.content != spec.scene_id && r.map_status == 3 &&
                                  !hud_parked_card(i, r));
    }
    if (hud_lock_over(i, now_ms)) {
        // Asked for again and still no row of ours: longer each time.
        if (t.hud_revoked_ms < 0 && slot_status(kHudSlotId) > 0)
            hud_missed(i, now_ms);
        shown = true;
    }
    for (uint64_t slot : spec.yield_slots) {
        if (slot == 0x300 && offer)
            continue;
        // Stock content a new or pending attempt stands over (hud_over).
        const int k = guarded ? over_index(slot) : -1;
        if (k == 1 && (hud_popup_left(i, now_ms) || hud_popup_prelock(i, now_ms)))
            continue;
        // Ours is still shown in the 323 KOMBI has just disabled for it: it
        // is unmapped with the lock, kept, and mapped again over it.
        if (k >= 0 && (over_held(i, k) || ((!t.requested || hud_lock_waits(i)) && over_new(i, k))))
            continue;
        // All three slots must report available before the first request.
        // An already shown High3 scene can itself disable the empty bank.
        if (guarded && slot_status(slot) != 1 && !(slot == 0x300 && hud_owns_navigation(i, now_ms)) &&
            !(slot == 0x300 && t.hud_bank_try && !slot_status(slot) &&
              (!t.requested || t.status.state != TargetState::Shown || now_ms - t.shown_ms < kHudConfirmMs)) &&
            !(slot == 0x300 && !slot_status(slot) &&
              (hud_lock_due(i, now_ms) || (t.kept && !slot_status(kHudSlotId) && hud_popup_alone(i, now_ms)))))
            shown = true;
        auto rows = slots_.find(slot);
        if (rows == slots_.end())
            continue;
        for (const SlotInfo &r : rows->second)
            shown = shown || (r.content != 0 && (guarded || !is_guidance(r.content)) && (r.map_status == 1 || r.map_status == 2));
    }
    const bool new_block = guarded && shown && (t.popup_ms < 0 || !t.hud_settle);
    if (guarded && (shown || t.hud_settle)) {
        t.hud_settle = shown;
        if (!shown)
            t.popup_ms = now_ms;
    }
    if (shown) {
        if (new_block)
            log_info("target hud: blocked, roadbook 0x1000210=%d 0x1000211=%d, slot status 0x300=%d 0x321=%d 0x322=%d 0x323=%d",
                     (int)hud_roadbooks_.count(0x01000210), (int)hud_roadbooks_.count(0x01000211),
                     slot_status(0x300), slot_status(0x321), slot_status(0x322), slot_status(0x323));
        if (t.popup_ms < 0)
            log_info("target %s: stock content shows in a slot it gives way to (a pop-up, or parked behind it)", spec.name.c_str());
        t.popup_ms = now_ms;
        return true;
    }
    if (t.popup_ms < 0)
        return false;
    if (now_ms - t.popup_ms < (guarded && hud_over_quick(i, now_ms) ? kOverQuietMs : (int64_t)spec.yield_ms))
        return true;
    log_info("target %s: the pop-up has gone; asking again", spec.name.c_str());
    t.popup_ms = -1;
    return false;
}

/* A slot the table names as someone else's is not asked for, unless a
 * contending layer takes it from the stock HMI: the target waits for it to
 * be free. */
bool SlotManager::yields(int i, int64_t now_ms)
{
    const Holder h = other_holder(i);
    if (h != Holder::Foreign && (h != Holder::Stock || t_[i].contend))
        return false;
    if (t_[i].status.state != TargetState::Waiting || t_[i].status.holder != h || t_[i].status.retry_ms >= 0)
        set(i, TargetState::Waiting, h, "slot in use", now_ms, -1);
    return true;
}

void SlotManager::want(int i, bool wanted, bool contend, bool guide_hold, bool yield, bool preload, bool remember)
{
    // The quiet interval before a request is for a HUD that is not ours. One
    // still shown (its linger) stays: every layer of the client hidden for a
    // moment, as when its 3D lease lapses, cost the slot for seconds.
    if (wanted && !t_[i].wanted && specs_[i].guarded_hud() &&
        !(t_[i].requested && (t_[i].status.state == TargetState::Shown || t_[i].status.state == TargetState::Lingering)))
        t_[i].hud_settle = true;
    t_[i].wanted = wanted && !t_[i].refused;
    if (!wanted)
        t_[i].hud_unconfirmed = false;
    t_[i].contend = t_[i].wanted && contend;
    if (t_[i].remember != remember) {
        t_[i].remember = remember;
        if (t_[i].requested)
            port_->set_remember(specs_[i].content, remember);
    }
    t_[i].guide_hold = guide_hold;
    t_[i].yield = yield;
    t_[i].preload = preload && !t_[i].refused;
}

bool SlotManager::fall_back(int i, const std::string &why, int64_t now_ms)
{
    Target &t = t_[i];
    if (!specs_[i].fallback_scene_id)
        return false;
    log_warn("target %s: scene 0x%llx %s; falling back to 0x%llx until cluster-render restarts",
             specs_[i].name.c_str(), (unsigned long long)specs_[i].scene_id, why.c_str(),
             (unsigned long long)specs_[i].fallback_scene_id);
    take_down(i, now_ms);
    drop_scene(i);
    released_.erase(specs_[i].scene_id);
    specs_[i].scene_id = specs_[i].fallback_scene_id;
    specs_[i].fallback_scene_id = 0;
    t.ladder = 0;
    status_gen_++;
    return true;
}

// A callback alone never identifies the slot. Drop the early foreground
// observation on any transition, including a warning or background.
void SlotManager::on_turn_visibility(uint64_t content, uint32_t status)
{
    for (const auto &o : kOverSlots)
        if (content == o.content)
            over_cb_[content] = {status, ++over_seq_};
    if (content == kOverSlots[1].content)
        for (size_t i = 0; i < t_.size(); ++i)
            if (specs_[i].guarded_hud())
                t_[i].hud_popup_came = t_[i].hud_popup_came ||
                                       (status == 1 && t_[i].requested && t_[i].status.state == TargetState::Shown &&
                                        !hud_hidden((int)i));
    if (content == 0x01000210 || content == 0x01000211) {
        hud_first_roadbook_ = false;
        hud_parked_.erase(content);
        if (status == 3 && hud_roadbooks_.count(content)) {
            hud_parked_.insert(content);
            for (const auto &t : t_)
                if (t.hud_offer && content == t.hud_offered_layout && (!t.hud_confirmed || t.hud_recheck_ms >= 0)) {
                    hud_roadbooks_.erase(content);
                    hud_parked_.erase(content);
                }
        }
    }
    if (content != 0x01000310 && content != kGuideWarning &&
        content != 0x01000311 && content != 0x01000312)
        return;
    if (content != 0x01000311 && content != 0x01000312)
        turn_front_ms_ = -1;
    if (status == 1 || status == 2)
        visible_turns_.insert(content);
    else
        visible_turns_.erase(content);
}

bool SlotManager::stock_turn_visible() const
{
    const int guide = index("guide_auto");
    if (guide < 0 || !specs_[guide].trip_preview)
        return false;
    if (visible_turns_.count(kGuideWarning) || visible_turns_.count(0x01000310))
        return true;
    // The warning variant can appear before auto has selected a slot.
    for (uint64_t slot : {0x105, 0x103}) {
        auto rows = slots_.find(slot);
        if (rows == slots_.end())
            continue;
        for (const auto &s : rows->second)
            if ((s.content == kGuideWarning || s.content == 0x01000310) &&
                (s.map_status == 1 || s.map_status == 2))
                return true;
    }
    return false;
}

// The clock area belongs to KOMBI. Require positive evidence that
// the road row is available, even when our turn-box hold is shown.
bool SlotManager::trip_blocked(int i) const
{
    if (!specs_[i].trip_preview)
        return false;
    // Keep a parked scene transparent throughout a reduced-panel handoff,
    // even if the lower road row comes back before the panel leaves.
    SlotInfo front;
    if (visible_turns_.count(kGuideWarning) || visible_turns_.count(0x01000312) ||
        yield_to(i, &front) == kGuideWarning)
        return true;
    // Roadbook IC 50105 (LaneGuiding_ReducedCCM) signals that the
    // normal lower layout has yielded space to Check Control.
    auto lanes = slots_.find(0x101);
    if (lanes != slots_.end())
        for (const SlotInfo &s : lanes->second)
            if (s.content == 0x01000312 && (s.map_status == 1 || s.map_status == 2))
                return true;
    auto road = slots_.find(0x102);
    if (road == slots_.end() || slot_status(0x102) != 2)
        return true;
    bool available = false;
    for (const SlotInfo &s : road->second) {
        if (s.map_status != 1 && s.map_status != 2)
            continue;
        if (s.content != 0x01000313)
            return true;
        available = s.map_status == 1;
    }
    return !available;
}

// The ordinary BMW arrows and ETA share pixels on High3. An actual
// warning suspends the strip; this ordinary handoff just delays drawing
// until 311 has left the foreground. Do not treat it as Check Control.
bool SlotManager::trip_obscured(int i) const
{
    if (!specs_[i].trip_preview)
        return false;
    // The map callback can precede the slot table by several frames.
    // Keep ownership of the row while the normal strip is being parked.
    if (visible_turns_.count(0x01000311))
        return true;
    const auto lanes = slots_.find(0x101);
    if (lanes == slots_.end())
        return false;
    for (const SlotInfo &s : lanes->second)
        if (s.content == 0x01000311 && (s.map_status == 1 || s.map_status == 2))
            return true;
    return false;
}

void SlotManager::trip_layer(int i, bool present, int64_t now_ms)
{
    Target &t = t_[i];
    if (!present)
        t.trip_start = -1;
    else if (t.trip_start < 0) {
        t.trip_start = now_ms;
        t.warm_dropped = false;
    }
}

void SlotManager::follow(int64_t now_ms, bool lane_row_claimed)
{
    for (size_t k = 0; k < specs_.size(); k++) {
        const int i = (int)k;
        Target &t = t_[i];
        if (specs_[i].follows.empty())
            continue;
        const int lead = index(specs_[i].follows);
        const bool declined = lead >= 0 && !t_[lead].guide_hold;
        if (declined != t.declined)
            log_info("target %s: %s", specs_[i].name.c_str(),
                     declined ? "not held: a layer of the target it follows has guide_hold 0"
                              : "held again while the target it follows is shown");
        t.declined = declined;
        /* The box mapped in the slot, or, while held, within kNotMappedMs of
         * the last pass it was: a take-over's unmap and the HMI's map again
         * behind ours are reported apart. */
        // On 030 the display lists the turn box before mapping it.
        // On a fresh trip, start the transparent hold in that free slot.
        // Never evict anything based on a reservation alone.
        const TargetSpec &spec = specs_[i];
        bool prepare = false;
        // On 030 the normal row was first listed 1422 ms after the
        // ETA layer arrived. Allow the initial acquisition interval.
        if (spec.trip_preview && t.trip_start >= 0 && now_ms - t.trip_start < 2500 &&
            !declined && !t.given_up && lead >= 0 && t_[lead].status.state == TargetState::Shown &&
            (!spec.slot || spec.slot == 0x105) && takes(i, 0x01000310) &&
            std::find(spec.table_slots.begin(), spec.table_slots.end(), 0x105) != spec.table_slots.end()) {
            auto rows = slots_.find(0x105);
            if (rows != slots_.end()) {
                bool named = false, free = true;
                for (const SlotInfo &s : rows->second) {
                    named |= s.content == 0x01000310 && !s.klass && !s.map_status;
                    free &= s.status && (s.content == spec.scene_id || !s.map_status || s.map_status == 3);
                }
                prepare = named && free && (t.preparing || (!t.requested && slot_status(0x105) == 1));
                if (prepare && !spec.slot)
                    move_hold(i, 0x105, "030 turn box listed before mapping", now_ms);
            }
        }
        if (prepare != t.preparing)
            log_info("target %s: early trip hold %s", spec.name.c_str(), prepare ? "start" : "end");
        t.preparing = prepare;
        const bool cover = spec.lane_preview && lane_covered(i, now_ms);
        const bool mapped = box_mapped(i) || cover;
        if (mapped)
            t.box_ms = now_ms;
        /* Kept through a lock: the lock unmapped the box with ours. */
        const bool boxed = mapped || t.kept || (t.requested && t.box_ms >= 0 && now_ms - t.box_ms < kNotMappedMs);
        if (boxed != t.boxed)
            log_info("target %s: %s; slot 0x%llx %s", specs_[i].name.c_str(),
                     boxed ? "the box is mapped: held while the map is shown" : "no box mapped: not held",
                     (unsigned long long)specs_[i].slot, rows_text(specs_[i].slot).c_str());
        t.boxed = boxed;
        /* While the map is kept through a lock or mapped again after it, a
         * hold stays held only when that lock took it too: kept, mapped
         * again since, or its own slot locked with its loss still to come. */
        const bool lead_kept = lead >= 0 && kept(lead);
        if (!lead_kept)
            t.lock_hold = false;
        if (t.kept)
            t.lock_hold = true;
        const bool lead_on = lead >= 0 && (t_[lead].status.state == TargetState::Shown ||
                                           (lead_kept && (t.kept || (t.requested && (t.lock_hold || locked(i))))));
        bool shown = lead_on && !declined && (boxed || prepare);
        bool lane_warm = false;
        if (spec.lane_preview) {
            const int guide = index("guide_auto");
            // Only a displayed card or a ready clock on a granted guide
            // can claim this row.
            // Check Control and a missing road status both restore BMW lanes.
            const SlotInfo *front = holder_row(i);
            const bool normal = front && front->content == 0x01000311 && front->map_status == 1 && !front->klass;
            const bool clear = lead_on && !declined && guide >= 0 && specs_[guide].trip_preview &&
                               !trip_blocked(guide) && !locked(i) && t_[lead].status.state == TargetState::Shown &&
                               t_[lead].wanted;
            const bool trip = guide >= 0 && t_[guide].trip_start >= 0;
            if (!trip)
                t.warm_dropped = false;
            // Prefetch while an ETA is pending. A loaded clock strip alone
            // cannot displace the ordinary lanes.
            lane_warm = clear && trip && t_[guide].status.state == TargetState::Shown &&
                        !t.given_up && !t.kept && !t.warm_dropped && port_->preloads() &&
                        (cover || (slot_status(spec.slot) == 2 && normal) || (t.loaded && t.unmapping));
            shown = shown && lane_row_claimed && clear &&
                    (cover || (slot_status(spec.slot) == 2 && (normal || (t.requested && !front))));
        }

        SlotInfo row;
        const uint64_t y = yield_to(i, &row);
        if (y != t.yielding) {
            if (y)
                log_info("target %s: hold yields to 0x%llx (class %u, map status %u); slot 0x%llx %s",
                         specs_[i].name.c_str(), (unsigned long long)y, row.klass, row.map_status,
                         (unsigned long long)specs_[i].slot, rows_text(specs_[i].slot).c_str());
            else
                log_info("target %s: hold no longer yields: 0x%llx is not shown in slot 0x%llx",
                         specs_[i].name.c_str(), (unsigned long long)t.yielding, (unsigned long long)specs_[i].slot);
            t.yielding = y;
        }
        /* The KOMBI can park a shown hold before the slot table names
         * what displaced it. Wait for the occupant before charging a loss:
         * a fourth loss would release the hold for the rest of the drive. */
        if (t.park_loss == ParkLoss::Pending && !y && holder_row(i)) {
            note_loss(i, "parked again behind other content", t.since_ms);
            t.park_loss = ParkLoss::Counted;
        }
        if (y && y != kGuideWarning && !(spec.lane_preview && y == 0x01000312) && t.requested && t.park_loss != ParkLoss::Counted)
            note_loss(i, "yielded to other content", now_ms);
        // On 030 the display can already have parked the transparent scene
        // behind the reduced panel. Keep that existing mapping only. Never
        // request or take over a slot while the reduced panel is in front.
        if (spec.trip_preview && y == kGuideWarning && row.klass == 1024 && row.map_status == 1 &&
            shown && !t.given_up && t.requested && t.status.state == TargetState::Parked &&
            t.trip_start >= 0 && t_[lead].wanted && t_[lead].status.state == TargetState::Shown &&
            slot_status(spec.slot) == 2 && !locked(i)) {
            bool ours = false, normal = false, other = false;
            for (const SlotInfo &s : slots_.at(spec.slot)) {
                ours |= s.content == spec.scene_id && s.map_status == 3;
                normal |= s.content == 0x01000310 && s.map_status == 3;
                other |= s.content != kGuideWarning && (s.map_status == 1 || s.map_status == 2);
            }
            if (ours && normal && !other) {
                t.park_loss = ParkLoss::None;
                want(i, true, false);
                continue;
            }
        }
        lane_warm = lane_warm && !y && !t.given_up;
        if (lane_warm && !lane_row_claimed && cover && t.status.state == TargetState::Shown) {
            // Clear the visible cover immediately on an empty field. Keep
            // only its fetch, and wait for confirmation before reusing it.
            if (unmap(i, now_ms))
                port_->refresh_slots();
            else
                lane_warm = false;
        }
        if ((y || t.given_up || (spec.lane_preview && !shown)) && (t.requested || t.kept)) {
            release(i, now_ms);
            lane_warm = false;
        }
        // Between routes, unmap a shown guide without discarding its
        // fetch. Releasing it and immediately fetching it again races the
        // display's removal of the old copy on a quick route restart.
        const bool reduced = spec.trip_preview && visible_turns_.count(kGuideWarning);
        const bool show = shown && !y && !t.given_up && (!reduced || t.requested);
        if (!lead_on || declined)
            t.warm_dropped = false;
        const bool ending = !show && t.trip_start < 0 && !y && !reduced &&
                            (t.status.state == TargetState::Shown || t.status.state == TargetState::Lingering);
        const bool warm = spec.trip_preview && lead_on && !declined && !t.given_up &&
                          t_[lead].wanted && t_[lead].status.state == TargetState::Shown &&
                          !t.kept && (ending || (!t.requested && (t.loaded || (!y && !reduced && !t.warm_dropped))));
        want(i, show, !reduced, true, true, warm || lane_warm);
    }
}

bool SlotManager::takes(int i, uint64_t content) const
{
    const std::vector<uint64_t> &c = specs_[i].take_over_contents;
    return std::find(c.begin(), c.end(), content) != c.end();
}

// High3 can report "available" between unmapping the stock row and
// promoting a parked scene. Allow only an in-flight handoff in 0x101.
// Once in front the cover itself is evidence, even if BMW leaves the
// ordinary strip unmapped for the rest of the same recommendation.
bool SlotManager::lane_covered(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (!t.requested || spec.slot != 0x101 || spec.scene_id != 0x010004f2)
        return false;
    const int status = slot_status(spec.slot);
    if (status != 2 && (status != 1 || t.takeover_sent_ms < t.last_request_ms ||
                        now_ms - t.takeover_sent_ms >= kLanePromotionMs))
        return false;
    bool ours = false;
    for (const SlotInfo &s : slots_.at(spec.slot)) {
        if (s.content == spec.scene_id && !s.klass && s.map_status == (status == 1 ? 3u : 1u))
            ours = true;
        else if (!((s.content == 0x01000311 && !s.klass) || (s.content == 0x01000312 && s.klass == 1024)) ||
                 (s.map_status != 0 && s.map_status != 3))
            return false;
    }
    return ours;
}

bool SlotManager::box_mapped(int i) const
{
    auto it = slots_.find(specs_[i].slot);
    if (it == slots_.end())
        return false;
    for (const SlotInfo &s : it->second)
        if (s.map_status && takes(i, s.content))
            return true;
    return false;
}

uint64_t SlotManager::yield_to(int i, SlotInfo *row) const
{
    auto it = slots_.find(specs_[i].slot);
    if (it == slots_.end())
        return 0;
    for (const SlotInfo &s : it->second)
        if (s.content && (s.map_status == 1 || s.map_status == 2) && s.content != specs_[i].scene_id &&
            !takes(i, s.content)) {
            *row = s;
            return s.content;
        }
    return 0;
}

void SlotManager::note_loss(int i, const char *how, int64_t now_ms, bool move)
{
    Target &t = t_[i];
    if (specs_[i].follows.empty() || (locked(i) && !move) || t.given_up)
        return;
    t.losses.push_back(now_ms);
    while (now_ms - t.losses.front() > kHoldLossMs)
        t.losses.erase(t.losses.begin());
    if ((int)t.losses.size() <= kHoldLosses)
        return;
    t.given_up = true;
    log_warn("target %s: hold given up: its scene %s, %zu losses within %lld s; not asked for again until "
             "cluster-render restarts; slot 0x%llx %s",
             specs_[i].name.c_str(), how, t.losses.size(), (long long)(kHoldLossMs / 1000),
             (unsigned long long)specs_[i].slot, rows_text(specs_[i].slot).c_str());
}

uint64_t SlotManager::reported_slot(int i, const std::map<uint64_t, std::vector<SlotInfo>> &rows,
                                    std::string *why) const
{
    /* A disabled slot's rows are as the lock found them, not where the box
     * goes. */
    const std::vector<uint64_t> &allowed = specs_[i].table_slots;
    int best = 0;
    const SlotInfo *box = nullptr;
    for (uint64_t id : allowed) {
        auto r = rows.find(id);
        if (r == rows.end())
            continue;
        for (const SlotInfo &s : r->second) {
            if (!s.status || !s.map_status || !takes(i, s.content))
                continue;
            const int rank = (s.map_status == 1 || s.map_status == 2 ? 2 : 1) * 2 + (id == specs_[i].slot);
            if (rank > best) {
                best = rank;
                box = &s;
            }
        }
    }
    char b[96];
    if (box) {
        std::snprintf(b, sizeof b, "where the slot table reports 0x%llx (class %u, map status %u)",
                      (unsigned long long)box->content, box->klass, box->map_status);
        *why = b;
        return box->slot;
    }
    return 0;
}

void SlotManager::move_hold(int i, uint64_t slot, const std::string &why, int64_t now_ms)
{
    Target &t = t_[i];
    TargetSpec &spec = specs_[i];
    char was[48] = "no slot before";
    if (spec.slot)
        std::snprintf(was, sizeof was, "was slot 0x%llx%s", (unsigned long long)spec.slot,
                      t.requested ? ", released there" : "");
    log_info("target %s: hold moves to slot 0x%llx, %s (%s); ours 0x%llx; slot 0x%llx %s", spec.name.c_str(),
             (unsigned long long)slot, why.c_str(), was, (unsigned long long)spec.scene_id, (unsigned long long)slot,
             rows_text(slot).c_str());
    if (spec.trip_preview && !spec.slot && t.loaded && !t.unmapping &&
        (t.status.state == TargetState::Loading || t.status.state == TargetState::Loaded)) {
        // Fetch has no slot. Bind on the first map without discarding it.
        spec.slot = slot;
        status_gen_++;
        return;
    }
    if (spec.slot)
        note_loss(i, "moved with the box to another slot", now_ms, true);
    take_down(i, now_ms);
    spec.slot = slot;
    status_gen_++;
    t.verdict = false;
    t.removed_ms = -1;
    t.not_ready = 0;
    t.slot_away = t.lock_away = t.lock_seen = false;
    t.ahead.clear();
    t.fresh_retry = false;
    const TargetStatus &st = t.status;
    if (st.state == TargetState::Waiting && st.retry_ms > now_ms)
        set(i, TargetState::Waiting, Holder::None, st.reason, now_ms, st.retry_ms);
    else
        set(i, TargetState::Idle, Holder::None, "", now_ms);
}

void SlotManager::end_alt(int i, const char *why)
{
    TargetSpec &spec = specs_[i];
    if (!spec.alt_slot)
        return;
    log_info("target %s: stays in slot 0x%llx for the rest of the process, no move to 0x%llx: %s; slot 0x%llx %s",
             spec.name.c_str(), (unsigned long long)spec.slot, (unsigned long long)spec.alt_slot, why,
             (unsigned long long)spec.slot, rows_text(spec.slot).c_str());
    spec.alt_slot = 0;
    t_[i].alt_since_ms = -1;
    status_gen_++;
}

void SlotManager::end_alts(const char *why)
{
    for (size_t i = 0; i < specs_.size(); i++)
        end_alt((int)i, why);
}

void SlotManager::check_alt(int i, int64_t now_ms)
{
    TargetSpec &spec = specs_[i];
    Target &t = t_[i];
    if (!spec.alt_slot)
        return;
    const int own = slot_status(spec.slot), alt = slot_status(spec.alt_slot);
    if (own > 0) {
        end_alt(i, "its slot reported enabled");
        return;
    }
    if (alt <= 0) {
        t.alt_since_ms = -1;
        return;
    }
    if (t.alt_since_ms < 0)
        t.alt_since_ms = now_ms;
    if (now_ms - t.alt_since_ms < kAltMs)
        return;
    std::string yields;
    char b[24];
    for (uint64_t s : spec.alt_yield_slots) {
        std::snprintf(b, sizeof b, "0x%llx", (unsigned long long)s);
        yields += (yields.empty() ? "" : ",") + std::string(b);
    }
    log_info("target %s: moves to its alternate slot 0x%llx, %ux%u, yield slots %s, for the rest of the process: the "
             "slot table has reported it enabled and slot 0x%llx %s for %lld ms, 0x%llx never enabled since the start; "
             "slot 0x%llx %s",
             spec.name.c_str(), (unsigned long long)spec.alt_slot, spec.alt_width, spec.alt_height,
             yields.empty() ? "none" : yields.c_str(), (unsigned long long)spec.slot,
             own < 0 ? "not listed" : "disabled", (long long)(now_ms - t.alt_since_ms),
             (unsigned long long)spec.slot, (unsigned long long)spec.alt_slot, rows_text(spec.alt_slot).c_str());
    take_down(i, now_ms);
    drop_scene(i);
    /* A new target, every count from 0, nothing wanted: its clients' layers
     * are of the old size until they connect again; the next pass's wants
     * are of what is left. */
    Target fresh;
    fresh.since_ms = now_ms;
    t = fresh;
    spec.alt_from = spec.slot;
    spec.slot = spec.alt_slot;
    spec.width = spec.alt_width;
    spec.height = spec.alt_height;
    spec.yield_slots = spec.alt_yield_slots;
    spec.alt_slot = 0;
    status_gen_++;
    if (on_retarget)
        on_retarget(i, now_ms);
}

void SlotManager::note_ahead(int i)
{
    auto it = slots_.find(specs_[i].slot);
    if (it == slots_.end())
        return;
    for (const SlotInfo &s : it->second)
        if (s.map_status != 0 && holder_of(s.content, s.slot) == Holder::Stock)
            t_[i].ahead.insert(s.content);
}

std::string SlotManager::rows_text(uint64_t slot) const
{
    auto it = slots_.find(slot);
    if (it == slots_.end() || it->second.empty())
        return "not reported";
    std::string s = "status " + std::to_string(it->second.front().status) + ":";
    char b[80];
    for (const SlotInfo &r : it->second) {
        std::snprintf(b, sizeof b, "%s 0x%llx class %u map %u", &r == &it->second.front() ? "" : ",",
                      (unsigned long long)r.content, r.klass, r.map_status);
        s += b;
    }
    return s;
}

std::string SlotManager::table_text() const
{
    std::string s;
    char b[40];
    for (const auto &kv : slots_) {
        if (kv.second.empty())
            continue;
        std::snprintf(b, sizeof b, "slot 0x%llx ", (unsigned long long)kv.first);
        s += b + rows_text(kv.first) + "\n";
    }
    return s;
}

void SlotManager::written(int i, bool frame, int64_t now_ms)
{
    if (t_[i].status.state != TargetState::Shown)
        return;
    Target::Writes &w = t_[i].writes;
    w.last_ms = now_ms;
    if (!frame || w.frame_ms == now_ms)
        return;
    if (w.frame_ms >= 0 && now_ms - w.frame_ms <= Governor::kActiveMs)
        w.moving_ms = now_ms;
    w.frame_ms = now_ms;
}

/* Snapshot before the display goes: frames arriving after the silence
 * cannot qualify it. A single picture or a preload is not moving video. */
void SlotManager::heartbeat_silent(int64_t now_ms)
{
    for (size_t i = 0; i < t_.size(); i++) {
        Target::Writes &w = t_[i].writes;
        w.at_stall = Drawing::None;
        if (w.moving_ms >= 0 && now_ms - w.moving_ms <= Governor::kLostVideoMs)
            w.at_stall = Drawing::Video;
        else if (!specs_[i].share && w.last_ms >= 0 && now_ms - w.last_ms <= Governor::kActiveMs)
            w.at_stall = Drawing::Upload;
    }
}

void SlotManager::slept()
{
    for (Target &t : t_)
        t.writes = {};
}

void SlotManager::log_incident(int i, TargetState s, Holder h, const std::string &reason)
{
    Target &t = t_[i];
    std::string why;
    auto has = [&reason](const char *x) { return reason.find(x) != std::string::npos; };
    if (!loss_hint_.empty())
        why = loss_hint_;
    else if (s == TargetState::Unavailable)
        why = "display service gone";
    else if (s == TargetState::Parked)
        why = "parked behind other content";
    else if (reason == kPopupReason)
        why = "yielded to a pop-up";
    else if (locked(i) || reason == "slot locked")
        why = "slot locked";
    else if (h == Holder::Stock)
        why = "taken by the stock HMI";
    else if (h == Holder::Foreign)
        why = "taken by other content";
    else if (has("fetch removed"))
        why = "KOMBI removal";
    else if (has("offer stopped"))
        why = "stream gone";
    else if (has("unmapped") || has("not mapped"))
        why = "unmap";
    else if (has("not rendered"))
        why = "renderer unsubscribed";
    else
        why = reason.empty() ? std::string(target_state_name(s)) : reason;
    loss_hint_.clear();
    const std::string budget = budget_text ? ", " + budget_text() : std::string();
    log_warn("INCIDENT target %s lost: %s%s, since-shown %lld s", specs_[i].name.c_str(), why.c_str(), budget.c_str(),
             (long long)(t.incident_shown_ms / 1000));
    t.incident_logged = true;
    if (s == TargetState::Unavailable) {
        gone_logged_ = true;
        lost_drawing_ = std::max(lost_drawing_, t.writes.at_stall);
    }
}

void SlotManager::set(int i, TargetState s, Holder h, const std::string &reason, int64_t now_ms, int64_t retry_ms)
{
    Target &t = t_[i];
    TargetStatus &st = t.status;
    if (specs_[i].follows.empty()) {
        if (st.state == TargetState::Shown && s != TargetState::Shown && s != TargetState::Lingering && t.wanted) {
            t.incident_ms = now_ms;
            t.incident_shown_ms = now_ms - t.shown_ms;
            t.incident_logged = false;
            t.incident_asked = false;
            /* A loss the next table report decides: logged once it has. */
            if (!t.verdict)
                log_incident(i, s, h, reason);
        } else if (t.incident_ms >= 0) {
            /* The loss's first state once the verdict is in, or given up. */
            if (!t.incident_logged && !t.verdict)
                log_incident(i, s == TargetState::Shown ? st.state : s, s == TargetState::Shown ? st.holder : h,
                             s == TargetState::Shown ? st.reason : reason);
            if (s == TargetState::Shown) {
                const char *path = !t.incident_asked ? "shown again by the display"
                                   : t.remapped        ? "fast re-map"
                                                       : "full request";
                log_warn("INCIDENT target %s back after %lld ms, %s", specs_[i].name.c_str(),
                         (long long)(now_ms - t.incident_ms), path);
                t.incident_ms = -1;
            } else if ((s == TargetState::Idle || s == TargetState::Loading || s == TargetState::Loaded) && !t.wanted) {
                log_warn("INCIDENT target %s not back: released after %lld ms", specs_[i].name.c_str(),
                         (long long)(now_ms - t.incident_ms));
                t.incident_ms = -1;
            }
        }
    }
    if (s != TargetState::Shown)
        t.writes = {};
    if (st.state != s && !specs_[i].follows.empty())
        log_info("target %s: hold %s (was %s)%s%s; ours 0x%llx; slot 0x%llx %s", specs_[i].name.c_str(),
                 target_state_name(s), target_state_name(st.state), reason.empty() ? "" : ": ", reason.c_str(),
                 (unsigned long long)specs_[i].scene_id, (unsigned long long)specs_[i].slot,
                 rows_text(specs_[i].slot).c_str());
    if (st.state != s || st.holder != h || st.reason != reason)
        status_gen_++;
    if (st.state != s)
        t_[i].since_ms = now_ms;
    if (s != TargetState::Parked)
        t.park_loss = ParkLoss::None;
    st.state = s;
    st.holder = h;
    st.reason = reason;
    st.retry_ms = retry_ms;
    if (s != TargetState::Waiting)
        t_[i].fresh_retry = false;   /* only the fresh-retry wait may request early */
}

/* Out of the display's slot; the scene stays published. */
void SlotManager::take_down(int i, int64_t now_ms)
{
    Target &t = t_[i];
    t.hud_recheck_ms = -1;
    // A pending attempt over stock content ends with our request, except
    // across a fresh fetch retry of the same attempt.
    const bool over = hud_over_pending(i) && !t.hud_over_keep;
    if (t.hud_offer) {
        if (!t.hud_confirmed) {
            log_info("target hud: 030 turn not granted, keeping BMW roadbook");
            t.hud_declined = true;
            // The attempt over stock content was refused, now or by
            // hud_over_fail just before: only the occupant held the offer.
            bool refused = over;
            for (const auto &ep : t.hud_ep)
                refused |= ep.state == Target::HudEpisode::State::Refused;
            t.hud_over_declined = refused;
        }
        if (over)
            hud_over_end(i, t.hud_confirmed ? "released" : "030 turn not granted", !t.hud_confirmed);
        t.hud_offer = 0;
        t.hud_confirmed = false;
    }
    if (over)
        hud_over_end(i, t.hud_over_granted ? "released" : "not granted before release", !t.hud_over_granted);
    if (!t.requested && !t.kept && !t.loaded)
        return;
    if (port_->available()) {
        port_->release(specs_[i]);
        released_[specs_[i].scene_id] = now_ms;
    }
    t.requested = false;
    t.kept = t.remap = t.lock_takeover = t.lock_hold = false;
    t.loaded = t.from_load = t.load_done = t.unmapping = t.reshow = false;
    t.still_mapped_ms = -1;
    t.unmapped_ms = -1;
    t.status.rendering = Rendering::None;
    status_gen_++;
}

void SlotManager::on_other_fetch_failed(uint64_t content, int64_t now_ms)
{
    for (auto it = failed_fetch_.begin(); it != failed_fetch_.end();)
        it = now_ms - it->second > kHiddenWindowMs ? failed_fetch_.erase(it) : std::next(it);
    failed_fetch_[content] = now_ms;
}

// The content event can lead the slot table by hundreds of milliseconds.
// Request a fresh table. A parked guide can also use this observation
// while the named turn row still reports the pre-map state.
void SlotManager::on_other_foreground(uint64_t content, int64_t now_ms)
{
    // A BMW HUD roadbook may arrive before the corresponding slot row.
    // Keep the hold until unmap, including when no client is attached yet.
    if (content == 0x01000210 || content == 0x01000211) {
        hud_first_roadbook_ = false;
        hud_parked_.erase(content);
        hud_roadbooks_.insert(content);
        for (size_t i = 0; i < specs_.size(); ++i)
            if (specs_[i].guarded_hud()) {
                auto &t = t_[i];
                if (t.hud_offer && t.hud_confirmed && content == t.hud_offered_layout) {
                    if (t.hud_recheck_ms < 0)
                        t.hud_recheck_ms = now_ms;
                } else {
                    t.hud_settle = true;
                    if (t.hud_offer)
                        t.hud_declined = true;
                }
            }
        return;
    }
    if (content != 0x01000310 || now_ms < guide_poll_ms_ || !port_->available())
        return;
    for (size_t i = 0; i < specs_.size(); ++i) {
        const auto &spec = specs_[i];
        if (!spec.trip_preview || spec.follows.empty() || !takes((int)i, content) || t_[i].given_up)
            continue;
        const int lead = index(spec.follows);
        if (lead < 0 || !t_[lead].guide_hold || !t_[lead].wanted)
            continue;
        if (visible_turns_.count(content) && !visible_turns_.count(kGuideWarning))
            turn_front_ms_ = now_ms;
        guide_poll_ms_ = now_ms + 1000;
        log_info("target %s: stock turn box foreground, refreshing slot table", spec.name.c_str());
        port_->refresh_slots();
        return;
    }
}

void SlotManager::on_other_unmapped(uint64_t content, int64_t now_ms)
{
    hud_parked_.erase(content);
    if (content == 0x01000210 || content == 0x01000211)
        hud_first_roadbook_ = false;
    hud_roadbooks_.erase(content);
    auto f = failed_fetch_.find(content);
    if (f == failed_fetch_.end())
        return;
    const int64_t after = now_ms - f->second;
    failed_fetch_.erase(f);
    if (after > kHiddenWindowMs)
        return;
    bool listed = false;
    for (size_t i = 0; i < specs_.size(); i++) {
        auto rows = slots_.find(specs_[i].slot);
        if (rows == slots_.end())
            continue;
        bool in_slot = false;
        for (const SlotInfo &s : rows->second)
            in_slot = in_slot || s.content == content;
        if (!in_slot || !specs_[i].take_over_stock || !specs_[i].follows.empty() ||
            t_[i].status.state != TargetState::Shown)
            continue;
        listed = true;
        reshow((int)i, content, now_ms);
    }
    if (!listed)
        log_info("display: 0x%llx unmapped %lld ms after its fetch failed; no shown target's slot lists it",
                 (unsigned long long)content, (long long)after);
}

void SlotManager::drop_scene(int i)
{
    if (!t_[i].scene)
        return;
    scenes_->unpublish(specs_[i]);
    subs_.erase(specs_[i].scene_id);
    t_[i].scene = false;
    t_[i].resend_due = false;
    status_gen_++;
}

void SlotManager::republish(int i, int64_t now_ms)
{
    const TargetSpec &spec = specs_[i];
    Target &t = t_[i];
    log_info("target %s: its scene file replaced: scene 0x%llx published again in place, the slot kept",
             spec.name.c_str(), (unsigned long long)spec.scene_id);
    scenes_->unpublish(spec);
    subs_[spec.scene_id] = Subscribers();   /* its renderer subscribes again */
    t.scene_ms = now_ms;
    status_gen_++;
    std::string err;
    if (scenes_->publish(spec, &err))
        return;
    t.scene = false;
    subs_.erase(spec.scene_id);
    take_down(i, now_ms);
    wait(i, Holder::None, true, "scene: " + err, now_ms);
}

void SlotManager::unpublish_all()
{
    for (size_t i = 0; i < t_.size(); i++)
        drop_scene((int)i);
}

bool SlotManager::subscribed(uint64_t scene_id) const
{
    auto s = subs_.find(scene_id);
    return s != subs_.end() && !s->second.empty();
}

bool SlotManager::fetched(int target) const
{
    const TargetState s = t_[target].status.state;
    return s == TargetState::Shown || s == TargetState::Lingering || s == TargetState::Parked ||
           (s == TargetState::Loaded && t_[target].load_done);
}

bool SlotManager::other_fetched(int i) const
{
    for (size_t j = 0; j < t_.size(); j++)
        if ((int)j != i && fetched((int)j))
            return true;
    return false;
}

bool SlotManager::settled(int i, int64_t now_ms) const
{
    auto r = released_.find(specs_[i].scene_id);
    return r == released_.end() || now_ms - r->second >= kConfirmMs ||
           (port_->confirmed(specs_[i]) && !subscribed(specs_[i].scene_id));
}

/* Released because nothing wants it: the stock HMI's content is shown again
 * because of us, so the take-overs' count starts over (their 1.5 s spacing
 * stays). A hold's starts over only after kTakeOverSettleMs shown: the map
 * it follows can come and go faster than that. */
void SlotManager::release(int i, int64_t now_ms)
{
    Target &t = t_[i];
    take_down(i, now_ms);
    t.ladder = 0;
    t.removed_ms = -1;
    if (specs_[i].follows.empty()) {
        t.takeovers = 0;
        t.takeover_ms = t.takeover_sent_ms + kTakeOverMs[0];
    }
    set(i, TargetState::Idle, Holder::None, "", now_ms);
}

void SlotManager::wait(int i, Holder h, bool use_ladder, const std::string &reason, int64_t now_ms, int64_t from_ms,
                       int64_t min_ms)
{
    Target &t = t_[i];
    int64_t retry = -1;
    if (use_ladder) {
        retry = (from_ms >= 0 ? from_ms : now_ms) + std::max(kLadder[std::min(t.ladder, kLadderSteps - 1)], min_ms);
        t.ladder++;
    }
    /* A slot already reported away (the report can come before the loss)
     * counts from the start of the wait. */
    auto a = away_.find(specs_[i].slot);
    t.slot_away = a != away_.end() && a->second;
    t.lock_away = locked(i);
    set(i, TargetState::Waiting, h, reason, now_ms, retry);
}

bool SlotManager::prepare(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (t.scene) {
        t.resend_due = true;
    } else {
        const int other = by_published(spec.scene_id);   /* released: scene_busy */
        if (other >= 0) {
            log_info("target %s: unpublishing its released scene 0x%llx for target %s", specs_[other].name.c_str(),
                     (unsigned long long)spec.scene_id, spec.name.c_str());
            drop_scene(other);
        }
        std::string err;
        if (!scenes_->publish(spec, &err)) {
            wait(i, Holder::None, true, "scene: " + err, now_ms);
            return false;
        }
        t.scene = true;
        t.scene_ms = now_ms;
        t.fresh_retries = 0;
        subs_[spec.scene_id] = Subscribers();
        status_gen_++;
    }
    auto r = released_.find(spec.scene_id);
    if (r != released_.end()) {
        const bool confirmed = port_->confirmed(spec), unsubscribed = !subscribed(spec.scene_id);
        if (confirmed && unsubscribed)
            log_info("target %s: asking for scene 0x%llx %lld ms after its release, which the display confirmed%s",
                     spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - r->second),
                     sub_lines_ ? " and its renderer unsubscribed" : "");
        else
            log_warn("target %s: asking for scene 0x%llx %lld ms after its release, without %s",
                     spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - r->second),
                     !confirmed && !unsubscribed ? "the display's confirmation or its renderer unsubscribing"
                     : !confirmed                ? "the display's confirmation"
                                                 : "its renderer unsubscribing");
        released_.erase(r);
    }
    return true;
}

void SlotManager::acquire(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (scene_busy(i)) {
        set(i, TargetState::Waiting, Holder::None, "scene id in use by another target", now_ms, now_ms);
        return;
    }
    preparing_ = i;
    const bool prepared = prepare(i, now_ms);
    preparing_ = -1;
    if (!prepared)
        return;
    if (spec.guarded_hud())
        hud_latch(i, now_ms);
    t.requested = true;
    t.remapped = false;
    t.incident_asked = true;
    t.last_request_ms = t.mapped_ms = now_ms;
    t.mapped_seq = ++mapped_seq_;
    t.first_show = true;
    t.lock_seen = locked(i);
    t.unmapped_ms = -1;
    t.ahead.clear();
    if (!spec.follows.empty())
        note_ahead(i);
    t.watch_ms = now_ms;
    port_->request(spec);
    if (t.remember)
        port_->set_remember(spec.content, true);
    set(i, TargetState::Acquiring, Holder::None, "", now_ms);
}

void SlotManager::load(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (scene_busy(i) || scene_wanted(i)) {
        set(i, TargetState::Waiting, Holder::None, "scene id in use by another target", now_ms, now_ms);
        return;
    }
    preparing_ = i;
    const bool prepared = prepare(i, now_ms);
    preparing_ = -1;
    if (!prepared)
        return;
    log_info("target %s: preload: fetching scene 0x%llx, not mapping it", spec.name.c_str(),
             (unsigned long long)spec.scene_id);
    t.loaded = true;
    t.load_done = t.unmapping = false;
    t.still_mapped_ms = -1;
    t.last_request_ms = t.watch_ms = t.load_ms = now_ms;
    t.unmapped_ms = -1;
    port_->load(spec);
    set(i, TargetState::Loading, Holder::None, "", now_ms);
}

bool SlotManager::unmap(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (!t.requested || !port_->unmap(spec))
        return false;
    log_info("target %s: not wanted: scene 0x%llx unmapped, kept fetched while a layer has preload 1",
             spec.name.c_str(), (unsigned long long)spec.scene_id);
    to_loaded(i, now_ms);
    return true;
}

void SlotManager::reshow(int i, uint64_t other, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (!spec.take_over_stock || !spec.follows.empty() || !t.requested || t.status.state != TargetState::Shown ||
        !port_->unmap(spec))
        return;
    log_warn("INCIDENT target %s hidden: the display unmapped 0x%llx after its fetch failed, which hides slot 0x%llx "
             "on the KOMBI; unmapping scene 0x%llx, kept fetched, and mapping it again once the slot table reports "
             "it unmapped; slot %s",
             spec.name.c_str(), (unsigned long long)other, (unsigned long long)spec.slot,
             (unsigned long long)spec.scene_id, rows_text(spec.slot).c_str());
    to_loaded(i, now_ms);
    t.reshow = true;
}

void SlotManager::to_loaded(int i, int64_t now_ms)
{
    Target &t = t_[i];
    t.requested = false;
    t.loaded = t.load_done = t.unmapping = true;
    t.still_mapped_ms = -1;
    t.remap = t.from_load = t.lock_takeover = false;
    t.unmapped_ms = -1;
    t.status.rendering = Rendering::None;
    t.ladder = 0;
    t.removed_ms = -1;
    // Rapid changes of lane data must not bypass the hold's backoff.
    if (!specs_[i].lane_preview) {
        t.takeovers = 0;
        t.takeover_ms = t.takeover_sent_ms + kTakeOverMs[0];
    }
    set(i, TargetState::Loaded, Holder::None, "", now_ms);
}

void SlotManager::tick_loaded(int i, int64_t now_ms, bool *poll_slots)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    const TargetState s = t.status.state;
    if (!loads(i) && !t.wanted) {
        log_info("target %s: no layer has preload 1: its %s scene 0x%llx released", spec.name.c_str(),
                 target_state_name(s), (unsigned long long)spec.scene_id);
        take_down(i, now_ms);
        set(i, TargetState::Idle, Holder::None, "", now_ms);
        return;
    }
    if (s != TargetState::Loading && !t.load_done) {
        /* Taken out of Loading before its fetch completed: loaded again. */
        log_info("target %s: its load of scene 0x%llx was left before the fetch completed (target %s): released, "
                 "loaded again",
                 spec.name.c_str(), (unsigned long long)spec.scene_id, target_state_name(s));
        take_down(i, now_ms);
        set(i, TargetState::Idle, Holder::None, "", now_ms);
        return;
    }
    if (t.still_mapped_ms >= 0 && now_ms - t.still_mapped_ms >= kNotMappedMs) {
        log_warn("target %s: unmapped, and the slot table reports scene 0x%llx mapped for %lld ms since; releasing "
                 "it and loading it again; slot 0x%llx %s",
                 spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - t.still_mapped_ms),
                 (unsigned long long)spec.slot, rows_text(spec.slot).c_str());
        take_down(i, now_ms);
        wait(i, Holder::None, true, "unmapped, still mapped", now_ms);
        return;
    }
    if (s == TargetState::Loading) {
        if (now_ms - t.since_ms < kStartTimeoutMs)
            return;
        const bool accepted = port_->fetch_accepted(spec), stalled = accepted || t.no_fetch > 0;
        port_->no_answer(spec, now_ms);
        if (spec.lane_preview && !t.wanted) {
            log_info("target %s: unused lane fetch timed out, waiting for recommendations", spec.name.c_str());
            t.warm_dropped = true;
            release(i, now_ms);
            return;
        }
        take_down(i, now_ms);
        if (stalled)
            stalled_fetch(i, stall_text(accepted), now_ms);
        wait(i, Holder::None, true, accepted ? "fetch accepted, never completed" : "no answer from the display", now_ms);
        return;
    }
    if (!t.wanted) {
        if (s != TargetState::Loaded)
            set(i, TargetState::Loaded, Holder::None, "", now_ms);
        else if (now_ms - t.since_ms >= kLadderResetMs)
            t.ladder = 0;
        return;
    }
    if ((t.reshow || spec.trip_preview || spec.lane_preview) && t.unmapping) {
        if (now_ms - t.since_ms < kNotMappedMs) {
            *poll_slots = true;
            return;
        }
        log_warn("target %s: unmapped to show it again, and no slot table has reported scene 0x%llx unmapped in "
                 "%lld ms; releasing it and asking for it in full; slot 0x%llx %s",
                 spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - t.since_ms),
                 (unsigned long long)spec.slot, rows_text(spec.slot).c_str());
        take_down(i, now_ms);
        set(i, TargetState::Waiting, Holder::None, "hidden, not unmapped", now_ms, now_ms);
        return;
    }
    // A first map after a fetch is not a second map request.
    const bool first_guide = (spec.trip_preview || spec.lane_preview) && spec.slot &&
                             t.load_ms == t.last_request_ms && !t.unmapping;
    if (!first_guide && now_ms - t.last_request_ms < kMinRequestGapMs)
        return;
    if (yields(i, now_ms) || lock_holds(i, now_ms)) {
        *poll_slots = true;
        return;
    }
    remap(i, now_ms);
}

bool SlotManager::keep(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (!t.requested || !port_->keep(spec))
        return false;
    log_info("target %s: slot 0x%llx locked: the display unmapped scene 0x%llx and keeps it fetched; it is mapped "
             "again once the slot is back (kept %lld s at most)",
             spec.name.c_str(), (unsigned long long)spec.slot, (unsigned long long)spec.scene_id,
             (long long)(kKeepMs / 1000));
    t.requested = false;
    t.kept = true;
    t.lock_hold = !spec.follows.empty();
    t.kept_ms = now_ms;
    /* A new lock: a hold it did not take is held only while its own slot
     * is locked. */
    for (size_t j = 0; j < specs_.size(); j++)
        if (specs_[j].follows == spec.name && !t_[j].kept)
            t_[j].lock_hold = false;
    t.remap = t.lock_takeover = false;
    t.unmapped_ms = -1;
    t.verdict = false;
    t.removed_ms = -1;
    t.not_ready = 0;
    t.status.rendering = Rendering::None;
    set(i, TargetState::Waiting, Holder::None, "slot locked", now_ms, -1);
    return true;
}

void SlotManager::remap(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    const bool loaded = t.loaded;
    if (!port_->remap(spec, now_ms)) {
        if (loaded)
            log_info("target %s: wanted, and the display no longer holds its loaded scene 0x%llx: released, asked "
                     "for in full",
                     spec.name.c_str(), (unsigned long long)spec.scene_id);
        else
            log_info("target %s: slot 0x%llx back after %lld ms locked, and the display no longer holds scene 0x%llx: "
                     "released, asked for in full",
                     spec.name.c_str(), (unsigned long long)spec.slot, (long long)(now_ms - t.kept_ms),
                     (unsigned long long)spec.scene_id);
        take_down(i, now_ms);
        set(i, TargetState::Waiting, Holder::None, loaded ? "loaded scene dropped" : "slot free again", now_ms, now_ms);
        return;
    }
    if (t.reshow)
        log_info("target %s: scene 0x%llx reported unmapped: mapping it again, no fetch", spec.name.c_str(),
                 (unsigned long long)spec.scene_id);
    else if (loaded)
        log_info("target %s: wanted: mapping its loaded scene 0x%llx, no fetch, %lld ms after the fetch",
                 spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - t.last_request_ms));
    else
        log_info("target %s: slot 0x%llx back after %lld ms locked: mapping its kept scene 0x%llx again, no fetch",
                 spec.name.c_str(), (unsigned long long)spec.slot, (long long)(now_ms - t.kept_ms),
                 (unsigned long long)spec.scene_id);
    if (spec.guarded_hud()) {
        // The report that brings 323 back maps it at once, with no tick.
        t.hud_bank_try = t.hud_bank_try || hud_bank_quick(i, now_ms);
        hud_latch(i, now_ms);
    }
    t.kept = t.loaded = t.load_done = t.unmapping = t.reshow = false;
    t.still_mapped_ms = -1;
    t.from_load = loaded;
    t.requested = true;
    t.remap = t.remapped = t.incident_asked = true;
    t.lock_takeover = spec.take_over_stock && !loaded;
    t.last_request_ms = t.mapped_ms = now_ms;
    t.mapped_seq = ++mapped_seq_;
    t.first_show = true;
    t.lock_seen = false;
    t.unmapped_ms = -1;
    /* A renderer that unsubscribed meanwhile gets the scene whole when it
     * subscribes again. */
    t.resend_due = sub_lines_ && !subscribed(spec.scene_id);
    if (!spec.follows.empty()) {
        t.ahead.clear();
        note_ahead(i);
        t.box_ms = now_ms;   /* the HMI maps its box again with the unlock */
    }
    set(i, TargetState::Acquiring, Holder::None, "", now_ms);
}

bool SlotManager::remap_due(int i, int64_t now_ms)
{
    const Target &t = t_[i];
    return t.kept && t.wanted && port_->available() && !lock_trusted(i, now_ms) &&
           now_ms - t.last_request_ms >= kMinRequestGapMs;
}

void SlotManager::drop_kept(const char *why, int64_t now_ms)
{
    for (size_t k = 0; k < t_.size(); k++) {
        const int i = (int)k;
        if (t_[i].loaded) {
            log_info("target %s: %s: its loaded scene 0x%llx released; fetched again on the ladder",
                     specs_[i].name.c_str(), why, (unsigned long long)specs_[i].scene_id);
            take_down(i, now_ms);
            wait(i, Holder::None, true, why, now_ms);
            continue;
        }
        if (!t_[i].kept)
            continue;
        log_info("target %s: %s: its kept scene 0x%llx released; asked for in full once the slot is back",
                 specs_[i].name.c_str(), why, (unsigned long long)specs_[i].scene_id);
        take_down(i, now_ms);
        set(i, TargetState::Waiting, Holder::None, "slot locked", now_ms, now_ms);
    }
}

void SlotManager::on_availability(bool up, int64_t now_ms)
{
    if (on_display)
        on_display(up, now_ms);
    if (!slots_.empty())
        status_gen_++;
    slots_.clear();
    hud_roadbooks_.clear();
    hud_parked_.clear();
    hud_first_roadbook_ = up;
    visible_turns_.clear();
    turn_front_ms_ = -1;
    for (size_t i = 0; i < specs_.size(); ++i) {
        t_[i].hud_settle = specs_[i].guarded_hud();
        t_[i].hud_recheck_ms = -1;
        t_[i].hud_offer = 0;
        t_[i].hud_fetch_retries = 0;
        t_[i].hud_misses = 0;
        t_[i].hud_bank_ms = -1;
        t_[i].hud_bank_try = t_[i].hud_bank_asked = t_[i].hud_bank_own = false;
        t_[i].hud_unnamed_ms = -1;
        t_[i].hud_unnamed = false;
        t_[i].hud_confirmed = t_[i].hud_declined = t_[i].hud_unconfirmed = false;
        t_[i].hud_over_declined = false;
        for (auto &ep : t_[i].hud_ep)
            ep.gone_ms = -1;   /* the episodes stay latched; absence counts again from the next table */
    }
    away_.clear();
    disabled_.clear();
    for (Target &t : t_)
        t.alt_since_ms = -1;   /* the reports start over */
    if (up) {
        available_since_ms_ = now_ms;
        boot_hold_ = port_->slot_table();
        if (boot_hold_)
            log_info("display service up: the first request waits for the slot table to show the stock HMI's content "
                     "mapped, %lld s at most",
                     (long long)(kBootHoldMs / 1000));
        return;
    }
    available_since_ms_ = -1;
    boot_hold_ = false;
    released_.clear();
    /* A cluster restart takes the display service with it: logged with the
     * target mapped last, for reading the log. */
    int last = -1;
    for (size_t i = 0; i < t_.size(); i++)
        if (now_ms - t_[i].mapped_ms <= kMappingLogMs && (last < 0 || t_[i].mapped_seq > t_[last].mapped_seq))
            last = (int)i;
    if (last >= 0) {
        log_warn("target %s: the display service went away %lld ms after its mapping (target %s)",
                 specs_[last].name.c_str(), (long long)(now_ms - t_[last].mapped_ms),
                 target_state_name(t_[last].status.state));
        /* One incident, one line: the event is not logged again. */
        t_[last].mapped_ms = kNoMapping;
        t_[last].first_show = false;
    }
    for (Target &t : t_)
        t.verdict = false;
    gone_logged_ = false;
    lost_drawing_ = Drawing::None;
    /* The display is gone, and with it every mapping: nothing to release. */
    for (size_t i = 0; i < t_.size(); i++) {
        t_[i].requested = false;
        t_[i].no_fetch = 0;
        t_[i].kept = t_[i].remap = t_[i].lock_takeover = t_[i].lock_hold = false;
        t_[i].loaded = t_[i].from_load = t_[i].load_done = t_[i].unmapping = t_[i].reshow = false;
        t_[i].warm_dropped = false;
        t_[i].still_mapped_ms = -1;
        t_[i].stuck = 0;
        t_[i].status.rendering = Rendering::None;
        set((int)i, t_[i].wanted ? TargetState::Unavailable : TargetState::Idle, Holder::None,
            t_[i].wanted ? "display service not available" : "", now_ms);
    }
    if (gone_logged_ && on_display_gone)
        on_display_gone(now_ms);
    gone_logged_ = false;
}

void SlotManager::on_shown(uint64_t scene_id, int64_t now_ms)
{
    int i = by_scene(scene_id);
    if (i < 0)
        return;
    const TargetState s = t_[i].status.state;
    if (s != TargetState::Acquiring && s != TargetState::Parked)
        return;   /* a late answer to a request taken down since */
    if (s == TargetState::Parked)
        log_info("target %s: shown, after %lld ms parked", specs_[i].name.c_str(),
                 (long long)(now_ms - t_[i].since_ms));
    charge_resend(i, now_ms);
    if (t_[i].park_loss == ParkLoss::Pending) {
        SlotInfo row;
        if (yield_to(i, &row) != kGuideWarning)
            note_loss(i, "parked again behind other content", t_[i].since_ms);
    }
    t_[i].unmapped_ms = -1;
    end_alt(i, "shown there");
    set(i, TargetState::Shown, Holder::Us, "", now_ms);
    Target &t = t_[i];
    t.remap = t.from_load = t.lock_takeover = false;
    t.shown_ms = t.check_ms = now_ms;
    if (t.first_show) {
        t.first_show = false;
        t.mapped_ms = now_ms;
        t.mapped_seq = ++mapped_seq_;
    }
    t.removed_ms = -1;
    t.no_fetch = t.stuck = 0;
    verify(i, now_ms);
}

void SlotManager::on_fetched(uint64_t scene_id, int64_t now_ms)
{
    const int i = by_scene(scene_id);
    if (i < 0)
        return;
    Target &t = t_[i];
    t.no_fetch = t.stuck = 0;
    if (!t.loaded || t.status.state != TargetState::Loading)
        return;
    t.load_done = true;
    log_info("target %s: loaded: scene 0x%llx fetched %lld ms after the fetch, not mapped", specs_[i].name.c_str(),
             (unsigned long long)scene_id, (long long)(now_ms - t.last_request_ms));
    charge_resend(i, now_ms);
    set(i, TargetState::Loaded, Holder::None, "", now_ms);
}

void SlotManager::on_parked(uint64_t scene_id, int64_t now_ms)
{
    int i = by_scene(scene_id);
    if (i < 0)
        return;
    const TargetState s = t_[i].status.state;
    if (s == TargetState::Lingering) {
        if (!loads(i) || !unmap(i, now_ms))
            release(i, now_ms);   /* nobody wants it and nothing of it is on screen */
        return;
    }
    if (s == TargetState::Shown && !specs_[i].follows.empty() && !locked(i))
        t_[i].park_loss = ParkLoss::Pending;
    if (s == TargetState::Acquiring || s == TargetState::Shown)
        park(i, now_ms);
}

/* A warm scene the display has fetched again went whole to its renderer
 * when it subscribed: charged to the byte budget then, once, since a fetch
 * the display fails sends nothing. */
void SlotManager::charge_resend(int i, int64_t now_ms)
{
    if (!t_[i].resend_due)
        return;
    t_[i].resend_due = false;
    scenes_->resent(specs_[i], now_ms);
}

/* Mapped and fetched, invisible behind the content the slot shows, until
 * the display shows it: no timeout. The table names who is shown. */
void SlotManager::park(int i, int64_t now_ms)
{
    charge_resend(i, now_ms);
    t_[i].unmapped_ms = -1;
    t_[i].remap = t_[i].from_load = false;   /* flushes stay held while parked */
    const Holder h = other_holder(i);
    log_info("target %s: %s in slot 0x%llx", specs_[i].name.c_str(), parked_reason(h).c_str(),
             (unsigned long long)specs_[i].slot);
    set(i, TargetState::Parked, h, parked_reason(h), now_ms);
    t_[i].status.rendering = Rendering::None;
    port_->refresh_slots();
}

// 030 startup: the display can confirm our guide is parked before it
// updates the turn row. Require all three observations for this trip.
// Never infer a slot from an id, or change the shared table.
const SlotInfo *SlotManager::early_turn_row(int i, int64_t now_ms) const
{
    const auto &spec = specs_[i];
    const auto &t = t_[i];
    const uint64_t box = 0x01000310;
    if (!spec.trip_preview || spec.slot != 0x105 || !t.preparing || t.trip_start < 0 ||
        t.status.state != TargetState::Parked || !t.requested || locked(i) ||
        turn_front_ms_ < t.trip_start || now_ms < turn_front_ms_ || now_ms - turn_front_ms_ > 250 ||
        !visible_turns_.count(box) || visible_turns_.count(kGuideWarning) || slot_status(spec.slot) != 1)
        return nullptr;
    const SlotInfo *listed = nullptr;
    for (const auto &entry : slots_) {
        for (const auto &s : entry.second) {
            if (s.content == box) {
                if (listed || s.slot != spec.slot || s.klass || s.map_status)
                    return nullptr;
                listed = &s;
            } else if (s.slot == spec.slot && s.map_status &&
                       !(s.map_status == 3 && (s.content == kGuideWarning || s.content == spec.scene_id))) {
                return nullptr;
            }
        }
    }
    return listed;
}

/* Parked behind the stock HMI's content while a layer contends: that
 * content is unmapped as the HMI, so the display shows ours (and the HMI's,
 * mapped again, parks behind it). Only content of the stock HMI, only in the
 * target's own slot, and spaced by kTakeOverMs[]. */
void SlotManager::take_over(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    if (!spec.take_over_stock || !t.contend || (now_ms < t.takeover_ms && !t.lock_takeover))
        return;
    const SlotInfo *row = holder_row(i);
    if (!row) {
        row = early_turn_row(i, now_ms);
        if (!row)
            return;
        log_info("target %s: parked behind listed turn box, foreground callback %lld ms ago",
                 spec.name.c_str(), (long long)(now_ms - turn_front_ms_));
        turn_front_ms_ = -1;
    }
    if (holder_of(row->content, row->slot) != Holder::Stock)
        return;
    /* Copies: a take-over's answer can replace the rows. */
    std::vector<SlotInfo> unmapped(1, *row), behind;
    if (!spec.follows.empty()) {
        if (!takes(i, row->content))
            return;   /* follow() yields to it */
        for (const SlotInfo &s : slots_[spec.slot])
            if (s.map_status == 3 && holder_of(s.content, s.slot) == Holder::Stock && takes(i, s.content))
                (t.ahead.count(s.content) ? unmapped : behind).push_back(s);
    }
    const int64_t gap = kTakeOverMs[std::min(t.takeovers, kTakeOverSteps - 1)];
    const bool after_lock = t.lock_takeover && now_ms < t.takeover_ms;
    t.lock_takeover = false;
    t.takeovers++;
    t.takeovers_total++;
    t.takeover_sent_ms = now_ms;
    t.takeover_ms = now_ms + gap;
    auto list = [](const std::vector<SlotInfo> &rows) {
        std::string s;
        char b[96];
        for (const SlotInfo &r : rows) {
            std::snprintf(b, sizeof b, "%s0x%llx (class %u, map status %u)", s.empty() ? "" : ", ",
                          (unsigned long long)r.content, r.klass, r.map_status);
            s += b;
        }
        return s;
    };
    log_info("target %s: take-over %d (%llu since start%s): unmapping the stock HMI's %s in slot 0x%llx as the HMI%s%s; "
             "the next no sooner than %g s; ours 0x%llx; slot %s",
             spec.name.c_str(), t.takeovers, (unsigned long long)t.takeovers_total,
             after_lock ? ", the first after a lock, at once" : "", list(unmapped).c_str(),
             (unsigned long long)spec.slot, behind.empty() ? "" : "; left parked, mapped after ours: ",
             list(behind).c_str(), gap / 1000.0, (unsigned long long)spec.scene_id,
             rows_text(spec.slot).c_str());
    for (const SlotInfo &s : unmapped) {
        t.ahead.erase(s.content);   /* mapped again, it is behind ours */
        port_->take_over(spec, s.content);
    }
}

/* Released and asked for again as a loss (settle_loss): a lock keeps the
 * ladder and is waited out; not evidence for the governor, and not a hold's
 * loss (the display took nothing from it). */
void SlotManager::not_mapped(int i, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    const TargetState s = t.status.state;
    log_warn("target %s: the display accepted scene 0x%llx and has not mapped it for %lld ms (target %s, %s); "
             "releasing it and asking again; slot 0x%llx %s",
             spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - t.unmapped_ms),
             target_state_name(s), s == TargetState::Acquiring ? "no map status" : "the slot table reports it unmapped",
             (unsigned long long)spec.slot, rows_text(spec.slot).c_str());
    if (s == TargetState::Acquiring)
        port_->no_answer(spec, now_ms);
    const Holder h = other_holder(i);
    take_down(i, now_ms);
    if (spec.follows.empty()) {   /* as at any release (release()) */
        t.takeovers = 0;
        t.takeover_ms = t.takeover_sent_ms + kTakeOverMs[0];
    }
    if (s == TargetState::Lingering) {
        set(i, TargetState::Idle, Holder::None, "", now_ms);
        return;
    }
    settle_loss(i, h, false, "accepted, not mapped", now_ms, now_ms);
}

void SlotManager::on_refused(uint64_t scene_id, Refusal r, const std::string &why, int64_t now_ms)
{
    int i = by_scene(scene_id);
    if (i < 0 || (t_[i].status.state != TargetState::Acquiring && t_[i].status.state != TargetState::Loading))
        return;
    /* Who holds the slot, read while our scene still counts as ours. */
    Target &t = t_[i];
    const bool loading = t.status.state == TargetState::Loading;
    if (loading && specs_[i].lane_preview && !t.wanted && r != Refusal::NoSlot &&
        r != Refusal::UnknownContent && r != Refusal::Config) {
        // Do not put an optional preload on the retry ladder, or delay
        // an actual recommendation while waiting to retry the fetch.
        log_info("target %s: unused lane fetch refused (%s), waiting for recommendations",
                 specs_[i].name.c_str(), why.c_str());
        t.warm_dropped = true;
        release(i, now_ms);
        return;
    }
    /* A map refused with the slot locked: the fetch is kept for the unlock. */
    if (r != Refusal::Busy && lock_trusted(i, now_ms) && keep(i, now_ms))
        return;
    if (t.remap && r != Refusal::Busy && !(r == Refusal::NoSlot && !specs_[i].follows.empty())) {
        log_info("target %s: the re-map of its %s scene 0x%llx refused (%s): released, asked for in full",
                 specs_[i].name.c_str(), t.from_load ? "loaded" : "kept", (unsigned long long)specs_[i].scene_id,
                 why.c_str());
        take_down(i, now_ms);
        set(i, TargetState::Waiting, Holder::None, "refused: " + why, now_ms, now_ms);
        return;
    }
    // On 030 a newly published scene can fail at fetch (1 -> 0)
    // before KOMBI has even considered a mapping. Do not mark the
    // roadbook as declined for that transport race. A parked, revoked,
    // late or unconfirmed *mapping* still ends the offer as before.
    const bool retry_offer = t.hud_offer && t.hud_offer == t.hud_owner && !t.hud_declined &&
                             !t.hud_confirmed && t.first_show && t.status.state == TargetState::Acquiring &&
                             t.hud_fetch_retries < kFreshRetries;
    if (r == Refusal::FetchFailed && now_ms - t.scene_ms <= kFreshSceneMs && t.fresh_retries < kFreshRetries &&
        (!t.hud_offer || retry_offer)) {
        t.fresh_retries++;
        if (retry_offer) {
            ++t.hud_fetch_retries;
            t.hud_offer = 0;
        }
        // The same attempt over stock content, asked again (hud_over).
        t.hud_over_keep = hud_over_pending(i);
        log_info("target %s: fetch failed %lld ms after its scene was published; asking again in %lld ms (%d of %d)",
                 specs_[i].name.c_str(), (long long)(now_ms - t.scene_ms), (long long)kFreshRetryMs,
                 t.fresh_retries, kFreshRetries);
        take_down(i, now_ms);
        t.fresh_retry = true;
        set(i, TargetState::Waiting, Holder::None, "refused: " + why, now_ms, now_ms + kFreshRetryMs);
        return;
    }
    if (r == Refusal::FetchFailed && t.removed_ms >= 0 && t.last_request_ms - t.removed_ms <= kNotReadyWindowMs &&
        now_ms - t.last_request_ms <= kNotReadyMs && t.not_ready < kNotReadyRetries) {
        t.not_ready++;
        log_info("target %s: fetch failed %lld ms after the request, %lld ms after the display removed the scene: "
                 "not ready; asking again in %lld ms (%d of %d)",
                 specs_[i].name.c_str(), (long long)(now_ms - t.last_request_ms), (long long)(now_ms - t.removed_ms),
                 (long long)kNotReadyRetryMs, t.not_ready, kNotReadyRetries);
        take_down(i, now_ms);
        set(i, TargetState::Waiting, Holder::None, "refused: " + why, now_ms, now_ms + kNotReadyRetryMs);
        return;
    }
    if (r == Refusal::NoSlot && !specs_[i].follows.empty()) {
        log_warn("target %s: refused (%s): not asked for again until cluster-render restarts", specs_[i].name.c_str(),
                 why.c_str());
        take_down(i, now_ms);
        t.refused = true;
        set(i, TargetState::Idle, Holder::None, "refused: " + why, now_ms);
        return;
    }
    /* The display does not know the scene: the id is refused. */
    if (r == Refusal::UnknownContent && fall_back(i, "refused: " + why, now_ms)) {
        wait(i, Holder::None, true, "refused: " + why, now_ms);
        return;
    }
    Holder h = Holder::None;
    if (r == Refusal::Busy) {
        h = other_holder(i);
        if (h == Holder::None)
            h = Holder::Stock;   /* held by someone the table has not named yet */
    }
    take_down(i, now_ms);
    /* A failed fetch of a scene no renderer is subscribed to, while the display holds no other target's fetch: the
     * renderer may have left the participant session (the KOMBI restarting), so it counts as a stall. Another
     * target the display shows, parks or keeps loaded proves the session works; a reconnect would only take that
     * target down. */
    if (r == Refusal::FetchFailed && !subscribed(specs_[i].scene_id) && !other_fetched(i))
        stalled_fetch(i, "fetch failed (" + why + ")", now_ms);
    /* A load waits for no slot: always the ladder. */
    if (!loading && (h == Holder::Foreign || (h == Holder::Stock && !t_[i].contend)))
        wait(i, h, false, "refused: " + why, now_ms);
    else
        wait(i, h, true, "refused: " + why, now_ms);
}

void SlotManager::on_lost(uint64_t scene_id, const std::string &why, int64_t now_ms)
{
    int i = by_scene(scene_id);
    if (i < 0)
        return;
    const TargetState s = t_[i].status.state;
    if (t_[i].loaded) {
        if ((specs_[i].trip_preview || specs_[i].lane_preview) && s == TargetState::Loaded &&
            !t_[i].wanted && t_[i].trip_start < 0) {
            // Some displays evict an unused fetch. A retry ladder for
            // idle preload must not delay the next real trip.
            log_info("target %s: unused guide evicted, waiting for the next trip", specs_[i].name.c_str());
            t_[i].warm_dropped = true;
            release(i, now_ms);
            return;
        }
        /* Not on screen: no loss of a shown target, no evidence. */
        log_info("target %s: the display dropped its loaded scene 0x%llx (%s): fetched again on the ladder",
                 specs_[i].name.c_str(), (unsigned long long)scene_id, why.c_str());
        take_down(i, now_ms);
        const int ladder = t_[i].ladder;
        wait(i, Holder::None, true, "taken: " + why, now_ms);
        if (locked(i))
            t_[i].ladder = ladder;
        return;
    }
    if (s != TargetState::Shown && s != TargetState::Lingering && s != TargetState::Acquiring &&
        s != TargetState::Parked)
        return;
    /* The slot's lock unmapped it: kept fetched for the unlock (parked, only
     * a contending target, which takes the slot over anyway). */
    if ((s == TargetState::Shown || (s == TargetState::Parked && t_[i].contend)) && lock_trusted(i, now_ms) &&
        keep(i, now_ms))
        return;
    const bool ours_named = named(i);
    const Holder h = other_holder(i);
    take_down(i, now_ms);
    note_loss(i, why.c_str(), now_ms);
    /* A scene removed while shown is evidence for the governor; one lost
     * before it showed is not, and neither is one the display took with a
     * lock (the slot reported disabled: a door-open warning). */
    const bool removal = (s == TargetState::Shown || s == TargetState::Lingering) && !locked(i);
    if (s == TargetState::Lingering) {
        if (h == Holder::None && !ours_named && removal)
            removal_evidence(i, why, now_ms);
        set(i, TargetState::Idle, Holder::None, "", now_ms);
        return;
    }
    if (ours_named) {
        /* The table still names our scene id: a report from before the
         * loss, or someone else's content with that id (0x01000400 is also
         * the HMI's speech dialog). The next report, after our unfetch,
         * tells which; without one in kVerdictMs it was ours. */
        Target &t = t_[i];
        t.verdict = true;
        t.verdict_seq = slots_seq_;
        t.verdict_removal = removal;
        t.lost_ms = now_ms;
        port_->refresh_slots();
        set(i, TargetState::Waiting, Holder::None, "taken: " + why, now_ms, now_ms + kVerdictMs);
        return;
    }
    settle_loss(i, h, removal, "taken: " + why, now_ms, now_ms);
}

bool SlotManager::locked(int i) const
{
    auto d = disabled_.find(specs_[i].slot);
    return d != disabled_.end() && d->second >= 0;
}

bool SlotManager::lock_trusted(int i, int64_t now_ms) const
{
    const bool hold = !specs_[i].follows.empty();
    auto d = disabled_.find(specs_[i].slot);
    return d != disabled_.end() && d->second >= 0 && (hold || now_ms - d->second < kLockTrustMs);
}

bool SlotManager::lock_holds(int i, int64_t now_ms)
{
    if (!lock_trusted(i, now_ms))
        return false;
    const TargetStatus &st = t_[i].status;
    set(i, TargetState::Waiting, st.holder, "slot locked", now_ms,
        st.state == TargetState::Waiting ? st.retry_ms : now_ms);
    return true;
}

void SlotManager::removal_evidence(int i, const std::string &why, int64_t ms)
{
    if (specs_[i].share)
        log_info("target %s: %s (the HUD share's: the upload cap stays)", specs_[i].name.c_str(), why.c_str());
    else if (on_evidence)
        on_evidence(Evidence::Removal, specs_[i].name + ": " + why, ms);
}

/* The ladder and the evidence count from lost_ms, when the scene went. */
void SlotManager::settle_loss(int i, Holder h, bool removal, const std::string &reason, int64_t now_ms,
                              int64_t lost_ms)
{
    Target &t = t_[i];
    const bool by_display = h == Holder::None && removal && !locked(i);
    t.removed_ms = by_display ? lost_ms : -1;
    t.not_ready = 0;
    if (by_display)
        removal_evidence(i, reason, lost_ms);
    if (h == Holder::Foreign || (h == Holder::Stock && !t.contend)) {
        wait(i, h, false, reason, now_ms);
        return;
    }
    const int ladder = t.ladder;
    wait(i, h, true, reason, now_ms, lost_ms, by_display ? kRemovalWaitMs : 0);
    if (locked(i))
        t.ladder = ladder;   /* the display's lock, not a contest for the slot */
}

bool SlotManager::hud_slot_revoked(int i) const
{
    return specs_[i].slot == kHudSlotId && (t_[i].hud_revoked || slot_status(kHudSlotId) == 0);
}

// A revoked HUD target's own row mapped (1 or 2) in an enabled slot.
bool SlotManager::hud_slot_back(int i) const
{
    if (slot_status(kHudSlotId) <= 0)
        return false;
    const auto rows = slots_.find(kHudSlotId);
    for (const SlotInfo &r : rows->second)
        if (r.content == specs_[i].scene_id && (r.map_status == 1 || r.map_status == 2))
            return true;
    return false;
}

void SlotManager::on_slots(const std::vector<SlotInfo> &slots, int64_t now_ms)
{
    // Before the rows: what they take off the HUD was on it until now.
    for (size_t i = 0; i < t_.size(); i++)
        if (specs_[i].guarded_hud())
            hud_note_seen((int)i, now_ms);
    const int hud_was = slot_status(kHudSlotId);
    /* A slot named in the report is replaced by its rows there; one it
     * leaves out keeps its last rows. */
    std::map<uint64_t, std::vector<SlotInfo>> rows;
    for (const SlotInfo &s : slots)
        rows[s.slot].push_back(s);
    // 030 restart with guidance already on: the first complete 300
    // snapshot is the only evidence of the preceding foreground event.
    // Never reconstruct it from a later (possibly stale) row. This only
    // enables a normal offer. A parked callback and a fresh 323 grant
    // are still required before any of the turn pixels can be shown.
    const auto first = rows.find(0x300);
    if (hud_first_roadbook_ && first != rows.end()) {
        hud_first_roadbook_ = false;
        const auto layout = hud_roadbook_pair(first->second);
        if (hud_roadbooks_.empty() && layout) {
            hud_roadbooks_.insert(layout);
            log_info("target hud: initial 300 table contains active 030 roadbook");
        }
    }
    // After confirmation the table owns visibility. A later replacement
    // of this slot can then clear the guard even if a callback is lost.
    for (const SlotInfo &s : slots)
        if ((s.slot == 0x105 || s.slot == 0x103 ||
             (s.slot == 0x101 && (s.content == 0x01000311 || s.content == 0x01000312))) &&
            (s.map_status == 1 || s.map_status == 2))
            visible_turns_.erase(s.content);
    /* The boot hold ends with the stock HMI's content mapped: none of our
     * scene ids, which share its range. */
    for (const SlotInfo &s : slots) {
        if (!boot_hold_ || !s.map_status || !stock_scene(s.content))
            continue;
        bool ours = false;
        for (const TargetSpec &spec : specs_)
            ours = ours || s.content == spec.scene_id || s.content == spec.fallback_scene_id;
        if (ours)
            continue;
        boot_hold_ = false;
        log_info("display: the stock HMI's 0x%llx mapped in slot 0x%llx (map status %u) %lld ms after the display "
                 "service came up: requests may go",
                 (unsigned long long)s.content, (unsigned long long)s.slot, s.map_status,
                 (long long)(now_ms - available_since_ms_));
    }
    /* A hold whose slot comes from the table goes to the slot reported_slot
     * names, once the rows are in. */
    std::map<int, std::pair<uint64_t, std::string>> moves;
    for (size_t i = 0; i < specs_.size(); i++) {
        std::string why;
        const uint64_t to = specs_[i].table_slots.empty() ? 0 : reported_slot((int)i, rows, &why);
        if (to && to != specs_[i].slot)
            moves[(int)i] = {to, why};
    }
    /* The stock HMI's content newly parked in a requested take-over target's
     * slot: mapped again behind ours. (target, content, its map status
     * before: -1 not listed) */
    struct Parked {
        int target;
        uint64_t content;
        int was;
    };
    std::vector<Parked> parked;
    for (size_t i = 0; i < specs_.size(); i++) {
        auto now_rows = rows.find(specs_[i].slot);
        if (!specs_[i].take_over_stock || !t_[i].requested || now_rows == rows.end() || moves.count((int)i))
            continue;
        auto old = slots_.find(specs_[i].slot);
        for (const SlotInfo &s : now_rows->second) {
            if (s.map_status != 3 || holder_of(s.content, s.slot) != Holder::Stock)
                continue;
            int was = -1;
            if (old != slots_.end())
                for (const SlotInfo &o : old->second)
                    if (o.content == s.content)
                        was = (int)o.map_status;
            if (was != 3)
                parked.push_back(Parked{(int)i, s.content, was});
        }
    }
    for (auto &kv : rows) {
        std::vector<SlotInfo> &dst = slots_[kv.first];
        bool same = dst.size() == kv.second.size();
        for (size_t k = 0; same && k < dst.size(); k++)
            same = dst[k].status == kv.second[k].status && dst[k].content == kv.second[k].content &&
                   dst[k].klass == kv.second[k].klass && dst[k].map_status == kv.second[k].map_status;
        if (!same)
            status_gen_++;
        dst.swap(kv.second);
    }
    for (const auto &mv : moves)
        move_hold(mv.first, mv.second.first, mv.second.second, now_ms);
    /* A hold's contents ahead of ours: joined while it acquires, left once
     * unmapped or gone. */
    for (size_t i = 0; i < specs_.size(); i++) {
        auto it = slots_.find(specs_[i].slot);
        if (specs_[i].follows.empty() || !t_[i].requested || !rows.count(specs_[i].slot))
            continue;
        if (t_[i].status.state == TargetState::Acquiring)
            note_ahead((int)i);
        for (auto a = t_[i].ahead.begin(); a != t_[i].ahead.end();) {
            bool mapped = false;
            for (const SlotInfo &s : it->second)
                mapped = mapped || (s.content == *a && s.map_status != 0);
            a = mapped ? std::next(a) : t_[i].ahead.erase(a);
        }
    }
    for (const Parked &p : parked)
        log_info("target %s: the stock HMI's 0x%llx is mapped again, parked behind %s (map status 3, was %s); "
                 "ours 0x%llx; slot 0x%llx %s",
                 specs_[p.target].name.c_str(), (unsigned long long)p.content,
                 named(p.target) ? "ours" : "other content",
                 p.was < 0 ? "not listed" : std::to_string(p.was).c_str(),
                 (unsigned long long)specs_[p.target].scene_id, (unsigned long long)specs_[p.target].slot,
                 rows_text(specs_[p.target].slot).c_str());
    std::map<uint64_t, bool> away;
    std::map<uint64_t, int64_t> disabled;
    for (const SlotInfo &s : slots) {
        bool ours = false;
        for (const TargetSpec &spec : specs_)
            ours = ours || (spec.slot == s.slot && spec.scene_id == s.content);
        /* The slot's status is the same in each of its rows; who holds it
         * is the row that is mapped. */
        bool &a = away[s.slot];
        a = a || s.status == 0 || (!ours && (s.map_status == 1 || s.map_status == 2));
        int64_t &d = disabled.emplace(s.slot, -1).first->second;
        if (s.status == 0)
            d = now_ms;
    }
    if (slot_status(kHudSlotId) == 0)
        for (size_t i = 0; i < t_.size(); i++)
            if (specs_[i].slot == kHudSlotId) {
                t_[i].hud_revoked = true;
                // The first of them counts while our row has not been back.
                if (t_[i].hud_revoked_ms < 0 && t_[i].requested && t_[i].status.state == TargetState::Shown)
                    t_[i].hud_revoked_ms = now_ms;
            }
    if (hud_was != 0 && slot_status(kHudSlotId) == 0)
        for (size_t i = 0; i < t_.size(); i++)
            if (specs_[i].slot == kHudSlotId && (t_[i].requested || t_[i].status.state != TargetState::Idle))
                log_info("target %s: slot 0x%llx disabled (status 0, was %d): revoked, hidden at once (target %s); %s",
                         specs_[i].name.c_str(), (unsigned long long)kHudSlotId, hud_was,
                         target_state_name(t_[i].status.state), rows_text(kHudSlotId).c_str());
    for (const auto &kv : away)
        away_[kv.first] = kv.second;
    for (const auto &kv : disabled)
        disabled_[kv.first] = kv.second;
    slots_seq_++;
    /* Accepted, not mapped: a parked, shown or lingering target's own row
     * unmapped, none of its rows mapped. A report without its row says
     * nothing. */
    for (size_t i = 0; i < t_.size(); i++) {
        Target &t = t_[i];
        const TargetState s = t.status.state;
        if (!t.requested || !rows.count(specs_[i].slot) ||
            (s != TargetState::Parked && s != TargetState::Shown && s != TargetState::Lingering))
            continue;
        bool listed = false, mapped = false;
        for (const SlotInfo &r : slots_[specs_[i].slot])
            if (r.content == specs_[i].scene_id) {
                listed = true;
                mapped = mapped || r.map_status != 0;
            }
        if (mapped) {
            t.unmapped_ms = -1;
        } else if (listed && (s == TargetState::Shown || t.contend) && s != TargetState::Lingering && locked((int)i) &&
                   keep((int)i, now_ms)) {
            continue;   /* the lock unmapped it with no map status */
        } else if (listed && t.unmapped_ms < 0) {
            t.unmapped_ms = now_ms;
            log_info("target %s: the slot table reports scene 0x%llx unmapped (target %s); asked for again if it "
                     "stays so %lld ms; slot 0x%llx %s",
                     specs_[i].name.c_str(), (unsigned long long)specs_[i].scene_id, target_state_name(s),
                     (long long)kNotMappedMs, (unsigned long long)specs_[i].slot, rows_text(specs_[i].slot).c_str());
        }
    }
    /* Loaded by an unmap: its own row mapped (shown) since then is an unmap
     * the display has not done; one unmapped, or gone, ends the watch. */
    for (size_t i = 0; i < t_.size(); i++) {
        Target &t = t_[i];
        if (!t.loaded || !t.unmapping || !rows.count(specs_[i].slot))
            continue;
        bool mapped = false;
        for (const SlotInfo &r : slots_[specs_[i].slot])
            mapped = mapped || (r.content == specs_[i].scene_id &&
                                (r.map_status == 1 || r.map_status == 2 ||
                                 ((t.reshow || specs_[i].trip_preview || specs_[i].lane_preview) && r.map_status == 3)));
        if (!mapped) {
            t.unmapping = false;
            t.still_mapped_ms = -1;
        } else if (t.still_mapped_ms < 0) {
            t.still_mapped_ms = now_ms;
            log_info("target %s: unmapped, and the slot table reports scene 0x%llx mapped; released if it stays so "
                     "%lld ms; slot 0x%llx %s",
                     specs_[i].name.c_str(), (unsigned long long)specs_[i].scene_id, (long long)kNotMappedMs,
                     (unsigned long long)specs_[i].slot, rows_text(specs_[i].slot).c_str());
        }
    }
    /* A kept target's slot reported not locked: its scene mapped again at
     * once, ahead of the stock HMI's. */
    for (size_t i = 0; i < t_.size(); i++) {
        auto d = disabled.find(specs_[i].slot);
        if (t_[i].kept && d != disabled.end() && d->second < 0 && remap_due((int)i, now_ms))
            remap((int)i, now_ms);
    }
    /* A slot that comes back (disabled or held, then free) ends the wait of
     * a target on the ladder: it is asked for at once, not at the next
     * step. Only a slot seen away counts, so a display that drops our scene
     * while reporting the slot free still meets the ladder. */
    for (size_t i = 0; i < t_.size(); i++) {
        Target &t = t_[i];
        TargetStatus &st = t.status;
        if (st.state == TargetState::Parked) {
            const Holder h = other_holder((int)i);
            if (h != st.holder)
                set((int)i, TargetState::Parked, h, parked_reason(h), now_ms);
            continue;
        }
        auto d = disabled.find(specs_[i].slot);
        if (st.state == TargetState::Acquiring && d != disabled.end()) {
            if (d->second >= 0) {
                t.lock_seen = true;
            } else if (t.lock_seen) {
                /* The display never shows a map into a locked slot. */
                log_info("target %s: slot 0x%llx free again, its request from before or during the lock unanswered; "
                         "asking again",
                         specs_[i].name.c_str(), (unsigned long long)specs_[i].slot);
                take_down((int)i, now_ms);
                set((int)i, TargetState::Waiting, Holder::None, "slot free again", now_ms, now_ms);
            }
            continue;
        }
        if (st.state != TargetState::Waiting || st.retry_ms < 0 || t.verdict)
            continue;
        auto a = away.find(specs_[i].slot);
        if (a == away.end())
            continue;
        if (a->second)
            t.slot_away = true;
        const bool lock = disabled[specs_[i].slot] >= 0;
        t.lock_away = t.lock_away || lock;
        /* After a lock, a take-over target takes over the stock content
         * shown there: the slot is back for it once it is not locked. */
        const bool back = !a->second || (specs_[i].take_over_stock && t.lock_away && !lock);
        if (back && t.slot_away && st.retry_ms > now_ms) {
            st.retry_ms = t.removed_ms >= 0 ? std::max(now_ms, t.removed_ms + kRemovalWaitMs) : now_ms;
            t.slot_away = t.lock_away = false;
        }
    }
}

void SlotManager::tick(int64_t now_ms)
{
    for (size_t i = 0; i < t_.size(); i++) {
        if (t_[i].hud_revoked && hud_slot_back((int)i) && !hud_lock_stock((int)i)) {
            t_[i].hud_revoked = false;
            log_info("target %s: slot 0x%llx enabled with our row mapped: no longer revoked",
                     specs_[i].name.c_str(), (unsigned long long)kHudSlotId);
        }
        if (!t_[i].hud_revoked || !t_[i].requested || t_[i].status.state != TargetState::Shown)
            t_[i].hud_revoked_ms = -1;
    }
    if (console_live_since && (console_live_since(now_ms) >= 0) != console_live_) {
        console_live_ = !console_live_;
        if (console_live_)
            log_info("renderer console: live again: a target fetched from now on has its renderer's subscription "
                     "verified");
        else
            log_info("renderer console: quiet (no RAMSES line for a while, or ramses.Client below INFO): shown "
                     "targets are not verified until fetched again while it is live");
    }
    const bool up = port_->available();
    const bool holding = up && boot_holds(now_ms);
    const bool settling = available_since_ms_ >= 0 && (now_ms - available_since_ms_ < kSettleMs || holding);
    settling_ = settling;
    bool poll_slots = false;

    for (size_t k = 0; k < specs_.size(); k++) {
        const int i = (int)k;
        check_alt(i, now_ms);
        Target &t = t_[i];
        const TargetSpec &spec = specs_[i];
        if (spec.guarded_hud()) {
            // A released graph may still contain the last visible turn
            // until another flush. Start the next grant with a blank
            // graph, after the display has settled the previous release.
            if (t.scene && !t.requested && !t.loaded && !t.kept && settled(i, now_ms))
                drop_scene(i);
            hud_over_track(i, now_ms);
            hud_popup_unmap(i, now_ms);
            if (!t.wanted && t.requested && !t.preload &&
                (t.hud_offer || hud_unknown_warning(i) || !hud_roadbooks_.empty())) {
                release(i, now_ms);
                continue;
            }
            if ((t.hud_declined || t.hud_fetch_retries) && !t.requested && hud_roadbooks_.empty() && slot_status(0x300) == 1) {
                bool clear = true;
                for (const auto &row : slots_.at(0x300))
                    clear &= !row.map_status;
                if (clear) {
                    t.hud_declined = false;
                    t.hud_fetch_retries = 0;
                }
            }
            if (t.requested && t.status.state == TargetState::Shown && !t.hud_refreshed &&
                now_ms - t.shown_ms >= 100 &&
                (slot_status(spec.slot) != 2 || (t.hud_offer && !t.hud_confirmed) ||
                 (hud_over_pending(i) && !t.hud_over_granted))) {
                t.hud_refreshed = true;
                port_->refresh_slots();
            }
        }
        if (!t.wanted)
            t.stuck = 0;
        if (!t.wanted && !loads(i))
            t.no_fetch = 0;
        if (holding && (t.wanted || loads(i)))
            poll_slots = true;

        /* A scene file came or went: published again, the stale scene
         * shown until then while nothing wants the target (its linger). */
        if (t.scene && (!t.requested || t.wanted) && scenes_->stale(spec)) {
            log_info("target %s: a scene file came or went: its scene goes and is published again", spec.name.c_str());
            if (t.requested || t.kept || t.loaded) {
                loss_hint_ = "scene file changed";
                release(i, now_ms);
            }
            loss_hint_.clear();
            drop_scene(i);
        } else if (t.scene && scenes_->outdated(spec)) {
            if (t.requested) {
                republish(i, now_ms);
            } else {
                if (t.kept) {
                    take_down(i, now_ms);
                    set(i, TargetState::Waiting, Holder::None, "slot locked", now_ms, now_ms);
                } else if (t.loaded) {
                    take_down(i, now_ms);
                    set(i, TargetState::Idle, Holder::None, "", now_ms);
                }
                drop_scene(i);
            }
        }
        // Wanted again within its linger: shown, before the checks of whose
        // the HUD is, which hold for a shown target only.
        if (up && t.wanted && spec.guarded_hud() && t.requested && t.status.state == TargetState::Lingering)
            set(i, TargetState::Shown, Holder::Us, "", now_ms);
        const TargetState s = t.status.state;

        if (!up) {
            if (s != TargetState::Idle && s != TargetState::Unavailable) {
                take_down(i, now_ms);
                set(i, t.wanted ? TargetState::Unavailable : TargetState::Idle, Holder::None,
                    t.wanted ? "display service not available" : "", now_ms);
            } else if (s == TargetState::Idle && t.wanted) {
                set(i, TargetState::Unavailable, Holder::None, "display service not available", now_ms);
            } else if (s == TargetState::Unavailable && !t.wanted) {
                set(i, TargetState::Idle, Holder::None, "", now_ms);
            }
            continue;
        }

        /* Stock content shown in a slot the target gives way to (a pop-up,
         * the assisted driving view), or (on such a target) stock content
         * parked behind it while it doesn't contend: out of the display at
         * once and not asked for until it has gone. */
        if (!spec.yield_slots.empty()) {
            if (t.wanted && popup_blocks(i, now_ms)) {
                if (spec.guarded_hud())
                    poll_slots = true;
                if (s == TargetState::Acquiring || s == TargetState::Parked || s == TargetState::Shown ||
                    s == TargetState::Lingering || t.kept || (t.loaded && !t.load_done)) {
                    loss_hint_ = "yielded to a pop-up";
                    release(i, now_ms);
                    loss_hint_.clear();
                }
                t.verdict = false;
                if (t.status.state != TargetState::Waiting || t.status.reason != kPopupReason)
                    set(i, TargetState::Waiting, Holder::Stock, kPopupReason, now_ms, -1);
                continue;
            }
            if (s == TargetState::Waiting && t.status.reason == kPopupReason) {
                set(i, TargetState::Idle, Holder::None, "", now_ms);
                continue;
            }
        }

        if ((s == TargetState::Parked || s == TargetState::Shown || s == TargetState::Lingering) &&
            t.unmapped_ms >= 0 && now_ms - t.unmapped_ms >= kNotMappedMs) {
            not_mapped(i, now_ms);
            continue;
        }

        /* Kept through a lock: mapped again once the slot is back, released
         * when nothing wants it or after kKeepMs. */
        if (t.kept) {
            if (!t.wanted && loads(i)) {
                log_info("target %s: not wanted: its kept scene 0x%llx stays fetched while a layer has preload 1",
                         spec.name.c_str(), (unsigned long long)spec.scene_id);
                t.kept = false;
                t.loaded = t.load_done = true;
                set(i, TargetState::Loaded, Holder::None, "", now_ms);
            } else if (!t.wanted) {
                take_down(i, now_ms);
                set(i, TargetState::Idle, Holder::None, "", now_ms);
            } else if (now_ms - t.kept_ms >= kKeepMs) {
                log_info("target %s: slot 0x%llx locked %lld s: its kept scene 0x%llx released; asked for in full once "
                         "the slot is back",
                         spec.name.c_str(), (unsigned long long)spec.slot, (long long)((now_ms - t.kept_ms) / 1000),
                         (unsigned long long)spec.scene_id);
                take_down(i, now_ms);
                set(i, TargetState::Waiting, Holder::None, "slot locked", now_ms, now_ms);
            } else if (remap_due(i, now_ms)) {
                remap(i, now_ms);
            } else if (lock_trusted(i, now_ms)) {
                poll_slots = true;
            }
            continue;
        }
        if (t.loaded) {
            tick_loaded(i, now_ms, &poll_slots);
            continue;
        }

        switch (s) {
        case TargetState::Loading:
        case TargetState::Loaded:   /* its fetch taken down: tick_loaded no more */
        case TargetState::Unavailable:
            set(i, TargetState::Idle, Holder::None, "", now_ms);
            /* fall through - it may be requested at once */
        case TargetState::Idle: {
            if ((!t.wanted && !loads(i)) || settling)
                break;
            if (t.wanted)
                give_way(i, now_ms);
            if (scene_busy(i) || (!t.wanted && scene_wanted(i))) {
                set(i, TargetState::Waiting, Holder::None, "scene id in use by another target", now_ms, now_ms);
                break;
            }
            if (t.wanted && yields(i, now_ms)) {
                poll_slots = true;
                break;
            }
            if (now_ms - t.last_request_ms < gap(i) || !settled(i, now_ms))
                break;
            if (lock_holds(i, now_ms)) {
                poll_slots = true;
                break;
            }
            if (t.wanted)
                acquire(i, now_ms);
            else
                load(i, now_ms);
            break;
        }
        case TargetState::Acquiring:
            if (t.unmapped_ms < 0)
                t.unmapped_ms = port_->accepted_ms(spec);
            if (t.unmapped_ms >= 0 && now_ms - t.unmapped_ms >= kNotMappedMs) {
                not_mapped(i, now_ms);
            } else if (t.unmapped_ms < 0 && now_ms - t.since_ms >= kStartTimeoutMs) {
                const bool accepted = port_->fetch_accepted(spec), stalled = accepted || t.no_fetch > 0;
                port_->no_answer(spec, now_ms);
                take_down(i, now_ms);
                if (stalled)
                    stalled_fetch(i, stall_text(accepted), now_ms);
                wait(i, Holder::None, true, accepted ? "fetch accepted, never completed" : "no answer from the display",
                     now_ms);
            } else {
                port_->remind(spec, now_ms);
            }
            break;
        case TargetState::Parked:
            if (!t.wanted) {
                if (!loads(i) || !unmap(i, now_ms))
                    release(i, now_ms);   /* nothing of it is on screen: no linger */
                break;
            }
            poll_slots = true;
            take_over(i, now_ms);
            break;
        case TargetState::Shown:
            if (!t.wanted) {
                set(i, TargetState::Lingering, Holder::Us, "", now_ms);
                break;
            }
            if (now_ms - t.since_ms >= kLadderResetMs)
                t.ladder = 0;
            if (t.takeovers && now_ms - t.since_ms >= kTakeOverSettleMs) {
                t.takeovers = 0;
                t.takeover_ms = t.takeover_sent_ms + kTakeOverMs[0];
            }
            verify(i, now_ms);
            break;
        case TargetState::Lingering:
            if (t.wanted) {
                set(i, TargetState::Shown, Holder::Us, "", now_ms);
                verify(i, now_ms);
            } else if (now_ms - t.since_ms >= spec.linger_ms) {
                if (!loads(i) || !unmap(i, now_ms))
                    release(i, now_ms);
            } else {
                verify(i, now_ms);
            }
            break;
        case TargetState::Waiting: {
            TargetStatus &st = t.status;
            if (t.verdict) {
                if (slots_seq_ == t.verdict_seq && now_ms < st.retry_ms)
                    break;
                const bool reported = slots_seq_ != t.verdict_seq;
                t.verdict = false;
                const Holder h = named(i) ? (reported ? Holder::Stock : Holder::None) : other_holder(i);
                settle_loss(i, h, t.verdict_removal, st.reason, now_ms, t.lost_ms);
                break;
            }
            if (st.retry_ms < 0 && !t.wanted) {
                /* Idle checks the slot table again before any request. */
                set(i, TargetState::Idle, Holder::None, "", now_ms);
                break;
            }
            const int slot = slot_status(spec.slot);
            bool ready;
            if (st.retry_ms >= 0) {
                if (t.wanted && now_ms >= st.retry_ms)
                    give_way(i, now_ms);
                ready = now_ms >= st.retry_ms && !scene_busy(i) && (t.wanted || !loads(i) || !scene_wanted(i));
            } else if (st.holder == Holder::Stock && t.contend) {
                /* A contending layer arrived while yielding: retry on the ladder. */
                wait(i, Holder::Stock, true, st.reason, now_ms);
                ready = false;
            } else {
                ready = slot == 1 || (slot == 2 && other_holder(i) == Holder::None);
                if (!ready)
                    poll_slots = true;
            }
            if (!ready)
                break;
            if (!t.wanted && !loads(i)) {
                set(i, TargetState::Idle, Holder::None, "", now_ms);
                break;
            }
            if (settling || now_ms - t.last_request_ms < gap(i) || !settled(i, now_ms))
                break;
            if ((t.wanted && yields(i, now_ms)) || lock_holds(i, now_ms)) {
                poll_slots = true;
                break;
            }
            if (t.wanted)
                acquire(i, now_ms);
            else
                load(i, now_ms);
            break;
        }
        }
    }

    if (poll_slots && now_ms >= slot_poll_ms_) {
        port_->refresh_slots();
        slot_poll_ms_ = now_ms + kSlotPollMs;
    }
}

int64_t SlotManager::wake_in_ms(int64_t now_ms) const
{
    /* Only timers still ahead: one already due and still pending waits on
     * something else (a busy scene id, the settle time), which is counted
     * on its own or falls to the caller's regular tick. */
    int64_t best = -1;
    auto at = [&](int64_t when) {
        int64_t d = when - now_ms;
        if (d > 0 && (best < 0 || d < best))
            best = d;
    };
    if (available_since_ms_ >= 0) {
        at(available_since_ms_ + kSettleMs);
        if (boot_hold_)
            at(available_since_ms_ + kBootHoldMs);
    }
    for (size_t i = 0; i < specs_.size(); i++) {
        const Target &t = t_[i];
        if (specs_[i].lane_preview && t.requested && slot_status(specs_[i].slot) == 1)
            at(t.takeover_sent_ms + kLanePromotionMs);
        if (t.kept) {
            at(t.kept_ms + kKeepMs);
            at(t.last_request_ms + kMinRequestGapMs);
            at(slot_poll_ms_);
            continue;
        }
        switch (t.status.state) {
        case TargetState::Acquiring:
            if (hud_over_pending((int)i))
                at(t.hud_over_ms + kHudGrantMs);
            if (port_->accepted_ms(specs_[i]) >= 0)
                at(now_ms + kRemindMs);
            else
                at(t.since_ms + kStartTimeoutMs);
            break;
        case TargetState::Parked:
            if (specs_[i].take_over_stock && t.contend)
                at(t.takeover_ms);
            at(slot_poll_ms_);
            break;
        case TargetState::Lingering: at(t.since_ms + specs_[i].linger_ms); break;
        case TargetState::Loading: at(t.since_ms + kStartTimeoutMs); break;
        case TargetState::Loaded:
            if (t.wanted)
                at(t.last_request_ms + kMinRequestGapMs);
            if (t.still_mapped_ms >= 0)
                at(t.still_mapped_ms + kNotMappedMs);
            break;
        case TargetState::Waiting:
            if (t.status.retry_ms >= 0)
                at(std::max(t.status.retry_ms, t.last_request_ms + gap((int)i)));
            else
                at(slot_poll_ms_);
            if (specs_[i].guarded_hud() && t.popup_ms >= 0 && hud_over_quick((int)i, now_ms))
                at(t.popup_ms + kOverQuietMs);
            break;
        case TargetState::Idle:
            if (t.wanted || loads((int)i))
                at(t.last_request_ms + gap((int)i));
            break;
        case TargetState::Shown:
            if (t.hud_unnamed_ms >= 0 && !t.hud_unnamed)
                at(t.hud_unnamed_ms + kHudConfirmMs);
            if (hud_over_pending((int)i) && t.hud_over_past_ms >= 0)
                at(t.hud_over_past_ms + kOverGoneMs + 1);
            if (hud_popup_prelock((int)i, now_ms))
                at(t.hud_popup_ms + kHudLockMs);
            if (hud_lock_due((int)i, now_ms))
                at(t.hud_revoked_ms + kHudLockMs);
            if (hud_lock_waits((int)i))
                at(hud_lock_end_ms((int)i));
            if (specs_[i].guarded_hud() && (slot_status(specs_[i].slot) != 2 ||
                (t.hud_offer && !t.hud_confirmed) || (hud_over_pending((int)i) && !t.hud_over_granted))) {
                if (!t.hud_refreshed)
                    at(t.shown_ms + 100);
                at(t.shown_ms + kHudConfirmMs);
            }
            if (t.status.rendering == Rendering::Checking)
                at(t.check_ms + kVerifyMs);
            break;
        default:
            break;
        }
        if (t.unmapped_ms >= 0)
            at(t.unmapped_ms + kNotMappedMs);
        if (specs_[i].alt_slot && t.alt_since_ms >= 0)
            at(t.alt_since_ms + kAltMs);
        auto r = released_.find(specs_[i].scene_id);
        if ((t.wanted || loads((int)i)) && r != released_.end() && !settled((int)i, now_ms))
            at(r->second + kConfirmMs);
    }
    return best;
}

bool SlotManager::at_rest() const
{
    for (size_t i = 0; i < specs_.size(); i++) {
        const Target &t = t_[i];
        if (t.status.state != TargetState::Idle || t.wanted || loads((int)i) || t.requested || t.loaded || t.kept ||
            t.remap || t.unmapped_ms >= 0 || t.verdict || (specs_[i].alt_slot && t.alt_since_ms >= 0))
            return false;
    }
    return true;
}

void SlotManager::verify(int i, int64_t now_ms)
{
    Target &t = t_[i];
    TargetStatus &st = t.status;
    const TargetSpec &spec = specs_[i];
    auto s = subs_.find(spec.scene_id);
    const bool watched = sub_lines_ && watching(t, now_ms);
    const Rendering r =
        subscribed(spec.scene_id) ? Rendering::Verified : watched ? Rendering::Checking : Rendering::Unobservable;
    if (r != st.rendering) {
        if (r == Rendering::Verified) {
            const auto &first = *s->second.begin();
            const int64_t d = t.shown_ms - first.second.since_ms;
            log_info("target %s: rendered: renderer %s subscribed to scene 0x%llx %lld ms %s it was shown",
                     spec.name.c_str(), first.first.c_str(), (unsigned long long)spec.scene_id,
                     (long long)(d >= 0 ? d : -d), d >= 0 ? "before" : "after");
            t.recoveries = 0;
        } else if (r == Rendering::Checking && st.rendering != Rendering::None) {
            t.check_ms = now_ms;
            log_warn("target %s: shown, and its renderer is not subscribed to scene 0x%llx", spec.name.c_str(),
                     (unsigned long long)spec.scene_id);
        } else if (r == Rendering::Unobservable && sub_lines_) {
            log_info("target %s: shown, its renderer's subscription to scene 0x%llx not verified: the RAMSES console "
                     "has not been live since its fetch, so a subscription would not have been read",
                     spec.name.c_str(), (unsigned long long)spec.scene_id);
        } else if (r == Rendering::Unobservable && !unobservable_logged_) {
            unobservable_logged_ = true;
            log_warn("target %s: renderer subscription not observable: no RAMSES subscription line read since "
                     "start; shown targets are not verified",
                     spec.name.c_str());
        }
        st.rendering = r;
        status_gen_++;
    }
    if (r != Rendering::Checking || st.state != TargetState::Shown || now_ms - t.check_ms < kVerifyMs ||
        !spec.follows.empty())
        return;
    /* The display shows the scene, and nothing draws it: out of the slot and
     * back in, at once the first time; the scene stays published. */
    t.recoveries++;
    const std::string reason = "not rendered: the renderer is not subscribed";
    log_warn("target %s: the display reports scene 0x%llx mapped but its renderer is not subscribed (%lld ms); "
             "unmapping, unfetching and asking again%s",
             spec.name.c_str(), (unsigned long long)spec.scene_id, (long long)(now_ms - t.check_ms),
             t.recoveries == 1 ? " at once" : " on the ladder");
    take_down(i, now_ms);
    /* From the second recovery on the publication itself may be what the renderer missed: unpublished, so the
     * next acquire publishes it again (a fresh offer); then, now and again, the framework reconnected */
    if (t.recoveries >= 2)
        drop_scene(i);
    if (t.recoveries % kReconnectAfter == 0)
        reconnect(i, "no renderer subscription through " + std::to_string(t.recoveries) + " recoveries in a row", now_ms);
    if (t.recoveries == 1)
        set(i, TargetState::Waiting, Holder::None, reason, now_ms, now_ms);
    else
        wait(i, Holder::None, true, reason, now_ms);
}

void SlotManager::stalled_fetch(int i, const std::string &what, int64_t now_ms)
{
    Target &t = t_[i];
    const TargetSpec &spec = specs_[i];
    t.no_fetch++;
    /* A load nothing wants never reconnects: the framework serves the
     * shown targets too. */
    if (t.wanted)
        t.stuck++;
    const bool fresh = t.no_fetch >= 2 && t.scene;
    log_warn("INCIDENT target %s stalled: %s, %d in a row; %s; asking again on the ladder", spec.name.c_str(),
             what.c_str(), t.no_fetch,
             fresh ? "republishing its scene: unpublished, published fresh at the next request" : "its scene kept");
    if (fresh)
        drop_scene(i);
    if (t.wanted && t.stuck % kReconnectAfter == 0)
        reconnect(i, std::to_string(t.stuck) + " stalled fetches in a row", now_ms);
}

void SlotManager::reconnect(int i, const std::string &why, int64_t now_ms)
{
    if (!on_renderer_stuck)
        return;
    if (now_ms - reconnect_ms_ < kReconnectGapMs) {
        log_warn("target %s: %s; the RAMSES framework was reconnected %lld s ago: not again before %lld s",
                 specs_[i].name.c_str(), why.c_str(), (long long)((now_ms - reconnect_ms_) / 1000),
                 (long long)(kReconnectGapMs / 1000));
        return;
    }
    reconnect_ms_ = now_ms;
    log_warn("INCIDENT target %s reconnecting the RAMSES framework: %s", specs_[i].name.c_str(), why.c_str());
    on_renderer_stuck(now_ms);
}

bool SlotManager::boot_holds(int64_t now_ms)
{
    if (!boot_hold_ || available_since_ms_ < 0)
        return false;
    if (now_ms - available_since_ms_ < kBootHoldMs)
        return true;
    boot_hold_ = false;
    log_info("display: no stock HMI content mapped %lld s after the display service came up: requests go",
             (long long)(kBootHoldMs / 1000));
    return false;
}

std::string SlotManager::timing(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    char b[160];
    const TargetState s = t.status.state;
    if (s == TargetState::Shown || s == TargetState::Lingering)
        std::snprintf(b, sizeof b, ", %lld ms after the fetch, %lld ms after the map, target %s",
                      (long long)(now_ms - t.last_request_ms), (long long)(now_ms - t.shown_ms),
                      target_state_name(s));
    else if (t.requested)
        std::snprintf(b, sizeof b, ", %lld ms after the fetch, target %s", (long long)(now_ms - t.last_request_ms),
                      target_state_name(s));
    else
        std::snprintf(b, sizeof b, ", target %s (released)", target_state_name(s));
    return b;
}

void SlotManager::on_subscription(uint64_t scene, bool subscribed, bool unknown, const std::string &guid,
                                  int64_t now_ms)
{
    sub_lines_++;
    status_gen_++;
    const int i = by_published(scene);
    const std::string who = guid.empty() ? std::string("(no guid)") : guid;
    const char *what = subscribed ? "subscribed to" : "unsubscribed from";
    if (unknown || i < 0) {
        log_warn("renderer %s: %s scene 0x%llx, which %s", who.c_str(), what, (unsigned long long)scene,
                 unknown ? "the RAMSES client does not know" : "no target publishes");
        return;
    }
    Subscribers &subs = subs_[scene];
    if (subscribed) {
        Subscriber &sub = subs[who];
        sub.since_ms = now_ms;
        sub.asked = false;
    } else {
        subs.erase(who);
        t_[i].watch_ms = now_ms;
    }
    log_info("renderer %s: %s scene 0x%llx (target %s)%s", who.c_str(), what, (unsigned long long)scene,
             specs_[i].name.c_str(), timing(i, now_ms).c_str());
}

bool SlotManager::watching(const Target &t, int64_t now_ms) const
{
    if (!console_live_since)
        return true;
    const int64_t since = console_live_since(now_ms);
    return since >= 0 && since <= t.watch_ms;
}

void SlotManager::on_renderer_gone(const std::string &guid, int64_t now_ms)
{
    for (auto &kv : subs_)
        if (kv.second.erase(guid)) {
            status_gen_++;
            const int i = by_published(kv.first);
            if (i >= 0)
                t_[i].watch_ms = now_ms;
            log_warn("renderer %s: gone, and with it its subscription to scene 0x%llx%s", guid.c_str(),
                     (unsigned long long)kv.first, i >= 0 ? timing(i, now_ms).c_str() : "");
        }
}

void SlotManager::on_resource_request(const std::string &guid, unsigned resources, int64_t now_ms)
{
    for (auto &kv : subs_) {
        auto sub = kv.second.find(guid);
        if (sub == kv.second.end() || sub->second.asked)
            continue;
        sub->second.asked = true;
        const int i = by_published(kv.first);
        log_info("renderer %s: requested %u resources, the first request since it subscribed to scene 0x%llx %lld ms "
                 "ago%s",
                 guid.c_str(), resources, (unsigned long long)kv.first, (long long)(now_ms - sub->second.since_ms),
                 i >= 0 ? timing(i, now_ms).c_str() : "");
    }
}

std::string SlotManager::rendering_text(int i, int64_t now_ms) const
{
    const Target &t = t_[i];
    char b[160];
    switch (t.status.rendering) {
    case Rendering::Verified: {
        auto s = subs_.find(specs_[i].scene_id);
        if (s == subs_.end() || s->second.empty())
            return "rendered";
        const auto &first = *s->second.begin();
        std::snprintf(b, sizeof b, "rendered: renderer %s subscribed for %lld s", first.first.c_str(),
                      (long long)((now_ms - first.second.since_ms) / 1000));
        return b;
    }
    case Rendering::Checking:
        std::snprintf(b, sizeof b, "renderer not subscribed for %lld ms", (long long)(now_ms - t.check_ms));
        return b;
    case Rendering::Unobservable: return "renderer subscription not observable";
    default:
        return t.kept     ? "scene kept fetched through the slot's lock"
               : t.loaded ? "scene fetched, not mapped (preload)"
               : t.scene && !t.requested ? "scene published"
                                         : "";
    }
}

std::string SlotManager::rendering_state(int i) const
{
    const Target &t = t_[i];
    switch (t.status.rendering) {
    case Rendering::Verified: {
        auto s = subs_.find(specs_[i].scene_id);
        return (s == subs_.end() || s->second.empty()) ? "rendered"
                                                       : "rendered:" + s->second.begin()->first;
    }
    case Rendering::Checking: return "checking";
    case Rendering::Unobservable: return "unobservable";
    default:
        return t.kept ? "kept" : t.loaded ? "loaded" : t.scene && !t.requested ? "published" : "";
    }
}

std::string SlotManager::renderer_text(int64_t now_ms) const
{
    std::string console = console_text ? "renderer console: " + console_text(now_ms) + "\n" : std::string();
    if (console_live_since) {
        const int64_t since = console_live_since(now_ms);
        console += since < 0 ? "renderer console: quiet: a missing subscription is not counted\n"
                             : "renderer console: live for " + std::to_string((now_ms - since) / 1000) + " s\n";
    }
    if (!sub_lines_)
        return "renderer: subscription not observable: no RAMSES subscription line read since start\n" + console;
    return "renderer: " + std::to_string(sub_lines_) + " subscription lines read since start\n" + console;
}

std::string SlotManager::renderer_state(int64_t now_ms) const
{
    std::string s = std::to_string(sub_lines_);
    if (console_live_since)
        s += console_live_since(now_ms) < 0 ? "|quiet" : "|live";
    return s + "\n";
}

}  // namespace crs
