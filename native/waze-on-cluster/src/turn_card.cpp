// SPDX-License-Identifier: GPL-3.0-or-later
#include "turn_card.h"
#include <algorithm>

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <type_traits>

#include "card_font.h"
#include "hud_art.h"

namespace woc {

namespace {

const float kPi = 3.14159265f;

struct Canvas {
    std::vector<uint8_t> *px;
    unsigned h;
    unsigned w;

    /* colour over what is there, at coverage a (0-1). */
    void blend(int x, int y, uint8_t r, uint8_t g, uint8_t b, float a)
    {
        if (x < 0 || y < 0 || x >= (int)w || y >= (int)h || a <= 0)
            return;
        if (a > 1)
            a = 1;
        uint8_t *p = &(*px)[((size_t)y * w + x) * 4];
        const float da = p[3] / 255.0f, oa = a + da * (1 - a);
        const uint8_t c[3] = {r, g, b};
        for (int i = 0; i < 3; i++)
            p[i] = (uint8_t)std::lround((c[i] * a + p[i] * da * (1 - a)) / oa);
        p[3] = (uint8_t)std::lround(oa * 255);
    }
};

struct Pt {
    float x, y;
};

float dist(Pt a, Pt b)
{
    return std::sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
}

float seg_dist(float px, float py, Pt a, Pt b)
{
    const float vx = b.x - a.x, vy = b.y - a.y, wx = px - a.x, wy = py - a.y;
    const float len2 = vx * vx + vy * vy;
    float t = len2 > 0 ? (wx * vx + wy * vy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const float dx = px - (a.x + t * vx), dy = py - (a.y + t * vy);
    return std::sqrt(dx * dx + dy * dy);
}

/* Coverage of an edge at signed distance d inside (positive) it. */
float edge(float d)
{
    return d <= -0.5f ? 0 : d >= 0.5f ? 1 : d + 0.5f;
}

/* A compass bearing (degrees clockwise from up) as a unit vector, y down. */
Pt bearing(float deg)
{
    return {std::sin(deg * kPi / 180), -std::cos(deg * kPi / 180)};
}

/* An icon in a 48x48 square, as for traffic on the right: strokes (round
 * capped), arrow heads, arcs, rectangles and discs, each white (the way to
 * go) or grey (a road not taken). */
struct Icon {
    struct Stroke {
        std::vector<Pt> pts;
        float half;
        bool grey;
    };
    struct Head {
        Pt tip, a, b;
    };
    struct Arc {
        Pt c;
        float r, half;
        float from, to;   /* bearings: the arc covers from..to clockwise */
        bool grey;
    };
    struct Box {
        float x0, y0, x1, y1;
        bool grey;
    };
    struct Disc {
        Pt c;
        float r;
    };
    std::vector<Stroke> strokes;
    std::vector<Head> heads;
    std::vector<Arc> arcs;
    std::vector<Box> boxes;
    std::vector<Disc> discs;
};

const float kHalf = 3.7f;      /* half the shaft's width */
const float kHeadLen = 12.5f;  /* base to tip */
const float kHeadHalf = 9.5f;  /* half the head's base */

/* pts as one path, each corner rounded into a curve of radius r (at most
 * half of either side). */
std::vector<Pt> rounded(const std::vector<Pt> &p, float r)
{
    std::vector<Pt> out;
    if (p.empty())
        return out;
    out.push_back(p[0]);
    for (size_t i = 1; i + 1 < p.size(); i++) {
        const Pt a = p[i - 1], b = p[i], c = p[i + 1];
        const float l1 = dist(a, b), l2 = dist(b, c);
        if (l1 <= 0 || l2 <= 0)
            continue;
        const float r1 = r < l1 / 2 ? r : l1 / 2, r2 = r < l2 / 2 ? r : l2 / 2;
        const Pt s = {b.x - (b.x - a.x) / l1 * r1, b.y - (b.y - a.y) / l1 * r1};
        const Pt e = {b.x + (c.x - b.x) / l2 * r2, b.y + (c.y - b.y) / l2 * r2};
        for (int k = 0; k <= 10; k++) {
            const float t = k / 10.0f, u = 1 - t;
            out.push_back({u * u * s.x + 2 * u * t * b.x + t * t * e.x, u * u * s.y + 2 * u * t * b.y + t * t * e.y});
        }
    }
    out.push_back(p.back());
    return out;
}

/* A white shaft along pts (corners rounded by r) and a head past its end. */
void arrow(Icon *ic, const std::vector<Pt> &pts, float r)
{
    const std::vector<Pt> path = rounded(pts, r);
    ic->strokes.push_back({path, kHalf, false});
    const Pt b = path.back(), a = path[path.size() - 2];
    const float l = dist(a, b);
    const Pt u = {(b.x - a.x) / l, (b.y - a.y) / l};
    ic->heads.push_back({{b.x + u.x * kHeadLen, b.y + u.y * kHeadLen},
                         {b.x - u.y * kHeadHalf, b.y + u.x * kHeadHalf},
                         {b.x + u.y * kHeadHalf, b.y - u.x * kHeadHalf}});
}

/* The roundabout: the ring grey, the way round it white from its foot
 * anticlockwise to the exit, the exit's arm and head along bearing exit. */
void roundabout(Icon *ic, const Maneuver &m, bool compact)
{
    const Pt c = {24, 25};
    const float r = !compact && m.exit_number && m.exit_number <= 19 ? 12 : 10, ring = 2.6f;
    // Reflect the bearings before mirroring the icon so the roads stay
    // on the same side of the screen when circulation changes.
    const float sign = m.clockwise ? -1.0f : 1.0f;
    float e = sign * m.exit_deg;
    if (e > 180 || e <= -180)
        e = std::fmod(std::fmod(e + 180, 360.0f) + 360, 360.0f) - 180;
    /* the exit kept clear of the way in: the sharpest right at 140, back
     * (anticlockwise, all but round) down to the left of it */
    if (e > 140)
        e = e >= 165 ? -135 : 140;
    if (e < -135)
        e = -135;
    if (!compact) {
        for (int angle : m.other_angles) {
            const Pt u = bearing(sign * angle);
            const Pt start = {c.x + u.x * r, c.y + u.y * r};
            const Pt end = {c.x + u.x * 20, c.y + u.y * 20};
            ic->strokes.push_back({{start, end}, 2.2f, true});
        }
    }
    ic->arcs.push_back({c, r, ring, 0, 360, true});
    ic->strokes.push_back({{{24, 47}, {24, c.y + r}}, kHalf, false});
    /* anticlockwise from the foot (bearing 180) down to e */
    ic->arcs.push_back({c, r, ring, e, 180, false});
    const Pt u = bearing(e);
    const Pt s = {c.x + u.x * r, c.y + u.y * r}, b = {c.x + u.x * 13, c.y + u.y * 13};
    ic->strokes.push_back({{s, b}, kHalf, false});
    ic->heads.push_back({{b.x + u.x * (kHeadLen - 2), b.y + u.y * (kHeadLen - 2)},
                         {b.x - u.y * (kHeadHalf - 1), b.y + u.x * (kHeadHalf - 1)},
                         {b.x + u.y * (kHeadHalf - 1), b.y - u.x * (kHeadHalf - 1)}});
}

/* The destination: a chequered flag on its pole, the pole at x. */
void flag(Icon *ic, float x)
{
    ic->strokes.push_back({{{x, 46}, {x, 6}}, 2.0f, false});
    const float x0 = x + 2, y0 = 6, cw = 5, ch = 5;
    for (int row = 0; row < 3; row++)
        for (int col = 0; col < 4; col++)
            ic->boxes.push_back({x0 + col * cw, y0 + row * ch, x0 + (col + 1) * cw, y0 + (row + 1) * ch,
                                 (row + col) % 2 == 1});
}

/* The icon of m as for traffic on the right, and whether it is drawn
 * mirrored (a left-hand kind: its right-hand one). */
bool numbered_exit(const Maneuver &m)
{
    return (m.kind == Maneuver::Roundabout || m.kind == Maneuver::Other) && m.exit_number && m.exit_number <= 19;
}

Icon icon_of(const Maneuver &m, bool compact, bool *mirror)
{
    Icon ic;
    *mirror = false;
    if (!compact && m.kind != Maneuver::Roundabout && !m.other_angles.empty()) {
        const Pt junction = {24, 26};
        for (int angle : m.other_angles) {
            const Pt u = bearing(angle);
            const Pt end = {junction.x + 21 * u.x, junction.y + 21 * u.y};
            ic.strokes.push_back({{junction, end}, 2.5f, true});
        }
        const Pt u = bearing(m.exit_deg);
        const Pt base = {junction.x + 11 * u.x, junction.y + 11 * u.y};
        arrow(&ic, {{24, 47}, junction, base}, 5);
        return ic;
    }
    switch (m.kind) {
    case Maneuver::SlightLeft:
    case Maneuver::Left:
    case Maneuver::SharpLeft:
    case Maneuver::KeepLeft:
    case Maneuver::ExitLeft:
    case Maneuver::UTurnRight:
    case Maneuver::ArriveLeft:
        *mirror = true;
        break;
    default:
        break;
    }
    switch (m.kind) {
    case Maneuver::Straight: arrow(&ic, {{24, 47}, {24, 15}}, 0); break;
    case Maneuver::SlightLeft:
    case Maneuver::SlightRight: arrow(&ic, {{18, 47}, {18, 31}, {29, 20}}, 9); break;
    case Maneuver::Left:
    case Maneuver::Right: arrow(&ic, {{17, 47}, {17, 23}, {31, 23}}, 9); break;
    case Maneuver::SharpLeft:
    case Maneuver::SharpRight: arrow(&ic, {{14, 47}, {14, 13}, {30, 27}}, 10); break;
    /* back over the left; mirrored, over the right */
    case Maneuver::UTurn:
    case Maneuver::UTurnRight: arrow(&ic, {{32, 47}, {32, 12}, {15, 12}, {15, 27}}, 8); break;
    case Maneuver::KeepLeft:
    case Maneuver::KeepRight:
        ic.strokes.push_back({rounded({{20, 47}, {20, 33}, {14, 22}, {14, 4}}, 7), kHalf, true});
        arrow(&ic, {{20, 47}, {20, 33}, {30, 23}, {30, 15}}, 8);
        break;
    case Maneuver::ExitLeft:
    case Maneuver::ExitRight:
        ic.strokes.push_back({{{19, 47}, {19, 3}}, kHalf, true});
        arrow(&ic, {{19, 47}, {19, 30}, {29, 20}}, 9);
        break;
    case Maneuver::Roundabout:
        *mirror = m.clockwise;
        roundabout(&ic, m, compact);
        break;
    case Maneuver::Arrive: flag(&ic, 15); break;
    /* the flag at the road's side: mirrored, on the left */
    case Maneuver::ArriveLeft:
    case Maneuver::ArriveRight:
        ic.strokes.push_back({{{12, 47}, {12, 4}}, kHalf, true});
        flag(&ic, 24);
        break;
    case Maneuver::Other:
        if (numbered_exit(m)) {
            // The phone supplied the ordinal without a departure bearing.
            ic.arcs.push_back({{24, 25}, compact ? 10.f : 12.f, 2.6f, 0, 360, true});
            break;
        }
        ic.discs.push_back({{24, 24}, 7});
        break;
    case Maneuver::None: break;
    }
    return ic;
}

/* inside distance of p to a triangle (positive inside) */
float tri_in(float fx, float fy, const Pt t[3])
{
    /* the winding decides which side is in */
    const float area = (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[1].y - t[0].y) * (t[2].x - t[0].x);
    float in = 1e9f;
    for (int i = 0; i < 3; i++) {
        const Pt p = t[i], q = t[(i + 1) % 3];
        const float ex = q.x - p.x, ey = q.y - p.y, el = std::sqrt(ex * ex + ey * ey);
        float s = ((fx - p.x) * ey - (fy - p.y) * ex) / el;
        if (area > 0)
            s = -s;
        in = s < in ? s : in;
    }
    return in;
}

/* the arc's signed inside distance at (fx, fy), in the icon's units: the
 * ring's band within from..to, round capped at both ends */
float arc_in(float fx, float fy, const Icon::Arc &a)
{
    const float dx = fx - a.c.x, dy = fy - a.c.y;
    float b = std::atan2(dx, -dy) * 180 / kPi;   /* bearing of the pixel */
    float span = a.to - a.from;
    if (span >= 360)
        return a.half - std::fabs(std::sqrt(dx * dx + dy * dy) - a.r);
    while (b < a.from)
        b += 360;
    while (b >= a.from + 360)
        b -= 360;
    if (b <= a.from + span)
        return a.half - std::fabs(std::sqrt(dx * dx + dy * dy) - a.r);
    const Pt p0 = {a.c.x + bearing(a.from).x * a.r, a.c.y + bearing(a.from).y * a.r};
    const Pt p1 = {a.c.x + bearing(a.to).x * a.r, a.c.y + bearing(a.to).y * a.r};
    const float d0 = dist({fx, fy}, p0), d1 = dist({fx, fy}, p1);
    return a.half - (d0 < d1 ? d0 : d1);
}

/* Half-size distance digits, kept upright even on a mirrored ring. */
void exit_label(Canvas *c, unsigned number, int x, int y)
{
    const CardFont &font = card_font_distance();
    const int count = number >= 10 ? 2 : 1;
    for (int i = 0; i < count; ++i) {
        const unsigned digit = i + 1 == count ? number % 10 : number / 10;
        const CardGlyph *g = card_glyph(font, '0' + digit);
        if (!g)
            return;
        const int ox = x + (count == 1 ? 0 : i * 8 - 4) - (g->w + 2) / 4;
        const int oy = y - (g->h + 2) / 4;
        for (int py = 0; py < g->h; py += 2)
            for (int px = 0; px < g->w; px += 2) {
                unsigned sum = 0;
                for (int dy = 0; dy < 2 && py + dy < g->h; ++dy)
                    for (int dx = 0; dx < 2 && px + dx < g->w; ++dx)
                        sum += card_glyph_px(font, *g, px + dx, py + dy);
                c->blend(ox + px / 2, oy + py / 2, 255, 255, 255, sum / 1020.0f);
            }
    }
}

/* m's icon, drawn size x size pixels (48: the icon's own units) at ox, oy:
 * each pixel's centre taken back to the 48x48 drawing, and each edge's
 * distance to pixels again, so a smaller icon stays as smooth. */
void draw_shape(Canvas *c, const Icon &ic, int ox, int oy, int size, bool mirror, bool muted, bool secondary = false)
{
    const float k = size / 48.0f;   /* pixels per unit of the drawing */
    for (int y = 0; y < size; y++) {
        for (int x = 0; x < size; x++) {
            /* the pixel's centre, in the right-hand drawing */
            const float ux = (x + 0.5f) / k, fy = (y + 0.5f) / k;
            const float fx = mirror ? 48 - ux : ux;
            float white = 0, grey = 0;
            for (const Icon::Stroke &s : ic.strokes) {
                float d = 1e9f;
                for (size_t i = 0; i + 1 < s.pts.size(); i++) {
                    const float sd = seg_dist(fx, fy, s.pts[i], s.pts[i + 1]);
                    d = sd < d ? sd : d;
                }
                const float cov = edge((s.half - d) * k);
                float &dst = s.grey ? grey : white;
                dst = cov > dst ? cov : dst;
            }
            for (const Icon::Head &h : ic.heads) {
                const Pt t[3] = {h.tip, h.a, h.b};
                const float cov = edge(tri_in(fx, fy, t) * k);
                white = cov > white ? cov : white;
            }
            for (const Icon::Arc &a : ic.arcs) {
                const float cov = edge(arc_in(fx, fy, a) * k);
                float &dst = a.grey ? grey : white;
                dst = cov > dst ? cov : dst;
            }
            for (const Icon::Box &b : ic.boxes) {
                float in = fx - b.x0;
                in = b.x1 - fx < in ? b.x1 - fx : in;
                in = fy - b.y0 < in ? fy - b.y0 : in;
                in = b.y1 - fy < in ? b.y1 - fy : in;
                const float cov = edge(in * k);
                float &dst = b.grey ? grey : white;
                dst = cov > dst ? cov : dst;
            }
            for (const Icon::Disc &d : ic.discs) {
                const float cov = edge((d.r - dist({fx, fy}, d.c)) * k);
                white = cov > white ? cov : white;
            }
            /* grey under white: a road not taken shows only where the way
             * to go does not */
            if (grey > 0)
                c->blend(ox + x, oy + y, 118, 126, 140, grey);
            if (white > 0) {
                if (secondary)
                    c->blend(ox + x, oy + y, 212, 219, 229, white);
                else
                    c->blend(ox + x, oy + y, muted ? 118 : 255, muted ? 126 : 255, muted ? 140 : 255, white);
            }
        }
    }
}

void draw_icon(Canvas *c, const Maneuver &m, int ox, int oy, int size, bool secondary = false)
{
    bool mirror = false;
    const Icon ic = icon_of(m, size < 48, &mirror);
    draw_shape(c, ic, ox, oy, size, mirror, false, secondary);
}

// Shared lanes have one stem. Paint legal alternatives first, then
// the recommended branch on top, including its part of the stem.
void draw_lane(Canvas *c, const Lane &lane, int x, int y, int size = 28, bool paired = false)
{
    auto branch = [&](Lane::Direction d, bool muted) {
        Icon ic;
        if (d == Lane::UTurnLeft || d == Lane::UTurnRight)
            arrow(&ic, {{14, 44}, {14, 9}, {33, 9}, {33, 28}}, 9);
        else if (d == Lane::HardLeft || d == Lane::HardRight)
            arrow(&ic, {{12, 44}, {12, 10}, {31, 27}}, 9);
        else if (paired && (d == Lane::Left || d == Lane::Right)) {
            // Centre the whole silhouette, including the arrowhead.
            if (lane.alternatives.empty())
                arrow(&ic, {{13, 44}, {13, 14}, {26, 14}}, 9);
            else
                arrow(&ic, {{24, 44}, {24, 24}, {34, 24}}, 7);
        } else if (!lane.alternatives.empty() && (d == Lane::SlightLeft || d == Lane::SlightRight))
            arrow(&ic, {{24, 44}, {24, 30}, {37, 17}}, 7);
        else if (paired && (d == Lane::SlightLeft || d == Lane::SlightRight))
            arrow(&ic, {{15, 44}, {15, 28}, {29, 14}}, 8);
        else if (d == Lane::Straight)
            arrow(&ic, {{24, 45}, {24, 15}}, 0);
        else if (d == Lane::SlightLeft || d == Lane::SlightRight)
            arrow(&ic, {{18, 45}, {18, 31}, {29, 20}}, 9);
        else
            arrow(&ic, {{24, 45}, {24, 26}, {34, 26}}, 6);
        const bool left = d == Lane::Left || d == Lane::SlightLeft || d == Lane::HardLeft || d == Lane::UTurnLeft;
        draw_shape(c, ic, x, y, size, left, muted);
    };
    for (auto d : lane.alternatives)
        branch(d, true);
    branch(lane.direction, !lane.highlighted);
}

/* runs with the pen at x, the baseline at y */
void draw_line(Canvas *c, const std::vector<CardRun> &runs, int x, int y, uint8_t r, uint8_t g, uint8_t b)
{
    for (const CardRun &run : runs) {
        const CardGlyph &gl = *run.g;
        const int gx = x + (run.x16 + 8) / 16 + gl.x, gy = y + run.dy + gl.y;
        for (int py = 0; py < gl.h; py++)
            for (int px = 0; px < gl.w; px++) {
                const uint8_t a = card_glyph_px(*run.f, gl, px, py);
                if (a)
                    c->blend(gx + px, gy + py, r, g, b, a / 255.0f);
            }
    }
}

template <typename Kind>
bool hud_symbol(const HudArt &art, Canvas *canvas, Kind kind, int x, int y, bool muted = false)
{
    const uint8_t *alpha = art.mask(kind);
    if (!alpha)
        return false;
    const int size = (std::is_same<Kind, Lane::Direction>::value || std::is_same<Kind, unsigned>::value) ? 32 : 52;
    for (int dy = 0; dy < size; ++dy)
        for (int dx = 0; dx < size; ++dx)
            canvas->blend(x + dx, y + dy, 255, 255, 255,
                          (muted ? 0.38f : 1.f) * alpha[dy * size + dx] / 255.f);
    return true;
}

bool hud_maneuver(const HudArt &art, Canvas *c, const Maneuver &m, int x, int y)
{
    // A flat arrow cannot carry the exit number or additional roads.
    if (numbered_exit(m) || !m.other_angles.empty())
        return false;
    if (m.kind == Maneuver::Arrive || m.kind == Maneuver::ArriveLeft || m.kind == Maneuver::ArriveRight)
        return hud_symbol(art, c, 720, x, y);
    if (m.kind == Maneuver::Roundabout) {
        // Only use a fixed arrow for an exact exit bearing. Never round
        // another exit to one of the eight stock directions.
        const int angle = (m.exit_deg % 360 + 360) % 360;
        return hud_symbol(art, c, (m.clockwise ? 360 : 0) + angle, x, y);
    }
    return hud_symbol(art, c, m.kind, x, y);
}

bool hud_lane(const HudArt &art, Canvas *c, const Lane &lane, int x, int y)
{
    if (lane.alternatives.empty())
        return hud_symbol(art, c, lane.direction, x, y, !lane.highlighted);
    // BMW's compound arrows share a stem. Draw the recommended branch
    // last so the muted branches cannot dim that stem.
    auto includes = [&](Lane::Direction d) {
        return lane.direction == d ||
               std::find(lane.alternatives.begin(), lane.alternatives.end(), d) != lane.alternatives.end();
    };
    const bool straight = includes(Lane::Straight), left = includes(Lane::Left), right = includes(Lane::Right);
    if (size_t(straight + left + right) != lane.alternatives.size() + 1)
        return false;
    auto part = [&](Lane::Direction d) -> unsigned {
        if (lane.alternatives.size() == 2)
            return d == Lane::Straight ? 805 : d == Lane::Left ? 806 : 807;
        if (d == Lane::Straight)
            return 800;
        return (straight ? 801 : 803) + (d == Lane::Right);
    };
    for (auto d : lane.alternatives)
        if (!hud_symbol(art, c, part(d), x, y, true))
            return false;
    return hud_symbol(art, c, part(lane.direction), x, y, !lane.highlighted);
}

}  // namespace

static void marker_pixels(std::vector<uint8_t> *rgba, const HudArt *art)
{
    if (art) {
        rgba->assign(art->marker(), art->marker() + kHudMarkerW * kHudMarkerH * 4);
        return;
    }
    rgba->assign(kHudMarkerW * kHudMarkerH * 4, 0);
    Canvas c{rgba, kHudMarkerH, kHudMarkerW};
    // A soft blue falloff below the horizon, transparent at either end.
    for (int y = 0; y < 36; ++y) {
        const float v = 1.f - y / 36.f;
        for (int x = 0; x < 800; ++x) {
            const float u = (x + .5f) / 400.f - 1.f;
            const float a = (1.f - u * u * u * u) * v;
            c.blend(x, 36 + y, 67, 117, 220, .51f * a * a);
        }
    }
    // Facets meet along the centre ridge. Supersample the silhouette
    // and bevel together to leave no seam between them.
    for (int y = 4; y < 31; ++y) {
        for (int x = 368; x < 432; ++x) {
            unsigned n = 0, r = 0, g = 0, b = 0;
            for (int j = 0; j < 4; ++j) {
                for (int i = 0; i < 4; ++i) {
                    const float u = std::abs(x + (i + .5f) * .25f - 400.f) / 32.f;
                    const float v = y + (j + .5f) * .25f - 4.f;
                    const float back = 17.f + 7.f * u;
                    if (v < 24.f * u || v > back + 2.5f * (1.f - u * u))
                        continue;
                    ++n;
                    if (v > back) {
                        r += 108; g += 149; b += 219;
                    } else {
                        const float shade = v / 24.f;
                        r += unsigned((x < 400 ? 245 : 216) - 102 * shade);
                        g += unsigned((x < 400 ? 249 : 230) - 74 * shade);
                        b += unsigned(255 - 23 * shade);
                    }
                }
            }
            if (n)
                c.blend(x, y, r / n, g / n, b / n, n / 16.f);
        }
    }
}

void render_hud_marker(std::vector<uint8_t> *rgba, const HudArt *art)
{
    marker_pixels(rgba, art);
    // Both sets of artwork have an 800px horizon. Fade its ends before
    // the edges of the High3 grid, retaining the original centre pixels.
    for (unsigned y = 0; y < kHudMarkerH; ++y)
        for (unsigned x = 0; x < 224; ++x) {
            const unsigned k = x < 128 ? 0 : x - 128;
            for (unsigned col : {x, kHudMarkerW - 1 - x}) {
                auto &a = (*rgba)[4 * (y * kHudMarkerW + col) + 3];
                a = (a * k + 48) / 96;
            }
        }
}

void render_hud_guide(const Maneuver &m, std::vector<uint8_t> *rgba, const HudArt *art)
{
    rgba->clear();
    if (m.kind == Maneuver::None || m.kind == Maneuver::Other)
        return;

    rgba->assign(kHudGuideW * kHudGuideH * 4, 0);
    Canvas c{rgba, kHudGuideH, kHudGuideW};
    const bool lanes = m.has_lanes() && std::any_of(m.lanes.begin(), m.lanes.end(),
                                                   [](const Lane &l) { return l.highlighted; });
    // G65 projected mode sends a single step and a merged row. Keep the
    // main panel fixed as lane information comes and goes.
    const int x = kHudPivotX, y = kHudPivotY;
    if (!art || !hud_maneuver(*art, &c, m, x + 7, y + 7)) {
        draw_icon(&c, m, x + 7, y + 7, 52);
        if (numbered_exit(m))
            exit_label(&c, m.exit_number, x + 33, y + 34);
    }

    const int tx = x + 65, width = 221;
    const int baseline = y + (m.distance.empty() || m.road.empty() ? 42 : 27);
    auto text = [&](const std::string &value, int line, int left, int available, const CardFont &font) {
        int w = 0;
        const auto runs = card_line(font, value, available, &w);
        draw_line(&c, runs, left, line, 255, 255, 255);
        return w;
    };
    // Keep the existing packs and shaping for any script the optional
    // font does not cover. A line must never lose a glyph on a skin change.
    auto covered = [](const CardFont &font, const std::string &value) {
        for (auto cp : utf8_points(value))
            if (!card_glyph(font, cp))
                return false;
        return true;
    };
    auto face = [&](const std::string &value) -> const CardFont & {
        return art && covered(art->road(), value) ? art->road() : card_font_road();
    };
    if (!art && covered(card_font_distance(), m.distance)) {
        text(m.distance, baseline, tx, width, card_font_distance());
    } else {
        // Even the built-in distance face lacks some localised units.
        // Keep the number large and use the street fallback for the unit.
        const size_t split = m.distance.find(' ');
        const std::string number = m.distance.substr(0, split);
        if (!number.empty() && number.size() <= 7 && number.find_first_not_of("0123456789.,") == std::string::npos) {
            const int start = text(number, baseline, tx, width, art ? art->numbers() : card_font_distance()) + 6;
            if (split != std::string::npos && start < width) {
                const std::string unit = m.distance.substr(split + 1);
                text(unit, baseline, tx + start, width - start, face(unit));
            }
        } else {
            text(m.distance, baseline, tx, width, face(m.distance));
        }
    }
    text(m.road, m.distance.empty() ? baseline : y + 55, tx, width, face(m.road));

    if (!lanes)
        return;
    // Centre every row in the left column. At seven lanes the masks
    // abut but do not overlap, even during the turn's entry motion.
    const int pitch = m.lanes.size() == 7 ? 32 : 36;
    int lx = (int(kHudGuideW) - 32 - (int(m.lanes.size()) - 1) * pitch) / 2;
    const int ly = kHudGuideSplit + 2;
    for (const Lane &lane : m.lanes) {
        if (!art || !hud_lane(*art, &c, lane, lx, ly))
            draw_lane(&c, lane, lx, ly, 32, true);
        lx += pitch;
    }
}

bool maneuver_kind(const std::string &name, Maneuver::Kind *out)
{
    static const struct {
        const char *name;
        Maneuver::Kind kind;
    } kinds[] = {{"none", Maneuver::None},
                 {"straight", Maneuver::Straight},
                 {"slight_left", Maneuver::SlightLeft},
                 {"left", Maneuver::Left},
                 {"sharp_left", Maneuver::SharpLeft},
                 {"slight_right", Maneuver::SlightRight},
                 {"right", Maneuver::Right},
                 {"sharp_right", Maneuver::SharpRight},
                 {"uturn", Maneuver::UTurn},
                 {"uturn_right", Maneuver::UTurnRight},
                 {"keep_left", Maneuver::KeepLeft},
                 {"keep_right", Maneuver::KeepRight},
                 {"exit_left", Maneuver::ExitLeft},
                 {"exit_right", Maneuver::ExitRight},
                 {"roundabout", Maneuver::Roundabout},
                 {"arrive", Maneuver::Arrive},
                 {"arrive_left", Maneuver::ArriveLeft},
                 {"arrive_right", Maneuver::ArriveRight},
                 {"other", Maneuver::Other}};
    for (const auto &k : kinds)
        if (name == k.name) {
            *out = k.kind;
            return true;
        }
    return false;
}

bool maneuver_from_command(const std::map<std::string, std::string> &msg, Maneuver *out)
{
    Maneuver m;
    const auto kind = msg.find("kind");
    if (kind == msg.end() || !maneuver_kind(kind->second, &m.kind))
        return false;
    for (const auto &field : {std::make_pair("distance", &m.distance), {"road", &m.road},
                              {"arrival", &m.arrival}, {"remaining", &m.remaining}}) {
        const auto value = msg.find(field.first);
        if (value != msg.end())
            *field.second = value->second;
    }
    const auto exit = msg.find("exit");
    if (exit != msg.end())
        m.exit_deg = (int)(std::strtol(exit->second.c_str(), nullptr, 10) % 360);
    *out = m;
    return true;
}

static void plate(Canvas &c, int begin, int end, float rad)
{
    /* the plate: dark, a little see-through, its corners rounded */
    const unsigned h = c.h;
    for (int y = 0; y < (int)h; y++)
        for (int x = begin; x < end; x++) {
            const float fx = x + 0.5f, fy = y + 0.5f;
            const float cx = fx < begin + rad ? begin + rad : fx > end - rad ? end - rad : fx;
            const float cy = fy < rad ? rad : fy > h - rad ? h - rad : fy;
            const float d = std::sqrt((fx - cx) * (fx - cx) + (fy - cy) * (fy - cy));
            c.blend(x, y, 16, 20, 28, edge(rad - d) * 0.88f);
        }
}

// Keep the clock suffix in the smaller road font, as on the stock-size card.
static std::vector<CardRun> arrival_runs(const std::string &text, int *width)
{
    const size_t space = text.find(' ');
    auto runs = card_line(card_font_distance(), text.substr(0, space), 100, width);
    if (space != std::string::npos && !runs.empty()) {
        int suffix_w = 0;
        *width += 4;
        for (CardRun run : card_line(card_font_road(), text.substr(space + 1), 40, &suffix_w)) {
            run.x16 += *width * 16;
            runs.push_back(run);
        }
        *width += suffix_w;
    }
    return runs;
}

void render_trip_bar(const Maneuver &m, std::vector<uint8_t> *rgba, bool large)
{
    rgba->clear();
    if (m.kind == Maneuver::None || m.arrival.empty())
        return;
    const unsigned w = large ? kClockW : kTurnCardW, h = large ? kClockH : kTurnCardCompactH;
    // The cluster already supplies the dark background by the clock.
    // Balance the visible group without the map plate's outer padding.
    const int gap = large ? 30 : 24, lead = large ? 34 : 40;
    int tw = 0, dw = 0, lw = 0;
    std::vector<CardRun> time, left, distance;
    auto layout = [&](const CardFont &font) {
        time = large ? card_line(font, m.arrival, 220, &tw) : arrival_runs(m.arrival, &tw);
        left = card_line(font, m.remaining, large ? 220 : 100, &lw);
        distance = card_line(font, m.trip_distance, large ? 450 : 300, &dw);
        return lead + (large ? 0 : 14) + tw + (left.empty() ? 0 : gap + lw);
    };
    // Size all fields together before omitting an optional distance.
    int base = layout(large ? card_font_clock() : card_font_road());
    const bool smaller = large && base + (distance.empty() ? 0 : gap + dw) > (int)w;
    if (smaller)
        base = layout(card_font_trip());
    if (time.empty() || base > (int)w)
        return;
    if (base + gap + dw > (int)w)
        distance.clear();
    const int width = base + (distance.empty() ? 0 : gap + dw);
    const int baseline = smaller ? 31 : 33;
    const int start = ((int)w - width) / 2;
    rgba->assign(w * h * 4, 0);
    Canvas c{rgba, h, w};
    int x = start + lead;
    if (large) {
        // Integer-aligned checks stay legible at the cluster's native resolution.
        for (int y = 9; y < 35; ++y)
            for (int dx = 0; dx < 2; ++dx)
                c.blend(start + dx, y, 222, 230, 238, 1);
        for (int y = 0; y < 15; ++y)
            for (int dx = 0; dx < 20; ++dx)
                c.blend(start + 2 + dx, 9 + y, 222, 230, 238, (dx / 5 + y / 5) % 2 ? 0.32f : 1);
        draw_line(&c, time, x, baseline, 237, 242, 246);
    } else {
        plate(c, start, start + width, 10);
        Icon finish;
        flag(&finish, 5);
        draw_shape(&c, finish, start + 10, 5, 24, false, false);
        draw_line(&c, time, x, 25, 255, 255, 255);
    }
    x += tw;
    auto segment = [&](const std::vector<CardRun> &runs, int w) {
        if (runs.empty())
            return;
        for (int y = large ? 13 : 8; y < (large ? 31 : 26); ++y)
            c.blend(x + gap / 2, y, 96, 102, 112, 1);
        if (large)
            draw_line(&c, runs, x + gap, baseline, 237, 242, 246);
        else
            draw_line(&c, runs, x + gap, 24, 214, 222, 234);
        x += gap + w;
    };
    segment(distance, dw);
    segment(left, lw);
}

TurnCardSize render_turn_card(const Maneuver &m, std::vector<uint8_t> *rgba, bool compact, unsigned size_pct)
{
    if (size_pct < 75 || size_pct > 150)
        size_pct = 100;
    const unsigned w = size_pct <= 125 ? kTurnCardW : kTurnCardMaxW * 100 / size_pct;
    const CardFont &df = card_font_distance(), &rf = card_font_road();
    const auto roads = compact || m.kind == Maneuver::None ? std::vector<std::vector<CardRun>>() : card_wrap(rf, m.road, w - 74);
    const bool distance = !card_line(df, m.distance, w - 74, nullptr).empty();
    const bool arrival_row = !compact && m.kind != Maneuver::None && !card_line(rf, m.arrival, 100, nullptr).empty();
    const unsigned ordinary_h = kTurnCardH + (distance && roads.size() > 1 ? 22 : 0);
    const bool extra = !compact && (m.has_lanes() || m.following != Maneuver::None);
    // Two close turns share a grid. Reserve enough space for complete
    // distances and all the lane arrows before shortening either street.
    const std::string gap = m.following_distance.empty() ? "" : "+" + m.following_distance;
    const bool pair = !compact && distance && m.has_lanes() && m.next_lanes.size() >= 2 &&
                      m.next_lanes.size() <= kMaxLaneCount && m.following != Maneuver::None && !gap.empty();
    int first_w = 0, second_w = 0;
    std::vector<CardRun> first_distance, next_distance;
    if (pair) {
        first_distance = card_line(df, m.distance, 999, &first_w);
        next_distance = card_line(df, gap, 999, &second_w);
    }
    // Both rows share the divider. The distance starts after the main
    // icon, with 15 px between the end of the longer label and the street.
    const int distance_x = 53;
    const int street_x = std::max(145, distance_x + std::max(first_w, second_w) + 15);
    const int lane_room = (int)w - street_x - 8;
    const int count = (int)std::max(m.lanes.size(), m.next_lanes.size());
    const bool paired = pair && !first_distance.empty() && !next_distance.empty() && lane_room >= count * 22;
    const unsigned main_h = paired ? kTurnCardTextureH / 2 : ordinary_h;
    const unsigned extra_h = !extra ? 0 : paired ? main_h : main_h > kTurnCardH ? 32 : m.has_lanes() ? 38 : 42;
    const unsigned h = compact ? kTurnCardCompactH : main_h + extra_h + (arrival_row ? 32 : 0);
    const unsigned texture_h = compact ? kTurnCardCompactH : std::max(kTurnCardTextureH, h);
    const TurnCardSize size{w, texture_h, h};
    rgba->assign((size_t)w * texture_h * 4, 0);
    if (m.kind == Maneuver::None)
        return size;
    Canvas c{rgba, h, w};
    plate(c, 0, w, compact ? 10 : 12);
    if (compact) {
        // The compact card keeps arrival on the same line, after a divider.
        const int text_end = (int)w - 12, gap = 10;
        int arrival_w = 0, left_w = 0;
        const std::vector<CardRun> arrival = arrival_runs(m.arrival, &arrival_w);
        std::vector<CardRun> left = arrival.empty() ? std::vector<CardRun>() : card_line(rf, m.remaining, 100, &left_w);
        auto divider = [&](int x, int y0, int y1) {
            for (int y = y0; y < y1; y++)
                c.blend(x, y, 96, 102, 112, 1);
        };
        /* one line: the arrow smaller, then the distance in bold and the
         * road after it, on one baseline */
        draw_icon(&c, m, 6, 3, 28);
        int tx = 42;
        const int base = 25;
        if (numbered_exit(m)) {
            // The compact ring is too small for digits. Keep the ordinal by the icon.
            int width = 0;
            const auto number = card_line(rf, std::to_string(m.exit_number), 40, &width);
            draw_line(&c, number, 37, base, 255, 255, 255);
            tx = 37 + width + 14;
            divider(tx - 7, 8, 27);
        }
        int dw = 0, rw = 0;
        card_line(df, m.distance, 999, &dw);
        card_line(rf, m.road, 999, &rw);
        /* the time left only where the distance and some of the road (60 px,
         * or the whole of a shorter one) still fit */
        int seg_x = text_end - arrival_w - (left.empty() ? 0 : 8 + left_w);
        if (!left.empty() && tx + dw + gap + (rw < 60 ? rw : 60) > seg_x - 2 * gap) {
            left.clear();
            seg_x = text_end - arrival_w;
        }
        const int room_end = arrival.empty() ? text_end : seg_x - 2 * gap;
        const std::vector<CardRun> dist = card_line(df, m.distance, room_end - tx, &dw);
        draw_line(&c, dist, tx, base, 255, 255, 255);
        const int rx = dist.empty() ? tx : tx + dw + gap;
        if (arrival.empty() || room_end - rx >= 16) {   /* room for a letter and the ellipsis */
            const std::vector<CardRun> road = card_line(rf, m.road, room_end - rx, nullptr);
            draw_line(&c, road, rx, base, 200, 208, 220);
        }
        if (!arrival.empty()) {
            divider(seg_x - gap, 7, 28);
            draw_line(&c, arrival, seg_x, base, 255, 255, 255);
            if (!left.empty())
                draw_line(&c, left, text_end - left_w, base, 176, 182, 190);
        }
        return size;
    }
    if (extra && !paired) {
        for (int x = 12; x < (int)w - 12; ++x)
            c.blend(x, main_h, 74, 84, 99, 1);
        const int text_end = (int)w - 12;
        const int bottom = main_h + extra_h;
        const int inset = extra_h == 32 ? 1 : 4;
        const int n = m.has_lanes() ? (int)m.lanes.size() : 0;
        const int pitch = n ? std::min(46, ((int)w - 16) / n) : 0;
        if (!n) {
            Maneuver next;
            next.kind = m.following;
            const int side = extra_h == 32 ? 28 : 36;
            draw_icon(&c, next, 30 - side / 2, main_h + (extra_h - side) / 2 - 2, side);
            int width = 0;
            const auto distance = card_line(rf, gap, 112, &width);
            draw_line(&c, distance, 62, main_h + extra_h / 2 + 7, 222, 231, 244);
            const int x = 62 + width + 14;
            draw_line(&c, card_line(rf, m.following_road, text_end - x, nullptr),
                      x, main_h + extra_h / 2 + 7, 176, 182, 190);
        }
        for (int i = 0; i < n; ++i) {
            const Lane &lane = m.lanes[i];
            const int cx = (int)w / 2 + (2 * i + 1 - n) * pitch / 2;
            if (i)
                for (int y = main_h + 8; y < bottom - 8; ++y)
                    c.blend(cx - pitch / 2, y, 96, 102, 112, 1);
            draw_lane(&c, lane, cx - 14, main_h + inset);
            if (lane.highlighted)
                for (int x = cx - 12; x < cx + 12; ++x)
                    for (int y = bottom - 4; y < bottom - 1; ++y)
                        c.blend(x, y, 73, 198, 255, 1);
        }
    }
    if (paired) {
        for (int x = 12; x < (int)w - 12; ++x)
            c.blend(x, main_h, 80, 93, 110, 1);
        Maneuver next;
        next.kind = m.following;
        for (int r = 0; r < 2; ++r) {
            const int y = r ? main_h : 0;
            const auto &lanes = r ? m.next_lanes : m.lanes;
            const int n = (int)lanes.size();
            draw_icon(&c, r ? next : m, 4, y - 2, 46, r != 0);
            if (!r && numbered_exit(m))
                exit_label(&c, m.exit_number, 27, y + 22);
            if (r)
                draw_line(&c, next_distance, distance_x, y + 36, 212, 219, 229);
            else
                draw_line(&c, first_distance, distance_x, y + 36, 255, 255, 255);
            for (int dy = 9; dy < 46; ++dy)
                c.blend(street_x - 8, y + dy, 80, 93, 110, 1);
            int road_width = 0;
            const auto road = card_line(rf, r ? m.following_road : m.road, lane_room, &road_width);
            draw_line(&c, road, street_x + (lane_room - road_width) / 2, y + 20, 207, 216, 229);
            const int pitch = std::min(36, lane_room / n);
            const int side = 23, lane_size = std::min(side, pitch);
            const int top = y + (road.empty() ? 14 : 24);
            const int underline = lane_size / 2 - 1;
            for (int j = 0; j < n; ++j) {
                const int cx = street_x + (lane_room + (2 * j + 1 - n) * pitch) / 2;
                draw_lane(&c, lanes[j], cx - lane_size / 2, top + (side - lane_size) / 2, lane_size, true);
                if (lanes[j].highlighted)
                    for (int x = cx - underline; x < cx + underline; ++x)
                        for (int dy = side + 2; dy < side + 4; ++dy)
                            c.blend(x, top + dy, 73, 198, 255, 1);
            }
        }
    } else {
        draw_icon(&c, m, 6, 4, 48);
        if (numbered_exit(m))
            exit_label(&c, m.exit_number, 30, 29);
        // The main instruction uses all the width beside the arrow. The trip
        // times have their own row, so they cannot squeeze out the road name.
        if (distance)
            draw_line(&c, card_line(df, m.distance, w - 74, nullptr), 62, roads.empty() ? 37 : 27, 255, 255, 255);
        int baseline = distance ? 48 : roads.size() > 1 ? 27 : 37;
        for (const auto &road : roads) {
            draw_line(&c, road, 62, baseline, 200, 208, 220);
            baseline += 22;
        }
    }
    if (arrival_row) {
        for (int x = 12; x < (int)w - 12; x++)
            c.blend(x, main_h + extra_h, 96, 102, 112, 1);
        const int room = ((int)w - 36) / 2;
        int remaining_w = 0;
        const auto time = card_line(rf, m.arrival, room, nullptr);
        const auto remaining = card_line(rf, m.remaining, room, &remaining_w);
        draw_line(&c, time, 12, h - 10, 255, 255, 255);
        draw_line(&c, remaining, w - 12 - remaining_w, h - 10, 176, 182, 190);
    }
    return size;
}

}  // namespace woc
