'use strict';

// All geometry is local to the 1088 x 480 surface. No cluster or HUD coordinates.
const width = 1088;
const height = 480;
// Map-local coordinates only. The provider must account for physical cutouts
// before declaring a contiguous rectangle usable. Never slide into the route.
const band = Object.freeze({cx: 544, cy: 106, halfWidth: 230, halfHeight: 48, gap: 16});

function fitsVisibleArea(area) {
  if (!area || ![area.x, area.y, area.width, area.height].every(Number.isInteger)) return false;
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  return area.x >= 0 && area.y >= 0 && right <= width && bottom <= height &&
    area.x + band.gap <= band.cx - band.halfWidth &&
    area.y + band.gap <= band.cy - band.halfHeight &&
    right - band.gap >= band.cx + band.halfWidth &&
    bottom - band.gap >= band.cy + band.halfHeight;
}

const arrows = {
  right: 'M-25 27V-5Q-25-20-10-20H23M10-33L23-20 10-7',
  left: 'M25 27V-5Q25-20 10-20H-23M-10-33L-23-20-10-7',
  exit: 'M-22 26V9L22-29M-3-29H22V-4',
  straight: 'M0 29V-30M-17-13L0-30 17-13',
  roundabout: 'M0 30V13A19 19 0 1 0-19-6H-32M-23-15L-32-6-23 3'
};

function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const glyphWidth = require('./metrics.js');
// Keep the end of the label inside the available space even with wide glyphs.
function roadLabel(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, 256).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim().replace(/\s+/g, ' ');
  let used = 0, out = '', short = '';
  for (const ch of text) {
    const advance = glyphWidth(ch);
    if (used + advance > limit) return escapeText(short.trim() + '…');
    used += advance;
    out += ch;
    if (used <= limit - glyphWidth('…')) short = out;
  }
  return escapeText(out);
}

function distance(meters) {
  if (meters < 1000) return meters + ' m';
  return (meters < 10000 ? Number((meters / 1000).toFixed(1)) : Math.round(meters / 1000)) + ' km';
}

// Keep physical lane order. Never truncate a diagram or guess a recommendation.
function lanePanel(lanes) {
  if (lanes === 'right') lanes = [
    {direction:'straight',recommended:false},
    {direction:'straight',recommended:false},
    {direction:'right',recommended:true}
  ];
  if (!Array.isArray(lanes) || !lanes.length || lanes.length > 3) return '';
  const icons = {
    straight:'M0 17V-17M-9-8L0-17 9-8',
    left:'M10 17V3L-10-17M6-17H-10V-1',
    right:'M-10 17V3L10-17M-6-17H10V-1'
  };
  let art = '', active = false;
  for (let n=0; n<lanes.length; ++n) {
    const item = lanes[n];
    if (!item || typeof item.recommended !== 'boolean' || typeof item.direction !== 'string' ||
        !Object.prototype.hasOwnProperty.call(icons,item.direction)) return '';
    active = active || item.recommended;
    const x = 181 - (lanes.length-1-n)*36;
    art += `<path transform="translate(${x} 0)" d="${icons[item.direction]}" stroke="${item.recommended?'#79dcff':'#a2b3c9'}" stroke-width="${item.recommended?6:4}"/>`;
  }
  return active ? '<g id="lane-arrows">'+art+'</g>' : '';
}

