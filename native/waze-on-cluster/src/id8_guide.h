// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_ID8_GUIDE_H
#define WOC_ID8_GUIDE_H

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"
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

class Id8Guide {
public:
    void update(const std::string &socket, int64_t now, bool live, int provider, const Maneuver &m)
    {
        if (!guide_visible(live, provider, m)) {
            client_.reset();
            layer_ = 0;
            refused_ = false;
            return;
        }
        if (refused_)
            return;
        if (!client_) {
            client_.reset(new cr::Client("waze-on-cluster", socket));
            client_->on_error = [this](const std::string &, uint32_t, const std::string &reason) {
                log_warn("guide: renderer declined panel: %s", reason.c_str());
                refused_ = true;
            };
            client_->on_layer = [](uint32_t, const std::string &state, const std::string &reason) {
                log_info("guide: panel %s %s", state.c_str(), reason.c_str());
            };
        }
        client_->poll(now);
        if (!client_->connected())
            return;
        if (refused_ || !guide_target(client_->backend, client_->targets)) {
            client_.reset();
            refused_ = true;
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
    std::unique_ptr<cr::Client> client_;
    Maneuver shown_;
    uint32_t layer_ = 0;
    bool refused_ = false;
};

}  // namespace woc
#endif
