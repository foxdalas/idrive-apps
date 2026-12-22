// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Local presentation from the app's own buffers. This developer tool never
// opens the renderer socket and is not included in the unit package.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Art030, palette } = require('../package/javascript/art030');
const { viewport, EMERGENCY } = require('../package/javascript/glass');
const { Canvas } = require('../package/javascript/kit/canvas');
const { PROFILES } = require('../package/javascript/projection');
const { decodeLanes } = require('../package/javascript/nav');
const { cases } = require('../test/glass');
const { LANES } = require('../test/fixture');
const out = process.argv[2];
if (!out) throw new Error('Provide an output directory');
const folder = path.resolve(out);
const art = new Art030();
const { result } = cases(art);
const tool = (f) => path.join(__dirname, f);
const frames = path.join(folder, 'Frames'), ui = path.join(folder, 'UI');
fs.mkdirSync(frames, { recursive: true });
fs.mkdirSync(ui, { recursive: true });
for (const name of ['controller', 'ui']) {
    execFileSync(process.execPath, [tool('../test/' + name + '.js'), ui], { stdio: 'inherit' });
}
const catalog = [];
function image(group, key, title, cv, note, extra) {
    const file = 'Frames/' + group + '-' + key + '.png';
    fs.writeFileSync(path.join(folder, file), cv.png(7));
    catalog.push(Object.assign({ key, file, title, group, w: cv.w, h: cv.h, note }, extra));
}
function surface(w, h, pix) {
    const cv = new Canvas(w, h);
    if (pix) { assert.strictEqual(pix.length, w * h * 4); cv.d.set(pix); }
    return cv;
}
const row = (lanes) => decodeLanes({ rows: [{ lanes }] });
const right = { kind: 'turn', dir: 'RIGHT', dist: '150', unit: 'm', road: 'First Street' };
const circle = { kind: 'roundabout', side: 'right', exit: 2, exitAngle: 125, dist: '80', unit: 'm', road: 'Park Avenue' };
const scenes = {
    lanes: ['Поворот с полосами', right, decodeLanes(LANES), 'Стрелка, расстояние и улица справа. Слева подсвечены направления, переданные навигацией.'],
    ring: ['Въезд на круг', circle, row([{ otherDirections: [2] }, { isHighlighted: true, directionToFollow: 3 }]),
        'На въезде машина отметила крайнюю правую полосу. Стрелки следуют данным о полосах, даже когда форма съезда меняется.'],
    departure: ['Перед съездом', Object.assign({}, circle, { dist: '40' }), row([0, 1].map(() => ({ isHighlighted: true, directionsToFollow: [6] }))),
        'Перед съездом оба направления активны. Эти два набора стрелок воспроизводят смену рекомендаций из журнала 22 декабря.'],
    next: ['Два манёвра', Object.assign({}, right, { then: { kind: 'turn', dir: 'LEFT', gap: 80 } }), null,
        'Дополнительная стрелка появляется только при подтверждённом следующем манёвре. Полосы относятся к первому.'],
    seven: ['Семь полос', right, row(Array.from({ length: 7 }, (_, i) =>
        i === 6 ? { isHighlighted: true, directionToFollow: 5 } : { otherDirections: [1] })), 'Здесь подсвечена крайняя правая полоса.'],
    exit: ['Съезд направо', { kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT', dist: '600', unit: 'm', road: 'Via Augusta' }],
    ahead: ['Прямо', { kind: 'turn', dir: 'STRAIGHT_ON', dist: '1.0', unit: 'km', road: 'First Street' }],
    left: ['Левый поворот', Object.assign({}, right, { dir: 'LEFT', road: 'Lake Street' })],
    uturn: ['Разворот', Object.assign({}, right, { dir: 'UTURN_LEFT', dist: '50' })],
    arrival: ['Финиш', { kind: 'destination', flag: true, dist: '100', unit: 'm', road: 'Destination' }],
    marker: ['Позиция', null, null, 'Без манёвра виден маркер. Он гаснет при потере позиции или через 2,5 секунды после последнего корректного сообщения GNSS.']
};
for (const [k, item] of Object.entries(scenes)) {
    const [title, m, lanes, note] = item;
    const cv = surface(800, 480);
    if (m) {
        cv.blit(surface(320, 96, art.turn(m)), 360, 96);
        if (lanes) cv.blit(surface(320, 44, art.lanes(lanes)), 82, 126);
    } else cv.blit(surface(800, 72, art.marker('personal01')), 0, 104);
    image('live', k, title, cv, note || 'Подсказка появляется после того, как KOMBI разрешает занять навигационный слот.');
}
const names = {
    glass: 'Скорость и знак', straight: 'Прямо', approach: 'До перекрёстка', right: 'Направо', left: 'Налево',
    lanes: 'Поворот с полосами', seven: 'Семь полос', round: 'Круг', exit: 'Съезд', uturn: 'Разворот', finish: 'Прибытие',
    'emergency-turn': 'Предупреждение и манёвр', cleared: 'После предупреждения', parked: 'Стоянка',
    single: 'Одна цифра', three: 'Три цифры', miles: 'Мили', secondary: 'Второй знак', 'no-limit': 'Без знака',
    navigation: 'Только навигация', pedal: 'Подсказка педали', confirm: 'Подтверждение', cruise: 'Круиз-контроль',
    dynamic: 'Динамический круиз', limiter: 'Лимитер', 'cruise-speed': 'Уставка круиза', 'cruise-china': 'Круиз · CN',
    'cruise-turn': 'Круиз и поворот', 'cruise-alert': 'Круиз и предупреждение', 'cruise-three': 'Круиз · 120',
    unknown: 'Нет подтверждения', stale: 'Данные устарели'
};
const alerts = ['Нет запроса', 'Первое предупреждение', 'Второе предупреждение', 'Экстренная остановка',
    'Предупреждение', 'Предупреждение с сигналом', 'После остановки', 'Вызов после остановки'];
const order = ['glass', 'lanes', 'cruise-turn', 'cruise-three'];
for (const k of Array.from(new Set(order.concat(Object.keys(result))))) {
    const rgb = viewport(result[k]);
    const theme = k.startsWith('theme-') ? k.slice(6) : null;
    const emergency = k.startsWith('emergency-') && k !== 'emergency-turn';
    const index = emergency ? Number(k.slice(10)) : -1;
    const family = theme ? 'theme' : emergency || k === 'emergency-turn' || k === 'cruise-alert' || k === 'cleared' ? 'alert' :
        k.indexOf('cruise') === 0 || ['pedal', 'confirm', 'limiter', 'dynamic'].includes(k) ? 'assist' :
        result[k].maneuver ? 'navigation' : !rgb ? 'invalid' : 'speed';
    const title = theme ? theme.replace('personal', 'Personal ').replace(/^./, (c) => c.toUpperCase()) : emergency ? alerts[index] : names[k];
    assert(title);
    let note = 'Раскладка отдельной проекции G65 на тестовых значениях. В автомобиле базовую индикацию продолжает показывать KOMBI.';
    if (family === 'alert') note = 'Варианты G65 на стенде. У некоторых состояний один рисунок. На 030 при предупреждении слой приложения полностью снимается.';
    if (family === 'invalid') note = 'Приложение не создаёт новый кадр. На стенде управление возвращается владельцу поверхности. Пустая область показывает отсутствие нашего слоя.';
    if (theme) note = 'Сравнение цвета линии горизонта. В машине выбор цвета применяется к собственному маркеру положения.';
    image('bench', k, title, surface(800, 240, rgb), note, { family, color: palette[theme], detail: EMERGENCY[index], empty: !rgb });
}
assert.strictEqual(catalog.filter((item) => item.group === 'bench').length, 63);
const layouts = require('../package/javascript/kit/app-spec.json').settings.find((s) => s.key === 'hudLayout').options;
for (const k of PROFILES) {
    const v = require('../package/javascript/hud/previews/' + k + '.json').small;
    const raw = zlib.inflateSync(Buffer.from(v.z, 'base64'));
    image('instruments', k, layouts.find((i) => i[0] === k)[1], surface(v.w, v.h, raw),
        'Пример с тестовыми данными. Доступность показаний в машине зависит от комплектации. На повороте приоритет у навигации.');
}
const screens = {
    controller: 'Главный экран iDrive', 'controller-daily': 'Выбор приборов', windshield: 'Проекция', look: 'Раскладки',
    more: 'Другие раскладки', mode: 'Режим движения', readouts: 'Показания', slots: 'Назначение полей',
    position: 'Положение', alerts: 'Пороги', gmeter: 'Перегрузка', settings: 'Настройки', palette: 'Цвета',
    'projection-guidance': 'Пример манёвра', 'projection-speed': 'Пример скорости', 'projection-cruise': 'Пример круиза',
    'projection-coach': 'Пример подсказки', 'projection-emergency': 'Пример оповещения'
};
for (const [key, title] of Object.entries(screens)) {
    const file = 'UI/' + key + '.png';
    assert(fs.existsSync(path.join(folder, file)));
    catalog.push({ key, title, file, group: 'ui', w: 1600, h: 520, note: key.startsWith('controller') ?
        'На штатном экране iDrive доступны действия Preview, Layouts, Readouts и Settings. Сама панель кнопок отрисовывается системой.' :
        'Интерактивная страница при доступном сервисе сенсорного ввода. Примеры остаются на центральном экране.' });
}
const html = fs.readFileSync(tool('gallery.html'), 'utf8').replace('/*CATALOG*/[]', JSON.stringify(catalog));
fs.writeFileSync(path.join(folder, 'index.html'), html);
console.log(catalog.length + ' examples in ' + folder);
