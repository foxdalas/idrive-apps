// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Export a seekable local example from the same turn, lane and context
// textures as the 030 app. None of these test inputs go into the package.
const fs = require('fs');
const path = require('path');
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip } = require('../package/javascript/context030');
const { ENTER, LANES_IN, pose, opacity } = require('../package/javascript/motion030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { decodeLanes } = require('../package/javascript/nav');
const { example } = require('./showroom');

// Separate timing for the donor. ManeuverPanelView uses a top-left
// transform origin, 500 ms linear transitions and independent UID keys.
// A replacement slides and grows the departing cue. Clearing the first
// maneuver entirely leaves just a fade. Keep these out of the car path.
function donorPose(time, start, replacement, laneStart, laneEnd, clear) {
    const ramp = (at, length) => Math.min(1, Math.max(0, (time - at) / length));
    const entered = ramp(time < replacement ? start : replacement, 500);
    const outgoing = ramp(replacement, 500);
    return {
        incoming: [entered * (1 - ramp(clear, 500)), -21 * (1 - entered), -43 * (1 - entered), .75 + .25 * entered],
        outgoing: [time < replacement ? 0 : 1 - outgoing, 28 * outgoing, 57 * outgoing, 1 + outgoing / 3],
        laneAlpha: ramp(laneStart, 1000) * (1 - ramp(laneEnd, 500))
    };
}

// The two event sequences isolate the unknown delivery order of lane
// data. Both displays receive the same input sequence in the comparison.
function rowSample(time, changed, mainAlpha, donorAlpha) {
    if (time < 4100 || time >= 6300) return [mainAlpha, donorAlpha];
    if (time < changed) return [0, Math.max(0, 1 - (time - 4100) / 500)];
    if (time < 5300) return [0, 0];
    const elapsed = time - 5300;
    return [opacity(elapsed - elapsed % 50, LANES_IN), elapsed / 1000];
}

module.exports = function motionGallery(folder, art) {
    const sprites = [];
    function sprite(box, pixels) {
        const cv = new Canvas(box.w, box.h);
        cv.d.set(pixels);
        return sprites.push({ box, src: 'data:image/png;base64,' + cv.png(7).toString('base64') }) - 1;
    }
    const turn = (dir, road, dist) => sprite(TURN, art.turn({ kind: 'turn', dir, road, dist, unit: 'm' }, true));
    const lanes = example('Turn').lanes;
    const second = decodeLanes({ rows: [{ recommendedCarPositionLaneIndex: 0, lanes: [
        { isHighlighted: true, directionsToFollow: ['LEFT'] }, { otherDirections: ['STRAIGHT_ON'] }
    ] }] });
    const firstRow = sprite(ROW, laneStrip(art, lanes)), secondRow = sprite(ROW, laneStrip(art, second));
    // The reference is the G65 frame itself, now drawn at its own place.
    const nativeRow = ROW;
    const reference = { turn: Object.assign({}, TURN),
        lanes: [sprite(nativeRow, art.lanes(lanes)), sprite(nativeRow, art.lanes(second))] };
    const road = example('Road').road;
    const companion = (panel) => sprite(COMPANION, context(art, layout(road, panel)));
    const vehicle = companion(null), both = companion(example('Camera').panel);
    const idle = sprite(SOLO, context(art, layout(road, null)));
    const sequence = [
        [0, idle, null, null, 'Своя полоса', 'Показано условное положение автомобиля впереди.'],
        [500, vehicle, turn('RIGHT', 'First Street', '150'), firstRow, 'Новый манёвр', 'Стрелка и подпись появляются за 500 мс. Полосы набирают яркость за 1 с.'],
        [2200, vehicle, turn('RIGHT', 'First Street', '125'), firstRow, 'Обновление расстояния', 'Изменилось только число. Положение и яркость подсказки сохранились.'],
        [3500, both, turn('RIGHT', 'First Street', '100'), firstRow, 'Событие камеры', 'У камеры своё расстояние. Для неё используется значок приложения.'],
        [4800, vehicle, turn('LEFT', 'Via Júlia', '80'), secondRow, 'Следующий манёвр', 'Старая стрелка убрана сразу. Новая появляется за 500 мс. Полосы меняются без повторного проявления.'],
        [6800, vehicle, turn('LEFT', 'Via Júlia', '50'), null, 'Отзыв полос', 'Навигация отозвала рекомендации. Устаревшие стрелки убраны сразу.'],
        [7500, null, null, null, 'Снятие подсказки', 'При предупреждении или потере данных приложение сразу снимает все свои слои.']
    ];
    const duration = 8200;
    const frames = Array.from({ length: duration / 10 + 1 }, (_, index) => {
        const t = index * 10, step = sequence.filter(([at]) => at <= t).length - 1;
        const age = Math.max(0, t - (step >= 4 ? 4800 : 500));
        const p = pose(age);
        // Texture transforms run on the renderer. Opacity updates at the
        // app's normal 50 ms tick in this ideal, unstalled example.
        return [step, p.x, p.y, p.scale, opacity(age - age % 50, ENTER),
            opacity(Math.max(0, t - t % 50 - 500), LANES_IN)];
    });
    const geometry = frames.map((_, n) =>
        donorPose(n * 10, sequence[1][0], sequence[4][0], sequence[1][0], sequence[5][0], sequence[6][0]));
    const separated = geometry.map((g, n) =>
        rowSample(n * 10, sequence[4][0], frames[n][5], g.laneAlpha));
    const html = fs.readFileSync(path.join(__dirname, 'motion.html'), 'utf8')
        .replace(/{{HUD_VERSION}}/g, require('../mgu-app.json').version)
        .replace('/*MOVIE*/{}', JSON.stringify({ duration, sequence, frames, sprites, reference, geometry, separated }));
    fs.writeFileSync(path.join(folder, 'motion.html'), html);
};
module.exports.donorPose = donorPose;
module.exports.rowSample = rowSample;
