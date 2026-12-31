"use strict";
/* Turtle Ball — game core: physics, CPU players, drawing and the main loop.
   Menus, touch controls and the install button live in ui.js; online play lives in net.js. */

const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const stageEl = document.getElementById('stage');
const W = 1280, H = 720, GROUND = 650, NET_X = 640, NET_TOP = 440, NET_HW = 4;
const BALL_G = 0.33;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};

/* ---------------- Fit to the window ---------------- */
let RS = 0;   // canvas pixels per game unit, so the picture stays sharp on hi-dpi screens
function fit() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const s = Math.min(vw / W, vh / H);
  stageEl.style.transform = `translate(${(vw - W * s) / 2}px,${(vh - H * s) / 2}px) scale(${s})`;
  const k = Math.max(1, Math.min(2, s * (window.devicePixelRatio || 1)));
  if (Math.abs(k - RS) > 0.05) {
    RS = k; cv.width = Math.round(W * RS); cv.height = Math.round(H * RS);
    paintBg();
  }
}
const canFullscreen = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
function toggleFullscreen() {
  try {
    if (!isFullscreen()) {
      const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req) return;
      const p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }).catch(() => {});
    } else {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) ex.call(document);
    }
  } catch (e) {}
}
cv.addEventListener('dblclick', toggleFullscreen);

/* ---------------- Audio (synthesized) ---------------- */
let AC = null, muted = store.get('crabball.muted') === '1';
function setMuted(m) { muted = m; store.set('crabball.muted', m ? '1' : '0'); }
function audio() {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
  } catch (e) {}
}
function tone(f1, f2, dur, type = 'triangle', vol = 0.2) {
  if (!AC || muted) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f1, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(f2, 1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination);
  o.start(t); o.stop(t + dur);
}
function noise(dur, vol = 0.2, freq = 1000) {
  if (!AC || muted) return;
  const n = Math.floor(AC.sampleRate * dur), b = AC.createBuffer(1, n, AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = AC.createBufferSource(); s.buffer = b;
  const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = AC.createGain(); g.gain.value = vol;
  s.connect(f).connect(g).connect(AC.destination); s.start();
}
const SFX = {
  hit()   { tone(560, 280, 0.12, 'square', 0.1); },
  jump()  { tone(300, 620, 0.1, 'triangle', 0.1); },
  dash()  { noise(0.18, 0.18, 2600); },
  spike() { noise(0.25, 0.35, 1800); tone(200, 60, 0.25, 'sawtooth', 0.18); },
  net()   { tone(160, 110, 0.1, 'square', 0.08); },
  sand()  { noise(0.35, 0.3, 600); },
  point() { [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, f, 0.14, 'square', 0.09), i * 90)); },
  win()   { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, f, 0.22, 'square', 0.1), i * 130)); },
  menu()  { tone(720, 720, 0.05, 'square', 0.07); },
  join()  { [660, 990].forEach((f, i) => setTimeout(() => tone(f, f, 0.1, 'triangle', 0.12), i * 80)); },
};

