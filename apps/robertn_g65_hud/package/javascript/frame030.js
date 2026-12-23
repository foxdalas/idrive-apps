// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Where the G65's 800 x 240 HUD frame sits in our 800 x 480 HUD slot: one
// origin for every G65 overlay (manoeuvre panels, lane row, CCP, dock) and
// for the 3D scene. Unscaled, at y 46, so the frame, [0,800) x [46,286),
// ends exactly where KOMBI's own speed and limit sign begin (y 286); its
// horizontal centre stays at x 400. A slot position is the G65 position
// plus this origin.
const G65_FRAME = Object.freeze({ x: 0, y: 46, w: 800, h: 240 });
// KOMBI's own speed and limit sign in the slot (inclusive): nothing of ours
// may reach it.
const KOMBI = Object.freeze({ x0: 157, y0: 286, x1: 397, y1: 377 });
module.exports = { G65_FRAME, KOMBI };
