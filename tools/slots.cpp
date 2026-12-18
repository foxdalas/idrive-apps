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

static const char *check(const std::string &hex, uint64_t scene, uint32_t tag) {
    if (!scene || hex.size() % 2 || hex.size() > 2*(4+32*1024)) return "invalid";
    Bytes bytes;
    for (size_t i=0; i<hex.size(); i+=2) {
        const int hi=digit(hex[i]), lo=digit(hex[i+1]);
        if (hi < 0 || lo < 0) return "invalid";
        bytes.push_back(static_cast<uint8_t>(hi*16+lo));
    }
    std::vector<SlotRow> rows;
    if (!decodeSlotList(bytes.data(),bytes.size(),&rows)) return "invalid";
    unsigned matches=0;
    bool assist=false, cue=false, blocked=false, conflict=false;
    for (const auto &row : rows) {
        if (row.slot==0x111 && row.onScreen()) assist=true;
        if ((row.slot==0x103 || row.slot==0x105) && row.onScreen()) cue=true;
        if (row.slot!=0x100) continue;
        if (row.state!=SlotState::Occupied) blocked=true;
        if (!row.onScreen()) continue;
        if (row.content.scene!=scene || row.content.tag!=tag) conflict=true;
        else ++matches;
    }
    if (assist) return "assistance";
    if (blocked) return "blocked";
    if (conflict || matches>1) return "conflict";
    if (!matches) return "unconfirmed";
    return cue ? "cue-busy" : "mapped";
}

int main() {
    uint64_t scene;
    uint32_t tag;
    std::string hex;
    while (std::cin >> scene >> tag >> hex)
        std::cout << check(hex,scene,tag) << '\n';
    return std::cin.eof() ? 0 : 1;
}
