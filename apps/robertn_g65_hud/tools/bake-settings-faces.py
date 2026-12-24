#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Bake the settings page's larger faces into package/javascript/hud/settings-faces.bin.

    python3 tools/bake-settings-faces.py <fonts dir> package/javascript/hud/settings-faces.bin

Developer tool, not in the unit package. The settings page on the centre
display (javascript/settings/) draws its text from glyph atlases at the
sizes it shows them, so every glyph lands on whole pixels, unscaled. The
22 px BMW TN UI Regular and 24 px Medium faces come from hud/g65hud.bin;
this file adds BMW TN UI Medium at the page's other sizes. Input: the
donor set's font_bmw_tn_ui_medium.otf. Same format and glyph records as
bake-g65.py (whose face baking this reuses): "G65HUD" 01 00, a uint32 LE
header length, the JSON header and the deflated data. The app pins the
file's SHA-256 (settings/faces.js).
"""
import importlib.util, json, os, struct, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('bake_g65', os.path.join(HERE, 'bake-g65.py'))
bake_g65 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bake_g65)

# The page draws Latin, Cyrillic and Greek without shaping, like the HUD.
bake_g65.RANGES = [(0x20, 0x24F), (0x370, 0x3FF), (0x400, 0x4FF), (0x2010, 0x2027), (0x2030, 0x203A),
                   (0x20AC, 0x20AC), (0x2122, 0x2122), (0x2190, 0x2193)]

# name: (file, size px, line height px)
FACES = {
    'caption': ('font_bmw_tn_ui_medium.otf', 19, 26),
    'label': ('font_bmw_tn_ui_medium.otf', 29, 38),
    'title': ('font_bmw_tn_ui_medium.otf', 40, 52),
}


def bake(fonts):
    out = bake_g65.Out()
    head = {'source': 'BMW TN UI Medium via the G65-HUD-donor set, for the settings page'}
    head['faces'] = {k: bake_g65.face(out, os.path.join(fonts, f), size, line) for k, (f, size, line) in FACES.items()}
    j = json.dumps(head, separators=(',', ':'), sort_keys=True).encode()
    return b'G65HUD\x01\x00' + struct.pack('<I', len(j)) + j + zlib.compress(bytes(out.data), 9)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    blob = bake(sys.argv[1])
    open(sys.argv[2], 'wb').write(blob)
    print(len(blob), 'bytes')
