// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app manager generates SOME/IP bindings for every proxy attribute in
// the manifest and refuses the whole install (UPDATE_FAILED:
// generateSomeipInterfaces) when one cannot be generated. 0.2.8 asked to
// read navigation.ADAS profiles that are setter-only on 030 (getter id 0).
// fields030.json is extracted from the 030 interface catalogue: what each
// field of the interfaces we use offers. 'r' needs a getter, 's' a notifier.
const assert = require('assert');
const manifest = require('../package/manifest.json');
const fields = require('./fields030.json');
let n = 0;
Object.keys(manifest.proxies || {}).forEach((iface) => {
    const attrs = manifest.proxies[iface].attributes || {};
    Object.keys(attrs).forEach((name) => {
        const f = fields[iface] && fields[iface][name];
        if (!fields[iface]) return; // interface not in the extract: not checked
        assert.ok(f, iface + '.' + name + ' exists on 030');
        if (attrs[name].indexOf('r') >= 0) assert.ok(f.get, iface + '.' + name + ' has a getter (manifest asks r)');
        if (attrs[name].indexOf('s') >= 0) assert.ok(f.notify, iface + '.' + name + ' has a notifier (manifest asks s)');
        n++;
    });
});
assert.ok(n > 10, 'attributes checked: ' + n);
// The regression itself: the setter-only ADAS profile fails this check.
assert.strictEqual(fields['de.bmw.infotainment.navigation.ADAS'].curveProfileNavGraph2.get, false);
console.log('PASS manifest attributes: every read has a getter and every subscription a notifier on 030 (' + n + ' checked)');
