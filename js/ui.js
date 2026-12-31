"use strict";
/* Turtle Ball — menus, online lobby, touch controls and the "get the app" button. Boots the game at the bottom. */

const uiRoot = document.getElementById('ui');
const isTouch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const canShare = isTouch && !!navigator.share;
let installEvt = null, pendingCode = '';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) if (kid != null && kid !== false && kid !== '') el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
let toastT = 0;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2600);
}

/* ---------------- Menu items ---------------- */
// Every element with class "it" can be picked with the arrow keys / a gamepad, hovered with a mouse or tapped.
function btn(label, act, o = {}) {
  const el = h('div', { class: 'it btn ' + (o.cls || '') + (o.disabled ? ' disabled' : ''), 'data-k': o.key || label, 'data-def': o.def ? 1 : null, role: 'button' }, label);
  el._act = o.disabled ? null : act; el._row = o.row;
  return el;
}
function opt(label, value, change, o = {}) {
  const l = h('span', { class: 'arr' }, '◀'), r = h('span', { class: 'arr' }, '▶');
  const el = h('div', { class: 'it btn opt ' + (o.cls || ''), 'data-k': o.key || label, 'data-def': o.def ? 1 : null, role: 'button' },
    o.dot != null && h('span', { class: 'dot', style: `background:${COLORS[o.dot].body};border-color:${COLORS[o.dot].dark}` }),
    h('span', { class: 'lbl' }, label), l, h('span', { class: 'val' }, String(value())), r);
  el._change = d => { change(d); UI.render(true); };
  el._act = () => el._change(1);
  l.addEventListener('click', e => { e.stopPropagation(); SFX.menu(); el._change(-1); });
  r.addEventListener('click', e => { e.stopPropagation(); SFX.menu(); el._change(1); });
  return el;
}
function field(label, attrs, onEnter, o = {}) {
  const inp = h('input', Object.assign({ type: 'text', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go' }, attrs));
  const el = h('label', { class: 'it field ' + (o.cls || ''), 'data-k': o.key || label }, h('span', { class: 'lbl' }, label), inp);
  el._input = inp; el._row = o.row;
  el._act = () => inp.focus();
  inp.addEventListener('keydown', e => {
    e.stopPropagation();                      // keep typing away from the game's own key handling
    if (e.key === 'Enter') { e.preventDefault(); inp.blur(); if (onEnter) onEnter(); else UI.move(1); }
    else if (e.key === 'ArrowDown' || e.key === 'Tab') { e.preventDefault(); UI.move(e.shiftKey ? -1 : 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); UI.move(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); inp.blur(); }
  });
  return el;
}

const UI = {
  cur: null, arg: null, sel: 0, items: [], cool: 0,
  show(name, arg) {
    if (typing()) document.activeElement.blur();
    this.cur = name; this.arg = arg; this.cool = name === 'over' ? 50 : 4;
    this.render(false);
  },
  msg(text, buttons) { this.show('msg', { text, buttons }); },
  bigTitle() { const d = this.cur && SCREENS[this.cur]; return !!(d && d.big); },
  render(keep) {
    const def = this.cur && SCREENS[this.cur];
    const oldKey = keep && this.items[this.sel] ? this.items[this.sel].dataset.k : null;
    uiRoot.textContent = '';
    this.items = [];
    if (!def) return;
    const scr = h('div', { class: 'screen ' + (def.big ? 'big ' : 'small ') + (def.cls || '') }, def.render(this.arg));
    uiRoot.append(scr);
    this.items = [...scr.querySelectorAll('.it')].filter(el => !el.classList.contains('disabled'));
    this.items.forEach((el, i) => {
      el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') this.setSel(i); });
      el.addEventListener('click', e => {
        if (e.target.closest('.arr') || e.target.tagName === 'INPUT') return;
        this.setSel(i);
        if (el._act && !el._input) { SFX.menu(); el._act(); }
      });
    });
    let s = oldKey != null ? this.items.findIndex(el => el.dataset.k === oldKey) : -1;
    if (s < 0) s = keep ? Math.min(this.sel, this.items.length - 1) : this.items.findIndex(el => el.dataset.def);
    this.sel = Math.max(0, s);
    this.paint(false);
  },
  paint(fromKeys) {
    this.items.forEach((el, i) => el.classList.toggle('sel', i === this.sel));
    if (!fromKeys) return;
    const el = this.items[this.sel];
    if (el && el.closest('.flist')) el.scrollIntoView({ block: 'nearest' });
    if (el && el._input && !isTouch) el._input.focus({ preventScroll: true });
    else if (typing()) document.activeElement.blur();
  },
  setSel(i, fromKeys) { if (i !== this.sel || fromKeys) { this.sel = i; this.paint(fromKeys); } },
  move(d) {
    const n = this.items.length; if (!n) return;
    SFX.menu(); this.setSel((this.sel + d + n) % n, true);
  },
  tick() {
    const m = menuInput();
    syncTouchVisibility();
    if (this.cur === 'pads') padsTick();
    if (capture && capture.pad) { padCaptureTick(); return; }
    if (!this.cur) {
      if ((m.escP || m.startP) && inGameState() && crabs.length) openPause();
      return;
    }
    if (this.cool > 0) { this.cool--; return; }
    const def = SCREENS[this.cur], el = this.items[this.sel];
    if (m.upP) this.move(-1);
    if (m.downP) this.move(1);
    if ((m.leftP || m.rightP) && el) {
      const d = m.rightP ? 1 : -1;
      if (el._change) { SFX.menu(); el._change(d); }
      else if (el._row != null) {
        const j = this.sel + d;
        if (this.items[j] && this.items[j]._row === el._row) { SFX.menu(); this.setSel(j, true); }
      }
    }
    const startP = m.startP && !(m.backP || m.upP || m.downP || m.leftP || m.rightP);   // pause may share a button with these
    if ((m.confirmP || startP) && el && el._act) { SFX.menu(); el._act(); }
    else if ((m.escP || m.backP) && def.back) { SFX.menu(); def.back(this.arg); }
    else if (m.quitP && this.cur === 'pause' && !net) goMenu();
  },
};

/* ---------------- Local games ---------------- */
const DEV_IDS = ['cpu', 'kb0', 'kb1', 'kb2', 'kb3', 'pad0', 'pad1', 'pad2', 'pad3'].concat(isTouch ? ['touch'] : []);
function devLabel(id) {
  if (id === 'cpu') return 'CPU';
  if (id.startsWith('kb')) { const m = KEYMAP[+id.slice(2)]; return 'KEYS ' + keyName(m.left, true) + ' ' + keyName(m.right, true); }
  if (id === 'touch') return 'TOUCH';
  const n = +id.slice(3);
  return 'GAMEPAD ' + (n + 1) + (getPads()[n] ? ' ✓' : '');
}
function devFor(id, slot) {
  const d = id.startsWith('kb') ? { maps: [+id.slice(2)] } : id.startsWith('pad') ? { pads: [+id.slice(3)] } : {};
  if (id === 'touch' || (slot === 0 && isTouch)) d.touch = true;
  return d;
}
let local4 = null;
function local4Defaults() {
  const pads = getPads().length;
  if (isTouch && !pads) return ['touch', 'cpu', 'cpu', 'cpu'];
  return ['kb0', 'kb1', pads >= 1 ? 'pad0' : 'kb2', pads >= 2 ? 'pad1' : 'kb3'];   // 4 people on one keyboard unless controllers are plugged in
}
function startLocal(kind) {
  netLeave();
  if (kind === '1p') { N = 2; players = [{ kind: 'human', dev: { maps: [0, 1], pads: 'all', touch: true } }, { kind: 'cpu' }]; }
  else if (kind === '2p') { N = 2; players = [{ kind: 'human', dev: { maps: [0], pads: [0], touch: true } }, { kind: 'human', dev: { maps: [1], pads: [1] } }]; }
  else { N = 4; players = local4.map((id, i) => id === 'cpu' ? { kind: 'cpu' } : { kind: 'human', dev: devFor(id, i) }); }
  startGame(); UI.show(null); SFX.point();
}
function changePoints(d) {
  winScore = POINT_OPTS[(POINT_OPTS.indexOf(winScore) + d + POINT_OPTS.length) % POINT_OPTS.length];
  store.set('crabball.points', winScore);
  if (net && net.role === 'host') hostLobbyChanged();
}
function openPause() {
  if (!(net && net.role === 'client')) paused = true;
  UI.show('pause');
}
function resume() { paused = false; UI.show(null); }

/* ---------------- Install ("get the app") ---------------- */
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
addEventListener('appinstalled', () => { installEvt = null; toast('Installed! Turtle Ball is on your home screen / app list.'); });
function getApp() {
  if (installEvt) {
    const ev = installEvt; installEvt = null;
    ev.prompt();
    if (ev.userChoice) ev.userChoice.then(r => { if (r.outcome === 'accepted') toast('Installing Turtle Ball…'); }).catch(() => {});
    return;
  }
  UI.show('install');
}
function installHelp() {
  const ua = navigator.userAgent;
  const iOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  const android = /Android/.test(ua);
  const firefox = /Firefox|FxiOS/.test(ua);
  const safariMac = /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox|OPR/.test(ua);
  if (iOS) return ['ON IPHONE / IPAD', ['Tap the Share button  (square with an arrow ↑)', 'Scroll down and tap “Add to Home Screen”', 'Tap Add — Turtle Ball is now an app on your home screen']];
  if (android && firefox) return ['ON ANDROID', ['Tap the ⋮ menu', 'Tap “Install” or “Add to Home screen”']];
  if (android) return ['ON ANDROID', ['Tap the ⋮ menu (top right)', 'Tap “Install app” or “Add to Home screen”', 'Turtle Ball shows up with your other apps']];
  if (safariMac) return ['IN SAFARI ON MAC', ['Open the File menu', 'Choose “Add to Dock…”', 'Click Add — Turtle Ball opens in its own window']];
  if (firefox) return ['IN FIREFOX', ['Firefox on computers can’t install web apps', 'Open this page in Chrome, Edge or Safari', 'Then choose Get the App again']];
  return ['IN CHROME OR EDGE', ['Click the install icon at the right end of the address bar', 'or open the ⋮ menu → “Cast, save and share” → “Install page as app”', 'Turtle Ball opens in its own window, even offline']];
}

/* ---------------- Online helpers ---------------- */
function qrSvg(url) {
  try { const q = qrcode(0, 'M'); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
  catch (e) { return ''; }
}
function fallbackCopy(s) {
  const ta = h('textarea', { style: 'position:fixed;left:-999px;opacity:0' }); ta.value = s;
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
  ta.remove(); return ok;
}
function copyText(s) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(s).then(() => true, () => fallbackCopy(s));
  return Promise.resolve(fallbackCopy(s));
}
function shareInvite() {
  if (!net) return;
  const url = joinUrl(net.code), text = `Join my Turtle Ball game! Room code ${net.code}`;
  if (canShare) { navigator.share({ title: 'Turtle Ball', text, url }).catch(() => {}); return; }
  copyText(url).then(ok => toast(ok ? 'Invite link copied — paste it to your friends!' : url));
}
function doJoin() {
  const v = document.getElementById('f-code');
  if (v) pendingCode = cleanCode(v.value);
  joinGame(pendingCode);
}

/* ---------------- Screens ---------------- */
const keyLine = p => { const m = KEYMAP[p], n = c => keyName(c);
  return `P${p + 1}:  ${n(m.left)} / ${n(m.right)} move   ${n(m.rotL)} / ${n(m.rotR)} rotate   ${n(m.jump)} jump`; };
const KEY_LABELS = { left: 'MOVE LEFT', right: 'MOVE RIGHT', rotL: 'ROTATE ↺', rotR: 'ROTATE ↻', jump: 'JUMP', pause: 'PAUSE' };
let keyP = 0, capture = null, keysBack = 'settings';
let padSel = 0, padsBack = 'settings';
function openPads(from) { padsBack = from; capture = null; UI.show('pads'); }
function openKeys(from, p) { keysBack = from; if (p != null) keyP = p; UI.show('keys'); }
const dot = i => h('span', { class: 'dot', style: `background:${COLORS[i].body};border-color:${COLORS[i].dark}` });
function footer() {
  if (isTouch) return h('div', { class: 'foot' }, h('div', null, 'Tap a mode to play  ·  PLAY ONLINE to play friends on their own phones'), h('div', { class: 'dim' }, 'Turn your sound on for the full beach experience'));
  return h('div', { class: 'foot' },
    h('div', { class: 'p1' }, keyLine(0)),
    h('div', { class: 'p2' }, keyLine(1) + '      (any controller works too)'),
    h('div', { class: 'dim' }, 'ENTER select  ·  ESC pause  ·  M mute  ·  change controls in SETTINGS'));
}
const SCREENS = {
  main: { big: true, render: () => [
    h('div', { class: 'menu' },
      btn('1 PLAYER  vs  CPU', () => startLocal('1p'), { def: true }),
      btn('2 PLAYERS', () => startLocal('2p')),
      btn('4 PLAYERS  ·  2 v 2', () => { if (!local4) local4 = local4Defaults(); UI.show('local4'); }),
      accountsOn ? h('div', { class: 'row' }, btn('PLAY ONLINE', () => UI.show('online'), { cls: 'online', row: 2 }),
        btn('FRIENDS' + (askCount() ? ' (' + askCount() + ')' : ''), () => UI.show('friends'), { cls: 'online', row: 2, key: 'friends' }))
        : btn('PLAY ONLINE', () => UI.show('online'), { cls: 'online' }),
      h('div', { class: 'row' },
        btn('SETTINGS', () => UI.show('settings'), { row: 1 }),
        isStandalone() ? btn('CONTROLS', () => UI.show('controls'), { row: 1 }) : btn('GET THE APP', getApp, { row: 1, cls: 'app' }))),
    footer(),
  ] },

  local4: { back: () => UI.show('main'), render: () => {
    const cell = i => opt('P' + (i + 1), () => devLabel(local4[i]), d => {
      local4[i] = DEV_IDS[(DEV_IDS.indexOf(local4[i]) + d + DEV_IDS.length) % DEV_IDS.length];
    }, { cls: 'slotopt', dot: i, key: 'slot' + i });
    const pads = getPads().length;
    return h('div', { class: 'panel' },
      h('div', { class: 'heading' }, '4 PLAYERS  ·  2 v 2'),
      h('div', { class: 'grid2' },
        h('div', { class: 'th' }, dot(0), 'LEFT TEAM'), h('div', { class: 'th' }, dot(1), 'RIGHT TEAM'),
        cell(0), cell(1), cell(2), cell(3)),
      h('div', { class: 'note' }, '◀ ▶ to choose who plays each spot  ·  4 people can share one keyboard  ·  ' +
        (pads ? `${pads} controller${pads > 1 ? 's' : ''} connected` : 'controllers work too')),
      opt('POINTS TO WIN', () => winScore, changePoints, { cls: 'compact' }),
      h('div', { class: 'row' }, btn('START', () => startLocal('4p'), { row: 1, cls: 'go', def: true }), btn('SET KEYS', () => openKeys('local4'), { row: 1 })),
      h('div', { class: 'row' }, btn('CONTROLLER', () => openPads('local4'), { row: 2 }), btn('BACK', () => UI.show('main'), { row: 2 })));
  } },

  friends: friendsScreen,

  online: { back: () => UI.show('main'), render: () => h('div', { class: 'panel' },
    h('div', { class: 'heading' }, 'PLAY ONLINE'),
    field('YOUR NAME', { id: 'f-name', maxlength: 10, value: myName, placeholder: 'TYPE IT HERE',
      oninput: e => { myName = cleanName(e.target.value); store.set('crabball.name', myName); } }),
    h('div', { class: 'row' }, btn('HOST 2 PLAYERS', () => hostGame(2), { row: 1, def: !pendingCode }), btn('HOST 4 PLAYERS', () => hostGame(4), { row: 1 })),
    h('div', { class: 'or' }, 'or join a friend'),
    h('div', { class: 'row' },
      field('CODE', { id: 'f-code', maxlength: 4, value: pendingCode, placeholder: 'ABCD',
        oninput: e => { const v = cleanCode(e.target.value); if (v !== e.target.value) e.target.value = v; pendingCode = v; } }, doJoin, { row: 2, cls: 'codef' }),
      btn('JOIN', doJoin, { row: 2, cls: 'go', def: !!pendingCode })),
    btn('BACK', () => UI.show('main')),
    h('div', { class: 'note' }, 'Host a game, then share the 4-letter code or QR code. Friends can join from any phone, tablet or computer.'),
  ) },

  lobby: { back: () => goMenu(), render: () => {
    if (!net) return [];
    const host = net.role === 'host', max = net.max || players.length || 2, me = mySlot();
    const slot = i => {
      const p = players[i] || { kind: 'open' };
      const open = p.kind === 'open';
      const name = open ? 'waiting for a player…' : p.kind === 'cpu' ? 'CPU' : (p.name || 'P' + (i + 1));
      const tag = i === me ? 'YOU' : p.kind === 'host' ? 'HOST' : '';
      const swap = host && max === 4;
      const el = h('div', { class: 'slot' + (open ? ' open' : '') + (swap ? ' it' : '') + (swap && net.pick === i ? ' picked' : ''), 'data-k': 'slot' + i },
        dot(i), h('span', { class: 'pn' }, 'P' + (i + 1)), h('span', { class: 'nm' }, name), tag && h('span', { class: 'tag' }, tag));
      if (swap) el._act = () => {
        if (net.pick < 0) net.pick = i; else { const a = net.pick; net.pick = -1; hostSwap(a, i); }
        UI.render(true);
      };
      return el;
    };
    const joined = players.filter(p => p.kind === 'remote' || p.kind === 'host').length;
    return h('div', { class: 'panel lobby' },
      h('div', { class: 'lobtop' },
        h('div', { class: 'codebox' },
          h('div', { class: 'lbl' }, host ? 'YOUR ROOM CODE' : 'ROOM CODE'),
          h('div', { class: 'code' }, net.code.split('').map(ch => h('span', null, ch))),
          btn(canShare ? 'SHARE INVITE' : 'COPY INVITE LINK', shareInvite, { cls: 'small' })),
        h('div', { class: 'qrbox' }, h('div', { class: 'qr', html: qrSvg(joinUrl(net.code)) }), h('div', { class: 'lbl' }, 'SCAN TO JOIN'))),
      h('div', { class: 'teams' },
        h('div', { class: 'team' }, h('div', { class: 'th' }, dot(0), max === 4 ? 'LEFT TEAM' : 'LEFT SIDE'), slot(0), max === 4 && slot(2)),
        h('div', { class: 'team' }, h('div', { class: 'th' }, dot(1), max === 4 ? 'RIGHT TEAM' : 'RIGHT SIDE'), slot(1), max === 4 && slot(3))),
      host ? [
        h('div', { class: 'note' }, max === 4
          ? (net.pick >= 0 ? 'Now tap the player to swap with' : `${joined} of 4 here  ·  tap two players to swap them  ·  empty spots become CPUs`)
          : (hostCanStart() ? 'Ready when you are!' : 'Waiting for your friend to join…')),
        opt('POINTS TO WIN', () => winScore, changePoints, { cls: 'compact' }),
        h('div', { class: 'row' }, btn('START GAME', hostStart, { row: 1, cls: 'go', disabled: !hostCanStart(), def: true }), btn('LEAVE', goMenu, { row: 1 })),
      ] : [
        h('div', { class: 'note' }, `First to ${winScore}  ·  waiting for the host to start the game…`),
        btn('LEAVE', goMenu, { def: true }),
      ]);
  } },

  settings: { back: () => UI.show('main'), render: () => h('div', { class: 'panel' },
    h('div', { class: 'heading' }, 'SETTINGS'),
    opt('POINTS TO WIN', () => winScore, changePoints, { def: true }),
    opt('CPU', () => DIFFS[diff], d => { diff = (diff + d + 3) % 3; store.set('crabball.cpu', diff); }),
    opt('LOOK', () => SKINS[skin].name, d => setSkin((skin + d + SKINS.length) % SKINS.length)),
    opt('SOUND', () => muted ? 'OFF' : 'ON', () => setMuted(!muted)),
    canFullscreen && btn('FULLSCREEN', toggleFullscreen),
    h('div', { class: 'row' }, btn('SET KEYS', () => openKeys('settings'), { row: 1 }), btn('CONTROLLER', () => openPads('settings'), { row: 1 })),
    h('div', { class: 'row' }, btn('HOW TO PLAY', () => UI.show('controls'), { row: 2 }), btn('BACK', () => UI.show('main'), { row: 2 })),
  ) },

  keys: { back: () => { capture = null; UI.show(keysBack); }, render: () => {
    const m = KEYMAP[keyP];
    return h('div', { class: 'panel' },
      h('div', { class: 'heading' }, 'SET KEYS'),
      opt('PLAYER', () => 'P' + (keyP + 1), d => { capture = null; keyP = (keyP + d + 4) % 4; }, { cls: 'compact', dot: keyP, key: 'player' }),
      KEY_ACTS.map((a, i) => {
        const waiting = capture && capture.p === keyP && capture.a === a;
        return btn(h('span', { class: 'krow' }, h('span', { class: 'kact' }, KEY_LABELS[a]), h('span', { class: 'kkey' + (waiting ? ' wait' : '') }, waiting ? 'PRESS A KEY…' : keyName(m[a]))),
          () => { capture = { p: keyP, a }; UI.render(true); }, { cls: 'compact keybtn', key: 'k' + a, def: i === 0 && !capture });
      }),
      h('div', { class: 'note' }, 'Pick a row, then press the new key  ·  ESC cancels  ·  P and M are kept for pause and mute'),
      h('div', { class: 'row' }, btn('RESET P' + (keyP + 1), () => { capture = null; resetKeys(keyP); toast(`P${keyP + 1} keys are back to normal`); UI.render(true); }, { row: 1 }),
        btn('DONE', () => { capture = null; UI.show(keysBack); }, { row: 1, cls: 'go' })));
  } },

  pads: { back: () => { capture = null; UI.show(padsBack); }, render: () => {
    const pads = getPads(), done = () => { capture = null; UI.show(padsBack); };
    if (!pads.length) return h('div', { class: 'panel' },
      h('div', { class: 'heading' }, 'SET CONTROLLER'),
      h('div', { class: 'msgtext' }, 'Plug in or pair a controller, then press any button on it'),
      h('div', { class: 'note' }, 'Xbox, PlayStation, Nintendo, USB pads and arcade sticks all work'),
      btn('BACK', done, { def: true }));
    padSel = Math.min(padSel, pads.length - 1);
    const p = pads[padSel];
    return h('div', { class: 'panel' },
      h('div', { class: 'heading' }, 'SET CONTROLLER'),
      opt('CONTROLLER', () => padSel + 1 + ' of ' + pads.length, d => { capture = null; padSel = (padSel + d + pads.length) % pads.length; }, { cls: 'compact', key: 'player' }),
      h('div', { class: 'note' }, padName(p)),
      PAD_ACTS.map((a, i) => {
        const waiting = capture && capture.pad && capture.a === a;
        return btn(h('span', { class: 'krow' }, h('span', { class: 'kact' }, KEY_LABELS[a]),
          h('span', { class: 'kkey' + (waiting ? ' wait' : ''), 'data-act': a }, waiting ? 'PRESS A BUTTON…' : padActName(p, a))),
          () => { capture = { pad: padKey(p), a, held: padActive(p), tok: null, n: 0, until: performance.now() + 8000 }; UI.render(true); },
          { cls: 'compact keybtn padbtn', key: 'k' + a, def: i === 0 && !capture });
      }),
      h('div', { class: 'note' }, 'Pick a row, then press a button or push a stick  ·  Boxes light up when you use them'),
      h('div', { class: 'row' }, btn('RESET', () => { capture = null; resetPad(p); toast('Controller is back to normal'); UI.render(true); }, { row: 1 }),
        btn('DONE', done, { row: 1, cls: 'go' })));
  } },

  controls: { back: () => UI.show('main'), render: () => h('div', { class: 'panel wide' },
    h('div', { class: 'heading' }, 'HOW TO PLAY'),
    h('div', { class: 'help' },
      h('p', null, 'Keep the ball off your sand! Bounce it off your shell — tilt your shell to aim. Move, tilt and jump — that’s all you need.'),
      h('table', null,
        h('tr', null, h('th'), h('th', null, 'MOVE'), h('th', null, 'ROTATE'), h('th', null, 'JUMP')),
        [0, 1, 2, 3].map(p => { const m = KEYMAP[p];
          return h('tr', null, h('td', null, `P${p + 1} KEYS`), h('td', null, keyName(m.left) + '  ' + keyName(m.right)), h('td', null, keyName(m.rotL) + '  ' + keyName(m.rotR)), h('td', null, keyName(m.jump))); }),
        h('tr', null, h('td', null, 'CONTROLLER'), h('td', null, 'stick / d-pad'), h('td', null, 'up/down · L R'), h('td', null, 'A')),
        h('tr', null, h('td', null, 'TOUCH'), h('td', null, 'joystick'), h('td', null, '↺ ↻'), h('td', null, 'JUMP'))),
      h('p', { class: 'dim' }, 'ESC or the pause button pauses  ·  M mutes  ·  Online, every control on your device moves your player')),
    h('div', { class: 'row', style: 'width:620px' }, btn('SET KEYS', () => openKeys('controls'), { row: 1 }), btn('CONTROLLER', () => openPads('controls'), { row: 1 }), btn('BACK', () => UI.show('main'), { row: 1, def: true })),
  ) },

  install: { back: () => UI.show('main'), render: () => {
    const [title, steps] = installHelp();
    return h('div', { class: 'panel wide' },
      h('div', { class: 'heading' }, 'GET THE APP'),
      h('div', { class: 'help' },
        h('p', null, 'Turtle Ball installs straight from this page — no app store needed. It gets its own icon, opens full screen, and works offline for local games.'),
        h('div', { class: 'sub' }, title),
        h('ol', null, steps.map(s => h('li', null, s)))),
      btn('BACK', () => UI.show('main'), { def: true }));
  } },

  pause: { cls: 'overlay', back: () => (net && net.role === 'client') ? UI.show(null) : resume(), render: () => {
    if (net && net.role === 'client') return h('div', { class: 'panel' }, h('div', { class: 'heading' }, 'GAME MENU'),
      h('div', { class: 'note' }, 'The game keeps going while this menu is open'),
      btn('BACK TO GAME', () => UI.show(null), { def: true }), btn('LEAVE GAME', goMenu));
    if (net) return h('div', { class: 'ov pause' }, btn('RESUME', resume, { def: true }), btn('BACK TO LOBBY', hostToLobby), btn('END ONLINE GAME', goMenu));
    return h('div', { class: 'ov pause' }, btn('RESUME', resume, { def: true }), btn('QUIT TO MENU', goMenu));
  } },

  over: { cls: 'overlay', back: () => net && net.role === 'host' ? hostToLobby() : goMenu(), render: () => {
    if (net && net.role === 'client') return h('div', { class: 'ov' }, h('div', { class: 'note big' }, 'Waiting for the host to pick a rematch…'), btn('LEAVE GAME', goMenu, { def: true }));
    if (net) return h('div', { class: 'ov' }, h('div', { class: 'row' }, btn('REMATCH', hostRematch, { row: 1, cls: 'go', def: true }), btn('LOBBY', hostToLobby, { row: 1 })));
    return h('div', { class: 'ov' }, h('div', { class: 'row' }, btn('REMATCH', () => { startGame(); UI.show(null); }, { row: 1, cls: 'go', def: true }), btn('MENU', goMenu, { row: 1 })));
  } },

  msg: { cls: 'dimmed', back: a => a && a.buttons && a.buttons[0] && a.buttons[0].act(), render: a => h('div', { class: 'panel msg' },
    h('div', { class: 'msgtext' }, a.text),
    (a.buttons || []).map((b, i) => btn(b.label, b.act, { def: i === 0 }))) },
};

/* ---------------- Key capture (SET KEYS) ---------------- */
// Runs before the game's own key handling, so the key you press is only used to set the control.
addEventListener('keydown', e => {
  if (!capture) return;
  if (UI.cur !== (capture.pad ? 'pads' : 'keys')) { capture = null; return; }
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.repeat) return;
  if (e.code === 'Escape') { capture = null; SFX.menu(); UI.render(true); return; }
  if (capture.pad) return;
  if (KEY_RESERVED.includes(e.code) || !e.code) { toast(`${keyName(e.code)} can’t be used — pick another key`); return; }
  setKey(capture.p, capture.a, e.code);
  capture = null; SFX.point(); UI.render(true);
}, true);

/* ---------------- Controller capture (SET CONTROLLER) ---------------- */
function padCaptureTick() {
  const p = getPads().find(q => padKey(q) === capture.pad);
  if (UI.cur !== 'pads') { capture = null; return; }
  if (!p || performance.now() > capture.until) { capture = null; UI.render(true); return; }
  const now = padActive(p);
  capture.held = capture.held.filter(t => now.includes(t));      // ignore what was already down (or resting there) until it is let go
  const tok = now.find(t => !capture.held.includes(t)) || null;
  capture.n = tok && tok === capture.tok ? capture.n + 1 : 0;
  capture.tok = tok;
  // Axes must hold still a moment: some triggers sweep through the other direction on their way
  if (!tok || (tok[0] !== 'b' && capture.n < 8)) return;
  setPadInput(p, capture.a, tok);
  capture = null; SFX.point(); UI.render(true);
}
function padsTick() {
  const p = getPads()[padSel]; if (!p) return;
  const m = padMap(p);
  for (const el of uiRoot.querySelectorAll('.kkey[data-act]')) el.classList.toggle('live', !capture && padAny(p, m[el.dataset.act]));
}
function padsChanged() { if (UI.cur === 'local4' || UI.cur === 'pads') UI.render(true); }

/* ---------------- Touch controls ---------------- */
const touchEl = document.getElementById('touch'), joyEl = document.getElementById('joy'), knobEl = document.getElementById('knob'), pauseBtn = document.getElementById('pausebtn');
const joyArL = joyEl.querySelector('.ar.l'), joyArR = joyEl.querySelector('.ar.r');
const tbtns = [...touchEl.querySelectorAll('.tb')].map(el => [el.dataset.k, el]);
const ptrs = new Map();
let touchMode = isTouch, touchShown = false, pauseShown = false;
onKeyboardUsed = () => { touchMode = false; };
addEventListener('touchstart', () => { touchMode = true; }, { passive: true });

function controlsWanted() {
  if (!touchMode || UI.cur || paused || !crabs.length || !(state === 'play' || state === 'point')) return false;
  if (net) return mySlot() >= 0;
  return players.some(p => p.dev && p.dev.touch);
}
function syncTouchVisibility() {
  const show = controlsWanted();
  if (show !== touchShown) { touchShown = show; touchEl.classList.toggle('on', show); if (!show) { ptrs.clear(); syncTouch(); } }
  const pb = !UI.cur && !!crabs.length && (state === 'play' || state === 'point');
  if (pb !== pauseShown) { pauseShown = pb; pauseBtn.classList.toggle('on', pb); }
}
function nearestBtn(x, y) {
  let best = null, bd = 1e9;
  for (const [k, el] of tbtns) {
    const r = el.getBoundingClientRect(), d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) / (r.width / 2);
    if (d < bd) { bd = d; best = k; }
  }
  return bd < 1.7 ? best : null;
}
// The joystick only goes left and right: up/down finger movement is ignored.
function joyReach() { return joyEl.offsetWidth / 2 - knobEl.offsetWidth / 2; }
function syncTouch() {
  for (const k in touchIn) touchIn[k] = 0;
  let joy = null;
  for (const p of ptrs.values()) {
    if (p.ctl === 'joy') joy = p;
    else if (p.ctl) touchIn[p.ctl] = 1;
  }
  let kx = 0;
  if (joy) {
    const R = joyReach();
    kx = Math.max(-R, Math.min(R, joy.x - joy.ox));
    if (kx > R * 0.25) touchIn.right = 1; else if (kx < -R * 0.25) touchIn.left = 1;
  }
  joyEl.classList.toggle('drag', !!joy);
  knobEl.style.transform = 'translateX(' + kx + 'px)';
  joyArL.classList.toggle('on', !!touchIn.left);
  joyArR.classList.toggle('on', !!touchIn.right);
  for (const [k, el] of tbtns) el.classList.toggle('on', !!touchIn[k]);
}
function homeJoy() { joyEl.style.transform = ''; }
touchEl.addEventListener('pointerdown', e => {
  e.preventDefault(); audio();
  try { touchEl.setPointerCapture(e.pointerId); } catch (err) {}
  let ctl = e.clientX < innerWidth * 0.45 ? 'joy' : nearestBtn(e.clientX, e.clientY);
  if (ctl === 'joy' && [...ptrs.values()].some(p => p.ctl === 'joy')) ctl = null;   // one thumb on the stick at a time
  const p = { x: e.clientX, y: e.clientY, ox: e.clientX, ctl };
  if (ctl === 'joy') {
    // move the stick under the thumb so it starts centred where you touched
    const r = joyEl.getBoundingClientRect(), cx = r.left + r.width / 2 - (parseFloat(joyEl.dataset.dx) || 0), cy = r.top + r.height / 2 - (parseFloat(joyEl.dataset.dy) || 0);
    const dx = e.clientX - cx, dy = e.clientY - cy;
    joyEl.dataset.dx = dx; joyEl.dataset.dy = dy;
    joyEl.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  }
  ptrs.set(e.pointerId, p);
  if (ctl && ctl !== 'joy' && navigator.vibrate) try { navigator.vibrate(8); } catch (err) {}
  syncTouch();
});
touchEl.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (p.ctl !== 'joy') p.ctl = nearestBtn(p.x, p.y);
  syncTouch();
});
const ptrUp = e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  ptrs.delete(e.pointerId);
  if (p.ctl === 'joy') { joyEl.dataset.dx = 0; joyEl.dataset.dy = 0; homeJoy(); }
  syncTouch();
};
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => touchEl.addEventListener(ev, ptrUp));
touchEl.addEventListener('contextmenu', e => e.preventDefault());
pauseBtn.addEventListener('click', () => { if (!UI.cur && crabs.length) openPause(); });
document.getElementById('rotok').addEventListener('click', () => document.body.classList.add('rotok'));

