// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Offline only. Usage: node tools/replay-road.js cluster-render.log [new-directory [reference-directory]]
// One PNG per retained observation. Use the arrival column in timeline.json
// for playback. A gap explicitly breaks the trajectory.
const fs = require('fs');
const path = require('path');
const { Traffic030 } = require('../package/javascript/traffic030');
const { Art030 } = require('../package/javascript/art030');
const { layout, context, SOLO } = require('../package/javascript/context030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { reasons } = require('../package/javascript/trace030');
const {reasons:fields}=require('../package/javascript/geometry030');
const {decodeProbe}=require('../package/javascript/roadprobe030');
function decode(line) {
    if (!/^-?\d{1,7}(,-?\d{1,7}){3,51}$/.test(line)) return null;
    const f=line.split(',').map(Number);
    const [seq,at,stamp,reason,laneId,width,offset,left,right,change,acc,follow,gap]=f;
    if (seq<0 || at<0 || !reasons[reason] || f.some(n=>Math.abs(n)>3600000)) return null;
    if (reason) return f.length===4 ? {seq,at,reason:reasons[reason]} : null;
    if (f.length!==20+8*f[19] || f[19]<0 || f[19]>4) return null;
    const lanes=[{laneId,available:true,width:width/100}];
    // As the car sends them: from left to right, a place a share of the lane.
    for (const i of [13,16]) if (f[i]) lanes[f[i+1]>0 ? 'unshift' : 'push']({laneId:f[i],available:true,width:f[i+2]/100});
    const within=(lane,y)=>{const i=[13,16].find((n)=>f[n]===lane), w=i ? f[i+2] : width;
        return Math.max(-.5,Math.min(.5,(y-offset-(i ? f[i+1] : 0))/w));};
    const detectedObjects=[];
    for (let i=20;i<f.length;i+=8) {
        const [id,lane,kind,x,y,w,v,highlighting]=f.slice(i,i+8);
        if (kind<0 || kind>6) return null;
        // Height/length were checked on ingress. The renderer uses only width.
        detectedObjects.push({objectId:id,laneId:lane,classification:[0,2,3,4,5,6,8][kind],
            positionX:x/100,positionY:within(lane,y),width:w/100,highlighting,
            absoluteVelocityX:v===-10001 ? undefined : v/100,height:1.5,length:kind<2 ? 2 : 4});
    }
    const s=stamp+4000000;
    return {seq,at,scene:{sourceTimeStamp:{seconds:Math.floor(s/1000),nanoSeconds:(s%1000)*1e6},displayState:1,
        egoVehicle:{laneId,positionY:Math.max(-.5,Math.min(.5,-offset/width)),absoluteVelocityX:0,
            lsaState:{laneMarkingDisplayLeft:left,laneMarkingDisplayRight:right,lsaManeuver:change},
            accState:{accState:acc,followingState:follow,desiredDistanceSteps:gap}},lanes,detectedObjects}};
}
// The geo16 records of a recording (roadrecord030.js), summed up. Kept
// word for word the same in tools/replay-road.js and
// tools/check-recording.html (test/recording.js compares them).
function geoSummary(records) {
    const S = ['alive', 'cHL', 'positionY', 'length', 'angle', 'curvature', 'curvaturechange', 'age'];
    const T = {
        1: ['LaneBoundariesLegacy ego pair', ['seq'].concat(S.map((f) => 'left.' + f), S.map((f) => 'right.' + f), ['yaw', 'yawUnit', 'speed', 'yawRaw', 'yawQualifier', 'steering'])],
        2: ['RoadModel masks', ['seconds', 'seen', 'egoZero', 'segmentZero', 'bothZero', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'nOther']],
        3: ['LaneBoundaries front entry', ['entry', 'seconds', 'seen', 'present', 'zero', 'model0', 'model1', 'model2', 'model255', 'modelOther', 'clean']],
        4: ['LaneBoundaries front', ['seconds', 'seen', 'entriesMin', 'entriesMax', 'anyClean', 'twoClean']],
        5: ['RoadOutputAssistedDrivingView', ['seconds', 'available', 'ups', 'downs', 'subscription', 'roadSegmentUpdate', 'egoVehiclePositionUpdate']],
        6: ['map curvature', ['source', 'seconds', 'available', 'subscription', 'frames', 'eventDataQualifier', 'extendedQualifier', 'poolMax',
            'refsMax', 'values', 'negative', 'zero', 'positive', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'bad', 'min', 'max']],
        7: ['displayed speed limit', ['seconds', 'available', 'subscription', 'arrivals', 'changes', 'displaySpeedLimit', 'unit', 'invalidFlag']],
        8: ['recorder version', ['version', 'source', 'proven', 'still', 'laneSlope', 'laneZero', 'laneR2', 'laneLeft', 'laneStraight', 'laneRight',
            'gnssSlope', 'gnssZero', 'gnssR2', 'gnssLeft', 'gnssStraight', 'gnssRight', 'steering', 'steerGain', 'steerR2', 'steerLeft',
            'steerStraight', 'steerRight', 'interval']],
        9: ['road clothoid', ['source', 'entry', 'model', 'flags', 'baseFlags', 'parameterFlags', 'pointFlags', 'curvature', 'change',
            'angle', 'length', 'x', 'y', 'yaw', 'yawUnit', 'speed', 'lineType', 'legacyType', 'dash', 'lanes', 'available', 'status', 'odds']]
    };
    const span = () => ({ min: null, max: null, distinct: 0, seen: {} });
    const note = (s, x) => {
        if (x < 0) return;
        if (s.min === null || x < s.min) s.min = x;
        if (s.max === null || x > s.max) s.max = x;
        if (!s.seen[x]) { s.seen[x] = 1; s.distinct++; }
    };
    const map = () => ({ records: 0, available: 0, subscription: 0, frames: 0, values: 0, negative: 0, zero: 0, positive: 0, min: null, max: null });
    const clothoid = () => ({ records: 0, masks: {}, lineTypes: {}, statuses: {}, values: 0, min: null, max: null, sameSign: 0, oppositeSign: 0 });
    const out = { records: 0, malformed: 0, version: null, types: {},
        legacy: { rows: 0, matched: 0, lost: 0, turning: 0, left: span(), right: span(), leftCHL: {}, rightCHL: {} },
        roadModel: { seen: 0, egoZero: 0, segmentZero: 0, bothZero: 0, numSegments: [0, 0, 0, 0, 0, 0, 0] },
        front: [0, 1, 2, 3].map(() => ({ present: 0, zero: 0, clean: 0, model: [0, 0, 0, 0, 0] })),
        frontSamples: { seen: 0, anyClean: 0, twoClean: 0, entriesMin: null, entriesMax: null },
        roadOutput: { records: 0, available: 0, subscription: 0, roadSegmentUpdate: 0, egoVehiclePositionUpdate: 0 },
        maps: [map(), map()],
        speedLimit: { records: 0, available: 0, subscription: 0, arrivals: 0, shown: {} },
        clothoids: [clothoid(), clothoid()],
        turn: { raw: { min: null, max: null }, qualifiers: {}, steering: { min: null, max: null }, tilt: null },
        ahead: { records: 0, available: 0, subscription: 0, arrivals: [0, 0, 0], objects: {}, moves: {}, cars: 0, alone: 0,
            both: 0, scale: null, zero: null, r2: null, changes: 0 },
        route: { records: 0, turns: 0, kinds: {} },
        load: { minutes: 0, cpu: 0, mean: 0, worst: 0, part: '', over50: 0, late: 0, sent: 0, rss: 0 },
        messages: { minutes: 0, seconds: 0, all: 0, tickCpu: 0, feeds: [] },
        users: { records: 0, available: 0, subscription: 0, arrivals: 0, most: 0, kinds: {}, byId: 0, ahead: 0, apart: 0, both: 0, scale: null,
            zero: null, r2: null },
        lights: { records: 0, available: 0, subscription: 0, arrivals: 0, known: 0, states: {} },
        // Source 11, by which: arrivals without a route, with one and unknown;
        // the records of these that said something, and the last of them.
        mapRoad: [14, 15, 21, 23, 24, 22, 20, 21, 24].map((length) => ({ length, records: 0, available: 0, subscription: 0, got: 0, without: 0, routed: 0,
            unknown: 0, filled: { without: 0, routed: 0, unknown: 0 }, last: { without: null, routed: null, unknown: null } })) };
    const beside = [0, 0, 0, 0, 0, 0], along = [0, 0, 0, 0, 0, 0];
    const both = (sums, x, y) => { [1, x, y, x * x, x * y, y * y].forEach((n, i) => { sums[i] += n; }); };
    let seq = null, step = null;
    for (const text of records) {
        const ok = typeof text === 'string' && text.length <= 128 && /^[1-9](,(0|-?[1-9]\d{0,5})){1,23}$/.test(text);
        const f = ok ? text.split(',').map(Number) : [], t = T[f[0]];
        // Type 9 had no line type before recorder version 4.
        if (f[0] === 9 && f[1] < 3 && f.length === 17) f.push(-1, -1, -1, -1, -1, -1, -1);
        // Before version 5 type 1 ended at the speed, type 8 at the version.
        if (f[0] === 1 && f.length === 21) f.push(999999, -1, 999999);
        if (f[0] === 8 && f.length === 2) while (f.length < 24) f.push(-1);
        // Type 9 with source 3: the car ahead (GapVehicleAhead), beside the
        // one SichtAbsicht shows. alone: seconds it had one and that no view.
        if (f[0] === 9 && f[1] === 3 && f.length === 24) {
            const a = out.ahead, x = f[12], sceneX = f[21];
            out.records++;
            out.types['9 car ahead'] = (out.types['9 car ahead'] || 0) + 1;
            a.records++; a.available = Math.floor(f[2] / 10); a.subscription = f[2] % 10; a.changes += f[16];
            for (let i = 0; i < 3; i++) a.arrivals[i] += f[3 + i];
            if (f[17] >= 0) a.objects[f[17]] = (a.objects[f[17]] || 0) + 1;
            if (f[18] >= 0) a.moves[f[18]] = (a.moves[f[18]] || 0) + 1;
            if (f[10] < 0 || f[10] > 1 || x < 1 || x >= 4095) continue;
            a.cars++;
            if (sceneX === -2) a.alone++;
            if (sceneX <= 0) continue;
            both(beside, x, sceneX / 10);
            continue;
        }
        // Source 4: the turn this HUD showed. step counts them.
        if (f[0] === 9 && f[1] === 4 && f.length === 24) {
            const r = out.route;
            out.records++;
            out.types['9 turn shown'] = (out.types['9 turn shown'] || 0) + 1;
            r.records++;
            if (f[2] === 1 && f[3] !== step) { r.turns++; r.kinds[f[4]] = (r.kinds[f[4]] || 0) + 1; }
            if (f[2] === 1) step = f[3];
            continue;
        }
        // Source 5: what the app cost, a minute a record. cpu: the highest,
        // in thousandths of a core; mean: the highest, in us; worst in ms.
        if (f[0] === 9 && f[1] === 5 && f.length === 24) {
            const l = out.load, parts = f.slice(15, 19);
            out.records++;
            out.types['9 load'] = (out.types['9 load'] || 0) + 1;
            l.minutes++; l.over50 += f[9];
            [['cpu', 5], ['mean', 6], ['late', 19], ['sent', 21], ['rss', 22]].forEach(([k, i]) => { l[k] = Math.max(l[k], f[i]); });
            if (f[10] / 10 > l.worst) {
                l.worst = f[10] / 10;
                l.part = ['decide', 'turn', 'scene', 'rest'][parts.indexOf(Math.max(...parts))];
            }
            continue;
        }
        // Source 6: an object of ObjectListSuAAR; its raw x against the metres
        // SichtAbsicht gives the same one (by ID, or the car ahead).
        if (f[0] === 9 && f[1] === 6 && f.length === 24) {
            const u = out.users, same = f[20];
            out.records++;
            out.types['9 road user'] = (out.types['9 road user'] || 0) + 1;
            u.records++; u.available = Math.floor(f[2] / 10); u.subscription = f[2] % 10; u.arrivals += f[4];
            u.most = Math.max(u.most, f[5]);
            if (f[6] >= 0) u.kinds[f[6]] = (u.kinds[f[6]] || 0) + 1;
            if (same >= 0) u[['apart', 'byId', 'ahead'][same]]++;
            if (same > 0 && f[9] !== 999999) both(along, f[9], f[21] / 10);
            continue;
        }
        // Source 7: a traffic light, by its raw status/arrow/direction/colour:
        // how often seen, and how often of these the car stood (under 0.5 m/s).
        if (f[0] === 9 && f[1] === 7 && f.length === 17) {
            const l = out.lights, key = f.slice(9, 13).join('/');
            out.records++;
            out.types['9 traffic light'] = (out.types['9 traffic light'] || 0) + 1;
            l.records++; l.available = Math.floor(f[2] / 10); l.subscription = f[2] % 10; l.arrivals += f[3];
            l.known = Math.max(l.known, f[15]);
            if (f[5] < 0) continue;
            const s = l.states[key] = l.states[key] || { seen: 0, still: 0 };
            s.seen++;
            if (f[16] >= 0 && f[16] < 50) s.still++;
            continue;
        }
        // Source 11: a source of the map or of the lanes (maproad030.js).
        if (f[0] === 9 && f[1] === 11 && out.mapRoad[f[2]] && f.length === out.mapRoad[f[2]].length) {
            const m = out.mapRoad[f[2]], own = f.slice(9);
            out.records++;
            out.types['9 map and lanes'] = (out.types['9 map and lanes'] || 0) + 1;
            m.records++; m.available = Math.floor(f[3] / 10); m.subscription = f[3] % 10; m.got = f[4];
            const when = f[6] === 0 ? 'without' : f[6] < 0 ? 'unknown' : 'routed';
            m[when] += f[5];
            // Did what arrived say anything: a road, a path, a shape, a lane.
            const said = [own[0] === 1, own[0] > 0, own[0] === 0 && own[7] > 1, own[0] < 2 && [2, 4, 6].some((i) => own[i] >= 0 && own[i] < 255), own[3] > 0,
                own[0] > 0, [1, 3, 4, 6, 8, 10].some((i) => own[i] >= 0), own[0] < 2 && [2, 4, 6, 8, 10].some((i) => own[i] >= 0 && own[i] < 255000), own[0] > 0][f[2]];
            if (f[5] > 0 && said) { m.filled[when]++; m.last[when] = own; }
            continue;
        }
        // The app's own: how it stood still, its log file, a BMW pop-up, what
        // the road view leaves out. Counted here, read by hand.
        const own = { 8: ['BMW pop-up', 1], 9: ['beside', 1], 10: ['stall', 7], 12: ['log file', 4], 13: ['messages', 18] }[f[0] === 9 ? f[1] : 0];
        if (own && f.length > own[1]) {
            out.records++;
            out.types['9 ' + own[0]] = (out.types['9 ' + own[0]] || 0) + 1;
            // Source 13: the car's messages the app was handed, a minute each.
            if (f[1] === 13) {
                const m = out.messages;
                m.minutes++; m.seconds += f[2]; m.all += f[3];
                m.tickCpu = Math.max(m.tickCpu, f[4]);
                f.slice(5).forEach((n, i) => { m.feeds[i] = (m.feeds[i] || 0) + n; });
            }
            continue;
        }
        if (!t || f.length !== t[1].length + 1 || (f[0] === 3 && f[1] > 3) || (f[0] === 6 && f[1] > 1) ||
            (f[0] === 9 && (f[1] < 1 || f[1] > 2))) { out.malformed++; continue; }
        const v = {};
        t[1].forEach((name, i) => { v[name] = f[i + 1]; });
        out.records++;
        out.types[f[0] + ' ' + t[0]] = (out.types[f[0] + ' ' + t[0]] || 0) + 1;
        if (f[0] === 1) {
            const l = out.legacy, both = v['left.age'] >= 0 && v['right.age'] >= 0;
            l.rows++;
            if (both && Math.abs(v['left.age'] - v['right.age']) <= 30) l.matched++;
            if (seq !== null && v.seq !== (seq + 1) % 100000) l.lost++;
            seq = v.seq;
            if (v.yaw !== 99999) l.turning++;
            // The raw yaw rate and steering angle beside it.
            for (const [s, x] of [[out.turn.raw, v.yawRaw], [out.turn.steering, v.steering]]) {
                if (x === 999999) continue;
                if (s.min === null || x < s.min) s.min = x;
                if (s.max === null || x > s.max) s.max = x;
            }
            if (v.yawQualifier >= 0) out.turn.qualifiers[v.yawQualifier] = (out.turn.qualifiers[v.yawQualifier] || 0) + 1;
            note(l.left, v['left.curvature']);
            note(l.right, v['right.curvature']);
            if (v['left.cHL'] >= 0) l.leftCHL[v['left.cHL']] = (l.leftCHL[v['left.cHL']] || 0) + 1;
            if (v['right.cHL'] >= 0) l.rightCHL[v['right.cHL']] = (l.rightCHL[v['right.cHL']] || 0) + 1;
        } else if (f[0] === 2) {
            const m = out.roadModel;
            m.seen += v.seen; m.egoZero += v.egoZero; m.segmentZero += v.segmentZero; m.bothZero += v.bothZero;
            ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'nOther'].forEach((k, i) => { m.numSegments[i] += v[k]; });
        } else if (f[0] === 3) {
            const e = out.front[v.entry];
            e.present += v.present; e.zero += v.zero; e.clean += v.clean;
            ['model0', 'model1', 'model2', 'model255', 'modelOther'].forEach((k, i) => { e.model[i] += v[k]; });
        } else if (f[0] === 4) {
            const s = out.frontSamples;
            s.seen += v.seen; s.anyClean += v.anyClean; s.twoClean += v.twoClean;
            if (v.entriesMin >= 0 && (s.entriesMin === null || v.entriesMin < s.entriesMin)) s.entriesMin = v.entriesMin;
            if (s.entriesMax === null || v.entriesMax > s.entriesMax) s.entriesMax = v.entriesMax;
        } else if (f[0] === 5) {
            const r = out.roadOutput;
            r.records++; r.available = v.available; r.subscription = v.subscription;
            r.roadSegmentUpdate += v.roadSegmentUpdate; r.egoVehiclePositionUpdate += v.egoVehiclePositionUpdate;
        } else if (f[0] === 6) {
            const m = out.maps[v.source];
            m.records++; m.available = v.available; m.subscription = v.subscription; m.frames += v.frames;
            m.values += v.values; m.negative += v.negative; m.zero += v.zero; m.positive += v.positive;
            if (v.values && (m.min === null || v.min < m.min)) m.min = v.min;
            if (v.values && (m.max === null || v.max > m.max)) m.max = v.max;
        } else if (f[0] === 7) {
            const s = out.speedLimit, key = v.displaySpeedLimit + '/' + v.unit + '/' + v.invalidFlag;
            s.records++; s.available = v.available; s.subscription = v.subscription; s.arrivals += v.arrivals;
            s.shown[key] = (s.shown[key] || 0) + 1;
        } else if (f[0] === 9) {
            // By source: the masks seen (flags/base/parameters), the curvature
            // in 1e-6 1/m, and its sign against a clear turn of the car
            // (above 0.5 m/s, 1 degree or 0.02 rad a second).
            const c = out.clothoids[v.source - 1], key = v.flags + '/' + v.baseFlags + '/' + v.parameterFlags;
            c.records++;
            c.masks[key] = (c.masks[key] || 0) + 1;
            if (v.lineType >= 0) c.lineTypes[v.entry + ':' + v.lineType] = (c.lineTypes[v.entry + ':' + v.lineType] || 0) + 1;
            if (v.status >= 0) c.statuses[v.entry + ':' + v.status] = (c.statuses[v.entry + ':' + v.status] || 0) + 1;
            if (v.curvature === 999999) continue;
            c.values++;
            if (c.min === null || v.curvature < c.min) c.min = v.curvature;
            if (c.max === null || v.curvature > c.max) c.max = v.curvature;
            if (v.yaw !== 99999 && Math.abs(v.yaw) >= (v.yawUnit ? 1000 : 20) && v.speed > 50 && v.curvature)
                c[(v.yaw > 0) === (v.curvature > 0) ? 'sameSign' : 'oppositeSign']++;
        } else {
            // And what the tilt had made of them, the last time it said so.
            out.version = v.version;
            if (v.source > 0) out.turn.tilt = v;
        }
    }
    // SichtAbsicht's distance in metres against the raw one: a line.
    for (const [to, [n, sx, sy, xx, xy, yy]] of [[out.ahead, beside], [out.users, along]]) {
        const vx = n * xx - sx * sx, vy = n * yy - sy * sy, c = n * xy - sx * sy;
        to.both = n;
        if (n < 10 || vx <= 0 || vy <= 0) continue;
        to.scale = Number((c / vx).toFixed(5));
        to.zero = Number(((sy - c / vx * sx) / n).toFixed(2));
        to.r2 = Number((c * c / vx / vy).toFixed(3));
    }
    delete out.legacy.left.seen;
    delete out.legacy.right.seen;
    return out;
}
function replay(text, paint, options) {
    let now=0, last=null, gaps=0, packets=0, malformed=0;
    const t=new Traffic030(()=>now, options), curve=[{}, {}, {}], probes={};
    const geo=[];
    t.enable(true);
    for (const line of text.split(/\r?\n/)) {
        // The recording's second part (roadrecord030.js): summed up, not replayed.
        const g=/G65 geo16 (.*)$/.exec(line);
        if (g) { geo.push(g[1]); continue; }
        const probe=/G65 curve16 (-?\d+),(-?\d+),(-?\d+)$/.exec(line);
        if (probe && probe[1]==='200000' && probe[2]==='0' && +probe[3]>160000 && +probe[3]<192768) {
            curve.forEach((v,i)=>{
                const code=((+probe[3]-160000)>>(5*i))&31;
                if (code && fields[code]) v[fields[code]]=(v[fields[code]]||0)+1;
            });
            continue;
        }
        // Road probe record (roadprobe030.js): name -> value -> count.
        const raw=probe && decodeProbe(+probe[1],+probe[2],+probe[3]);
        if (raw) {
            const p=probes[raw.kind+' '+raw.name]||(probes[raw.kind+' '+raw.name]={});
            p[raw.value]=(p[raw.value]||0)+1;
            continue;
        }
        if (probe) curve.forEach((v,i)=>{
            const k=Number(probe[i+1]), key=k>=0 ? 'sample' : ['','stale','shape','qualifier','down','missing'][-k];
            if (key) v[key]=(v[key]||0)+1;
        });
        const match=/G65 road16 ([0-9,;-]{1,850})$/.exec(line);
        if (!match) continue;
        for (const row of match[1].split(';')) {
            const item=decode(row);
            if (!item) { malformed++; t.clear('down'); last=null; continue; }
            const reset=last!==null && (item.seq!==(last+1)%1000000 || item.at<now);
            if (reset) { gaps++; t.clear('down'); }
            now=item.at; last=item.seq;
            if (item.scene) t.push(item.scene);
            else t.clear(item.reason);
            const road=t.view(true,true);
            paint({frame:packets++,arrival:now,reset,status:t.status,
                vehicles:road ? road.cars.length : 0,change:road ? road.change : 0,acc:!!(road && road.acc)},road);
        }
    }
    return {packets,gaps,malformed,curve,probes,geo:geoSummary(geo)};
}
if (require.main===module) {
    const [, ,file,dir,reference]=process.argv;
    if (!file || fs.statSync(file).size>32*1024*1024) throw Error('Expected a renderer log up to 32 MiB');
    const timeline=[], art=dir && new Art030();
    if (dir) fs.mkdirSync(dir);
    const stats=replay(fs.readFileSync(file,'utf8'),(info,road)=>{
        if (!dir) return;
        if (info.frame>=24000) throw Error('Split recording before rendering more than 24000 frames');
        const cv=new Canvas(SOLO.w,SOLO.h);
        if (road) cv.d.set(context(art,layout(road,null,true)));
        info.file=String(info.frame).padStart(6,'0')+'.png';
        fs.writeFileSync(path.join(dir,info.file),cv.png(8));
        timeline.push(info);
    });
    if (dir) fs.writeFileSync(path.join(dir,'timeline.json'),JSON.stringify({stats,timeline},null,2));
    if (dir) require('./replay-view')(dir,timeline,reference);
    console.log(JSON.stringify(stats));
    if (!stats.packets) process.exitCode=2;
}
module.exports={decode,replay,geoSummary};
