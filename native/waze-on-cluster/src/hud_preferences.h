// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WOC_HUD_PREFERENCES_H
#define WOC_HUD_PREFERENCES_H

#include <fcntl.h>
#include <unistd.h>
#include <fstream>
#include <string>
#include "log.h"

namespace woc {

// Shared across drivers, like the turn card. A disabled firmware gate
// cannot be overridden by saved preferences or control commands.
class HudPreferences {
public:
    enum { Guide = 1, Road = 2, Lanes = 4, Motion = 8, Marker = 16 };
    HudPreferences(bool supported, const std::string &path, bool road, bool lanes, bool motion, bool marker = false)
        : supported_(supported), marker_(supported && marker), path_(path), mask_(Guide | (road ? Road : 0) |
                                                      (lanes ? Lanes : 0) | (motion ? Motion : 0))
    {
        if (!supported_) return;
        // The extra switch defaults off. Keep the four-bit file readable
        // by previous app versions, including when downgrading.
        std::ifstream extra(path_ + ".marker");
        std::string value;
        const unsigned saved = marker_ && std::getline(extra, value) && value == "1" && extra.peek() == EOF ? Marker : 0;
        mask_ |= saved;
        std::ifstream in(path_);
        if (std::getline(in, value)) {
            for (unsigned i = 0; i < 16; ++i)
                if (value == std::to_string(i) && in.peek() == EOF) {
                    mask_ = i | saved;
                    return;
                }
            mask_ = 0;
            log_warn("hud030: invalid saved options, projection off");
        }
    }

    bool enabled(unsigned flag) const { return supported_ && (mask_ & flag); }
    std::string status() const
    {
        if (!supported_) return "";
        std::string result = ",\"hud_options_030\":" + std::to_string(mask_ & 15);
        if (marker_)
            result += enabled(Marker) ? ",\"hud_marker_030\":1" : ",\"hud_marker_030\":0";
        return result;
    }

    bool set(const std::string &key, const std::string &on)
    {
        unsigned bit = key == "guide" ? Guide : key == "road" ? Road :
                       key == "lanes" ? Lanes : key == "motion" ? Motion :
                       key == "marker" && marker_ ? Marker : 0;
        if (!supported_ || !bit || (on != "0" && on != "1")) return false;
        const unsigned next = on == "1" ? mask_ | bit : mask_ & ~bit;
        if (next == mask_) return true;
        mask_ = next;
        const std::string dest = bit == Marker ? path_ + ".marker" : path_;
        const std::string tmp = dest + ".tmp", data = (bit == Marker ? on : std::to_string(mask_ & 15)) + "\n";
        const int fd = open(tmp.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0644);
        const bool ok = fd >= 0 && write(fd, data.data(), data.size()) == (ssize_t)data.size() && fsync(fd) == 0;
        if (fd >= 0) close(fd);
        if (!ok || rename(tmp.c_str(), dest.c_str()) != 0) {
            unlink(tmp.c_str());
            log_warn("hud030: options apply until restart only");
        }
        log_info("hud030: %s=%s", key.c_str(), on.c_str());
        return true;
    }

private:
    bool supported_, marker_;
    std::string path_;
    unsigned mask_;
};
}  // namespace woc
#endif
