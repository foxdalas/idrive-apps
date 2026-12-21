// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_ID8_GUIDE_H
#define WOC_ID8_GUIDE_H

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"
#include "hud_art.h"
#include "hud_sources.h"
#include "log.h"
#include "turn_card.h"

namespace woc {

// The native map belongs to KOMBI. Only offer the renderer's dedicated
// guide content when the actual iDrive 8 target matches. Never request focus.
inline bool guide_target(const std::string &backend, const std::string &targets)
{
    return backend == "id8" && ("," + targets + ",").find(",guide:702x213,") != std::string::npos;
}

inline bool guide_visible(bool live, int provider, const Maneuver &m)
{
    return live && provider == 1 && m.kind != Maneuver::None && m.kind != Maneuver::Other;
}

inline unsigned guide_pixels(const Maneuver &m, std::vector<uint8_t> *pixels)
{
    Maneuver top = m;
    top.arrival.clear();
    const auto size = render_turn_card(top, pixels);
    std::vector<uint8_t> bar;
    render_trip_bar(m, &bar);
    // Keep allocation constant while text wraps or lane information changes.
    const unsigned height = kTurnCardTextureH + 4 + kTurnCardCompactH;
    pixels->resize(kTurnCardW * height * 4, 0);
    if (!bar.empty())
        std::copy(bar.begin(), bar.end(), pixels->begin() + kTurnCardW * (size.content_h + 4) * 4);
    return height;
}

inline bool hud_guide_target(const std::string &backend, const std::string &targets, bool guarded)
{
    return guarded && backend == "id7" && ("," + targets + ",").find(",hud:800x480,") != std::string::npos;
}

// Do not upload a HUD image for changes in ETA or the following turn.
inline bool same_hud_panel(const Maneuver &a, const Maneuver &b)
{
    return a.kind == b.kind && a.distance == b.distance && a.road == b.road &&
           a.exit_deg == b.exit_deg && a.exit_number == b.exit_number && a.clockwise == b.clockwise &&
           a.other_angles == b.other_angles;
}

// These options affect HUD instructions only. Lane arrows are
// recommendations, independent of any camera-derived road geometry.
struct HudGuideOptions {
    bool road = true;
    bool lanes = true;
    bool motion = true;
};

// The phone feed is required only for a projected phone route. Native
// instructions come exclusively from the HUD screen in ViewsUpdate.
struct HudProjection {
    bool turns, marker, cluster_only, stream, warning;
    int provider, guiding;
    bool hook, bmw;
    HudMarkerSignal::State signal;

    const Maneuver &instruction(const Maneuver &phone, const Maneuver &hud) const
    {
        return provider == 0 ? hud : phone;
    }

    const char *plan(const Maneuver &m) const
    {
        if (!turns && !marker) return "off";
        if (!cluster_only) return "map";
        if (warning) return "warning";
        if (signal == HudMarkerSignal::NoHud) return "hud";
        if (signal == HudMarkerSignal::Mode) return "mode";
        const bool turn = turns && guiding == 1 && m.kind != Maneuver::None && m.kind != Maneuver::Other;
        if (bmw)
            return provider == 0 && !hook && turn ? "turn" : "roadbook";
        if (provider == 1 || provider == 2) {
            if (!stream) return "phone";
            return hook && turn ? "turn" : "route";
        }
        if (provider != 0 || guiding != 0 || hook) return "route";
        if (!marker) return "ready";
        return signal == HudMarkerSignal::Ready ? "position" : "gps";
    }
};

class ProjectionGuide {
public:
    explicit ProjectionGuide(bool hud, HudGuideOptions options = {}) : hud_(hud), options_(options) {}

    void configure(HudGuideOptions options) { options_ = options; }

    // Report visibility only after a renderer acknowledgement for this
    // layer. Receiving pixels or seeing another client's target is not one.
    std::string status() const
    {
        if (refused_) return "error";
        if (!client_) return "waiting";
        const auto &wait = client_->hud_wait;
        if (wait == "roadbook" || wait == "popup" || wait == "list" || wait == "occupied" ||
            wait == "unknown" || wait == "quiet")
            return wait;
        if (!wait.empty()) return "unknown";
        if (layer_state_ == "shown") return marker_ ? "position" : "turn";
        if (layer_state_ == "error" || layer_state_ == "stalled") return "error";
        if (layer_state_ == "suspended") return "occupied";
        return "waiting";
    }