/* ---------------- Input ---------------- */
const keys = {}, hit = {};
const K = c => keys[c] || hit[c];
function typing() { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'); }
let onKeyboardUsed = null;                       // ui.js hides the touch controls when a keyboard shows up
addEventListener('keydown', e => {
  audio();
  if (typing()) return;
  keys[e.code] = true; if (!e.repeat) hit[e.code] = true;
  if (e.code === 'KeyM' && !e.repeat) setMuted(!muted);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter'].includes(e.code) || isBoundKey(e.code)) e.preventDefault();
  if (onKeyboardUsed) onKeyboardUsed();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
['pointerdown', 'touchend', 'click'].forEach(ev => addEventListener(ev, audio, { passive: true }));

// Four keyboard sets (players 1–4), one key per action. Players can change them on the SET KEYS screen; saved in this browser.
const KEY_ACTS = ['left', 'right', 'rotL', 'rotR', 'jump'];
const KEY_DEFAULTS = [
  { left:'ArrowLeft', right:'ArrowRight', rotL:'ArrowUp', rotR:'ArrowDown', jump:'Space' },
  { left:'KeyJ',      right:'KeyL',       rotL:'KeyI',    rotR:'KeyK',      jump:'KeyH' },
  { left:'KeyA',      right:'KeyD',       rotL:'KeyW',    rotR:'KeyS',      jump:'KeyQ' },
  { left:'Numpad4',   right:'Numpad6',    rotL:'Numpad8', rotR:'Numpad5',   jump:'Numpad0' },
];
// Keys that already mean something else: pause, mute, and keys the browser keeps for itself.
const KEY_RESERVED = ['Escape', 'KeyP', 'KeyM', 'Tab', 'MetaLeft', 'MetaRight', 'ContextMenu', 'CapsLock'];
const KEYMAP = KEY_DEFAULTS.map(m => Object.assign({}, m));
try {
  const saved = JSON.parse(store.get('crabball.keys') || 'null');
  if (Array.isArray(saved)) saved.forEach((m, i) => {
    if (KEYMAP[i] && m) for (const a of KEY_ACTS) if (typeof m[a] === 'string' && m[a] && !KEY_RESERVED.includes(m[a])) KEYMAP[i][a] = m[a];
  });
} catch (e) {}
function saveKeys() { store.set('crabball.keys', JSON.stringify(KEYMAP)); }
// Put a key on player p's action a. If someone else had that key, they get p's old key instead (a swap), so no key does two things.
function setKey(p, a, code) {
  const old = KEYMAP[p][a];
  for (let q = 0; q < KEYMAP.length; q++) for (const b of KEY_ACTS) if (KEYMAP[q][b] === code && !(q === p && b === a)) KEYMAP[q][b] = old;
  KEYMAP[p][a] = code; saveKeys();
}
function resetKeys(p) {
  for (const a of KEY_ACTS) setKey(p, a, KEY_DEFAULTS[p][a]);
}
const isBoundKey = code => KEYMAP.some(m => KEY_ACTS.some(a => m[a] === code));
function keyName(code, short) {
  if (!code) return '—';
  const arrows = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  if (arrows[code]) return arrows[code];
  const named = { Space: 'SPACE', Enter: 'ENTER', Backspace: 'BKSP', ShiftLeft: 'L SHIFT', ShiftRight: 'R SHIFT', ControlLeft: 'L CTRL', ControlRight: 'R CTRL',
    AltLeft: 'L ALT', AltRight: 'R ALT', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']',
    Minus: '-', Equal: '=', Backquote: '`', NumpadEnter: 'NUM ENTER', NumpadAdd: 'NUM +', NumpadSubtract: 'NUM -', NumpadMultiply: 'NUM *', NumpadDivide: 'NUM /',
    NumpadDecimal: 'NUM .', Delete: 'DEL', Insert: 'INS', Home: 'HOME', End: 'END', PageUp: 'PG UP', PageDown: 'PG DN' };
  if (named[code]) return short ? named[code].replace('NUM ', 'N') : named[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return (short ? 'N' : 'NUM ') + code.slice(6);
  return code.toUpperCase();
}
function getPads() {
  try { return [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean); } catch (e) { return []; }
}
// Controllers: every action has a list of inputs, and any of them works. An input is a short text:
//   b3 = button 3   a1- / a1+ = axis 1 pushed either way   h9u h9d h9l h9r = a D-pad that reports itself as one "hat" axis
// Players can change them on the CONTROLLER screen; saved in this browser per controller model.
const PAD_ACTS = KEY_ACTS.concat('pause');
const PAD_DEFAULTS = {
  left: ['a0-', 'b14', 'h9l'], right: ['a0+', 'b15', 'h9r'],
  rotL: ['a1-', 'b12', 'h9u', 'b4'], rotR: ['a1+', 'b13', 'h9d', 'b5'],
  jump: ['b0'], pause: ['b9'],
};
const PAD_TOKEN = /^(b\d+|a\d+[+-]|h\d+[udlr])$/;
const copyPadMap = m => { const o = {}; for (const a of PAD_ACTS) o[a] = m[a].slice(); return o; };
const PADMAPS = new Map();
try {
  const saved = JSON.parse(store.get('crabball.pads') || 'null') || {};
  for (const id in saved) {
    const m = copyPadMap(PAD_DEFAULTS);
    for (const a of PAD_ACTS) {
      const l = saved[id] && Array.isArray(saved[id][a]) ? saved[id][a].filter(t => typeof t === 'string' && PAD_TOKEN.test(t)) : [];
      if (l.length) m[a] = l;
    }
    PADMAPS.set(id, m);
  }
} catch (e) {}
function savePads() { store.set('crabball.pads', JSON.stringify(Object.fromEntries(PADMAPS))); }
// Two controllers of the same model can have different controls: the second one is saved as "name#2".
function padKey(p) {
  const n = getPads().filter(q => q.id === p.id && q.index < p.index).length;
  return n ? p.id + '#' + (n + 1) : p.id;
}
const padMap = p => PADMAPS.get(padKey(p)) || PADMAPS.get(p.id) || PAD_DEFAULTS;
// Put an input on an action. If another action used it, that action loses it (or takes the old input when it has nothing else).
function setPadInput(p, act, tok) {
  const m = copyPadMap(padMap(p)), old = m[act];
  for (const a of PAD_ACTS) if (a !== act && m[a].includes(tok)) {
    m[a] = m[a].filter(t => t !== tok);
    if (!m[a].length) m[a] = old.filter(t => t !== tok);
  }
  m[act] = [tok];
  PADMAPS.set(padKey(p), m); savePads();
}
function resetPad(p) { PADMAPS.set(padKey(p), copyPadMap(PAD_DEFAULTS)); savePads(); }

const isStdPad = p => p.mapping === 'standard';
const hatSeen = new Set();                       // hats rest outside -1..1, which is how we spot them
function isHat(p, i) {
  if (isStdPad(p)) return false;
  const k = p.id + '|' + i;
  if (Math.abs(p.axes[i]) > 1.05) hatSeen.add(k);
  return i === 9 || hatSeen.has(k);              // Chrome always puts the hat on axis 9
}
// A hat goes clockwise from up (-1) to up-left (1) in eight steps
const HAT_DIRS = ['u', 'ur', 'r', 'dr', 'd', 'dl', 'l', 'ul'];
function hatDir(v) {
  const n = (v + 1) * 3.5, i = Math.round(n);
  return i >= 0 && i < 8 && Math.abs(n - i) < 0.25 ? HAT_DIRS[i] : '';
}
function padOn(p, tok) {
  const i = parseInt(tok.slice(1), 10), end = tok.slice(-1);
  if (tok[0] === 'b') { const b = p.buttons[i]; return !!b && (b.pressed || b.value > 0.5); }
  const v = p.axes[i];
  if (v == null) return false;
  if (tok[0] === 'h') return isHat(p, i) && hatDir(v).includes(end);
  if (isHat(p, i)) return false;
  const t = i === 0 ? 0.4 : 0.5;
  return end === '-' ? v < -t : v > t;
}
const padAny = (p, toks) => toks.some(t => padOn(p, t));
// Everything being pressed on a controller right now (used when setting controls)
function padActive(p) {
  const out = [];
  p.buttons.forEach((b, i) => { if (padOn(p, 'b' + i)) out.push('b' + i); });
  p.axes.forEach((v, i) => {
    if (isHat(p, i)) { const d = hatDir(v); if (d.length === 1) out.push('h' + i + d); }
    else if (Math.abs(v) > 0.6) out.push('a' + i + (v < 0 ? '-' : '+'));
  });
  return out;
}
function padPlay(p) {
  const o = {}, m = padMap(p);
  for (const a of KEY_ACTS) o[a] = padAny(p, m[a]);
  return o;
}
// Menus: a normal controller always uses stick / D-pad, A and B. On an unusual one the buttons can be anywhere,
// so whatever the player set for the game works in menus too, and wins over our guess.
function padMenu(p) {
  const m = padMap(p), std = isStdPad(p), used = std ? [] : PAD_ACTS.flatMap(a => m[a]);
  const on = (toks, act) => padAny(p, toks.filter(t => !used.includes(t))) || (!std && !!act && padAny(p, m[act]));
  return {
    left: on(['a0-', 'b14', 'h9l'], 'left'), right: on(['a0+', 'b15', 'h9r'], 'right'),
    up: on(['a1-', 'b12', 'h9u'], 'rotL'), down: on(['a1+', 'b13', 'h9d'], 'rotR'),
    a: on(['b0', 'b2'], 'jump'), back: on(['b1', 'b8']), start: padAny(p, m.pause),
  };
}
function padInputName(p, tok) {
  const i = parseInt(tok.slice(1), 10), end = tok.slice(-1);
  if (tok[0] === 'h') return 'D-PAD ' + { u: '↑', d: '↓', l: '←', r: '→' }[end];
  if (isStdPad(p)) {
    if (tok[0] === 'a' && i < 4) return (i < 2 ? 'L' : 'R') + ' STICK ' + (i % 2 ? (end === '-' ? '↑' : '↓') : (end === '-' ? '←' : '→'));
    const dpad = ['D-PAD ↑', 'D-PAD ↓', 'D-PAD ←', 'D-PAD →'];
    const names = /054c|playstation|dualshock|dualsense|sony/i.test(p.id) ? ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'SHARE', 'OPTIONS', 'L3', 'R3', ...dpad, 'PS']
      : /057e|nintendo|joy-?con|pro controller/i.test(p.id) ? ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'L3', 'R3', ...dpad, 'HOME']
      : ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VIEW', 'MENU', 'L3', 'R3', ...dpad, 'HOME'];
    if (tok[0] === 'b' && names[i]) return names[i];
  }
  if (tok[0] === 'a') return i === 0 ? 'STICK ' + (end === '-' ? '←' : '→') : i === 1 ? 'STICK ' + (end === '-' ? '↑' : '↓') : 'AXIS ' + (i + 1) + ' ' + (end === '-' ? '−' : '+');
  return 'BUTTON ' + (i + 1);
}
// Only the inputs this controller really has
function padActName(p, act) {
  const l = padMap(p)[act].filter(t => t[0] === 'b' ? p.buttons[parseInt(t.slice(1), 10)] : t[0] === 'h' ? isHat(p, parseInt(t.slice(1), 10)) && p.axes.length > parseInt(t.slice(1), 10) : p.axes.length > parseInt(t.slice(1), 10));
  return l.map(t => padInputName(p, t)).join(' / ') || '—';
}
function padName(p) {
  const s = p.id.replace(/\s*\((?:[^()]*(?:vendor|standard gamepad))[^()]*\)/ig, '').replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '').trim() || 'Controller';
  return s.length > 34 ? s.slice(0, 33) + '…' : s;
}
// On-screen touch buttons write here (ui.js)
const touchIn = { left:0, right:0, jump:0, dash:0, spike:0, rotL:0, rotR:0 };
// dev = { maps:[keyboard sets], pads:'all' | [pad numbers], touch:bool }
function rawInput(dev) {
  const o = { left:0, right:0, jump:0, dash:0, spike:0, rotL:0, rotR:0 };
  if (!dev) return o;
  if (dev.maps) for (const m of dev.maps) { const KM = KEYMAP[m]; for (const k of KEY_ACTS) if (K(KM[k])) o[k] = 1; }
  if (dev.pads) {
    const pads = getPads();
    const list = dev.pads === 'all' ? pads : dev.pads.map(i => pads[i]).filter(Boolean);
    for (const pd of list) { const s = padPlay(pd); for (const k in o) if (s[k]) o[k] = 1; }
  }
  if (dev.touch) for (const k in o) if (touchIn[k]) o[k] = 1;
  return o;
}
let prevIn = [];
function edges(i, r) {
  const pr = prevIn[i] || {};
  r.jumpP = r.jump && !pr.jump; r.dashP = r.dash && !pr.dash; r.spikeP = r.spike && !pr.spike;
  prevIn[i] = r; return r;
}
let prevM = {};
function menuInput() {
  const r = {
    up: K('ArrowUp') || K('KeyW'), down: K('ArrowDown') || K('KeyS'),
    left: K('ArrowLeft') || K('KeyA'), right: K('ArrowRight') || K('KeyD'),
    confirm: K('Enter') || K('NumpadEnter'), esc: K('Escape') || K('KeyP'), quit: K('KeyQ'),
    back: false, start: false,
  };
  for (const p of getPads()) {
    const s = padMenu(p);
    r.up ||= s.up; r.down ||= s.down; r.left ||= s.left; r.right ||= s.right;
    r.confirm ||= s.a; r.back ||= s.back; r.start ||= s.start;
  }
  const out = {};
  for (const k in r) { r[k] = !!r[k]; out[k] = r[k]; out[k + 'P'] = r[k] && !prevM[k]; }
  prevM = r; return out;
}

/* ---------------- Looks ---------------- */
const SKINS = [   // the first one is the default
  { id:'turtle', name:'TURTLE', title:['#c8f58a', '#2f9a3a', '#0f3a14'], accent:['#3fae4a', '#1d5e25'], colors:[
    { body:'#3fae4a', dark:'#1d5e25', light:'#9be07a', skin:'#b5dc6a', skinDark:'#4e7a22', name:'GREEN' },
    { body:'#2f8fd0', dark:'#16497a', light:'#8fd3ff', skin:'#9fd9a8', skinDark:'#2f6a4a', name:'BLUE' },
    { body:'#9a5ad6', dark:'#4f2580', light:'#d2a8ff', skin:'#c9e09a', skinDark:'#5a6e2a', name:'PURPLE' },
    { body:'#ee8a22', dark:'#8a4a0a', light:'#ffc98a', skin:'#b8e0a0', skinDark:'#4a7030', name:'ORANGE' },
  ] },
  { id:'crab', name:'CRAB', title:['#ff9a72', '#d8261c', '#3a1020'], accent:['#ff5a3c', '#7a1a10'], colors:[
    { body:'#e8402a', dark:'#8f1d14', light:'#ff8b6b', name:'RED' },
    { body:'#f5b21c', dark:'#9a5a07', light:'#ffe07a', name:'GOLD' },
    { body:'#ff5f9e', dark:'#9c1f55', light:'#ffb0cf', name:'PINK' },
    { body:'#3f8fe0', dark:'#1a4a8a', light:'#9fd0ff', name:'BLUE' },
  ] },
];
// (new key on purpose: the old 'crabball.skin' was saved on every visit, picked or not, so it would keep everyone on crabs)
let skin = Math.max(0, SKINS.findIndex(s => s.id === store.get('turtleball.skin')));
let COLORS = SKINS[skin].colors;
function setSkin(i) {
  skin = i; COLORS = SKINS[i].colors;
  store.set('turtleball.skin', SKINS[i].id);
  document.title = SKINS[i].name.charAt(0) + SKINS[i].name.slice(1).toLowerCase() + ' Ball';
  const r = document.documentElement.style;
  r.setProperty('--acc0', SKINS[i].accent[0]); r.setProperty('--acc1', SKINS[i].accent[1]);
}

/* ---------------- Game state ---------------- */
const POINT_OPTS = [5, 7, 11, 15];
const DIFFS = ['EASY', 'NORMAL', 'HARD'];
let state = 'title';                 // title | lobby | play | point | over
let N = 2;                           // crabs on the court: 2 (1 v 1) or 4 (2 v 2)
// players[i] drives crab i. kind: human | cpu | host | remote | open. Even slots play left, odd slots play right.
let players = [], crabs = [], ball = null;
let winScore = POINT_OPTS.includes(+store.get('crabball.points')) ? +store.get('crabball.points') : 7;
let diff = [0, 1, 2].includes(+store.get('crabball.cpu')) && store.get('crabball.cpu') !== null ? +store.get('crabball.cpu') : 1;
let score = [0, 0], serveTeam = 0, serveTurn = [0, 0], timer = 0, shake = 0;
let particles = [], frame = 0, paused = false, banner = null, winner = -1;

const CL = 46, CR = 18, LEG = 10;   // flat crab: capsule half-length, thickness radius, leg height
function crabExtentX(c) { return Math.abs(Math.cos(c.ang)) * CL + CR; }
function crabExtentY(c) { return Math.abs(Math.sin(c.ang)) * CL + CR + LEG * Math.abs(Math.cos(c.ang)); }
function homeX(idx) {
  const side = idx % 2 ? 1 : -1;
  if (N === 2) return NET_X + side * 320;
  return NET_X + side * (idx < 2 ? 340 : 130);     // slots 0/1 start at the back, 2/3 at the front
}
function makeCrab(idx) {
  const side = idx % 2 ? 1 : -1;
  return { idx, side, team: idx % 2, x: homeX(idx), y: GROUND - CR - LEG, vx:0, vy:0, ang:0, angV:0, onGround:true,
    dashT:0, dashCD:0, airDash:false, spikeT:0, spikeCD:0, hitCD:0, walk:0, squash:0, face: -side, cpuErr: 0 };
}
function newBall(x) {
  return { x, y:390, baseY:390, vx:0, vy:0, r:20, rot:0, frozen:true, hover:0, frozenT:0, trail:[] };
}
function crabName(i) {
  const p = players[i];
  return p && p.name && p.kind !== 'cpu' ? p.name : COLORS[i].name;
}
function teamName(t) {
  const ids = crabs.filter(c => c.team === t).map(c => c.idx);
  if (ids.length === 1) return crabName(ids[0]);
  if (net) return ids.map(crabName).join(' & ');
  return COLORS[t].name + ' TEAM';
}
function startGame() {
  score = [0, 0]; crabs = Array.from({ length: N }, (_, i) => makeCrab(i));
  serveTeam = Math.random() < 0.5 ? 0 : 1; serveTurn = [-1, -1]; serveTurn[serveTeam] = 0;
  particles = []; paused = false; winner = -1; banner = null; prevIn = [];
  serve();
}
function serve() {
  const tc = crabs.filter(c => c.team === serveTeam);
  const srv = tc[serveTurn[serveTeam] % tc.length];
  crabs.forEach(c => {
    let d = 320;
    if (N > 2) d = c.team === serveTeam ? (c === srv ? 340 : 130) : (c.idx < 2 ? 340 : 130);
    c.x = NET_X + c.side * d; c.y = GROUND - CR - LEG; c.vx = c.vy = 0; c.ang = c.angV = 0; c.dashT = 0; c.spikeT = 0;
    c.cpuErr = rndErr();
  });
  ball = newBall(srv.x);
  banner = { text: crabName(srv.idx) + ' SERVES', t: 75 };
  state = 'play';
}
function awardPoint(team) {
  score[team]++;
  if (team !== serveTeam) { serveTeam = team; serveTurn[team]++; }
  state = 'point'; timer = 110;
  fx('point', ball.x, GROUND);
  if (score[team] >= winScore) winner = team;
}

/* ---------------- Effects (sound + particles; the host forwards them to online guests) ---------------- */
function fx(type, x, y, a) {
  fxLocal(type, x, y, a);
  if (net && net.role === 'host') netEvent(type, x, y, a);
}
function fxLocal(type, x, y, a) {
  switch (type) {
    case 'hit': SFX.hit(); break;
    case 'jump': SFX.jump(); break;
    case 'dash': SFX.dash(); puff(x, y, 8, a ? '#e9cf8c' : '#ffffff'); break;
    case 'spike': SFX.spike(); sparks(x, y); shake = Math.max(shake, a || 3); break;
    case 'net': SFX.net(); break;
    case 'land': puff(x, GROUND, 5, '#e9cf8c'); break;
    case 'point': SFX.sand(); setTimeout(SFX.point, 200); puff(x, GROUND, 26, '#e9cf8c'); shake = 8; break;
    case 'win': SFX.win(); break;
  }
}
function puff(x, y, n, col) {
  for (let i = 0; i < n; i++) particles.push({ x, y, vx:(Math.random() - 0.5) * 7, vy:-Math.random() * 6,
    l:30 + Math.random() * 25, col, r:3 + Math.random() * 5, g:0.25 });
}
function sparks(x, y) {
  for (let i = 0; i < 22; i++) {
    const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 7;
    particles.push({ x, y, vx:Math.cos(a) * s, vy:Math.sin(a) * s, l:20 + Math.random() * 15,
      col: Math.random() < 0.5 ? '#fff36b' : '#ff9f3a', r:2 + Math.random() * 3, g:0.05 });
  }
}

/* ---------------- Physics ---------------- */
function updCrab(c, inp) {
  const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (c.dashT > 0) c.dashT--;
  else c.vx += (dir * 7.5 - c.vx) * 0.5;
  if (inp.jumpP && c.onGround) { c.vy = -18; c.onGround = false; fx('jump', c.x, c.y); }
  if (inp.dashP && c.dashCD <= 0 && (c.onGround || !c.airDash)) {
    const d = dir || c.face;
    c.vx = d * 19; c.dashT = 12; c.dashCD = 40;
    if (!c.onGround) { c.airDash = true; c.vy = Math.min(c.vy, -2); }
    fx('dash', c.x, c.y + 10, c.onGround ? 1 : 0);
  }
  if (inp.spikeP && c.spikeCD <= 0) { c.spikeT = 14; c.spikeCD = 26; }
  if (c.dashCD > 0) c.dashCD--;
  if (c.spikeCD > 0) c.spikeCD--;
  if (c.spikeT > 0) c.spikeT--;
  if (c.hitCD > 0) c.hitCD--;
  const rd = (inp.rotR ? 1 : 0) - (inp.rotL ? 1 : 0);
  c.angV += (rd * 0.11 - c.angV) * 0.35;
  c.ang += c.angV;
  if (c.ang > Math.PI) c.ang -= Math.PI * 2;
  if (c.ang < -Math.PI) c.ang += Math.PI * 2;

  let g = 0.75;
  if (c.dashT > 0 && !c.onGround) g = 0.12;
  if (!inp.jump && c.vy < 0) g += 0.6;
  c.vy += g; c.x += c.vx; c.y += c.vy;
  const ex = crabExtentX(c), ey = crabExtentY(c);
  const minX = c.side < 0 ? ex : NET_X + NET_HW + ex, maxX = c.side < 0 ? NET_X - NET_HW - ex : W - ex;
  if (c.x < minX) { c.x = minX; c.vx = 0; c.dashT = 0; }
  if (c.x > maxX) { c.x = maxX; c.vx = 0; c.dashT = 0; }
  if (c.y + ey >= GROUND) {
    if (!c.onGround && c.vy > 2) { c.squash = 8; fx('land', c.x, GROUND); }
    c.y = GROUND - ey; c.vy = 0; c.onGround = true; c.airDash = false;
  } else c.onGround = false;
  if (c.onGround && Math.abs(c.vx) > 0.5) c.walk += Math.abs(c.vx) * 0.09;
  if (c.squash > 0) c.squash--;
}

function crabBall(c) {
  const b = ball, ca = Math.cos(c.ang), sa = Math.sin(c.ang);
  // closest point on the crab's flat body (a rotated capsule)
  let t = (b.x - c.x) * ca + (b.y - c.y) * sa;
  t = Math.max(-CL, Math.min(CL, t));
  const px = c.x + ca * t, py = c.y + sa * t;
  const dx = b.x - px, dy = b.y - py, d = Math.hypot(dx, dy), reach = CR + b.r;
  // Spike: swing the claws at a nearby ball
  if (c.spikeT > 0 && d < reach + 50 && b.y < c.y + 10) {
    if (!c.onGround) { b.vx = c.face * (15 + Math.random() * 3); b.vy = 7.5; }
    else { b.vx = c.face * 9.5; b.vy = -14; }
    c.spikeT = 0; c.hitCD = 10; b.frozen = false;
    fx('spike', b.x, b.y, c.onGround ? 3 : 10); return;
  }
  if (d < reach && c.hitCD <= 0) {
    const nx = d ? dx / d : sa, ny = d ? dy / d : -ca;
    b.x = px + nx * reach; b.y = py + ny * reach;
    // velocity of the touching point: crab motion + spin
    const ox = px - c.x, oy = py - c.y;
    const cvx = c.vx - c.angV * oy, cvy = c.vy + c.angV * ox;
    let rvx = b.vx - cvx, rvy = b.vy - cvy;
    const dot = rvx * nx + rvy * ny;
    if (dot < 0) { rvx -= 1.8 * dot * nx; rvy -= 1.8 * dot * ny; }
    const nd = rvx * nx + rvy * ny;                 // always pop off the shell along its normal
    if (nd < 12) { rvx += (12 - nd) * nx; rvy += (12 - nd) * ny; }
    b.vx = rvx + cvx * 0.8; b.vy = rvy + cvy * 0.8;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 22) { b.vx *= 22 / sp; b.vy *= 22 / sp; }
    b.frozen = false; c.hitCD = 5; fx('hit', b.x, b.y);
    c.cpuErr = rndErr();
  }
}

