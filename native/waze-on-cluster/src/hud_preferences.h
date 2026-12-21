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
    enum { Guide = 1, Road = 2, Lanes = 4, Motion = 8 };
    HudPreferences(bool supported, const std::string &path, bool road, bool lanes, bool motion)
        : supported_(supported), path_(path), mask_(Guide | (road ? Road : 0) |
                                                      (lanes ? Lanes : 0) | (motion ? Motion : 0))
    {
        if (!supported_) return;
        std::ifstream in(path_);
        std::string value;
        if (std::getline(in, value)) {
            for (unsigned i = 0; i < 16; ++i)
                if (value == std::to_string(i) && in.peek() == EOF) {
                    mask_ = i;
                    return;
                }
            mask_ = 0;
            log_warn("hud030: invalid saved options, projection off");
        }
    }

    bool enabled(unsigned flag) const { return supported_ && (mask_ & flag); }
    std::string status() const
    {
        return supported_ ? ",\"hud_options_030\":" + std::to_string(mask_) : "";
    }

    bool set(const std::string &key, const std::string &on)
    {
        unsigned bit = key == "guide" ? Guide : key == "road" ? Road :
                       key == "lanes" ? Lanes : key == "motion" ? Motion : 0;
        if (!supported_ || !bit || (on != "0" && on != "1")) return false;
        const unsigned next = on == "1" ? mask_ | bit : mask_ & ~bit;
        if (next == mask_) return true;
        mask_ = next;
        const std::string tmp = path_ + ".tmp", data = std::to_string(mask_) + "\n";
        const int fd = open(tmp.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0644);
        const bool ok = fd >= 0 && write(fd, data.data(), data.size()) == (ssize_t)data.size() && fsync(fd) == 0;
        if (fd >= 0) close(fd);
        if (!ok || rename(tmp.c_str(), path_.c_str()) != 0) {
            unlink(tmp.c_str());
            log_warn("hud030: options apply until restart only");
        }
        log_info("hud030: %s=%s", key.c_str(), on.c_str());
        return true;
    }

private:
    bool supported_;
    std::string path_;
    unsigned mask_;
};
}  // namespace woc
#endif
