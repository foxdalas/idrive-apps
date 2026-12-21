// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_HUD_ART_H
#define WOC_HUD_ART_H

#include <memory>
#include <string>
#include <vector>

#include "card_font.h"
#include "turn_card.h"

namespace woc {

// Validated artwork for the 030 projection. Owned by one
// projection at a time. Never supplies input values, layers or geometry.
class HudArt {
public:
    static std::unique_ptr<HudArt> installed(const char *package, const char *addon, std::string *status);
    static std::unique_ptr<HudArt> load(const char *file, std::string *status);
    HudArt(const HudArt &) = delete;
    HudArt &operator=(const HudArt &) = delete;

    const uint8_t *marker() const { return bytes_.data() + 8; }
    const uint8_t *mask(Maneuver::Kind kind) const;
    const uint8_t *mask(Lane::Direction direction) const;
    const uint8_t *mask(int bearing) const;
    const uint8_t *mask(unsigned branch) const;
    const CardFont &road() const { return road_; }
    const CardFont &numbers() const { return numbers_; }

private:
    HudArt() = default;
    std::vector<uint8_t> bytes_;
    std::vector<CardGlyph> glyphs_;
    CardFont road_{}, numbers_{};
};

}  // namespace woc

#endif
