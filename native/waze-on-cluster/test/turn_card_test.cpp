// SPDX-License-Identifier: GPL-3.0-or-later
/* Host test of the turn card (turn_card.h), its text (card_font.h) and
 * its setting (turn_card_setting.h): the kinds by name; the text decoded
 * from UTF-8, accents kept, a letter the font lacks folded or '?', a line
 * too wide cut with an ellipsis; the road font's packs (card_pack.h) mapped
 * only for a road name with their script, one try for a pack that is
 * missing or not one, each script's letters, Arabic joined, Hebrew and
 * Arabic in display order, Thai tone marks raised; a card with a plate, an arrow and text, a
 * plain mark for an arrow not known, and none for no manoeuvre; mirrored
 * arrows; roads not taken grey; a change of the distance alone touching
 * only the text's rows; the arrival time's segment after a divider, the
 * time over the time left, the text before it ending at the divider, none
 * without an arrival time; the compact card, all on one line, the segment at
 * its end and the time left only where the road still fits; the app's example over the
 * navigation's manoeuvre until it ends, on its own once its time is up
 * (card_choice.h); the setting as the configuration says without a saved
 * choice over CarPlay's map and off over Android Auto's, the app's choice
 * kept across a restart and over either map, other values refused or read
 * as off. */
#include <algorithm>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "card_choice.h"
#include "card_font.h"
#include "card_pack.h"
#include "hud_art.h"
#include "turn_card.h"
#include "turn_card_setting.h"

using namespace woc;

static int failures;

static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

static const uint8_t *at(const std::vector<uint8_t> &c, unsigned x, unsigned y)
{
    return &c[((size_t)y * kTurnCardW + x) * 4];
}

/* grey (a road not taken, 118,126,140) pixels in a rectangle */
static unsigned grey(const std::vector<uint8_t> &c, unsigned x0, unsigned y0, unsigned x1, unsigned y1)
{
    unsigned n = 0;
    for (unsigned y = y0; y < y1; y++)
        for (unsigned x = x0; x < x1; x++) {
            const uint8_t *p = at(c, x, y);
            n += p[0] >= 112 && p[0] <= 124 && p[2] >= 134 && p[2] <= 146 && p[3] > 240;
        }
    return n;
}

/* white pixels in a rectangle */
static unsigned white(const std::vector<uint8_t> &c, unsigned x0, unsigned y0, unsigned x1, unsigned y1)
{
    unsigned n = 0;
    for (unsigned y = y0; y < y1; y++)
        for (unsigned x = x0; x < x1; x++)
            n += at(c, x, y)[0] > 240 && at(c, x, y)[3] > 240;
    return n;
}

/* the arrival segment's divider (96,102,112) in a rectangle */
static unsigned divider(const std::vector<uint8_t> &c, unsigned x0, unsigned y0, unsigned x1, unsigned y1, unsigned stride = kTurnCardW)
{
    unsigned n = 0;
    for (unsigned y = y0; y < y1; y++)
        for (unsigned x = x0; x < x1; x++) {
            const uint8_t *p = &c[((size_t)y * stride + x) * 4];
            n += p[0] == 96 && p[1] == 102 && p[2] == 112 && p[3] == 255;
        }
    return n;
}

/* the road's light blue-grey text (200,208,220) in a rectangle, its glyphs'
 * cores: light, bluer than red, not white */
static unsigned light(const std::vector<uint8_t> &c, unsigned x0, unsigned y0, unsigned x1, unsigned y1)
{
    unsigned n = 0;
    for (unsigned y = y0; y < y1; y++)
        for (unsigned x = x0; x < x1; x++) {
            const uint8_t *p = at(c, x, y);
            n += p[0] > 150 && p[0] <= 240 && p[2] > p[0] && p[3] > 200;
        }
    return n;
}

static std::vector<uint32_t> points(const std::vector<CardRun> &runs)
{
    std::vector<uint32_t> out;
    for (const CardRun &r : runs)
        out.push_back(r.g->cp);
    return out;
}

static bool none_mapped()
{
    for (int p = 0; p < (int)CardPack::Count; p++)
        if (card_pack_mapped((CardPack)p))
            return false;
    return true;
}

static bool only_mapped(std::initializer_list<CardPack> packs)
{
    for (int p = 0; p < (int)CardPack::Count; p++) {
        bool want = false;
        for (CardPack q : packs)
            want = want || q == (CardPack)p;
        if (card_pack_mapped((CardPack)p) != want)
            return false;
    }
    return true;
}

static std::string scratch_dir()
{
    char d[] = "/tmp/woc-card-packs-XXXXXX";
    return mkdtemp(d) ? d : "";
}

static void write_file(const std::string &path, const std::string &data)
{
    std::ofstream(path, std::ios::binary) << data;
}