function netBall() {
  const b = ball;
  const px = Math.max(NET_X - NET_HW, Math.min(b.x, NET_X + NET_HW));
  const py = Math.max(NET_TOP, Math.min(b.y, GROUND));
  let dx = b.x - px, dy = b.y - py, d = Math.hypot(dx, dy);
  if (d < b.r) {
    if (d === 0) { dx = b.x < NET_X ? -1 : 1; dy = 0; d = 1; }
    const nx = dx / d, ny = dy / d;
    b.x = px + nx * b.r; b.y = py + ny * b.r;
    const dot = b.vx * nx + b.vy * ny;
    if (dot < 0) {
      b.vx -= 1.7 * dot * nx; b.vy -= 1.7 * dot * ny;
      if (ny < -0.9 && Math.abs(b.vx) < 1) b.vx += Math.random() < 0.5 ? -1.5 : 1.5; // never balance on the pole
      if (Math.abs(dot) > 1) fx('net', b.x, b.y);
    }
  }
}

function updBall() {
  const b = ball;
  if (b.frozen) {
    b.hover += 0.06; b.y = b.baseY + Math.sin(b.hover) * 6;
    if (state === 'play') { if (++b.frozenT > 300) b.frozen = false; crabs.forEach(crabBall); }
    return;
  }
  const S = 3;
  for (let s = 0; s < S; s++) {
    b.vy += BALL_G / S; b.x += b.vx / S; b.y += b.vy / S;
    if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.9; }
    if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.9; }
    if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.9; }   // the top of the screen is a ceiling
    netBall();
    if (state === 'play') {
      crabs.forEach(crabBall);
      if (b.y + b.r >= GROUND) { b.y = GROUND - b.r; awardPoint(b.x < NET_X ? 1 : 0); }
    }
    if (state !== 'play' && b.y + b.r > GROUND) {
      b.y = GROUND - b.r; b.vy *= -0.45; b.vx *= 0.7;
      if (Math.abs(b.vy) < 1) b.vy = 0;
    }
  }
  b.rot += b.vx * 0.03;
  b.trail.push({ x:b.x, y:b.y });
  if (b.trail.length > 30) b.trail.shift();
}

