// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_HUD_EVENTS_H
#define WOC_HUD_EVENTS_H

#include "hud_sources.h"

namespace woc {

// Diagnostic only. Do not retain text, identifiers, positions or distances.
// All offsets and variant numbers are hypotheses for SWFL 5675 (030).
struct HudEvents {
    unsigned views = 0, events = 0, bad = 0, nil = 0, links = 0, valid = 0, other = 0;
    unsigned kinds[23]{};
    static uint32_t word(const uint8_t *p) { return HudSources::word(p); }

    static bool point(const uint8_t *p)
    {
        const double x = HudSources::decimal(p + 2), y = HudSources::decimal(p + 10);
        return p[0] == 1 && p[1] <= 1 && std::abs(x) <= 180 && std::abs(y) <= 90;
    }

    // DestinationInfo with waypointId or chargingManeuverRefId.
    static int destination(const uint8_t *p, size_t n)
    {
        if (!p || n < 118)
            return -1;
        const size_t len = word(p + 26);
        if (len < 4 || len > n - 114 || std::memcmp(p + 30, "\xef\xbb\xbf", 3) || p[29 + len])
            return -1;
        const uint8_t *pos = p + 50 + len;
        const uint8_t *id = pos + 43;
        if (pos[0] > 1 || pos[1] > 1 || pos[38] > 1 || p[n - 1] > 1 ||
            !((n - len == 114 && word(id) == 4 && word(id + 4) == 1) ||
              (n - len == 120 && word(id) == 10 && word(id + 4) == 2)))
            return -1;
        return !pos[0] ? 0 : point(pos) ? 1 : -1;
    }

    // Intersection and Branch end in ManeuverGeometry after OptionalRoadLinks.
    // Roundabout ends in OptionalRoadLinks. Inspect the union from the end
    // so variable length descriptions and traffic segments cannot shift it.
    void event(uint32_t tag, const uint8_t *p, size_t n)
    {
        ++events;
        ++kinds[tag <= 22 ? tag : 0];
        if (tag != 2 && tag != 4 && tag != 5)
            return;
        const size_t tail = tag == 5 ? 0 : 4;
        if (n < tail + 12) {
            ++other;
            return;
        }
        const uint8_t *end = p + n - tail;
        // Two 14-byte descriptors and five 38-byte WGS84 positions.
        if (n >= tail + 226 && word(end - 226) == 218 && word(end - 222) == 2) {
            ++links;
            const auto data = end - 218;
            if (point(data + 14) && point(data + 52) && point(data + 104) &&
                point(data + 142) && point(data + 180))
                ++valid;
        } else if (word(end - 12) == 4 && word(end - 8) == 1 && !word(end - 4))
            ++nil;
        else
            ++other;
    }

    // ViewsUpdate is a byte-counted map followed by four doubles.
    static bool parse(const uint8_t *p, size_t n, HudEvents *out)
    {
        if (!p || n < 36 || n > 1048576 || word(p) != n - 36)
            return false;
        HudEvents result;
        size_t q = 4;
        const size_t end = n - 32;
        while (q < end) {
            if (end - q < 25 || ++result.views > 256)
                return false;
            const size_t len = word(p + q);
            q += 4;
            if (len < 4 || len > end - q - 17 || std::memcmp(p + q, "\xef\xbb\xbf", 3) || p[q + len - 1])
                return false;
            q += len + 13;
            const size_t size = word(p + q);
            q += 4;
            if (size > end - q)
                return false;
            const size_t stop = q + size;
            while (q < stop) {
                if (stop - q < 8 || result.events >= 4096)
                    return false;
                const size_t bytes = word(p + q);
                const auto tag = word(p + q + 4);
                q += 8;
                if (bytes > stop - q)
                    return false;
                result.event(tag, p + q, bytes);
                q += bytes;
            }
        }
        *out = result;
        return true;
    }

    void add(const HudEvents &v)
    {
        views += v.views;
        events += v.events;
        bad += v.bad;
        nil += v.nil;
        links += v.links;
        valid += v.valid;
        other += v.other;
        for (unsigned i = 0; i < 23; ++i)
            kinds[i] += v.kinds[i];
    }
};
}  // namespace woc
#endif
