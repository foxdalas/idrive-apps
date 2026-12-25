// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Local presentation from the app's own buffers. This developer tool never
// opens the renderer socket and is not included in the unit package.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Art030, palette } = require('../package/javascript/art030');
const { viewport, EMERGENCY } = require('./glass');
const { Canvas } = require('../package/javascript/kit/canvas');
const { decodeLanes, Tracker } = require('../package/javascript/nav');
const { cases } = require('../test/glass');
const { LANES } = require('../test/fixture');
const showroom = require('./showroom');
const scenes3d = require('./preview3d-scenes');
const out = process.argv[2];
if (!out) throw new Error('Provide an output directory');
const folder = path.resolve(out);
const art = new Art030();
const { result } = cases(art);
const tool = (f) => path.join(__dirname, f);
const frames = path.join(folder, 'Frames');
fs.mkdirSync(frames, { recursive: true });
const catalog = [];
// Nothing of ours may touch a frame's outermost pixel: that would be
// clipping. Bench frames are full KOMBI scenes and span the display.
function unclipped(cv, name) {
    const { w, h, d } = cv, at = (x, y) => d[(y * w + x) * 4 + 3];
    for (let x = 0; x < w; ++x) assert(!at(x, 0) && !at(x, h - 1), name + ' clipped at the top or bottom');
    // The G65 dock band spans the full width by design.
    const D = require('../package/javascript/dock030').DOCK;
    for (let y = 0; y < h; ++y) if (y < D.y || y >= D.y + D.h) assert(!at(0, y) && !at(w - 1, y), name + ' clipped at a side');
}
function image(group, key, title, cv, note, extra) {
    if (group === 'live') unclipped(cv, group + '-' + key);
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
const example = (name) => showroom.example(name, false);
const road = example('Road').road;
const panel = example('Camera').panel;
// Exercise the real projected label selection on both sides of the
// threshold. Only this offline gallery supplies example input values.
const phone = Tracker();
phone.field('carplay', 'projectedGuidanceActive', true, 10);
phone.field('phone', 'currentRoad', { elements: [{ text: 'Ronda Litoral' }] }, 15);
function labelAt(distance, now, label) {
    const intersection = { uid: 1, formattedDistance: { distance, unit: 'KM' }, direction: 'RIGHT',
        description: { elements: [{ text: 'Via Júlia' }] }, distanceToDestination: 7100 };
    phone.events({ GuidanceEventListError: 0, viewContent: [{ eventsInView: [{ intersection }] }] }, now, now - 5);
    const turn = phone.view('route', now).show;
    assert(turn.projected && turn.road === label);
    return { turn };
}
const extra = [
    ['camera', 'Камера и поворот', example('Camera'),
        'Камера через 250 м. Повернуть направо нужно раньше, через 150 м. Оба расстояния берутся из разных событий BMW.'],
    ['section', 'Начало участка', example('Section'),
        'Скобки вокруг камеры обозначают участок контроля. 300 м до его начала.'],
    ['inside', 'Внутри участка', { panel: { kind: 'inside' } },
        'Линия с точками под значком означает, что машина уже на участке. Значение остатка пути не подтверждено.'],
    ['camera-only', 'Без ведения', { panel }, 'Показывается, только если BMW передаёт событие без активного маршрута.'],
    ['road', 'Машина впереди', example('Road'),
        'Схема своей полосы. Белый силуэт означает, что BMW распознала автомобиль в этой полосе. Форма дороги условная.'],
    ['lane', 'Своя полоса', { road: { width: 3.5, cars: [] } },
        'Полоса подтверждена. Отсутствие силуэта не означает, что дорога свободна.'],
    ['acc-active', 'ACC активен', { road: { width: 3.5, cars: [], left: 1, right: 1, assist: 'active', assistGap: 3 } },
        'Без цели впереди: выбранная дистанция ACC (3 из 4) зелёными полосками перед курсором. Это ступень, а не метры.'],
    ['acc-standby', 'ACC в ожидании', { road: { width: 3.5, cars: [], left: 1, right: 1, assist: 'standby', assistGap: 3 } },
        'ACC в режиме ожидания: те же полоски серым. При нажатии водителем на газ (override) они тусклее.'],
    ['road-turn', 'Дорога и полосы', { road, turn: right, lanes: decodeLanes(LANES) },
        'Под улицей видны рекомендации навигации. Слева синие линии показывают схему своей полосы.'],
    ['combined', 'Все подсказки', { road, panel, turn: right, lanes: decodeLanes(LANES) },
        'Камера, распознанная машина, поворот и полосы показаны одновременно. Здесь используются тестовые значения.'],
    ['far', 'До поворота 3,1 км', labelAt('3,1', 100, 'Ronda Litoral'),
        'Телефон передал название текущей дороги Ronda Litoral. Пока до поворота больше 3 км, показываем это название.'],
    ['near', 'До поворота 3 км', labelAt('3', 200, 'Via Júlia'),
        'Теперь показываем подпись манёвра Via Júlia. Если она пустая, остаётся название текущей дороги. Стрелка остаётся на месте.'],
    ['city', 'Кириллица', { turn: Object.assign({}, right, { road: 'Невский проспект', dist: '0,5', unit: 'km' }) },
        'Базовая линия общая у цифр, запятой и единицы измерения. Длинное название сокращается по ширине.'],
    ['bend', 'Опасный поворот', { turn: Object.assign({}, right, { dist: '1.2', unit: 'km' }),
        panel: { kind: 'curve', side: 'left', range: 200, dist: '200', unit: 'm' } },
        'Шевроны BMW перед одиночным поворотом. Крутизна в 030 не передаётся.'],
    ['s-bend', 'Серия поворотов', { turn: Object.assign({}, right, { dist: '1.2', unit: 'km' }),
        panel: { kind: 'curve', side: 'left', then: 'right', range: 200, dist: '200', unit: 'm' } },
        'Событие LEFT_RIGHT или два противоположных поворота не дальше 150 м друг от друга: сначала шевроны первого, затем второго.'],
    ['in-bend', 'Внутри поворота', { turn: Object.assign({}, right, { dist: '1.2', unit: 'km' }),
        panel: { kind: 'curve', side: 'right', inside: true, range: 0, dist: null, unit: null } },
        'BMW сообщает, что машина уже в повороте (isInsideEvent): шевроны остаются без расстояния.'],
    ['accented', 'Диакритика', example('Roundabout'), 'Круговое движение и название улицы с диакритикой.'],
    ['call-ringing', 'Входящий звонок', { panel: { kind: 'call', state: 'incoming', label: 'Anna Schmidt', seconds: null } },
        'Наша карточка звонка (у G65 на HUD её нет). Белая трубка с волнами, имя или номер. Без маршрута это обычный контент: всплывающее окно BMW остаётся впереди.'],
    ['call-route', 'Разговор при ведении', { turn: right, lanes: decodeLanes(LANES),
        panel: { kind: 'call', state: 'active', label: 'Anna Schmidt', seconds: 754 } },
        'Во время маршрута карточка занимает место спутника слева, стрелка поворота остаётся. Зелёная трубка, время разговора, ниже имя.'],
    ['call-solo', 'Разговор без маршрута', { panel: { kind: 'call', state: 'active', label: '+49 170 1234567', seconds: 61 } },
        'Без маршрута карточка на месте SOLO. Время из VoiceCall.duration, а без него с момента ACTIVE.']
];
for (const [k, title, model, note] of extra) {
    const cv = surface(800, 480);
    cv.blit(surface(800, 480, showroom.compose(art, model, () => true)), 0, 0);
    image('live', k, title, cv, note);
}
const scenes = {
    lanes: ['Поворот с полосами', right, decodeLanes(LANES), 'Стрелка, расстояние и улица справа. Под ними подсвечены направления, переданные навигацией.'],
    ring: ['Въезд на круг', circle, row([{ otherDirections: [2] }, { isHighlighted: true, directionToFollow: 3 }]),
        'На въезде машина отметила крайнюю правую полосу. Стрелки следуют данным о полосах, даже когда форма съезда меняется.'],
    departure: ['Перед съездом', Object.assign({}, circle, { dist: '40' }), row([0, 1].map(() => ({ isHighlighted: true, directionsToFollow: [6] }))),
        'Перед съездом оба направления активны. Эти два набора стрелок воспроизводят смену рекомендаций из журнала 22 декабря.'],
    next: ['Два манёвра BMW', Object.assign({}, right, { then: { kind: 'turn', dir: 'LEFT', gap: 80 } }), null,
        'Дополнительная стрелка доступна при ведении BMW с подтверждённым следующим манёвром. В CarPlay выводится один манёвр.'],
    seven: ['Семь полос', right, row(Array.from({ length: 7 }, (_, i) =>
        i === 6 ? { isHighlighted: true, directionToFollow: 5 } : { otherDirections: [1] })), 'Здесь подсвечена крайняя правая полоса.'],
    exit: ['Съезд направо', { kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT', dist: '600', unit: 'm', road: 'Via Augusta' }],
    ahead: ['Прямо', { kind: 'turn', dir: 'STRAIGHT_ON', dist: '1.0', unit: 'km', road: 'First Street' }],
    left: ['Левый поворот', Object.assign({}, right, { dir: 'LEFT', road: 'Lake Street' })],
    uturn: ['Разворот', Object.assign({}, right, { dir: 'UTURN_LEFT', dist: '50' })],
    arrival: ['Финиш', { kind: 'destination', flag: true, dist: '100', unit: 'm', road: 'Destination' }],
    countdown: ['Обратный отсчёт полосы', right, Object.assign(decodeLanes({ rows: [LANES.rows[0], { lanes: [
        { isHighlighted: true, directionsToFollow: ['LEFT'] }, { otherDirections: ['STRAIGHT_ON'] }] }] }), { bar: .5, ccp: 2 }),
        'Справа от полос столбик отсчёта до манёвра (только навигация BMW, после двух шагов в одну сторону). Синяя метка под полосой: своя полоса (экспериментально, выключено по умолчанию). Дальше мельче полосы следующего перекрёстка.'],
    marker: ['Маркер позиции', null, null, 'Выключен по умолчанию. Обозначает наличие свежих координат GNSS. Объёмный значок машины с тенью из 3D-сцены, как на G65 без маршрута и дороги. Он неподвижен и не указывает направление поездки.']

};
for (const [k, item] of Object.entries(scenes)) {
    const [title, m, lanes, note] = item;
    const cv = surface(800, 480);
    if (m) {
        cv.blit(surface(800, 480, showroom.compose(art, { turn: m, lanes }, () => true)), 0, 0);
    } else {
        // The 3D scene's ego icon alone.
        const r = scenes3d.run(scenes3d.list().find((s) => s.name === 'parked'));
        cv.blit(surface(r.w, r.h, r.rgba), 0, 0);
    }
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
require('./motion')(folder, art);
const html = fs.readFileSync(tool('gallery.html'), 'utf8')
    .replace(/{{HUD_VERSION}}/g, require('../mgu-app.json').version)
    .replace('/*CATALOG*/[]', JSON.stringify(catalog));
fs.writeFileSync(path.join(folder, 'index.html'), html);
console.log(catalog.length + ' examples in ' + folder);
