"use strict";
/* Turtle Ball — online play.
   Peer-to-peer over WebRTC using PeerJS (its free public server only introduces the players).
   The host runs the real game; guests send their button presses and draw the host's snapshots.
   A room code is 4 letters; the host's PeerJS id is PEER_PREFIX + code. */

const PEER_PREFIX = 'crabball-cbg-';
const PROTO = 1;                                   // bump when the messages change
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';     // no I or O (look like 1 and 0)
const ST = ['title', 'lobby', 'play', 'point', 'over'];
const LOCAL_DEV = { maps: [0, 1], pads: 'all', touch: true };   // online, every local control drives your crab
const PEER_OPTS = { debug: 0 };
let net = null;
let myName = cleanName(store.get('crabball.name') || '');

function cleanName(s) {
  return String(s || '').toUpperCase().replace(/[^\p{L}\p{N} _\-!?.&'+]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 10);
}
function cleanCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); }
function genCode() { let s = ''; for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return s; }
function joinUrl(code) { return location.origin + location.pathname.replace(/index\.html$/, '') + '?join=' + code; }
function inGameState() { return state === 'play' || state === 'point' || state === 'over'; }
function errText(err, code) {
  switch (err && err.type) {
    case 'peer-unavailable': return `No game found with code ${code || ''}. Check the code — the host must be on the lobby or playing.`;
    case 'browser-incompatible': return "This browser can't do online play. Try Chrome, Safari, Edge or Firefox.";
    case 'network': case 'server-error': case 'socket-error': case 'socket-closed': case 'disconnected':
      return "Couldn't reach the game server. Check your internet connection and try again.";
    case 'unavailable-id': return 'Could not create a room. Please try again.';
    default: return 'Connection problem' + (err && err.type ? ' (' + err.type + ')' : '') + '. Please try again.';
  }
}
function peerReady() {
  if (typeof Peer === 'undefined') { UI.msg('Online play could not load. Check your internet connection and refresh the page.', [{ label: 'BACK', act: () => UI.show('online') }]); return false; }
  return true;
}

/* ---------------- Leaving ---------------- */
function netLeave() {
  if (!net) return;
  const n = net; net = null;
  clearTimeout(n.timer);
  try {
    if (n.role === 'host') { for (const c of n.conns) if (c.open) c.send({ t: 'bye' }); }
    else if (n.conn && n.conn.open) n.conn.send({ t: 'bye' });
  } catch (e) {}
  setTimeout(() => { try { n.peer && n.peer.destroy(); } catch (e) {} }, 200);   // let "bye" get out first
}
function goMenu() {
  netLeave();
  state = 'title'; crabs = []; ball = null; paused = false; banner = null; players = [];
  UI.show('main');
}

