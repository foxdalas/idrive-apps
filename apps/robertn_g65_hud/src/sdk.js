// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// This is the only module linked with the unit's own SDK. Load the drawing
// engine from normal files so the navigation art and fonts keep their paths.
process.emit('robertn_g65_hud:sdk', {
    OnlineApp: require('oap-sdk/src/core/OnlineApp.js'),
    logging: require('oap-sdk/src/logging/logging')
});