/* ---------------- Boot ---------------- */
function boot() {
  setSkin(skin);
  fit();
  addEventListener('resize', fit);
  addEventListener('orientationchange', () => setTimeout(fit, 250));
  if (window.visualViewport) visualViewport.addEventListener('resize', fit);
  addEventListener('gamepadconnected', e => { toast(padName(e.gamepad) + ' connected'); padsChanged(); });
  addEventListener('gamepaddisconnected', e => { toast(padName(e.gamepad) + ' disconnected'); padsChanged(); });
  loadAccounts();
  const q = new URLSearchParams(location.search);
  friendCode = accountsOn ? cleanFriendCode(q.get('friend')) : '';
  const jc = cleanCode(q.get('join') || '');
  if (jc.length === 4) { pendingCode = jc; UI.show('online'); }
  else if (friendCode.length === 6) { history.replaceState(null, '', location.pathname); UI.show('friends'); }
  else UI.show('main');
  requestAnimationFrame(loop);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost'))
    navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ---------------- Entry code: asked once per device. It keeps casual visitors out; it isn't security, anyone can read it here. ---------------- */
const SITE_CODE = '777';
function enterSite() {
  if (store.get('turtleball.code') === SITE_CODE) return boot();
  const gate = document.getElementById('gate'), inp = document.getElementById('gatecode'), msg = document.getElementById('gatemsg');
  gate.hidden = false; inp.focus();
  inp.addEventListener('input', () => { msg.textContent = ''; });
  gate.addEventListener('submit', e => {
    e.preventDefault();
    if (!gate.isConnected) return;
    if (inp.value.trim() !== SITE_CODE) { msg.textContent = 'Wrong code, try again'; inp.value = ''; inp.focus(); return; }
    store.set('turtleball.code', SITE_CODE);
    inp.blur(); gate.remove(); boot();
  });
}
enterSite();