function cue(turn, night, compact) {
  if (!turn || typeof turn.kind !== 'string' ||
      !Object.prototype.hasOwnProperty.call(arrows, turn.kind) ||
      !Number.isInteger(turn.meters) || turn.meters < 0 || turn.meters > 999000) return '';
  const laneArt = lanePanel(turn.lanes);
  const ink = night ? '#eaf3ff' : '#ffffff';
  // The compact design stays inside the same verified clearance envelope.
  if (compact === true) {
    return `<g id="guidance" transform="translate(${band.cx} ${band.cy})" data-layout="compact" font-family="Liberation Sans, Arial, sans-serif">
      <path d="M-112-39H112Q120-39 124-30L136 0L124 30Q120 39 112 39H-112Q-120 39-124 30L-136 0L-124-30Q-120-39-112-39Z" fill="#060f1e" fill-opacity=".96"/>
      <path d="M-106-38H106" stroke="#7195b4"/>
      <path d="M-49-23V23" stroke="#516278"/>
      <path d="${arrows[turn.kind]}" transform="translate(-86 1) scale(.8)" fill="none" stroke="#79dcff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="34" y="13" text-anchor="middle" fill="${ink}" font-size="37" font-weight="bold" style="font-variant-numeric:tabular-nums">${distance(turn.meters)}</text>
    </g>`;
  }
  const label = roadLabel(turn.road, laneArt ? 169 : 280);
  return `<g id="guidance" transform="translate(${band.cx} ${band.cy})" font-family="Liberation Sans, Arial, sans-serif">
    <path d="M-202-48H202Q212-48 216-38L230 0L216 38Q212 48 202 48H-202Q-212 48-216 38L-230 0L-216-38Q-212-48-202-48Z" fill="#060f1e" fill-opacity=".96"/>
    <path d="M-196-47H196" stroke="#7195b4"/>
    <path d="M-115-28V28" stroke="#516278"/>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="${arrows[turn.kind]}" transform="translate(-162 1)" stroke="${ink}" stroke-width="6"/>
      ${laneArt}
    </g>
    <text x="-92" y="${label ? 0 : 14}" fill="${ink}" font-size="41" font-weight="bold">${distance(turn.meters)}</text>
    <text x="-91" y="30" fill="#d7e8f7" font-size="23">${label}</text>
  </g>`;
}

function validFrame(data) {
  return Buffer.isBuffer(data) && data.length >= 33 && data.length <= 4194304 &&
    data.toString('hex', 0, 8) === '89504e470d0a1a0a' && data.readUInt32BE(8) === 13 &&
    data.toString('latin1', 12, 16) === 'IHDR' &&
    data.toString('hex', data.length - 12) === '0000000049454e44ae426082' &&
    data.readUInt32BE(16) === width && data.readUInt32BE(20) === height;
}

// The input is a trusted, already decoded local frame exported as PNG.
// An unknown state must never be treated as confirmation of an empty display.
function compose(input, settings) {
  if (!input || input.fresh !== true || input.mapLive !== true ||
      input.slotLocked !== false || input.bmwGuiding !== false ||
      input.assistView !== false || !validFrame(input.png)) return null;
  const night = settings.night !== false;
  const overlay = settings.guidance === true && input.phoneGuiding === true &&
    input.turnFresh === true && input.stockCue === false && input.sourceCue === false && input.bandClear === true &&
    fitsVisibleArea(input.safeArea)
    ? cue(input.turn, night, settings.compact) : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1088" height="480" viewBox="0 0 1088 480">
    <defs><linearGradient id="wings">
      <stop stop-color="#060c16"/><stop offset=".18" stop-color="#070f1c" stop-opacity=".73"/>
      <stop offset=".31" stop-color="#070f1c" stop-opacity="0"/>
      <stop offset=".66" stop-color="#070f1c" stop-opacity="0"/>
      <stop offset=".77" stop-color="#070f1c" stop-opacity=".76"/><stop offset="1" stop-color="#060c16"/>
    </linearGradient></defs>
    <rect width="1088" height="480" fill="#060c16"/>
    <image width="1088" height="480" opacity="${night ? '.84' : '1'}" xlink:href="data:image/png;base64,${input.png.toString('base64')}"/>
    <rect width="1088" height="480" fill="url(#wings)"/>
    ${overlay}
  </svg>`;
  return {svg, guidance: !!overlay};
}

module.exports = {compose, cue, width, height, band};
