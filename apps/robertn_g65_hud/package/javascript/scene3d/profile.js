// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Where the scene's look comes from when two sources disagree.
//
// 'scene': the scene file's own values (its interface and uniform
// defaults, colour tokens included). Reference captures of the G65 scene,
// rendered from the file with its logic running, show exactly these, and
// the parity test (test/scene3d_parity.js) holds our scene to them.
//
// 'app': what the donor G65 app writes over them at run time (its
// AppSettingsModel and SHUD road configuration, and its colour palette as
// tokens030.js exports it). Not captured anywhere we can compare with.
//
// Each entry names both values; PROFILE picks one set for all of them.
const PROFILE = 'scene';
const VALUES = {
    // Colour tokens: the scene file's Interface_ColorTokens first, or the
    // app palette first (e.g. TarmacBright 23,31,50 vs 81,89,115).
    sceneTokensFirst: { scene: true, app: false },
    // Lane marking dashes, metres: Interface_RoadSegments BoundaryMarkings
    // (period 9, paint 0.333 of it) vs ShudHigh (12.5 paint, 25 gap).
    dash: { scene: { length: 9 * 0.333, spacing: 9 * (1 - 0.333) }, app: { length: 12.5, spacing: 25 } },
    // The iconic element's PitchAngle, degrees: scene default 0 vs the
    // app's tilt -2.
    iconTilt: { scene: 0, app: -2 },
    // The ACC target bracket (Interface_Rabbits ACC_Target defaults vs the
    // app's rabbit settings): length, width, thickness, hover, glow fade,
    // glow intensity.
    accTarget: { scene: { length: 6.651851654052734, width: 2.3777778148651123, thickness: 0.025, hover: 0.075,
        glowFade: 0.5, glowIntensity: 0.1 },
    app: { length: 9, width: 2, thickness: 0.1, hover: 0.075, glowFade: 3, glowIntensity: 0.35 } },
    // The guiding ribbon, metres: Interface_Guiding CommonSettings (half
    // width 0.5, thickness 0.1) vs the app's guiding settings (0.8, 0.2).
    guiding: { scene: { width: 0.5, thickness: 0.1 }, app: { width: 0.8, thickness: 0.2 } },
    // LSA lines: Interface_LSA_Lines CommonSettings and LSA defaults vs
    // the app's LSA settings.
    lsa: { scene: { thickness: 0.05, edgeWidth: 0.05, glowFade: 0.5, fadeMax: 0.1 },
        app: { thickness: 0.025, edgeWidth: 0.01, glowFade: 5, fadeMax: 0.5 } },
    // The ALC arrow: Interface_ALC_Arrow Arrow defaults vs the app's
    // arrow settings.
    alc: { scene: { tipLength: 5, tipWidth: 2.5, tailWidth: 0.55, hover: 0.05, thickness: 0.025, glowFade: 0.6,
        glowIntensity: 0.35 },
    app: { tipLength: 4, tipWidth: 4, tailWidth: 0.5, hover: 0.2, thickness: 0.075, glowFade: 0.1, glowIntensity: 0.15 } }
};
function value(name) { return VALUES[name][PROFILE]; }
module.exports = { PROFILE, VALUES, value };
