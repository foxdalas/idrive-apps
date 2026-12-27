// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the settings page shows and how its focus moves. Every setting of
// app-spec.json is on exactly one row (test/settings_model.js). Rows of
// kind 'info' and 'action' are the page's own.

const GROUPS = [
    { id: 'display', name: 'Display', hint: 'On, over BMW, start', icon: 'display', rows: [
        { key: 'projection', label: 'Show G65 HUD', desc: 'Our picture on the windshield',
            help: 'Off gives the windshield back to BMW\'s own head-up display. Safety warnings always stay BMW\'s.' },
        { key: 'overStock', label: 'Show over BMW content', desc: 'BMW pop-ups give way to ours',
            help: 'While BMW shows its own navigation, a pop-up or a list, the app asks the car for the HUD instead of waiting. Its own navigation gives way only to a turn. The car decides; BMW safety warnings are never covered.' },
        { key: 'motion', label: 'Animate', desc: 'Guidance and traffic move smoothly',
            help: 'Off draws each change at once. Saves a little work on the head unit.' },
        { key: 'autoStart', label: 'Start with the car', desc: 'No need to open the app first',
            help: 'The HUD starts as soon as the head unit is up. Off: opening this page starts it.' }
    ] },
    { id: 'navigation', name: 'Navigation', hint: 'Turns, streets, cameras', icon: 'turn', rows: [
        { key: 'navDirections', label: 'Turn guidance', desc: 'When it shows',
            help: 'Entire route keeps the next turn up all the time. Near turns shows it only as you get close.' },
        { key: 'street', label: 'Street names', desc: 'The street you turn into',
            help: 'Shown under the distance to the turn.' },
        { key: 'bmwCameras', label: 'Camera alerts', desc: 'BMW\'s speed and red-light cameras',
            help: 'Cameras from BMW\'s own navigation data, in the G65 look.' },
        { key: 'positionMarker', label: 'Position without a route', desc: 'Your car on the road ahead',
            help: 'Draws where you are even when no route is set.' }
    ] },
    { id: 'lanes', name: 'Lanes', hint: 'Lane guidance', icon: 'lanes', rows: [
        { key: 'lanes', label: 'Lane guidance', desc: 'Which lanes lead to your turn',
            help: 'Lanes to take are white, the others dim.' },
        { key: 'laneBargraph', label: 'Countdown bar', desc: 'Distance left to the junction', needs: 'lanes',
            help: 'A short bar beside the lanes empties as you get to the junction.' },
        { key: 'laneSecondRow', label: 'Next junction', desc: 'A small second row of lanes', needs: 'lanes',
            help: 'When two junctions follow closely, the lanes for the second one come beside the first. The G65 does not show them.' },
        { key: 'laneCcp', label: 'Your lane', desc: 'Marks the lane you drive in', needs: 'lanes',
            help: 'An arrow under your lane, and one that runs to the lane to take. Needs the car to know your lane; not every car does.' }
    ] },
    { id: 'road', name: 'Road view', hint: 'The road ahead', icon: 'road', rows: [
        { key: 'roadView', label: 'Road view (experimental)', desc: 'The road and cars ahead',
            help: 'Drawn from the car\'s own driving assistant, as on the G65. Needs fresh signals: an empty picture never means the road is clear.' },
        { key: 'accStatus', label: 'Cruise control', desc: 'The car you follow and the gap', needs: 'roadView',
            help: 'Shows the car ahead that adaptive cruise control keeps its distance to. Only with Road view.' },
        { key: 'hideSpeedTest', label: 'Hide BMW speed (test)', desc: 'A test while the car stands',
            help: 'A test: covers BMW\'s speed on the windshield while the car stands. Off again as soon as the car moves, and at every start.' },
        { key: 'recordRoad', label: 'Record road data', desc: 'Into the HUD log, for the developers',
            help: 'Writes what the car tells us about the road. Send the log to help the road view along.' }
    ] },
    { id: 'calls', name: 'Calls', hint: 'Phone on the HUD', icon: 'call', rows: [
        { key: 'calls', label: 'Calls on the HUD', desc: 'Who is calling, and the call time',
            help: 'Incoming and current calls in the G65 look, while BMW\'s own call pop-up gives way.' },
        { kind: 'action', id: 'demoCall', label: 'Preview a call', desc: 'An example call on the preview',
            help: 'Shows an example call card on the preview at the right. Nothing is sent to the windshield.' }
    ] },
    { id: 'look', name: 'Colours', hint: 'The G65 theme', icon: 'look', rows: [
        { key: 'theme', label: 'Theme', desc: 'As a G65 mode',
            help: 'The colours of a G65 mode: the light under a turn, and the road. Efficient is the G65\'s own first choice. The car does not tell us its mode, so it does not change with it.' },
        { key: 'themeColour', label: 'Your colour', desc: 'Light under a turn', needs: 'theme', needsValue: 'personal',
            needsText: 'Needs Personal', swatches: true,
            help: 'The G65\'s 20 colours for the Personal theme. The road has the same tint with each of them.' }
    ] },
    { id: 'about', name: 'About', hint: 'Version and log', icon: 'about', rows: [
        { kind: 'info', id: 'version', label: 'Version', desc: 'G65 HUD for iDrive 7',
            help: 'Requires Cluster renderer. Works with or without Maps on cluster.' },
        { kind: 'info', id: 'status', label: 'Status', desc: 'What the HUD does now',
            help: 'The same status as on the classic settings list.' },
        { kind: 'action', id: 'log', label: 'HUD log', desc: 'Save it for the developers',
            help: 'Opens the HUD log: the latest events, and a QR code to download the saved logs over the car hotspot.' },
        { kind: 'action', id: 'list', label: 'Classic list', desc: 'The same settings as a BMW list',
            help: 'The settings as a plain BMW list, for the controller without the touch screen.' }
    ] }
];

