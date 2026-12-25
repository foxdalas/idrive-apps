#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Bake the G65 dock row's artwork into package/javascript/hud/dock030.bin.

    python3 tools/bake-dock.py <fonts dir> <svg dir> package/javascript/hud/dock030.bin

Developer tool, not in the unit package. Needs what bake-g65.py needs.
Input, from the donor set: the BMW Numerals UI Medium and BMW TN UI Regular
faces, and adas_acc_speed_icon.svg and adas_limit_icon.svg (VectorDrawable
as SVG, 72 x 72).

One 8-bit coverage atlas, drawn by dockrow030.js: a row of digits a face,
the two unit words, the two icons at 32 px. Cells keep 2 px around the ink
(bilinear sampling). The file is "G65HUD" 01 00, a uint32 LE header length,
the JSON header and the deflated atlas, as g65hud.bin; dockrow030.js pins
its SHA-256.

Header: atlas [w, h]; faces { name: { size, advance (px), mid: the middle
of the line box above the baseline, y, h, up (the cell's top above the
baseline), cells: [[x, w, left bearing] ...] by digit } }; words { text:
[x, y, w, h, left, up, mid] }; icons { name: [x, y, size] }.
"""
import importlib.util, json, os, struct, sys, zlib

import numpy as np
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('bake_g65', os.path.join(HERE, 'bake-g65.py'))
g65 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g65)

DP = 390 / 160
NUMERALS, TEXT = 'font_bmw_numerals_ui_medium.otf', 'font_bmw_tn_ui_regular.otf'
# The G65's sizes in sp (dock-spec: 16.4, 12.3, 8.5, 9).
FACES = {'speed': (NUMERALS, 16.4 * DP), 'set': (NUMERALS, 12.3 * DP), 'sign': (TEXT, 8.5 * DP)}
UNIT = (TEXT, 9 * DP)
WORDS = ['km/h', 'mph']
ICONS = {'acc': 'adas_acc_speed_icon.svg', 'sld': 'adas_limit_icon.svg'}
ICON, PAD, W = 32, 2, 512


def draw(font, text, size):
    """The word's coverage, its left bearing, top above the baseline."""
    s, cmap, gs = size / font['head'].unitsPerEm, font.getBestCmap(), font.getGlyphSet()
    x, parts, box = PAD + 4, [], int(size * 2)
    for ch in text:
        pen = SVGPathPen(gs)
        gs[cmap[ord(ch)]].draw(pen)
        parts.append('<path transform="translate(%r %d) scale(%r %r)" d="%s"/>' % (x, box, s, -s, pen.getCommands()))
        x += font['hmtx'][cmap[ord(ch)]][0] * s
    w, h = int(x) + 8, box * 2
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d"><g fill="#fff">%s</g></svg>'
           % (w, h, w, h, ''.join(parts)))
    a = g65.rsvg(svg, w, h)[:, :, 3]
    x0, y0, x1, y1 = g65.crop(a)
    return a[y0:y1, x0:x1], x0 - PAD - 4, box - y0


def middle(font, size):
    h, s = font['hhea'], size / font['head'].unitsPerEm
    return (h.ascent + h.descent) / 2 * s


def bake(fonts, svgs):
    head, rows, y = {'faces': {}, 'words': {}, 'icons': {}}, [], 0
    load = {f: TTFont(os.path.join(fonts, f)) for f in (NUMERALS, TEXT)}

    def shelf(items):
        nonlocal y
        x, h, out = 0, max(a.shape[0] for a in items) + 2 * PAD, []
        for a in items:
            if x + a.shape[1] + 2 * PAD > W:
                raise SystemExit('the atlas is too narrow')
            rows.append((x + PAD, y + PAD, a))
            out.append(x)
            x += a.shape[1] + 2 * PAD
        y += h
        return out, y - h, h

    for name, (file, size) in FACES.items():
        font = load[file]
        g = [draw(font, d, size) for d in '0123456789']
        up = max(t for _, _, t in g)
        # One top for the row, so a digit's cell needs no height of its own.
        cells = [np.vstack([np.zeros((up - t, a.shape[1]), np.uint8), a]) for a, _, t in g]
        xs, top, h = shelf(cells)
        head['faces'][name] = {'size': round(size, 3), 'advance': round(font['hmtx'][font.getBestCmap()[48]][0] * size / 1000, 3),
            'mid': round(middle(font, size), 3), 'y': top, 'h': h, 'up': up + PAD,
            'cells': [[x, a.shape[1] + 2 * PAD, l - PAD] for x, a, (_, l, _) in zip(xs, cells, g)]}
    font = load[UNIT[0]]
    g = [draw(font, w, UNIT[1]) for w in WORDS]
    icons = [g65.rsvg(open(os.path.join(svgs, f)).read(), ICON, ICON)[:, :, 3] for f in ICONS.values()]
    xs, top, _ = shelf([a for a, _, _ in g] + icons)
    for w, x, (a, l, t) in zip(WORDS, xs, g):
        head['words'][w] = [x, top, a.shape[1] + 2 * PAD, a.shape[0] + 2 * PAD, l - PAD, t + PAD, round(middle(font, UNIT[1]), 3)]
    for n, x in zip(ICONS, xs[len(g):]):
        head['icons'][n] = [x + PAD, top + PAD, ICON]
    atlas = np.zeros(((y + 3) // 4 * 4, W), np.uint8)
    for x, t, a in rows:
        atlas[t:t + a.shape[0], x:x + a.shape[1]] = a
    head['atlas'] = [W, atlas.shape[0]]
    j = json.dumps(head, separators=(',', ':'), sort_keys=True).encode()
    return b'G65HUD\x01\x00' + struct.pack('<I', len(j)) + j + zlib.compress(atlas.tobytes(), 9)


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    blob = bake(sys.argv[1], sys.argv[2])
    open(sys.argv[3], 'wb').write(blob)
    print(len(blob), 'bytes')
