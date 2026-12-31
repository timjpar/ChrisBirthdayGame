# Turtle Ball 🐢🏐

Beach volleyball with turtles (or crabs). Live at **https://chrisbirthdaygame.vercel.app**

- **1 player** vs CPU, **2 players** on one keyboard, **4 players** (2 v 2) with keyboards/controllers/CPUs
- **Any controller** the browser can see (Xbox, PlayStation, Nintendo, USB pads, arcade sticks), with custom buttons in Settings → Controller
- **Online**: host a 2- or 4-player room and share the 4-letter code, link or QR code; friends join from any phone, tablet or computer
- **Get the app**: installs from the page as an app (home screen / dock), works offline for local games
- Touch controls on phones and tablets
- **Entry code**: the site asks for a code once per device (`SITE_CODE` in `js/ui.js`). It only keeps casual visitors out; it isn't real security

## How it's built
Plain HTML/JS, no build step — Vercel serves the files as they are.

| File | What's in it |
| --- | --- |
| `index.html` | page, styles, touch-control markup |
| `js/game.js` | physics, CPU players, drawing, main loop |
| `js/net.js` | online play: peer-to-peer over WebRTC via [PeerJS](https://peerjs.com); the host runs the game, guests send inputs and draw snapshots |
| `js/account.js`, `js/config.js` | Google login and friends (Firebase); hidden until `config.js` is filled in |
| `firestore.rules` | who may read and write what in the friends database; paste into Firebase → Firestore → Rules |
| `js/ui.js` | menus, lobby, touch controls, install button |
| `sw.js`, `manifest.webmanifest`, `icons/` | installable app (PWA) |
| `vendor/` | PeerJS 1.5.5 and qrcode-generator 2.0.4 |

Run locally: `python3 -m http.server 8124` and open http://localhost:8124