// Whether a row does nothing now, for another setting it needs.
function lacks(row, get) {
    return !!row.needs && (row.needsValue === undefined ? !get(row.needs) : get(row.needs) !== row.needsValue);
}
// Rows with their setting's schema item.
function groups(spec) {
    const by = {};
    for (const s of spec.settings) by[s.key] = s;
    return GROUPS.map((g) => Object.assign({}, g, { rows: g.rows.map((r) => {
        if (r.kind) return Object.assign({}, r);
        const item = by[r.key];
        if (!item) throw new Error('No setting ' + r.key);
        return Object.assign({ kind: item.type === 'choice' ? 'choice' : 'bool', item,
            options: item.options ? item.options.map((o) => ({ value: o[0], label: o[1] })) : null }, r);
    }) }));
}

// The focus: a group and a row in it. Turning the controller walks the
// rows and runs on into the next group; tilting left or right switches
// group (on a choice row: its option).
class Focus {
    constructor(list) {
        this.list = list;
        this.group = 0;
        this.row = 0;
        this.memory = list.map(() => 0);
    }
    current() { return this.list[this.group].rows[this.row]; }
    select(group, row) {
        group = Math.max(0, Math.min(this.list.length - 1, group));
        const rows = this.list[group].rows.length;
        row = row == null ? this.memory[group] : row;
        row = Math.max(0, Math.min(rows - 1, row));
        const changed = group !== this.group || row !== this.row;
        this.group = group; this.row = row;
        this.memory[group] = row;
        return changed;
    }
    // Steps: + down, - up. Stops at the first and the last row of the page.
    move(steps) {
        let g = this.group, r = this.row;
        while (steps > 0) {
            if (r + 1 < this.list[g].rows.length) r++;
            else if (g + 1 < this.list.length) { g++; r = 0; } else break;
            steps--;
        }
        while (steps < 0) {
            if (r > 0) r--;
            else if (g > 0) { g--; r = this.list[g].rows.length - 1; } else break;
            steps++;
        }
        return this.select(g, r);
    }
    switchGroup(dir) {
        const g = this.group + dir;
        if (g < 0 || g >= this.list.length) return false;
        return this.select(g, null);
    }
}

module.exports = { GROUPS, groups, lacks, Focus };