/* ---------------- CPU ---------------- */
function rndErr() { return (Math.random() - 0.5) * [50, 24, 8][diff]; }
let predF = -1, predX = 0;
function predictLanding() {                 // where the ball will come down to hitting height
  if (predF === frame) return predX;
  const b = ball; predF = frame;
  if (b.frozen) return (predX = b.x);
  let sx = b.x, sy = b.y, svx = b.vx, svy = b.vy;
  const hitY = GROUND - 70;
  for (let i = 0; i < 260; i++) {
    svy += BALL_G; sx += svx; sy += svy;
    if (sx < b.r) { sx = b.r; svx = -svx * 0.9; }
    if (sx > W - b.r) { sx = W - b.r; svx = -svx * 0.9; }
    if (sy < b.r) { sy = b.r; svy = Math.abs(svy) * 0.9; }
    if (sy > hitY && svy > 0) break;
  }
  return (predX = sx);
}
function cpuInput(c) {
  const b = ball, s = c.side, o = { left:0, right:0, jump:0, dash:0, spike:0, rotL:0, rotR:0 };
  if (!b) return o;
  const M = x => s > 0 ? x : W - x;           // mirror so every CPU thinks it's on the right side
  const react = [0.12, 0.25, 0.45][diff];
  const px = M(predictLanding()), bx = M(b.x), cx = M(c.x);
  const mine = px > NET_X;
  const mate = crabs.find(m => m !== c && m.side === s);
  // with a teammate, whoever is closer plays the ball; the other covers the rest of the court
  let go = true, rest = 930;
  if (mate) {
    const ref = b.frozen ? bx : px, mx = M(mate.x);
    const dc = Math.abs(cx - ref), dm = Math.abs(mx - ref);
    go = dc < dm - 10 || (Math.abs(dc - dm) <= 10 && c.idx < mate.idx);
    rest = cx >= mx ? NET_X + 330 : NET_X + 130;
  }
  let target;
  if (!go) target = mate && (mine || b.frozen) ? ((b.frozen ? bx : px) > NET_X + 250 ? NET_X + 130 : NET_X + 360) : rest;
  else if (b.frozen) target = bx > NET_X ? bx + 6 : rest;
  else if (mine) target = px + 6 + c.cpuErr;
  else target = rest;
  const dx = (s > 0 ? target : W - target) - c.x;
  if (dx > 8) o.right = 1; else if (dx < -8) o.left = 1;

  // tilt the shell so the ball bounces toward the net (more tilt from further back)
  const back = Math.min(1, Math.abs(c.x - NET_X) / 600);
  const aim = go && (mine || b.frozen) ? -s * (0.15 + 0.4 * back) : 0;
  const da = aim - c.ang;
  if (da > 0.05) o.rotR = 1; else if (da < -0.05) o.rotL = 1;

  if (!go) { if (!c.onGround) o.jump = 1; return o; }
  const bdx = bx - cx, bdy = c.y - b.y;
  if (b.frozen) {
    if (bx > NET_X && Math.abs(bdx - 6) < 12 && c.onGround && Math.random() < 0.05) o.jump = 1;
  } else if (bx > NET_X - 60) {
    if (c.onGround && Math.abs(bdx) < 80 && bdy > 80 && bdy < 250 && b.vy > -4 && Math.random() < react) o.jump = 1;
    if (!c.onGround) {
      o.jump = 1;
    }
  }
  return o;
}
function slotInput(i) {
  const p = players[i];
  if (!p || p.kind === 'cpu' || p.kind === 'open') return edges(i, cpuInput(crabs[i]));
  if (p.kind === 'remote') return remoteInput(p);
  return edges(i, rawInput(p.dev));
}

