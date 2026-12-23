// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "map_feed.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sstream>

#include "log.h"
#include "map_geometry.h"

namespace woc {

const char *const MapFeed::kWaiting = "Waiting for the phone's map";
const char *const MapFeed::kHostHidden = "hidden by the app it is shown in";

namespace {

/* The size of a target in the renderer's hello ("map:1088x480,panel:..."). */
bool target_size(const std::string &targets, const std::string &name, uint32_t *w, uint32_t *h)
{
    std::stringstream ss(targets);
    std::string t;
    while (std::getline(ss, t, ',')) {
        const size_t colon = t.find(':');
        if (colon == std::string::npos || t.compare(0, colon, name) != 0 || colon != name.size())
            continue;
        return std::sscanf(t.c_str() + colon + 1, "%ux%u", w, h) == 2;
    }
    return false;
}

/* The HUD map's widest size on the renderer's backend. */
unsigned hud_max_pct(const std::string &backend)
{
    return backend == "id8" ? kId8HudMaxPct : kHudMaxPct;
}

/* Why always_packed does not apply to a layer (MapFeed::unpacked_why_). */
const char *const kOddSize = "its size is not a multiple of 4";
const char *const kNotTaken = "the cluster renderer does not take it";

}  // namespace

MapFeed::MapFeed(const FeedConfig &cfg)
    : cfg_(cfg), tex_w_(cfg.video.w), tex_h_(cfg.video.h), client_("waze-on-cluster", cfg.socket), placed_x_(cfg.hud_offset_x), placed_y_(cfg.hud_offset_y)
{
    client_.on_ready = [this] {
        connected_ = true;
        /* The layer is made again on this connection, so only a refusal on it
         * counts, and no status request is outstanding on it. */
        refused_.clear();
        status_asked_ = false;
        target_states_.clear();   /* each target's comes again on this connection */
        slot_since_ = slot_retry_at_ = -1;
        slot_retries_ = 0;
        slot_failed_ = slot_timed_out_ = slot_timer_paused_ = false;
        card_.refused = trip_.refused = false;
        log_info("render: connected to the cluster renderer (%s; %s)", client_.backend.c_str(), client_.targets.c_str());
        /* the target's size in this hello other than the one the layer was
         * made for (cluster-render's HUD found to be the F Series one) */
        uint32_t tw = 0, th = 0;
        const bool resized = layer_ && target_size(client_.targets, cfg_.target, &tw, &th) &&
                             (tw != made_w_ || th != made_h_);
        if (resized)
            log_info("render: %s is %ux%u now (was %ux%u): the map's layer made again for it", cfg_.target.c_str(),
                     tw, th, made_w_, made_h_);
        if (!layer_) {
            make_layer();
        } else if (resized ||
                   (cfg_.always_packed && unpacked_why_ != kOddSize &&
                    (unpacked_why_ == nullptr) != client_.takes_always_packed()) ||
                   layer_fresh_ != client_.takes_fresh_ms()) {
            /* a cluster-render that takes always_packed or fresh_ms now, or
             * no longer: the layer made again for it, its next write whole */
            remake_layer();
        }
    };
    client_.on_layer = [this](uint32_t ref, const std::string &state, const std::string &reason) {
        if (ref && ref == trip_.layer && trip_.lo.target == "guide_auto") {
            // Stay on the same layer through stock alerts. A park can
            // arrive before the display names the alert, so also give
            // ordinary transitions the initial acquisition grace period.
            slot_timer_paused_ = state == "shown" || state == "suspended";
            if (slot_timer_paused_)
                slot_since_ = -1;
            if (state == "error") {
                slot_timed_out_ = false;
                slot_failed_ = true;
            }
        }
        if (ref && ref == trip_.layer)
            log_info("trip bar: %s %s %s", trip_.lo.target.c_str(), state.c_str(), reason.c_str());
        if (ref != layer_)
            return;
        if (state != layer_state_ || reason != layer_reason_)
            log_info("render: map %s%s%s", state.c_str(), reason.empty() ? "" : " - ", reason.c_str());
        const bool changed = state != layer_state_;
        layer_state_ = state;
        layer_reason_ = reason;
        if (changed)
            sync_card();   /* the card follows the video's state */
    };
    client_.on_target = [this](const std::string &t, const std::string &state, const std::string &holder,
                               const std::string &) {
        target_states_[t] = state;
        if (t != drawn_target())
            return;
        target_state_ = state;
        holder_ = holder;
    };
    client_.on_host = [this](const cr::Host &h) {
        if (h.target == cfg_.target)
            set_host(h);
    };
    client_.on_budget = [this](unsigned cap, unsigned max, const std::string &reason) {
        cap_kb_ = cap;
        max_kb_ = max;
        budget_reason_ = reason;
    };
    client_.on_error = [this](const std::string &op, uint32_t ref, const std::string &reason) {
        for (Overlay *image : {&card_, &trip_}) {
            if (!image->layer || image->layer != ref)
                continue;
            log_warn("render: %s: %s refused: %s", image == &trip_ ? "trip bar" : "turn card", op.c_str(), reason.c_str());
            client_.drop(image->layer);
            image->layer = 0;
            if (image == &trip_ && image->lo.target == "guide_auto") {
                slot_failed_ = true;
                slot_timed_out_ = false;
            } else
                image->refused = true;
            sync_card();
            return;
        }
        log_error("render: %s refused: %s", op.c_str(), reason.c_str());
        if (op == "layer") {
            refused_ = reason;
            /* the hosted layer refused: on the feed's own target (poll) */
            if (hosted() && ref == layer_) {
                host_unusable_ = true;
                remake_ = true;
            }
        }
    };
    client_.on_status = [this](const std::string &text) {
        report_ = text;
        status_asked_ = false;
    };
}

void MapFeed::make_layer()
{
    part_ = OutputPart();
    uint32_t tw = 0, th = 0;
    if (!target_size(client_.targets, cfg_.target, &tw, &th)) {
        refused_ = "the cluster renderer has no target " + cfg_.target;
        log_error("render: %s", refused_.c_str());
        return;
    }
    made_w_ = tw;
    made_h_ = th;
    show_due_ = false;
    refused_.clear();
    layer_state_ = "stalled";
    layer_reason_.clear();
    target_state_.clear();
    holder_.clear();
    /* Hidden by its host: no layer anywhere, nothing sent. */
    if (hosted() && !host_.shown)
        return;
    /* The map area: all of the map slot's scene, the centred 1088x480 of a
     * whole-panel one, a fitted centre on the HUD. */
    crk::QuadRect q = quad(tw, th);
    if (cfg_.rect.set() && cfg_.rect.fits(tw, th))
        q = crk::QuadRect{cfg_.rect.x, cfg_.rect.y, cfg_.rect.w, cfg_.rect.h};
    else if (cfg_.rect.set())
        log_warn("render: map_rect %u,%u,%u,%u is outside %s (%ux%u); the map area instead", cfg_.rect.x,
                 cfg_.rect.y, cfg_.rect.w, cfg_.rect.h, cfg_.target.c_str(), tw, th);
    /* The HUD, shown smaller than the decoded frame: the frame is scaled to
     * the size it is shown at (a multiple of 4 wide and high, as the
     * renderer and packed motion need), drawn 1:1 centred where the quad
     * was. On the cluster the KOMBI scales a map_rect itself. */
    cr::VideoOptions vo = cfg_.video;
    scaling_ = false;
    const uint32_t sw = q.w & ~3u, sh = q.h & ~3u;
    const bool hosted_layout = hosted() && layout();
    if (hosted_layout) {
        /* A layout's picture, hosted: all of it in the host's rect */
        q = crk::QuadRect{0, 0, host_.w, host_.h};
    } else if (hosted()) {
        /* Hosted: the part of the picture the host's src covers where the
         * map would be (q), where that part lands in the host's rect,
         * scaled on the head unit to at most that size. */
        MapRect crop, place;
        if (!host_crop(MapRect{q.x, q.y, q.w, q.h}, cfg_.video.w, cfg_.video.h,
                       MapRect{(uint32_t)host_.src_x, (uint32_t)host_.src_y, host_.src_w, host_.src_h},
                       MapRect{(uint32_t)host_.x, (uint32_t)host_.y, host_.w, host_.h}, &crop, &place)) {
            fall_back("the host's part of " + cfg_.target + " misses the map");
            return;
        }
        const uint32_t dw = (crop.w < place.w ? crop.w : place.w) & ~3u, dh = (crop.h < place.h ? crop.h : place.h) & ~1u;
        if (dw < 64 || dh < 32) {
            fall_back("the map's part in the host's rect is smaller than 64x32");
            return;
        }
        q = crk::QuadRect{place.x, place.y, place.w, place.h};
        vo.w = dw;
        vo.h = dh;
        scaling_ = true;
        shape_ = ScaleShape();
        shape_.w = cfg_.video.w;
        shape_.h = cfg_.video.h;
        shape_.dw = dw;
        shape_.dh = dh;
        shape_.crop_x = crop.x;
        shape_.crop_y = crop.y;
        shape_.crop_w = crop.w;
        shape_.crop_h = crop.h;
        shape_.level_bits = cfg_.video.level_bits;
        if (cfg_.vpp_scale)
            part_ = OutputPart{crop.x, crop.y, crop.w, crop.h, dw, dh};
        log_info("render: hosted on %s: the map's %ux%u at %u,%u, as %ux%u%s", host_.into.c_str(), crop.w,
                 crop.h, crop.x, crop.y, dw, dh, part_.set() ? ", made by VPP (hosted_vpp_scale)" : "");
    } else if (cfg_.target == "hud" && cfg_.scale_down && hud_scales(sw, sh)) {
        /* a layout's part for the HUD: at most its size */
        const MapRect src = shown_part();
        uint32_t dw = sw, dh = sh;
        if (dw > src.w || dh > src.h) {
            dw = src.w & ~3u;
            dh = (uint32_t)((uint64_t)dw * sh / sw) & ~3u;
        }
        q.x += (q.w - dw) / 2;
        q.y += (q.h - dh) / 2;
        q.w = dw;
        q.h = dh;
        vo.w = dw;
        vo.h = dh;
        scaling_ = true;
        shape_ = ScaleShape();
        shape_.w = cfg_.video.w;
        shape_.h = cfg_.video.h;
        shape_.dw = dw;
        shape_.dh = dh;
        if (src.w != cfg_.video.w || src.h != cfg_.video.h) {
            shape_.crop_x = src.x;
            shape_.crop_y = src.y;
            shape_.crop_w = src.w;
            shape_.crop_h = src.h;
        }
        shape_.level_bits = cfg_.scaled_level_bits;
        shape_.radius = cfg_.hud_round_corners ? (dh / 12 > 6 ? dh / 12 : 6) : 0;
        shape_.black = cfg_.hud_black_background;
    }
    /* a VPP-made picture is of no use to a layer of another part, or none */
    if (held_part_.set() && held_part_ != part_) {
        held_part_ = OutputPart();
        held_.clear();
        held_new_ = false;
    }
    if (cfg_.always_packed) {
        /* the size first: only the renderer's answer changes on a reconnect */
        const char *why = vo.w % 4 || vo.h % 4 ? kOddSize : !client_.takes_always_packed() ? kNotTaken : nullptr;
        if (why && why != unpacked_why_)
            log_warn("render: always_packed: the map's %ux%u not packed, %s: its updates as pan_blocks decides", vo.w,
                     vo.h, why);
        unpacked_why_ = why;
        vo.always_packed = !why;
        vo.pan_blocks = vo.pan_blocks || vo.always_packed;
    }
    vo.fresh_ms = client_.takes_fresh_ms() ? kFreshMs : 0;
    layer_fresh_ = vo.fresh_ms != 0;
    lo_ = cr::LayerOptions();
    lo_.target = drawn_target();
    lo_.klass = "content";
    /* the map takes the slot back from the stock map; in a host's scene
     * the scene's owner decides that */
    lo_.contend = !hosted();
    lo_.guide_hold = cfg_.guide_hold;
    lo_.yield = hosted() || cfg_.target != "hud" || !cfg_.hud_keep_shown;
    /* marked as the hosted map, so a theme hosting it from its layers draws
     * it under them (an older renderer ignores the field) */
    lo_.hosted = hosted() ? cfg_.target : std::string();
    lo_.x = hosted_layout ? host_.x : (int)q.x;
    lo_.y = hosted_layout ? host_.y : (int)q.y;
    lo_.w = q.w;
    lo_.h = q.h;
    lo_.visible = live_ && !frozen_ && picture_ == Picture::Shown;
    layer_ = client_.video(lo_, vo);
    if (hosted())
        target_size(client_.targets, host_.into, &tw, &th);
    log_info("render: map layer on %s (%ux%u), quad %ux%u at %d,%d%s%s", lo_.target.c_str(), tw, th, q.w, q.h, lo_.x, lo_.y,
             part_.set() ? ", the part made to it by VPP on the GPU"
             : scaling_  ? ", the frame scaled to it on the head unit"
                         : "",
             vo.always_packed ? ", every update packed (always_packed)" : "");
    sync_card();
}

void MapFeed::set_card(const std::vector<uint8_t> *rgba, unsigned w, unsigned h, int x, int y,
                  unsigned size_pct, bool bottom_anchor)
{
    inline_fallback_ = Maneuver();
    update_overlay(trip_, nullptr, 0, 0, 0, 0);
    card_size_pct_ = size_pct >= 75 && size_pct <= 150 ? size_pct : 100;
    card_lanes_ = false;
    card_bottom_anchor_ = bottom_anchor;
    update_overlay(card_, rgba, w, h, x, y);
    sync_card();
}

void MapFeed::set_card(const Maneuver &m, bool compact, unsigned size_pct)
{
    // The verified destination can arrive before the first turn or
    // change during a handoff. Never invent or keep an arrow for it.
    // main can deliver this update before set_trip_slot(), including
    // when rebuilding the feed. Keep the data. sync_card() requires a
    // current CarPlay provider and an enabled hold before publishing.
    if (m.trip_only() && (cfg_.clock_only || !compact)) {
        if (trip_.px.empty() || inline_fallback_.arrival != m.arrival || inline_fallback_.remaining != m.remaining ||
            inline_fallback_.trip_distance != m.trip_distance)
            update_trip(m, clock_strip() && client_.takes_large_trip());
        inline_fallback_ = m;
        card_lanes_ = false;
        update_overlay(card_, nullptr, 0, 0, 0, 0);
        sync_card();
        return;
    }
    if (m.kind == Maneuver::None) {
        set_card(nullptr, 0, 0, 0, 0);
        return;
    }
    // A turn countdown normally changes only the top image.
    if ((compact && !cfg_.clock_only) || m.arrival.empty()) {
        update_overlay(trip_, nullptr, 0, 0, 0, 0);
    } else if (!trip_.refused && (trip_.px.empty() || inline_fallback_.arrival != m.arrival ||
               inline_fallback_.trip_distance != m.trip_distance || inline_fallback_.remaining != m.remaining)) {
        update_trip(m, clock_strip() && client_.takes_large_trip());
    }
    Maneuver top = m;
    if (!trip_.refused && !trip_.px.empty()) {
        inline_fallback_ = m;
        top.arrival.clear();
    } else {
        inline_fallback_ = Maneuver();
    }
    std::vector<uint8_t> pixels;
    card_size_pct_ = size_pct >= 75 && size_pct <= 150 ? size_pct : 100;
    // Never paint a time into the 030 map, even before the phone is
    // identified, on a compact card or after the renderer refuses a strip.
    if (cfg_.clock_only || hosted()) {
        top.arrival.clear();
        top.remaining.clear();
        top.trip_distance.clear();
    }
    card_lanes_ = !compact && top.has_lanes();
    card_bottom_anchor_ = compact;
    const auto size = render_turn_card(top, &pixels, compact, card_size_pct_);
    // A host scales the image to its available height. Omit the
    // transparent texture padding so the visible plate sets that scale.
    const unsigned height = hosted() ? size.content_h : size.h;
    pixels.resize((size_t)size.w * height * 4);
    update_overlay(card_, &pixels, size.w, height, kTurnCardX + ((int)kTurnCardW - (int)size.w) / 2,
                   compact ? kTurnCardBottomY : kTurnCardTopY);
    sync_card();
}

void MapFeed::update_overlay(Overlay &image, const std::vector<uint8_t> *rgba, unsigned w, unsigned h, int x, int y)
{
    image.refused = false;
    if (!rgba || !w || !h || rgba->size() != (size_t)w * h * 4) {
        image.px.clear();
        image.w = image.h = 0;
        return;
    }
    const bool same_shape = w == image.w && h == image.h && image.px.size() == rgba->size();
    if (image.layer && same_shape) {
        /* the rows and columns that differ, as one rectangle */
        unsigned x0 = w, y0 = h, x1 = 0, y1 = 0;
        for (unsigned yy = 0; yy < h; yy++) {
            const uint8_t *a = &image.px[(size_t)yy * w * 4], *b = &(*rgba)[(size_t)yy * w * 4];
            if (!std::memcmp(a, b, (size_t)w * 4))
                continue;
            unsigned l = 0, r = w - 1;
            while (!std::memcmp(a + l * 4, b + l * 4, 4))
                l++;
            while (std::memcmp(a + r * 4, b + r * 4, 4) == 0)
                r--;
            x0 = l < x0 ? l : x0;
            x1 = r > x1 ? r : x1;
            y0 = yy < y0 ? yy : y0;
            y1 = yy;
        }
        if (x0 <= x1) {
            const cr::FrameRect fr = {(uint16_t)x0, (uint16_t)y0, (uint16_t)(x1 - x0 + 1), (uint16_t)(y1 - y0 + 1)};
            std::vector<uint8_t> part((size_t)fr.w * fr.h * 4);
            for (unsigned yy = 0; yy < fr.h; yy++)
                std::memcpy(&part[(size_t)yy * fr.w * 4], &(*rgba)[((size_t)(y0 + yy) * w + x0) * 4], (size_t)fr.w * 4);
            client_.pixels(image.layer, {fr}, part.data(), part.size());
        }
    } else if (image.layer) {
        client_.drop(image.layer);
        image.layer = 0;
    }
    image.px = *rgba;
    image.w = w;
    image.h = h;
    image.x = x;
    image.y = y;
}

void MapFeed::set_trip_slot(bool enabled)
{
    if (trip_slot_ == enabled)
        return;
    trip_slot_ = enabled;
    slot_failed_ = slot_timer_paused_ = slot_timed_out_ = false;
    slot_retries_ = 0;
    slot_retry_at_ = -1;
    slot_since_ = -1;
    sync_card();
}

void MapFeed::update_trip(const Maneuver &m, bool large)
{
    std::vector<uint8_t> bar;
    render_trip_bar(m, &bar, large);
    update_overlay(trip_, &bar, large ? kClockW : kTurnCardW, large ? kClockH : kTurnCardCompactH,
                   kTurnCardX, kTurnCardBottomY);
}

bool MapFeed::clock_strip() const
{
    // Draw only on the existing turn-box hold advertised by the preview renderer.
    // No panel fallback: keep the stock media widget available.
    uint32_t pw = 0, ph = 0;
    return !hosted() && trip_slot_ && cfg_.guide_hold && !slot_failed_ && lo_.target == "map" &&
           client_.backend == "id7" && target_size(client_.targets, "guide_auto", &pw, &ph) &&
           pw == 1920 && ph == 720;
}

void MapFeed::sync_card()
{
    // A stopped trip must not leave the next one waiting on a retry.
    if (trip_.px.empty()) {
        slot_failed_ = slot_timer_paused_ = slot_timed_out_ = false;
        slot_since_ = slot_retry_at_ = -1;
        slot_retries_ = 0;
    }
    // This target may change without any change in the route itself.
    const bool large = clock_strip() && client_.takes_large_trip();
    if (!trip_.px.empty() && !trip_.refused && large != (trip_.w == kClockW))
        update_trip(inline_fallback_, large);
    sync_overlay(card_, true);
    const bool keep_clock = inline_fallback_.trip_only() && trip_slot_ && cfg_.guide_hold;
    sync_overlay(trip_, cfg_.clock_only ? clock_strip() : card_.layer != 0 || keep_clock);
    // A renderer without room for another image can keep ETA inline.
    // Avoid repeated requests until the trip ends or the mode changes.
    if (!cfg_.clock_only && !hosted() && trip_.refused && inline_fallback_.kind != Maneuver::None) {
        std::vector<uint8_t> pixels;
        const auto size = render_turn_card(inline_fallback_, &pixels, false, card_size_pct_);
        inline_fallback_ = Maneuver();
        if (!card_.refused)
            update_overlay(card_, &pixels, size.w, size.h, card_.x, card_.y);
        sync_overlay(card_, true);
    }
}

void MapFeed::sync_overlay(Overlay &image, bool visible)
{
    /* only over a map shown at its picture's size on a cluster target of
     * the feed's own (the card's place is in the picture's pixels), or at
     * the place its host gives the card, and only while that map is shown
     * and its video live: not before its first frame, stalled or refused.
     * Otherwise no layer at all. */
    const bool live = lo_.visible && layer_state_ != "stalled" && layer_state_ != "error" && layer_state_ != "hidden";
    // A host offers exactly one place. Never claim our separate clock
    // strip, suppress a lane or put a second image on its surface.
    const bool placed = hosted() ? &image == &card_ && host_.card_w && (host_.card_bottom || !card_bottom_anchor_) &&
                                       layer_state_ != "waiting"
                                 : !scaling_ && !layout() && lo_.w == cfg_.video.w && lo_.h == cfg_.video.h;
    const bool want = visible && !image.px.empty() && !image.refused && layer_ && live && placed && cfg_.target != "hud";
    const bool strip = &image == &trip_ && clock_strip();
    const std::string target = strip ? "guide_auto" : lo_.target;
    const bool show = want && (!strip || layer_state_ == "shown");
    if (!show || (image.layer && (image.lo.target != target || image.lo.hosted != lo_.hosted))) {
        if (image.layer)
            client_.drop(image.layer);
        image.layer = 0;
        if (!show)
            return;
    }
    /* The card never asks for the slot, holds it, holds BMW's turn box
     * hidden or keeps the target over the HMI's pop-ups: the video alone
     * decides (the renderer ORs contend and ANDs guide_hold and yield over
     * a target's layers). */
    cr::LayerOptions lo;
    lo.target = target;
    lo.klass = lo_.klass;
    lo.z = lo_.z + 1;
    lo.contend = false;
    lo.guide_hold = true;
    lo.yield = true;
    lo.x = strip ? (1920 - (int)image.w) / 2 : lo_.x + image.x;
    lo.y = strip ? 659 - (int)image.h / 2 : lo_.y + image.y;
    lo.w = image.w;
    lo.h = image.h;
    if (&image == &card_) {
        lo.lane_card = !hosted() && trip_slot_ && card_lanes_ && lo.target == "map";
        lo.sx = lo.sy = card_size_pct_ / 100.0f;
        lo.pivot = true;
        lo.px = image.w / 2.0f;
        lo.py = card_bottom_anchor_ ? image.h : 0;
    }
    lo.hosted = lo_.hosted;
    if (hosted()) {
        /* at most as wide as the host's place, and inside its rect */
        const int half = (image.w + 1) / 2;
        lo.sx = lo.sy = std::min({lo.sx, host_.card_w / (2.0f * half), host_.h / (float)image.h});
        const int tall = std::min((int)std::ceil(image.h * lo.sy), (int)host_.h);
        lo.x = host_.card_x - half;
        lo.px = half;
        lo.y = card_bottom_anchor_ ? std::max(host_.card_bottom, host_.y + tall) - (int)image.h
                                   : std::min(host_.card_top, host_.y + (int)host_.h - tall);
    }
    if (!image.layer) {
        cr::ImageOptions io;
        io.w = image.w;
        io.h = image.h;
        io.fps = 5;
        io.bilinear = &image == &card_;  // Only the card can be resized.
        if (strip) {
            slot_since_ = -1;
            slot_timer_paused_ = false;
            request_report();
        }
        image.layer = client_.image(lo, io);
        if (!image.layer) {
            image.refused = true;
            return;
        }
        client_.pixels(image.layer, {}, image.px.data(), image.px.size());
        image.lo = lo;
        log_info("render: %s on %s, %ux%u at %d,%d", &image == &trip_ ? "trip bar" : "turn card",
                 lo.target.c_str(), lo.w, lo.h, lo.x, lo.y);
        return;
    }
    if (lo.lane_card != image.lo.lane_card || lo.x != image.lo.x || lo.y != image.lo.y || lo.sx != image.lo.sx || lo.sy != image.lo.sy ||
        lo.px != image.lo.px || lo.py != image.lo.py) {
        image.lo = lo;
        client_.set(image.layer, lo);
    }
}

void MapFeed::fall_back(const std::string &why)
{
    log_warn("render: %s: the map on %s instead, until the host changes", why.c_str(), cfg_.target.c_str());
    host_unusable_ = true;
    make_layer();
}

void MapFeed::set_host(const cr::Host &h)
{
    if (h == host_)
        return;
    cr::Host map = h;   /* the host's, but for the card's place */
    map.card_x = host_.card_x;
    map.card_top = host_.card_top;
    map.card_bottom = host_.card_bottom;
    map.card_w = host_.card_w;
    const bool card_only = map == host_;
    host_ = h;
    if (card_only) {
        sync_card();   /* the map stays as it is */
        return;
    }
    host_unusable_ = remake_ = card_.refused = false;
    part_ = OutputPart();   /* the next layer's, if any */
    if (!hosted())
        log_info("render: %s is not hosted any more: the map on its own target", cfg_.target.c_str());
    else
        log_info("render: %s hosted on %s at %ux%u+%d+%d%s", cfg_.target.c_str(), h.into.c_str(), h.w, h.h,
                 h.x, h.y, h.shown ? "" : ", hidden there: nothing sent");
    remake_layer();
}

MapRect MapFeed::shown_part() const
{
    if (cfg_.target == "hud" && hud_part_.set() && hud_part_.x + hud_part_.w <= cfg_.video.w &&
        hud_part_.y + hud_part_.h <= cfg_.video.h)
        return MapRect{hud_part_.x, hud_part_.y, hud_part_.w, hud_part_.h};
    return MapRect{0, 0, cfg_.video.w, cfg_.video.h};
}

void MapFeed::set_frame_size(uint32_t w, uint32_t h, const HudPart &hud)
{
    const HudPart part = cfg_.target == "hud" ? hud : HudPart();
    if (w == cfg_.video.w && h == cfg_.video.h) {
        if (part != hud_part_) {
            hud_part_ = part;
            log_info("render: the HUD shows the layout's %ux%u at %u,%u", part.w, part.h, part.x, part.y);
            remake_layer();
        }
        return;
    }
    hud_part_ = part;
    log_info("render: the map's frames %ux%u (%s): its layer made again for them", w, h,
             w == tex_w_ && h == tex_h_ ? "the map's own" : "a layout's");
    cfg_.video.w = w;
    cfg_.video.h = h;
    /* nothing of the size before goes to the new layer */
    held_.clear();
    held_new_ = elsewhere_ = in_worker_ = false;
    held_part_ = OutputPart();
    if (layer_) {
        client_.drop(layer_);
        layer_ = 0;
    }
    if (client_.connected())
        make_layer();
}

void MapFeed::remake_layer()
{
    if (layer_) {
        keep_newest();
        client_.drop(layer_);
        layer_ = 0;
    }
    if (client_.connected())
        make_layer();
}

/* The HUD's quad of sw x sh (multiples of 4) takes the frame scaled: the
 * whole frame when it is smaller than it, or always a layout's part. */
bool MapFeed::hud_scales(uint32_t sw, uint32_t sh) const
{
    if (sw < 64 || sh < 32)
        return false;
    if (shown_part().w != cfg_.video.w || shown_part().h != cfg_.video.h)
        return true;
    return (sw < cfg_.video.w || sh < cfg_.video.h) && sw <= cfg_.video.w && sh <= cfg_.video.h;
}

/* Where the map goes on a target of tw x th: the kit's fitted rect, or on
 * the HUD with a size set (or the F Series HUD's 480x240), that width (the
 * picture's shape kept, at most the HUD's height), centred; on the HUD then
 * moved by the offset, held inside the scene. */
crk::QuadRect MapFeed::quad(uint32_t tw, uint32_t th) const
{
    if (cfg_.target != "hud" || !cfg_.video.w || !cfg_.video.h)
        return crk::map_quad(tw, th, cfg_.video.w, cfg_.video.h);
    /* the shape of what the HUD shows: the frame, or a layout's part of it */
    const MapRect src = shown_part();
    crk::QuadRect q;
    /* iDrive 8's HUD scene is the HUD's map box itself: a default of its
     * own, not the kit's fitted box */
    const bool f_series = tw == kFSeriesHudWidth && th == kFSeriesHudHeight;
    const unsigned max = hud_max_pct(client_.backend);
    const unsigned pct = cfg_.hud_width_pct ? cfg_.hud_width_pct
                         : client_.backend == "id8" ? kId8HudStandardPct
                         : f_series ? kHudStandardPct : 0;
    if (!pct) {
        q = crk::map_quad(tw, th, src.w, src.h);
    } else {
        uint64_t w = (uint64_t)tw * (pct > max ? max : pct) / 100;
        uint64_t h = (w * src.h + src.w / 2) / src.w;
        if (h > th) {
            h = th;
            w = (h * src.w + src.h / 2) / src.h;
        }
        q = crk::QuadRect{(uint32_t)((tw - w) / 2), (uint32_t)((th - h) / 2), (uint32_t)w, (uint32_t)h};
    }
    const long x = (long)q.x + cfg_.hud_offset_x, y = (long)q.y + cfg_.hud_offset_y;
    const long xmax = (long)tw - (long)q.w, ymax = (long)th - (long)q.h;
    const uint32_t cx = q.x, cy = q.y;
    q.x = (uint32_t)(x < 0 ? 0 : x > xmax ? xmax : x);
    q.y = (uint32_t)(y < 0 ? 0 : y > ymax ? ymax : y);
    placed_x_ = (int)q.x - (int)cx;
    placed_y_ = (int)q.y - (int)cy;
    room_x_ = (int)cx;
    room_y_ = (int)cy;
    return q;
}

void MapFeed::set_hud_offset(int dx, int dy)
{
    if (dx == cfg_.hud_offset_x && dy == cfg_.hud_offset_y)
        return;
    cfg_.hud_offset_x = placed_x_ = dx;
    cfg_.hud_offset_y = placed_y_ = dy;
    uint32_t tw, th;
    /* hosted, the host places it: the offset waits for the HUD's own */
    if (cfg_.target != "hud" || !layer_ || hosted() || !target_size(client_.targets, "hud", &tw, &th))
        return;
    const crk::QuadRect q = quad(tw, th);
    lo_.x = (int)q.x;
    lo_.y = (int)q.y;
    client_.set(layer_, lo_);
    log_info("render: HUD map moved to %u,%u (offset %+d,%+d)", q.x, q.y, placed_x_, placed_y_);
}

void MapFeed::set_hud_keep_shown(bool keep)
{
    cfg_.hud_keep_shown = keep;
    const bool yield = hosted() || cfg_.target != "hud" || !keep;
    if (layer_ && lo_.yield != yield) {
        lo_.yield = yield;
        client_.set(layer_, lo_);
        log_info("render: HUD map %s", keep ? "kept shown over BMW's pop-ups" : "gives way to BMW's pop-ups");
    }
}

void MapFeed::set_hud_width(unsigned pct)
{
    if (pct == cfg_.hud_width_pct)
        return;
    cfg_.hud_width_pct = pct;
    uint32_t tw, th;
    /* hosted, the host sizes it: the width waits for the HUD's own */
    if (cfg_.target != "hud" || !layer_ || hosted() || !target_size(client_.targets, "hud", &tw, &th))
        return;
    /* the texture's size changes with it: a new layer at the new size */
    log_info("render: HUD map %u%% wide", pct);
    remake_layer();
}

void MapFeed::set_guide_hold(bool hold)
{
    cfg_.guide_hold = hold;
    if (layer_ && lo_.guide_hold != hold) {
        lo_.guide_hold = hold;
        client_.set(layer_, lo_);
        sync_card();
    }
}

void MapFeed::poll(int64_t now_ms, short revents)
{
    if (client_.fd() < 0 || (revents & (POLLIN | POLLOUT | POLLHUP | POLLERR)))
        client_.poll(now_ms);
    if (remake_) {
        remake_ = false;
        log_warn("render: the hosted layer refused: the map on %s instead, until the host changes", cfg_.target.c_str());
        remake_layer();
    }
    follow_seen(now_ms);
    follow_await(now_ms);
    keep_layer(now_ms);
    send_pending(now_ms);
    if (connected_ && !client_.connected()) {
        connected_ = false;
        log_warn("render: the cluster renderer went away; reconnecting");
        /* Its hosts went with it: the layer comes back on the feed's own
         * target, and in the host's scene again once it says so. */
        set_host(cr::Host());
    }
    if (client_.connected()) {
        down_since_ms_ = -1;
    } else if (down_since_ms_ < 0) {
        down_since_ms_ = now_ms;
    } else if (!down_long_ && now_ms - down_since_ms_ >= kUnreachableMs) {
        down_long_ = true;
    }
    if (client_.connected() && down_long_) {
        down_long_ = false;
    }
    show_when_sent();
    const auto target = target_states_.find("guide_auto");
    const bool known = target != target_states_.end() && client_.connected();
    if (!slot_failed_ && trip_.layer && trip_.lo.target == "guide_auto" && !slot_timer_paused_) {
        if (slot_since_ < 0)
            slot_since_ = now_ms;
        // The 030 can start mapping at +2.3 s and finish at +2.8 s.
        // A shown guide can still be waiting for the BMW lane strip
        // to leave. Bound the total, even if the state keeps changing.
        const bool mapping = known && (target->second == "acquiring" || target->second == "parked" ||
                                       target->second == "shown");
        if (now_ms - slot_since_ >= (mapping ? 4000 : 2500)) {
            log_warn("trip bar: guide_auto not shown, waiting for a grant");
            slot_failed_ = true;
            // Only a new grant merits an early retry. A shown target
            // whose lower row is still occupied must not spin.
            slot_timed_out_ = !known || target->second != "shown";
        }
    }
    // Give transient stock content priority. The renderer rechecks
    // availability on every attempt. Bound retries on disabled displays.
    if (slot_failed_ && slot_retries_ < 2) {
        if (slot_retry_at_ < 0)
            slot_retry_at_ = now_ms + 60000;
        const bool granted = slot_timed_out_ && known && target->second == "shown";
        if ((granted || now_ms >= slot_retry_at_) && !trip_.px.empty() && trip_slot_ && cfg_.guide_hold &&
            !hosted() && layer_state_ == "shown") {
            ++slot_retries_;
            slot_failed_ = slot_timed_out_ = false;
            slot_retry_at_ = -1;
            log_info("trip bar: retry %u on guide_auto", slot_retries_);
        }
    }
    sync_card();
    count_second(now_ms);
}

void MapFeed::count_second(int64_t now_ms)
{
    if (now_ms - second_ms_ < 1000)
        return;
    const int rate = second_ms_ ? (int)((int64_t)frames_ * 1000 / (now_ms - second_ms_)) : 0;
    rate_ = rate;
    frames_ = 0;
    second_ms_ = now_ms;
}

bool MapFeed::sending() const
{
    return layer_ && client_.connected() && (lo_.visible || show_due_);
}

/* Counted as the frames the client would send, whether or not they go. */
void MapFeed::offer(std::vector<uint8_t> *atlas, uint64_t id, int64_t now_ms)
{
    if (layer_ && client_.connected()) {
        frames_++;
        offered_++;
    }
    if (scaling_ || !sending() || unseen() || !client_.frame(layer_, atlas, id)) {
        hold(atlas, id);
    } else {
        id_ = id;
        held_new_ = elsewhere_ = in_worker_ = false;
    }
    send_pending(now_ms);
    count_second(now_ms);
}

void MapFeed::offer_part(std::vector<uint8_t> *atlas, uint64_t id, const OutputPart &part, int64_t now_ms)
{
    if (!part_.set() || part != part_)
        return;   /* made for a part the layer no longer shows */
    if (layer_ && client_.connected()) {
        frames_++;
        offered_++;
    }
    hold(atlas, id);
    held_part_ = part;
    send_pending(now_ms);
    count_second(now_ms);
}

void MapFeed::repeat(uint64_t id, int64_t now_ms)
{
    id_ = id;
    if (layer_ && client_.connected()) {
        frames_++;
        offered_++;
    }
    if (sending() && !unseen())
        send_newest();
    count_second(now_ms);
}

void MapFeed::send_newest()
{
    if (!held_new_)
        client_.repeat(layer_, id_);
    else if (!elsewhere_ && (!scaling_ || (held_part_.set() && worker_.idle())))
        held_new_ = !client_.frame(layer_, &held_, id_);
}

void MapFeed::send_pending(int64_t now_ms)
{
    uint64_t sid = 0;
    if (worker_.take(&scaled_, &sid, shape_, in_worker_ ? &held_ : nullptr)) {
        in_worker_ = false;
        if (unseen())
            held_new_ = !held_.empty();   /* scaled again when seen */
        else if (!scaled_.empty() && layer_)
            client_.frame(layer_, &scaled_, sid);
    }
    /* a VPP-made picture goes as it is, after the worker's */
    if (held_part_.set()) {
        if (held_new_ && sending() && worker_.idle() && !unseen() && !awaiting(now_ms))
            held_new_ = !client_.frame(layer_, &held_, id_);
        return;
    }
    if (!scaling_ || !held_new_ || elsewhere_ || in_worker_ || !sending() || now_ms < next_send_ms_ ||
        !worker_.idle() || unseen() || awaiting(now_ms))
        return;
    if (worker_.submit(&held_, id_, shape_)) {
        held_new_ = false;
        in_worker_ = true;
        unsigned fps = cfg_.video.fps;
        if (fps_cap() && (!fps || fps_cap() < fps))
            fps = fps_cap();
        if (!fps) {
            next_send_ms_ = 0;
        } else {
            const int64_t step = 1000 / (int64_t)fps;
            if (next_send_ms_ <= 0 || now_ms - next_send_ms_ >= step)
                next_send_ms_ = now_ms + step;
            else
                next_send_ms_ += step;
        }
    }
}

void MapFeed::hold(std::vector<uint8_t> *atlas, uint64_t id)
{
    id_ = id;
    held_.swap(*atlas);
    held_new_ = true;
    elsewhere_ = in_worker_ = false;
    held_part_ = OutputPart();
}

void MapFeed::changed(uint64_t id)
{
    id_ = id;
    held_new_ = elsewhere_ = true;
    in_worker_ = false;
}

bool MapFeed::wants_picture(int64_t now_ms) const
{
    return elsewhere_ && held_new_ && sending() && now_ms >= next_send_ms_ && worker_.idle() && !unseen() &&
           !awaiting(now_ms);
}

bool MapFeed::latest(std::vector<uint8_t> *out) const
{
    if (elsewhere_ || in_worker_ || held_part_.set())
        return false;
    if (scaling_ ? held_.empty() : !held_new_)
        return layer_ && !scaling_ && client_.latest(layer_, out);
    *out = held_;
    return true;
}

bool MapFeed::disabled() const
{
    auto d = client_.disabled.find(cfg_.target);
    return client_.connected() && d != client_.disabled.end() && d->second;
}

bool MapFeed::unseen() const
{
    if (hosted() && !host_.shown)
        return true;
    /* The target in a state in which the renderer writes nothing of it; and
     * only for a layer made with fresh_ms, without which the renderer would
     * write a frame from before first when the map is seen again. */
    if (!layer_ || !client_.connected() || !lo_.visible || layer_state_ != "waiting" || !layer_fresh_)
        return false;
    const auto t = target_states_.find(drawn_target());
    return t != target_states_.end() && (t->second == "parked" || t->second == "waiting" || t->second == "unavailable");
}

void MapFeed::follow_seen(int64_t now_ms)
{
    const bool unseen = this->unseen();
    if (unseen == unseen_)
        return;
    unseen_ = unseen;
    log_info("render: the map on %s %s", drawn_target().c_str(),
             unseen ? "is not seen: no frames, the layer kept with repeats" : "is seen: its frames at their rate");
    if (unseen) {
        kept_ms_ = now_ms;
        await_until_ms_ = -1;
        return;
    }
    next_send_ms_ = 0;   /* a layer that scales: the newest picture to the worker now */
    /* The producer's newest picture on its way goes first: the one at hand
     * waits for it, kAwaitMs at most (fresh_ms holds the renderer's older
     * frame meanwhile). */
    if (picture_coming_) {
        await_id_ = id_;
        await_until_ms_ = now_ms + kAwaitMs;
        return;
    }
    send_at_hand();
}

void MapFeed::send_at_hand()
{
    if (!sending())
        return;
    std::vector<uint8_t> copy;
    if (held_new_)
        send_newest();
    else if (client_.latest(layer_, &copy))
        client_.frame(layer_, &copy, id_);
}

bool MapFeed::awaiting(int64_t now_ms) const
{
    return await_until_ms_ >= 0 && id_ == await_id_ && now_ms < await_until_ms_;
}

void MapFeed::follow_await(int64_t now_ms)
{
    if (await_until_ms_ < 0)
        return;
    if (id_ != await_id_) {
        await_until_ms_ = -1;
    } else if (now_ms >= await_until_ms_) {
        await_until_ms_ = -1;
        send_at_hand();
    }
}

int64_t MapFeed::keep_every_ms() const
{
    const int64_t quarter = (int64_t)cfg_.video.stall_ms / 4;
    return quarter > 0 && quarter < kUnseenMs ? quarter : kUnseenMs;
}

void MapFeed::keep_layer(int64_t now_ms)
{
    if (!unseen_ || !layer_ || !client_.connected() || !lo_.visible || now_ms - kept_ms_ < keep_every_ms())
        return;
    client_.repeat(layer_, id_);
    kept_ms_ = now_ms;
}

int64_t MapFeed::wake_in_ms(int64_t now_ms) const
{
    if (scaling_ && layer_ && !worker_.idle())
        return worker_.done_fd() >= 0 ? -1 : kScaleWaitMs;
    if (unseen_ && layer_)
        return std::max<int64_t>(1, kept_ms_ + keep_every_ms() - now_ms);
    if (await_until_ms_ >= 0)
        return std::max<int64_t>(1, await_until_ms_ - now_ms);
    if (!scaling_ || !layer_)
        return -1;
    return held_new_ && sending() && !disabled() ? std::max<int64_t>(1, next_send_ms_ - now_ms) : -1;
}

void MapFeed::keep_newest()
{
    if (held_part_.set()) {   /* the layer's last VPP-made picture, for a layer of its part */
        if (!held_new_)
            held_new_ = client_.latest(layer_, &held_);
    } else if (scaling_)
        held_new_ = true;
    else if (!held_new_)
        held_new_ = client_.latest(layer_, &held_);
}

void MapFeed::show_when_sent()
{
    if (!show_due_ || !layer_ || client_.frame_waiting(layer_) || (held_new_ && (scaling_ || elsewhere_)) ||
        in_worker_)
        return;
    show_due_ = false;
    lo_.visible = true;
    client_.set(layer_, lo_);
    sync_card();
}

void MapFeed::set_stream(bool live, bool frozen, Picture picture)
{
    if (live == live_ && frozen == frozen_ && picture == picture_)
        return;
    const char *line = !live                       ? "is not live"
                       : frozen                    ? "froze"
                       : picture == Picture::None  ? "is live, no frame yet"
                       : picture == Picture::Blank ? "is live, its picture blank"
                                                   : "is live, with a picture";
    if (line != stream_line_)   /* frames after the stream ends change only the verdicts */
        log_info("render: CarPlay's cluster stream %s", line);
    stream_line_ = line;
    live_ = live;
    frozen_ = frozen;
    picture_ = picture;
    const bool visible = live && !frozen && picture == Picture::Shown;
    if (!layer_ || (lo_.visible || show_due_) == visible)
        return;
    show_due_ = visible;
    if (visible) {
        if (client_.connected())
            send_newest();
        show_when_sent();
    } else if (lo_.visible) {
        lo_.visible = false;
        client_.set(layer_, lo_);
        sync_card();
    }
}

void MapFeed::request_report()
{
    if (client_.connected() && !status_asked_) {
        client_.request_status();
        status_asked_ = true;
    }
}

bool StatusLog::due(const FeedStatus &s, int64_t now_ms)
{
    const std::string state = s.state + '\n' + s.target;
    if (logged_ && state == state_) {
        if (s.reason == reason_)
            return false;
        if (s.stream_reason || stream_) {
            if (now_ms - stream_ms_ < kStreamMs)
                return false;
            stream_ms_ = now_ms;
        }
    }
    state_ = state;
    reason_ = s.reason;
    stream_ = s.stream_reason;
    logged_ = true;
    return true;
}

FeedStatus MapFeed::status(const std::string &decode, const std::string &stream) const
{
    FeedStatus s;
    s.target = drawn_target();
    s.hosted = hosted();
    s.hud_width_pct = cfg_.hud_width_pct;
    s.hud_offset_x = placed_x_;
    s.hud_room_x = room_x_;
    s.hud_room_y = room_y_;
    s.hud_keep_shown = cfg_.hud_keep_shown;
    s.hud_offset_y = placed_y_;
    s.upload_cap_kb = cap_kb_;
    s.upload_reason = budget_reason_;
    s.guide_hold = cfg_.guide_hold;
    auto g = client_.guide_disabled.find(cfg_.target);
    s.guide_disabled = client_.connected() && g != client_.guide_disabled.end() && g->second;
    s.hud_max_pct = client_.connected() ? hud_max_pct(client_.backend) : 0;
    s.hud_standard_pct = client_.connected() && client_.backend == "id8" ? kId8HudStandardPct : 0;
    s.disabled = disabled();
    char cap[96] = "";
    if (cap_kb_ && cap_kb_ < max_kb_)
        std::snprintf(cap, sizeof cap, ", upload cap %u KB/s", cap_kb_);
    if (!refused_.empty()) {
        s.state = "error";
        s.reason = refused_;
        s.page = decode;
    } else if (!client_.connected()) {
        s.state = down_long_ ? "error" : "starting";
        s.reason = down_long_ ? "cluster renderer not reachable" : "waiting for the cluster renderer";
        s.page = decode;
    } else if (frozen_ && live_) {
        s.state = "frozen";
        s.reason = "the phone's cluster stream froze";
        s.page = decode;
    } else if (!live_) {
        s.state = "idle";
        s.page = decode;
    } else if (picture_ != Picture::Shown) {
        s.state = "idle";   /* the layer hidden: the stock map shows */
        s.page = decode;
        s.reason = stream;
        s.stream_reason = !stream.empty();
        if (stream.empty() && picture_ == Picture::Blank)
            s.reason = kWaiting;
    } else if (hosted() && !host_.shown) {
        s.state = "idle";   /* no layer: nothing sent */
        s.page = decode;
        s.reason = kHostHidden;
    } else if (layer_state_ == "shown") {
        s.state = "showing";
        char p[400];
        std::snprintf(p, sizeof p, "map — %d frames/s (%s%s)", rate_, decode.c_str(), cap);
        s.page = p;
        s.reason = stream;
        s.stream_reason = !stream.empty();
    } else if (layer_state_ == "waiting" || layer_state_ == "suspended") {
        s.state = "starting";
        s.page = decode;
        if (layer_state_ == "suspended")
            s.reason = "under an alert on the cluster";
        else if (holder_ == "stock")
            s.reason = "the stock map holds the slot";
        else if (holder_ == "foreign")
            s.reason = "another app holds the slot";
        else
            s.reason = layer_reason_;
    } else if (layer_state_ == "error") {
        s.state = "error";
        s.reason = layer_reason_;
        s.page = decode;
    } else {
        s.state = "idle";   /* stalled: no frames yet, or none for idle_ms */
        s.page = decode;
        s.reason = stream;
        s.stream_reason = !stream.empty();
    }
    return s;
}

}  // namespace woc
