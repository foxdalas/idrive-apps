// SPDX-License-Identifier: GPL-3.0-or-later
#include "hud_art.h"

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include "scene_file.h"

namespace woc {
namespace {

// SHUD030 v1, little endian. Offsets and counts are fixed by the client.
// One RGBA marker, 13 turns, 16 roundabout bearings and a flag, 5 lane
// arrows, 8 compound branches, then two CardGlyph arrays and their pixels.
constexpr size_t kTurns = 8 + kHudMarkerW * kHudMarkerH * 4;
constexpr size_t kLanes = kTurns + 30 * 52 * 52;
constexpr size_t kRoad = kLanes + 13 * 32 * 32;
constexpr size_t kTextCount = 501, kNumberCount = 14;
constexpr size_t kNumbers = kRoad + kTextCount * sizeof(CardGlyph) + 61702;
constexpr size_t kBytes = kNumbers + kNumberCount * sizeof(CardGlyph) + 1757;
static_assert(kBytes == 394479, "030 artwork layout");
const char kDigest[] = "7e0da661cf1823eba9266cd7c62b47fd9d067e1ef7337e570427d466feba8ec7";

bool read_art(int fd, std::vector<uint8_t> *out)
{
    struct stat st;
    if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size != off_t(kBytes))
        return false;
    out->resize(kBytes);
    for (size_t used = 0; used < kBytes;) {
        const ssize_t n = read(fd, out->data() + used, kBytes - used);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            return false;
        used += size_t(n);
    }
    // Pin the bytes we actually draw, even if the package is replaced or
    // removed between the read and presentation. No mapping into a live file.
    return !memcmp(out->data(), "SHUD030\1", 8) && crs::sha256_hex(out->data(), out->size()) == kDigest;
}

}  // namespace

std::unique_ptr<HudArt> HudArt::installed(const char *package, const char *addon, std::string *status)
{
    auto art = load(package, status);
    // Only ENOENT selects the older, separately installed component.
    // A bad or unreadable package always falls back to native drawing.
    if (*status != "builtin") {
        *status += " source=package";
        return art;
    }
    art = load(addon, status);
    if (*status != "builtin")
        *status += " source=addon";
    return art;
}

std::unique_ptr<HudArt> HudArt::load(const char *file, std::string *status)
{
    const int fd = open(file, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) {
        *status = errno == ENOENT ? "builtin" : "unavailable";
        return nullptr;
    }
    std::unique_ptr<HudArt> a(new HudArt);
    const bool ok = read_art(fd, &a->bytes_);
    close(fd);
    if (!ok) {
        *status = "rejected";
        return nullptr;
    }
    // Copy the two tables to aligned storage. Never interpret file bytes
    // as addresses. Font bitmaps remain in the validated snapshot.
    a->glyphs_.resize(kTextCount + kNumberCount);
    auto font = [&](size_t offset, size_t first, size_t count) {
        CardGlyph *g = a->glyphs_.data() + first;
        const uint8_t *p = a->bytes_.data() + offset;
        memcpy(g, p, count * sizeof(*g));
        return CardFont{24, 26, 7, g, count, p + count * sizeof(*g)};
    };
    a->road_ = font(kRoad, 0, kTextCount);
    a->numbers_ = font(kNumbers, kTextCount, kNumberCount);
    *status = "shud030-v1";
    return a;
}

const uint8_t *HudArt::mask(Maneuver::Kind kind) const
{
    static const Maneuver::Kind turns[] = {
        Maneuver::Straight, Maneuver::SlightLeft, Maneuver::Left, Maneuver::SharpLeft,
        Maneuver::SlightRight, Maneuver::Right, Maneuver::SharpRight, Maneuver::UTurn,
        Maneuver::UTurnRight, Maneuver::KeepLeft, Maneuver::KeepRight, Maneuver::ExitLeft, Maneuver::ExitRight};
    for (size_t i = 0; i < sizeof(turns) / sizeof(*turns); ++i)
        if (kind == turns[i])
            return bytes_.data() + kTurns + i * 52 * 52;
    return nullptr;
}

const uint8_t *HudArt::mask(int bearing) const
{
    if (bearing < 0 || bearing > 720 || bearing % 45 != 0)
        return nullptr;
    return bytes_.data() + kTurns + (13 + bearing / 45) * 52 * 52;
}

const uint8_t *HudArt::mask(Lane::Direction direction) const
{
    static const Lane::Direction lanes[] = {Lane::Straight, Lane::Left, Lane::SlightLeft, Lane::Right, Lane::SlightRight};
    for (size_t i = 0; i < sizeof(lanes) / sizeof(*lanes); ++i)
        if (direction == lanes[i])
            return bytes_.data() + kLanes + i * 32 * 32;
    return nullptr;
}

const uint8_t *HudArt::mask(unsigned branch) const
{
    if (branch < 800 || branch > 807)
        return nullptr;
    return bytes_.data() + kLanes + (5 + branch - 800) * 32 * 32;
}

}  // namespace woc