/* ---------------- Update ---------------- */
const clouds = Array.from({ length: 7 }, (_, i) => ({ x: i * 200 + Math.random() * 100, y: 40 + Math.random() * 180, s: 0.6 + Math.random() * 0.6, v: 0.1 + Math.random() * 0.2 }));
const titleCrabs = [makeCrab(0), makeCrab(1)];
titleCrabs[0].x = 230; titleCrabs[1].x = 1050;

function update() {
  frame++;
  clouds.forEach(c => { c.x += c.v; if (c.x > W + 150) { c.x = -150; c.y = 40 + Math.random() * 180; } });
  UI.tick();
  const inGame = state === 'play' || state === 'point' || state === 'over';
  if (net && net.role === 'client') clientTick();
  else if (state === 'over') {
    crabs.forEach(c => updCrab(c, { jump:1, jumpP: c.team === winner && c.onGround && (frame + c.idx * 9) % 40 === 0 }));
    if (ball) updBall();
  } else if (inGame && !paused) {
    const inps = crabs.map((c, i) => slotInput(i));
    crabs.forEach((c, i) => updCrab(c, inps[i]));
    updBall();
    if (state === 'point' && --timer <= 0) {
      if (winner >= 0) { state = 'over'; fx('win'); UI.show('over'); }
      else serve();
    }
    if (banner && --banner.t <= 0) banner = null;
  }
  if (state === 'title' || state === 'lobby') {
    titleCrabs.forEach((c, i) => {
      updCrab(c, getTitleIn(c, frame * 0.02 + i * 3));
      c.x = i === 0 ? Math.max(70, Math.min(230, c.x)) : Math.max(1050, Math.min(1210, c.x));
    });
  }
  stepParticles();
  if (net && net.role === 'host') hostTick();
}
function getTitleIn(c, t) {
  const o = { left: Math.sin(t) < -0.3 ? 1 : 0, right: Math.sin(t) > 0.3 ? 1 : 0, jump:1,
    rotL: Math.sin(t * 1.7) < -0.6 ? 1 : 0, rotR: Math.sin(t * 1.7) > 0.6 || Math.abs(c.ang) > 0.6 && c.ang < 0 ? 1 : 0 };
  if (Math.abs(c.ang) > 0.6 && c.ang > 0) { o.rotL = 1; o.rotR = 0; }
  o.jumpP = c.onGround && Math.random() < 0.01;
  return o;
}
function stepParticles() {
  for (const p of particles) { p.x += p.vx; p.y += p.vy; p.vy += p.g; p.l--; }
  particles = particles.filter(p => p.l > 0);
  if (shake > 0) shake *= 0.85;
  if (shake < 0.3) shake = 0;
}

/* ---------------- Drawing helpers ---------------- */
function ell(x, y, rx, ry, rot = 0) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); }
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

const bg = document.createElement('canvas');
function paintBg() {
  bg.width = Math.round(W * RS); bg.height = Math.round(H * RS);
  const g = bg.getContext('2d');
  g.setTransform(RS, 0, 0, RS, 0, 0);
  let gr = g.createLinearGradient(0, 0, 0, 440);
  gr.addColorStop(0, '#36aef0'); gr.addColorStop(1, '#a9e7ff');
  g.fillStyle = gr; g.fillRect(0, 0, W, 440);
  // sea
  gr = g.createLinearGradient(0, 430, 0, 620);
  gr.addColorStop(0, '#1a8fca'); gr.addColorStop(1, '#5fd0ea');
  g.fillStyle = gr; g.fillRect(0, 430, W, 200);
  g.fillStyle = '#d6f6ff'; g.fillRect(0, 428, W, 3);
  // island (rock + sand cap)
  g.fillStyle = '#6f6253';
  g.beginPath(); g.moveTo(950, 482); g.quadraticCurveTo(1010, 440, 1080, 452); g.quadraticCurveTo(1160, 445, 1210, 482); g.closePath(); g.fill();
  g.fillStyle = '#8d7d69';
  g.beginPath(); g.moveTo(985, 470); g.quadraticCurveTo(1060, 448, 1130, 456); g.quadraticCurveTo(1100, 468, 985, 470); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(945, 481, 270, 3);
  // palm tree
  g.strokeStyle = '#6b4520'; g.lineWidth = 12; g.lineCap = 'round';
  g.beginPath(); g.moveTo(1075, 455); g.quadraticCurveTo(1090, 400, 1060, 345); g.stroke();
  g.strokeStyle = '#8b5e2e'; g.lineWidth = 3;
  for (let i = 0; i < 8; i++) {
    const t = i / 8, x = (1 - t) * (1 - t) * 1075 + 2 * (1 - t) * t * 1090 + t * t * 1060, y = (1 - t) * (1 - t) * 455 + 2 * (1 - t) * t * 400 + t * t * 345;
    g.beginPath(); g.moveTo(x - 6, y); g.lineTo(x + 6, y - 3); g.stroke();
  }
  const leaves = [[-1.1, 70], [-0.4, 75], [0.3, 70], [-2.2, 65], [-2.9, 60], [0.9, 55]];
  for (const [a, len] of leaves) {
    g.save(); g.translate(1060, 345); g.rotate(a);
    g.fillStyle = '#2f9a3a'; g.strokeStyle = '#1c5e22'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.5, -22, len, 12); g.quadraticCurveTo(len * 0.5, -4, 0, 0); g.fill(); g.stroke();
    g.restore();
  }
  g.fillStyle = '#7a4a1e'; [[-6, 6], [6, 4], [0, 10]].forEach(([dx, dy]) => { g.beginPath(); g.arc(1060 + dx, 345 + dy, 6, 0, 7); g.fill(); });
  // sand
  gr = g.createLinearGradient(0, 600, 0, H);
  gr.addColorStop(0, '#f8e7b8'); gr.addColorStop(1, '#e6c983');
  g.fillStyle = gr;
  g.beginPath(); g.moveTo(0, 612);
  for (let x = 0; x <= W; x += 20) g.lineTo(x, 610 + Math.sin(x * 0.012) * 5);
  g.lineTo(W, H); g.lineTo(0, H); g.fill();
  for (let i = 0; i < 500; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(170,130,60,0.35)' : 'rgba(255,255,255,0.5)';
    g.fillRect(Math.random() * W, 620 + Math.random() * 100, 2, 2);
  }
  // a few shells / starfish
  const star = (x, y, r, c) => {
    g.fillStyle = c; g.beginPath();
    for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    g.fill();
  };
  star(140, 690, 12, '#ff8a5c'); star(1180, 700, 10, '#ff6f91');
  g.fillStyle = '#fff2e0'; g.beginPath(); g.arc(470, 700, 8, Math.PI, 0); g.fill();
  g.beginPath(); g.arc(860, 695, 7, Math.PI, 0); g.fill();
}

function drawCloud(x, y, s) {
  const blobs = [[0, 0, 30], [32, -12, 34], [66, 0, 28], [30, 10, 30], [-26, 8, 22], [92, 10, 20]];
  ctx.fillStyle = '#9dd4f0';
  for (const [dx, dy, r] of blobs) { ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s + 3, (r + 3) * s, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#ffffff';
  for (const [dx, dy, r] of blobs) { ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, r * s, 0, 7); ctx.fill(); }
}
function drawSun(x, y) {
  ctx.save(); ctx.translate(x, y);
  ctx.rotate(frame * 0.004);
  ctx.fillStyle = '#ffd94a';
  for (let i = 0; i < 12; i++) { ctx.rotate(Math.PI / 6); ctx.beginPath(); ctx.moveTo(-8, -44); ctx.lineTo(0, -66); ctx.lineTo(8, -44); ctx.fill(); }
  ctx.restore();
  ctx.fillStyle = '#ffe766'; ctx.strokeStyle = '#f0a020'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, 40, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#7a4a10';
  ctx.beginPath(); ctx.arc(x - 13, y - 6, 4, 0, 7); ctx.arc(x + 13, y - 6, 4, 0, 7); ctx.fill();
  ctx.strokeStyle = '#7a4a10'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y + 4, 14, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
  ctx.fillStyle = 'rgba(255,120,90,0.45)';
  ell(x - 22, y + 8, 6, 4); ctx.fill(); ell(x + 22, y + 8, 6, 4); ctx.fill();
}
function drawScene() {
  ctx.drawImage(bg, 0, 0, W, H);
  drawSun(78, 78);
  clouds.forEach(c => drawCloud(c.x, c.y, c.s));
  // sea glints
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    const x = ((i * 157 + frame * 0.25 * ((i % 3) + 1)) % (W + 40)) - 20, y = 445 + ((i * 53) % 150);
    if (x > 940 && x < 1220 && y < 490) continue;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 14 + (i % 4) * 4, y); ctx.stroke();
  }
  // shoreline foam
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 10) ctx.lineTo(x, 606 + Math.sin(x * 0.012) * 5 + Math.sin(x * 0.05 + frame * 0.05) * 2);
  ctx.stroke();
}