/* ======================= HOST ======================= */
function hostGame(max, tries = 0) {
  if (!peerReady()) return;
  netLeave();
  const code = genCode();
  N = max;
  players = Array.from({ length: max }, (_, i) => i === 0 ? { kind: 'host', name: myName || 'HOST', dev: LOCAL_DEV } : { kind: 'open' });
  state = 'title'; crabs = []; ball = null;
  const n = net = { role: 'host', code, max, conns: new Set(), events: [], evSeq: 0, simF: 0, lastLobby: 0, open: false, pick: -1 };
  UI.msg('Creating a room…', [{ label: 'CANCEL', act: goMenu }]);
  const peer = n.peer = new Peer(PEER_PREFIX + code, PEER_OPTS);
  peer.on('open', () => {
    if (net !== n) return;
    n.open = true; state = 'lobby'; UI.show('lobby');
  });
  peer.on('connection', conn => { if (net !== n) { try { conn.close(); } catch (e) {} return; } hostAccept(conn); });
  peer.on('disconnected', () => {
    // lost the introduction server; games already connected keep working. Reconnect so new players can join.
    if (net === n && !peer.destroyed) setTimeout(() => { try { if (net === n && peer.disconnected) peer.reconnect(); } catch (e) {} }, 2000);
  });
  peer.on('error', err => {
    if (net !== n) return;
    if (err.type === 'unavailable-id' && tries < 5) { net = null; try { peer.destroy(); } catch (e) {} hostGame(max, tries + 1); return; }
    if (!n.open) { netLeave(); UI.msg(errText(err), [{ label: 'BACK', act: () => UI.show('online') }]); }
  });
}
function hostAccept(conn) {
  const n = net;
  conn.slot = -1; conn.lastSeen = performance.now();
  n.conns.add(conn);
  conn.on('data', d => { if (net !== n) return; conn.lastSeen = performance.now(); hostRecv(conn, d); });
  conn.on('close', () => hostDrop(conn));
  conn.on('error', () => hostDrop(conn));
}
function hostRecv(conn, d) {
  if (!d || typeof d !== 'object') return;
  if (d.t === 'in') {
    const p = players[conn.slot];
    if (p && p.conn === conn && d.s > p.inp.s) { p.inp = d; p.lastIn = performance.now(); }
  } else if (d.t === 'ping') {
    conn.send({ t: 'pong', c: d.c });
  } else if (d.t === 'hello') {
    if (conn.slot >= 0) return;
    if (d.v !== PROTO) { conn.send({ t: 'err', msg: 'You and the host have different versions of the game. Both of you refresh the page, then try again.' }); setTimeout(() => conn.close(), 600); return; }
    const playing = state !== 'lobby';
    let slot = -1;
    for (let i = 1; i < players.length; i++) {
      const p = players[i];
      if (p.kind === 'open' || (playing && p.kind === 'cpu')) { slot = i; break; }
    }
    if (slot < 0) { conn.send({ t: 'err', msg: 'That game is full.' }); setTimeout(() => conn.close(), 600); return; }
    conn.slot = slot;
    const name = cleanName(d.name) || 'P' + (slot + 1);
    players[slot] = { kind: 'remote', name, conn, id: conn.peer, inp: { s: -1, k: 0, j: 0, d: 0, p: 0 }, last: null, lastIn: performance.now() };
    conn.send({ t: 'welcome', slot, code: net.code });
    if (playing) conn.send(startMsg());
    toast(name + ' joined!'); SFX.join();
    hostLobbyChanged();
  } else if (d.t === 'bye') {
    hostDrop(conn);
  }
}
function hostDrop(conn) {
  const n = net;
  if (!n || n.role !== 'host') return;
  n.conns.delete(conn);
  const i = conn.slot; conn.slot = -1;
  try { conn.close(); } catch (e) {}
  if (i < 0 || !players[i] || players[i].conn !== conn) return;
  const name = players[i].name;
  players[i] = state === 'lobby' ? { kind: 'open' } : { kind: 'cpu' };
  if (n.pick === i) n.pick = -1;
  toast(state === 'lobby' ? name + ' left' : name + ' left — a CPU takes over');
  hostLobbyChanged();
}
function rosterOut() { return players.map(p => ({ k: p.kind, n: p.name || '', id: p.kind === 'host' ? 'host' : (p.id || '') })); }
function lobbyMsg() { return { t: 'lobby', max: net.max, st: state === 'lobby' ? 0 : 1, ws: winScore, slots: rosterOut() }; }
function startMsg() { return { t: 'start', n: N, ws: winScore, slots: rosterOut() }; }
function broadcast(msg) {
  for (const p of players) if (p && p.kind === 'remote' && p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) {} }
}
function hostLobbyChanged() {
  if (!net) return;
  broadcast(lobbyMsg());
  if (UI.cur === 'lobby') UI.render(true);
}
function hostCanStart() { return players.some(p => p.kind === 'remote'); }
function hostStart() {
  if (!hostCanStart()) return;
  for (let i = 0; i < players.length; i++) if (players[i].kind === 'open') players[i] = { kind: 'cpu' };
  net.pick = -1;
  startGame(); UI.show(null); SFX.point();
  broadcast(startMsg());
}
function hostRematch() { startGame(); UI.show(null); broadcast(startMsg()); }
function hostToLobby() {
  for (let i = 0; i < players.length; i++) if (players[i].kind === 'cpu') players[i] = { kind: 'open' };
  state = 'lobby'; crabs = []; ball = null; paused = false; banner = null;
  UI.show('lobby');
  hostLobbyChanged();
}
function hostSwap(a, b) {               // move players between slots (team picking in the lobby)
  if (state !== 'lobby' || a === b) return;
  [players[a], players[b]] = [players[b], players[a]];
  for (const i of [a, b]) if (players[i].conn) players[i].conn.slot = i;
  hostLobbyChanged();
}
function netEvent(type, x, y, a) {
  const n = net;
  if (!n || !inGameState()) return;
  n.events.push([++n.evSeq, n.simF, type, Math.round(x || 0), Math.round(y || 0), a || 0]);
}
const r1 = v => Math.round(v * 10) / 10;
function snapMsg() {
  return {
    t: 's', f: net.simF, st: ST.indexOf(state), sc: score, sv: serveTeam, w: winner, p: paused ? 1 : 0, tm: timer,
    bn: banner ? [banner.text, banner.t] : 0,
    c: crabs.map(c => [r1(c.x), r1(c.y), Math.round(c.ang * 1000) / 1000, (c.onGround ? 1 : 0) | (c.spikeT > 0 ? 2 : 0), c.squash, r1(c.walk)]),
    b: ball ? [r1(ball.x), r1(ball.y), Math.round(ball.rot * 100) / 100, ball.frozen ? 1 : 0] : 0,
    e: net.events,
  };
}
function hostTick() {
  const n = net, now = performance.now();
  n.simF++;
  while (n.events.length && n.events[0][1] < n.simF - 45) n.events.shift();
  if (inGameState()) broadcast(snapMsg());
  else if (state === 'lobby' && now - n.lastLobby > 1000) { n.lastLobby = now; broadcast(lobbyMsg()); }
  if (frame % 30 === 0) for (const conn of [...n.conns]) {
    if (now - conn.lastSeen > (conn.slot < 0 ? 15000 : 9000)) hostDrop(conn);
  }
}
function remoteInput(p) {
  const i = p.inp, k = performance.now() - p.lastIn > 600 ? 0 : i.k;   // stale input: let go of everything
  const o = { left: k & 1, right: (k >> 1) & 1, jump: (k >> 2) & 1, dash: (k >> 3) & 1, spike: (k >> 4) & 1, rotL: (k >> 5) & 1, rotR: (k >> 6) & 1 };
  if (!p.last) p.last = { j: i.j, d: i.d, p: i.p };
  o.jumpP = i.j !== p.last.j; o.dashP = i.d !== p.last.d; o.spikeP = i.p !== p.last.p;
  p.last = { j: i.j, d: i.d, p: i.p };
  return o;
}