    void update(const std::string &socket, int64_t now, bool live, int provider, const Maneuver &m,
                int step = -1, bool marker = false)
    {
        const bool handoff = hud_ && provider_ != provider && layer_;
        if ((marker_ && !marker && layer_) || handoff)
            resume_turns_ = now + 1500;
        if (marker_ != marker || (hud_ && provider_ != provider)) {
            close();
            refused_ = false;
        }
        provider_ = provider;
        const bool turn = hud_ ? live && provider >= 0 && provider <= 2 &&
                                 m.kind != Maneuver::None && m.kind != Maneuver::Other :
                                 guide_visible(live, provider, m);
        if (marker ? !(hud_ && live && provider == 0) : !turn) {
            close();
            refused_ = false;
            marker_ = false;
            return;
        }
        // Never reuse a clear idle slot to jump the renderer's guard at
        // route start. Close the old client before starting the new one.
        if (!marker && now < resume_turns_) return;
        marker_ = marker;
        if (refused_)
            return;
        if (!client_) {
            client_.reset(new cr::Client("waze-on-cluster", socket));
            client_->on_error = [this](const std::string &, uint32_t, const std::string &reason) {
                log_warn("guide: renderer declined image: %s", reason.c_str());
                refused_ = true;
            };
            client_->on_layer = [this](uint32_t ref, const std::string &state, const std::string &reason) {
                if (ref == layer_)
                    layer_state_ = state;
                log_info("guide: %s %s %s", hud_ ? "hud" : "panel", state.c_str(), reason.c_str());
            };
        }
        client_->poll(now);
        if (!client_->connected()) {
            // A fresh renderer must confirm its guard before layer replay.
            if (hud_ && layer_)
                close();
            return;
        }
        const bool compatible = hud_ ? hud_guide_target(client_->backend, client_->targets, client_->guards_hud())
                                     : guide_target(client_->backend, client_->targets);
        if (refused_ || !compatible) {
            if (hud_ && !compatible)
                log_info("guide: HUD unavailable or missing stock guidance guard");
            close();
            refused_ = true;
            return;
        }
        if (hud_) {
            // Use one immutable snapshot for this layer's lifetime, even
            // when only the lane row is refreshed. Revisit it on re-entry.
            if (!layer_) {
                std::string state;
                art_ = HudArt::installed("/var/opt/waze-on-cluster/current/shud030.bin",
                                         "/var/opt/shud030-art/current/shud030.bin", &state);
                if (state != art_state_) {
                    art_state_ = state;
                    log_info("hud030: art=%s", state.c_str());
                }
            }
            if (!(marker ? update_marker() : update_hud(m, step))) {
                close();
                refused_ = true;
            }
            return;
        }
        if (layer_ && shown_ == m)
            return;
        std::vector<uint8_t> pixels;
        const unsigned h = guide_pixels(m, &pixels);
        if (!layer_) {
            cr::LayerOptions lo;
            lo.target = "guide";
            lo.w = kTurnCardW;
            lo.h = h;
            lo.x = (702 - (int)lo.w) / 2;
            lo.y = (213 - (int)lo.h) / 2;
            lo.sx = lo.sy = 1.25f;
            lo.guide_hold = false;
            cr::ImageOptions io;
            io.w = lo.w;
            io.h = lo.h;
            io.fps = 5;
            layer_ = client_->image(lo, io);
        }
        if (!layer_ || !client_->pixels(layer_, {}, pixels.data(), pixels.size())) {
            client_.reset();
            refused_ = true;
            return;
        }
        shown_ = m;
    }

private:
    void close()
    {
        client_.reset();
        art_.reset();
        layer_ = lanes_ = move_ = scale_ = 0;
        step_ = -1;
        layer_state_.clear();
    }

