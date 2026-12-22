// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_HUD_SOURCES_H
#define WOC_HUD_SOURCES_H

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace woc {

// Read-only 030.016.002 signals. Layouts from SWFL 5675
// someip-interfaces.json. The position marker only needs a valid fix
// and the HUD selection. No sensor values are sent to the renderer.
// CommonAPI navigation uses big-endian words and byte lengths for arrays.
// Unlike navigation, KombiIF explicitly specifies one-byte enums.
struct HudSources {
    static uint32_t word(const uint8_t *p)
    {
        return uint32_t(p[0]) << 24 | uint32_t(p[1]) << 16 | uint32_t(p[2]) << 8 | p[3];
    }
    static float real(const uint8_t *p)
    {
        uint32_t bits = word(p);
        float value;
        static_assert(sizeof value == sizeof bits, "float32");
        std::memcpy(&value, &bits, sizeof value);
        return value;
    }
    static double decimal(const uint8_t *p)
    {
        uint64_t bits = uint64_t(word(p)) << 32 | word(p + 4);
        double value;
        static_assert(sizeof value == sizeof bits, "float64");
        std::memcpy(&value, &bits, sizeof value);
        return value;
    }

    // Only the fix quality is retained. Never log location, heading or time.
    static int fix(const uint8_t *p, size_t n)
    {
        // 030 RawGNSSPositionData: fix 4, date 5, time 4 (including
        // ClockTimeMinutes), heading 8, validity flags 2, lon/lat 16,
        // height Distance 20 (unit 4 and two doubles). No trailing fields.
        if (!p || n != 59 || word(p) > 3 || p[4] > 1 || p[9] > 1 || p[21] > 1 || p[22] > 1 ||
            word(p + 39) > 6)
            return -1;
        if (word(p) < 2 || !p[21])
            return 0;
        const double lon = decimal(p + 23), lat = decimal(p + 31);
        return std::abs(lon) <= 180 && std::abs(lat) <= 90 ? int(word(p)) : -1;
    }

    struct Scene {
        unsigned display, maneuver, acc, objects, lanes, available, following;
    };
    static bool scene(const uint8_t *p, size_t n, Scene *out, const char **failure = nullptr)
    {
        if (failure)
            *failure = nullptr;
        auto reject = [failure](const char *field) {
            if (failure)
                *failure = field;
            return false;
        };
        // Timestamp, display state, ego, ACC, LSA, hands-off, five lights.
        if (!p || !out || n < 89)
            return reject("header");
        if (word(p + 4) >= 1000000000)
            return reject("timestamp");
        if (word(p + 8) > 2)
            return reject("display");
        if (word(p + 24) > 4 || word(p + 28) > 4 || word(p + 40) > 4 ||
            word(p + 44) > 4 || word(p + 48) > 4 || word(p + 56) > 4 || word(p + 68) > 2)
            return reject("assist-state");
        for (size_t i = 72; i < 77; ++i)
            if (p[i] > 1)
                return reject("lights");

        const size_t objects = word(p + 77);
        if (objects > n - 89 || objects % 40 || objects / 40 > 256)
            return reject("objects-size");
        const size_t lanes = word(p + 81 + objects);
        if (lanes > n - 89 - objects || lanes % 13 || lanes / 13 > 32)
            return reject("lanes-size");
        // Extension records are opaque. The envelope must end at the last byte.
        if (word(p + 85 + objects + lanes) != n - 89 - objects - lanes)
            return reject("extensions-size");
        Scene s{word(p + 8), word(p + 44), word(p + 24), unsigned(objects / 40), unsigned(lanes / 13), 0, 0};
        for (size_t i = 81; i < 81 + objects; i += 40) {
            if (word(p + i + 36) > 2 || !std::isfinite(real(p + i + 12)) || !std::isfinite(real(p + i + 16)))
                return reject("object");
            s.following += word(p + i + 36) == 1;
        }
        for (size_t i = 85 + objects; i < 85 + objects + lanes; i += 13) {
            if (p[i + 4] > 1 || (p[i + 4] && (!std::isfinite(real(p + i + 5)) ||
                !std::isfinite(real(p + i + 9)) || real(p + i + 9) <= 0)))
                return reject("lane");
            s.available += p[i + 4];
        }
        *out = s;
        return true;
    }
};

// 030 RequestWarnBrakeCoordinatorDisplayWrapper. The coordinator,
// not the navigation client, decides which warning to show. A corrupt
// or unavailable value cannot clear a previously observed warning.
struct HudWarning {
    bool active = false;
    int symbol = -1;

    bool update(const uint8_t *p, size_t n)
    {
        // 030 uses a packed eight-byte event (0xb50e/0x8041).
        // CRC8, alive:4 + CHL:4, requestDisplaySymbol:8, attribute:4,
        // dummy:32, dummy2:4. Only the byte-aligned symbol is relevant.
        // Never mistake the attribute or padding for a clear.
        symbol = p && n == 8 && p[2] <= 18 ? p[2] : -1;
        if (symbol >= 0)
            active = symbol != 0;
        return symbol >= 0;
    }

    const char *name() const
    {
        if (symbol < 0) return "unknown";
        if (!symbol) return "clear";
        if (symbol <= 8) return "person";
        if (symbol <= 10) return "animal";
        if (symbol == 11) return "vehicle";
        if (symbol == 12) return "object";
        if (symbol <= 14) return "crossing";
        if (symbol == 15) return "yield";
        if (symbol == 16) return "stop";
        return symbol == 17 ? "signal" : "no-entry";
    }
};

// FASuS.statusRequestEMS (030 RequestEMSWrapper). Byte 2 requests
// a display. Neither the separate call request nor its timer identifies
// the eight G65 stages. Do not infer a warning icon or severity from them.
struct HudEmergency {
    bool active = false;
    int display = -1;

    bool update(const uint8_t *p, size_t n)
    {
        display = p && n == 7 && p[2] <= 2 ? p[2] : -1;
        if (display >= 0)
            active = display != 0;
        return display >= 0;
    }

    const char *name() const
    {
        if (display < 0) return "unknown";
        return !display ? "clear" : display == 1 ? "initial" : "countdown";
    }
};

struct HudAlerts {
    HudWarning warning;
    HudEmergency emergency;
    bool blocked() const { return warning.active || emergency.active; }
    void disconnected()
    {
        warning.update(nullptr, 0);
        emergency.update(nullptr, 0);
    }
};

// GNSS is periodic (~1 Hz on 030). HUD selection is sent on change,
// including at subscription. Invalidate on service loss or an unknown mode.
struct HudMarkerSignal {
    enum State { NoHud, Mode, NoFix, Ready };
    bool ready = false, normal = false;
    int64_t fixed_at = -1;

    void selection(const uint8_t *p, size_t n)
    {
        ready = p && n == 12 && p[0] == 2 && p[3] <= 7 && p[11] <= 7;
        // The sport shift lights use the same upper area. A configured
        // conditional sport view can activate without another selection.
        normal = ready && (p[3] == 1 || p[3] == 2) && !p[5] && p[10] <= 1 && p[11] <= 3;
    }

    void fix(int quality, int64_t now)
    {
        fixed_at = quality == 2 || quality == 3 ? now : -1;
    }

    State state(int64_t now) const
    {
        if (!ready) return NoHud;
        if (!normal) return Mode;
        if (fixed_at < 0 || now < fixed_at || now - fixed_at >= 2500) return NoFix;
        return Ready;
    }
};
}  // namespace woc
#endif
