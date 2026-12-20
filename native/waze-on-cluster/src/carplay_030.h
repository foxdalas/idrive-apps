// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_CHECK030_H
#define WOC_CHECK030_H
#include <algorithm>
#include <cstdio>

namespace woc {
// The GNU build-id note survives the normal map patch. Only match the
// inspected 030_016_002 image, never infer CarPlay's build from iDrive.
inline bool carplay_030(const char *file)
{
    static const unsigned char note[] = {
        4,0,0,0, 20,0,0,0, 3,0,0,0, 'G','N','U',0,
        0x5d,0xe6,0x21,0x56,0x57,0x5d,0x73,0x73,0x91,0xea,
        0x42,0x25,0x4e,0x77,0x8a,0x97,0xdb,0xbb,0x51,0xf8
    };
    FILE *f = std::fopen(file, "rb");
    if (!f)
        return false;
    unsigned char header[4096];
    const size_t n = std::fread(header, 1, sizeof header, f);
    std::fclose(f);
    return std::search(header, header + n, note, note + sizeof note) != header + n;
}
} // namespace woc
#endif
