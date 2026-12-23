#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Bake the G65 sHUD artwork into package/javascript/hud/g65hud.bin.

    python3 tools/bake-g65.py <G65-HUD-donor dir> package/javascript/hud/g65hud.bin

Developer tool, not in the unit package. Needs fontTools, numpy, Pillow
and rsvg-convert on the host. Input, from the donor set:

  maneuver/*.svg     the G65 manoeuvre arrows (VectorDrawable as SVG),
                     baked at 52 px (primary panel) and 39 px (the
                     secondary panel's 0.75)
  laneguiding/*.svg  the G65 lane icons, first row at 32 px, second row
                     at 24 px (our next-junction row)
  fonts/*.otf        BMW TN UI Regular/Medium and BMW Numerals UI
                     Regular/Medium, at the four SHUD type tokens

Icons are stored as luminance and alpha (the SVGs are white and grey
fills with opacity), cropped to their ink; glyphs as 8-bit coverage,
cropped, with the advance and the font's pair kerning in pixels. The
file is "G65HUD" 01 00, a uint32 LE header length, the JSON header and
the deflated data. The app pins the file's SHA-256 (g65pack.js).
"""
import io, json, os, re, struct, subprocess, sys, tempfile, zlib

import numpy as np
from PIL import Image
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

FACES = {
    # SHUD type tokens (tokens/type/ag.json): size and line height in px.
    'standardtext': ('font_bmw_tn_ui_regular.otf', 22, 30),
    'mediumtext': ('font_bmw_tn_ui_medium.otf', 24, 33),
    'numbermedium': ('font_bmw_numerals_ui_regular.otf', 24, 33),
    'numberlarge': ('font_bmw_numerals_ui_medium.otf', 41, 56),
}
# Scripts drawn without shaping: Latin, Greek, Cyrillic, Vietnamese
# Latin, punctuation, letterlike symbols and arrows.
RANGES = [(0x20, 0x24F), (0x370, 0x3FF), (0x400, 0x52F), (0x1E00, 0x1EFF), (0x2010, 0x206F),
          (0x20A0, 0x20CF), (0x2100, 0x214F)]
# Kerning pairs kept: both glyphs in Basic Latin, Latin-1 or basic Cyrillic.
KERN = set(range(0x20, 0x7F)) | set(range(0xC0, 0x100)) | set(range(0x410, 0x450))


def rsvg(svg, w, h):
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, 'in.svg')
        with open(src, 'w') as f:
            f.write(svg)
        png = subprocess.run(['rsvg-convert', '-w', str(w), '-h', str(h), src], check=True,
                             stdout=subprocess.PIPE).stdout
    return np.array(Image.open(io.BytesIO(png)).convert('RGBA'), dtype=np.uint8)


def crop(alpha):
    ys, xs = np.nonzero(alpha)
    if not len(xs):
        return 0, 0, 0, 0
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


class Out:
    def __init__(self):
        self.data = bytearray()

    def put(self, b):
        off = len(self.data)
        self.data += b
        return off


def icons(out, folder, prefix, sizes):
    table = {}
    for f in sorted(os.listdir(folder)):
        if not f.endswith('.svg'):
            continue
        name = f[len(prefix):-4]
        svg = open(os.path.join(folder, f)).read()
        for key, size in sizes(name):
            px = rsvg(svg, size, size).astype(np.uint32)
            a = px[:, :, 3]
            # PNG alpha is straight: keep the fill's luminance and coverage.
            lum = ((px[:, :, 0] * 2126 + px[:, :, 1] * 7152 + px[:, :, 2] * 722) // 10000).astype(np.uint8)
            x0, y0, x1, y1 = crop(a)
            la = np.stack([lum[y0:y1, x0:x1], a[y0:y1, x0:x1].astype(np.uint8)], axis=2)
            table.setdefault(name, {})[key] = [size, x0, y0, x1 - x0, y1 - y0, out.put(la.tobytes())]
    return table


def kerning(font, cmap):
    """Pair kerning (GPOS PairPos, format 1 and 2), in font units."""
    rev = {}
    for cp, g in cmap.items():
        if cp in KERN:
            rev.setdefault(g, []).append(cp)
    pairs = {}
    if 'GPOS' not in font:
        return pairs
    gpos = font['GPOS'].table
    for lookup in gpos.LookupList.Lookup:
        subs = lookup.SubTable
        if lookup.LookupType == 9:
            subs = [s.ExtSubTable for s in subs if s.ExtensionLookupType == 2]
        elif lookup.LookupType != 2:
            continue
        for st in subs:
            cov = st.Coverage.glyphs
            if st.Format == 1:
                for i, first in enumerate(cov):
                    if first not in rev:
                        continue
                    for rec in st.PairSet[i].PairValueRecord:
                        v = getattr(rec.Value1, 'XAdvance', 0) if rec.Value1 else 0
                        if v and rec.SecondGlyph in rev:
                            for a in rev[first]:
                                for b in rev[rec.SecondGlyph]:
                                    pairs.setdefault((a, b), v)
            elif st.Format == 2:
                c1, c2 = st.ClassDef1.classDefs, st.ClassDef2.classDefs
                for first in cov:
                    if first not in rev:
                        continue
                    row = st.Class1Record[c1.get(first, 0)].Class2Record
                    for second, cps in rev.items():
                        rec = row[c2.get(second, 0)]
                        v = getattr(rec.Value1, 'XAdvance', 0) if rec.Value1 else 0
                        if v:
                            for a in rev[first]:
                                for b in cps:
                                    pairs.setdefault((a, b), v)
    return pairs


def face(out, path, size, line):
    font = TTFont(path)
    upm = font['head'].unitsPerEm
    s = size / upm
    cmap = {cp: g for cp, g in font.getBestCmap().items() if any(a <= cp <= b for a, b in RANGES)}
    gs = font.getGlyphSet()
    hmtx = font['hmtx']
    asc, desc = font['hhea'].ascent * s, -font['hhea'].descent * s
    cell = int(size * 2.2)
    pad = int(size * .6)
    cps = sorted(cmap)
    cols = 32
    rows = (len(cps) + cols - 1) // cols
    parts = []
    for i, cp in enumerate(cps):
        pen = SVGPathPen(gs)
        gs[cmap[cp]].draw(pen)
        d = pen.getCommands()
        if not d:
            continue
        ox, oy = (i % cols) * cell + pad, (i // cols) * cell + pad + int(round(asc))
        parts.append('<path transform="translate(%d %d) scale(%r %r)" d="%s"/>' % (ox, oy, s, -s, d))
    W, H = cols * cell, rows * cell
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">'
           '<g fill="#ffffff">%s</g></svg>') % (W, H, W, H, ''.join(parts))
    atlas = rsvg(svg, W, H)[:, :, 3]
    glyphs = {}
    for i, cp in enumerate(cps):
        adv = hmtx[cmap[cp]][0] * s
        cx, cy = (i % cols) * cell, (i // cols) * cell
        block = atlas[cy:cy + cell, cx:cx + cell]
        x0, y0, x1, y1 = crop(block)
        off = out.put(block[y0:y1, x0:x1].tobytes()) if x1 > x0 else 0
        # x, y of the bitmap relative to the pen and the baseline.
        glyphs[str(cp)] = [round(adv, 3), x0 - pad, y0 - pad - int(round(asc)), x1 - x0, y1 - y0, off]
    kern = {'%d,%d' % k: round(v * s, 3) for k, v in kerning(font, cmap).items()}
    return {'size': size, 'line': line, 'ascent': round(asc, 3), 'descent': round(desc, 3),
            'glyphs': glyphs, 'kern': kern}


def bake(donor):
    out = Out()
    head = {'source': 'G65 sHUD (ThemesBmw, SlopeHud) via the G65-HUD-donor set'}
    head['maneuver'] = icons(out, os.path.join(donor, 'maneuver'), 'maneuver_arrows_',
                             lambda n: [('primary', 52), ('secondary', 39)])
    head['lanes'] = icons(out, os.path.join(donor, 'laneguiding'), 'laneguiding_arrows_',
                          lambda n: [('icon', 32 if n.startswith('first_row') else 24)])
    head['faces'] = {k: face(out, os.path.join(donor, 'fonts', f), size, line)
                     for k, (f, size, line) in FACES.items()}
    j = json.dumps(head, separators=(',', ':'), sort_keys=True).encode()
    return b'G65HUD\x01\x00' + struct.pack('<I', len(j)) + j + zlib.compress(bytes(out.data), 9)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    blob = bake(sys.argv[1])
    open(sys.argv[2], 'wb').write(blob)
    print(len(blob), 'bytes')