static std::string read_file(const std::string &path)
{
    std::ifstream in(path, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

/* the road font's packs, each script, the order and the cut */
static void scripts_test()
{
    const CardFont &road = card_font_road(), &dist = card_font_distance();
    Maneuver m;
    m.kind = Maneuver::Left;
    m.distance = "200 m";
    std::vector<uint8_t> card;

    /* lazy: none mapped for Latin, Greek and Cyrillic, at their first use
     * only the one a road name needs */
    card_pack_dir(WOC_FONTS);
    m.road = u8"Av. São José – Αθήνα / Москва «1»";
    render_turn_card(m, &card);
    render_turn_card(m, &card, true);
    ok("packs: none mapped for Latin, Greek and Cyrillic road names", none_mapped());
    card_line(dist, u8"테헤란로", 999, nullptr);
    ok("packs: none for the distance's font", none_mapped());
    m.road = u8"테헤란로 123";
    render_turn_card(m, &card);
    ok("packs: a Korean road name maps the Korean one alone", only_mapped({CardPack::Ko}));
    ok("text: the road's Korean, from its pack",
       points(card_line(road, u8"테헤란로 123", 999, nullptr)) ==
           std::vector<uint32_t>({0xD14C, 0xD5E4, 0xB780, 0xB85C, ' ', '1', '2', '3'}));
    ok("text: a Hangul syllable past KS X 1001 as ?",
       points(card_line(road, u8"똠로", 999, nullptr)) == std::vector<uint32_t>({'?', 0xB85C}));
    {
        const CardFont *kf = nullptr;
        const CardGlyph *ga = card_pack_glyph(CardPack::Ko, 0xAC00, &kf), *gH = card_glyph(road, 'H');
        ok("text: Hangul as tall as a line, on its baseline",
           ga && kf && gH && ga->h > gH->h && ga->h <= road.ascent + road.descent && ga->y < 0 && ga->y + ga->h > 0 &&
               ga->y >= -road.ascent - 2);
        const std::vector<CardRun> r = card_line(road, u8"가A", 999, nullptr);
        ok("text: a line's runs each with its own font", r.size() == 2 && r[0].f == kf && r[1].f == &road);
    }
    {
        std::vector<uint8_t> latin, korean;
        m.road = "Teheran-ro";
        render_turn_card(m, &latin);
        m.road = u8"테헤란로";
        render_turn_card(m, &korean);
        ok("card: a Korean road name drawn in the road's colour", light(korean, 62, 32, 200, 54) > 40 && korean != latin);
    }

    /* Japanese and Chinese: each region's pack, by the line */
    card_pack_dir(WOC_FONTS);
    card_line(road, u8"さくら通り", 999, nullptr);
    ok("packs: kana map the Japanese one alone", only_mapped({CardPack::Ja}));
    ok("text: kana, kanji and 々 from it",
       points(card_line(road, u8"代々木公園 さくら通り", 999, nullptr)) ==
           std::vector<uint32_t>({0x4EE3, 0x3005, 0x6728, 0x516C, 0x5712, ' ', 0x3055, 0x304F, 0x3089, 0x901A, 0x308A}));
    {
        /* after kana, a line of kanji alone from the Japanese pack too */
        const std::vector<CardRun> r = card_line(road, u8"東名高速", 999, nullptr);
        const CardFont *jf = nullptr;
        card_pack_glyph(CardPack::Ja, 0x6771, &jf);
        ok("text: after a line with kana, kanji from the Japanese pack", r.size() == 4 && r[0].f == jf &&
                                                                         only_mapped({CardPack::Ja}));
    }
    card_pack_dir(WOC_FONTS);
    {
        const CardFont *sc = nullptr, *tc = nullptr;
        card_line(road, u8"长安街", 999, nullptr);
        ok("packs: simplified hanzi map the Simplified Chinese one alone", only_mapped({CardPack::ZhHans}));
        const std::vector<CardRun> s = card_line(road, u8"长安街", 999, nullptr);
        card_pack_glyph(CardPack::ZhHans, 0x957F, &sc);
        ok("text: simplified hanzi from it", points(s) == std::vector<uint32_t>({0x957F, 0x5B89, 0x8857}) && s[0].f == sc);
        const std::vector<CardRun> t = card_line(road, u8"忠孝東路", 999, nullptr);
        card_pack_glyph(CardPack::ZhHant, 0x6771, &tc);
        ok("text: traditional hanzi from the Traditional Chinese pack, all of the line", t.size() == 4 && tc &&
               t[0].f == tc && t[2].f == tc);
        const std::vector<CardRun> u = card_line(road, u8"中山北路", 999, nullptr);
        ok("text: then hanzi both have from the Traditional one", u.size() == 4 && u[0].f == tc);
    }
    ok("text: fullwidth ASCII as ASCII, CJK punctuation kept",
       points(card_line(road, u8"国道１号（東京）、", 999, nullptr)).size() == 9 &&
           points(card_line(road, u8"国道１号（東京）、", 999, nullptr))[2] == '1' &&
           points(card_line(road, u8"国道１号（東京）、", 999, nullptr))[4] == '(');

    /* Hebrew: right to left, numbers left to right, brackets mirrored */
    ok("text: Hebrew in display order, a number left to right",
       points(card_line(road, u8"שדרות 12", 999, nullptr)) ==
           std::vector<uint32_t>({'1', '2', ' ', 0x5EA, 0x5D5, 0x5E8, 0x5D3, 0x5E9}));
    ok("text: a number with a separator kept whole, brackets mirrored",
       points(card_line(road, u8"כביש 4/2 (צפון)", 999, nullptr)) ==
           std::vector<uint32_t>({'(', 0x5DF, 0x5D5, 0x5E4, 0x5E6, ')', ' ', '4', '/', '2', ' ', 0x5E9, 0x5D9, 0x5D1, 0x5DB}));
    ok("text: Latin in a Hebrew line left to right",
       points(card_line(road, u8"יציאה A1", 999, nullptr)) ==
           std::vector<uint32_t>({'A', '1', ' ', 0x5D4, 0x5D0, 0x5D9, 0x5E6, 0x5D9}));
    ok("text: Hebrew in a Latin line right to left",
       points(card_line(road, u8"Route 1 שדרה", 999, nullptr)) ==
           std::vector<uint32_t>({'R', 'o', 'u', 't', 'e', ' ', '1', ' ', 0x5D4, 0x5E8, 0x5D3, 0x5E9}));
    ok("text: Hebrew points dropped", points(card_line(road, u8"שָׁלוֹם", 999, nullptr)) ==
                                          std::vector<uint32_t>({0x5DD, 0x5D5, 0x5DC, 0x5E9}));
    {
        int w = 0, cut = 0;
        card_line(road, u8"שדרות רוטשילד תל אביב יפו", 999, &w);
        const std::vector<CardRun> r = card_line(road, u8"שדרות רוטשילד תל אביב יפו", 80, &cut);
        ok("text: a Hebrew line cut at its end, the ellipsis at its left",
           w > 80 && cut <= 80 && !r.empty() && r.front().g->cp == 0x2026 && r.back().g->cp == 0x5E9);
    }

    /* Arabic: joined, lam-alef as one, right to left */
    /* (shin initial, alef final; reh and ain alone: alef joins no letter after it) */
    ok("text: Arabic joined, in display order",
       points(card_line(road, u8"شارع", 999, nullptr)) == std::vector<uint32_t>({0xFEC9, 0xFEAD, 0xFE8E, 0xFEB7}));
    ok("text: lam-alef as one, a word's letters each as its place asks",
       points(card_line(road, u8"الملك", 999, nullptr)) == std::vector<uint32_t>({0xFEDA, 0xFEE0, 0xFEE4, 0xFEDF, 0xFE8D}) &&
           points(card_line(road, u8"سلام", 999, nullptr)) == std::vector<uint32_t>({0xFEE1, 0xFEFC, 0xFEB3}));
    ok("text: Persian letters, ZWNJ parting two",
       points(card_line(road, u8"پل", 999, nullptr)) == std::vector<uint32_t>({0xFEDE, 0xFB58}) &&
           points(card_line(road, u8"پ‌ل", 999, nullptr)) == std::vector<uint32_t>({0xFEDD, 0xFB56}));
    ok("text: an Arabic number and a European one after Arabic, left to right",
       points(card_line(road, u8"مخرج ٤١ و 41", 999, nullptr)) ==
           std::vector<uint32_t>({'4', '1', ' ', 0xFEED, ' ', 0x664, 0x661, ' ', 0xFE9D, 0xFEAE, 0xFEA8, 0xFEE3}));
    ok("text: Arabic vowels dropped", points(card_line(road, u8"شَارِع", 999, nullptr)) ==
                                         std::vector<uint32_t>({0xFEC9, 0xFEAD, 0xFE8E, 0xFEB7}));
    {
        int cut = 0;
        const std::vector<CardRun> r = card_line(road, u8"شارع الملك فهد بن عبد العزيز", 60, &cut);
        /* cut after بن's ب or earlier: the last letter kept is joined as a last one */
        bool last_free = !r.empty() && r.front().g->cp == 0x2026 && cut <= 60;
        for (size_t i = 1; i < r.size() && i < 2; i++) {
            const uint32_t cp = r[i].g->cp;
            last_free = last_free && cp != 0xFE91 && cp != 0xFE92 && cp != 0xFEDF && cp != 0xFEE0 && cp != 0xFED3;
        }
        ok("text: an Arabic line cut at its end, the letter before the ellipsis joined as a last one", last_free);
    }

    /* Thai: marks over their letter, a tone mark over a vowel raised */
    {
        const std::vector<CardRun> r = card_line(road, u8"ที่น้ำ", 999, nullptr);
        ok("text: Thai marks with no advance of their own",
           r.size() == 6 && r[1].g->adv16 == 0 && r[2].g->adv16 == 0 && r[1].x16 == r[2].x16 && r[1].x16 == r[0].x16 + r[0].g->adv16);
        ok("text: a Thai tone mark over a vowel raised above it, over SARA AM too",
           r.size() == 6 && r[1].dy == 0 && r[2].dy < 0 && r[2].dy + r[2].g->y + r[2].g->h < r[1].g->y &&
               r[4].dy < 0 && r[0].dy == 0);
        ok("text: a Thai tone mark alone not raised", card_line(road, u8"ป่า", 999, nullptr)[1].dy == 0);
        int full = 0;
        card_line(road, u8"ถนนสุขุมวิท ซอย 11", 999, &full);
        const std::vector<CardRun> c = card_line(road, u8"ถนนสุขุมวิท ซอย 11", full - 12, nullptr);
        ok("text: a Thai line cut before a letter, not before its mark",
           c.size() >= 2 && c.back().g->cp == 0x2026 && c[c.size() - 2].g->adv16 > 0 && c[c.size() - 2].g->cp != ' ');
    }
    ok("text: Georgian and Armenian from their packs",
       points(card_line(road, u8"რუსთაველი", 999, nullptr)) ==
               std::vector<uint32_t>({0x10E0, 0x10E3, 0x10E1, 0x10D7, 0x10D0, 0x10D5, 0x10D4, 0x10DA, 0x10D8}) &&
           points(card_line(road, u8"Մաշտոց", 999, nullptr)) ==
               std::vector<uint32_t>({0x544, 0x561, 0x577, 0x57F, 0x578, 0x581}));
    ok("text: an accent written apart and a joiner dropped",
       points(card_line(road, u8"Café a‍b", 999, nullptr)) ==
           std::vector<uint32_t>({'C', 'a', 'f', 'e', ' ', 'a', 'b'}));
    ok("text: ZWNJ at a line's start dropped, and in the distance's font",
       points(card_line(road, u8" ‌ abc", 999, nullptr)) == std::vector<uint32_t>({'a', 'b', 'c'}) &&
           points(card_line(dist, u8"200‌m", 999, nullptr)) == std::vector<uint32_t>({'2', '0', '0', 'm'}));
    ok("packs: each script's mapped once used",
       card_pack_mapped(CardPack::He) && card_pack_mapped(CardPack::Ar) && card_pack_mapped(CardPack::Th) &&
           card_pack_mapped(CardPack::Ka) && card_pack_mapped(CardPack::Hy));

    /* a pack missing or not one: tried once, its letters '?' */
    {
        const std::string dir = scratch_dir();
        card_pack_dir(dir);
        ok("packs: missing, a Korean road name as ?",
           points(card_line(road, u8"테헤란로", 999, nullptr)) == std::vector<uint32_t>({'?', '?', '?', '?'}) &&
               none_mapped());
        write_file(dir + "/card-ko.font", read_file(std::string(WOC_FONTS) + "/card-ko.font"));
        ok("packs: tried once, not again while the program runs",
           points(card_line(road, u8"테", 999, nullptr)) == std::vector<uint32_t>({'?'}) && none_mapped());
        card_pack_dir(dir);
        ok("packs: there at the next start, used", points(card_line(road, u8"테", 999, nullptr)) ==
                                                         std::vector<uint32_t>({0xD14C}));
        const std::string good = read_file(std::string(WOC_FONTS) + "/card-he.font");
        std::string bad = good;
        bad[0] = 'X';
        write_file(dir + "/card-he.font", bad);
        write_file(dir + "/card-ka.font", good.substr(0, good.size() - 1));
        std::string past = read_file(std::string(WOC_FONTS) + "/card-hy.font");
        /* every glyph's picture past the bits */
        uint32_t count;
        std::memcpy(&count, &past[12], 4);
        for (uint32_t i = 0; i < count; i++) {
            const uint32_t off = 0x7FFFFFF0;
            std::memcpy(&past[20 + i * 12 + 8], &off, 4);
        }
        write_file(dir + "/card-hy.font", past);
        write_file(dir + "/card-th.font", "");
        card_pack_dir(dir);
        ok("packs: one not a pack (its name, its size, its glyphs' pictures) as ?",
           points(card_line(road, u8"ש", 999, nullptr)) == std::vector<uint32_t>({'?'}) &&
               points(card_line(road, u8"რ", 999, nullptr)) == std::vector<uint32_t>({'?'}) &&
               points(card_line(road, u8"Մ", 999, nullptr)) == std::vector<uint32_t>({'?'}) &&
               points(card_line(road, u8"ก", 999, nullptr)) == std::vector<uint32_t>({'?'}) &&
               !card_pack_mapped(CardPack::He) && !card_pack_mapped(CardPack::Ka) && !card_pack_mapped(CardPack::Th));
        ok("packs: a Thai tone mark's ? where its pack is not one, not raised",
           card_line(road, u8"ที่", 999, nullptr).size() == 3 && card_line(road, u8"ที่", 999, nullptr)[2].dy == 0);
        m.road = u8"Մաշտոց ש რ ก";
        render_turn_card(m, &card);
        ok("packs: a card drawn with them all the same", !card.empty());
        for (const char *f : {"ko", "he", "ka", "hy", "th"})
            unlink((dir + "/card-" + f + ".font").c_str());
        rmdir(dir.c_str());
    }
    card_pack_dir(WOC_FONTS);
}

static void hud_bounds_test(const HudArt *art)
{
    Maneuver m;
    m.kind = Maneuver::Right;
    m.distance = "1200 yd";
    m.road = "Gran Via de les Corts Catalanes";
    m.lanes.assign(6, Lane{Lane::Straight, false});
    m.lanes.back() = {Lane::Right, true};
    std::vector<uint8_t> pixels;
    render_hud_guide(m, &pixels, art);
    bool inside = pixels.size() == kHudGuideW * kHudGuideH * 4;
    bool arrow = false, label = false, last_lane = false;
    for (unsigned y = 0; inside && y < kHudGuideH; ++y)
        for (unsigned x = 0; x < kHudGuideW; ++x) {
            if (!pixels[(y * kHudGuideW + x) * 4 + 3])
                continue;
            const bool row = y >= kHudGuideSplit;
            const unsigned screen_x = (row ? kHudLanesX : kHudGuideX) + x;
            const unsigned screen_y = row ? kHudLanesY + y - kHudGuideSplit : kHudGuideY + y;
            if (screen_y < 104 || screen_y >= 176)
                inside = false;
            // The High3 grid runs from x=120 to 679, y=100 to 379.
            // Account for the panel entering from 14 pixels to the left.
            if (screen_x < (row ? 129u : 378u) || screen_x >= (row ? 355u : 672u) ||
                (y >= 91 && y < 98))
                inside = false;
            arrow |= !row && screen_x < 430;
            label |= !row && screen_x > 580;
            last_lane |= row && screen_x >= 304;
        }
    ok("HUD six lanes to the left of the moving turn, inside the High3 grid",
       inside && arrow && label && last_lane);
    // The animation's two properties can start a frame apart. Check the
    // whole swept panel box, including a one-pixel filtering margin.
    bool swept = true;
    for (int kind = Maneuver::Straight; kind < Maneuver::Other; ++kind) {
        m.kind = static_cast<Maneuver::Kind>(kind);
        render_hud_guide(m, &pixels, art);
        for (int y = 0; y < (int)kHudGuideSplit; ++y)
            for (int x = 0; x < (int)kHudGuideW; ++x) {
                if (!pixels.at(((size_t)y * kHudGuideW + x) * 4 + 3))
                    continue;
                for (float scale : {.75f, 1.f}) {
                    const float left = kHudGuideX + kHudPivotX + (x - (int)kHudPivotX) * scale - 14;
                    const float top = kHudGuideY + kHudPivotY + (y - (int)kHudPivotY) * scale;
                    swept &= left >= 357 && left + 14 + scale <= 679 && top >= 101 && top + scale <= 180;
                }
            }
    }
    ok("HUD panel sweep clears the stationary row, warning area and High3 grid edges", swept);
    m.kind = Maneuver::Right;
    for (int selected : {0, 6}) {
        m.lanes.assign(7, Lane{Lane::Straight, false});
        m.lanes[selected] = {selected ? Lane::Right : Lane::Left, true};
        render_hud_guide(m, &pixels, art);
        unsigned seen = 0, bright = 0;
        bool clipped = false;
        for (unsigned y = kHudGuideSplit; y < kHudGuideH; ++y)
            for (unsigned x = 0; x < kHudGuideW; ++x) {
                const auto *p = &pixels[(y * kHudGuideW + x) * 4];
                if (!p[3])
                    continue;
                if (x < 48 || x >= 272 || kHudLanesX + x < 128 || kHudLanesX + x >= 356) {
                    clipped = true;
                    continue;
                }
                const unsigned bit = 1u << ((x - 48) / 32);
                seen |= bit;
                if (p[0] * p[3] > 50000)
                    bright |= bit;
            }
        ok("HUD seven separate lane masks, selected edge only, inside the projection",
           !clipped && seen == 127 && bright == (1u << selected));
    }
}

static void hud_art_test()
{
    const std::string dir = scratch_dir();
    ok("HUD art: scratch directory", !dir.empty());
    if (dir.empty())
        return;
    const std::string path = dir + "/shud030.bin";
    auto refused = [&](const char *why) {
        std::string state;
        return !HudArt::load(path.c_str(), &state) && state == why;
    };
    ok("HUD art: optional, absent", refused("builtin"));
    const std::string addon = dir + "/addon.bin";
    auto installed = [&](const char *why, bool loaded = false) {
        std::string state;
        auto art = HudArt::installed(path.c_str(), addon.c_str(), &state);
        return bool(art) == loaded && state == why;
    };
    ok("HUD art: neither file installed", installed("builtin"));
    write_file(addon, "short");
    ok("HUD art: try an older installation only when the package has no file",
       installed("rejected source=addon"));
    ok("HUD art: do not follow a link", !symlink("missing", path.c_str()) && refused("unavailable"));
    ok("HUD art: a bad package link cannot select an add-on", installed("unavailable source=package"));
    unlink(path.c_str());
    ok("HUD art: special file refused without a wait", !mkfifo(path.c_str(), 0600) && refused("rejected"));
    unlink(path.c_str());
    std::string wrong("SHUD030\1", 8);
    write_file(path, wrong);
    ok("HUD art: truncated", refused("rejected"));
    wrong.resize(394479);
    write_file(path, wrong);
    ok("HUD art: right magic and length with wrong pixels", refused("rejected"));
    write_file(path, wrong + "x");
    ok("HUD art: too long", refused("rejected"));
    ok("HUD art: reject a damaged package before the add-on", installed("rejected source=package"));
    unlink(path.c_str());
    unlink(addon.c_str());

    {
        Maneuver m;
        m.kind = Maneuver::Left;
        std::vector<uint8_t> metres, other;
        m.distance = u8"250 м";
        render_hud_guide(m, &metres);
        m.distance = u8"250 д";
        render_hud_guide(m, &other);
        ok("HUD art: Cyrillic units are not all rendered as question marks", !metres.empty() && metres != other);
    }

    // The distributed artwork is mandatory in a preview build. Tests may
    // also point at the actual file unpacked by the Store.
    {
        const char *sample = std::getenv("WOC_HUD_ART_SAMPLE");
        std::string data = read_file(sample ? sample : WOC_HUD_ART), state;
        write_file(addon, data);
        ok("HUD art: previously installed add-on", installed("shud030-v1 source=addon", true));
        write_file(path, "short");
        ok("HUD art: never mask broken package data with an older install", installed("rejected source=package"));
        write_file(path, data);
        ok("HUD art: prefer the package when both exist", installed("shud030-v1 source=package", true));
        write_file(addon, "short");
        ok("HUD art: an invalid old install cannot break the package", installed("shud030-v1 source=package", true));
        unlink(addon.c_str());
        ok("HUD art: repo package works alone", installed("shud030-v1 source=package", true));
        auto art = HudArt::load(path.c_str(), &state);
        ok("HUD art: approved sample", art && state == "shud030-v1");
        if (art) {
            hud_bounds_test(art.get());
            std::vector<uint8_t> expected, got;
            render_hud_marker(&expected, art.get());
            bool fit = expected.size() == kHudMarkerW * kHudMarkerH * 4;
            for (unsigned y = 0; fit && y < kHudMarkerH; ++y)
                for (unsigned x = 0; x < kHudMarkerW; ++x) {
                    const unsigned i = (y * kHudMarkerW + x) * 4;
                    if (x >= 224 && x < 576)
                        fit &= !std::memcmp(expected.data() + i, data.data() + 8 + i, 4);
                    if (x < 128 || x >= 672)
                        fit &= expected[i + 3] == 0;
                }
            ok("HUD art: original centre with horizon fading inside the High3 grid", fit);
            data[10000] ^= 1;
            write_file(path, data);
            ok("HUD art: single-byte modification refused", refused("rejected"));
            unlink(path.c_str());
            render_hud_marker(&got, art.get());
            ok("HUD art: live snapshot survives removal", expected == got && refused("builtin"));
            ok("HUD art: exact bearings only", art->mask(0) && art->mask(675) && art->mask(720) &&
               !art->mask(39) && !art->mask(765) && !art->mask(-45) && !art->mask(799u) && !art->mask(808u));
            ok("HUD art: left and right have distinct masks",
               std::memcmp(art->mask(Maneuver::Left), art->mask(Maneuver::Right), 52 * 52) &&
               std::memcmp(art->mask(Lane::Left), art->mask(Lane::Right), 32 * 32));
            Maneuver m;
            m.kind = Maneuver::Roundabout;
            m.exit_deg = 90;
            m.exit_number = 3;
            render_hud_guide(m, &got, art.get());
            render_hud_guide(m, &expected);
            ok("HUD art: preserve numbered roundabouts", got == expected);
            m.exit_number = 0;
            render_hud_guide(m, &got, art.get());
            render_hud_guide(m, &expected);
            ok("HUD art: use the exact circular arrow", got != expected);
            m.exit_deg = 95;
            card_pack_dir(WOC_FONTS);
            m.road = u8"테헤란로";
            render_hud_guide(m, &got, art.get());
            render_hud_guide(m, &expected);
            ok("HUD art: keep an oblique exit and a packed script", got == expected);
            m.road = u8"улица Мира";
            m.distance = "200 m";
            m.lanes = {{Lane::Left, false}, {Lane::Straight, true, {Lane::Right}}};
            render_hud_guide(m, &got, art.get());
            render_hud_guide(m, &expected);
            ok("HUD art: unit, street and compound lanes", got.size() == expected.size() &&
               !std::equal(got.begin(), got.begin() + 98 * kHudGuideW * 4, expected.begin()) &&
               !std::equal(got.begin() + 98 * kHudGuideW * 4, got.end(), expected.begin() + 98 * kHudGuideW * 4));
        }
        unlink(path.c_str());
    }
    rmdir(dir.c_str());
}

int main()
{
    hud_bounds_test(nullptr);
    hud_art_test();
    {
        std::vector<uint8_t> pixels;
        render_hud_marker(&pixels);
        auto alpha = [&](int x, int y) { return pixels.at(4 * (y * kHudMarkerW + x) + 3); };
        ok("HUD marker clears the first High3 assistance icon at y=183",
           pixels.size() == kHudMarkerW * kHudMarkerH * 4 && kHudMarkerY >= 100 && kHudMarkerY + kHudMarkerH <= 176);
        ok("HUD marker is centred with a hollow tail",
           alpha(399, 10) > 245 && alpha(400, 10) > 245 && !alpha(380, 10) &&
           alpha(380, 22) > 160 && alpha(419, 22) > 160 && !alpha(400, 28));
        ok("HUD horizon dimmer at edges and below",
           alpha(400, 36) < 150 && alpha(400, 36) > alpha(400, 46) && alpha(400, 46) > alpha(400, 60) &&
           alpha(400, 36) > alpha(80, 36) && !alpha(127, 36) && !alpha(672, 36) && alpha(400, 71) < 5);
        bool clear = true;
        for (int y = 0; y < 36; ++y)
            for (int x = 0; x < (int)kHudMarkerW; ++x)
                if (x < 367 || x >= 433 || y >= 32)
                    clear &= !alpha(x, y);
        ok("marker leaves out numbers, signs and side panels", clear);
    }
    {
        Maneuver m;
        std::vector<uint8_t> pixels(32, 255);
        render_hud_guide(m, &pixels);
        ok("HUD clears when the route ends", pixels.empty());
        m.kind = Maneuver::Right;
        m.distance = "150 m";
        m.road = "Park Avenue";
        const Lane straight{Lane::Straight, false};
        m.lanes = {straight, straight, {Lane::Right, true}};
        render_hud_guide(m, &pixels);
        auto peak = [&](int x, int w) {
            unsigned top = 0;
            for (int y = 98; y < 130; ++y)
                for (int dx = 0; dx < w; ++dx) {
                    const auto *p = &pixels[(y * kHudGuideW + x + dx) * 4];
                    top = std::max(top, unsigned(p[0]) * p[3]);
                }
            return top;
        };
        ok("HUD three lanes use a 36px pitch with only the right arrow bright",
           pixels.size() == kHudGuideW * kHudGuideH * 4 && !pixels[3] &&
           peak(108, 32) && peak(144, 32) < 40000 && peak(180, 32) > 60000 && !peak(212, 40));
        for (size_t count = 2; count <= 6; ++count) {
            Maneuver row = m;
            row.lanes.assign(count, straight);
            row.lanes.back() = {Lane::Right, true};
            render_hud_guide(row, &pixels);
            const int start = 144 - (count - 1) * 18;
            ok("HUD lanes stay centred inside their own column", !peak(0, start) && peak(start, 32) &&
               peak(start + 36 * (count - 1), 32) > 60000);
        }
        render_hud_guide(m, &pixels);
        auto before = pixels;
        m.next_lanes = {{Lane::Left, true}, straight};
        m.arrival = "14:00";
        render_hud_guide(m, &pixels);
        ok("no next-turn arrows or trip on the HUD", pixels == before);
        m.lanes.clear();
        render_hud_guide(m, &pixels);
        m.lanes = {straight, straight};
        render_hud_guide(m, &before);
        ok("no recommendation leaves the lane row out", pixels == before);
        m.lanes = {straight, {Lane::Straight, true}};
        render_hud_guide(m, &pixels);
        ok("lane changes keep the panel stationary", std::equal(before.begin(), before.begin() + 98 * kHudGuideW * 4,
                                                               pixels.begin()));
    }
    Maneuver::Kind k = Maneuver::None;
    ok("kinds by name", maneuver_kind("left", &k) && k == Maneuver::Left && maneuver_kind("uturn", &k) &&
                            k == Maneuver::UTurn && maneuver_kind("none", &k) && k == Maneuver::None &&
                            maneuver_kind("other", &k) && k == Maneuver::Other && maneuver_kind("keep_right", &k) &&
                            k == Maneuver::KeepRight && maneuver_kind("arrive_left", &k) && k == Maneuver::ArriveLeft &&
                            maneuver_kind("exit_left", &k) && k == Maneuver::ExitLeft &&
                            maneuver_kind("uturn_right", &k) && k == Maneuver::UTurnRight);
    ok("an unknown kind: refused", !maneuver_kind("sideways", &k) && !maneuver_kind("", &k));

    card_pack_dir(WOC_FONTS);
    const CardFont &road = card_font_road(), &dist = card_font_distance();
    int w = 0;
    ok("text: UTF-8, accents kept",
       points(card_line(road, "S\xC3\xA3o Jos\xC3\xA9 \xC3\x81rvore \xC4\x8C", 999, &w)) ==
           std::vector<uint32_t>({'S', 0xE3, 'o', ' ', 'J', 'o', 's', 0xE9, ' ', 0xC1, 'r', 'v', 'o', 'r', 'e', ' ', 0x10C}) &&
           w > 0);
    ok("text: Cyrillic in the road's font",
       points(card_line(road, "\xD0\x9C\xD0\xB8\xD1\x80", 999, nullptr)) == std::vector<uint32_t>({0x41C, 0x438, 0x440}));
    ok("text: a Vietnamese letter folded, an emoji and a stray byte as ?",
       points(card_line(road, "\xE1\xBA\xBF \xF0\x9F\x9A\x97 a\xC3", 999, nullptr)) ==
           std::vector<uint32_t>({'e', ' ', '?', ' ', 'a', '?'}));
    ok("text: the distance's font is ASCII: an accent as ?",
       points(card_line(dist, "2\xC2\xBD km", 999, nullptr)) == std::vector<uint32_t>({'2', '?', ' ', 'k', 'm'}));
    ok("text: spaces and controls as one space, none at the ends",
       points(card_line(road, "  a \t\n b  ", 999, nullptr)) == std::vector<uint32_t>({'a', ' ', 'b'}));
    int full = 0, cut = 0;
    card_line(road, "Avenida Longa Ficticia", 999, &full);
    const std::vector<CardRun> c100 = card_line(road, "Avenida Longa Ficticia", 100, &cut);
    ok("text: too wide, cut with an ellipsis within the room",
       full > 100 && cut <= 100 && cut > 60 && !c100.empty() && c100.back().g->cp == 0x2026 &&
           c100[c100.size() - 2].g->cp != ' ');
    int fit = 0;
    ok("text: one that fits is whole", points(card_line(road, "Av. Brasil", 999, &fit)).size() == 10 &&
                                           points(card_line(road, "Av. Brasil", fit, nullptr)).size() == 10);
    {
        int lw = 0;
        std::string long_road;
        for (int i = 0; i < 400; i++)
            long_road += i % 7 ? "Rua " : "\xED\x85\x8C ";
        const std::vector<CardRun> c = card_line(road, long_road, 200, &lw);
        ok("text: a road name of 1,600 bytes cut within the room",
           lw <= 200 && lw > 150 && !c.empty() && c.back().g->cp == 0x2026);
    }
    ok("text: nothing, no glyphs", card_line(road, "  ", 999, &w).empty() && w == 0);

    {
        int room = 0;
        card_line(road, "Alpha Beta", 999, &room);
        const auto lines = card_wrap(road, "Alpha Beta Gamma", room);
        ok("wrap: whole words, no ellipsis on a complete second line", lines.size() == 2 &&
           points(lines[0]) == points(card_line(road, "Alpha Beta", 999, nullptr)) &&
           points(lines[1]) == points(card_line(road, "Gamma", 999, nullptr)));
        const auto more = card_wrap(road, "Alpha Beta Gamma Delta Epsilon Zeta", room);
        ok("wrap: overflow ends only the second line with ellipsis", more.size() == 2 &&
           more[0].back().g->cp != 0x2026 && more[1].back().g->cp == 0x2026);
        ok("wrap: blank text has no lines", card_wrap(road, " \t\n", room).empty());
        ok("wrap: non-breaking whitespace alone has no lines", card_wrap(road, u8"\u00a0\u00a0", room).empty());
        const auto word = card_wrap(road, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", room);
        ok("wrap: a word longer than a line continues, not lost", word.size() == 2 && word[0].front().g->cp == 'A' &&
           word[0].back().g->cp != 0x2026 && word[1].front().g->cp == word[0].back().g->cp + 1);
        const auto prefix = card_wrap(road, "A1 Leningradskiyprospektverylongname", 226);
        ok("wrap: a short road number does not waste the first row", prefix.size() == 2 &&
           prefix[0].size() > 10 && prefix[1].back().g->cp != 0x2026);
        const auto hyphen = card_wrap(road, "B Kaiserin-Augusta-Allee-Kreuzung-Nord", 226);
        ok("wrap: compound streets break after a hyphen", hyphen.size() == 2 &&
           hyphen[0].size() > 10 && hyphen[0].back().g->cp == '-');
        const auto slash = card_wrap(road, "CambridgeRoad/LongerSampleRoad", 180);
        ok("wrap: a slash is a useful break", slash.size() == 2 && slash[0].back().g->cp == '/');
        int joined_w = 0;
        card_line(road, "Alpha Beta", 999, &joined_w);
        const auto joined = card_wrap(road, u8"Alpha\u00a0BetaGammaDelta", joined_w);
        ok("wrap: a non-breaking space stays inside the line", joined.size() == 2 &&
           joined[0].size() > 6 && joined[0].back().g->cp != ' ' && joined[1].front().g->cp != ' ');
        const auto cyr = card_wrap(road, u8"Ленинградский проспект / Волоколамское шоссе", 226);
        ok("wrap: Cyrillic survives the line boundary", cyr.size() == 2 && cyr[0].front().g->cp == 0x41b);
        for (const char *name : {u8"首都高速都心環状線霞が関出口さくら通り方面", u8"شارع الشيخ زايد طريق المدينة شارع طويل",
                                u8"כביש החוף תל אביב ירושלים כביש ארוך", u8"ทางพิเศษศรีรัช ที่น้ำ ป้าย ฝั่งธนบุรี"}) {
            const auto wrapped = card_wrap(road, name, 140);
            bool fits = !wrapped.empty() && wrapped.size() <= 2;
            for (const auto &line : wrapped) {
                int right = 0;
                for (const auto &run : line)
                    right = std::max(right, run.x16 + run.g->adv16);
                fits = fits && right <= 140 * 16;
            }
            ok("wrap: CJK, Arabic, Hebrew and Thai stay within two bounded lines", fits);
        }
        // Font packs used here must not change the lazy-loading tests below.
        card_pack_dir(WOC_FONTS);
    }

    scripts_test();

    std::vector<uint8_t> none, left, right, far;
    Maneuver m;
    render_turn_card(m, &none);
    bool empty = none.size() == (size_t)kTurnCardW * kTurnCardTextureH * 4;
    for (uint8_t b : none)
        empty = empty && b == 0;
    ok("no manoeuvre: a clear card", empty);

    m.kind = Maneuver::Left;
    m.distance = "200 m";
    m.road = "Av. Exemplo Comprida";
    render_turn_card(m, &left);
    ok("the plate: dark and nearly opaque in the middle, clear at the corners",
       at(left, 200, 30)[3] > 200 && at(left, 200, 30)[0] < 40 && at(left, 0, 0)[3] == 0 &&
           at(left, kTurnCardW - 1, kTurnCardH - 1)[3] == 0);
    ok("the arrow: white in the left square", white(left, 6, 4, 54, 52) > 150);
    ok("the distance and the road: text right of the arrow", white(left, 62, 7, 200, 28) > 100);
    m.kind = Maneuver::Right;
    render_turn_card(m, &right);
    ok("left and right: mirrored arrows",
       white(left, 6, 4, 18, 52) > 20 && white(left, 42, 4, 54, 52) == 0 && white(right, 42, 4, 54, 52) > 20 &&
           white(right, 6, 4, 18, 52) == 0);
    m.distance = "150 m";
    render_turn_card(m, &far);
    bool rows = true, changed = false;
    for (unsigned y = 0; y < kTurnCardH; y++)
        for (unsigned x = 0; x < kTurnCardW; x++)
            if (std::memcmp(at(right, x, y), at(far, x, y), 4)) {
                changed = true;
                rows = rows && y >= 7 && y < 28 && x >= 62;
            }
    ok("another distance: only the distance's rows change", changed && rows);
    std::vector<uint8_t> other;
    m.kind = Maneuver::Other;
    render_turn_card(m, &other);
    ok("an arrow not known: a dot in the middle of the square, no stroke",
       white(other, 22, 20, 38, 36) > 60 && white(other, 6, 42, 54, 52) == 0 && white(other, 6, 4, 54, 14) == 0 &&
           white(other, 62, 7, 200, 28) > 100);

    std::vector<uint8_t> keep, rb_right, rb_left, rb_back, flag, sharp;
    m.kind = Maneuver::KeepRight;
    render_turn_card(m, &keep);
    ok("keep right: the left branch grey, the head white on the right",
       grey(keep, 6, 4, 30, 30) > 20 && white(keep, 30, 4, 54, 20) > 40 && white(keep, 6, 4, 24, 20) == 0);
    {
        Maneuver fork = m;
        fork.exit_deg = 45;
        fork.other_angles = {-45, 0};
        std::vector<uint8_t> detail, small, simple;
        render_turn_card(fork, &detail);
        ok("three-way fork: white right branch, grey straight and left roads",
           white(detail, 39, 9, 54, 25) > 40 && grey(detail, 26, 6, 34, 20) > 20 &&
               grey(detail, 10, 10, 22, 23) > 15);
        render_turn_card(fork, &small, true);
        render_turn_card(m, &simple, true);
        ok("the compact card keeps the simple fork", small == simple);
        Maneuver changed = fork;
        changed.other_angles = {-75, 0};
        ok("a changed side road updates the card", fork != changed);
    }
    m.kind = Maneuver::Roundabout;
    m.exit_deg = 90;
    render_turn_card(m, &rb_right);
    ok("roundabout, the first exit right: the ring's left grey, the arm and head right",
       grey(rb_right, 6, 14, 30, 44) > 20 && white(rb_right, 44, 22, 54, 36) > 15 && white(rb_right, 6, 22, 20, 36) == 0);
    {
        Maneuver ring = m;
        ring.other_angles = {-90, 0};
        std::vector<uint8_t> detail, small, simple;
        render_turn_card(ring, &detail);
        ok("roundabout: grey roads left and ahead, white exit right",
           grey(detail, 7, 24, 17, 34) > 10 && grey(detail, 26, 6, 34, 15) > 10 &&
               white(detail, 44, 22, 54, 36) > 15);
        render_turn_card(ring, &small, true);
        render_turn_card(m, &simple, true);
        ok("compact ring omits side roads", small == simple);
        ring.clockwise = true;
        render_turn_card(ring, &detail);
        ok("clockwise circulation goes around the left, preserves the exit and grey roads",
           white(detail, 17, 24, 24, 34) > 15 && white(detail, 44, 22, 54, 36) > 15 &&
               grey(detail, 7, 24, 17, 34) > 10);
        render_turn_card(ring, &small, true);
        ok("compact ring also changes circulation", small != simple);
    }
    {
        Maneuver numbered = m;
        numbered.exit_number = 12;
        std::vector<uint8_t> label, small, simple;
        render_turn_card(numbered, &label);
        render_turn_card(numbered, &small, true);
        render_turn_card(m, &simple, true);
        ok("two-digit exit inside the ring and next to the compact icon",
           white(label, 24, 26, 36, 33) > 16 && small != simple);
        numbered.exit_number = 20;
        render_turn_card(numbered, &label);
        ok("invalid exit number leaves the ring unchanged", label == rb_right);
        Maneuver turn;
        turn.kind = Maneuver::Right;
        render_turn_card(turn, &simple, true);
        turn.lanes = {{Lane::Straight, false}, {Lane::Straight, false}, {Lane::Right, true}};
        render_turn_card(turn, &label);
        render_turn_card(turn, &small, true);
        ok("recommended lane bright, the rest grey, compact unchanged",
           label.size() == (size_t)kTurnCardW * kTurnCardTextureH * 4 &&
               white(label, 210, 60, 242, 89) > 10 && white(label, 112, 60, 202, 89) == 0 &&
               grey(label, 112, 60, 202, 89) > 25 && small == simple);
        {
            Maneuver pair = turn;
            pair.road = "Park Avenue";
            pair.distance = "150 m";
            pair.following = Maneuver::Left;
            pair.following_distance = "80 m";
            pair.following_road = "Lake Street";
            pair.next_lanes = {{Lane::Left, true}, {Lane::Straight, false}};
            std::vector<uint8_t> a, b;
            auto size = render_turn_card(pair, &a, false, 150);
            ok("two rows fit the fixed surface at 150%", size.content_h == 110 && size.h == 110 && size.w == 300);
            render_turn_card(pair, &a);
            ok("both arrows and distances sit left of the two street labels",
               white(a, 4, 2, 50, 53) > 40 && light(a, 4, 57, 50, 108) > 40 &&
               white(a, 53, 12, 137, 38) > 40 && light(a, 53, 67, 137, 93) > 40 &&
               light(a, 150, 2, 350, 23) > 30 && light(a, 150, 57, 350, 78) > 30);
            ok("both highlighted lanes sit below the street and clear the underline",
               white(a, 150, 25, 350, 47) > 25 && white(a, 150, 80, 350, 102) > 25 &&
               white(a, 150, 48, 350, 49) == 0 && white(a, 150, 103, 350, 104) == 0);
            auto nameless = pair;
            nameless.road.clear();
            nameless.following_road.clear();
            render_turn_card(nameless, &b);
            ok("without street names the lanes move to the centre of each row",
               white(b, 150, 14, 350, 24) > 5 && white(b, 150, 69, 350, 79) > 5);
            render_turn_card(pair, &a, true);
            auto single = pair;
            single.next_lanes.clear();
            render_turn_card(single, &b, true);
            ok("compact unchanged by second row", a == b);
            pair.road = single.road = "Independence Boulevard North Entrance";
            render_turn_card(pair, &a, false, 150);
            render_turn_card(single, &b, false, 150);
            ok("a long street uses one line to keep both lane rows", a != b);
            pair.lanes.resize(6, {Lane::Straight, false});
            pair.next_lanes.resize(6, {Lane::Straight, false});
            pair.distance = "450 yd";
            pair.following_distance = "600 ft";
            for (unsigned pct : {75u, 100u, 125u, 150u}) {
                auto bounds = render_turn_card(pair, &a, false, pct);
                ok("six lanes per turn and imperial distances fit the fixed surface",
                   bounds.content_h == 110 && bounds.h == 110 && a.size() == bounds.w * bounds.h * 4);
            }
            auto fewer = pair;
            fewer.lanes.resize(3);
            fewer.next_lanes.resize(2);
            render_turn_card(fewer, &b, false, 150);
            ok("lane count changes leave street labels and distances in place",
               std::equal(a.begin(), a.begin() + 24 * 300 * 4, b.begin()) &&
               std::equal(a.begin() + 55 * 300 * 4, a.begin() + 79 * 300 * 4, b.begin() + 55 * 300 * 4));
            {
                auto wide = pair;
                wide.distance = "90 m";
                wide.following_distance = "40 m";
                wide.road = "Park";
                wide.lanes.assign(7, {Lane::Straight, false});
                wide.lanes.back() = {Lane::Right, true};
                wide.next_lanes.assign(7, {Lane::Straight, false});
                wide.next_lanes.front() = {Lane::Left, true};
                auto one = wide;
                one.next_lanes.clear();
                for (unsigned pct : {75u, 100u, 125u, 150u}) {
                    render_turn_card(wide, &a, false, pct);
                    auto sz = render_turn_card(one, &b, false, pct);
                    ok("seven per turn: the next row is optional when it would crowd the first",
                       (a == b) == (pct == 150));
                    for (int selected : {0, 6}) {
                        auto row = one;
                        if (!selected)
                            row.lanes = wide.next_lanes;
                        sz = render_turn_card(row, &b, false, pct);
                        int bar = 0, left = sz.w, right = 0;
                        for (unsigned y = kTurnCardH + 1; y < sz.content_h; ++y)
                            for (unsigned x = 0; x < sz.w; ++x) {
                                const auto *p = &b[(y * sz.w + x) * 4];
                                if (p[0] == 73 && p[1] == 198 && p[2] == 255) {
                                    ++bar;
                                    left = std::min(left, int(x));
                                    right = std::max(right, int(x));
                                }
                            }
                        ok("seven lanes: one full underline, with breathing room on either edge",
                           bar == 72 && left >= 12 && right < int(sz.w) - 12 &&
                           (selected ? left > int(sz.w) - 64 : right < 64));
                    }
                }
            }
            pair.following_distance = "123456789 ft";
            single = pair;
            single.next_lanes.clear();
            render_turn_card(pair, &a, false, 150);
            render_turn_card(single, &b, false, 150);
            ok("an oversized distance drops the second row rather than clipping its units", a == b);
        }
        turn.lanes.back().alternatives = {Lane::Straight};
        render_turn_card(turn, &label);
        ok("shared lane retains the grey straight branch and bright right turn",
           grey(label, 220, 60, 233, 70) > 5 && white(label, 230, 69, 241, 82) > 4);
        turn.lanes.back().direction = Lane::SlightRight;
        render_turn_card(turn, &label);
        ok("a shared oblique exit keeps the through arrow muted and both branches on the same stem",
           grey(label, 220, 60, 230, 70) > 5 && white(label, 232, 63, 240, 73) > 4 &&
           white(label, 224, 80, 229, 85) > 8 && white(label, 218, 80, 223, 85) == 0);
        turn.lanes.back() = {Lane::Straight, true, {Lane::SlightLeft, Lane::SlightRight}};
        render_turn_card(turn, &label);
        ok("both oblique arms can stay grey around a single highlighted through arrow",
           grey(label, 212, 63, 221, 73) > 4 && grey(label, 232, 63, 240, 73) > 4 &&
           white(label, 223, 61, 229, 75) > 15 && white(label, 212, 63, 220, 73) == 0);
        Maneuver trip;
        trip.kind = Maneuver::Right;
        trip.distance = "150 m";
        trip.trip_distance = "68 km";
        std::vector<uint8_t> bar, two;
        render_trip_bar(trip, &bar);
        ok("no ETA, no trip bar", bar.empty());
        trip.arrival = "15:24";
        trip.remaining = "1 h 15";
        render_trip_bar(trip, &bar);
        ok("bottom bar centred with transparent margins and bright arrival time",
           bar.size() == kTurnCardW * kTurnCardCompactH * 4 && !at(bar, 0, 17)[3] && !at(bar, 359, 17)[3] &&
               at(bar, 180, 17)[3] && white(bar, 65, 3, 170, 30) > 40);
        trip.trip_distance.clear();
        render_trip_bar(trip, &two);
        ok("without destination distance the strip contracts", two != bar && divider(two, 0, 8, 360, 26) == 18);
        trip.distance = "100 m";
        render_trip_bar(trip, &bar);
        ok("a turn countdown never appears in the trip bar", bar == two);
        trip.trip_distance = "68 km";
        trip.arrival = "12:59 AM";
        render_trip_bar(trip, &bar);
        trip.arrival = "12:59 PM";
        render_trip_bar(trip, &two);
        ok("trip bar keeps AM and PM distinct alongside distance and time left",
           bar != two && divider(bar, 0, 8, 360, 26) == 36 && divider(two, 0, 8, 360, 26) == 36);
        render_trip_bar(trip, &bar, true);
        ok("native clock strip uses larger type and retains both dividers",
           bar.size() == 450 * 42 * 4 && card_font_clock().px == 35 && card_font_trip().px == 30 &&
           divider(bar, 0, 13, 450, 31, 450) == 36);
        ok("clock-area summary leaves the cluster background clear above and below the text",
           std::all_of(bar.begin(), bar.begin() + 4 * 450 * 5, [](uint8_t v) { return !v; }) &&
           std::all_of(bar.end() - 4 * 450 * 5, bar.end(), [](uint8_t v) { return !v; }));
        trip.arrival = "06:35";
        trip.trip_distance = "1,234.5 km";
        trip.remaining = "17 h 20";
        render_trip_bar(trip, &bar, true);
        ok("030: compact typography keeps the long distance and duration",
           divider(bar, 0, 13, 450, 31, 450) == 36);
        turn.following = Maneuver::Left;
        turn.following_distance = "80 m";
        turn.following_road = "Park Avenue";
        Maneuver large = turn;
        large.road = "Independence Boulevard North Extension";
        large.distance = "200 m";
        const auto scale = render_turn_card(large, &small, false, 150);
        ok("150 percent: wrapped road and lane guidance fit a single texture",
           scale.w == 300 && scale.content_h == 110 && scale.h == 110 && small.size() == 300 * 110 * 4);
        render_turn_card(turn, &small);
        ok("lanes take priority over a second turn", small == label);
        turn.lanes.clear();
        render_turn_card(turn, &label);
        render_turn_card(turn, &small, true);
        ok("a second turn adds a row only to the top card",
           small == simple && label.size() == (size_t)kTurnCardW * kTurnCardTextureH * 4 &&
               white(label, 14, 60, 46, 91) > 10 && light(label, 115, 59, 260, 91) > 10);
    }
    m.exit_deg = -90;
    render_turn_card(m, &rb_left);
    ok("roundabout, the exit left: round anticlockwise by the right, the head left, the quarter left of the way in grey",
       white(rb_left, 6, 22, 16, 36) > 15 && white(rb_left, 45, 14, 54, 44) == 0 && grey(rb_left, 30, 14, 54, 44) < 10 &&
           grey(rb_left, 6, 30, 30, 44) > 20);
    m.exit_deg = 180;
    render_turn_card(m, &rb_back);
    ok("roundabout, back: all but round, the head down on the left of the way in",
       white(rb_back, 6, 36, 22, 52) > 15 && rb_back != rb_left);
    m.exit_deg = 0;
    m.kind = Maneuver::Arrive;
    render_turn_card(m, &flag);
    ok("arrive: a chequered flag", white(flag, 23, 10, 43, 25) > 60 && grey(flag, 23, 10, 43, 25) > 60);
    m.kind = Maneuver::SharpRight;
    render_turn_card(m, &sharp);
    ok("sharp right: up the left, the head down on the right",
       white(sharp, 12, 30, 26, 50) > 40 && white(sharp, 36, 26, 54, 46) > 25);

    /* The trip's footer never takes width from the road. */
    {
        auto width = [](const CardFont &f, const char *t) {
            int w = 0;
            card_line(f, t, 999, &w);
            return w;
        };
        const int tw = width(dist, "14:05"), lw = width(road, "12 min"), end = (int)kTurnCardW - 12;
        Maneuver a;
        a.kind = Maneuver::Left;
        a.distance = "200 m";
        a.road = "Avenida Muito Comprida do Exemplo Distante";
        std::vector<uint8_t> plain, left_only, eta, eta_alone;
        const TurnCardSize plain_size = render_turn_card(a, &plain);
        a.remaining = "12 min";
        render_turn_card(a, &left_only);
        ok("no arrival time: no footer even with time left", left_only == plain && plain_size.content_h == 78);
        a.arrival = "14:05";
        const TurnCardSize eta_size = render_turn_card(a, &eta);
        ok("arrival: adds one footer row", eta_size.w == plain_size.w && eta_size.content_h == plain_size.content_h + 32);
        ok("arrival: horizontal divider below the instruction", divider(eta, 12, 78, 348, 79) == 336);
        ok("arrival: time on the left, remaining time on the right",
           white(eta, 12, 82, 100, 103) > 40 && light(eta, end - lw, 82, end, 103) > 25);
        bool same_road = true;
        for (int y = 32; y < 74; y++)
            for (int x = 62; x < 340; x++)
                same_road = same_road && std::memcmp(at(plain, x, y), at(eta, x, y), 4) == 0;
        ok("arrival: road text and its wrapping stay unchanged", same_road);
        a.road.clear();
        const TurnCardSize empty_road = render_turn_card(a, &eta_alone);
        ok("without a road: shorter card, distance centred next to arrow",
           empty_road.content_h == 88 && white(eta_alone, 62, 18, 200, 40) > 60);
        a.road = "Rua Exemplo";
        a.remaining.clear();
        std::vector<uint8_t> no_left;
        const TurnCardSize no_left_size = render_turn_card(a, &no_left);
        ok("arrival without a time left: one time in the footer",
           no_left_size.content_h == 88 && white(no_left, 12, 61, 100, 81) > 40 && light(no_left, 260, 61, 348, 81) == 0);

        /* compact: one line, the time left where some of the road still fits */
        std::vector<uint8_t> low_eta, low_long, low_long_time;
        a.remaining = "12 min";
        a.road = "Rua Exemplo";
        render_turn_card(a, &low_eta, true);
        const int lseg = end - tw - 8 - lw;
        ok("compact: divider, time and time left at the line's end, the road before them",
           divider(low_eta, lseg - 10, 7, lseg - 9, 28) >= 15 && white(low_eta, lseg, 4, lseg + tw, 27) > 30 &&
               light(low_eta, end - lw, 4, end, 30) > 20 && light(low_eta, 125, 4, lseg - 20, 30) > 20);
        a.distance = "1.234,5 km";
        a.road = "Avenida Muito Comprida do Exemplo";
        render_turn_card(a, &low_long, true);
        a.remaining.clear();
        render_turn_card(a, &low_long_time, true);
        ok("compact: no room for the road with the time left: the time alone at the end",
           low_long == low_long_time && white(low_long, end - tw, 4, end, 27) > 30 &&
               divider(low_long, end - tw - 10, 7, end - tw - 9, 28) >= 15);

        a.remaining = "21 min";
        for (bool compact : {false, true}) {
            std::vector<uint8_t> am, pm;
            a.arrival = "12:59 AM";
            render_turn_card(a, &am, compact);
            a.arrival = "12:59 PM";
            render_turn_card(a, &pm, compact);
            if (!compact) {
                // In the adaptive layout the time starts at the left of the footer.
                int w = 0;
                card_line(card_font_road(), a.arrival, 160, &w);
                const int y = render_turn_card(a, &pm, false).content_h - 32;
                ok("arrival: AM and PM fit after two digits in the footer",
                   am != pm && white(am, 12 + w - 16, y, 12 + w, y + 32) > 25 &&
                       white(pm, 12 + w - 16, y, 12 + w, y + 32) > 25);
                continue;
            }
            ok("compact: AM and PM fit after two digits",
               am != pm && white(am, end - 26, 12, end - 16, 27) > 10 &&
                   white(am, end - 16, 12, end, 27) > 25 && white(pm, end - 16, 12, end, 27) > 25);
        }
    }

    /* the compact card below the arrow: one line */
    m.kind = Maneuver::Left;
    m.distance = "200 m";
    m.road = "Rua Exemplo";
    std::vector<uint8_t> low, low_none;
    render_turn_card(m, &low, true);
    ok("compact: kTurnCardW x kTurnCardCompactH", low.size() == (size_t)kTurnCardW * kTurnCardCompactH * 4);
    ok("compact: the arrow smaller, in its left square",
       white(low, 6, 3, 34, 31) > 60 && white(low, 0, 0, 6, kTurnCardCompactH) == 0);
    ok("compact: the distance in bold right of the arrow", white(low, 42, 4, 120, 27) > 60);
    ok("compact: the road after the distance, on the same line", light(low, 125, 8, 348, 30) > 40);
    ok("compact: nothing written below the line", white(low, 36, 31, kTurnCardW, kTurnCardCompactH) == 0 &&
                                                        light(low, 36, 31, kTurnCardW, kTurnCardCompactH) == 0);
    m.distance.clear();
    std::vector<uint8_t> low_road;
    render_turn_card(m, &low_road, true);
    ok("compact: no distance, the road where the distance would start", light(low_road, 42, 8, 120, 30) > 40);
    m.kind = Maneuver::None;
    render_turn_card(m, &low_none, true);
    bool clear = low_none.size() == (size_t)kTurnCardW * kTurnCardCompactH * 4;
    for (uint8_t b : low_none)
        clear = clear && b == 0;
    ok("compact: no manoeuvre, no card", clear);

    /* Width is a constraint on the final layer, not a crop of a larger card. */
    {
        Maneuver a;
        a.kind = Maneuver::Right;
        a.distance = "200 m";
        a.road = u8"Ленинградский проспект / Волоколамское шоссе";
        a.arrival = "14:32";
        a.remaining = "12 min";
        std::vector<uint8_t> px;
        for (unsigned pct = 75; pct <= 150; pct += 5) {
            const TurnCardSize size = render_turn_card(a, &px, false, pct);
            ok(("adaptive: final width fits at " + std::to_string(pct)).c_str(), size.w * pct <= 45000 && px.size() == size.w * size.h * 4);
            ok("adaptive: at most two road lines and a footer", size.h == kTurnCardTextureH && size.content_h <= 110 && size.content_h >= 88);
            const TurnCardSize compact = render_turn_card(a, &px, true, pct);
            ok("adaptive: bottom stays one line", compact.h == 34 && compact.w * pct <= 45000);
        }
        const TurnCardSize long_size = render_turn_card(a, &px, false, 150);
        a.road = "Rua Exemplo";
        const TurnCardSize short_size = render_turn_card(a, &px, false, 150);
        ok("adaptive: shorter road reduces the height, keeps width", short_size.w == 300 && long_size.w == short_size.w && long_size.content_h == short_size.content_h + 22);
        bool padding_clear = true;
        for (size_t i = short_size.w * short_size.content_h * 4; i < px.size(); i++)
            padding_clear = padding_clear && px[i] == 0;
        ok("adaptive: texture height stays fixed and unused rows are transparent",
           long_size.h == short_size.h && short_size.h == kTurnCardTextureH && padding_clear);
        a.distance.clear();
        a.road = u8"Ленинградский проспект / Волоколамское шоссе";
        const TurnCardSize no_distance = render_turn_card(a, &px, false, 150);
        ok("adaptive: an instruction without distance fits beside the arrow", no_distance.content_h == 88);
    }

    /* the app's example over the navigation's, and its end (card_choice.h) */
    {
        CardChoice ch;
        Maneuver g, ex;
        g.kind = Maneuver::Right;
        g.distance = "300 m";
        ex.kind = Maneuver::Left;
        ex.distance = "200 m";
        ch.set_guided(g);
        ok("choice: the navigation's manoeuvre", ch.shown() == g && !ch.example());
        ch.set_example(ex, 1000);
        ok("choice: the app's example over it", ch.shown() == ex && ch.example());
        ok("choice: the example lasts its time", !ch.expire(1000 + CardChoice::kExampleMs - 1) && ch.shown() == ex);
        ok("choice: then ends on its own, the app's end or not, and the navigation's shows again",
           ch.expire(1000 + CardChoice::kExampleMs) && ch.shown() == g && !ch.expire(1000 + CardChoice::kExampleMs + 5000));
        ch.set_example(ex, 50000);
        ch.set_example(ex, 55000);
        ok("choice: another example starts its time again", !ch.expire(50000 + CardChoice::kExampleMs) && ch.example());
        ch.set_example(Maneuver(), 56000);
        ok("choice: the app's none ends it at once", !ch.example() && ch.shown() == g && !ch.expire(70000));
        g.distance = "100 m";
        ch.set_guided(g);
        ok("choice: the navigation's next one", ch.shown().distance == "100 m");
        ch.set_example(ex, 80000, true);
        ok("choice: automatic preview never replaces real guidance", ch.shown() == g && !ch.example());
        ch.set_guided(Maneuver());
        ch.set_example(ex, 81000, true);
        ch.set_example(ex, 82000, true);
        ok("choice: automatic preview refreshes while idle", ch.shown() == ex && !ch.expire(81000 + CardChoice::kExampleMs));
        ch.set_guided(g);
        ok("choice: navigation starting ends an automatic preview immediately", ch.shown() == g && !ch.example());
        ch.set_guided(Maneuver());
        ok("choice: a cancelled automatic preview never comes back", ch.shown().kind == Maneuver::None);
        ch.set_guiding(true);
        ch.set_example(ex, 83000, true);
        ok("choice: no automatic preview while the navigation guides between manoeuvres", !ch.example());
        ch.set_guiding(false);
        ch.set_example(ex, 83500, true);
        ok("choice: slider example active before a route", ch.example());
        ok("choice: the navigation starting to guide ends an automatic preview", ch.set_guiding(true) && !ch.example());
        ch.set_guiding(false);
        ch.set_example(ex, 83600, true);
        Maneuver trip;
        trip.arrival = "14:32";
        ch.set_guided(trip);
        ok("choice: trip without a maneuver retires an automatic preview", !ch.example() && ch.shown() == trip);
        ch.set_guided(g);
        ch.set_example(ex, 84000);
        ch.set_guided(g);
        ok("choice: the explicit example button still overrides guidance", !ch.set_guiding(true) && ch.shown() == ex);
    }
    {
        Maneuver example;
        ok("command: example includes the complete trip footer", maneuver_from_command({{"kind", "left"},
           {"distance", "200 m"}, {"road", "Example Avenue / Sample Road"}, {"arrival", "14:32"}, {"remaining", "12 min"}}, &example) &&
           example.arrival == "14:32" && example.remaining == "12 min");
        std::vector<uint8_t> px;
        const auto shape = render_turn_card(example, &px, false, 150);
        ok("command: the example demonstrates wrapping and footer at 150 percent", shape.content_h == 110);
        ok("command: an older example without trip fields is accepted", maneuver_from_command({{"kind", "left"}}, &example) && example.arrival.empty());
        ok("command: unsupported kinds are refused", !maneuver_from_command({{"kind", "unknown"}}, &example));
    }

    const std::string path = "/tmp/woc-turn-card-test-" + std::to_string(getpid()) + ".conf";
    unlink(path.c_str());
    unlink((path + ".size").c_str());
    {
        TurnCardSetting s("top", path);
        ok("size: default 100 percent", s.size_pct() == 100);
        ok("size: rejects invalid values", !s.set_size("74", 1000) && !s.set_size("155", 1000) && !s.set_size("101", 1000) &&
           !s.set_size("100x", 1000) && !s.set_size("-75", 1000) && s.size_pct() == 100);
        ok("size: accepts both ends", s.set_size("75", 1000) && s.size_pct() == 75 && s.set_size("150", 1400));
        s.tick(1500);
        ok("size: another step postpones persistence", TurnCardSetting("top", path).size_pct() == 100);
        s.tick(1899);
        ok("size: no write before the final idle deadline", access((path + ".size").c_str(), F_OK) != 0);
        s.tick(1900);
        TurnCardSetting restored("top", path);
        ok("size: survives restart without changing projection defaults", restored.size_pct() == 150 &&
           restored.mode() == TurnCardSetting::Top && restored.set_projection(true, false) && restored.mode() == TurnCardSetting::Off);
        ok("size: mode changes preserve it", s.set("bottom") && TurnCardSetting("top", path).size_pct() == 150);
        unlink(path.c_str());
        std::ofstream(path + ".size") << "999\n";
        ok("size: corrupt saved value uses 100 percent", TurnCardSetting("top", path).size_pct() == 100);
        unlink((path + ".size").c_str());
    }
    ok("no saved choice: the configuration's top, as shipped", TurnCardSetting("top", path).mode() == TurnCardSetting::Top);
    {
        TurnCardSetting s("top", path);
        s.set_size("150", 1000);
        s.set_size("100", 1100);
        s.tick(2000);
        ok("size: returning to the saved value avoids a write", access((path + ".size").c_str(), F_OK) != 0);
        s.set_size("125", 2100);
    }
    ok("size: orderly shutdown flushes the last pending choice", TurnCardSetting("top", path).size_pct() == 125);
    unlink((path + ".size").c_str());
    ok("no saved choice: the configuration's off", TurnCardSetting("off", path).mode() == TurnCardSetting::Off);
    {
        TurnCardSetting s("top", path);
        ok("no saved choice, Android Auto's map (its own turn card): off", s.set_projection(true, false) && s.mode() == TurnCardSetting::Off &&
                                                                         std::string(s.name()) == "off");
        ok("no saved choice, CarPlay's map again: the configuration's top", s.set_projection(false, false) && s.mode() == TurnCardSetting::Top);
        ok("no change of map: nothing changes", !s.set_projection(false, false));
    }
    ok("the configuration's bottom and top",
       TurnCardSetting("bottom", path).mode() == TurnCardSetting::Bottom &&
           TurnCardSetting("top", path).mode() == TurnCardSetting::Top);
    ok("the configuration's other values: off", TurnCardSetting("1", path).mode() == TurnCardSetting::Off);
    {
        TurnCardSetting s("top", path);
        ok("no layout: no phone option or saved change", !s.offers_phone() && !s.set("phone") && !s.phone());
        s.set_projection(false, true);
        ok("phone on CarPlay: no overlay", s.offers_phone() && s.set("phone") && s.phone() && std::string(s.name()) == "off");
    }
    {
        TurnCardSetting s("top", path);
        ok("after a restart: use the configured position until the layout is declared",
           s.mode() == TurnCardSetting::Top && s.set_projection(false, true) && s.phone() && s.mode() == TurnCardSetting::Off);
        s.set_projection(true, true);
        ok("Android Auto keeps its default even with a CarPlay layout", !s.offers_phone() && !s.set("phone") && s.mode() == TurnCardSetting::Off);
        ok("a position on Android Auto", s.set("bottom") && s.mode() == TurnCardSetting::Bottom);
    }
    {
        TurnCardSetting s("top", path);
        ok("the position on Android Auto survives", !s.set_projection(true, true) && s.mode() == TurnCardSetting::Bottom);
        ok("CarPlay still uses the phone", s.set_projection(false, true) && s.phone());
        ok("if the layout goes away the overlay works", s.set_projection(false, false) && !s.phone() && s.mode() == TurnCardSetting::Bottom);
        ok("select Off while on CarPlay", s.set_projection(false, true) && s.phone() && s.set("off") && !s.phone());
    }
    {
        TurnCardSetting s("top", path);
        s.set_projection(false, true);
        ok("Off is distinct from the phone after a restart", !s.phone() && s.mode() == TurnCardSetting::Off);
        ok("select a position on CarPlay", s.set("phone") && s.set("top") && !s.phone() && s.mode() == TurnCardSetting::Top);
    }
    {
        TurnCardSetting s("off", path);
        ok("the app's bottom", s.set("bottom") && s.mode() == TurnCardSetting::Bottom &&
                                   std::string(s.name()) == "bottom");
        ok("another choice: refused, nothing changed", !s.set("middle") && !s.set("") &&
                                                           s.mode() == TurnCardSetting::Bottom);
    }
    ok("after a restart: still bottom, over the configuration's off",
       TurnCardSetting("off", path).mode() == TurnCardSetting::Bottom);
    {
        TurnCardSetting s("top", path);
        ok("a saved choice over Android Auto's map too", !s.set_projection(true, false) && s.mode() == TurnCardSetting::Bottom);
    }
    {
        TurnCardSetting s("bottom", path);
        ok("the app's off", s.set("off") && s.mode() == TurnCardSetting::Off);
    }
    ok("after a restart: off, over the configuration's top", TurnCardSetting("top", path).mode() == TurnCardSetting::Off);
    std::ofstream(path) << "turn_card = sideways\n";
    ok("a saved value that is none of them: off", TurnCardSetting("top", path).mode() == TurnCardSetting::Off);
    std::ofstream(path) << "garbage\n";
    ok("a state file without the setting: off", TurnCardSetting("top", path).mode() == TurnCardSetting::Off);
    unlink(path.c_str());

    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