/* ======================= GUEST ======================= */
function joinGame(rawCode) {
  const code = cleanCode(rawCode);
  if (code.length !== 4) { toast('Type the 4-letter room code'); return; }
  if (!peerReady()) return;
  netLeave();
  players = []; crabs = []; ball = null; state = 'title';
  const n = net = { role: 'client', code, slot: -1, snaps: [], rf: null, delay: 3, healthy: 0, evSeen: 0, evQ: [],
    cnt: { j: 0, d: 0, p: 0 }, prev: {}, seq: 0, lastSig: '', lastSend: 0, lastPing: 0, lastMsg: performance.now(), rtt: 0, welcomed: false, max: 2 };
  UI.msg('Joining room ' + code + '…', [{ label: 'CANCEL', act: () => { netLeave(); UI.show('online'); } }]);
  const peer = n.peer = new Peer(PEER_OPTS);
  peer.on('open', () => {
    if (net !== n) return;
    const conn = n.conn = peer.connect(PEER_PREFIX + code, { reliable: false, serialization: 'json' });
    conn.on('open', () => { if (net !== n) return; n.lastMsg = performance.now(); conn.send({ t: 'hello', v: PROTO, name: myName }); });
    conn.on('data', d => { if (net !== n) return; n.lastMsg = performance.now(); clientRecv(d); });
    conn.on('close', () => { if (net === n) lost(n.welcomed ? 'Lost the connection to the host.' : `Couldn't join room ${code}.`); });
    conn.on('error', () => {});
  });
  peer.on('error', err => {
    if (net !== n) return;
    if (n.welcomed && err.type !== 'peer-unavailable') return;   // already playing: the game link may still be fine
    lost(errText(err, code));
  });
  n.timer = setTimeout(() => {
    if (net === n && !n.welcomed) lost(`Couldn't connect to room ${code}. Check the code and that the host is still in the lobby.`);
  }, 15000);
}
function lost(msg) {
  netLeave();
  state = 'title'; crabs = []; ball = null; paused = false; banner = null; players = [];
  UI.msg(msg, [{ label: 'OK', act: () => UI.show('online') }]);
}
function applyRoster(slots) {
  players = slots.map(s => ({ kind: s.k, name: s.n, id: s.id }));
  const me = net.peer && net.peer.id ? slots.findIndex(s => s.id === net.peer.id) : -1;
  if (me >= 0) net.slot = me;
}
function clientRecv(d) {
  const n = net;
  if (!d || typeof d !== 'object') return;
  switch (d.t) {
    case 's': clientSnap(d); break;
    case 'welcome':
      n.welcomed = true; n.slot = d.slot; clearTimeout(n.timer);
      state = 'lobby'; UI.show('lobby'); SFX.join();
      if (location.search) history.replaceState(null, '', location.pathname);
      break;
    case 'lobby':
      applyRoster(d.slots); n.max = d.max; winScore = d.ws;
      if (d.st === 0 && state !== 'lobby' && n.welcomed) {
        state = 'lobby'; crabs = []; ball = null; paused = false; banner = null; UI.show('lobby');
      } else if (UI.cur === 'lobby') UI.render(true);
      break;
    case 'start':
      N = d.n; winScore = d.ws; applyRoster(d.slots);
      crabs = Array.from({ length: N }, (_, i) => makeCrab(i));
      ball = null; particles = []; n.snaps = []; n.rf = null; n.evQ = [];
      state = 'play'; winner = -1; paused = false; banner = null;
      if (UI.cur && UI.cur !== 'pause') UI.show(null);
      break;
    case 'pong': n.rtt = n.rtt ? n.rtt * 0.7 + (performance.now() - d.c) * 0.3 : performance.now() - d.c; break;
    case 'err': lost(d.msg); break;
    case 'bye': lost('The host left the game.'); break;
  }
}
function clientSnap(s) {
  const n = net, sn = n.snaps;
  if (!crabs.length || s.c.length !== crabs.length) { N = s.c.length; crabs = Array.from({ length: N }, (_, i) => makeCrab(i)); }
  if (!sn.length || s.f > sn[sn.length - 1].f) sn.push(s);
  else if (n.rf == null || s.f > n.rf) {                       // arrived out of order: slot it in
    let i = sn.length - 1;
    while (i >= 0 && sn[i].f > s.f) i--;
    if (i < 0 || sn[i].f !== s.f) sn.splice(i + 1, 0, s);
  }
  if (sn.length > 120) sn.splice(0, sn.length - 120);
  for (const e of s.e) if (e[0] > n.evSeen) { n.evSeen = e[0]; n.evQ.push(e); }
}
function sendInput() {
  const n = net;
  const r = UI.cur ? {} : rawInput(LOCAL_DEV);
  const k = (r.left ? 1 : 0) | (r.right ? 2 : 0) | (r.jump ? 4 : 0) | (r.dash ? 8 : 0) | (r.spike ? 16 : 0) | (r.rotL ? 32 : 0) | (r.rotR ? 64 : 0);
  if (r.jump && !n.prev.jump) n.cnt.j++;
  if (r.dash && !n.prev.dash) n.cnt.d++;
  if (r.spike && !n.prev.spike) n.cnt.p++;
  n.prev = r;
  const sig = k + ',' + n.cnt.j + ',' + n.cnt.d + ',' + n.cnt.p;
  if (sig !== n.lastSig || frame - n.lastSend >= 10) {
    n.lastSig = sig; n.lastSend = frame;
    n.conn.send({ t: 'in', s: ++n.seq, k, j: n.cnt.j, d: n.cnt.d, p: n.cnt.p });
  }
}
function clientTick() {
  const n = net, now = performance.now();
  if (n.conn && n.conn.open && n.welcomed) {
    if (inGameState()) sendInput();
    if (now - n.lastPing > 1000) { n.lastPing = now; n.conn.send({ t: 'ping', c: now }); }
  }
  if (n.welcomed && now - n.lastMsg > 9000) { lost('Lost the connection to the host.'); return; }
  const sn = n.snaps;
  if (!sn.length || !crabs.length) return;

  // play the host's game a few frames behind, so there's always a snapshot either side to blend between
  const latest = sn[sn.length - 1].f, target = latest - n.delay;
  if (n.rf == null || Math.abs(n.rf - target) > 20) n.rf = target;
  else n.rf += 1 + Math.max(-0.3, Math.min(0.3, (target - n.rf) * 0.05));
  if (n.rf > latest) {                       // ran out of snapshots: buffer a bit more
    n.rf = latest; n.healthy = 0;
    if (n.delay < 10) n.delay++;
  } else if (++n.healthy > 600 && n.delay > 2) { n.delay--; n.healthy = 0; }

  let i = sn.length - 1;
  while (i > 0 && sn[i].f > n.rf) i--;
  const a = sn[i], b = sn[i + 1], t = b ? Math.max(0, Math.min(1, (n.rf - a.f) / (b.f - a.f))) : 0;
  if (i > 1) { sn.splice(0, i - 1); }
  applySnap(a, b, t);
  while (n.evQ.length && n.evQ[0][1] <= n.rf + 1) { const e = n.evQ.shift(); fxLocal(e[2], e[3], e[4], e[5]); }
  if (n.evQ.length > 60) n.evQ.splice(0, n.evQ.length - 60);
}
function applySnap(a, b, t) {
  const prev = state;
  state = ST[a.st] || 'play'; score = a.sc; serveTeam = a.sv; winner = a.w; paused = !!a.p; timer = a.tm;
  banner = a.bn ? { text: a.bn[0], t: a.bn[1] } : null;
  for (let i = 0; i < crabs.length; i++) {
    const c = crabs[i], A = a.c[i], B = b ? b.c[i] : A;
    if (!A) continue;
    c.x = A[0] + (B[0] - A[0]) * t; c.y = A[1] + (B[1] - A[1]) * t;
    let da = B[2] - A[2];
    if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    c.ang = A[2] + da * t;
    c.onGround = !!(A[3] & 1); c.spikeT = A[3] & 2 ? 1 : 0; c.squash = A[4]; c.walk = A[5] + (B[5] - A[5]) * t;
  }
  if (a.b) {
    const A = a.b, B = b && b.b ? b.b : A;
    if (!ball) ball = newBall(A[0]);
    const tt = Math.hypot(B[0] - A[0], B[1] - A[1]) > 80 ? 0 : t;    // don't smear the jump back to a serve
    ball.x = A[0] + (B[0] - A[0]) * tt; ball.y = A[1] + (B[1] - A[1]) * tt; ball.rot = A[2] + (B[2] - A[2]) * tt;
    ball.frozen = !!A[3];
    if (ball.frozen) ball.trail = [];
    else { ball.trail.push({ x: ball.x, y: ball.y }); if (ball.trail.length > 30) ball.trail.shift(); }
  }
  if (state === 'over' && prev !== 'over' && !UI.cur) UI.show('over');
  if (state !== 'over' && UI.cur === 'over') UI.show(null);
}

// Background tabs barely run timers; keep the link alive so nobody gets dropped for switching apps briefly.
setInterval(() => {
  const n = net;
  if (!n || !document.hidden) return;
  try {
    if (n.role === 'host') broadcast({ t: 'hb' });
    else if (n.conn && n.conn.open) n.conn.send({ t: 'ping', c: performance.now() });
  } catch (e) {}
}, 1000);
