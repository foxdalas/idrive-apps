# SPDX-License-Identifier: GPL-3.0-or-later
"""Build a private, data-only SHUD030 v1 pack from local masks and fonts."""
import argparse
import hashlib
import io
from pathlib import Path
import struct
import subprocess

from PIL import Image
from fontTools.ttLib import TTFont
from card_font import glyphs, ROAD_CHARS


def mask(svg, size):
    png = subprocess.check_output(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)])
    image = Image.open(io.BytesIO(png)).convert("RGBA")
    if image.size != (size, size) or not image.getbbox():
        raise ValueError(svg)
    return image.getchannel("A").tobytes()


def font_data(path, chars):
    with TTFont(path) as font:
        supported = font.getBestCmap()
        ascent, descent, rows = glyphs(str(path), 24, sorted(set(chars).intersection(supported)))
    if (ascent, descent) != (26, 7):
        raise ValueError(f"{path}: unexpected metrics")
    table, bits = bytearray(), bytearray()
    for cp, adv, x, y, w, h, packed in rows:
        table += struct.pack("<HhbbBBI", cp, round(adv * 16), x, y, w, h, len(bits))
        bits += packed
    return table + bits


def pack(icons, marker):
    if len(marker) != 800 * 72 * 4:
        raise ValueError("the marker must be an 800 x 72 RGBA strip")
    out = bytearray(b"SHUD030\1" + marker)
    # Fixed order shared with src/hud_art.cpp. The two circulation
    # directions use distinct masks even when the bearing is the same.
    for name in ("straight_on", "half_left", "left", "tight_left", "half_right", "right", "tight_right",
                 "uturn_left", "uturn_right", "fork_left", "fork_right", "branch_left", "branch_right"):
        out += mask(icons / f"maneuver_arrows_{name}_row.svg", 52)
    for side in ("r", "l"):
        for angle in range(0, 360, 45):
            suffix = "_" if side == "l" and angle == 45 else ""
            out += mask(icons / f"maneuver_arrows_roundabout_{side}_{angle}_arrow{suffix}.svg", 52)
    out += mask(icons / "maneuver_asset_destination_flag.svg", 52)
    for part in ("single_straight", "single_left", "single_slant_left", "single_right", "single_slant_right",
                 "double_straight_pos_mid", "double_left_pos_down", "double_right_pos_down",
                 "double_left_pos_up", "double_right_pos_up", "triple_straight_long",
                 "triple_left_pos_mid", "triple_right_pos_mid"):
        out += mask(icons / f"laneguiding_arrows_first_row_{part}.svg", 32)
    out += font_data(icons.parent / "font_bmw_tn_ui_medium.otf", ROAD_CHARS)
    out += font_data(icons.parent / "font_bmw_numerals_ui_regular.otf", list(map(ord, " 0123456789.,?")))
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("icons", type=Path)
    parser.add_argument("marker", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = pack(args.icons, args.marker.read_bytes())
    digest = hashlib.sha256(data).hexdigest()
    if digest != "7e0da661cf1823eba9266cd7c62b47fd9d067e1ef7337e570427d466feba8ec7":
        parser.error(f"{digest}: unrecognised SHUD030 v1 art. Check inputs and rasterizer versions.")
    args.output.write_bytes(data)
    print(f"{digest}  {args.output}")
