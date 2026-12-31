"use strict";
/* Turtle Ball — Google login and friends (Firebase Auth + Firestore, loaded only when js/config.js is filled in).
   What each player may read or write is enforced by firestore.rules, not here.
   Stored: game name, friend code, friend links, when you were last online and the room you host. Never the Google email or photo. */

const FB_VERSION = '13.5.1';
// Testing on this computer against the Firebase emulator: set localStorage 'turtleball.emu' to 1.
const FB_EMU = location.hostname === 'localhost' && store.get('turtleball.emu') === '1';
const accountsOn = FB_EMU || !!FIREBASE_CONFIG;
const ONLINE_MS = 150000;                        // no sign of life for this long = offline
const acct = { fb: null, loading: null, failed: false, ready: false, user: null, me: null, links: [], names: new Map(), pres: new Map(), subs: new Map(), offLinks: null, busy: false, sig: '', lastPres: 0, room: null };
let friendCode = '';                             // what's typed in the ADD box
const cleanFriendCode = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
const friendUrl = code => location.origin + location.pathname.replace(/index\.html$/, '') + '?friend=' + code;

function loadAccounts() {
  if (!accountsOn) return Promise.resolve(false);
  if (acct.loading) return acct.loading;
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-`;
  acct.failed = false;
  return acct.loading = Promise.all(['app', 'auth', 'firestore'].map(m => import(base + m + '.js'))).then(([A, U, F]) => {
    const app = A.initializeApp(FB_EMU ? { apiKey: 'demo', projectId: 'demo-turtle', authDomain: 'localhost' } : FIREBASE_CONFIG);
    const auth = U.getAuth(app), db = F.getFirestore(app);
    if (FB_EMU) { U.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); F.connectFirestoreEmulator(db, '127.0.0.1', 8085); }
    acct.fb = { U, F, auth, db };
    U.onAuthStateChanged(auth, u => { accountUser(u); });
    return true;
  }).catch(e => { console.warn('Accounts could not load', e); acct.loading = null; acct.failed = true; accountChanged(); return false; });
}

function signIn() {
  if (!acct.fb) { toast('Still loading, try again in a second'); loadAccounts(); return; }
  const { U, auth } = acct.fb, p = new U.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  U.signInWithPopup(auth, p).catch(e => {
    const c = e && e.code || '';
    if (/popup-closed|cancelled-popup/.test(c)) return;
    console.warn('Sign-in failed', e);
    toast(/popup-blocked/.test(c) ? 'Your browser blocked the Google window. Allow pop-ups, or click the button with a mouse or finger.'
      : /network/.test(c) ? 'No internet connection' : 'Google sign-in didn’t work. Please try again.');
  });
}
async function signOutNow() {
  const { U, F, auth, db } = acct.fb, u = acct.user;
  if (u) await Promise.race([F.deleteDoc(F.doc(db, 'presence', u.uid)).catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
  await U.signOut(auth).catch(() => {});
}

function clearFriends() {
  if (acct.offLinks) acct.offLinks();
  for (const off of acct.subs.values()) off();
  acct.offLinks = null; acct.subs.clear(); acct.links = []; acct.names.clear(); acct.pres.clear(); acct.me = null; acct.lastPres = 0; acct.room = null;
}
async function accountUser(u) {
  clearFriends(); acct.user = u; acct.ready = true; accountChanged();
  if (!u) return;
  try {
    const me = await ensureProfile(u);
    if (acct.user !== u) return;
    acct.me = me;
    if (!myName) { myName = cleanName(me.name); store.set('crabball.name', myName); }
    watchLinks(u); presenceTick(); accountChanged();
  } catch (e) { console.warn('Profile failed', e); acct.failed = true; accountChanged(); }
}
async function ensureProfile(u) {
  const { F, db } = acct.fb, ref = F.doc(db, 'users', u.uid), snap = await F.getDoc(ref);
  if (snap.exists()) return snap.data();
  const name = myName || cleanName((u.displayName || '').split(' ')[0]) || 'PLAYER';
  for (let i = 0; ; i++) {
    let code = ''; const rnd = crypto.getRandomValues(new Uint32Array(6));
    for (const r of rnd) code += CODE_CHARS[r % CODE_CHARS.length];
    const b = F.writeBatch(db);
    b.set(F.doc(db, 'codes', code), { uid: u.uid }); b.set(ref, { name, code });
    try { await b.commit(); return { name, code }; }
    catch (e) {                                  // the code was taken, or another tab made the profile first
      const again = await F.getDoc(ref); if (again.exists()) return again.data();
      if (i >= 3) throw e;
    }
  }
}
// Called when the name box is left: friends see the same name you use online
function saveMyName() {
  if (!acct.me || !myName || myName === acct.me.name) return;
  const { F, db } = acct.fb; acct.me.name = myName;
  F.updateDoc(F.doc(db, 'users', acct.user.uid), { name: myName }).catch(e => console.warn('Name not saved', e));
}

const otherOf = l => l.users.find(x => x !== acct.user.uid);
function watchLinks(u) {
  const { F, db } = acct.fb;
  acct.offLinks = F.onSnapshot(F.query(F.collection(db, 'links'), F.where('users', 'array-contains', u.uid)), { includeMetadataChanges: true }, s => {
    const before = new Set(acct.links.filter(l => !l.ok && l.by !== u.uid).map(l => l.id)), first = acct.links.first;
    acct.links = s.docs.map(d => Object.assign({ id: d.id, saving: d.metadata.hasPendingWrites }, d.data()));
    acct.links.first = false;
    const fresh = acct.links.filter(l => !l.ok && l.by !== u.uid && !before.has(l.id));
    if (fresh.length && !(UI.cur === 'friends')) { toast(first === false ? 'New friend request!' : `You have ${fresh.length} friend request${fresh.length > 1 ? 's' : ''}`); }
    for (const l of acct.links) { const o = otherOf(l); if (!acct.names.has(o)) { acct.names.set(o, ''); fetchName(o); } }
    watchPresence();
    accountChanged();
  }, e => { console.warn('Friends list failed', e); acct.failed = true; accountChanged(); });
}
// Follow the online status of every accepted friend. A friendship still being saved has to wait: the server would say no.
function watchPresence() {
  if (!acct.me) return;
  const { F, db } = acct.fb, want = new Set(acct.links.filter(l => l.ok && !l.saving).map(otherOf));
  for (const [o, off] of acct.subs) if (!want.has(o)) { off(); acct.subs.delete(o); acct.pres.delete(o); }
  for (const o of want) if (!acct.subs.has(o)) acct.subs.set(o, F.onSnapshot(F.doc(db, 'presence', o), p => {
    acct.pres.set(o, p.exists() ? p.data({ serverTimestamps: 'estimate' }) : null); accountChanged();
  }, () => { acct.subs.delete(o); acct.pres.delete(o); accountChanged(); }));   // tried again by the timer below
}
function fetchName(o) {
  const { F, db } = acct.fb;
  F.getDoc(F.doc(db, 'users', o)).then(d => { acct.names.set(o, d.exists() ? cleanName(d.data().name) : 'PLAYER'); accountChanged(); }).catch(() => acct.names.delete(o));
}

async function addFriend() {
  const el = document.getElementById('f-friend'); if (el) friendCode = cleanFriendCode(el.value);
  const code = friendCode;
  if (code.length !== 6) { toast('Type your friend’s 6-letter code'); return; }
  if (!acct.me || acct.busy) return;
  if (code === acct.me.code) { toast('That’s your own code. Send it to a friend!'); return; }
  acct.busy = true;
  const { F, db } = acct.fb, u = acct.user.uid;
  try {
    const c = await F.getDoc(F.doc(db, 'codes', code));
    if (!c.exists()) { toast('No player has that code'); return; }
    const o = c.data().uid, users = [u, o].sort(), id = users.join('_'), have = acct.links.find(l => l.id === id);
    if (have && have.ok) toast('You’re already friends');
    else if (have && have.by === u) toast('Already asked. Waiting for them to accept');
    else if (have) { await F.updateDoc(F.doc(db, 'links', id), { ok: true }); toast('You’re friends now!'); SFX.join(); }
    else { await F.setDoc(F.doc(db, 'links', id), { users, by: u, ok: false }); toast('Friend request sent!'); SFX.join(); }
    friendCode = ''; const box = document.getElementById('f-friend'); if (box) box.value = '';
    if (UI.cur === 'friends') UI.render(true);
  } catch (e) { console.warn('Add friend failed', e); toast('That didn’t work. Check your internet and try again.'); }
  finally { acct.busy = false; }
}
function acceptFriend(l) { const { F, db } = acct.fb; F.updateDoc(F.doc(db, 'links', l.id), { ok: true }).then(() => SFX.join(), () => toast('That didn’t work. Please try again.')); }
function dropFriend(l) { const { F, db } = acct.fb; F.deleteDoc(F.doc(db, 'links', l.id)).catch(() => toast('That didn’t work. Please try again.')); }

/* ---------------- Online status ---------------- */
const isOnline = p => !!(p && p.seen && Date.now() - p.seen.toMillis() < ONLINE_MS);
// Friends can hop in while you wait in a lobby you host with a free spot
const openRoom = () => net && net.role === 'host' && net.open && state === 'lobby' && players.some(p => p.kind === 'open') ? net.code : '';
function presenceTick() {
  if (!acct.me || document.hidden && !net) return;
  const room = openRoom(), now = Date.now();
  if (room === acct.room && now - acct.lastPres < 60000) return;
  acct.room = room; acct.lastPres = now;
  const { F, db } = acct.fb;
  F.setDoc(F.doc(db, 'presence', acct.user.uid), { seen: F.serverTimestamp(), room }).catch(e => console.warn('Status not saved', e));
}
if (accountsOn) { setInterval(presenceTick, 3000); setInterval(() => { watchPresence(); accountChanged(); }, 20000); }

/* ---------------- Screen ---------------- */
function friendRows() {
  const u = acct.user.uid;
  return acct.links.map(l => {
    const o = otherOf(l), p = acct.pres.get(o), on = l.ok && isOnline(p);
    return { l, name: acct.names.get(o) || '…', on, room: on && cleanCode(p.room).length === 4 ? p.room : '', kind: l.ok ? 'friend' : l.by === u ? 'sent' : 'ask' };
  }).sort((a, b) => 'ask friend sent'.indexOf(a.kind) - 'ask friend sent'.indexOf(b.kind) || !!b.room - !!a.room || b.on - a.on || a.name.localeCompare(b.name));
}
const askCount = () => acct.user ? acct.links.filter(l => !l.ok && l.by !== acct.user.uid).length : 0;
// Redraw only when something on screen would change, and keep the cursor in the box being typed in
function accountChanged() {
  const sig = JSON.stringify([acct.ready, acct.failed, acct.user && acct.user.uid, acct.me, acct.user ? friendRows().map(r => [r.l.id, r.name, r.on, r.room, r.kind]) : 0]);
  if (sig === acct.sig) return;
  acct.sig = sig;
  if (UI.cur !== 'friends' && UI.cur !== 'main') return;
  const a = document.activeElement, id = a && a.tagName === 'INPUT' ? a.id : '', pos = id ? a.selectionStart : 0;
  UI.render(true);
  const el = id && document.getElementById(id);
  if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(pos, pos); } catch (e) {} }
}
function shareFriendCode() {
  const url = friendUrl(acct.me.code), text = `Add me on Turtle Ball! My friend code is ${acct.me.code}`;
  if (canShare) { navigator.share({ title: 'Turtle Ball', text, url }).catch(() => {}); return; }
  copyText(url).then(ok => toast(ok ? 'Friend link copied. Send it to a friend!' : url));
}
const friendsScreen = { back: () => { saveMyName(); UI.show('main'); }, render: () => {
  const back = o => btn('BACK', friendsScreen.back, o), head = h('div', { class: 'heading' }, 'FRIENDS');
  if (acct.failed && !acct.me) return h('div', { class: 'panel' }, head, h('div', { class: 'msgtext' }, 'Couldn’t reach the friends service. Check your internet connection.'),
    btn('TRY AGAIN', () => { acct.failed = false; if (acct.fb) accountUser(acct.fb.auth.currentUser); else loadAccounts(); UI.render(true); }, { def: true }), back());
  if (!acct.ready || (acct.user && !acct.me)) return h('div', { class: 'panel' }, head, h('div', { class: 'msgtext' }, 'Loading…'), back({ def: true, key: 'loading' }));
  if (!acct.user) return h('div', { class: 'panel' }, head,
    h('div', { class: 'msgtext' }, friendCode ? 'Sign in to add your friend' : 'Sign in to add friends and join their games'),
    btn('SIGN IN WITH GOOGLE', signIn, { def: true, cls: 'google' }), back(),
    h('div', { class: 'note' }, 'Friends see your game name, when you’re online and the room you’re hosting. Never your email.'));
  const rows = friendRows().map((r, i) => {
    const small = (label, act, cls) => btn(label, act, { row: 'fr' + i, cls: 'fbtn ' + (cls || ''), key: r.l.id + label });
    const sure = UI.arg === r.l.id;
    return h('div', { class: 'frow' }, h('span', { class: 'on' + (r.on ? ' yes' : '') }), h('span', { class: 'nm' }, r.name),
      h('span', { class: 'fs' }, r.kind === 'ask' ? 'wants to be friends' : r.kind === 'sent' ? 'asked' : r.room ? 'in a room' : r.on ? 'online' : 'offline'),
      r.kind === 'ask' && small('ACCEPT', () => acceptFriend(r.l), 'go'),
      r.room && small('JOIN', () => { saveMyName(); joinGame(r.room); }, 'go'),
      small(sure ? 'SURE?' : r.kind === 'ask' ? 'NO' : r.kind === 'sent' ? 'CANCEL' : 'REMOVE', () => {
        if (r.kind !== 'friend' || sure) { UI.arg = null; dropFriend(r.l); } else { UI.arg = r.l.id; UI.render(true); }
      }));
  });
  return h('div', { class: 'panel friends' }, head,
    h('div', { class: 'row' },
      field('YOUR NAME', { id: 'f-name', maxlength: 10, value: myName, placeholder: 'NAME', onblur: saveMyName,
        oninput: e => { myName = cleanName(e.target.value); store.set('crabball.name', myName); } }, null, { row: 1 }),
      btn((canShare ? 'SHARE' : 'COPY') + ' CODE  ' + acct.me.code, shareFriendCode, { row: 1, key: 'code' })),
    h('div', { class: 'row' },
      field('FRIEND’S CODE', { id: 'f-friend', maxlength: 6, value: friendCode, placeholder: 'ABCDEF',
        oninput: e => { const v = cleanFriendCode(e.target.value); if (v !== e.target.value) e.target.value = v; friendCode = v; } }, addFriend, { row: 2 }),
      btn('ADD', addFriend, { row: 2, cls: 'go', def: true })),
    h('div', { class: 'flist' }, rows.length ? rows : h('div', { class: 'note' }, 'No friends here yet. Send someone your code, or type theirs above.')),
    h('div', { class: 'row' }, btn('SIGN OUT', signOutNow, { row: 3 }), back({ row: 3 })));
} };