function drawNet() {
  ctx.fillStyle = 'rgba(0,0,0,0.15)'; ell(NET_X + 6, GROUND + 4, 14, 4); ctx.fill();
  ctx.fillStyle = '#f4f4f4'; ctx.strokeStyle = '#7d8a96'; ctx.lineWidth = 2;
  rr(NET_X - NET_HW, NET_TOP, NET_HW * 2, GROUND - NET_TOP + 4, 3); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8402a';
  for (let y = NET_TOP + 20; y < GROUND; y += 40) ctx.fillRect(NET_X - NET_HW + 1, y, NET_HW * 2 - 2, 12);
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(NET_X, NET_TOP, 7, 0, 7); ctx.fill(); ctx.stroke();
}

function drawBall(b) {
  const h = Math.max(0, GROUND - b.y);
  const s = Math.max(0.25, 1 - h / 600);
  ctx.fillStyle = `rgba(0,0,0,${0.22 * s})`; ell(b.x, GROUND + 3, 22 * s, 6 * s); ctx.fill();
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
  ctx.beginPath(); ctx.arc(0, 0, b.r, 0, 7); ctx.fillStyle = '#ffffff'; ctx.fill();
  ctx.save(); ctx.clip();
  ctx.fillStyle = '#3d8fe0'; ctx.beginPath(); ctx.arc(-b.r * 1.15, -b.r * 0.2, b.r * 0.95, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffcf3a'; ctx.beginPath(); ctx.arc(b.r * 0.9, b.r * 0.95, b.r * 0.95, 0, 7); ctx.fill();
  ctx.strokeStyle = '#2a3340'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(-b.r * 1.15, -b.r * 0.2, b.r * 0.95, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.arc(b.r * 0.9, b.r * 0.95, b.r * 0.95, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.arc(b.r * 0.4, -b.r * 1.3, b.r * 1.1, 0, 7); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#2a3340'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, b.r, 0, 7); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.7)'; ell(b.x - 7, b.y - 8, 6, 4, -0.6); ctx.fill();
}
function drawTrail(t) {
  if (t.length < 2) return;
  ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = '#7dff6a'; ctx.shadowBlur = 14;
  for (let i = 1; i < t.length; i++) {
    const a = i / t.length;
    ctx.strokeStyle = `rgba(150,255,120,${a * 0.9})`; ctx.lineWidth = 1 + a * 6;
    ctx.beginPath(); ctx.moveTo(t[i - 1].x, t[i - 1].y); ctx.lineTo(t[i].x, t[i].y); ctx.stroke();
  }
  ctx.restore();
}

// accessories that tell the four players apart
function partyHat(x, y, s, tilt) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt || 0); ctx.scale(s, s);
  const cone = () => { ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(0, -32); ctx.lineTo(10, 0); ctx.closePath(); };
  cone(); ctx.fillStyle = '#7a4dff'; ctx.fill();
  ctx.save(); cone(); ctx.clip();
  ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 4;
  for (let i = -1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(-14, -i * 9); ctx.lineTo(14, -i * 9 - 10); ctx.stroke(); }
  ctx.restore();
  cone(); ctx.strokeStyle = '#3a1f8a'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, -33, 5, 0, 7); ctx.fill(); ctx.stroke();
  ctx.restore();
}
function crown(x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(-12, -14); ctx.lineTo(-6, -7); ctx.lineTo(0, -17); ctx.lineTo(6, -7); ctx.lineTo(12, -14); ctx.lineTo(11, 0); ctx.closePath();
  ctx.fillStyle = '#ffd23a'; ctx.strokeStyle = '#9a6a00'; ctx.lineWidth = 2.5; ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8402a'; ctx.beginPath(); ctx.arc(0, -5, 2.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff';
  for (const [a, b] of [[-12, -15], [0, -18], [12, -15]]) { ctx.beginPath(); ctx.arc(a, b, 2, 0, 7); ctx.fill(); }
  ctx.restore();
}
function lookAngle(c, ex, ey) {   // direction from an eye (crab-local coords) to the ball
  if (!ball) return 0;
  const wx = c.x + ex * Math.cos(c.ang) - ey * Math.sin(c.ang), wy = c.y + ex * Math.sin(c.ang) + ey * Math.cos(c.ang);
  return Math.atan2(ball.y - wy, ball.x - wx) - c.ang;
}

