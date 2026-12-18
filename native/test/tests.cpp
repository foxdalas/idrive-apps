#include <cstdio>
#include <string>

#include "../src/dcsm_codec.h"
#include "../src/rtp_h264.h"
#include "../src/view_policy.h"

using namespace dashboard;

static int failures = 0;
static void check(const char *name, bool ok) {
    std::printf("%s %s\n", ok ? "ok  " : "FAIL", name);
    if (!ok) ++failures;
}

static void codec() {
    const Bytes m = encodeMapRequest(0x0102030405060708ull, {0x1122, 7}, 3, 0x100);
    const Bytes want = {1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0x11, 0x22, 0, 0, 0, 7, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 1, 0};
    check("map request bytes", m == want);
    check("content request and heartbeat are 20 bytes",
          encodeContentRequest(1, {2, 3}).size() == 20 && encodeHeartbeat(1, 2, 3).size() == 20);

    Bytes list = {0, 0, 0, 32, 0, 0, 0, 0, 0, 0, 1, 0x11, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 3, 0x60,
                  0, 0, 0, 0,  0, 0, 0, 0, 0, 0, 0, 1};
    std::vector<SlotRow> rows;
    check("slot list", decodeSlotList(list.data(), list.size(), &rows) && rows.size() == 1 && rows[0].slot == 0x111 &&
                           rows[0].content.scene == 0x1000360 && rows[0].onScreen());
    bool refused = true;
    for (size_t n = 0; n < list.size(); ++n) refused = refused && !decodeSlotList(list.data(), n, &rows) && rows.empty();
    check("every truncated slot list is refused", refused);
    list.back() = 9;
    check("an unknown map status is refused", !decodeSlotList(list.data(), list.size(), &rows) && rows.empty());
}

static Bytes rtp(uint16_t seq, uint32_t ts, bool marker, const Bytes &payload) {
    Bytes p = {0x80, uint8_t(marker ? 0xe0 : 0x60), uint8_t(seq >> 8), uint8_t(seq), uint8_t(ts >> 24), uint8_t(ts >> 16),
               uint8_t(ts >> 8), uint8_t(ts), 0, 0, 0, 1};
    p.insert(p.end(), payload.begin(), payload.end());
    return p;
}

static void video() {
    std::vector<RtpH264::AccessUnit> out;
    RtpH264 rx([&](const RtpH264::AccessUnit &u) { out.push_back(u); });
    auto send = [&](const Bytes &b) { rx.push(b.data(), b.size()); };

    send(rtp(65534, 1, false, {24, 0, 2, 0x67, 0xaa, 0, 2, 0x68, 0xbb}));
    send(rtp(65535, 1, false, {0x7c, 0x85, 1, 2}));
    send(rtp(0, 1, true, {0x7c, 0x45, 3}));
    const Bytes want = {0, 0, 0, 1, 0x67, 0xaa, 0, 0, 0, 1, 0x68, 0xbb, 0, 0, 0, 1, 0x65, 1, 2, 3};
    check("parameter sets and a fragmented keyframe, across the sequence wrap",
          out.size() == 1 && out[0].annexB == want && out[0].keyframe && out[0].restart);
    send(rtp(0, 1, true, {0x41, 9}));
    check("a repeated packet is ignored", out.size() == 1 && rx.lostPackets() == 0);

    out.clear();
    send(rtp(1, 2, false, {0x5c, 0x81, 1}));
    send(rtp(3, 2, true, {0x5c, 0x41, 3}));
    check("a frame with a lost fragment is dropped", out.empty() && rx.damagedFrames() == 1 && rx.lostPackets() == 1);
    send(rtp(4, 3, true, {0x41, 7}));
    check("the next whole frame passes", out.size() == 1 && !out[0].keyframe);

    out.clear();
    send(rtp(5, 4, false, {0x41, 1}));
    send(rtp(6, 5, true, {0x41, 2}));
    check("a new timestamp ends a frame without its marker", out.size() == 2);

    out.clear();
    for (const Bytes &b : {Bytes{}, Bytes{0x80}, Bytes(12, 0x80), Bytes(13, 0xff), rtp(7, 6, true, {24, 0xff, 0xff, 1})})
        rx.push(b.data(), b.size());
    uint16_t seq = 8;
    for (const Bytes &b : {Bytes{24,0,2,0x65,1,0,0}, Bytes{24,0,2,0x65,1,0,3},
                           Bytes{24,0,1,24}, Bytes{0xe5,1}, Bytes{0x7c,0xc5,1}, Bytes{0x7c,0x98,1}})
        send(rtp(seq++, 17, true, b));
    for (const Bytes &end : {Bytes{0x5c,0x45,2}, Bytes{0x7c,0x41,2}}) {
        send(rtp(seq++, 19, false, {0x7c,0x85,1}));
        send(rtp(seq++, 19, true, end));
    }
    check("malformed packets give no frame", out.empty());
    send(rtp(seq++, 20, false, {0x7c,0x85}));
    send(rtp(seq++, 20, true, {0x7c,0x45,3}));
    check("empty FU payload is allowed, bare IDR cannot restart",
          out.size() == 1 && out[0].keyframe && !out[0].restart);
}

static void policy() {
    bool safe = true, map = false;
    for (int bits = 0; bits < 32; ++bits)
        for (AssistMode mode : {AssistMode::Stock, AssistMode::Dim, AssistMode::Full}) {
            CarState c;
            c.mapLive = bits & 1; c.phoneGuiding = bits & 2; c.bmwGuiding = bits & 4;
            c.assistView = bits & 8; c.slotLocked = bits & 16;
            const View v = chooseView(c, mode);
            if (v.map && (c.slotLocked || c.bmwGuiding || !c.mapLive)) safe = false;
            if (v.map && c.assistView && mode == AssistMode::Stock) safe = false;
            if (v.turnCard && (!v.map || c.assistView)) safe = false;
            if (v.dim > 0 && !(v.map && c.assistView && mode == AssistMode::Dim)) safe = false;
            map = map || v.map;
        }
    check("all 96 states: BMW's content wins, the card never covers cruise control", safe && map);
}

int main() {
    codec();
    video();
    policy();
    return failures ? 1 : 0;
}
