// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
let sdk;
const receive = (api) => { sdk = api; };
process.once('robertn_g65_hud:sdk', receive);
try {
    require('./app.js'); // generated on the head unit
} finally {
    process.removeListener('robertn_g65_hud:sdk', receive);
}
if (!sdk || !sdk.OnlineApp || !sdk.logging) throw new Error('Missing local OAP SDK');
require('./main')(sdk);