function drawClaw(x, y, s, open, col) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(s * 0.5); ctx.scale(0.8, 0.8);
  ctx.fillStyle = col.body; ctx.strokeStyle = col.dark; ctx.lineWidth = 3;
  ctx.save(); ctx.rotate(-s * (0.35 + open)); ell(s * 2, -9, 10, 16); ctx.fill(); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.rotate(s * (0.3 + open * 0.6)); ell(s * 2, 7, 9, 12); ctx.fill(); ctx.stroke(); ctx.restore();
  ctx.fillStyle = col.light; ell(s * -1, -12, 3, 5); ctx.fill();
  ctx.restore();
}
function drawTurtle(c) {
  const col = COLORS[c.idx], f = c.face;
  const h = GROUND - (c.y + crabExtentY(c)), sh = Math.max(0.3, 1 - h / 400);
  ctx.fillStyle = `rgba(0,0,0,${0.2 * sh})`; ell(c.x, GROUND + 3, crabExtentX(c) * sh, 8 * sh); ctx.fill();

  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang);
  const sq = c.squash / 8; ctx.scale(1 + sq * 0.12, 1 - sq * 0.2);
  const spk = c.spikeT > 0;
  // stubby legs
  ctx.fillStyle = col.skin; ctx.strokeStyle = col.skinDark; ctx.lineWidth = 3;
  [-34, -13, 13, 34].forEach((lx, i) => {
    const ph = c.onGround ? Math.sin(c.walk + i * 1.6) : 0;
    const len = c.onGround ? CR + LEG - 4 - Math.max(0, ph) * 3 : CR - 2;
    rr(lx - 8 + ph * 3, 4, 16, len, 7); ctx.fill(); ctx.stroke();
  });
  // tail
  ctx.beginPath(); ctx.moveTo(-f * 44, 2); ctx.quadraticCurveTo(-f * 62, 4 + Math.sin(frame * 0.2) * 2, -f * 64, 12); ctx.lineTo(-f * 44, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
  // neck + head (head pokes out further when spiking)
  const hx = f * (spk ? 70 : 60), hy = spk ? -14 : -8 + Math.sin(frame * 0.08 + c.idx) * 1.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = col.skinDark; ctx.lineWidth = 19;
  ctx.beginPath(); ctx.moveTo(f * 36, 2); ctx.lineTo(hx - f * 6, hy + 3); ctx.stroke();
  ctx.strokeStyle = col.skin; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(f * 36, 2); ctx.lineTo(hx - f * 6, hy + 3); ctx.stroke();
  ctx.fillStyle = col.skin; ctx.strokeStyle = col.skinDark; ctx.lineWidth = 3;
  ell(hx, hy, 16, 13); ctx.fill(); ctx.stroke();
  // mouth
  ctx.strokeStyle = col.skinDark; ctx.lineWidth = 2.5;
  if (spk) { ctx.fillStyle = '#6a1e1e'; ell(hx + f * 9, hy + 5, 5, 4); ctx.fill(); }
  else { ctx.beginPath(); ctx.arc(hx + f * 6, hy + 2, 6, f > 0 ? 0.1 * Math.PI : 0.4 * Math.PI, f > 0 ? 0.6 * Math.PI : 0.9 * Math.PI); ctx.stroke(); }
  // eye
  const ex = hx + f * 4, ey = hy - 4;
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = col.skinDark; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ex, ey, 5.5, 0, 7); ctx.fill(); ctx.stroke();
  if (c.idx === 0) {
    // sunglasses
    ctx.fillStyle = '#16161e';
    rr(ex - 8, ey - 6, 16, 11, 4); ctx.fill();
    ctx.fillRect(f > 0 ? hx - 14 : ex + 6, ey - 3, 10, 3);
    ctx.fillStyle = 'rgba(120,220,255,0.7)';
    ctx.beginPath(); ctx.moveTo(ex - 5, ey - 3); ctx.lineTo(ex, ey - 3); ctx.lineTo(ex - 4, ey + 2); ctx.fill();
  } else {
    const a = lookAngle(c, ex, ey);
    ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * 2, ey + Math.sin(a) * 2, 2.8, 0, 7); ctx.fill();
    if (c.idx === 1) {
      // red cap
      ctx.fillStyle = '#e8402a'; ctx.strokeStyle = '#8f1d14'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(hx - f * 2, hy - 7, 12, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      rr(f > 0 ? hx - 2 : hx - 18, hy - 10, 20, 5, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx - f * 2, hy - 19, 2.3, 0, 7); ctx.fill();
    } else if (c.idx === 2) partyHat(hx - f * 3, hy - 10, 0.75, -f * 0.25);
    else crown(hx - f * 2, hy - 9, 0.8);
  }
  // front flipper swings up to spike
  if (spk) {
    ctx.fillStyle = col.skin; ctx.strokeStyle = col.skinDark; ctx.lineWidth = 3;
    ell(f * 46, -26, 18, 7, -f * 0.9); ctx.fill(); ctx.stroke();
  }
  // shell: belly rim + scuted dome
  ctx.fillStyle = '#ecd894'; ctx.strokeStyle = col.dark; ctx.lineWidth = 3;
  ell(0, 10, 51, 8); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-50, 9); ctx.bezierCurveTo(-50, -30, 50, -30, 50, 9); ctx.quadraticCurveTo(0, 15, -50, 9); ctx.closePath();
  const gr = ctx.createLinearGradient(0, -22, 0, 12);
  gr.addColorStop(0, col.light); gr.addColorStop(0.55, col.body); gr.addColorStop(1, col.dark);
  ctx.fillStyle = gr; ctx.fill();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = col.dark; ctx.lineWidth = 2; ctx.fillStyle = 'rgba(255,255,255,0.12)';
  const hex = (x, y, r) => { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.8); } ctx.closePath(); ctx.fill(); ctx.stroke(); };
  hex(0, -8, 12); hex(-24, -4, 11); hex(24, -4, 11); hex(-44, 4, 10); hex(44, 4, 10);
  ctx.restore();
  ctx.strokeStyle = col.dark; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-50, 9); ctx.bezierCurveTo(-50, -30, 50, -30, 50, 9); ctx.quadraticCurveTo(0, 15, -50, 9); ctx.closePath(); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.3)'; ell(-14, -15, 9, 3, -0.15); ctx.fill();
  ctx.restore();
}
function drawCrab(c) {
  if (SKINS[skin].id === 'turtle') return drawTurtle(c);
  const col = COLORS[c.idx];
  // ground shadow
  const h = GROUND - (c.y + crabExtentY(c)), sh = Math.max(0.3, 1 - h / 400);
  ctx.fillStyle = `rgba(0,0,0,${0.2 * sh})`; ell(c.x, GROUND + 3, crabExtentX(c) * sh, 8 * sh); ctx.fill();

  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang);
  const sq = c.squash / 8; ctx.scale(1 + sq * 0.12, 1 - sq * 0.2);
  // legs (under the shell)
  ctx.strokeStyle = col.dark; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 5;
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const ph = c.onGround ? Math.sin(c.walk + i * 2.1 + (s > 0 ? Math.PI : 0)) : 0;
    const bx = s * (12 + i * 12), by = 8;
    const kx = s * (24 + i * 12), ky = 14 + ph * 2 - (c.onGround ? 0 : 3);
    const fx = s * (28 + i * 12) + ph * 3, fy = c.onGround ? CR + LEG - 1 : CR + 3;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
  }
  // arms + claws at the ends of the shell
  const raise = c.spikeT > 0 ? 1 : 0.15 + Math.sin(frame * 0.08 + c.idx) * 0.08;
  const open = c.spikeT > 0 ? 0.5 : 0.1;
  for (const s of [-1, 1]) {
    const cx = s * (54 + raise * 2), cy = -8 - raise * 14;
    ctx.strokeStyle = col.dark; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(s * 42, 0); ctx.lineTo(cx - s * 4, cy + 6); ctx.stroke();
    ctx.strokeStyle = col.body; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(s * 42, 0); ctx.lineTo(cx - s * 4, cy + 6); ctx.stroke();
    drawClaw(cx, cy, s, open, col);
  }
  // eye stalks
  ctx.strokeStyle = col.dark; ctx.lineWidth = 5;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 10, -14); ctx.lineTo(s * 13, -30); ctx.stroke(); }
  // flat shell
  const gr = ctx.createLinearGradient(0, -CR - 2, 0, CR);
  gr.addColorStop(0, col.light); gr.addColorStop(0.5, col.body); gr.addColorStop(1, col.dark);
  ctx.fillStyle = gr; ctx.strokeStyle = col.dark; ctx.lineWidth = 3;
  ell(0, 0, 50, CR + 1); ctx.fill(); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ell(-16, -9, 7, 3); ctx.fill(); ell(8, -11, 4, 2); ctx.fill(); ell(26, -6, 3, 2); ctx.fill();
  // mouth
  ctx.strokeStyle = col.dark; ctx.lineWidth = 2.5;
  if (c.spikeT > 0) { ctx.fillStyle = col.dark; ell(0, 4, 5, 5); ctx.fill(); }
  else { ctx.beginPath(); ctx.arc(0, -1, 7, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke(); }
  if (c.idx === 3) crown(0, -14, 0.85);
  // eyes
  for (const s of [-1, 1]) {
    const ex = s * 13, ey = -34;
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = col.dark; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(ex, ey, 8, 0, 7); ctx.fill(); ctx.stroke();
    if (c.idx !== 0) {
      const a = lookAngle(c, ex, ey);
      ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * 3, ey + Math.sin(a) * 3, 3.8, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * 3 - 1.2, ey + Math.sin(a) * 3 - 1.2, 1.2, 0, 7); ctx.fill();
    }
  }
  if (c.idx === 0) {
    // sunglasses
    ctx.fillStyle = '#16161e';
    rr(-24, -41, 21, 13, 5); ctx.fill(); rr(3, -41, 21, 13, 5); ctx.fill();
    ctx.fillRect(-5, -37, 10, 3);
    ctx.fillStyle = 'rgba(120,220,255,0.7)';
    ctx.beginPath(); ctx.moveTo(-21, -38); ctx.lineTo(-14, -38); ctx.lineTo(-19, -31); ctx.fill();
    ctx.beginPath(); ctx.moveTo(6, -38); ctx.lineTo(13, -38); ctx.lineTo(8, -31); ctx.fill();
  } else if (c.idx === 1) {
    // little blue cap on the shell
    ctx.fillStyle = '#2f6fd6'; ctx.strokeStyle = '#163a7a'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(0, -15, 13, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    rr(c.face > 0 ? -2 : -20, -18, 22, 5, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -28, 2.5, 0, 7); ctx.fill();
  } else if (c.idx === 2) partyHat(0, -15, 0.9, 0);
  ctx.restore();
}

function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.min(1, p.l / 20);
    ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const FONT = s => `900 ${s}px "Arial Rounded MT Bold","Trebuchet MS","Arial Black",sans-serif`;
