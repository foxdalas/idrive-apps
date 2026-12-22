// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_LANE_GUIDANCE_H
#define WOC_LANE_GUIDANCE_H

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#include "turn_card.h"

namespace woc {

struct GuidanceProfile {
    uint16_t provider = 0, destination = 0, lanes = 0;
    int order = 0;
};

inline bool lane_profile(const std::string &text, GuidanceProfile *out)
{
    size_t i = text.find(':');
    if (i == std::string::npos)
        return false;
    const auto mode = text.substr(0, i++);
    if (mode != "observe" && mode != "ltr" && mode != "rtl" && mode != "checked" && mode != "single")
        return false;
    GuidanceProfile p;
    p.order = mode == "ltr" ? 1 : mode == "rtl" ? -1 : mode == "checked" ? 2 : mode == "single" ? 3 : 0;
    for (auto v : {&p.provider, &p.destination, &p.lanes}) {
        if (i == text.size() || text[i] < '1' || text[i] > '9')
            return false;
        while (i < text.size() && text[i] >= '0' && text[i] <= '9') {
            *v = *v * 10 + text[i++] - '0';
            if (*v > 255)
                return false;
        }
        if (v != &p.lanes && (i == text.size() || text[i++] != ','))
            return false;
    }
    if (i != text.size() || p.lanes == 2 || p.lanes == p.provider || p.lanes == p.destination ||
        !((p.provider == 21 && p.destination == 5) || (p.provider == 23 && p.destination == 7 && p.lanes == 21)))
        return false;
    *out = p;
    return true;
}

// A SOME/IP array has one byte count for all rows, then one car
// position. Do not treat the second row as part of the first row.
struct LaneRows {
    std::vector<Lane> current, next;
    uint64_t id = 0;
    bool ordered = false;
    double gap = 0;
    unsigned muted = 0;  // lanes with NONE and only otherDirections on 030
};

// Only the checked direction enums and highlights, in wire order. A
// comma separates lanes, '+' joins arrows on one stem and '*' marks
// the direction to follow. Omit event IDs, positions and distances.
inline std::string lane_marks(const std::vector<Lane> &row)
{
    if (row.empty() || row.size() > kMaxLaneCount)
        return "-";
    std::string out;
    for (const Lane &lane : row) {
        if (!out.empty())
            out += ',';
        if (lane.highlighted)
            out += '*';
        out += char('0' + lane.direction);
        for (auto d : lane.alternatives) {
            out += '+';
            out += char('0' + d);
        }
    }
    return out;
}

inline LaneRows lane_rows(const uint8_t *p, size_t n, bool single, const char **failure = nullptr)
{
    if (failure)
        *failure = nullptr;
    auto reject = [failure](const char *field) {
        if (failure)
            *failure = field;
        return LaneRows{};
    };
    if (!p || n < 49 || n > 1024)
        return reject("payload-size");
    size_t pos = 0;
    auto read = [&](size_t bytes) -> uint32_t {
        if (bytes > n - pos) {
            pos = n;
            return UINT32_MAX;
        }
        uint32_t v = 0;
        while (bytes--)
            v = (v << 8) | p[pos++];
        return v;
    };
    if (read(4) != n - 5)
        return reject("array-size");
    LaneRows result;
    uint64_t first_remaining = 0;
    uint32_t first_position = 0;
    for (unsigned index = 0; index < 2; ++index) {
        if (pos >= n || n - pos < 49)
            return reject("row-size");
        // GuidanceEvent: uid, distanceToDestination, unreliable, SourceId
        // (a union with a length, tag and value). GuidanceRangedEvent adds length.
        const uint64_t high = read(4);
        const uint64_t id = (high << 32) | read(4);
        // Nonnegative, finite big-endian doubles sort by their bit pattern.
        const uint64_t hi = read(4);
        const uint64_t remaining = (hi << 32) | read(4);
        if (pos >= n || read(1) != 0)
            return reject("unreliable");
        if (read(4) != 8 || read(4) != 1 || n - pos < 20)
            return reject("source-id");
        pos += 16;
        const uint32_t bytes = read(4);
        if (!bytes || bytes > n - pos)
            return reject("lane-array");
        const size_t end = pos + bytes;
        std::vector<Lane> lanes;
        bool any = false;
        while (pos < end) {
            if (lanes.size() >= kMaxLaneCount)
                return reject("lane-count");
            if (end - pos < 8)
                return reject("lane-boundary");
            const uint32_t follow = read(4);
            uint32_t others = read(4);
            // 030 CarPlay leaves directionToFollow at NONE on an
            // unselected lane. All its arrows are in otherDirections,
            // and directionsToFollow is empty. Retain the first actual
            // arrow as the drawing stem only. It must stay muted.
            const bool muted = !single && !follow;
            uint32_t d = follow;
            if (muted) {
                if (!others || others > 12 || others % 4 || others > end - pos)
                    return reject("muted-branches");
                d = read(4);
                others -= 4;
                ++result.muted;
            }
            if (d < Lane::Straight || d > Lane::UTurnLeft)
                return reject(muted ? "muted-direction" : "direction");
            Lane lane{static_cast<Lane::Direction>(d), false};
            // A shared arrow can fork once per side. Two branches on
            // the same side or a U-turn would overlap in a small cell.
            auto arm = [single](uint32_t v) -> unsigned {
                if (v == Lane::Straight) return 1;
                if (v == Lane::Left || (!single && v == Lane::SlightLeft)) return 2;
                if (v == Lane::Right || (!single && v == Lane::SlightRight)) return 4;
                return 0;
            };
            unsigned used = arm(d);
            if (others % 4 || others > 8 || (others && !used))
                return reject("branches");
            for (uint32_t j = 0; j < others; j += 4) {
                const uint32_t branch = read(4);
                const unsigned side = arm(branch);
                if (!side || (used & side))
                    return reject("branch");
                used |= side;
                lane.alternatives.push_back(static_cast<Lane::Direction>(branch));
            }
            const uint32_t highlight = read(1);
            if (highlight > 1 || (muted && highlight))
                return reject("highlight");
            if (read(4) != 0)
                return reject("additional-lane-info");
            if (!single && read(4) != (muted ? 0u : 4u))
                return reject("directions-count");
            if (!single && !muted && read(4) != d)
                return reject("selected-direction");
            lane.highlighted = highlight == 1;
            lanes.push_back(lane);
            any = any || highlight;
        }
        if (pos != end)
            return reject("lane-boundary");
        if (lanes.size() < 2)
            return reject("lane-count");
        if (!any)
            return reject("no-highlight");
        const uint32_t markers = read(4);
        if (markers % 4 || markers / 4 > lanes.size() + 1)
            return reject("marker-count");
        for (unsigned i = 0; i < markers; i += 4) {
            const uint32_t marker = read(4);
            if (marker != 1 && marker != 2)
                return reject("marker");
        }
        if (n - pos < 3)
            return reject("row-tail");
        const auto position = read(1);
        read(1);  // bargraphProgress
        if (!index) {
            result.current = lanes;
            result.id = id;
            first_remaining = remaining;
            first_position = position;
        } else {
            result.next = lanes;
            // Do not mistake a lane change within one junction for
            // another turn. Unverified position indices never select lanes.
            result.ordered = id && result.id && id != result.id &&
                             first_remaining < 0x7ff0000000000000ULL && first_remaining > remaining &&
                             first_position < result.current.size() && first_position == p[n - 1];
            if (result.ordered) {
                double a, b;
                static_assert(sizeof(a) == sizeof(remaining), "Guidance distances use binary64");
                std::memcpy(&a, &first_remaining, sizeof(a));
                std::memcpy(&b, &remaining, sizeof(b));
                result.gap = a - b;
            }
        }
        if (n - pos == 1)
            return result;
    }
    return reject("extra-rows");  // extra rows or malformed tail
}

inline std::vector<Lane> lane_row(const uint8_t *p, size_t n, bool single = false, uint64_t *event = nullptr)
{
    const auto rows = lane_rows(p, n, single);
    if (!rows.next.empty())
        return {};
    if (event)
        *event = rows.id;
    return rows.current;
}

// BMW lane events and phone turns arrive independently. Retire the last
// event on a turn boundary. With no UID, suppress identical rows only
// for the remainder of their original five-second lifetime.
class LaneHistory {
public:
    void retire()
    {
        if (!current_.row.empty()) {
            previous_ = current_;
            current_ = {};
            visible_ = false;
            last_ = "retired";
        }
    }
    bool update(const std::vector<Lane> &row, int64_t now, uint64_t id, bool valid, bool bound = false)
    {
        if (!previous_.row.empty() &&
            (id ? previous_.id == id : now < previous_.until && previous_.row == row)) {
            last_ = "duplicate-retired";
            return false;
        }
        // An empty notification hides the row without ending the turn.
        last_ = row.empty() ? "empty-or-unsupported" : valid ? "accepted" : "no-matching-turn";
        visible_ = valid;
        bound_ = valid && bound;
        if (valid)
            current_ = {row, id, now + 5000};
        return true;
    }
    const char *reason(int64_t now) const
    {
        return visible_ && !bound_ && now >= current_.until ? "expired" : last_;
    }
    const std::vector<Lane> &get(int64_t now) const
    {
        static const std::vector<Lane> empty;
        return visible_ && (bound_ || now < current_.until) ? current_.row : empty;
    }
private:
    struct Event {
        std::vector<Lane> row;
        uint64_t id = 0;
        int64_t until = 0;
    } current_, previous_;
    bool visible_ = false, bound_ = false;
    const char *last_ = "none";
};

// Preview only. Do not reverse a row by guessing from the turn.
// Accept conventional left-to-right branch layouts with a distinct
// progression. For identical markings only symmetric highlights are safe.
inline bool conventional_row(const std::vector<Lane> &row)
{
    auto rank = [](Lane::Direction d) {
        return d == Lane::UTurnLeft ? -4 : d == Lane::HardLeft ? -3 :
               d == Lane::Left ? -2 : d == Lane::SlightLeft ? -1 :
               d == Lane::Right ? 2 : d == Lane::SlightRight ? 1 :
               d == Lane::HardRight ? 3 : d == Lane::UTurnRight ? 4 : 0;
    };
    int last_min = -5, last_max = -5;
    bool distinct = false;
    for (size_t i = 0; i < row.size(); ++i) {
        int low = rank(row[i].direction), high = low;
        for (auto d : row[i].alternatives) {
            low = std::min(low, rank(d));
            high = std::max(high, rank(d));
        }
        if (low < last_min || high < last_max)
            return false;
        if (i && (low != last_min || high != last_max))
            distinct = true;
        last_min = low;
        last_max = high;
    }
    return distinct || std::equal(row.begin(), row.end(), row.rbegin());
}

/* A lane notification describes the current junction, not a future turn.
 * Never infer a recommendation from an angle or the car's lane index. */
inline bool lanes_match(Maneuver::Kind kind, const std::vector<Lane> &lanes, bool current030 = false)
{
    // At a roundabout the lane arrows describe the approach. They can
    // change before the exit, even with no change to the phone's exit angle.
    // Only the confirmed, current 030 row is bound to this manoeuvre.
    if (kind == Maneuver::Roundabout && (!current030 || !conventional_row(lanes)))
        return false;
    bool highlighted = false;
    for (const Lane &l : lanes) {
        if (!l.highlighted)
            continue;
        highlighted = true;
        switch (kind) {
        case Maneuver::Roundabout:
            if (l.direction < Lane::Straight || l.direction > Lane::HardRight) return false;
            break;
        case Maneuver::Straight:
            if (l.direction != Lane::Straight) return false;
            break;
        case Maneuver::Left:
        case Maneuver::SharpLeft:
        case Maneuver::SlightLeft:
        case Maneuver::KeepLeft:
        case Maneuver::ExitLeft:
            if (l.direction != Lane::Left && l.direction != Lane::SlightLeft && l.direction != Lane::HardLeft) return false;
            break;
        case Maneuver::Right:
        case Maneuver::SharpRight:
        case Maneuver::SlightRight:
        case Maneuver::KeepRight:
        case Maneuver::ExitRight:
            if (l.direction != Lane::Right && l.direction != Lane::SlightRight && l.direction != Lane::HardRight) return false;
            break;
        case Maneuver::UTurn:
            if (l.direction != Lane::UTurnLeft) return false;
            break;
        case Maneuver::UTurnRight:
            if (l.direction != Lane::UTurnRight) return false;
            break;
        default: return false;
        }
    }
    return highlighted && lanes.size() >= 2 && lanes.size() <= kMaxLaneCount;
}

}  // namespace woc
#endif