    bool update_marker()
    {
        if (layer_) return true;
        cr::LayerOptions lo;
        lo.target = "hud";
        lo.w = kHudMarkerW;
        lo.h = kHudMarkerH;
        lo.y = kHudMarkerY;
        lo.guide_hold = false;
        cr::ImageOptions io;
        io.w = lo.w;
        io.h = lo.h;
        io.fps = 1;
        std::vector<uint8_t> pixels;
        render_hud_marker(&pixels, art_.get());
        layer_ = client_->image(lo, io);
        return layer_ && client_->pixels(layer_, {}, pixels.data(), pixels.size());
    }

    // Split in the transparent gap between the manoeuvre and the lanes.
    // The projected panel moves about its top left, the lane row stays put.
    uint32_t hud_image(bool row)
    {
        cr::LayerOptions lo;
        lo.target = "hud";
        lo.w = kHudGuideW;
        lo.h = row ? kHudGuideH - kHudGuideSplit : kHudGuideSplit;
        lo.x = row ? kHudLanesX : kHudGuideX;
        lo.y = row ? kHudLanesY : kHudGuideY;
        lo.hud_instruction = true;
        lo.guide_hold = false;
        if (!row) {
            lo.pivot = true;
            lo.px = kHudPivotX;
            lo.py = kHudPivotY;
        }
        cr::ImageOptions io;
        io.w = lo.w;
        io.h = lo.h;
        io.fps = 5;
        return client_->image(lo, io);
    }

    void enter_panel()
    {
        // Replacing a running curve starts from its last value. Start a
        // fresh pair for a new step. Leave opacity to stock yield/fade.
        if (move_)
            client_->stop(layer_, move_);
        if (scale_)
            client_->stop(layer_, scale_);
        cr::AnimationOptions a;
        a.property = "translate";
        a.keys = "0:-14,0,0 500:0,0,0";
        move_ = client_->animate(layer_, a);
        a.property = "scale";
        a.keys = "0:0.75,0.75,1 500:1,1,1";
        scale_ = client_->animate(layer_, a);
    }

    bool update_hud(const Maneuver &source, int step)
    {
        Maneuver filtered;
        if (!options_.road || !options_.lanes) {
            filtered = source;
            if (!options_.road)
                filtered.road.clear();
            if (!options_.lanes)
                filtered.lanes.clear();
        }
        const Maneuver &m = options_.road && options_.lanes ? source : filtered;
        const bool panel = !layer_ || !same_hud_panel(shown_, m);
        const bool lanes = !layer_ || m.lanes != shown_.lanes;
        const bool enter = !layer_ || (step >= 0 && step != step_);
        if (panel || lanes) {
            std::vector<uint8_t> pixels;
            render_hud_guide(m, &pixels, art_.get());
            if (pixels.size() != kHudGuideW * kHudGuideH * 4)
                return false;
            const size_t split = kHudGuideW * kHudGuideSplit * 4;
            if (!layer_)
                layer_ = hud_image(false);
            if (!layer_ || (panel && !client_->pixels(layer_, {}, pixels.data(), split)))
                return false;
            if (lanes) {
                const bool row = m.has_lanes() && std::any_of(m.lanes.begin(), m.lanes.end(),
                    [](const Lane &lane) { return lane.highlighted; });
                if (row) {
                    if (!lanes_)
                        lanes_ = hud_image(true);
                    if (!lanes_ || !client_->pixels(lanes_, {}, pixels.data() + split, pixels.size() - split))
                        return false;
                } else if (lanes_) {
                    client_->drop(lanes_);
                    lanes_ = 0;
                }
            }
            shown_ = m;
        }
        if (enter && options_.motion)
            enter_panel();
        step_ = step;
        return true;
    }

    uint32_t lanes_ = 0, move_ = 0, scale_ = 0;
    int step_ = -1;
    int provider_ = -1;
    const bool hud_;
    HudGuideOptions options_;
    std::unique_ptr<cr::Client> client_;
    Maneuver shown_;
    uint32_t layer_ = 0;
    bool refused_ = false;
    bool marker_ = false;
    int64_t resume_turns_ = -1;
    std::string layer_state_, art_state_;
    std::unique_ptr<HudArt> art_;
};

}  // namespace woc
#endif