function bubble(str, x, y, size, c1, c2, t, outline = '#3a1020', maxW = 1180) {
  ctx.save();
  ctx.font = FONT(size);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const chars = [...str];
  let ws = chars.map(ch => ctx.measureText(ch).width), tot = ws.reduce((a, b) => a + b, 0);
  if (tot > maxW) {
    size *= maxW / tot; ctx.font = FONT(size);
    ws = chars.map(ch => ctx.measureText(ch).width); tot = ws.reduce((a, b) => a + b, 0);
  }
  let cx = x - tot / 2;
  chars.forEach((ch, i) => {
    const lx = cx + ws[i] / 2, ly = y + Math.sin(t * 0.08 + i * 0.7) * 5;
    ctx.save(); ctx.translate(lx, ly); ctx.rotate(Math.sin(t * 0.05 + i * 1.3) * 0.06);
    ctx.lineWidth = size * 0.2; ctx.strokeStyle = outline; ctx.strokeText(ch, 0, 4);
    ctx.lineWidth = size * 0.16; ctx.strokeText(ch, 0, 0);
    const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g; ctx.fillText(ch, 0, 0);
    ctx.save(); ctx.beginPath(); ctx.rect(-size, -size, size * 2, size * 0.75); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fillText(ch, 0, 0); ctx.restore();
    ctx.restore();
    cx += ws[i];
  });
  ctx.restore();
}
function text(str, x, y, size, color = '#fff', align = 'center', outline = '#1a2a3a') {
  ctx.save();
  ctx.font = `900 ${size}px "Arial Rounded MT Bold","Trebuchet MS",sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  if (outline) { ctx.lineWidth = size * 0.22; ctx.strokeStyle = outline; ctx.strokeText(str, x, y); }
  ctx.fillStyle = color; ctx.fillText(str, x, y);
  ctx.restore();
}
const TEAM_HI = [['#ff9a72', '#d8261c'], ['#fff6a0', '#ffad1c']];

function drawScore() {
  const bx = W / 2 - 95, by = 676, bw = 190, bh = 38;
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; rr(bx + 3, by + 4, bw, bh, 8); ctx.fill();
  ctx.fillStyle = '#fffdf5'; ctx.strokeStyle = '#2a3340'; ctx.lineWidth = 3;
  rr(bx, by, bw, bh, 8); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W / 2 - 22, by); ctx.lineTo(W / 2 - 22, by + bh); ctx.moveTo(W / 2 + 22, by); ctx.lineTo(W / 2 + 22, by + bh); ctx.stroke();
  // centre emblem: a tiny ball split in the two team colours
  ctx.save(); ctx.beginPath(); ctx.arc(W / 2, by + bh / 2, 12, 0, 7); ctx.clip();
  ctx.fillStyle = COLORS[0].body; ctx.fillRect(W / 2 - 12, by, 12, bh);
  ctx.fillStyle = COLORS[1].body; ctx.fillRect(W / 2, by, 12, bh);
  ctx.restore();
  ctx.strokeStyle = '#2a3340'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(W / 2, by + bh / 2, 12, 0, 7); ctx.stroke();
  text(String(score[0]), W / 2 - 58, by + bh / 2 + 1, 28, COLORS[0].body, 'center', '#2a3340');
  text(String(score[1]), W / 2 + 58, by + bh / 2 + 1, 28, COLORS[1].body, 'center', '#2a3340');
  if ((state === 'play' || state === 'point') && winner < 0 && (score[0] === winScore - 1 || score[1] === winScore - 1)) {
    const pulse = 1 + Math.sin(frame * 0.15) * 0.06;
    ctx.save(); ctx.translate(bx - 80, by + bh / 2); ctx.scale(pulse, pulse);
    text('{Game Point}', 0, 0, 20, '#ffb020', 'center', '#5a2a00');
    ctx.restore();
  }
  text('First to ' + winScore, bx + bw + 70, by + bh / 2, 16, '#fff', 'center', '#7a5a20');
}

function drawTitle(big) {
  drawScene();
  titleCrabs.forEach(drawCrab);
  const sk = SKINS[skin];
  if (!big) { bubble(sk.name + ' BALL', W / 2, 54, 58, sk.title[0], sk.title[1], frame, sk.title[2]); return; }
  // sunburst
  ctx.save(); ctx.translate(W / 2, 175); ctx.rotate(frame * 0.003);
  for (let i = 0; i < 16; i++) {
    ctx.rotate(Math.PI / 8);
    ctx.fillStyle = i % 2 ? 'rgba(255,230,90,0.55)' : 'rgba(255,200,60,0.4)';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-40, -300); ctx.lineTo(40, -300); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#ffe14d'; ctx.strokeStyle = '#f0a020'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(W / 2, 175, 110, 0, 7); ctx.fill(); ctx.stroke();
  bubble(sk.name, W / 2, 125, sk.name.length > 4 ? 104 : 120, sk.title[0], sk.title[1], frame, sk.title[2]);
  bubble('BALL', W / 2, 238, 120, '#fff6a0', '#ffad1c', frame + 40, '#5a2a00');
}

function winnerLines() {
  const t = winner;
  if (net) return [teamName(t), N === 2 ? 'WINS!' : 'WIN!'];
  if (N === 2) { const p = players[t]; return [(p && p.kind === 'cpu' ? 'CPU' : COLORS[t].name) + ' ' + SKINS[skin].name, 'WINS!']; }
  return [COLORS[t].name + ' TEAM', 'WINS!'];
}
function mySlot() { return net ? (net.role === 'host' ? 0 : net.slot) : -1; }

function draw() {
  ctx.setTransform(RS, 0, 0, RS, 0, 0);
  ctx.save();
  if (shake) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  const inGame = (state === 'play' || state === 'point' || state === 'over') && crabs.length;
  if (!inGame) { drawTitle(UI.bigTitle()); drawParticles(); ctx.restore(); return; }

  drawScene();
  drawNet();
  crabs.forEach(drawCrab);
  if (ball) { if (!ball.frozen) drawTrail(ball.trail); drawBall(ball); }
  drawParticles();
  drawScore();

  const me = mySlot();
  for (const c of crabs) {
    const p = players[c.idx];
    let tag;
    if (net) tag = p && (p.kind === 'host' || p.kind === 'remote') ? (p.name || 'P' + (c.idx + 1)) : 'CPU';
    else tag = !p || p.kind === 'cpu' ? 'CPU' : 'P' + (c.idx + 1);
    text(tag, c.x, c.y - 68, 14, '#fff', 'center', COLORS[c.idx].dark);
    if (c.idx === me) {
      const y = c.y - 88 + Math.sin(frame * 0.15) * 3;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1a2a3a'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(c.x - 9, y - 8); ctx.lineTo(c.x + 9, y - 8); ctx.lineTo(c.x, y + 3); ctx.closePath(); ctx.stroke(); ctx.fill();
    }
  }
  if (net) {
    text('ROOM ' + net.code, W - 16, 22, 16, '#fff', 'right', '#1a3a5a');
    if (net.role === 'client' && net.rtt) text(Math.round(net.rtt) + ' ms', W - 16, 44, 13, '#d6f6ff', 'right', '#1a3a5a');
  }

  if (banner) {
    const t = banner.t, s = t > 60 ? 1 + (t - 60) * 0.05 : 1;
    ctx.save(); ctx.globalAlpha = Math.min(1, t / 15); ctx.translate(W / 2, 300); ctx.scale(s, s);
    bubble(banner.text, 0, 0, 56, TEAM_HI[serveTeam][0], TEAM_HI[serveTeam][1], frame, '#2a1a10', 1100);
    ctx.restore();
  }
  if (state === 'point' && winner < 0 && timer > 40) {
    ctx.save(); ctx.globalAlpha = Math.min(1, (timer - 40) / 15);
    bubble('POINT ' + teamName(serveTeam) + '!', W / 2, 200, 64, TEAM_HI[serveTeam][0], TEAM_HI[serveTeam][1], frame, '#2a1a10', 1100);
    ctx.restore();
  }
  if (state === 'over' && winner >= 0) {
    ctx.fillStyle = 'rgba(10,30,50,0.45)'; ctx.fillRect(0, 0, W, H);
    const [l1, l2] = winnerLines();
    bubble(l1, W / 2, 190, 96, TEAM_HI[winner][0], TEAM_HI[winner][1], frame, '#2a1a10', 1150);
    bubble(l2, W / 2, 300, 96, '#ffffff', '#9fe3ff', frame + 20, '#1a3a5a');
    text(`${score[0]}  –  ${score[1]}`, W / 2, 390, 44, '#fff');
  }
  if (paused) {
    ctx.fillStyle = 'rgba(10,30,50,0.55)'; ctx.fillRect(0, 0, W, H);
    bubble('PAUSED', W / 2, 250, 96, '#ffffff', '#9fe3ff', frame, '#1a3a5a');
    if (net && net.role === 'client') text('The host paused the game', W / 2, 345, 26, '#fff');
  }
  ctx.restore();
}

/* ---------------- Main loop ---------------- */
let acc = 0, last = performance.now();
const STEP = 1000 / 60;
function loop(now) {
  acc += Math.min(100, now - last); last = now;
  while (acc >= STEP) { update(); acc -= STEP; for (const k in hit) delete hit[k]; }
  draw();
  requestAnimationFrame(loop);
}
