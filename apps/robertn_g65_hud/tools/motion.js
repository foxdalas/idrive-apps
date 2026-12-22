// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Export a seekable local example from the same turn, lane and context
// textures as the 030 app. None of these test inputs go into the package.
const fs = require('fs');
const path = require('path');
const { TURN, ROW, COMPANION, layout, context, laneStrip } = require('../package/javascript/context030');
const { ENTER, LANES_IN, pose, opacity } = require('../package/javascript/motion030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { decodeLanes } = require('../package/javascript/nav');
const { example } = require('../package/javascript/showroom');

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
    const nativeRow = { x: 470, y: 196, w: 320, h: 44 };
    const reference = { turn: Object.assign({}, TURN, { x: 470, y: 100 }),
        lanes: [sprite(nativeRow, art.lanes(lanes)), sprite(nativeRow, art.lanes(second))] };
    const road = example('Road').road;
    const companion = (panel) => sprite(COMPANION, context(art, layout(road, panel)));
    const vehicle = companion(null), both = companion(example('Camera').panel);
    const sequence = [
        [0, vehicle, null, null, 'Своя полоса', 'Показано условное положение автомобиля впереди.'],
        [500, vehicle, turn('RIGHT', 'First Street', '150'), firstRow, 'Новый манёвр', 'Стрелка и подпись появляются за 500 мс. Полосы набирают яркость за 1 с.'],
        [2200, vehicle, turn('RIGHT', 'First Street', '125'), firstRow, 'Обновление расстояния', 'Изменилось только число. Положение и яркость подсказки сохранились.'],
        [3500, both, turn('RIGHT', 'First Street', '100'), firstRow, 'Событие камеры', 'У камеры своё расстояние. Для неё используется значок приложения.'],
        [4800, vehicle, turn('LEFT', 'Via Júlia', '80'), secondRow, 'Следующий манёвр', 'Новая стрелка входит на место прежней. Полосы обновляются без повторного проявления.'],
        [6300, vehicle, turn('LEFT', 'Via Júlia', '50'), null, 'Отзыв полос', 'Навигация отозвала рекомендации. Устаревшие стрелки убраны сразу.'],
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
    const html = fs.readFileSync(path.join(__dirname, 'motion.html'), 'utf8')
        .replace('/*MOVIE*/{}', JSON.stringify({ duration, sequence, frames, sprites, reference }));
    fs.writeFileSync(path.join(folder, 'motion.html'), html);
};
