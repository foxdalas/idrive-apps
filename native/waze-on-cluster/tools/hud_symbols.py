# SPDX-License-Identifier: GPL-3.0-or-later
"""Build a private HUD mask header from local SVG files. Requires librsvg, fonttools and Pillow."""
import io
from pathlib import Path
import subprocess
import sys

from PIL import Image
from fontTools.ttLib import TTFont
from card_font import emit, ROAD_CHARS


def table(kind, prefix, names, size):
    print("static const uint8_t *hud_mask(%s value) {" % kind)
    print("    switch (value) {")
    for key, name in names.items():
        svg = Path(sys.argv[1]) / (prefix + name + ".svg")
        png = subprocess.check_output(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)])
        image = Image.open(io.BytesIO(png)).convert("RGBA")
        if image.size != (size, size) or not image.getbbox():
            raise ValueError(svg)
        label = str(key) if kind in ("int", "unsigned") else kind.split("::")[0] + "::" + key
        print("    case %s: {" % label)
        print("        static const uint8_t alpha[] = {")
        data = image.getchannel("A").tobytes()
        for i in range(0, len(data), 32):
            print("            " + ",".join(map(str, data[i:i+32])) + ",")
        print("        };\n        return alpha;\n    }")
    print("    default: return nullptr;\n    }\n}")


turns = {"Straight": "straight_on_row"}
lanes = {"Straight": "straight"}
for side in ("Left", "Right"):
    for turn, symbol in [("", ""), ("Slight", "half_"), ("Sharp", "tight_"),
                         ("Keep", "fork_"), ("Exit", "branch_"), ("UTurn", "uturn_")]:
        key = "UTurn" if turn == "UTurn" and side == "Left" else turn + side
        turns[key] = symbol + side.lower() + "_row"
    lanes[side] = side.lower()
    lanes["Slight" + side] = "slant_" + side.lower()
table("Maneuver::Kind", "maneuver_arrows_", turns, 52)
table("Lane::Direction", "laneguiding_arrows_first_row_single_", lanes, 32)
# Separate integer keys for the two directions of circulation and compound lanes.
extra = {720: "maneuver_asset_destination_flag"}
for clockwise, side in enumerate(("r", "l")):
    for angle in range(0, 360, 45):
        suffix = "_" if clockwise and angle == 45 else ""
        extra[360 * clockwise + angle] = f"maneuver_arrows_roundabout_{side}_{angle}_arrow{suffix}"
for key, part in enumerate(("double_straight_pos_mid", "double_left_pos_down", "double_right_pos_down",
                            "double_left_pos_up", "double_right_pos_up", "triple_straight_long",
                            "triple_left_pos_mid", "triple_right_pos_mid")):
    extra[800 + key] = "laneguiding_arrows_first_row_" + part
table("int", "", {key: value for key, value in extra.items() if key < 800}, 52)
table("unsigned", "", {key: value for key, value in extra.items() if key >= 800}, 32)
for name, filename, chars in [
    ("HudRoad", "font_bmw_tn_ui_medium.otf", ROAD_CHARS),
    ("HudNumber", "font_bmw_numerals_ui_regular.otf", list(map(ord, " 0123456789.,?"))),
]:
    path = Path(sys.argv[1]).parent / filename
    with TTFont(path) as font:
        supported = font.getBestCmap()
        emit(name, str(path), 24, sorted(set(chars).intersection(supported)), sys.stdout.write)
