#include <cstdio>
#include <string>

#include "../src/dcsm_codec.h"
#include "../src/rtp_h264.h"
#include "../src/view_policy.h"
#include "../src/presentation.h"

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
    check("null output is refused", !decodeSlotList(list.data(),list.size(),nullptr));
    SlotRow empty{1, SlotState::Available, {0, 0}, 0, MapStatus::Background};
    check("no content in an available slot", !empty.onScreen());
    empty.state = SlotState::Occupied;
    check("no scene in an occupied slot", !empty.onScreen());
    empty.state = SlotState::Available;
    empty.content.scene = 1;
    check("nonzero background content may be visible in an available slot", empty.onScreen());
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

static void sources() {
    unsigned count = 0;
    RtpH264 receiver([&](const RtpH264::AccessUnit &) { ++count; }, 101);
    auto packet = [&](unsigned id, uint16_t sequence, bool marker, Bytes payload, unsigned pt=101) {
        Bytes bytes = rtp(sequence, 10, marker, payload);
        bytes[11] = id;
        bytes[1] = pt | (marker ? 128 : 0);
        receiver.push(bytes.data(), bytes.size());
    };
    packet(1, 200, false, {0x7c,0x85,1});
    packet(2, 201, true, {0x7c,0x45,2});
    check("fragments cannot span sources", !count && receiver.damagedFrames() == 2);
    packet(9, 202, true, {0x41,7}, 0);
    packet(2, 202, true, {0x41,7}, 96);
    check("static and unnegotiated dynamic types ignored", !count);
    check("only accepted SSRC switches count", receiver.sourceChanges() == 1);
    packet(2, 202, true, {0x41,7});
    for (unsigned i=1; i<=500; ++i) packet(3, i, true, {0x41,8});
    check("source switch resets sequence tracking", count == 501 && receiver.lostPackets() == 0);
    packet(3, 15000, true, {0x41,9});
    packet(3, 501, true, {0x41,10});
    check("isolated sequence outlier ignored", count == 502 && receiver.sourceEpoch() == 2);
    packet(3, 1, true, {0x41,11});
    packet(3, 2, true, {0x41,12});
    packet(3, 3, true, {0x41,13});
    check("same source restart confirmed by second packet", count == 504 &&
          receiver.sourceEpoch() == 3 && receiver.lostPackets() == 0);
    check("sequence restart is not a source switch", receiver.sourceChanges() == 2);
}

static void policy() {
    bool safe = true;
    for (int bits = 0; bits < 128; ++bits)
        for (AssistMode mode : {AssistMode::Stock, AssistMode::Dim, AssistMode::Full}) {
            CarState c;
            c.mapLive = bits & 1; c.phoneGuiding = bits & 2; c.bmwGuiding = bits & 4;
            c.assistView = bits & 8; c.slotLocked = bits & 16;
            c.fresh = bits & 32; c.cueAllowed = bits & 64;
            const View v = chooseView(c, mode);
            const bool show = (bits & 61) == 33;
            safe &= v.map == show && v.turnCard == (show && c.cueAllowed && c.phoneGuiding) && v.dim == 0;
        }
    check("384 states including unknown ownership and legacy preferences", safe);
}

static void presentation() {
    Ownership state;
    state.epoch = 7;
    state.sampled = 100;
    state.car.fresh = state.car.mapLive = state.car.phoneGuiding = state.car.cueAllowed = true;
    state.area = {298, 42, 492, 128, true, true, true};
    Surface video{11,7,90,1088,480}, arrow{12,7,80,460,96};
    Lifetimes limits{200,120,60};
    auto at = [&](uint64_t now){ return selectLayers(now,limits,state,video,arrow); };
    check("no surfaces without a confirmed grant", !at(100).map);
    state.confirmed = true;
    const auto shown = at(101);
    check("atomic video and cue with earliest expiry",
          shown.map == 11 && shown.cue == 12 && shown.cueX == 314 && shown.cueY == 58 && shown.nextExpiry == 140);
    check("cue expires separately and ownership expires before video",
          at(140).map == 11 && !at(140).cue && at(140).nextExpiry == 220 && !at(220).map);
    check("future ownership and expired video fail closed", !at(99).map && !at(300).map);
    state.area.y++;
    check("one pixel inside clearance suppresses cue only", at(100).map && !at(100).cue);
    state.area.y--;
    state.area.phoneCueAbsent = false;
    check("phone cue suppresses extra layer", !at(100).cue);
    state.area.phoneCueAbsent = true;
    state.car.assistView = true;
    check("assist takeover removes both surfaces", !at(101).map && !at(101).cue);
    state.car.assistView = false;
    state.epoch++;
    check("old surface pair cannot reappear after view change", !at(100).map);
    video.epoch++;
    check("old cue cannot join new video", at(100).map && !at(100).cue);
    video.width = 1920;
    check("unexpected surface dimensions rejected", !at(100).map);
}

int main() {
    codec();
    video();
    sources();
    policy();
    presentation();
    return failures ? 1 : 0;
}
