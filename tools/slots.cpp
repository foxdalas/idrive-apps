// Offline only. Decode recorded slot lists, never infer a display grant.
#include "../native/src/dcsm_codec.h"
#include <iostream>
#include <string>

using namespace dashboard;

static int digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

struct Mapping {
    unsigned map=0, assistance=0, matches=0, panel=0, media=0;
};

static const char *check(const std::string &hex, uint64_t scene, uint32_t tag, Mapping &seen) {
    if (!scene || hex.size() % 2 || hex.size() > 2*(4+32*1024)) return "invalid";
    Bytes bytes;
    for (size_t i=0; i<hex.size(); i+=2) {
        const int hi=digit(hex[i]), lo=digit(hex[i+1]);
        if (hi < 0 || lo < 0) return "invalid";
        bytes.push_back(static_cast<uint8_t>(hi*16+lo));
    }
    std::vector<SlotRow> rows;
    if (!decodeSlotList(bytes.data(),bytes.size(),&rows)) return "invalid";
    bool cue=false, blocked=false, conflict=false;
    for (const auto &row : rows) {
        // Preserve the reported planes even when policy vetoes the entire frame.
        // Bit 0 means foreground and bit 1 means background.
        if (row.onScreen()) {
            const unsigned plane=row.map==MapStatus::Foreground ? 1u : 2u;
            // These are candidate slot assignments from a community profile.
            // Report both independently. They do not prove optical visibility.
            if (row.slot==0x203) seen.panel |= plane;
            if (row.slot==0x200) seen.media |= plane;
            if (row.slot==0x111) seen.assistance |= plane;
            if (row.slot==0x100) seen.map |= plane;
        }
        if ((row.slot==0x103 || row.slot==0x105) && row.onScreen()) cue=true;
        if (row.slot!=0x100) continue;
        if (row.state!=SlotState::Occupied) blocked=true;
        if (!row.onScreen()) continue;
        if (row.content.scene!=scene || row.content.tag!=tag) conflict=true;
        else if (row.state==SlotState::Occupied) ++seen.matches;
    }
    if (blocked) return "blocked";
    if (conflict || seen.matches>1) return "conflict";
    if (!seen.matches) return "unconfirmed";
    return cue ? "cue-busy" : "mapped";
}

int main(int argc, char **argv) {
    const bool details=argc==2 && std::string(argv[1])=="--details";
    if (argc!=1 && !details) return 1;
    uint64_t scene;
    uint32_t tag;
    std::string hex;
    while (std::cin >> scene >> tag >> hex) {
        Mapping seen;
        const char *mapCheck=check(hex,scene,tag,seen);
        std::cout << (seen.assistance ? "assistance" : mapCheck);
        if (details) std::cout << ' ' << seen.map << ' ' << seen.assistance << ' ' << seen.matches << ' ' << mapCheck
                               << ' ' << seen.panel << ' ' << seen.media;
        std::cout << '\n';
    }
    return std::cin.eof() ? 0 : 1;
}
