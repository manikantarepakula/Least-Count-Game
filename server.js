const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ResultCards = require('./game/resultCards');
const express = require('express');
const compression = require('compression');
const http = require('http');
const { Server } = require('socket.io');
const admin = require('firebase-admin');
const { LeastCountGame, MAX_SCORE_OPTIONS, handValue, cardValue, DECLARE_MAX_VALUE, deckCountForPlayers } = require('./game/gameLogic');
const Rating = require('./game/rating');
const UserAnalytics = require('./game/userAnalytics');
const { createAnalytics } = require('./game/analytics');
const Reports = require('./game/reports');

const app = express();
const server = http.createServer(app);

// --------------------------------------------------------------------------
// Lock Socket.IO down to the real deployed clients instead of accepting a
// connection (and therefore create_room/chat_message/etc calls) from ANY
// origin, which is the default when no cors option is set at all. Includes
// the Android/iOS app's WebView origins (Capacitor apps don't share the
// website's origin) alongside the live site, so this doesn't break the
// mobile app while closing the door on some other page embedding a socket
// straight to this server. A request with no Origin header at all (some
// native WebView configurations omit it) is let through rather than
// rejected -- blocking it would risk breaking the mobile app for everyone,
// not just an attacker. Configurable via CLIENT_ORIGINS (comma-separated)
// in case the deployed origin ever changes without a code deploy.
// --------------------------------------------------------------------------
const DEFAULT_ALLOWED_ORIGINS = [
  'https://least-count-game.onrender.com',
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
];
const ALLOWED_ORIGINS = process.env.CLIENT_ORIGINS
  ? process.env.CLIENT_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_ALLOWED_ORIGINS;
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      callback(new Error('Origin not allowed'));
    },
  },
});

// gzip/deflate every response this server sends -- confirmed via code
// review (Sept 2026) that NOTHING was compressing responses before this:
// app.js (~140KB) and style.css (~70KB) were going out over the wire fully
// raw on every single page load. Text assets like these typically shrink
// 60-80% under gzip, so this alone meaningfully cuts bandwidth for free,
// with zero risk (compression is purely transport-level, the content
// itself is unchanged) and no client-side changes needed -- every browser
// and the Capacitor WebView both negotiate this automatically via the
// standard Accept-Encoding header.
app.use(compression());

// --------------------------------------------------------------------------
// Security headers (added Sept 2026 -- the audit found none were being set).
//
// Deliberately hand-rolled rather than pulling in helmet: four headers is not
// worth another dependency in a project with no lockfile, and writing them out
// makes each choice reviewable.
//
// The CSP is the valuable one. It is defence-in-depth, not a primary control --
// the app escapes its output properly (escapeHtml on the client, esc() in the
// admin report) -- but if a sink is ever missed, this is what stops it becoming
// script execution.
//
// Every host in the allowlist below is one the app genuinely loads from, and
// each is there for a reason worth knowing:
//   fonts.googleapis.com/gstatic.com  the Cinzel wordmark face
//   cdn.jsdelivr.net                  the RevenueCat SDK (see the note in
//                                     revenuecat-init.js -- bundling this
//                                     locally would let it come off this list)
//   media*.giphy.com                  chat GIFs (img only -- never a script)
//   *.google*/gstatic                 Firebase, Analytics and AdMob
//
// 'unsafe-inline' is present for script-src and style-src because index.html
// carries inline handlers and styles today. That weakens the CSP meaningfully
// and is the one thing worth removing later; it still blocks loading script
// from an unlisted ORIGIN, which is the more likely injection route.
// --------------------------------------------------------------------------
const CSP = [
  "default-src 'self'",
  // www.googletagmanager.com is NOT covered by *.google.com and must be listed
  // separately -- omitting it blocked Google Analytics outright on every page
  // load (found in the browser console after the first deploy of this policy).
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://*.googleapis.com https://*.gstatic.com https://*.google.com https://www.googletagmanager.com https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://*.giphy.com https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.google-analytics.com https://*.doubleclick.net",
  // wss: is required -- Socket.IO upgrades to a WebSocket, and omitting this
  // breaks every multiplayer game rather than failing quietly.
  // Analytics beacons go to google-analytics.com / analytics.google.com, neither
  // of which matches *.google.com (different registrable domain), so both are
  // listed. Without these the script loads but every event is silently dropped
  // -- worse than the outright block above, because nothing errors.
  "connect-src 'self' wss: https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.googleapis.com https://*.google.com https://*.gstatic.com https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://api.giphy.com",
  // firebaseapp.com is REQUIRED, not optional. Firebase Auth runs its session
  // handshake inside a hidden iframe at
  //   https://<project>.firebaseapp.com/__/auth/iframe
  // and blocking it breaks Google sign-in and token refresh. It does not match
  // *.google.com -- different registrable domain -- so leaving it out silently
  // broke authentication for everyone, with the only evidence a console line
  // nobody was reading. Same omission as www.googletagmanager.com earlier:
  // writing a CSP by listing the hosts you can think of means the ones you
  // cannot think of fail quietly.
  // accounts.google.com is the sign-in popup/redirect itself.
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://*.google.com https://*.doubleclick.net",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// ---------------------------------------------------------------------------
// CSP enforcement switch.
//
// Set CSP_REPORT_ONLY=1 in the Render dashboard to send the policy as
// Content-Security-Policy-Report-Only instead: violations are still logged to
// the browser console, but NOTHING is blocked.
//
// This exists because this policy has now broken production twice -- first by
// omitting www.googletagmanager.com (analytics silently stopped), then by
// omitting the Firebase Auth iframe host (sign-in broke). An allowlist written
// by listing the hosts you can remember fails exactly where your memory does,
// and it fails silently, as a console line nobody is watching.
//
// The CSP is defence-in-depth here, not a primary control: the app escapes its
// output properly (escapeHtml on the client, esc() in the admin report, both
// checked in the Sept 2026 audit). So an hour in report-only mode costs very
// little, while a wrong allowlist costs a day of the app being broken.
// Flip it on if anything else breaks, read the console, then flip it back.
// ---------------------------------------------------------------------------
const CSP_HEADER = process.env.CSP_REPORT_ONLY === '1'
  ? 'Content-Security-Policy-Report-Only'
  : 'Content-Security-Policy';

app.use((req, res, next) => {
  res.setHeader(CSP_HEADER, CSP);
  // Stops a browser second-guessing a declared Content-Type, which is how a
  // served file can end up executed as script.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // No reason for this app to be framed by anyone.
  res.setHeader('X-Frame-Options', 'DENY');
  // Don't spill the full URL to third parties. This is not cosmetic: the admin
  // report's URL carries ADMIN_KEY in its query string, and a bare Referer
  // would hand that key to any external host a page in this app requests.
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Nothing here uses the camera, microphone or location -- say so explicitly.
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  // HSTS only over real HTTPS. Render terminates TLS and forwards the original
  // scheme, so trust that header rather than req.secure (which sees the
  // internal hop as plain http and would never set this). Sending HSTS over
  // plain http is meaningless, and asserting it in local dev on localhost can
  // pin a developer's browser to https for the whole machine.
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// Static file caching, split into two tiers:
//  - /memes gets a long, "immutable" cache. Safe specifically because each
//    meme file's name is a stable, randomly-generated id that never gets
//    reused for different content (see the manifest.json bundling from the
//    self-hosted meme library work) -- once a filename exists, its bytes
//    never change, so there's nothing to ever invalidate.
//  - Everything else (index.html, app.js, style.css) gets a short cache
//    instead of Express's default (basically no caching beyond ETag
//    revalidation). Short on purpose: this app deploys multiple times a
//    day during active development, and a long/immutable cache here would
//    mean players silently stuck on a stale build for hours after a fix --
//    exactly the kind of "wait, which version is actually live" confusion
//    that already cost real debugging time earlier this project. 10 minutes
//    still meaningfully cuts repeat-load bandwidth within a single playing
//    session without that risk.
app.use('/memes', express.static(path.join(__dirname, 'public', 'memes'), {
  maxAge: '30d',
  immutable: true,
}));
// ---------------------------------------------------------------------------
// Android App Links verification (Digital Asset Links).
//
// This is what lets an invite link open the APP instead of the browser on a
// phone that has it installed. Android fetches this file over https and
// checks that the site vouches for the app's signing certificate.
//
// Served from an EXPLICIT route on purpose, NOT as a file in public/. Two
// separate traps make the file approach fail silently:
//   1. express.static defaults to dotfiles: 'ignore', so anything under a
//      ".well-known" directory 404s -- and Google's verifier just reports
//      "not verified" with no reason, which is hours of confused debugging.
//   2. Windows Explorer won't let you create a folder whose name starts with
//      a dot without a trailing-dot trick, so the directory tends not to
//      survive a manual copy into the repo in the first place.
//
// The fingerprint below is the SHA-256 of the PLAY APP SIGNING key (Play
// Console -> Setup -> App integrity), not the upload key -- Play re-signs
// every build, so the upload key's fingerprint would never match what's
// actually installed on a phone.
//
// Still to do for links to actually open the app (both need a native build):
//   - AndroidManifest.xml: an intent-filter with android:autoVerify="true"
//     for host least-count-game.onrender.com, scheme https.
//   - Handle the incoming URL in the app (see the appUrlOpen listener in
//     public/app.js) so ?g=CODE lands on the invite card.
// ---------------------------------------------------------------------------
const ASSET_LINKS = [{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app',
    package_name: 'com.manikanta.leastcount',
    sha256_cert_fingerprints: [
      'B9:7A:CD:63:08:60:E6:0B:FC:B6:90:B6:08:CA:E5:57:51:8C:C0:5B:55:CD:29:30:6C:FD:35:30:56:8D:CA:56',
    ],
  },
}];
app.get('/.well-known/assetlinks.json', (req, res) => {
  // Explicit content-type: Android's verifier requires application/json and
  // will reject text/plain. No redirects are permitted on this URL either,
  // which is another reason to answer it directly here.
  res.set('Content-Type', 'application/json');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(JSON.stringify(ASSET_LINKS, null, 2));
});

// ---------------------------------------------------------------------------
// Health check endpoint for Render (see the Health Checks setting on the
// service). Render probes this every few seconds and restarts the instance if
// it fails for 60 seconds.
//
// A dedicated endpoint rather than pointing the check at "/": that would serve
// the whole 70 KB game page roughly 17,000 times a day purely for monitoring,
// and a 200 from a static file proves only that Express is up -- not that the
// part of the server that actually matters is working.
//
// What it checks is deliberately narrow. It reports unhealthy only for things
// a RESTART would actually fix, because that is the one action Render will
// take. So: is the process responsive, and is the game engine still able to
// answer? Firestore being unreachable is NOT included -- that is Google's
// outage, restarting would not help, and flapping the whole game server over
// it would turn a stats outage into a total outage.
// ---------------------------------------------------------------------------
app.get('/healthz', (req, res) => {
  try {
    // Touch the live state the game actually runs on, so this fails if the
    // process is wedged rather than merely listening.
    const roomCount = rooms.size;
    const connections = io.engine.clientsCount;
    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      rooms: roomCount,
      connections,
    });
  } catch (e) {
    // Something core is broken -- let Render restart us.
    res.status(500).json({ ok: false });
  }
});

// ---------------------------------------------------------------------------
// Shared result cards (Dec 2026): /r/<id> is the link "Share result" sends,
// and /r/<id>.jpg its picture. See game/resultCards.js for why and what is
// trusted. An id this process doesn't know (expired, or from before a
// restart) just goes to the home page.
// ---------------------------------------------------------------------------
const resultCards = ResultCards.createStore();
const shareKeyOfGame = new WeakMap();   // finished game -> random key for its cards

function publicOrigin(req) {
  // Render terminates TLS and forwards the scheme; locally it is plain http.
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol;
  return `${proto}://${req.get('host')}`;
}

app.get('/r/:id.jpg', (req, res) => {
  const card = resultCards.get(req.params.id);
  if (!card) return res.status(404).end();
  res.set('Content-Type', 'image/jpeg');
  res.set('Cache-Control', 'public, max-age=604800, immutable');
  res.send(card.image);
});

app.get('/r/:id', (req, res) => {
  const card = resultCards.get(req.params.id);
  if (!card) return res.redirect(302, '/');
  res.set('Cache-Control', 'public, max-age=600');
  res.type('html').send(ResultCards.renderSharePage(card, req.params.id, publicOrigin(req)));
});

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '10m',
}));

// --------------------------------------------------------------------------
// Firebase Admin (server-side). This is the ONLY trusted place stats,
// purchases, etc. should ever get written -- the server already knows who
// really won a game, so writing from here (instead of the browser) means a
// player can't just open dev tools and edit their own stats. Credentials
// come from a Render "Secret File" (see the Environment tab), never from
// anything committed to GitHub. Render makes secret files available both at
// /etc/secrets/<filename> and in the app's own root directory, so this
// checks both locations -- keeps things working the same in local dev too,
// if the same file is ever placed in the project root there.
// --------------------------------------------------------------------------
const FIREBASE_SERVICE_ACCOUNT_FILENAME = 'least-count-ad558-firebase-adminsdk-fbsvc-8ab25ff468';
const firebaseServiceAccountPath = [
  path.join('/etc/secrets', FIREBASE_SERVICE_ACCOUNT_FILENAME),
  path.join(__dirname, FIREBASE_SERVICE_ACCOUNT_FILENAME),
].find((p) => {
  try { return fs.existsSync(p); } catch { return false; }
});

let db = null;
if (firebaseServiceAccountPath) {
  try {
    const serviceAccount = JSON.parse(fs.readFileSync(firebaseServiceAccountPath, 'utf8'));
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    db = admin.firestore();
    console.log('[Firebase] Admin SDK initialized -- Firestore is connected.');
  } catch (e) {
    console.error('[Firebase] Failed to initialize Admin SDK:', e.message);
  }
} else {
  console.warn('[Firebase] Service account file not found -- Firestore writes are disabled for now.');
}

// Our own game analytics (Nov 2026) -- numbers only; see game/analytics.js.
// The Admin reports are built on these records.
const Analytics = createAnalytics({ db: () => db, FieldValue: () => admin.firestore.FieldValue });

// /api/firebase-test REMOVED Sept 2026 (security audit).
//
// It was unauthenticated and performed a Firestore WRITE on every request, so
// anyone who knew the path could burn write quota (which costs real money) in
// a loop, and it echoed raw `e.message` back to the caller, confirming
// internal configuration state to a stranger. The doc path was fixed, so this
// was never an arbitrary write -- but there is no reason to leave a free,
// nameless button on the database in production.
//
// Its own comment already said "safe to remove once this is confirmed
// working", and Firestore has been confirmed working for months. To check
// connectivity again, read the server's startup log -- it already prints
// either "[Firebase] Admin SDK initialized" or the warning, which is the same
// information without an open endpoint.


// Whitelists the platform flag the client sends (see CLIENT_PLATFORM in
// app.js). Never trust the raw string into storage -- it lands in Firestore
// and is rendered in the admin report, so anything unrecognised collapses to
// 'unknown' rather than being stored verbatim.
function cleanPlatform(p) {
  return (p === 'android-app' || p === 'web') ? p : 'unknown';
}

// ===========================================================================
// Bot characters (Oct 2026)
// ===========================================================================
// Eight archetypes. Every one keeps its own rules at every difficulty -- the
// tier decides WHICH of them take seats, never how well any of them plays.
//
// That distinction is the whole design. One brain with a dial on it gives you a
// table where all the bots play identically, which is the repetition this
// feature exists to remove.
//
// This first build wires up the identity: which archetype sits where, what the
// player is told about them, and how fast each one moves. The strategy rules
// (declare thresholds, discard styles, chain behaviour) land next, and need the
// 10,000-game balance run before they ship. Until then every bot still plays
// today's logic, so nothing here can unbalance a game.
// ===========================================================================
const BOT_ARCHETYPES = [
  // id, strategy combination, measured delta vs a baseline table (negative =
  // stronger), the line players see, and how long it "thinks".
  //
  // Deltas come from 900+ games per combination against three identical
  // baseline bots. Difficulty is measured, not assumed -- and note #3: B2
  // (patient declaring) is a mild weakness on its own, yet this combination is
  // third strongest because A5 carries it. Rules cannot be graded alone.
  //
  // rating (Nov 2026): each bot's FIXED rating, shown on its chair -- "Bot 2
  // (425)" -- and used when a person's rating is worked out (bots count now).
  // Measured, not guessed: 50,000 bot-only games (tools/bot-ratings-sim.js)
  // gave the rating at which each bot breaks even under our own rating rule,
  // anchored at #5 = 420. That is a different question from the deltas above
  // (places at the table, not points), which is why #4 sits up with #1.
  { id: 1, discard: 'A5', declare: 'B3', chain: 'C1', delta: -12.7, speed: 1.0, rating: 470,
    trait: 'Reads the table. Rarely wrong.' },
  { id: 2, discard: 'A5', declare: 'B1', chain: 'C1', delta:  -8.9, speed: 0.9, rating: 425,
    trait: 'Knows which cards are dead.' },
  { id: 3, discard: 'A5', declare: 'B2', chain: 'C1', delta:  -5.3, speed: 1.6, rating: 415,
    trait: 'Slow, careful, hard to catch.' },
  { id: 4, discard: 'A1', declare: 'B3', chain: 'C1', delta:  -3.8, speed: 1.3, rating: 470,
    trait: 'Watches your hand, not his.' },
  { id: 5, discard: 'A1', declare: 'B1', chain: 'C1', delta:  -1.4, speed: 1.1, rating: 420,
    trait: 'Plays it straight.' },
  { id: 6, discard: 'A1', declare: 'B1', chain: 'C2', delta:  +7.7, speed: 0.8, rating: 375,
    trait: 'Saving a 2 for you. Usually too long.' },
  { id: 7, discard: 'A4', declare: 'B1', chain: 'C1', delta: +22.0, speed: 0.55, rating: 180,
    trait: 'One card at a time. Always in a hurry.' },
  { id: 8, discard: 'A3', declare: 'B1', chain: 'C1', delta: +25.9, speed: 1.2, rating: 110,
    trait: 'Collects pairs. Gets caught holding them.' },
];

// Each tier is an ORDER OF PREFERENCE over all eight, not a fixed set of three.
// Take the first N. Asking for six Easy bots drifts up into the middle of the
// pack, which is correct -- six opponents is harder than three however weak
// each one is -- and it means any bot count from 1 to 9 is covered without a
// special case.
const BOT_TIERS = {
  // Ordered by MEASURED strength (the deltas above), not by which rule sounds
  // clever. Hard takes the strongest first, Easy the weakest first, Medium
  // works outward from the middle of the ladder.
  //
  // Each tier lists all eight, so any bot count from 1 to 8 is covered: asking
  // for six Easy bots drifts toward the centre, which is correct -- six
  // opponents is harder than three whatever each one is doing.
  hard:   [1, 2, 3, 4, 5, 6, 7, 8],
  medium: [5, 4, 6, 3, 2, 7, 1, 8],
  easy:   [8, 7, 6, 5, 4, 3, 2, 1],
};
const DEFAULT_BOT_DIFFICULTY = 'medium';

function cleanBotDifficulty(level) {
  const v = String(level || '').toLowerCase();
  return Object.prototype.hasOwnProperty.call(BOT_TIERS, v) ? v : DEFAULT_BOT_DIFFICULTY;
}

function archetypeById(id) {
  return BOT_ARCHETYPES.find((a) => a.id === id) || BOT_ARCHETYPES[2];
}

// A bot's fixed rating (see BOT_ARCHETYPES). A bot from before archetypes
// existed plays today's baseline, #5.
function botRatingOf(p) {
  return archetypeById((p && p.archetype) || 5).rating;
}

// The next archetype for this room: first one in the tier's order that is not
// already at the table. Two identical bots would undo the point of having
// characters at all.
//
// Falls back to the first unused id overall, then to the tier's head, so this
// always returns something even in a room with more bots than archetypes.
function nextArchetypeFor(room) {
  const tier = BOT_TIERS[cleanBotDifficulty(room.botDifficulty)];
  const seated = new Set(
    [...room.players.values()].filter((p) => p.isBot && p.archetype).map((p) => p.archetype)
  );
  const free = tier.find((id) => !seated.has(id));
  if (free) return free;
  const anyFree = BOT_ARCHETYPES.map((a) => a.id).find((id) => !seated.has(id));
  return anyFree || tier[0];
}

// Re-assigns every seated bot to the current tier, in order. Called when the
// host changes difficulty: nothing has been dealt yet, so there is no cost, and
// a lobby labelled Hard with two Easy bots sitting in it would just look broken.
// ===========================================================================
// Bot strategies  (measured, Oct 2026)
// ===========================================================================
// Every combination below was played 900+ games against an identical reference
// table of three baseline bots. "delta" is how much better or worse it finished
// than those baselines -- negative is stronger. Difficulty comes from that
// measurement, not from which rule sounds clever.
//
//   A5 + B3 + C1   -12.7   wins 37%
//   A5 + B1 + C1    -8.9   wins 34%
//   A5 + B2 + C1    -5.3   wins 31%
//   A1 + B3 + C1    -3.8   wins 30%
//   A1 + B1 + C1    -1.4   wins 26%   <- today's bot, the reference
//   A1 + B2 + C1    +0.1   wins 24%
//   A1 + B1 + C2    +7.7   wins 16%
//   A4 + B1 + C1   +22.0   wins  3%
//   A3 + B1 + C1   +25.9   wins  1%
//
// Note B2 (patient declaring) is a mild WEAKNESS on its own (+0.1) yet appears
// in the third-strongest combination once paired with A5. Rules cannot be
// graded in isolation -- only whole bots can.
// ===========================================================================

const DISCARD_DRAW_COST = 6.30;   // measured average value of a penalty draw

function _openRank(game) {
  return game.discardPile && game.discardPile.length
    ? game.discardPile[game.discardPile.length - 1].rank : null;
}
function _playableCards(game, pid) {
  return (game.hands[pid] || []).filter((c) =>
    c.rank !== 'JOKER' && !(game.roundJokerRank && c.rank === game.roundJokerRank));
}
function _byRank(cards) {
  const m = new Map();
  for (const c of cards) { if (!m.has(c.rank)) m.set(c.rank, []); m.get(c.rank).push(c); }
  return m;
}

// A1 -- match the open card, else shed the highest-value group. Today's rule,
// and the reference every other strategy is measured against.
function discardA1(game, pid) { return game.autoPickDiscard(pid); }

// A3 -- hold pairs and triples, shed singles. MEASURED WEAK (+25.9): you end up
// holding your heaviest cards waiting for a third that never comes.
function discardA3(game, pid) {
  const pool = _playableCards(game, pid);
  if (!pool.length) return game.autoPickDiscard(pid);
  const groups = _byRank(pool);
  const match = groups.get(_openRank(game));
  if (match) return match.map((c) => c.id);
  const singles = [...groups.values()].filter((a) => a.length === 1).flat();
  if (singles.length) {
    singles.sort((a, b) => cardValue(b, game.roundJokerRank) - cardValue(a, game.roundJokerRank));
    return [singles[0].id];
  }
  let best = null, bestV = -1;
  for (const a of groups.values()) {
    const v = a.reduce((s, c) => s + cardValue(c, game.roundJokerRank), 0);
    if (v > bestV) { bestV = v; best = a; }
  }
  return best.map((c) => c.id);
}

// A4 -- always one card, the heaviest. MEASURED WEAK (+22.0): throws away the
// free multi-card discards entirely.
function discardA4(game, pid) {
  const pool = _playableCards(game, pid);
  if (!pool.length) return game.autoPickDiscard(pid);
  const match = _byRank(pool).get(_openRank(game));
  if (match) return match.map((c) => c.id);
  const sorted = [...pool].sort((a, b) => cardValue(b, game.roundJokerRank) - cardValue(a, game.roundJokerRank));
  return [sorted[0].id];
}

// A5 -- prefer ranks already heavy in the discard pile. MEASURED STRONGEST
// (-12.7 paired with B3): those ranks are least likely to come back as a future
// match, so they are the least useful cards to keep holding.
function discardA5(game, pid) {
  const pool = _playableCards(game, pid);
  if (!pool.length) return game.autoPickDiscard(pid);
  const groups = _byRank(pool);
  const match = groups.get(_openRank(game));
  if (match) return match.map((c) => c.id);
  const seen = {};
  for (const c of (game.discardPile || [])) seen[c.rank] = (seen[c.rank] || 0) + 1;
  let best = null, bestScore = -1;
  for (const [rank, cards] of groups) {
    // Dead-ness dominates; value breaks ties.
    const score = (seen[rank] || 0) * 100
      + cards.reduce((s, c) => s + cardValue(c, game.roundJokerRank), 0);
    if (score > bestScore) { bestScore = score; best = cards; }
  }
  return best.map((c) => c.id);
}

// C1 -- always answer a chain if you hold a 2.
function chainC1(game, pid) {
  const two = (game.hands[pid] || []).find((c) => c.rank === '2');
  return two ? [two.id] : [];
}
// C2 -- hoard 2s: eat a 2-card penalty rather than spend your only one.
// MEASURED WEAK (+7.7). Costs more than the weapon is worth.
function chainC2(game, pid) {
  const twos = (game.hands[pid] || []).filter((c) => c.rank === '2');
  if (!twos.length) return [];
  if (game.chainCount === 1 && twos.length === 1) return [];
  return [twos[0].id];
}

const DISCARD_FNS = { A1: discardA1, A3: discardA3, A4: discardA4, A5: discardA5 };
const CHAIN_FNS = { C1: chainC1, C2: chainC2 };

// ===========================================================================
// When each character declares  (step 2, Oct 2026)
// ===========================================================================
// Until now every bot declared the moment its hand reached 5 -- and over 4,000
// measured games that is the WRONG call 64% of the time, at 75 points a go. So
// a player on Hard watched three opponents blunder in front of them every
// round. The difficulty label said one thing and the table showed another.
//
// Measured odds of actually being lowest when you declare:
//   hand 0 -> 74.9%   hand 2 -> 57.2%   hand 4 -> 43.1%
//   hand 1 -> 68.3%   hand 3 -> 49.9%   hand 5 -> 36.0%
//
// Returns the hand value at or below which this bot will declare, or -1 for
// "do not declare at all this turn". The engine still enforces the real rules,
// and runBotTurn caps this at DECLARE_MAX_VALUE -- so a threshold can only ever
// make a bot MORE cautious than the rules allow, never less.
// ===========================================================================

// Turns taken this round, per bot. Drives the anti-stall overrides: a bot told
// to wait for a 2-point hand would otherwise sit there forever while the round
// grinds on, which reads as broken rather than patient.
function noteBotTurn(room, playerId) {
  if (!room.botTurnCounts) room.botTurnCounts = {};
  room.botTurnCounts[playerId] = (room.botTurnCounts[playerId] || 0) + 1;
}
function botTurnsThisRound(room, playerId) {
  return (room.botTurnCounts && room.botTurnCounts[playerId]) || 0;
}
function resetBotTurnCounts(room) {
  room.botTurnCounts = {};
}

// Fewest cards any opponent is holding. A short hand usually means a low hand,
// and it is the only read available -- nobody can see anyone's cards.
function fewestOpponentCards(game, pid) {
  let fewest = Infinity;
  for (const id of game.playerIds) {
    if (id === pid) continue;
    if (game.eliminated.has(id) || game.quit.has(id)) continue;
    const n = (game.hands[id] || []).length;
    if (n < fewest) fewest = n;
  }
  return fewest === Infinity ? 99 : fewest;
}

function botDeclareThreshold(room, game, pid) {
  const p = room.players.get(pid);
  const arch = archetypeById((p && p.archetype) || 5);
  const shortestOther = fewestOpponentCards(game, pid);

  switch (arch.declare) {
    // B2 -- hold out for a near-certain hand. Mildly weak on its own, but the
    // third-strongest combination overall once paired with A5 discarding.
    // The reshuffle/turn-count escape stops patience becoming paralysis.
    case 'B2':
      return (game.reshuffleCount >= 1 || botTurnsThisRound(room, pid) >= 8) ? 5 : 2;

    // B3 -- won't declare into a short hand. Measured 6.5 points stronger than
    // B1 over 4,000 head-to-head games: few cards usually means a low hand.
    case 'B3':
      return shortestOther <= 3 ? 2 : 5;

    // B1 -- declare the moment it is legal. The reference, and no worse than
    // most alternatives: in real play the first player to reach 5 is usually
    // the lowest, so declaring early is right far more often than it looks.
    default:
      return 5;
  }
}

function reassignBotArchetypes(room) {
  const tier = BOT_TIERS[cleanBotDifficulty(room.botDifficulty)];
  let i = 0;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (!p || !p.isBot) continue;
    const id = tier[i % tier.length];
    p.archetype = id;
    p.trait = archetypeById(id).trait;
    i += 1;
  }
}

function addBotToRoom(room) {
  let n = 1;
  const taken = new Set(
    [...room.players.values()].filter((p) => p.isBot).map((p) => p.name)
  );
  while (taken.has(`\u{1F916} Bot ${n}`)) n += 1;
  const botId = makePlayerId();
  // Character assignment. The visible name stays "Bot 1, Bot 2" -- the trait
  // line is what carries the personality, so there are no names to choose and
  // nothing to mistranslate.
  const archetypeId = nextArchetypeFor(room);
  const arch = archetypeById(archetypeId);
  room.players.set(botId, {
    name: `\u{1F916} Bot ${n}`,
    socketId: null,
    connected: true,
    isBot: true,
    archetype: archetypeId,
    trait: arch.trait,
  });
  room.order.push(botId);
  return botId;
}



// --------------------------------------------------------------------------
// Admin reports IN THE APP (Nov 2026): only for the account ids listed in
// ADMIN_UIDS, a Render setting (comma-separated; empty = nobody). The app
// asks over the socket (admin_link), the server checks the signed-in
// account against the list and hands back a link that works for 30 minutes
// -- so the admin key is never typed into, or stored in, the app. A link
// stops working early if its account is taken off the list.
// --------------------------------------------------------------------------
function adminUids() {
  return new Set(String(process.env.ADMIN_UIDS || '').split(/[\s,]+/).filter(Boolean));
}
const ADMIN_LINK_MS = 30 * 60 * 1000;
const adminLinkTokens = new Map();   // token -> { uid, exp }
function makeAdminToken(uid) {
  const now = Date.now();
  for (const [k, v] of adminLinkTokens) if (now > v.exp) adminLinkTokens.delete(k);
  const t = crypto.randomBytes(24).toString('hex');
  adminLinkTokens.set(t, { uid, exp: now + ADMIN_LINK_MS });
  return t;
}
function adminTokenValid(t) {
  const e = adminLinkTokens.get(t);
  if (!e) return false;
  if (Date.now() > e.exp) { adminLinkTokens.delete(t); return false; }
  return adminUids().has(e.uid);
}

// --------------------------------------------------------------------------
// The check for the admin pages below: an app link (?t=, see above), or the
// admin key -- X-Admin-Key header or ?key=, compared in constant time, and
// closed (not open) when ADMIN_KEY isn't set. Sends the refusal itself; true
// means the request may go on.
// --------------------------------------------------------------------------
function adminRequestOk(req, res) {
  if (typeof req.query.t === 'string') {
    if (adminTokenValid(req.query.t)) return true;
    res.status(403).json({ ok: false, error: 'This link has expired. Open the report again from the app.' });
    return false;
  }
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey) {
    res.status(503).json({ ok: false, error: 'ADMIN_KEY is not configured on the server, so this endpoint is disabled.' });
    return false;
  }
  const providedKey = req.get('X-Admin-Key') || req.query.key;
  const keyOk = typeof providedKey === 'string'
    && providedKey.length === adminKey.length
    && crypto.timingSafeEqual(Buffer.from(providedKey, 'utf8'), Buffer.from(adminKey, 'utf8'));
  if (!keyOk) {
    res.status(403).json({ ok: false, error: 'Forbidden' });
    return false;
  }
  return true;
}
// Links between the admin pages carry the app link or the key on, whichever
// came in the URL.
function adminLink(req, path, extra) {
  const qs = [];
  if (typeof req.query.t === 'string') qs.push('t=' + encodeURIComponent(req.query.t));
  else if (typeof req.query.key === 'string') qs.push('key=' + encodeURIComponent(req.query.key));
  if (extra) qs.push(extra);
  return path + (qs.length ? '?' + qs.join('&') : '');
}

// --------------------------------------------------------------------------
// Users, month on month (Nov 2026) -- Mani's active-users roll-forward:
// opening active + new + came back - became inactive = closing active, and
// churn %, per IST month. The counting is in game/userAnalytics.js. Same
// admin key as the tester report (it lists display names too).
//
// It reads the WHOLE activity log and every users doc, and Firestore's free
// tier counts each document read -- so the rows are kept for 10 minutes and a
// reload inside that reuses them. "Read fresh data" (?refresh=1) skips that.
//
//   /api/admin/user-analytics?key=YOUR_KEY
//   /api/admin/user-analytics?key=YOUR_KEY&format=json
// --------------------------------------------------------------------------
const USER_ANALYTICS_CACHE_MS = 10 * 60 * 1000;
let userAnalyticsCache = null;   // { at, activity, users }
app.get('/api/admin/user-analytics', async (req, res) => {
  if (!adminRequestOk(req, res)) return;
  if (!db) return res.status(500).json({ ok: false, error: 'Firestore is not initialized on the server.' });
  try {
    let data = userAnalyticsCache;
    if (!data || req.query.refresh || Date.now() - data.at > USER_ANALYTICS_CACHE_MS) {
      // Only the fields the report uses travel (reads still count per doc).
      const pick = (q, ...fields) => (typeof q.select === 'function' ? q.select(...fields) : q);
      const actSnap = await pick(db.collection('activity'), 'uid', 'at', 'completed', 'displayName', 'platform').get();
      const activity = [];
      actSnap.forEach((doc) => activity.push(doc.data()));
      const usersSnap = await pick(db.collection('users'), 'displayName', 'gamesPlayed', 'lastPlayedAt').get();
      const users = [];
      usersSnap.forEach((doc) => users.push(Object.assign({ uid: doc.id }, doc.data())));
      data = userAnalyticsCache = { at: Date.now(), activity, users };
    }
    const report = UserAnalytics.buildUserMonths({ activity: data.activity, users: data.users, now: Date.now() });
    if (req.query.format === 'json') {
      return res.json(Object.assign({ ok: true, dataAt: new Date(data.at).toISOString() }, report));
    }
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(UserAnalytics.renderHtml(report, {
      dataAt: data.at,
      links: {
        refresh: adminLink(req, '/api/admin/user-analytics', 'refresh=1'),
        testers: adminLink(req, '/api/admin/tester-activity'),
      },
    }));
  } catch (e) {
    console.error('[admin] user analytics failed:', e.message);
    res.status(500).json({ ok: false, error: 'Could not build the report.' });
  }
});

// --------------------------------------------------------------------------
// Admin reports (Nov 2026): Home (4 blocks) -> Dashboard / Users / Games / Ads
// -> the reports. Built in game/reports.js from the activity log, the users
// docs, the sign-in accounts and the analytics records (game/analytics.js).
// The data is kept in memory and topped up at most every 10 minutes (only
// new rows are read); Refresh (?refresh=1) reads at once. Same access as the
// pages above: the app's 30-minute link (?t=) or the admin key.
//
//   /api/admin                 home        /api/admin/dashboard
//   /api/admin/users|games|ads block pages /api/admin/report/<id>
// --------------------------------------------------------------------------
const reportsStore = Reports.createStore();
async function reportModel(req) {
  const force = !!req.query.refresh;
  // Today's counters live in memory for up to 5 minutes; write them first.
  if (force || !reportsStore.model || Date.now() - reportsStore.at > 10 * 60 * 1000) {
    await Analytics.flush().catch(() => {});
  }
  let auth = null;
  try { auth = admin.auth(); } catch (e) { auth = null; }
  await Reports.refreshStore(reportsStore, { db, auth, now: () => Date.now(), force, exclude: adminUids() });
  return reportsStore.model;
}
function reportLinks(req, path) {
  return {
    home: adminLink(req, '/api/admin'),
    dashboard: adminLink(req, '/api/admin/dashboard'),
    users: adminLink(req, '/api/admin/users'),
    games: adminLink(req, '/api/admin/games'),
    ads: adminLink(req, '/api/admin/ads'),
    report: (id) => adminLink(req, '/api/admin/report/' + id),
    refresh: adminLink(req, path, 'refresh=1'),
  };
}
async function sendAdminPage(req, res, render) {
  if (!adminRequestOk(req, res)) return;
  if (!db) return res.status(500).json({ ok: false, error: 'Firestore is not initialized on the server.' });
  try {
    const M = await reportModel(req);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    res.send(render(M));
  } catch (e) {
    console.error('[admin] report failed:', e && (e.stack || e.message));
    res.status(500).json({ ok: false, error: 'Could not build the report.' });
  }
}
// What the server sees right now, for the dashboard's live panel.
function liveNow() {
  return Object.assign(liveCounts(), Analytics.liveInfo(), { now: Date.now() });
}
app.get('/api/admin', (req, res) => sendAdminPage(req, res, (M) => Reports.renderHome(M, reportLinks(req, '/api/admin'))));
app.get('/api/admin/dashboard', (req, res) => sendAdminPage(req, res,
  (M) => Reports.renderDashboard(M, reportLinks(req, '/api/admin/dashboard'), liveNow())));
app.get('/api/admin/:block(users|games|ads)', (req, res) => sendAdminPage(req, res,
  (M) => Reports.renderBlock(M, reportLinks(req, '/api/admin/' + req.params.block), req.params.block)));
app.get('/api/admin/report/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (!Reports.hasReport(id)) return res.status(404).json({ ok: false, error: 'No such report.' });
  return sendAdminPage(req, res, (M) => Reports.renderReport(M, reportLinks(req, '/api/admin/report/' + id), id));
});

// --------------------------------------------------------------------------
// Tester-activity report -- built for the Google Play closed-testing review,
// which requires 12+ testers opted in for 14 continuous days AND evidence
// that they actually USED the app (Google checks real engagement, not just
// opt-in counts). Play Console suppresses its own stats below small user
// thresholds, and Firebase Analytics won't tell you who finished a game, so
// this reads the append-only `activity` log written by recordGameResult().
//
// PRIVACY/SECURITY: this exposes player display names, so it is NOT public.
// It requires ?key= matching the ADMIN_KEY environment variable, and if
// ADMIN_KEY isn't set the endpoint refuses to run at all (fails closed
// rather than open). Set ADMIN_KEY in the Render dashboard to a long random
// string before using it.
//
//   /api/admin/tester-activity?key=YOUR_KEY            -> last 14 days, HTML
//   /api/admin/tester-activity?key=YOUR_KEY&days=7     -> last 7 days
//   /api/admin/tester-activity?key=YOUR_KEY&format=json
// --------------------------------------------------------------------------
app.get('/api/admin/tester-activity', async (req, res) => {
  // The key from a header as well as ?key= (header preferred: a query string
  // is the worst place for a credential -- Render's access logs, browser
  // history), or an app link for someone on ADMIN_UIDS. See adminRequestOk.
  //   curl -H 'X-Admin-Key: <key>' https://.../api/admin/tester-activity
  if (!adminRequestOk(req, res)) return;
  if (!db) return res.status(500).json({ ok: false, error: 'Firestore is not initialized on the server.' });

  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 14));
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  try {
    // ISO-8601 UTC strings sort lexicographically in true chronological
    // order, which is why `at` is stored as a string and can be range-queried
    // directly. A where+orderBy on the SAME single field needs no composite
    // index, so this works on a fresh Firestore with no setup.
    const snap = await db.collection('activity')
      .where('at', '>=', cutoff)
      .orderBy('at', 'desc')
      .get();

    const byPlayer = new Map();
    let totalGames = 0;
    snap.forEach((doc) => {
      const d = doc.data();
      totalGames++;
      if (!byPlayer.has(d.uid)) {
        byPlayer.set(d.uid, {
          uid: d.uid,
          // The query is ordered `at desc`, so the FIRST doc seen for a uid is
          // that player's most recent game -- which makes this their current
          // nickname. Table nicknames are per-room and people change them
          // constantly for a laugh, so this label is a moving target: the same
          // person reads as a different name in every report. `names` below
          // keeps the rest so they stay recognisable.
          displayName: d.displayName || '(unknown)',
          names: new Set(),
          games: 0,
          partials: 0,
          appAny: 0,
          webAny: 0,
          wins: 0,
          solo: 0,
          multiplayer: 0,
          appGames: 0,
          webGames: 0,
          days: new Set(),
          firstSeen: d.at,
          lastSeen: d.at,
        });
      }
      const p = byPlayer.get(d.uid);
      if (d.displayName) p.names.add(d.displayName);
      // A partial row means "played real rounds, didn't finish the game".
      // It proves presence on a day, which is what the Play evidence needs,
      // but it is not a game -- so it stays out of every games/wins/mode
      // total and is shown in its own column.
      // Rows predating the `completed` field have it undefined, which is
      // correctly NOT false: those were all finished games.
      const partial = d.completed === false;
      if (partial) {
        p.partials++;
      } else {
        p.games++;
        if (d.won) p.wins++;
        if (d.mode === 'multiplayer') p.multiplayer++; else p.solo++;
        if (d.platform === 'android-app') p.appGames++;
        else if (d.platform === 'web') p.webGames++;
      }
      // Platform presence counts partials too -- otherwise somebody who has
      // only ever abandoned games would be filed as 'unknown' and dropped
      // from the Android table entirely, which is the exact person this
      // whole change exists to make visible.
      if (d.platform === 'android-app') p.appAny++;
      else if (d.platform === 'web') p.webAny++;
      // Bucket active days by IST, not UTC. The UTC day rolls over at 05:30
      // IST, so a game played at 1am IST counted toward the PREVIOUS day --
      // and these testers play late at night, which is exactly when that
      // misfires. Two separate late sessions could collapse into one "active
      // day" and quietly undercount the Play closed-test figure.
      // Derived from `at` at read time rather than trusting the stored `day`
      // (written as UTC, line ~494), so historical rows re-bucket correctly
      // too. Same rule as the daily board -- see istDayKey().
      const atMs = Date.parse(d.at);
      const activeDay = Number.isNaN(atMs) ? d.day : istDayKey(atMs);
      if (activeDay) p.days.add(activeDay);
      if (d.at > p.lastSeen) p.lastSeen = d.at;
      if (d.at < p.firstSeen) p.firstSeen = d.at;
    });

    const players = [...byPlayer.values()]
      .map((p) => ({
        uid: p.uid,
        displayName: p.displayName,
        // Every OTHER name this same uid played under in the window. Grouping
        // was always by uid, so these were never separate rows -- but with
        // only the latest name shown, one person read as a stranger in each
        // report and there was no way to match them up across two. The uid is
        // the identity; the names are costume changes.
        aka: [...p.names].filter((n) => n !== p.displayName),
        games: p.games,
        partials: p.partials,
        wins: p.wins,
        solo: p.solo,
        multiplayer: p.multiplayer,
        appGames: p.appGames,
        webGames: p.webGames,
        // How this player is counted in the app-vs-web split below. Someone
        // who's played on both (e.g. tried the site, then installed the test
        // build) is labelled 'both' rather than being silently filed under
        // whichever happened to be first.
        platform: p.appAny && p.webAny ? 'both' : (p.appAny ? 'android-app' : (p.webAny ? 'web' : 'unknown')),
        activeDays: p.days.size,
        firstSeen: p.firstSeen,
        lastSeen: p.lastSeen,
      }))
      .sort((a, b) => b.games - a.games);

    // The number that actually answers "are my Play testers playing?" --
    // anyone who has finished at least one game inside the native Android
    // build during the window.
    // Anyone with ANY android-app row, finished or not -- a tester who plays
    // nightly but never plays a game to the end is still a tester using the
    // app, and filtering on completed games alone hid them completely.
    const appPlayers = players.filter((p) => p.platform === 'android-app' || p.platform === 'both');

    // Anyone whose stats doc shows they've played, but who has no rows in the
    // window -- either they went quiet, or they last played before the
    // activity log existed. Worth surfacing so a silent tester isn't
    // invisible just because the log started recently.
    let quiet = [];
    try {
      const usersSnap = await db.collection('users').get();
      usersSnap.forEach((doc) => {
        const u = doc.data();
        if (byPlayer.has(doc.id)) return;
        if (!u.gamesPlayed) return;
        quiet.push({
          uid: doc.id,
          displayName: u.displayName || '(unknown)',
          gamesPlayedAllTime: u.gamesPlayed,
          lastPlayedAt: u.lastPlayedAt || null,
        });
      });
      quiet.sort((a, b) => String(b.lastPlayedAt).localeCompare(String(a.lastPlayedAt)));
    } catch (e) {
      quiet = [];
    }

    const summary = {
      windowDays: days,
      since: cutoff,
      generatedAt: new Date().toISOString(),
      distinctPlayers: players.length,
      totalGames,
      playersWith3PlusGames: players.filter((p) => p.games >= 3).length,
      playersActive3PlusDays: players.filter((p) => p.activeDays >= 3).length,
      // App-only figures -- these are the ones that speak to the Play
      // closed-test requirement (12 testers, genuinely using the app).
      appPlayers: appPlayers.length,
      appGames: players.reduce((n, p) => n + p.appGames, 0),
      appPlayersWith3PlusGames: appPlayers.filter((p) => p.appGames >= 3).length,
      appPlayersActive3PlusDays: appPlayers.filter((p) => p.activeDays >= 3).length,
      webOnlyPlayers: players.filter((p) => p.platform === 'web').length,
    };

    if (req.query.format === 'json') {
      return res.json({ ok: true, summary, players, quiet });
    }

    // Plain HTML so it's readable by just opening the URL on a phone.
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
    ));
    // Everyone reading this report is in India, so show IST throughout.
    // Stored timestamps stay UTC ISO strings (they have to, for the
    // lexicographic range query at the top) -- this converts on the way out.
    // istKey() takes epoch millis, hence the Date.parse.
    const shortTime = (iso) => {
      if (!iso) return '-';
      const ms = Date.parse(iso);
      if (Number.isNaN(ms)) return '-';
      return esc(istKey(ms, 16).replace('T', ' ')) + ' IST';
    };
    const platformTag = (p) => {
      if (p.platform === 'android-app') return '<span class="tag app">App</span>';
      if (p.platform === 'web') return '<span class="tag web">Web</span>';
      if (p.platform === 'both') return '<span class="tag app">App</span> <span class="tag web">Web</span>';
      return '<span class="tag unk">?</span>';
    };
    // The uid is the only stable handle on a person here: nicknames change
    // per room, so a short prefix of it is what lets you say "this is the
    // same player as last week". Shown as a monospace chip under the name.
    const shortUid = (uid) => esc(String(uid || '').slice(0, 8));
    const nameCell = (p) => {
      const aka = p.aka && p.aka.length
        ? `<div class="aka">also: ${p.aka.map(esc).join(' · ')}</div>`
        : '';
      return `<td><div class="pname">${esc(p.displayName)}</div>
        <div class="uid">${shortUid(p.uid)}</div>${aka}</td>`;
    };
    const rowFor = (p) => `
      <tr>
        ${nameCell(p)}
        <td>${platformTag(p)}</td>
        <td class="n">${p.games}</td>
        <td class="n">${p.partials ? `<span class="part">+${p.partials}</span>` : '<span class="zero">0</span>'}</td>
        <td class="n">${p.appGames}</td>
        <td class="n">${p.activeDays}</td>
        <td class="n">${p.multiplayer}</td>
        <td class="n">${p.solo}</td>
        <td class="n">${p.wins}</td>
        <td>${shortTime(p.lastSeen)}</td>
      </tr>`;
    const rows = players.map(rowFor).join('');
    const appRows = appPlayers.map(rowFor).join('');
    const quietRows = quiet.map((q) => `
      <tr>
        <td><div class="pname">${esc(q.displayName)}</div>
            <div class="uid">${shortUid(q.uid)}</div></td>
        <td class="n">${q.gamesPlayedAllTime}</td>
        <td>${shortTime(q.lastPlayedAt)}</td>
      </tr>`).join('');

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tester activity - last ${days} days</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 16px; background: #0d1f16; color: #e8f0ea; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .sub { color: #8fae9c; font-size: 12px; margin-bottom: 16px; }
  .cards { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 20px; }
  .card { background: #143d29; border: 1px solid #205237; border-radius: 10px; padding: 10px 14px; min-width: 110px; }
  .card .v { font-size: 22px; font-weight: 700; }
  .card .k { font-size: 11px; color: #8fae9c; text-transform: uppercase; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 24px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #205237; }
  th { color: #8fae9c; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  td.n, th.n { text-align: right; }
  h2 { font-size: 14px; margin: 0 0 8px; }
  h2 .note { font-weight: 400; color: #8fae9c; font-size: 12px; }
  .empty { color: #8fae9c; font-size: 13px; }
  .tag { display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }
  .tag.app { background: #1d5c3a; color: #a8f0c6; }
  .tag.web { background: #3a3f5c; color: #c3c8f0; }
  .tag.unk { background: #4a4a4a; color: #bbb; }
  .cards.app .card { border-color: #2f7a4f; }
  .pname { font-weight: 600; }
  /* The stable identity. Monospace so two uids can be compared at a glance,
     which is the whole point of showing it -- nicknames can't be. */
  .uid { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 10px;
         color: #6f9080; letter-spacing: .02em; margin-top: 1px; }
  /* Partial sessions: played real rounds, didn't finish the game. Shown
     muted and prefixed with + so it never reads as part of the games count. */
  .part { color: #d9b45c; font-weight: 600; }
  .zero { color: #4d6659; }
  .aka { font-size: 11px; color: #8fae9c; margin-top: 2px; font-style: italic; }
</style></head><body>
<h1>Tester activity — last ${days} days</h1>
<div class="sub">Since ${esc(istKey(Date.parse(cutoff), 16).replace('T', ' '))} IST · generated ${esc(istKey(Date.now(), 16).replace('T', ' '))} IST<br>All times IST · active days counted on IST calendar days<br><a style="color:#f2c14e" href="${esc(adminLink(req, '/api/admin/user-analytics'))}">Users, month on month &rarr;</a></div>

<h2>Android app testers <span class="note">— the Play closed-test numbers</span></h2>
<div class="cards app">
  <div class="card"><div class="v">${summary.appPlayers}</div><div class="k">App testers</div></div>
  <div class="card"><div class="v">${summary.appGames}</div><div class="k">Games in app</div></div>
  <div class="card"><div class="v">${summary.appPlayersWith3PlusGames}</div><div class="k">Played 3+ games</div></div>
  <div class="card"><div class="v">${summary.appPlayersActive3PlusDays}</div><div class="k">Active 3+ days</div></div>
</div>
${appPlayers.length ? `<table>
  <tr><th>Player</th><th>Platform</th><th class="n">Games</th><th class="n">Part</th><th class="n">In app</th><th class="n">Active days</th><th class="n">Multi</th><th class="n">Solo</th><th class="n">Wins</th><th>Last played</th></tr>
  ${appRows}
</table>` : '<p class="empty">No games finished from the Android app in this window yet.</p>'}

<h2>Everyone <span class="note">— app and website combined</span></h2>
<div class="cards">
  <div class="card"><div class="v">${summary.distinctPlayers}</div><div class="k">Players</div></div>
  <div class="card"><div class="v">${summary.totalGames}</div><div class="k">Games finished</div></div>
  <div class="card"><div class="v">${summary.playersWith3PlusGames}</div><div class="k">Played 3+ games</div></div>
  <div class="card"><div class="v">${summary.webOnlyPlayers}</div><div class="k">Web only</div></div>
</div>
${players.length ? `<table>
  <tr><th>Player</th><th>Platform</th><th class="n">Games</th><th class="n">Part</th><th class="n">In app</th><th class="n">Active days</th><th class="n">Multi</th><th class="n">Solo</th><th class="n">Wins</th><th>Last played</th></tr>
  ${rows}
</table>` : '<p class="empty">No finished games recorded in this window yet. Note the activity log only starts from the deploy that added it — earlier games are in the section below.</p>'}
<h2>Played before, but not in this window</h2>
${quiet.length ? `<table>
  <tr><th>Player</th><th class="n">Games (all time)</th><th>Last played</th></tr>
  ${quietRows}
</table>` : '<p class="empty">None.</p>'}
</body></html>`);
  } catch (e) {
    console.error('[Admin] tester-activity failed:', e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// --------------------------------------------------------------------------
// Real stat-tracking. Called from every place a game can actually end (a
// correct declare, someone leaving down to 1 player, etc). Deliberately
// server-driven, not client-driven -- the server is the only thing that
// truly knows who won, so this is the one trustworthy place to record it.
// Guarded by room.statsRecorded so a game's result is only ever written
// once, no matter which of several code paths ends it. Bots and guests who
// never actually got a Firebase account linked (firebaseUid missing) are
// silently skipped -- there's nowhere to save their stats yet.
// --------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Records that a player was genuinely PLAYING, for a game they didn't finish.
//
// recordGameResult() below only writes when room.game.gameOver is true -- the
// whole game decided, everyone but one eliminated. That is the right bar for
// a "game played" statistic, but it made the tester-activity report blind to
// the most ordinary behaviour there is: open the app, play a few rounds, put
// the phone down. Those sessions wrote nothing at all, so a tester who played
// every single evening could show up with a last-played date from last week
// and zero solo games. For a report whose entire job is evidencing that real
// people use the app, that is the wrong kind of wrong.
//
// Deliberately narrower than recordGameResult():
//   * Only the `activity` row + lastPlayedAt. NOT gamesPlayed/wins -- those
//     are the player's own lifetime stats, shown to them in the app, and
//     "games played" should keep meaning games actually played to the end.
//   * Requires at least one COMPLETED round (roundHistory), so opening a room
//     and backing out immediately doesn't count as playing.
//   * completed:false, so the report can count it toward active days without
//     letting it inflate the games column.
//
// Guarded per-uid per-room, and skipped entirely once the game is over, so a
// player can never produce both a partial and a completed row for one game.
// ---------------------------------------------------------------------------
// Out of this game on score -- not walked out, not removed for missed turns.
function knockedOutOnScore(room, playerId) {
  const g = room && room.game;
  if (!g || !g.eliminated || !g.eliminated.has(playerId)) return false;
  if (g.quit && g.quit.has(playerId)) return false;
  const exit = (g.exits || []).find((x) => x.playerId === playerId);
  return !!exit && exit.kind === 'score';
}

function recordPartialActivity(room, playerId, opts) {
  try {
    if (!db || !room || !room.game || room.tutorial) return;
    if (room.game.gameOver || room.statsRecorded) return;  // the real recorder owns this game
    if (!Array.isArray(room.game.roundHistory) || room.game.roundHistory.length < 1) return;
    const player = room.players.get(playerId);
    if (!player || player.isBot || !player.firebaseUid) return;

    if (!room.partialRecorded) room.partialRecorded = new Set();
    if (room.partialRecorded.has(player.firebaseUid)) return;
    room.partialRecorded.add(player.firebaseUid);

    // Knocked out on score and now leaving (Nov 2026): their game is over --
    // they played their part of it to the end -- so it is recorded as finished,
    // exactly as if they had stayed to watch the last rounds: a completed row
    // and +1 games played. Only on leaving: a dropped connection may come back
    // and watch, and is then recorded with everyone at the end.
    const finished = !!(opts && opts.leaving) && knockedOutOnScore(room, playerId);
    if (finished) {
      if (!room.completedUids) room.completedUids = new Set();
      room.completedUids.add(player.firebaseUid);
    }

    const at = new Date().toISOString();
    const humanCount = room.game.playerIds.filter((id) => {
      const p = room.players.get(id);
      return p && !p.isBot;
    }).length;

    // Fire-and-forget: every caller is a leave/disconnect path that must not
    // wait on Firestore, and a lost row here costs a line in a report, not
    // anything the player can see.
    Promise.all([
      db.collection('users').doc(player.firebaseUid)
        .set(finished
          ? { displayName: player.name, lastPlayedAt: at, gamesPlayed: admin.firestore.FieldValue.increment(1), wins: admin.firestore.FieldValue.increment(0) }
          : { displayName: player.name, lastPlayedAt: at }, { merge: true }),
      db.collection('activity').add({
        uid: player.firebaseUid,
        displayName: player.name,
        at,
        day: istDayKey(Date.parse(at)),
        roomCode: room.code,
        won: false,
        completed: finished,
        roundsPlayed: room.game.roundHistory.length,
        mode: humanCount > 1 ? 'multiplayer' : 'solo-vs-bots',
        humanCount,
        platform: player.platform || 'unknown',
      }),
    ]).catch((e) => console.error(`[Firebase] partial activity failed for ${room.code}:`, e.message));
  } catch (e) {
    console.error('[Firebase] recordPartialActivity threw:', e.message);
  }
}

// --------------------------------------------------------------------------
// RATING (Nov 2026). The rules and the maths are in game/rating.js; the
// final places come from the engine (LeastCountGame.standings()). This part
// reads and writes the numbers in Firestore -- in one transaction, so two
// games finishing at once can never overwrite each other -- and tells the
// table. Ratings live on the same users/{uid} doc as gamesPlayed and wins.
// --------------------------------------------------------------------------

// The India date, so "five games with the same people today" means today
// for the players, not in UTC.
function indiaDay() {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

// Loads each player's rating for the seats and the lobby, once per account,
// and notes which account sits in which seat of the running game -- someone
// who leaves the room is deleted from room.players before the game ends, and
// the rating still has to place them last.
const RATING_RETRY_MS = 60 * 1000;
function primeRatings(room) {
  if (!db) return;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (!p || p.isBot || !p.firebaseUid) continue;
    if (room.game && room.seatUids && room.game.playerIds.includes(pid)) room.seatUids[pid] = p.firebaseUid;
    const uid = p.firebaseUid;
    if (p.ratingUid === uid || p.ratingLoading === uid) continue;
    if (p.ratingFailedAt && Date.now() - p.ratingFailedAt < RATING_RETRY_MS) continue;
    p.ratingLoading = uid;
    db.collection('users').doc(uid).get()
      .then((doc) => {
        if (p.firebaseUid !== uid) return;
        const r = Rating.ratingOf(doc.exists ? doc.data() : null);
        p.rating = r.rating;
        p.ratedGames = r.ratedGames;
        p.ratingUid = uid;
        p.ratingFailedAt = null;
        broadcastRoom(room);
      })
      .catch((e) => {
        p.ratingFailedAt = Date.now();
        console.warn('[Rating] could not load a rating:', e.message);
      })
      .finally(() => { if (p.ratingLoading === uid) p.ratingLoading = null; });
  }
}

// Also straight to a player who has just walked out: their socket has left
// the room's channel by the time the numbers come back.
function sendRatingUpdate(room, payload, alsoSocketId) {
  room.lastRatingUpdate = payload;
  (alsoSocketId ? io.to(room.code).to(alsoSocketId) : io.to(room.code)).emit('rating_update', payload);
}

// Fresh rating bookkeeping for a game that is about to be dealt. seatUids
// remembers which account played which seat (filled here and by
// primeRatings on later joins) -- someone who walks out is deleted from
// room.players before the game ends, and the rating still has to place them.
function resetRatingState(room) {
  room.ratingsRecorded = false;
  room.lastRatingUpdate = null;
  room.seatUids = {};
  for (const pid of room.order) {
    const sp = room.players.get(pid);
    if (sp && !sp.isBot && sp.firebaseUid) room.seatUids[pid] = sp.firebaseUid;
  }
}

// Is any PERSON still in the game (not knocked out, not gone)?
function peopleStillPlaying(room) {
  const g = room.game;
  if (!g) return false;
  return g.activePlayers().some((pid) => {
    const p = room.players.get(pid);
    return p && !p.isBot;
  });
}

// One person against bots, and that person is out (knocked out, or walked
// away between rounds): their place is final -- the bots still in finish
// above them whatever happens next, and nobody can let them back in (a
// rejoin needs another person to approve it) -- so the rating need not wait
// for the bots to finish. With two or more people it waits for the end as
// before: one of them could still come back in.
function settledBeforeTheEnd(room) {
  const g = room.game;
  if (!g || g.gameOver || peopleStillPlaying(room)) return false;
  const people = g.playerIds.filter((pid) => {
    const p = room.players.get(pid);
    return !(p && p.isBot);   // someone who has left the room still counts
  });
  return people.length <= 1;
}

// Works out and saves the rating for the game in room.game -- once per game.
// Runs at game over, or earlier when settledBeforeTheEnd(). opts.force: rate
// now, as things stand -- the one walking out of a solo game mid-round, the
// last person leaving a table only bots are still playing, or a room torn
// down after everyone vanished; the caller has already recorded how anyone
// still "in" left. opts.notifySocketId: see sendRatingUpdate.
// Never throws: it runs from round-end and leave paths that must not break.
function recordRatings(room, opts) {
  if (room && room.tutorial) return Promise.resolve();   // the tutorial never counts
  return recordRatingsNow(room, opts).catch((e) => {
    console.error('[Rating] failed:', e && e.message);
  });
}
async function recordRatingsNow(room, opts) {
  const o = opts || {};
  const game = room.game;
  if (!db || !game || room.ratingsRecorded) return;
  if (!game.gameOver && !o.force && !settledBeforeTheEnd(room)) return;
  room.ratingsRecorded = true;
  // Who played, read NOW, before anything is awaited: a player who just
  // walked out is still in room.players at this instant (and in seatUids
  // either way).
  const standings = game.standings();
  const placeOf = new Map(standings.map((x) => [x.playerId, x.place]));
  const lastPlace = standings.length;
  const seats = [];
  const bots = [];
  const uidCount = new Map();
  for (const pid of game.playerIds) {
    const p = room.players.get(pid);
    // Bots count (Nov 2026), each at its own fixed rating.
    if (p && p.isBot) { bots.push({ key: pid, rating: botRatingOf(p), fixed: true, place: placeOf.get(pid) || lastPlace }); continue; }
    const uid = (p && p.firebaseUid) || (room.seatUids && room.seatUids[pid]) || null;
    if (!uid) continue;
    uidCount.set(uid, (uidCount.get(uid) || 0) + 1);
    seats.push({ pid, uid, player: p || null });
  }
  // One account in two seats (two tabs on one phone) can't play itself.
  const rated = seats.filter((x) => uidCount.get(x.uid) === 1);
  const round = game.roundNumber;
  const reason = Rating.unratedReason(rated.length, bots.length, (game.roundHistory || []).length);
  if (reason) {
    sendRatingUpdate(room, { rated: false, reason, half: false, changes: {}, round }, o.notifySocketId);
    return;
  }
  // "The same people, again and again today" is about people: with only one
  // person at the table (everyone else a bot) there is no group to count.
  const group = rated.length >= 2;
  const day = indiaDay();
  const groupKey = group ? day + '_' + crypto.createHash('sha1')
    .update(rated.map((x) => x.uid).sort().join('|')).digest('hex').slice(0, 24) : null;
  try {
    const result = await db.runTransaction(async (tx) => {
      const refs = rated.map((x) => db.collection('users').doc(x.uid));
      const groupRef = group ? db.collection('ratingGroups').doc(groupKey) : null;
      const docs = await Promise.all(refs.map((r) => tx.get(r)));
      const groupDoc = groupRef ? await tx.get(groupRef) : null;
      const sameToday = groupDoc && groupDoc.exists ? (Number(groupDoc.data().games) || 0) : 0;
      const players = rated.map((x, i) => {
        const r = Rating.ratingOf(docs[i].exists ? docs[i].data() : null);
        return { key: x.pid, rating: r.rating, ratedGames: r.ratedGames, peak: r.peakRating, place: placeOf.get(x.pid) || lastPlace };
      });
      const changes = Rating.computeRatingChanges(players.concat(bots), { sameGroupGamesToday: sameToday });
      const at = new Date().toISOString();
      players.forEach((pl, i) => {
        const c = changes[pl.key];
        tx.set(refs[i], {
          rating: c.after,
          ratedGames: c.ratedGames,
          peakRating: Math.max(pl.peak, c.after),
          lastRatingChange: c.delta,
          lastRatedAt: at,
        }, { merge: true });
      });
      if (groupRef) tx.set(groupRef, { games: sameToday + 1, day }, { merge: true });
      return { changes, half: group && sameToday >= Rating.SAME_GROUP_FULL_GAMES };
    });
    // The seats show the new numbers straight away.
    for (const x of rated) {
      const c = result.changes[x.pid];
      if (x.player && c) {
        x.player.rating = c.after;
        x.player.ratedGames = c.ratedGames;
        x.player.ratingUid = x.uid;
      }
    }
    sendRatingUpdate(room, { rated: true, reason: null, half: result.half, changes: result.changes, round }, o.notifySocketId);
    if (rooms.has(room.code)) broadcastRoom(room);
    console.log(`[Rating] room ${room.code}${game.gameOver ? '' : ' (no person left in it)'}: ` + rated.map((x) => {
      const c = result.changes[x.pid];
      return `${x.pid} ${c.before}->${c.after}`;
    }).join(', ') + (bots.length ? ` vs ${bots.length} bot(s)` : ''));
  } catch (e) {
    console.error('[Rating] could not record ratings:', e.message);
    sendRatingUpdate(room, { rated: false, reason: 'error', half: false, changes: {}, round }, o.notifySocketId);
  }
}

// A room torn down with its game still running and every person gone (the
// idle sweep). Anyone still "in" walked away: last place, all of them
// together, then the rating -- otherwise closing the app would be a way to
// dodge a losing game.
function rateAbandonedGame(room) {
  const g = room.game;
  if (!g || g.gameOver || room.ratingsRecorded || room.tutorial) return;
  const gone = g.activePlayers().filter((pid) => {
    const p = room.players.get(pid);
    return p && !p.isBot;
  });
  if (gone.length) {
    gone.forEach((pid) => g._recordExit(pid, 'absent'));
    // Left at the same moment: one shared place, not an order nobody chose.
    const seq = g._exitSeq;
    g.exits.forEach((e) => { if (gone.includes(e.playerId)) e.seq = seq; });
  }
  recordRatings(room, { force: true });
}

async function recordGameResult(room, ratingOpts) {
  if (!db || !room.game || !room.game.gameOver || room.statsRecorded || room.tutorial) return;
  room.statsRecorded = true;
  // The rating runs alongside the stats, once per game, on its own guard.
  recordRatings(room, ratingOpts);
  const winnerId = room.game.winner;
  const writes = [];
  const finishedAt = new Date().toISOString();
  // Is anyone at this table a real human other than the player themselves?
  // Used purely to label the row in the tester-activity report below, so a
  // solo-vs-bots game can be told apart from a real multiplayer one.
  const humanCount = room.game.playerIds.filter((id) => {
    const p = room.players.get(id);
    return p && !p.isBot;
  }).length;
  for (const pid of room.game.playerIds) {
    const player = room.players.get(pid);
    if (!player || player.isBot || !player.firebaseUid) continue;
    // Recorded as finished when they left knocked out (recordPartialActivity)
    // and came back to watch: not twice. If they were let back in and played
    // on, the result is written but the game is not counted a second time.
    const already = !!(room.completedUids && room.completedUids.has(player.firebaseUid));
    if (already && pid !== winnerId && room.game.eliminated.has(pid)) continue;
    const ref = db.collection('users').doc(player.firebaseUid);
    const isWinner = pid === winnerId;
    writes.push(ref.set({
      displayName: player.name,
      gamesPlayed: admin.firestore.FieldValue.increment(already ? 0 : 1),
      wins: admin.firestore.FieldValue.increment(isWinner ? 1 : 0),
      lastPlayedAt: finishedAt,
    }, { merge: true }));
    // Append-only activity log, one row per human player per finished game.
    // The `users` doc above only ever holds a RUNNING TOTAL plus the single
    // most recent timestamp, which can't answer "who played, on which days,
    // over the last two weeks" -- exactly the question Google Play's closed-
    // testing review asks. This collection can, because each game leaves its
    // own dated row behind. Read back by /api/admin/tester-activity.
    writes.push(db.collection('activity').add({
      uid: player.firebaseUid,
      displayName: player.name,
      at: finishedAt,
      day: finishedAt.slice(0, 10), // YYYY-MM-DD, for counting distinct active days
      roomCode: room.code,
      won: isWinner,
      // A game played to the end. Partial rows (see recordPartialActivity)
      // carry completed:false. Rows written before this field existed have no
      // `completed` at all, and the report treats those as completed -- which
      // they were, since nothing else could be recorded back then.
      completed: true,
      mode: humanCount > 1 ? 'multiplayer' : 'solo-vs-bots',
      humanCount,
      // 'android-app' vs 'web' -- the whole point of the split in the report.
      // The same server backs the website and the Play Store build, so
      // without this a busy website day is indistinguishable from your
      // closed-test testers actually playing.
      platform: player.platform || 'unknown',
    }));
  }
  try {
    await Promise.all(writes);
    // writes.length counted TWO writes per player (the users doc and the
    // activity row), so this line reported double the real number -- "6
    // player(s)" for a 3-player game.
    console.log(`[Firebase] Recorded game result for room ${room.code} (${writes.length / 2} player(s) with linked accounts).`);
  } catch (e) {
    console.error(`[Firebase] Failed to record game result for room ${room.code}:`, e.message);
  }
  // Separately from the per-player lifetime stats above, a game played in a
  // persistent group also feeds that group's own leaderboard. Awaited last
  // and with its own error handling inside, so a standings failure can never
  // stop the individual stats from being written.
  await recordGroupGame(room);
}

// --------------------------------------------------------------------------
// Verifies a Firebase ID token the client sent and returns the uid it
// actually, provably belongs to -- or null if there's no token, it fails
// verification, or Firebase Admin isn't configured. Every place that used to
// take a raw `firebaseUid` string straight out of the client's payload (and
// trust it completely) now sends the short-lived ID token instead and uses
// ONLY what this returns -- so a player can no longer open dev tools, type
// in a stranger's uid (or a made-up one), and have game results/stats
// attributed to that account. Deliberately fails soft (null, not a thrown
// error) so a token hiccup degrades to "this game just won't count toward
// your stats" instead of blocking someone from playing at all.
// --------------------------------------------------------------------------
async function verifyFirebaseToken(idToken) {
  if (!idToken || !db) return null;
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    return decoded.uid;
  } catch (e) {
    console.warn('[Firebase] ID token verification failed:', e.message);
    return null;
  }
}

// --------------------------------------------------------------------------
// Basic chat content filtering. Deliberately simple -- a fixed word list,
// whole-word matching (so it doesn't flag substrings inside innocent words),
// and censoring (turning the word into asterisks) rather than blocking the
// message outright, so one filtered word doesn't stop the rest of a message
// from sending. This is a first layer for a family game, not a complete
// moderation system -- paired with the report/mute tools on the client for
// anything it misses.
// --------------------------------------------------------------------------
const PROFANITY_LIST = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dick', 'pussy',
  'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard', 'rape', 'molest',
];
const PROFANITY_REGEX = new RegExp(`\\b(${PROFANITY_LIST.join('|')})\\b`, 'gi');
function censorText(text) {
  return text.replace(PROFANITY_REGEX, (match) => '*'.repeat(match.length));
}

// --------------------------------------------------------------------------
// GIF search (chat). Proxies to Giphy so the API key stays server-side only
// -- never shipped to the browser, where anyone could read it out of the
// page source and drain the quota. Set GIPHY_API_KEY as an environment
// variable (Render.com: Environment tab) to enable this; without it, the
// endpoint just tells the client GIF search isn't configured yet.
// --------------------------------------------------------------------------
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || '';

app.get('/api/gif-search', async (req, res) => {
  if (!GIPHY_API_KEY) {
    return res.status(501).json({ ok: false, error: 'GIF search is not set up yet.' });
  }
  const q = (req.query.q || '').toString().trim().slice(0, 60);
  try {
    const endpoint = q
      ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(GIPHY_API_KEY)}&q=${encodeURIComponent(q)}&limit=18&rating=pg-13`
      : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(GIPHY_API_KEY)}&limit=18&rating=pg-13`;
    const giphyRes = await fetch(endpoint);
    const data = await giphyRes.json();
    const gifs = (data.data || []).map((g) => ({
      id: g.id,
      preview: (g.images && (g.images.fixed_width_small || g.images.fixed_width) || {}).url,
      full: (g.images && (g.images.fixed_width || g.images.original) || {}).url,
    })).filter((g) => g.preview && g.full);
    res.json({ ok: true, gifs });
  } catch (e) {
    res.status(502).json({ ok: false, error: 'GIF search failed. Try again.' });
  }
});

// --------------------------------------------------------------------------
// In-memory room store. Fine for a small private game among family/friends;
// state simply resets if the server restarts.
// --------------------------------------------------------------------------
const rooms = new Map(); // roomCode -> Room
const socketIndex = new Map(); // socket.id -> { roomCode, playerId }

// "Play Online" matchmaking -- queue by desired table size (3-6), matched
// with strangers the instant enough people are waiting for the same size.
// Deliberately separate from `rooms`/`socketIndex`: a queued player isn't in
// any room yet, so there's nothing there for them until they're matched.
const QUEUE_SIZES = [3, 4, 5, 6];
const matchQueues = new Map(QUEUE_SIZES.map((n) => [n, []])); // playerCount -> array of queued entries
const queueIndex = new Map(); // socket.id -> playerCount (which bucket they're in, for cleanup)

// Reduced from 30s -> 20s: with the sound-only "your turn" cue proving easy
// to miss, a snappier timer keeps a distracted player from stalling the
// table for too long even before the new visual pulse (client-side) kicks in.
// Cut from 20s (which was itself cut from 30s). Fast enough to keep a table
// moving; still long enough to group and select cards on a phone.
const TURN_SECONDS = 15;
// Missed turns in a row (the clock ran out) before a bot takes the seat --
// connected or not (Nov 2026, Mani's rule): the seat then plays at bot pace,
// the player gets an "I'm back" button, and if they are still away when that
// round ends they are out. Solo games against bots pause instead. See
// handleTurnTimeout.
const ABSENCE_STRIKES = 3;
const CHAT_HISTORY_LIMIT = 100;
const DEFAULT_ELIMINATION_SCORE = 200;
// Solo play (item: "Play Solo" on the landing screen) -- bots act fast, well
// under the human turn timer, using the exact same auto-play logic already
// used when a human times out (see runBotTurn/scheduleTurnTimer below).
// Lowered from 3000 to 1600 (Oct 2026) so per-character speeds actually differ.
//
// At 3000 every multiplier of 1.0 or above hit the 2500 ceiling, so six of the
// eight bots moved at exactly the same speed and the feature did nothing. The
// base has to sit low enough that the whole 0.55x-1.7x range fits inside the
// clamp.
//
// Side effect worth knowing: bots are quicker than before across the board.
// Average move goes from 3.0s to about 1.7s, so with three bots you wait ~5s
// between your turns instead of ~9s. That reads as a snappier table, but it IS
// a pacing change, not just a personality one.
const BOT_MOVE_MS = 1600;
// Per-character pace. A bot that answers instantly and one that pauses read as
// different players before you have seen a single card -- the cheapest change
// in the whole feature and the first thing anyone notices.
//
// Clamped deliberately: below 400ms the table is frantic and players cannot
// follow what just happened; above 2500ms it feels broken, and several slow
// bots in a row compound badly.
const BOT_MOVE_MIN_MS = 400;
const BOT_MOVE_MAX_MS = 2800;
function botMoveMsFor(room, playerId) {
  const p = room.players.get(playerId);
  const mult = (p && p.archetype) ? archetypeById(p.archetype).speed : 1;
  return Math.max(BOT_MOVE_MIN_MS, Math.min(BOT_MOVE_MAX_MS, Math.round(BOT_MOVE_MS * mult)));
}
const MAX_BOTS = 7;

// ---------------------------------------------------------------------------
// Game-start sequence timing. When the host clicks "Start Game" the cards
// aren't just instantly dealt -- everyone sees a 3-2-1 countdown, then a
// live-dealing animation, then the round's joker rank + open card are
// revealed and held on screen for a few seconds. The real per-turn timer
// (and therefore "the start of the game") only begins partway into that
// reveal, not the instant hands are dealt.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Round start (Oct 2026). The sequence above took ~13-16 seconds EVERY
// round -- a 3-2-1 countdown (3s), the deck-count + shuffle intro (3.4s), the
// deal, then a full-screen joker/open-card panel (2.5s) -- and the round
// number, the one new fact, was never announced at all.
//
// Now the client shows "Round N" on the table instead of counting down, and
// the joker and open card turn over in their own places on the table. The
// deck-count/shuffle intro plays before the first round of a game only.
//
// The DEAL itself is unchanged, by request: one card at a time, seat to seat,
// 13 times round the table. (A faster all-at-once deal was tried in Oct 2026
// and players preferred this one.)
// ---------------------------------------------------------------------------
const COUNTDOWN_MS = 1600; // the "Round N" banner (was a 3-2-1 countdown)
// The deal animation does one visual "flight" per card per player -- 13
// passes each, matching the real hand size, not a shortened stand-in.
// Total deal time scales with player count (a bigger table really does
// take longer to deal) rather than being a fixed duration split thinner
// and thinner as more players join.
const DEAL_PASSES = 13;
const DEAL_FLIGHT_MS = 90; // time per individual card flight (travel + brief pause)
// The actual number of decks in play (so players can reason about
// card-count probability), then a riffle-merge shuffle. First round only.
const DECK_INTRO_MS = 3400;
const REVEAL_MS = 1600; // joker, then open card, turning over on the table
const REVEAL_TO_TIMER_MS = 1600; // first turn timer starts once both have turned

// The intro is only worth its 3.4s the first time a table sees it.
function introMsForRound(roundNumber) {
  return roundNumber <= 1 ? DECK_INTRO_MS : 0;
}

// ---------------------------------------------------------------------------
// Automatic round advance (Sept 2026).
//
// Previously only the host could start the next round, which meant a host who
// put their phone down froze the entire table on the scorecard with no way
// out for anyone else -- the most common way a game just died. The round now
// advances on a server timer, with the host's button kept as a "start early"
// override rather than a requirement.
//
// The delay is split to mirror what the client actually shows, in order:
//   1. ROUND_REVEAL_HOLD_MS -- everyone's final cards revealed at their seats
//      on the table (client-side; see REVEAL_HOLD_MS in public/app.js, which
//      MUST be kept equal to this value).
//   2. SCORECARD_HOLD_MS   -- the round-result scorecard, with a visible
//      countdown ticking down to the auto-start.
// ---------------------------------------------------------------------------
// Oct 2026: the client now plays the LEAST COUNT call first (2.4s --
// DECLARE_CALL_MS + DECLARE_VERDICT_MS in app.js), then holds the cards
// face-up for REVEAL_HOLD_MS (4s, down from 8s: players read the long still
// table as frozen). The scorecard appears after both, so the auto-advance
// counts both.
const DECLARE_CALLOUT_MS = 2400;    // keep in sync with app.js
const ROUND_REVEAL_HOLD_MS = DECLARE_CALLOUT_MS + 4000;  // 4000 = REVEAL_HOLD_MS (public/app.js)
// 5s, was 10s (Nov 2026): "after the round ends it keeps us waiting for 10
// seconds". Start Now still skips it, for anyone at the table.
const SCORECARD_HOLD_MS = 5000;
const AUTO_NEXT_ROUND_MS = ROUND_REVEAL_HOLD_MS + SCORECARD_HOLD_MS;
// When the countdown is re-armed after something held the table between rounds
// (a rejoin request, a rewarded ad, a player leaving), it carries on from the
// round's own schedule rather than starting the whole wait again -- but never
// with less than this left, so nobody is dealt in without seeing it coming.
const REARM_MIN_MS = 3000;

// Every 4th completed round (4, 8, 12...) the client plays an interstitial as
// the NEXT round starts, so the ad overlaps the countdown/deal/reveal
// sequence instead of interrupting play. Expressed here in terms of the round
// being STARTED: round 5 follows completed round 4, and so on.
function isAdRoundNumber(roundNumber) {
  return roundNumber > 1 && (roundNumber - 1) % 4 === 0;
}
// On those rounds the turn timer is held back a few extra seconds, so the
// player who acts first isn't auto-played while an ad is still on screen.
// Everything else about the round is unchanged.
const AD_ROUND_TIMER_GRACE_MS = 6000;
// Minimum penalty-cards-in-one-go and discard-group-size that count as
// "big" enough to trigger a seat reaction (items 9/10). The client decides
// which emoji(s) each reaction type maps to and whether it's shown at the
// affected player's own seat, everyone else's seats, or both.
const PENALTY_REACTION_THRESHOLD = 6;
const BIG_DISCARD_THRESHOLD = 4;
const LOW_CARDS_THRESHOLD = 4;

// ---------------------------------------------------------------------------
// Per-socket rate limiting. Each connected socket gets its own small bucket
// per action type; going over the limit just gets rejected (same as any
// other invalid action, via the existing ack({ok:false}) error path) instead
// of processed. This is a brake pedal, not a ban -- once the window passes,
// that socket can act again normally. Limits are set generously above what
// a real human could ever hit through normal play/chat, so this should never
// trip for a legitimate player; it's here for scripted spam and stuck-key
// button-mashing, not to slow anyone down.
// ---------------------------------------------------------------------------
const RATE_LIMITS = {
  chat_message: { max: 5, windowMs: 10000 },       // 5 chat/GIF messages per 10s
  play_turn: { max: 10, windowMs: 5000 },           // 10 moves per 5s
  declare: { max: 5, windowMs: 5000 },
  request_hint: { max: 10, windowMs: 10000 },
  create_room: { max: 5, windowMs: 60000 },
  create_group: { max: 3, windowMs: 60000 },        // groups are permanent -- much tighter than rooms
  get_group: { max: 20, windowMs: 30000 },
  // Backstop against the re-watch loop ever returning in another form. A
  // legitimate client sends this only when its group list changes.
  watch_groups: { max: 20, windowMs: 10000 },
  ring_bell: { max: 6, windowMs: 60000 },
  set_name: { max: 8, windowMs: 60000 },
  start_marathon: { max: 5, windowMs: 60000 },      // starting one is rare and admin-only
  start_group_game: { max: 10, windowMs: 60000 },
  group_chat_send: { max: 5, windowMs: 10000 },     // same as in-room chat
  create_solo_room: { max: 5, windowMs: 60000 },
  join_room: { max: 10, windowMs: 60000 },
  report_player: { max: 5, windowMs: 60000 },
  // Shared by add_bot and remove_bot: a host nudging the count up and down is
  // normal, a script hammering it is not.
  add_bot: { max: 30, windowMs: 30000 },
  // One claim per approval, so anything beyond a retry or two is not a real
  // player finishing an advert.
  claim_ad_reward: { max: 6, windowMs: 60000 },
  // Asking to rejoin holds up everyone else's next round, so it's kept
  // deliberately tight -- one rejoin is allowed per game anyway.
  request_rejoin: { max: 4, windowMs: 60000 },
  im_back: { max: 10, windowMs: 10000 },
  admin_check: { max: 10, windowMs: 60000 },
  admin_link: { max: 10, windowMs: 60000 },
  track: { max: 120, windowMs: 60000 },
  tutorial_go: { max: 30, windowMs: 60000 },
  get_my_stats: { max: 10, windowMs: 30000 },
  get_player_stats: { max: 20, windowMs: 30000 },
  // Changing the max score on the round result. A player trying a few values
  // is normal; anything faster than this is not a person.
  set_max_score: { max: 12, windowMs: 20000 },
  // "I'll leave when this round ends" and "Stay" -- a person toggles it once
  // or twice a round at most.
  announce_leave: { max: 6, windowMs: 30000 },
  // Share result: one picture per press, and nobody presses it this often.
  result_card: { max: 6, windowMs: 60000 },
};
const rateBuckets = new Map(); // socket.id -> { [eventName]: number[] recent timestamps }

function isRateLimited(socket, eventName) {
  const limit = RATE_LIMITS[eventName];
  if (!limit) return false;
  const now = Date.now();
  let bucket = rateBuckets.get(socket.id);
  if (!bucket) { bucket = {}; rateBuckets.set(socket.id, bucket); }
  let hits = bucket[eventName];
  if (!hits) { hits = []; bucket[eventName] = hits; }
  while (hits.length && now - hits[0] > limit.windowMs) hits.shift(); // drop expired hits
  if (hits.length >= limit.max) return true;
  hits.push(now);
  return false;
}

// --------------------------------------------------------------------------
// Per-IP rate limiting, on top of (not instead of) the per-socket limits
// above. Per-socket limits reset the instant a socket reconnects, so they're
// closer to "friction" than "protection" against anything scripted -- this
// adds a second, IP-keyed check on just the three endpoints that actually
// matter for abuse (spinning up rooms, and filing reports), which survives
// a reconnect. Deliberately generous (25/min) so a household or office on
// one shared/NAT'd public IP never gets penalized for normal play -- this
// is aimed at a script hammering the server, not a family playing together.
// --------------------------------------------------------------------------
const IP_RATE_LIMITS = {
  create_room: { max: 25, windowMs: 60000 },
  create_solo_room: { max: 25, windowMs: 60000 },
  report_player: { max: 25, windowMs: 60000 },
};
const ipRateBuckets = new Map(); // ip -> { [eventName]: number[] recent timestamps }

function getClientIp(socket) {
  // Render (and most hosts) put the app behind a proxy, so the raw socket
  // address is the proxy's own IP, not the visitor's -- prefer the
  // forwarded-for header (first hop is the original client) when present.
  const xff = socket.handshake.headers['x-forwarded-for'];
  if (xff) return xff.split(',')[0].trim();
  return socket.handshake.address;
}

function isIpRateLimited(socket, eventName) {
  const limit = IP_RATE_LIMITS[eventName];
  if (!limit) return false;
  const ip = getClientIp(socket);
  const now = Date.now();
  let bucket = ipRateBuckets.get(ip);
  if (!bucket) { bucket = {}; ipRateBuckets.set(ip, bucket); }
  let hits = bucket[eventName];
  if (!hits) { hits = []; bucket[eventName] = hits; }
  while (hits.length && now - hits[0] > limit.windowMs) hits.shift();
  if (hits.length >= limit.max) return true;
  hits.push(now);
  return false;
}

function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
  let code;
  do {
    code = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function makePlayerId() {
  return crypto.randomUUID();
}

// ===========================================================================
// Seat session tokens (security fix, Sept 2026)
// ===========================================================================
// A playerId is an IDENTIFIER, not a credential, and it never was one -- but
// 'rejoin' was treating it as both. It accepted { roomCode, playerId } and
// checked only `room.players.has(playerId)`, so anything that knew a playerId
// could bind its own socket to that seat.
//
// That was trivially exploitable, because every client is HANDED every other
// player's playerId as a normal part of playing: getPublicState ships
// `turnOrder` (see gameLogic.js), which is the full list of ids, plus
// scores/handCounts keyed by id. So one player could read a rival's id out of
// their own socket traffic, call rejoin with it, and receive that rival's hand
// in the reply -- then keep playing as them, because every later event
// resolves identity through socketIndex.get(socket.id).
//
// The fix is to separate the two concepts. The playerId stays public and keeps
// working exactly as before for rendering, turn order and scores. Sitting back
// down in a seat now additionally requires this token, which is:
//   - 256 bits of crypto.randomBytes, so it cannot be guessed;
//   - sent ONLY to the socket that owns the seat, never in any broadcast or
//     public state (this is the property the whole fix rests on -- if a token
//     ever reaches getPublicState or broadcastRoom, the hole reopens);
//   - compared in constant time, so it cannot be probed byte-by-byte.
//
// DEPLOY NOTE: sessions created before this deploy have no token, so those
// players get "Session expired, please join again" once and rejoin normally.
// Failing closed is the only safe direction here.
// ===========================================================================
function makeSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Constant-time compare. Both values are hex of a known length, but length is
// still checked first because timingSafeEqual throws on a length mismatch
// (and that throw would itself be an oracle).
function sessionTokenMatches(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (expected.length === 0 || expected.length !== provided.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
  } catch {
    return false;
  }
}

// Returns the seat's token, minting one if this player predates the change.
// Called on every path that hands a playerId back to its owner, so a returning
// player always leaves with a usable token.
function ensureSessionToken(player) {
  if (!player.sessionToken) player.sessionToken = makeSessionToken();
  return player.sessionToken;
}

// ===========================================================================
// Permanent groups (rebuilt Sept 2026 -- see group-spec.md)
// ===========================================================================
// A "group" is a named, permanent table -- Family, Cousins, Office. Unlike an
// ad-hoc room it outlives every game, carries a members list and a monthly
// marathon, and is joined by a code that never changes.
//
// Split of responsibilities, kept from the first version because it's what
// makes this cheap:
//   - The GROUP is a Firestore document: name, members, marathon, champions.
//   - The live ROOM stays ephemeral and in server memory, discarded when
//     everyone leaves. It is simply BOUND to a group (room.groupCode).
//   - Presence and the "at the table" set are ALSO in memory. They describe
//     right now, so persisting them would only create stale state to clean
//     up after a restart.
//
// Codes vs room codes -- how the two never collide:
//   Ad-hoc rooms use 4 letters, groups use 5. Length alone disambiguates, so
//   both share the same `rooms` map and the same join_room handler with no
//   special-casing, and one input box accepts either without the person
//   typing needing to know which kind of code they were given.
// ===========================================================================
const GROUP_NAME_MAX = 30;
const GROUP_CODE_LEN = 5;
// I and O are omitted deliberately: these codes get read out down a phone,
// and "is that a one or an I" is the commonest way a shared code fails.
const GROUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const GROUP_CODE_RE = /^[A-Z]{5}$/;

function makeGroupCode() {
  let out = '';
  for (let i = 0; i < GROUP_CODE_LEN; i++) {
    out += GROUP_CODE_ALPHABET[Math.floor(Math.random() * GROUP_CODE_ALPHABET.length)];
  }
  return out;
}

function looksLikeGroupCode(key) {
  return typeof key === 'string' && GROUP_CODE_RE.test(key);
}

// ---------------------------------------------------------------------------
// Date keys, in INDIA time, not UTC.
//
// The daily board runs on calendar days read by people in IST. On a UTC
// boundary the day would roll over at 5:30am IST, so a late-night game would
// land on tomorrow's board -- exactly the sort of thing that causes an
// argument when there's a standing riding on it.
//
// The marathon no longer needs a month key: it runs for a fixed number of
// days from whenever the admin starts it (see MARATHON_DAY_OPTIONS), so its
// boundaries are absolute timestamps and carry no timezone question at all.
// ---------------------------------------------------------------------------
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
function istKey(ts, len) {
  return new Date((ts || Date.now()) + IST_OFFSET_MS).toISOString().slice(0, len);
}
function istDayKey(ts) { return istKey(ts, 10); }   // YYYY-MM-DD

// ---------------------------------------------------------------------------
// Group document reads, with a short in-memory cache.
//
// Every broadcastGroup() reads this document, and broadcasts fire on presence
// changes, the bell, table expiry and every round start. On Firestore's free
// tier that is 50,000 reads a day shared across the whole app -- and a
// re-watch loop in an earlier version exhausted it outright, which surfaces
// as "8 RESOURCE_EXHAUSTED: Quota exceeded" and takes every group, stat and
// leaderboard down with it until the quota resets.
//
// A few seconds of staleness costs nothing here: the parts of the group
// screen that must be live -- who's online, who's at the table, who's playing
// -- are all held in memory and never came from this document anyway. What IS
// in the document (standings, members, recent games) only changes when a game
// finishes or an admin acts, and both of those invalidate the entry
// explicitly, so nothing waits out the TTL to appear.
// ---------------------------------------------------------------------------
const GROUP_CACHE_TTL_MS = 20 * 1000;
const groupCache = new Map(); // code -> { data, at }

function invalidateGroupCache(code) {
  if (code) groupCache.delete(code);
}

async function readGroup(code, opts) {
  if (!db || !looksLikeGroupCode(code)) return null;
  const fresh = !!(opts && opts.fresh);
  const hit = groupCache.get(code);
  if (!fresh && hit && (Date.now() - hit.at) < GROUP_CACHE_TTL_MS) return hit.data;
  const doc = await db.collection('groups').doc(code).get();
  const data = doc.exists ? doc.data() : null;
  // Cached by reference. Every caller treats this as read-only; anything
  // needing to MUTATE a group goes through a transaction with its own
  // tx.get(), never through here.
  groupCache.set(code, { data, at: Date.now() });
  return data;
}

// Builds the in-memory room for a group that doesn't currently have one --
// the first person to start a game since the last one ended. Returns null for
// an unknown code so join_room falls through to its normal "not found" error.
//
// hostPlayerId is left null: nobody is seated yet. join_room's lobby path
// promotes whoever arrives first.
// Two people opening the same group at the same moment both found no room,
// both read the group, and each made a room -- the second replacing the first
// in `rooms`, so the first person sat in a room nobody else could reach (and
// on their next reconnect was sent back to join again). One room per group:
// a second caller waits for the first one's room. (Nov 2026)
const groupRoomsOpening = new Map();   // code -> Promise<room|null>
function createRoomForGroup(code) {
  if (rooms.has(code)) return Promise.resolve(rooms.get(code));
  if (groupRoomsOpening.has(code)) return groupRoomsOpening.get(code);
  const opening = openGroupRoom(code).finally(() => groupRoomsOpening.delete(code));
  groupRoomsOpening.set(code, opening);
  return opening;
}
async function openGroupRoom(code) {
  const group = await readGroup(code);
  if (!group) return null;
  if (rooms.has(code)) return rooms.get(code);
  const room = {
    code,
    groupCode: code,
    groupName: group.name || code,
    groupAdminUid: group.adminUid || null,
    hostPlayerId: null,
    players: new Map(),
    order: [],
    phase: 'lobby',
    game: null,
    turnTimer: null,
    turnDeadline: null,
    autoNextTimer: null,
    autoNextRoundAt: null,
    dealTimer: null,
    revealTimer: null,
    chatHistory: [],
    statsRecorded: false,
    pendingJoins: new Map(),
    // Which tier new bots are drawn from. Host-settable in the lobby.
    botDifficulty: DEFAULT_BOT_DIFFICULTY,
    allHumansDisconnectedAt: null,
    mode: 'group',
  };
  rooms.set(code, room);
  return room;
}

// ---------------------------------------------------------------------------
// Presence -- who is looking at a group right now.
//
// Deliberately in memory and socket-scoped. A client tells us which groups it
// cares about (watch_groups); we keep a socket SET per member, so the same
// person on two devices counts once and only drops off when the last one
// goes.
// ---------------------------------------------------------------------------
const groupPresence = new Map(); // code -> Map(uid -> { name, sockets:Set })

// What each socket is currently watching, so watch_groups can act on the
// DIFFERENCE instead of tearing presence down and rebuilding it wholesale.
// The old handler removed the socket from every group and re-added it on
// every call, which made an identical repeat call look like a presence change
// in every group -- and each of those "changes" broadcast a group_update,
// costing a Firestore read, to every member. Combined with the client
// re-watching on receipt of a group_update, that was an amplifying loop.
const socketWatchedGroups = new Map(); // socket.id -> Set(codes)

// Returns true when this socket was NOT already present, i.e. something
// actually changed and a broadcast is warranted.
function addPresence(code, uid, name, socketId) {
  if (!code || !uid) return false;
  if (!groupPresence.has(code)) groupPresence.set(code, new Map());
  const members = groupPresence.get(code);
  const entry = members.get(uid) || { name, sockets: new Set() };
  const had = entry.sockets.has(socketId);
  entry.name = name || entry.name;
  entry.sockets.add(socketId);
  members.set(uid, entry);
  return !had;
}

// Drops one socket from ONE group. Returns whether anything changed.
function removePresenceFromGroup(code, socketId) {
  const members = groupPresence.get(code);
  if (!members) return false;
  let changed = false;
  for (const [uid, entry] of members) {
    if (!entry.sockets.delete(socketId)) continue;
    changed = true;
    if (entry.sockets.size === 0) members.delete(uid);
  }
  if (members.size === 0) groupPresence.delete(code);
  return changed;
}

// Returns the group codes whose presence actually changed, so the caller only
// re-broadcasts where something moved.
function removePresenceForSocket(socketId) {
  socketWatchedGroups.delete(socketId);
  const touched = [];
  for (const [code, members] of groupPresence) {
    for (const [uid, entry] of members) {
      if (!entry.sockets.delete(socketId)) continue;
      if (entry.sockets.size === 0) members.delete(uid);
      touched.push(code);
    }
    if (members.size === 0) groupPresence.delete(code);
  }
  return [...new Set(touched)];
}

function onlineMembers(code) {
  return groupPresence.get(code) || new Map();
}

// ---------------------------------------------------------------------------
// The bell -- "I want to play".
//
// The mechanic the whole group design rests on: it separates WANTING to play
// from BEING in a game, so people don't have to be online at the same moment
// to arrange something. C raises a hand and walks away; D sees it five
// minutes later and joins.
// ---------------------------------------------------------------------------
const TABLE_EXPIRY_MS = 10 * 60 * 1000;
const BELL_COOLDOWN_MS = 10 * 60 * 1000;
const groupTables = new Map(); // code -> { seats:[{uid,name,at}], lastBellAt, timer }

function getTable(code) {
  return groupTables.get(code) || null;
}

function clearTable(code) {
  const t = groupTables.get(code);
  if (t && t.timer) clearTimeout(t.timer);
  groupTables.delete(code);
}

// Expiry is refreshed whenever ANYONE joins the table -- otherwise C raises a
// hand, D arrives at minute nine, and C drops off at minute ten just as they
// were about to start.
function scheduleTableExpiry(code, onExpire) {
  const t = groupTables.get(code);
  if (!t) return;
  if (t.timer) clearTimeout(t.timer);
  t.timer = setTimeout(() => {
    clearTable(code);
    if (onExpire) onExpire(code);
  }, TABLE_EXPIRY_MS);
}

// Returns { seated, rang }. `rang` is false when the cooldown swallowed the
// ping -- the person still takes their seat, it just doesn't re-notify.
//
// The cooldown is per GROUP, not per person: four members each tapping once
// would otherwise fire four pings in a minute, which is how a family mutes
// the app and the feature dies.
function raiseHand(code, uid, name, onExpire) {
  if (!code || !uid) return { seated: false, rang: false };
  let t = groupTables.get(code);
  if (!t) {
    t = { seats: [], lastBellAt: 0, timer: null };
    groupTables.set(code, t);
  }
  const already = t.seats.some((s) => s.uid === uid);
  if (!already) t.seats.push({ uid, name, at: Date.now() });
  scheduleTableExpiry(code, onExpire);

  const now = Date.now();
  const rang = !already && (now - t.lastBellAt > BELL_COOLDOWN_MS);
  if (rang) t.lastBellAt = now;
  return { seated: true, rang };
}

function standDown(code, uid, onExpire) {
  const t = groupTables.get(code);
  if (!t) return;
  t.seats = t.seats.filter((s) => s.uid !== uid);
  if (t.seats.length === 0) clearTable(code);
  else scheduleTableExpiry(code, onExpire);
}

// The host is whoever raised their hand FIRST -- they called the game, so
// they get Start Game and the max-score selector once a second person joins.
function tableHostUid(code) {
  const t = groupTables.get(code);
  return t && t.seats.length ? t.seats[0].uid : null;
}

// ---------------------------------------------------------------------------
// Marathon scoring.
//
//   "One point for every player you finish ahead of, plus one for turning up."
//
// A 6-player game pays the winner 6 and last place 1; a 2-player game pays 2
// and 1. That one rule does three jobs: bigger tables are worth more, so
// grinding quick two-player games is a WORSE use of an evening than one real
// six-player game; everyone who plays scores something, so nobody drops out
// of the race by week two; and no anti-farming rules are needed anywhere.
//
// Ties share the better score. With a crown riding on the month, two people
// on identical totals must not be separated by whatever order a map happened
// to iterate in.
// ---------------------------------------------------------------------------
function marathonPoints(finalScores) {
  const entries = Object.entries(finalScores || {});
  const n = entries.length;
  if (!n) return {};
  // Lower total is better in Least Count.
  const sorted = entries.slice().sort((a, b) => a[1] - b[1]);
  const out = {};
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1][1] === sorted[i][1]) j++;
    const points = n - i; // every player in a tied block takes the best position
    for (let k = i; k <= j; k++) out[sorted[k][0]] = points;
    i = j + 1;
  }
  return out;
}

// Shapes a points map into the sorted list the client renders.
function pointsToList(points, members) {
  return Object.entries(points || {})
    .map(([uid, pts]) => ({
      uid,
      name: (members && members[uid] && members[uid].name) || 'Player',
      points: pts,
    }))
    .sort((a, b) => (b.points - a.points) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Marathon lifecycle -- STARTED BY THE ADMIN, runs a fixed number of days.
//
// This replaced an automatic calendar-month marathon, for two reasons. A
// month that begins on the 1st whether or not the group is ready means most
// groups meet the feature halfway through and already behind; and "ends on
// the 31st" is a rule you have to be told, whereas "6 days left" is a fact
// you can read off the screen. Someone deciding to start it is also what
// makes it an event rather than a leaderboard that was always quietly
// running in the background.
//
// Lengths are fixed choices rather than free entry. A predictable end date is
// the whole point: free text invites someone typing 365, and a marathon that
// never ends is just a leaderboard decided in week two -- exactly what this
// exists to prevent.
// ---------------------------------------------------------------------------
const MARATHON_DAY_OPTIONS = [7, 14, 30];
const DAY_MS = 24 * 60 * 60 * 1000;

function marathonRunning(m, now) {
  return !!(m && m.active && m.endsAt && (now || Date.now()) < m.endsAt);
}
function marathonExpired(m, now) {
  return !!(m && m.active && m.endsAt && (now || Date.now()) >= m.endsAt);
}

// Archives a finished marathon into the champions list and hands back a
// cleared one.
//
// Called LAZILY -- from the next finished game, and from start_marathon --
// rather than from a scheduled job, which would need somewhere reliable to
// run and would wake up for groups that stopped playing months ago. A dormant
// group simply archives whenever it next does something. The visible
// consequence is that an expired marathon keeps showing its final standings
// until then, which is the right thing to show anyway.
//
// The champions list survives the wipe; the detailed table does not. It's the
// only thing giving a group long-term memory -- without it, a family that has
// played all year has nothing to show for it.
function closeMarathon(marathon, champions, members) {
  const out = (champions || []).slice();
  const finished = pointsToList(marathon && marathon.points, members);
  if (finished.length) {
    const champ = finished[0];
    out.push({
      endedAt: new Date((marathon && marathon.endsAt) || Date.now()).toISOString(),
      days: (marathon && marathon.days) || null,
      uid: champ.uid,
      name: champ.name,
      points: champ.points,
    });
  }
  return { champions: out, marathon: { active: false, points: {} } };
}

// ---------------------------------------------------------------------------
// Group chat -- in memory, last 30 minutes only.
//
// Deliberately NOT in Firestore. The free tier allows 20,000 writes a day and
// a chatty group would spend them on messages nobody will ever read twice.
// Half an hour is long enough to arrange a game, which is the only thing this
// chat is for; nobody scrolls up to see what was said this morning.
//
// Be clear about the consequences: a server restart drops every message, and
// messages live in one process only. Both are fine for "are we playing
// tonight?" and would be unacceptable for anything worth keeping.
// ---------------------------------------------------------------------------
const GROUP_CHAT_TTL_MS = 30 * 60 * 1000;
const GROUP_CHAT_MAX = 80;
const groupChats = new Map(); // code -> [{ id, uid, name, text, at }]

// Pruned on read rather than on a timer. A timer per group would hold a
// dormant group's messages in the event loop for no reason, and the only
// moments anyone can observe the list are reads.
function groupChatHistory(code) {
  const list = groupChats.get(code);
  if (!list) return [];
  const cutoff = Date.now() - GROUP_CHAT_TTL_MS;
  const kept = list.filter((m) => m.at >= cutoff);
  if (kept.length) groupChats.set(code, kept);
  else groupChats.delete(code);
  return kept;
}

function addGroupChat(code, msg) {
  const kept = groupChatHistory(code);
  kept.push(msg);
  groupChats.set(code, kept.slice(-GROUP_CHAT_MAX));
}

// ---------------------------------------------------------------------------
// Records a finished group game: marathon points, the daily board, the
// members list, and the recent-games strip -- all in ONE document write.
//
// It also handles month rollover. Rather than a scheduled job (which would
// need somewhere reliable to run and would fire for dormant groups), the
// rollover happens lazily: whenever a game lands and the stored month is no
// longer the current IST month, the previous month is archived to the
// champions list and the table resets. A group that doesn't play for two
// months simply archives on its next game.
// ---------------------------------------------------------------------------
async function recordGroupGame(room) {
  if (!db || !room.groupCode || !room.game) return;
  const ref = db.collection('groups').doc(room.groupCode);
  const now = Date.now();
  const dayKey = istDayKey(now);

  // Snapshot before the transaction -- the room can change under us while a
  // transaction retries.
  const finalScores = {};
  const names = {};
  for (const pid of room.game.playerIds) {
    const p = room.players.get(pid);
    if (!p || p.isBot || !p.firebaseUid) continue; // bots never score
    finalScores[p.firebaseUid] = Number(room.game.scores[pid]) || 0;
    // The REAL name, not whatever they renamed themselves to for a laugh. A
    // month of joke names would leave the marathon standings unreadable by the
    // time the crown is awarded.
    names[p.firebaseUid] = p.profileName || p.name;
  }
  const uids = Object.keys(finalScores);
  if (uids.length < 2) return; // a solo table isn't a game worth scoring

  const earned = marathonPoints(finalScores);
  const winnerUid = Object.keys(earned).reduce(
    (best, uid) => (best === null || earned[uid] > earned[best] ? uid : best), null);

  try {
    await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return; // group deleted mid-game
      const data = doc.data() || {};

      const members = data.members || {};
      for (const uid of uids) {
        const prev = members[uid] || { games: 0 };
        members[uid] = {
          name: names[uid],            // refreshed so the list follows a rename
          games: (prev.games || 0) + 1,
          lastPlayedAt: new Date(now).toISOString(),
        };
      }

      // ---- marathon ----
      // Points only count while a marathon is actually RUNNING. Between
      // marathons games still land on the daily board, so a group is never
      // dead in the gaps -- there's simply no crown riding on them.
      //
      // The prize is the crown and the champions-list entry, nothing else.
      // The ad-free month that used to sit here is gone: it removed the
      // group's heaviest player -- by definition the winner -- from ad
      // revenue for a month, which is a promotion aimed squarely at the
      // person you least want to stop earning from.
      let marathon = data.marathon || { active: false, points: {} };
      let champions = (data.champions || []).slice();
      if (marathonExpired(marathon, now)) {
        const closed = closeMarathon(marathon, champions, members);
        champions = closed.champions;
        marathon = closed.marathon;
      }
      if (marathonRunning(marathon, now)) {
        for (const uid of uids) {
          marathon.points[uid] = (marathon.points[uid] || 0) + earned[uid];
        }
      }

      // ---- daily board ----
      let daily = data.daily || { day: dayKey, points: {} };
      if (daily.day !== dayKey) daily = { day: dayKey, points: {} };
      for (const uid of uids) {
        daily.points[uid] = (daily.points[uid] || 0) + earned[uid];
      }

      // ---- recent games strip ----
      const recent = (data.recent || []).slice();
      recent.unshift({
        at: new Date(now).toISOString(),
        winnerUid,
        winnerName: winnerUid ? names[winnerUid] : null,
        players: uids.length,
      });

      tx.set(ref, {
        members,
        marathon,
        daily,
        recent: recent.slice(0, 5),
        champions,
        lastPlayedAt: new Date(now).toISOString(),
      }, { merge: true });
    });
    // New standings, members and recent-games row must be visible on the
    // group screen straight away, not after the cache TTL.
    invalidateGroupCache(room.groupCode);
  } catch (e) {
    // A leaderboard write must never break the end of a game.
    console.error(`[Groups] recordGroupGame failed for ${room.groupCode}:`, e.message);
  }
}


// ---------------------------------------------------------------------------
// The group screen's entire state, assembled from three sources:
//   - Firestore  : name, members, marathon, daily, recent, champions
//   - `rooms`    : who is actually PLAYING right now
//   - memory     : who is online, and who has raised a hand
//
// Only the first of those is persisted. Presence and the table describe this
// moment, so keeping them in memory means there's no stale state to reconcile
// after a restart.
// ---------------------------------------------------------------------------
async function groupPayload(code, viewerUid) {
  const group = await readGroup(code);
  if (!group) return null;

  const stored = group.members || {};
  const online = onlineMembers(code);                  // uid -> {name, sockets}
  const table = getTable(code);
  const seatedUids = new Set((table ? table.seats : []).map((s) => s.uid));
  const hostUid = tableHostUid(code);

  // Who's mid-game right now, by uid.
  const room = rooms.get(code);
  const playingUids = new Set();
  if (room && room.game && !room.game.gameOver) {
    for (const pid of room.order) {
      const p = room.players.get(pid);
      if (p && !p.isBot && p.firebaseUid && p.connected) playingUids.add(p.firebaseUid);
    }
  }

  // Anyone sitting in the group's ROOM, whether or not cards have been dealt.
  // This is separate from playingUids on purpose: the room exists as a lobby
  // before any game starts, and reporting only "a game is in progress" is
  // what stranded the host alone -- everyone else's screen had no way to know
  // there was a table to walk into, so nobody could join and the host could
  // never reach the two-player minimum.
  const inRoom = [];
  if (room) {
    for (const pid of room.order) {
      const p = room.players.get(pid);
      if (p && !p.isBot && p.connected) inRoom.push({ uid: p.firebaseUid || null, name: p.name });
    }
  }

  // A member is anyone who's finished a game here, plus anyone present now --
  // so somebody who joins and raises a hand appears immediately rather than
  // only after their first completed game.
  const uids = new Set([...Object.keys(stored), ...online.keys(), ...seatedUids]);
  const members = [...uids].map((uid) => {
    const s = stored[uid] || {};
    const status = playingUids.has(uid) ? 'playing'
      : seatedUids.has(uid) ? 'table'
      : online.has(uid) ? 'online'
      : 'away';
    return {
      uid,
      name: s.name || (online.get(uid) && online.get(uid).name) ||
            ((table ? table.seats : []).find((x) => x.uid === uid) || {}).name || 'Player',
      status,
      isHost: uid === hostUid,
      games: s.games || 0,
      lastPlayedAt: s.lastPlayedAt || null,
    };
  });
  // Actionable people first: playing, at the table, online, then by recency.
  const rank = { playing: 0, table: 1, online: 2, away: 3 };
  members.sort((a, b) =>
    (rank[a.status] - rank[b.status]) ||
    ((b.lastPlayedAt || '') > (a.lastPlayedAt || '') ? 1 : -1));

  const dayKey = istDayKey();
  const daily = group.daily || {};

  // Marathon display state. An EXPIRED marathon still shows its final
  // standings and its winner -- the archive write happens on the next
  // finished game or when the admin starts the next one, because this is a
  // read path called on every broadcast and must never write.
  const m = group.marathon || {};
  const mRunning = marathonRunning(m);
  const mEnded = marathonExpired(m);
  const mStandings = (mRunning || mEnded) ? pointsToList(m.points, stored) : [];

  return {
    code,
    name: group.name || code,
    isAdmin: !!viewerUid && group.adminUid === viewerUid,
    members,
    atTable: (table ? table.seats : []).map((s) => ({ uid: s.uid, name: s.name })),
    hostUid,
    // Cooldown state so the client can show the bell as unavailable rather
    // than letting someone tap it and silently do nothing.
    bellReadyAt: table ? (table.lastBellAt + BELL_COOLDOWN_MS) : 0,
    gameInProgress: playingUids.size > 0,
    // The room is open (lobby or mid-game). The client uses this to offer
    // "Join the table" to everyone, which is the safety net if the
    // group_game_starting push is missed -- and the difference between a
    // joinable table and a deadlock.
    roomLive: inRoom.length > 0,
    inRoom,
    recent: group.recent || [],
    champions: group.champions || [],
    marathon: {
      running: mRunning,
      ended: mEnded,
      days: m.days || null,
      startedAt: m.startedAt || null,
      endsAt: m.endsAt || null,
      // Sent as a duration rather than a timestamp so a phone with a wrong
      // clock still counts down correctly.
      msLeft: mRunning ? Math.max(0, m.endsAt - Date.now()) : 0,
      standings: mStandings,
      winnerName: mEnded && mStandings.length ? mStandings[0].name : null,
      options: MARATHON_DAY_OPTIONS,
    },
    daily: {
      day: dayKey,
      // A stale day is reported as empty rather than as yesterday's table.
      standings: daily.day === dayKey ? pointsToList(daily.points, stored) : [],
    },
    chat: groupChatHistory(code),
  };
}

// Pushes fresh group state to everyone watching it. Called whenever presence,
// the table, or the group document changes.
async function broadcastGroup(code) {
  if (!looksLikeGroupCode(code)) return;
  try {
    const payload = await groupPayload(code, null);
    if (payload) io.to(`g:${code}`).emit('group_update', { group: payload });
  } catch (e) {
    console.error(`[Groups] broadcast failed for ${code}:`, e.message);
  }
}

// Who, if anyone, the table is currently held up for. Returns null when it is
// not waiting, so the client can treat it as a simple presence check.
function awaitingSeatInfo(room) {
  if (!room || !room.awaitingAdGrant || !room.awaitingAdGrant.size) return null;
  const now = Date.now();
  for (const [pid, g] of room.awaitingAdGrant) {
    if (now > g.expiresAt) continue;
    // A rejoiner is already in room.players; a mid-game joiner is NOT -- they
    // are only seated when the ad is claimed, so until then their name exists
    // only on the stored request. Checking players alone made every join wait
    // read "A player is taking their seat", which tells nobody anything.
    const p = room.players.get(pid);
    const name = (p && p.name) || (g.payload && g.payload.name) || 'A player';
    return { playerId: pid, name, kind: g.kind };
  }
  return null;
}

// The same idea for a rejoin request the host has not answered yet. The
// countdown stops for it (see request_rejoin), and only the host was ever told
// why -- everyone else saw the countdown vanish and a Start Now that did
// nothing. Named, so their screens can say who the table is waiting on.
function awaitingRejoinInfo(room) {
  if (!room || !room.pendingRejoins || !room.pendingRejoins.size) return null;
  const [playerId, r] = room.pendingRejoins.entries().next().value;
  return { playerId, name: (r && r.name) || 'A player' };
}

function publicRoomInfo(room) {
  return {
    roomCode: room.code,
    hostPlayerId: room.hostPlayerId,
    phase: room.phase,
    // Set only for rooms bound to a persistent group (see the groups section
    // above). null for ordinary one-off rooms, which is what the client keys
    // off to decide whether to show the group name and leaderboard.
    groupCode: room.groupCode || null,
    groupName: room.groupName || null,
    // Shown on the lobby bots row and used to label the table. Clients render
    // this, so it travels with every room broadcast rather than being inferred.
    botDifficulty: cleanBotDifficulty(room.botDifficulty),
    // Somebody the host has already approved is part-way through a rewarded ad,
    // so the next round cannot start yet (startNextRound / next_round both
    // refuse while a grant is pending). Broadcast to EVERY client, not just the
    // one watching the ad: without it the Start button stayed enabled for
    // everyone else, they tapped it, the server refused -- and the client had
    // already dismissed the scorecard, leaving them on a dead game screen.
    // Named rather than a bare boolean so the wait can say who it is waiting on.
    awaitingSeat: awaitingSeatInfo(room),
    awaitingRejoin: awaitingRejoinInfo(room),
    // A solo game paused because its person missed three turns in a row:
    // their screen shows "Continue" (see handleTurnTimeout).
    idlePaused: !!room.idlePause,
    players: room.order.map((pid) => ({
      playerId: pid,
      name: room.players.get(pid).name,
      connected: room.players.get(pid).connected,
      isBot: !!room.players.get(pid).isBot,
      // Missed three turns in a row: a bot is playing the seat until they tap
      // "I'm back" (their screen) -- "bot playing" on the chair for everyone.
      away: !!room.players.get(pid).botMode,
      // The one-liner that carries the character, since the name is generic.
      // Null for humans.
      trait: room.players.get(pid).trait || null,
      // Rating (Nov 2026): null until it has loaded, and for anyone without
      // an account. A bot always has its fixed one.
      rating: room.players.get(pid).isBot ? botRatingOf(room.players.get(pid))
        : (room.players.get(pid).ratingUid ? room.players.get(pid).rating : null),
      ratedGames: room.players.get(pid).ratingUid ? room.players.get(pid).ratedGames : null,
    })),
    // The rating changes of the current game once they are worked out (at
    // game over, or earlier when no person is left in it), so a player who
    // reconnects still sees them. Cleared when the next game is dealt.
    ratingUpdate: room.lastRatingUpdate || null,
  };
}

// Picks who should become the new host when the current one leaves/disconnects
// (excludePlayerId). Prefers someone actually still in the fight (connected,
// human, not eliminated/quit) over an eliminated player who's just sitting in
// the room post-elimination -- an eliminated host closing their tab shouldn't
// hand hosting to some other eliminated spectator instead of an active player.
// Falls back progressively (any connected human, then anyone at all) so a
// host handoff never simply fails.
// ---------------------------------------------------------------------------
// Seat reuse on re-join (Sept 2026 -- fixes "I appear three times").
//
// join_room used to mint a brand-new playerId on every single join, while
// disconnect deliberately KEEPS the old seat (marked offline) so a page
// refresh can reconnect to it. For a throwaway room that's invisible, because
// the room dies with the session. For a permanent group you open on Monday,
// Tuesday and Wednesday, it means three of you sitting at the table.
//
// Worse, it broke hosting: the first person in becomes host, and when they
// closed the page pickNextHost() found nobody else connected and left
// hostPlayerId pointing at that now-offline seat. Coming back created a NEW
// player, and the "promote the joiner" rule only fires when the room has no
// host at all -- so the room stayed owned by a ghost, and every host-gated
// control (Start Game, max score) silently vanished for everyone.
//
// Matching on Firebase uid is what makes this reliable: it's stable per
// device even for anonymous players. Name is only used as a fallback for the
// rare case where there's no uid at all, and then only to reclaim a seat
// that's already disconnected -- never to take one from someone active.
// ---------------------------------------------------------------------------
function findExistingSeat(room, firebaseUid, cleanName) {
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (!p || p.isBot) continue;
    // Same account/device: take the seat over even if it still looks
    // connected -- that's the "opened it in a second tab" case, and one
    // person should occupy one chair.
    if (firebaseUid && p.firebaseUid === firebaseUid) return pid;
  }
  // REMOVED Sept 2026 (security). This used to be here:
  //
  //   if (!firebaseUid) {
  //     for (const pid of room.order) {
  //       const p = room.players.get(pid);
  //       if (p && !p.isBot && !p.connected && p.name === cleanName) return pid;
  //     }
  //   }
  //
  // It was a second seat-takeover path, and an easier one than the rejoin hole
  // because it needed no account at all. Send join_room with a victim's display
  // name and NO firebaseIdToken, and if their seat showed !connected you were
  // handed it -- socketIndex binding, hand included via the broadcastGameState
  // on that path. Display names are visible to the whole table, and a phone
  // that backgrounds or blips wifi reads as !connected constantly, so catching
  // a victim disconnected is not a hard window to hit.
  //
  // It existed so a guest with no Firebase account could reclaim a seat after a
  // reconnect. That case is now covered properly by the seat session token
  // (see makeSessionToken), which the client replays through 'rejoin' -- and
  // unlike a display name, a token actually proves ownership. Anonymous
  // Firebase accounts are also created automatically for every player, so the
  // uid match above already handles real clients; this branch was reachable
  // mainly by callers who omitted the token on purpose.
  //
  // Worst case for a legitimate guest who has lost both their token and their
  // uid: they join as a new player instead of silently inheriting a seat. That
  // is the correct failure direction.
  return null;
}

// Ensures hostPlayerId points at somebody who can actually act. Called
// whenever the room's membership changes, so a host who left can never
// strand the controls again.
function repairHost(room) {
  const current = room.players.get(room.hostPlayerId);
  if (current && current.connected && !current.isBot) return;
  const next = pickNextHost(room, null);
  if (next) room.hostPlayerId = next;
}

function pickNextHost(room, excludePlayerId) {
  const eliminated = room.game ? room.game.eliminated : null;
  const quit = room.game ? room.game.quit : null;
  const isActive = (id) => {
    const pl = room.players.get(id);
    if (!pl || pl.isBot || !pl.connected) return false;
    if (eliminated && eliminated.has(id)) return false;
    if (quit && quit.has(id)) return false;
    return true;
  };
  const isConnectedHuman = (id) => {
    const pl = room.players.get(id);
    return !!(pl && pl.connected && !pl.isBot);
  };
  // Last-resort fallback must still never be a bot -- if every human has
  // disconnected (e.g. the sole human in a solo-bots room), host is left
  // pointing at whichever human it already was (via the null return below,
  // which both call sites treat as "leave hostPlayerId unchanged") so it's
  // instantly valid again the moment that human reconnects, instead of
  // getting stuck assigned to a bot that never takes an action to hand it
  // off again.
  const isHuman = (id) => {
    const pl = room.players.get(id);
    return !!(pl && !pl.isBot);
  };
  const candidates = room.order.filter((id) => id !== excludePlayerId);
  return candidates.find(isActive) || candidates.find(isConnectedHuman) || candidates.find(isHuman) || null;
}

function broadcastRoom(room) {
  primeRatings(room);
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (p.connected && p.socketId) {
      io.to(p.socketId).emit('room_update', publicRoomInfo(room));
    }
  }
}

// Pushes the CURRENT full list of pending mid-game join requests to the
// host only -- sent as a complete list (not a diff) every time it changes,
// so a host who's mid-round and only glances at the banner occasionally
// always sees an accurate, current picture rather than needing to track a
// stream of individual add/remove events.
function notifyHostOfJoinRequest(room) {
  const host = room.players.get(room.hostPlayerId);
  if (!host || !host.connected || !host.socketId || !room.pendingJoins) return;
  const pending = Array.from(room.pendingJoins.entries()).map(([playerId, r]) => ({ playerId, name: r.name }));
  io.to(host.socketId).emit('join_requests', { pending });
}

// Shared by both the hard 2-minute timeout and an explicit host Ignore --
// in both cases the requester is told the same thing and sent back to the
// landing screen, and the pending record + its timer are cleaned up.
function denyJoinRequest(room, playerId, reason) {
  if (!room.pendingJoins || !room.pendingJoins.has(playerId)) return;
  const entry = room.pendingJoins.get(playerId);
  clearTimeout(entry.timer);
  room.pendingJoins.delete(playerId);
  socketIndex.delete(entry.socketId);
  io.to(entry.socketId).emit('join_denied', { reason });
  notifyHostOfJoinRequest(room);
}

// ---------------------------------------------------------------------------
// Rejoin after elimination
//
// An eliminated player is offered one way back in. THEY ask, the HOST decides,
// and they return on the highest score among players still in the game (see
// rejoinEliminated in gameLogic.js). One rejoin per player per game.
//
// Two rules make this more than a socket event:
//
//   * The next round must not start while a request is unresolved -- otherwise
//     the host is answering about a game that has already moved on, and the
//     rejoiner would return a round late at a score that is no longer right.
//     scheduleAutoNextRound() and startNextRound() both refuse to run while
//     anything is pending.
//
//   * ...but not forever. A host who puts their phone down would otherwise
//     freeze the table for everyone with no way out. After 30 seconds an
//     unanswered request resolves itself as a decline and play continues.
// ---------------------------------------------------------------------------
// Was 30 seconds, and that is very likely why a host reported approving a
// rejoin that never happened: the request auto-denied, her banner vanished,
// and her tap landed on "That request is no longer waiting."
//
// Nothing was waiting on that clock. A pending request already freezes the
// table -- startNextRound() returns early on rejoinRequestsPending() -- so the
// short limit bought no one anything. Two minutes is long enough for a host
// who is mid-conversation, and the request still cannot outlive the game.
const REJOIN_DECISION_MS = 120000;

// ===========================================================================
// Rewarded-ad entry (Sept 2026)
// ===========================================================================
// Two ways into a game that is already running, both granted by the host:
//   'rejoin'  an eliminated player coming back
//   'join'    someone who was not in the game at all
//
// The host's approval no longer seats the player directly. It records an entry
// here and asks that ONE player to watch a rewarded ad; claim_ad_reward then
// does the seating.
//
// ORDER MATTERS AND IS NOT NEGOTIABLE. The ad fires only AFTER approval.
// Google's rewarded-ad policy requires that a promised reward is actually
// delivered once the video completes -- so an ad shown before the host decides
// would breach it every time the host said no. That is grounds for limiting the
// AdMob account, which is currently this app's only revenue.
//
// Entries are short-lived. An approval nobody acts on must not hold the table
// up, so it expires and the room carries on without them.
// ===========================================================================
// Overridable so the expiry path can actually be tested -- waiting a real
// minute per assertion is why this branch went unverified in the first place.
const AD_GRANT_TTL_MS = Number(process.env.AD_GRANT_TTL_MS) || 60 * 1000;

function adGrants(room) {
  if (!room.awaitingAdGrant) room.awaitingAdGrant = new Map();
  return room.awaitingAdGrant;
}

function recordAdGrant(room, playerId, kind, payload) {
  const now = Date.now();
  // Its OWN timer, not just a timestamp. expireAdGrants() used to run only
  // when something else happened to call it -- the minute sweeper, or a
  // decision that needed to know. If the table went quiet (which is exactly
  // what happens when everyone is waiting on this one player), nothing called
  // it, so an abandoned grant did not expire after 60 seconds; it expired
  // whenever the room was next touched, and the player waited that whole time
  // as a spectator. A test with the TTL turned down to 3 seconds showed them
  // still unseated afterwards.
  const prev = adGrants(room).get(playerId);
  if (prev && prev.timer) clearTimeout(prev.timer);
  adGrants(room).set(playerId, {
    kind,
    payload: payload || null,
    approvedAt: now,
    expiresAt: now + AD_GRANT_TTL_MS,
    timer: setTimeout(() => expireAdGrants(room), AD_GRANT_TTL_MS + 50),
  });
}

function takeAdGrant(room, playerId, kind) {
  const g = adGrants(room).get(playerId);
  if (!g) return null;
  if (g.timer) clearTimeout(g.timer);
  adGrants(room).delete(playerId);
  if (g.kind !== kind) return null;
  if (Date.now() > g.expiresAt) return null;
  return g;
}

function adGrantsPending(room) {
  if (!room || !room.awaitingAdGrant || !room.awaitingAdGrant.size) return false;
  const now = Date.now();
  for (const g of room.awaitingAdGrant.values()) if (now <= g.expiresAt) return true;
  return false;
}

// Drops approvals nobody acted on. Called from the minute sweeper and before
// any decision that depends on whether the table is still waiting.
function expireAdGrants(room) {
  if (!room || !room.awaitingAdGrant || !room.awaitingAdGrant.size) return 0;
  const now = Date.now();
  let n = 0;
  for (const [pid, g] of room.awaitingAdGrant) {
    if (now > g.expiresAt) {
      if (g.timer) clearTimeout(g.timer);
      room.awaitingAdGrant.delete(pid);
      n++;
      const p = room.players.get(pid);
      if (p && p.socketId) {
        io.to(p.socketId).emit('ad_grant_expired', { kind: g.kind });
      }
      // SEAT THEM ANYWAY. The host already approved -- the seat was theirs the
      // moment that happened, and the advert is a revenue step we attempt on
      // the way in, not a second gate they have to pass. An expiry here means
      // the ad never came back on their device (no fill, a wedged native call,
      // a backgrounded app). Dropping them for that is charging the player for
      // our plumbing, and it is exactly the failure that was reported: host
      // approves, no ad appears, player stays a spectator for good.
      //
      // The trade this accepts, stated plainly: someone who deliberately
      // ignores the ad for 60 seconds gets in without watching it. That is the
      // same spoofability the client-side entitlement check already accepts
      // (see needsAdToEnter) -- an impression, not a game outcome.
      try {
        if (g.kind === 'rejoin') seatRejoiner(room, pid);
        else if (g.kind === 'join' && g.payload) seatAdmittedPlayer(room, pid, g.payload);
      } catch (err) {
        console.warn(`[Room ${room.code}] seating ${pid} after ad-grant expiry failed:`, err.message);
      }
    }
  }
  return n;
}

// Has this account ever actually been dealt into a round?
//
// Deliberately "has any activity row at all", completed or partial -- NOT
// "has finished a game". Someone whose games always get abandoned would stay
// new forever under the stricter test and never see an ad.
//
// Fails OPEN: if Firestore is down or slow we treat them as a first-timer and
// let them in free. Losing one ad impression is a much better outcome than
// making a real player wait on a database that is not answering.
async function hasPlayedBefore(firebaseUid) {
  if (!firebaseUid || !db) return false;
  try {
    const snap = await db.collection('activity')
      .where('uid', '==', firebaseUid)
      .limit(1)
      .get();
    return !snap.empty;
  } catch (e) {
    console.warn('[ads] first-timer lookup failed, treating as new:', e.message);
    return false;
  }
}

// Should this player be asked to watch an ad to take their seat?
//
// Note what is NOT here: whether they bought Remove Ads. RevenueCat runs
// entirely on the device and the server has no view of entitlements, so the
// client skips the ad itself for those players and claims immediately. That is
// spoofable -- but so is the ad completion itself, and in both cases the only
// thing at stake is an ad impression. The host still approved, so no player is
// cheated and no game outcome changes. Server-side verification (RewardAdOptions
// supports an `ssv` block) is the fix if this revenue ever becomes material.
async function needsAdToEnter(room, playerId, kind, firebaseUid) {
  // Eliminated by a dropped connection rather than on score. Three missed
  // turns and the seat is gone -- that is this app's network handling, not a
  // decision the player made, and charging for it would be charging them to
  // undo our own flakiness.
  if (kind === 'rejoin' && room.absenceEliminated && room.absenceEliminated.has(playerId)) {
    return false;
  }
  // Never played before: waved in free, once. A cousin who taps a WhatsApp
  // invite, installs the app and is made to watch an advert before seeing a
  // single card is a player who may not come back.
  if (!(await hasPlayedBefore(firebaseUid))) return false;
  return true;
}

// The actual seating for an approved rejoin. Split out of respond_rejoin so
// the same code runs whether the player was exempt from the ad or has just
// finished watching one -- one path, so the two can never drift.
// The actual seating for an admitted mid-game joiner. Lifted verbatim out of
// admit_join_request so the identical code runs whether they were exempt from
// the ad or have just watched one.
function seatAdmittedPlayer(room, playerId, req) {

  room.players.set(playerId, { name: req.name, socketId: req.socketId, connected: true, isBot: false, firebaseUid: req.firebaseUid, platform: req.platform || 'unknown' });
  room.order.push(playerId);
  // Admitted mid-game -- record the account here too, or this player
  // would be the one person who could still leave and come back as
  // somebody new (see knownPlayerIdFor).
  rememberPlayerUid(room, req.firebaseUid, playerId);
  Analytics.friendJoined(room);
  const sockEntry = socketIndex.get(req.socketId);
  if (sockEntry) sockEntry.pending = false;
  // Actual game-engine entry (addPlayer) happens in next_round, right
  // before startRound() -- never here. addPlayer() requires roundOver,
  // and admitting can happen at any point in a round (or between
  // rounds); deferring it to a single place keeps "joins next round, at
  // the current max score" true no matter when the host actually taps
  // Admit.
  // Include chatHistory here too -- every other join path (create_room,
  // join_room, queue_matched) sends it so the client can render existing
  // messages and show the chat FAB; this path was missing it, which is
  // why someone admitted mid-game never got a chat option at all.
  // sessionToken included for the same reason as every other path that
  // hands a playerId to its owner: without it this player -- admitted by
  // the host rather than joining directly -- would hold an id it cannot
  // rejoin with, and would be silently logged out by the next reconnect.
  io.to(req.socketId).emit('join_admitted', { roomCode: room.code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
  // Tell the host their list changed. This was missing, and it is why the
  // "X wants to join" banner stayed on screen after tapping Admit until
  // something else happened to refresh it (usually the next round).
  // ignore_join_request never had the bug because it goes through
  // denyJoinRequest(), which has always called this.
  notifyHostOfJoinRequest(room);
  broadcastRoom(room);
  return true;
}

// Whether THIS player will be asked to watch an ad to rejoin -- worked out as
// soon as they become eligible, so the offer they read is accurate.
//
// It has to be known before they decide, not at approval time, because the
// offer now says so upfront. And it has to be per-player: telling a first-timer
// "watch an ad" when they are exempt could make them decline something they
// would have got free, which is the opposite of what the exemption is for.
//
// needsAdToEnter is async (it asks Firestore), so the answer is cached on the
// room and the state re-broadcast once it lands. Defaults to TRUE while
// unknown: over-disclosing costs nothing, whereas under-disclosing means an
// unexpected advert, which is exactly what this text exists to prevent.
function primeRejoinAdFlag(room, playerId) {
  if (!room.rejoinAdNeeded) room.rejoinAdNeeded = new Map();
  if (room.rejoinAdNeeded.has(playerId)) return;
  room.rejoinAdNeeded.set(playerId, true);
  const p = room.players.get(playerId);
  needsAdToEnter(room, playerId, 'rejoin', p && p.firebaseUid)
    .then((needsAd) => {
      if (room.rejoinAdNeeded.get(playerId) === needsAd) return;
      room.rejoinAdNeeded.set(playerId, needsAd);
      broadcastGameState(room);   // correct the wording they are looking at
    })
    .catch(() => { /* leave the conservative default in place */ });
}

function seatRejoiner(room, playerId) {
  if (!room.game) return false;
  // Re-checked rather than trusted: rounds, eliminations and players can all
  // have moved between the host approving and the ad finishing.
  if (!room.game.canRejoin(playerId)) {
    const p = room.players.get(playerId);

    // SPECIAL CASE, AND THE IMPORTANT ONE. canRejoin() refuses mid-round, and
    // a round starting while someone watched their ad is precisely how this
    // flow fails: they paid with 30 seconds of attention and got nothing.
    //
    // startNextRound() now waits for a pending grant, so this should not
    // happen -- but "should not happen" is not good enough when the cost is
    // taking a rewarded ad and not delivering the reward. So instead of
    // discarding it, the seat is OWED, and startNextRound() pays it at the
    // next round boundary (where roundOver is true and rejoinEliminated will
    // accept it). The player is told they are in, next round.
    //
    // Guarded by the conditions that make the debt payable later: still
    // eliminated, not walked out, has not already used their rejoin, game
    // still running. Only the round being in progress is forgivable.
    const g = room.game;
    const payableLater = !g.gameOver && !g.roundOver
      && g.eliminated.has(playerId) && !g.quit.has(playerId) && !g.rejoinsUsed.has(playerId);

    if (payableLater) {
      if (!room.owedRejoins) room.owedRejoins = new Set();
      room.owedRejoins.add(playerId);
      if (p && p.socketId) {
        io.to(p.socketId).emit('rejoin_result', {
          ok: true, pending: true,
          reason: 'A round had already started -- you are in at the end of it.',
        });
      }
      broadcastRoom(room);
      return true;   // the reward IS being delivered, just not this instant
    }

    if (p && p.socketId) {
      io.to(p.socketId).emit('rejoin_result', { ok: false, error: 'That is no longer possible.' });
    }
    return false;
  }
  room.game.rejoinEliminated(playerId);
  Analytics.rejoined(room, playerId);
  // They are back in on merit now; a later absence elimination should be
  // judged on its own, and so should a later rejoin.
  if (room.absenceEliminated) room.absenceEliminated.delete(playerId);
  if (room.rejoinAdNeeded) room.rejoinAdNeeded.delete(playerId);
  const p = room.players.get(playerId);
  if (p && p.socketId) {
    io.to(p.socketId).emit('rejoin_result', { ok: true, score: room.game.scores[playerId] });
  }
  // Armed BEFORE the broadcast, so the state everyone receives carries the
  // countdown. The other way round, screens showed no countdown at all.
  if (!rejoinRequestsPending(room) && !adGrantsPending(room)) scheduleAutoNextRound(room);
  broadcastRoom(room);
  broadcastGameState(room);
  return true;
}

function rejoinRequestsPending(room) {
  return !!(room && room.pendingRejoins && room.pendingRejoins.size > 0);
}

// ---------------------------------------------------------------------------
// Who has played in THIS game, by account -- kept for the life of the room,
// not just while someone is sitting in it.
//
// findExistingSeat() only searches room.order, so it stops recognising anyone
// who actually left. That is fine for a stranger, but not for someone who was
// eliminated: leaving and re-entering would mint them a NEW playerId, and a
// new id is not in game.playerIds, so startNextRound()'s add-loop would seat
// them in the running game -- no host approval, and their one-rejoin-per-game
// limit reset. Leaving to dodge elimination would have been the reliable way
// back in, which is the opposite of the rule.
//
// LIMIT, stated plainly: this is keyed on the Firebase uid, and guests get a
// fresh anonymous uid after a reinstall or cleared data. Someone determined
// enough to reinstall mid-game will still come back as a new person. Google
// Sign-In (built, currently behind FEATURES.googleSignIn) is what would close
// that; for a family game this is already far past the honesty threshold.
// ---------------------------------------------------------------------------
function rememberPlayerUid(room, firebaseUid, playerId) {
  if (!firebaseUid || !playerId) return;
  if (!room.playerUids) room.playerUids = new Map();
  room.playerUids.set(firebaseUid, playerId);
}

// The playerId this account already holds in the running game, if any --
// even when their chair has been cleared away.
function knownPlayerIdFor(room, firebaseUid) {
  if (!firebaseUid || !room.playerUids || !room.game || room.game.gameOver) return null;
  const pid = room.playerUids.get(firebaseUid);
  if (!pid) return null;
  return room.game.playerIds.includes(pid) ? pid : null;
}

// Rejoin needs somebody to approve it, so it only exists where there is
// another human at the table -- never in solo-vs-bots.
function hasAnotherHuman(room) {
  let humans = 0;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (p && !p.isBot) humans += 1;
  }
  return humans > 1;
}

function notifyHostOfRejoinRequests(room) {
  const host = room.players.get(room.hostPlayerId);
  if (!host || !host.connected || !host.socketId) return;
  const pending = room.pendingRejoins
    ? Array.from(room.pendingRejoins.entries()).map(([playerId, r]) => ({
        playerId, name: r.name, score: r.score,
      }))
    : [];
  io.to(host.socketId).emit('rejoin_requests', { pending });
}

function clearRejoinRequest(room, playerId) {
  if (!room.pendingRejoins) return null;
  const entry = room.pendingRejoins.get(playerId);
  if (!entry) return null;
  clearTimeout(entry.timer);
  room.pendingRejoins.delete(playerId);
  return entry;
}

// Wipes every pending request and its timer. Called wherever the game they
// belonged to stops existing -- a new game, or a player walking out. A
// leftover entry would otherwise keep startNextRound() returning false and
// freeze a table over a decision about a game that has already gone.
function clearAllRejoinRequests(room) {
  if (!room || !room.pendingRejoins) return;
  for (const [, entry] of room.pendingRejoins) clearTimeout(entry.timer);
  room.pendingRejoins.clear();
}

// One exit for every "no": host declined, player changed their mind, or the
// 30 seconds ran out. In all three the player leaves the game, exactly as
// agreed -- so there is a single place that can get that wrong.
function denyRejoin(room, playerId, reason) {
  const entry = clearRejoinRequest(room, playerId);
  if (!entry) return;
  const p = room.players.get(playerId);
  if (p && p.socketId) io.to(p.socketId).emit('rejoin_result', { ok: false, reason });
  notifyHostOfRejoinRequests(room);
  // Held only while SOMETHING is pending -- with several eliminated in one
  // round, the table waits for the last of them, not the first. Includes
  // anyone part-way through a rewarded ad, for the same reason.
  // broadcastRoom so everyone's "waiting for the host" line clears; the
  // re-arm sends the restarted countdown. Neither was sent before, so after a
  // "no" the table sat with no countdown on screen.
  broadcastRoom(room);
  if (!rejoinRequestsPending(room) && !adGrantsPending(room)) rearmAutoNextRound(room);
}

function broadcastGameState(room) {
  if (!room.game) return;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (p.connected && p.socketId) {
      const state = room.game.getPublicState(pid);
      state.turnDeadline = room.turnDeadline || null;
      // Per-viewer, like canRejoin/rejoinScore above it: the rejoin offer needs
      // to say whether an ad is involved BEFORE this player decides to ask.
      if (state.canRejoin) {
        primeRejoinAdFlag(room, pid);
        state.rejoinNeedsAd = room.rejoinAdNeeded.get(pid) !== false;
      }
      // Milliseconds left before the round advances on its own, or null when
      // no countdown is running (mid-round, or on the final scorecard, which
      // players read at their own pace). Sent as a REMAINING duration rather
      // than an absolute timestamp deliberately: the client's clock can be
      // minutes off from the server's, and a countdown that shows "-14" or
      // jumps is worse than one that drifts by a few hundred milliseconds.
      state.autoNextRoundInMs = room.autoNextRoundAt
        ? Math.max(0, room.autoNextRoundAt - Date.now())
        : null;
      addTwoCounts(room, state);
      io.to(p.socketId).emit('game_state', state);
    }
  }
}

// The +2 counts behind the private turn briefing (Nov 2026): how many 2s this
// round's decks hold, and how many are face-up on the discard pile. Both are
// public -- the deck count is announced at the deal and every 2 was thrown in
// front of the whole table -- so this sends nothing about anyone's hand. The
// pile is the right source after a reshuffle too: the 2s that went back into
// the stock are unseen again.
function addTwoCounts(room, state) {
  const g = room && room.game;
  if (!g || !g.numDecks) return state;
  state.totalTwos = 4 * g.numDecks;
  state.twosPlayed = (g.discardPile || []).filter((c) => c && c.rank === '2').length;
  return state;
}

// ---------------------------------------------------------------------------
// "Play Online" matchmaking. Pulls exactly `playerCount` entries off the
// front of that size's queue (assumes the caller already confirmed there are
// enough), builds a fresh room for them -- same shape as create_room, just
// with every seat already filled by real strangers instead of one player
// waiting in a lobby -- and starts the game immediately (no lobby step at
// all, matching how create_solo_room skips it too).
// ===========================================================================
// THE TUTORIAL GAME (Nov 2026) -- a real game against two bots, two rounds.
//
// Mani: every rule comes up twice in one game -- "for the 1st instance you
// will tell exactly the rule and for the 2nd instance, tell the situation and
// leave the play to the player". So the rounds are arranged (which cards each
// player gets, the open card, the joker, what you pick up) and the bots throw
// what the lesson needs, in order. Everything else is the real game: 13 cards,
// real rules and scoring, the real screens. The learner has no turn clock,
// rounds start when they tap Start Now, and nothing counts: no stats, ratings
// or reports. Max score 100: the bots go over it after round 2, so the very
// first game ends with "You won".
//
// Round 1 (you start)   : match the 7 -> three 10s (pick up one) -> a 2 back
//                         -> pair of Kings -> pair of 9s -> pair of Queens ->
//                         Least Count at 5 (the 8s are jokers).
// Round 2 (Bot 1 starts): the same moments with new cards (the 5s are jokers)
//                         -- the app only says what is happening.
// ===========================================================================
const TUTORIAL_MAX_SCORE = 100;
const TUTORIAL_BOT_MS = 3000;   // slower than a normal bot: time to see what it threw
// Round 1: after the learner's move the bots wait until the coach's words have
// been read (the app sends tutorial_go on Next) -- or this long at most.
const TUTORIAL_HOLD_MS = 30000;
function tutorialPlan(you, b1, b2) {
  // Each card at most twice -- three players play with two decks.
  const R1 = {
    you: ['7S', '10S', '10H', '10D', '2C', '8D', 'KC', 'KD', 'QS', 'QH', '9C', '9D', 'AS'],
    b1: ['3D', '6S', 'JS', '7C', '6D', 'KS', 'QC', 'JC', '9S', 'JD', 'KD', 'QS', '10D'],
    b2: ['5C', '2H', 'KH', '9H', 'QD', '10C', 'KS', 'QH', 'JH', '10S', '9C', 'JS', 'KC'],
    open: '7H', joker: '8',
    draws: ['4H', 'AH', '3S', 'AD', '4D', 'AC', '3H', '4S', '3C', 'AS'],
  };
  const R2 = {
    you: ['QS', '6C', '6H', '6D', '2D', '5H', 'JC', 'JD', '9S', '9H', 'KS', '3C', 'AD'],
    b1: ['7D', '8C', '10H', '7C', '6S', 'QC', 'KD', 'QH', 'JS', '10S', '9C', 'KC', 'QD'],
    b2: ['QD', '4D', '2C', 'JH', 'KH', '9D', '10D', 'KS', 'QS', 'JC', '10C', '9C', 'KD'],
    open: '4S', joker: '5',
    draws: ['AC', '3H', 'AH', '4C', 'AS', '3S', '4H', '3D', 'AD', '4D'],
  };
  // The pile the bots draw from: what is left of two decks, high cards on
  // top, so the bots' hands stay big and they go over 100 after round 2.
  // No 2s (a stray +2 would derail the lesson) and no jokers.
  const VAL = { A: 1, J: 10, Q: 10, K: 10 };
  const stockFor = (R) => {
    const left = {};
    for (const r of ['A', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) {
      for (const su of ['S', 'H', 'D', 'C']) left[r + su] = 2;
    }
    for (const c of [...R.you, ...R.b1, ...R.b2, R.open, ...R.draws]) if (left[c] > 0) left[c] -= 1;
    const pile = [];
    for (const [c, n] of Object.entries(left)) {
      const r = c.slice(0, -1);
      if (r === R.joker) continue;
      for (let i = 0; i < n; i++) pile.push(c);
    }
    const v = (c) => VAL[c.slice(0, -1)] || Number(c.slice(0, -1));
    return pile.sort((a, b) => v(a) - v(b));      // the last card is drawn first
  };
  const round = (R) => ({
    hands: { [you]: R.you, [b1]: R.b1, [b2]: R.b2 }, open: R.open, joker: R.joker,
    stock: stockFor(R), draws: { [you]: R.draws },
  });
  return {
    preset: { 1: round(R1), 2: round(R2) },
    // What each bot throws on its turns, in order ('penalty' = takes a +2).
    bots: {
      1: { [b1]: ['3', '6', 'penalty', 'J', '7', '6'], [b2]: ['5', '2', 'K', '9', 'Q', '10'] },
      2: { [b1]: ['7', '8', '10', 'penalty', '7', '6', 'Q'], [b2]: ['Q', '4', '2', 'J', 'K', '9', '10'] },
    },
  };
}
// A bot's turn in the tutorial: the next throw from its script; off the
// script (the learner played differently in round 2), the safe move. Never a
// Least Count call -- the learner is the one who calls.
function tutorialBotMove(room, game, pid) {
  const plans = room.tutorial.bots[game.roundNumber] || {};
  const plan = plans[pid] || [];
  const next = plan.length ? plan.shift() : null;
  const hand = game.hands[pid] || [];
  if (game.chainCount > 0) {
    const two = next === '2' && hand.find((c) => c.rank === '2');
    game.playTurn(pid, two ? [two.id] : []);
    return;
  }
  const pick = next && next !== 'penalty' && hand.find((c) => c.rank === next && !game._isJokerCard(c));
  if (pick) { game.playTurn(pid, [pick.id]); return; }
  // Off the script: a beginner's throw -- the LOWEST card, never a 2 or a
  // joker. The bots' hands stay big (the pile gives them high cards), so a
  // longer round 2 still ends with both of them over the max score.
  const keep = hand.filter((c) => !game._isJokerCard(c) && c.rank !== '2');
  keep.sort((a, b) => cardValue(a, game.roundJokerRank) - cardValue(b, game.roundJokerRank));
  game.playTurn(pid, keep.length ? [keep[0].id] : game.autoPickDiscard(pid));
}

function startMatchedRoom(entries) {
  const code = makeRoomCode();
  const hostPlayerId = entries[0].playerId; // arbitrary but consistent -- first to queue "hosts" (next-round max-score changes etc.)
  const room = {
    code,
    hostPlayerId,
    players: new Map(),
    order: [],
    phase: 'lobby',
    game: null,
    turnTimer: null,
    turnDeadline: null,
    autoNextTimer: null,   // auto-advance to the next round (see AUTO_NEXT_ROUND_MS)
    autoNextRoundAt: null, // epoch ms the above fires, or null when not armed
    dealTimer: null,
    revealTimer: null,
    chatHistory: [],
    statsRecorded: false,
    pendingJoins: new Map(),
    // Which tier new bots are drawn from. Host-settable in the lobby.
    botDifficulty: DEFAULT_BOT_DIFFICULTY,
  };
  for (const e of entries) {
    room.players.set(e.playerId, { name: e.name, socketId: e.socketId, connected: true, isBot: false, firebaseUid: e.firebaseUid || null, platform: e.platform || 'unknown' });
    room.order.push(e.playerId);
    socketIndex.set(e.socketId, { roomCode: code, playerId: e.playerId });
    const s = io.sockets.sockets.get(e.socketId);
    if (s) s.join(code);
  }
  rooms.set(code, room);
  clearAllRejoinRequests(room);
  room.game = new LeastCountGame(room.order.slice(), DEFAULT_ELIMINATION_SCORE);
  resetRatingState(room);
  room.game.startRound();
  room.mode = 'online';
  for (const e of entries) Analytics.searchEnded(e, 'matched');
  Analytics.gameStarted(room);
  // Per-round counters for the bots' anti-stall overrides (see
  // botDeclareThreshold). Reset with the deal, or a patient bot would
  // inherit last round's turn count and give up being patient immediately.
  resetBotTurnCounts(room);
  for (const e of entries) {
    io.to(e.socketId).emit('queue_matched', { roomCode: code, playerId: e.playerId, sessionToken: ensureSessionToken(room.players.get(e.playerId)), chatHistory: room.chatHistory });
  }
  beginStartSequence(room, code);
}

// Checks whether the given queue size now has enough people waiting to fill
// a table, and if so, matches the first `playerCount` of them immediately.
// Called after every queue_join AND after queue_fill_bots removes people
// from a bucket (in case that bucket was already independently ready --
// shouldn't normally happen since this runs on every join too, but cheap
// and safe to double-check).
function tryMatchQueue(playerCount) {
  const bucket = matchQueues.get(playerCount);
  if (!bucket || bucket.length < playerCount) return;
  const entries = bucket.splice(0, playerCount);
  for (const e of entries) queueIndex.delete(e.socketId);
  startMatchedRoom(entries);
}

// ---------------------------------------------------------------------------
// Per-turn countdown. If a player doesn't act within TURN_SECONDS, a sensible
// default action is played on their behalf so the game never stalls.
// ---------------------------------------------------------------------------
function clearTurnTimer(room) {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnDeadline = null;
}

// ---------------------------------------------------------------------------
// A solo game waits for its player (Nov 2026).
//
// With bots now counting for the rating, a bots-only table that played on
// while its one person was away -- a phone call, a WhatsApp reply, a dropped
// network -- would auto-play their hand and soon empty their seat: last place,
// for picking up the phone. So while the only person at the table is
// disconnected, nothing moves: no bot turns, no turn clock, no next round.
// They come back to the game exactly as they left it. If they never do, the
// idle-room sweep closes it after ROOM_ABANDONED_GRACE_MS and that counts as
// leaving (rateAbandonedGame). Tables with more than one person are unchanged:
// the others are waiting, so the absent seat is still played and emptied.
// ---------------------------------------------------------------------------
function soloPlayerAway(room) {
  if (!room || !room.game || room.game.gameOver) return false;
  let people = 0;
  let away = 0;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (!p || p.isBot) continue;
    people += 1;
    if (!p.connected) away += 1;
  }
  return people === 1 && away === 1;
}

// One person at the table, the rest bots. Their missed turns pause the game
// rather than handing the seat to a bot: nobody is waiting on them.
function soloHumanGame(room) {
  if (!room || !room.game) return false;
  let people = 0;
  for (const pid of room.order) {
    const p = room.players.get(pid);
    if (p && !p.isBot) people += 1;
  }
  return people === 1;
}

// The person is back: pick up where the table stopped.
function resumeSoloGame(room) {
  room.awayPaused = false;
  room.idlePause = false;
  const g = room.game;
  if (!g || g.gameOver || room.phase === 'starting') return;   // the deal's own timers carry on
  if (!g.roundOver) {
    if (!room.turnTimer) scheduleTurnTimer(room);
  } else {
    // A fresh scorecard wait: the old deadline passed while they were gone.
    room.autoNextDueAt = Date.now() + AUTO_NEXT_ROUND_MS;
    rearmAutoNextRound(room);
  }
  broadcastGameState(room);
}

function scheduleTurnTimer(room) {
  clearTurnTimer(room);
  if (!room.game || room.game.roundOver || room.game.gameOver) return;
  // Nobody to play for: hold everything (see soloPlayerAway).
  if (soloPlayerAway(room)) { room.awayPaused = true; return; }
  // ...and likewise while its one person, still connected, has missed three
  // turns in a row: held until they tap "Continue" (see handleTurnTimeout).
  if (room.idlePause) { room.awayPaused = true; return; }
  // Solo play: if it's a bot's turn, they act quickly on their own timer
  // instead of waiting out the full human turn countdown -- no deadline
  // shown to the human either, since there's nothing for them to react to.
    const currentId = room.game.currentPlayer();
    const currentPlayerRecord = room.players.get(currentId);
  if (currentPlayerRecord && currentPlayerRecord.isBot) {
    if (room.tutorial && room.tutorial.hold) {
      room.turnTimer = setTimeout(() => { room.tutorial.hold = false; scheduleTurnTimer(room); }, TUTORIAL_HOLD_MS);
      return;
    }
    room.turnTimer = setTimeout(() => runBotTurn(room), room.tutorial ? TUTORIAL_BOT_MS : botMoveMsFor(room, currentId));
    return;
  }
  // The tutorial: a learner takes as long as they need -- no clock at all.
  if (room.tutorial) { room.turnDeadline = null; return; }
  // A human seat that missed ABSENCE_STRIKES turns in a row moves at bot pace
  // until they tap "I'm back" (or the round ends and the seat is emptied), so
  // the others aren't made to sit through 15 empty seconds every lap waiting
  // for someone who isn't playing -- connected or not (Nov 2026: a phone
  // left open on the table stays connected, and used to be waited for, at
  // full time, for ever). The deadline is still published rather than hidden
  // the way a bot's is, and the chair says "bot playing".
  if (currentPlayerRecord && currentPlayerRecord.botMode) {
    room.turnDeadline = Date.now() + BOT_MOVE_MS;
    room.turnTimer = setTimeout(() => handleTurnTimeout(room), BOT_MOVE_MS);
    return;
  }
  room.turnDeadline = Date.now() + TURN_SECONDS * 1000;
  room.turnTimer = setTimeout(() => handleTurnTimeout(room), TURN_SECONDS * 1000);
}

// A bot's turn: declare as soon as it legally can (hand value low enough,
// and no +2 challenge actively pending against it -- same rule a human has
// to follow), otherwise fall back to the exact same sensible auto-discard
// used when a human times out. Re-schedules afterward, which naturally
// chains through consecutive bot seats until it reaches a human.
function runBotTurn(room) {
  const game = room.game;
  if (!game || game.roundOver || game.gameOver) return;
  const pid = game.currentPlayer();
  const player = room.players.get(pid);
  if (!player || !player.isBot) return; // safety: turn moved on some other way already

  let scripted = false;
  if (room.tutorial) {
    try {
      tutorialBotMove(room, game, pid);
      revealDrawIfAny(room);
      emitLogBasedReactions(room, room.code);
      scripted = true;
    } catch (e) {
      console.error(`Tutorial bot turn failed for room ${room.code}:`, e.message);
    }
  }
  if (!scripted) try {
    noteBotTurn(room, pid);
    const myValue = handValue(game.hands[pid] || [], game.roundJokerRank);
    // Each character decides for itself. Capped at DECLARE_MAX_VALUE, so a
    // threshold can only make a bot more cautious than the rules allow.
    const threshold = Math.min(botDeclareThreshold(room, game, pid), DECLARE_MAX_VALUE);
    if (game.chainCount === 0 && threshold >= 0 && myValue <= threshold) {
      game.declare(pid);
      const newlyEliminated = (game.lastRoundResult && game.lastRoundResult.newlyEliminated) || [];
      for (const id of newlyEliminated) emitSeatReaction(room.code, 'eliminated', id);
    } else {
        // The character's own discard / chain rule. Falls back to the baseline
        // if anything is missing or throws -- a bot that returns nothing stalls
        // the whole table, so this must never be the thing that breaks.
        const arch = archetypeById((player && player.archetype) || 5);
        let cardIds;
        try {
          cardIds = game.chainCount > 0
            ? (CHAIN_FNS[arch.chain] || chainC1)(game, pid)
            : (DISCARD_FNS[arch.discard] || discardA1)(game, pid);
        } catch (e) {
          cardIds = game.autoPickDiscard(pid);
        }
        try {
          game.playTurn(pid, cardIds);
        } catch (e) {
          // A personality produced something the engine refused. Play the safe
          // move rather than burning the bot's turn.
          game.playTurn(pid, game.autoPickDiscard(pid));
        }
      revealDrawIfAny(room);
      emitLogBasedReactions(room, room.code);
      checkLowCardReaction(room, room.code, pid);
    }
  } catch (e) {
    console.error(`Bot turn failed for room ${room.code}:`, e.message);
  }

  if (game.roundOver || game.gameOver) {
    onRoundEnded(room);
  } else {
    scheduleTurnTimer(room);
  }
  broadcastRoom(room);
  broadcastGameState(room);
}

// Clears the one-shot timers that drive the countdown -> deal -> reveal
// game-start sequence (as distinct from the recurring per-turn timer above).
function clearStartSequenceTimers(room) {
  if (room.dealTimer) {
    clearTimeout(room.dealTimer);
    room.dealTimer = null;
  }
  if (room.revealTimer) {
    clearTimeout(room.revealTimer);
    room.revealTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Automatic round advance. See AUTO_NEXT_ROUND_MS above for why this exists.
// ---------------------------------------------------------------------------
function clearAutoNextRoundTimer(room) {
  if (room.autoNextTimer) {
    clearTimeout(room.autoNextTimer);
    room.autoNextTimer = null;
  }
  room.autoNextRoundAt = null;
}

// The single code path that begins a new round, used by BOTH the host's
// "Start now" button and the auto-advance timer. Deliberately one function:
// when these were separate, any fix to one silently skipped the other.
// Returns false (rather than throwing) when the round can't legitimately
// start, so the timer callback doesn't need its own error handling.
function startNextRound(room, eliminationScore) {
  // Blocks the host's "Start Now" too, not just the countdown -- otherwise
  // the one person who must answer the rejoin request could skip past it.
  if (rejoinRequestsPending(room)) return false;
  // THE SAME RULE FOR A PLAYER WHO IS MID-AD, and the bug that made this
  // necessary: the ad check was added to scheduleAutoNextRound() only, so the
  // COUNTDOWN waited but the "Next Round" button did not. next_round is open to
  // anyone seated, not just the host, so during a 30-second rewarded ad it was
  // near-certain somebody tapped it. The round dealt, roundOver flipped false,
  // and when the ad finished canRejoin() refused -- the player had watched an
  // advert and been handed spectator mode. Exactly the "reward not delivered"
  // outcome the whole flow exists to prevent.
  //
  // Gating here rather than in next_round covers every caller at once: the
  // button, the countdown, and anything added later.
  //
  // expireAdGrants first, so an approval nobody acted on cannot hold the table
  // hostage -- without it a player who closed the app mid-ad would stall the
  // next round until the minute sweeper happened to run.
  expireAdGrants(room);
  if (adGrantsPending(room)) return false;
  if (!room || !room.game) return false;
  if (!room.game.roundOver || room.game.gameOver) return false;
  clearAutoNextRoundTimer(room);
  room.autoNextDueAt = null;   // belonged to the round that just ended

  // The host may optionally change the max score before the next round (to
  // extend or shorten the game). Only touch it if a different value was
  // actually picked -- setEliminationScore() itself enforces that it's still
  // above the current highest score on the board.
  if (eliminationScore !== undefined && eliminationScore !== null) {
    const n = Number(eliminationScore);
    if (n !== room.game.eliminationScore) {
      if (!MAX_SCORE_OPTIONS.includes(n)) throw new Error('Invalid max score option.');
      room.game.setEliminationScore(n);
    }
  }

  // Seats owed to players who finished a rewarded ad while a round was running
  // (see seatRejoiner). This is the one moment they can be paid: roundOver is
  // still true here, which is what rejoinEliminated() requires, and the deal is
  // about to happen so they come straight into it.
  //
  // Paid BEFORE addPlayer below, deliberately -- a rejoiner returns on the
  // highest score among players still IN, so they must be back in the game
  // before any brand-new joiner's starting score is worked out.
  if (room.owedRejoins && room.owedRejoins.size) {
    for (const pid of [...room.owedRejoins]) {
      room.owedRejoins.delete(pid);
      try {
        if (room.game.canRejoin(pid)) {
          room.game.rejoinEliminated(pid);
          Analytics.rejoined(room, pid);
          if (room.absenceEliminated) room.absenceEliminated.delete(pid);
          if (room.rejoinAdNeeded) room.rejoinAdNeeded.delete(pid);
          const p = room.players.get(pid);
          if (p && p.socketId) {
            io.to(p.socketId).emit('rejoin_result', { ok: true, score: room.game.scores[pid] });
          }
        }
      } catch (e) {
        console.warn(`[Room ${room.code}] owed rejoin for ${pid} failed:`, e.message);
      }
    }
  }

  // Anyone admitted mid-game (see admit_join_request) sits in room.order and
  // room.players already, but was deliberately never added to the GAME until
  // now -- this is the one moment "joins starting next round" actually
  // happens, right before the deal, at whatever the current max score is.
  for (const pid of room.order) {
    if (!room.game.playerIds.includes(pid)) {
      room.game.addPlayer(pid);
      const jp = room.players.get(pid);
      Analytics.midGameJoin(room, pid, !!(jp && jp.joinedViaAd));
    }
  }

  room.game.startRound();
  // Per-round counters for the bots' anti-stall overrides (see
  // botDeclareThreshold). Reset with the deal, or a patient bot would
  // inherit last round's turn count and give up being patient immediately.
  resetBotTurnCounts(room);
  beginStartSequence(room, room.code);
  return true;
}

// Arms the auto-advance countdown for a round that has just ended. Safe to
// call from every round-ending path; it no-ops when the game is over (the
// final scorecard is read at each player's own pace and leads to the trophy
// screen instead) or when the round somehow isn't actually over.
function scheduleAutoNextRound(room) {
  clearAutoNextRoundTimer(room);
  if (!room || !room.game) return;
  // The tutorial explains the result first; round 2 starts when they tap.
  if (room.tutorial) return;
  if (!room.game.roundOver || room.game.gameOver) return;
  // Somebody eliminated this round has asked to come back and the host hasn't
  // answered. Dealing now would strand that decision against a game that has
  // moved on. denyRejoin()/approve re-arm this once the last one resolves,
  // and the request's own 30s timer guarantees that happens.
  if (rejoinRequestsPending(room)) return;
  // Same reasoning for a player the host has just approved who is partway
  // through a rewarded ad. Both entry types are between-rounds only, and a
  // 30-second video eats most of that window -- deal now and they finish
  // watching an ad for a seat that no longer exists, which is exactly the
  // "reward not delivered" outcome the policy forbids.
  expireAdGrants(room);
  if (adGrantsPending(room)) return;

  // From the round's own deadline, fixed when it ended (onRoundEnded). Every
  // re-arm used to start the full wait again from scratch -- so a player
  // leaving the scorecard pushed the next round back 16 seconds while every
  // screen kept counting down to the old time and then sat on "Starting next
  // round..." with nothing happening.
  const now = Date.now();
  const due = room.autoNextDueAt || (now + AUTO_NEXT_ROUND_MS);
  const delay = Math.max(REARM_MIN_MS, due - now);
  // expireAdGrants() above can seat someone, and seating re-arms this same
  // timer from inside this call. Drop that one rather than leave two running.
  if (room.autoNextTimer) { clearTimeout(room.autoNextTimer); room.autoNextTimer = null; }
  room.autoNextRoundAt = now + delay;
  room.autoNextTimer = setTimeout(() => {
    room.autoNextTimer = null;
    room.autoNextRoundAt = null;
    // The room may have been torn down, reset to the lobby, or emptied while
    // the countdown was running.
    if (!rooms.has(room.code) || !room.game) return;
    // Don't deal a fresh round into an abandoned table -- if every human has
    // gone, leave it for the idle-room sweep to collect instead of keeping it
    // alive with bot turns forever.
    let humansPresent = 0;
    for (const pid of room.order) {
      const p = room.players.get(pid);
      if (p && !p.isBot && p.connected) humansPresent += 1;
    }
    if (humansPresent === 0) return;

    try {
      if (!startNextRound(room)) return;
    } catch (e) {
      console.error(`Auto next round failed for room ${room.code}:`, e.message);
    }
  }, delay);
}

// For every re-arm between rounds (anything other than the round ending).
// The countdown only reaches players inside game_state, so a re-arm nobody is
// told about leaves their screens counting to a deadline that no longer exists.
function rearmAutoNextRound(room) {
  if (!room || !room.game || !room.game.roundOver || room.game.gameOver) return;
  scheduleAutoNextRound(room);
  if (room.autoNextRoundAt) broadcastGameState(room);
}

// Called from every path that can end a round (human declare, turn-timeout
// auto-play, bot turn). Kept as one helper so a new round-ending path can't
// forget to arm the countdown and strand the table again.
// Empties seats abandoned for a whole round. Runs at round end, never
// mid-hand -- the engine refuses to remove anyone while a round is live, so
// nobody's cards vanish underneath them.
function applyAbsenceEliminations(room) {
  const game = room.game;
  if (!game || !game.roundOver || game.gameOver) return;
  // Still on bot play when the round ends = never came back: out, connected
  // or not (Nov 2026). Solo games never get here -- they pause instead.
  const gone = room.order.filter((pid) => {
    const p = room.players.get(pid);
    return p && !p.isBot && p.botMode;
  });
  for (const pid of gone) {
    try {
      game.eliminateAbsent(pid);
      // Durable record that THIS elimination was a network drop, not a score.
      // game.lastRoundResult.absentEliminated says the same thing, but that
      // object is replaced every round -- and a player usually asks to rejoin
      // a round or two later, by which time it is long gone. The rewarded-ad
      // exemption needs to still know, so it is recorded on the room.
      if (!room.absenceEliminated) room.absenceEliminated = new Set();
      room.absenceEliminated.add(pid);
      const p = room.players.get(pid);
      if (p) { p.botMode = false; p.awayStrikes = 0; }
    } catch (e) {
      console.error(`[Room ${room.code}] absence elimination failed:`, e.message);
    }
  }
  if (gone.length) {
    console.log(`[Room ${room.code}] emptied ${gone.length} abandoned seat(s)`);
  }
}

function onRoundEnded(room) {
  clearTurnTimer(room);
  // Before the game-over check, not after: eliminating the last-but-one
  // player is itself a way for the game to end, and eliminateAbsent() sets
  // gameOver when it leaves fewer than two people standing.
  applyAbsenceEliminations(room);
  Analytics.roundEnded(room);
  if (room.game && room.game.gameOver) {
    room.phase = 'game_over';
    Analytics.gameFinished(room);
    recordGameResult(room);
    clearAutoNextRoundTimer(room);
  } else {
    // The last person still in was just knocked out (or their seat emptied)
    // and only bots play on: their rating is settled now, so it is worked
    // out now -- on this round's result screen, not after the bots finish.
    // A no-op while any person is still playing.
    if (room.game) recordRatings(room);
    // The round's deadline, set once here. Re-arms later carry on from it
    // (see scheduleAutoNextRound).
    room.autoNextDueAt = Date.now() + AUTO_NEXT_ROUND_MS;
    scheduleAutoNextRound(room);
  }
}

// If the player who just acted drew penalty card(s), privately reveal exactly
// what they drew so they can react to it (before it just merges into their hand).
function revealDrawIfAny(room) {
  const draw = room.game && room.game.lastDraw;
  if (!draw || !draw.cards || draw.cards.length === 0) return;
  const p = room.players.get(draw.playerId);
  if (p && p.connected && p.socketId) {
    io.to(p.socketId).emit('cards_drawn', { cards: draw.cards });
  }
}

// Kicks off the countdown -> live-deal -> joker/open-card reveal sequence
// for the round that was just dealt (startRound() must already have been
// called). Shared by both start_game (first round) and next_round (every
// round after), so the same playful sequence plays every time, not just once.
function beginStartSequence(room, roomCode) {
  room.lowCardNotified = new Set(); // reset item-10 "look out" tracking for the new round
  room.phase = 'starting';
  // The dealing animation's player list must reflect who is ACTUALLY being
  // dealt into this round -- room.game.turnOrder (set by startRound(), which
  // already excludes anyone eliminated or who quit, and is in the real,
  // dealer-rotated play order) -- not room.order, which is plain join order
  // and still includes players who are out but haven't left the room. Using
  // turnOrder here fixes two things at once: eliminated players no longer
  // appear to receive cards in the dealing animation, and the seats the
  // animation deals to (and the seating the client then keeps) match actual
  // turn order instead of join order.
  const dealOrder = (room.game && room.game.turnOrder && room.game.turnOrder.length)
    ? room.game.turnOrder
    : room.order;
  const dealMs = DEAL_PASSES * dealOrder.length * DEAL_FLIGHT_MS;
  const roundNumber = room.game ? room.game.roundNumber : 1;
  const introMs = introMsForRound(roundNumber);
  const deckCount = deckCountForPlayers(dealOrder.length);
  // Every 4th round the client plays an interstitial over this whole
  // sequence. Decided here, once, on the server, so all players get it at
  // the same moment and nobody's local round counter can drift out of step.
  // Also read by the reveal timer below, which holds the first turn back on
  // these rounds so an ad can't cost someone their opening move.
  // The people who raised their hands have become players -- tear the table
  // down so the group screen shows "playing" rather than a stale queue of
  // people who are already in the game.
  if (room.groupCode) { clearTable(room.groupCode); broadcastGroup(room.groupCode); }

  const adRound = isAdRoundNumber(room.game ? room.game.roundNumber : 0);
  room.currentDealMs = dealMs; // remembered so a mid-sequence rejoin replays with the same timing
  room.currentIntroMs = introMs;
  broadcastRoom(room);
  io.to(roomCode).emit('game_starting', {
    countdownMs: COUNTDOWN_MS,
    introMs,
    deckCount,
    dealMs,
    dealPasses: DEAL_PASSES,
    revealMs: REVEAL_MS,
    adRound,
    // For the "Round N · playing to 200" banner that replaces the countdown.
    roundNumber,
    eliminationScore: room.game ? room.game.eliminationScore : null,
    players: dealOrder.map((pid) => ({ playerId: pid, name: room.players.get(pid).name })),
  });

  clearStartSequenceTimers(room);

  clearAutoNextRoundTimer(room); // never leave an auto-advance armed on a torn-down/reset room
  room.dealTimer = setTimeout(() => {
    room.dealTimer = null;
    // Guard against the room having been torn down or reset mid-sequence
    // (e.g. everyone left, or the host started a new game already).
    if (!room.game || room.phase !== 'starting') return;
    room.phase = 'playing';
    broadcastRoom(room);
    broadcastGameState(room); // hands, joker rank, open card now visible; turnDeadline still null
    room.revealTimer = setTimeout(() => {
      room.revealTimer = null;
      if (!room.game || room.game.roundOver || room.game.gameOver) return;
      scheduleTurnTimer(room); // real turn timer quietly starts here, mid-reveal
      broadcastGameState(room);
      // On ad rounds the first player may still have an interstitial covering
      // their screen when the sequence ends. Holding the turn timer back a
      // few extra seconds means they aren't auto-played out of their own
      // first move by an ad we chose to show them.
    }, REVEAL_TO_TIMER_MS + (adRound ? AD_ROUND_TIMER_GRACE_MS : 0));
  }, COUNTDOWN_MS + introMs + dealMs);
}

// ---------------------------------------------------------------------------
// Seat-reaction emojis (items 9 & 10) -- little playful, non-mechanical
// reactions that pop up at a player's seat on the client. The server only
// decides WHEN something reaction-worthy happened; the client decides which
// emoji(s) to show and at whose seat(s) (self, others, or both).
// ---------------------------------------------------------------------------
function emitSeatReaction(roomCode, type, affectedPlayerId) {
  io.to(roomCode).emit('seat_reaction', { type, affectedPlayerId });
}

// Inspects the log entry a playTurn() call just pushed and fires the
// matching reaction, if any. Covers normal discards, +2 chain extends, and
// +2 chain penalty draws uniformly (all three go through playTurn()).
function emitLogBasedReactions(room, roomCode) {
  if (!room.game || !room.game.log.length) return;
  const entry = room.game.log[room.game.log.length - 1];
  if (entry.type === 'discard' && entry.count >= BIG_DISCARD_THRESHOLD) {
    emitSeatReaction(roomCode, 'bigdiscard', entry.playerId);
  } else if (entry.type === '2-chain-extend') {
    emitSeatReaction(roomCode, 'chainextend', entry.playerId);
  } else if (entry.type === '2-chain-penalty' && entry.penalty > PENALTY_REACTION_THRESHOLD) {
    emitSeatReaction(roomCode, 'penalty6', entry.playerId);
  }
}

// Fires the "look out" reaction the first time (per round) a player's hand
// drops below the threshold -- tracked per-round so it doesn't re-fire on
// every subsequent turn while they stay low.
function checkLowCardReaction(room, roomCode, playerId) {
  if (!room.game || !room.game.hands || !room.game.hands[playerId]) return;
  if (!room.lowCardNotified) room.lowCardNotified = new Set();
  const len = room.game.hands[playerId].length;
  if (len > 0 && len < LOW_CARDS_THRESHOLD && !room.lowCardNotified.has(playerId)) {
    room.lowCardNotified.add(playerId);
    emitSeatReaction(roomCode, 'lowcards', playerId);
  }
}

// Any real move -- or simply coming back -- wipes the slate. Coming back is
// enough on its own: making someone watch their own cards auto-play until
// they manage a move would punish the reconnect we actually want.
function clearAbsenceStrikes(room, playerId) {
  const p = room && room.players && room.players.get(playerId);
  if (!p) return;
  if (p.botMode) Analytics.takeover(room, playerId, 'back');
  p.awayStrikes = 0;
  p.botMode = false;
  // A solo game held for its idle player carries on.
  if (room.idlePause) {
    room.idlePause = false;
    if (room.awayPaused && !soloPlayerAway(room)) resumeSoloGame(room);
  }
}

function handleTurnTimeout(room) {
  const game = room.game;
  if (!game || game.roundOver || game.gameOver) return;

  const pid = game.currentPlayer();
  // ------------------------------------------------------------------
  // Three missed turns in a row: a bot takes the seat (Nov 2026).
  //
  // This used to count only while the player's connection was gone, and
  // reset on every miss while connected -- so a phone left open on the
  // table, or an app sitting in the background with its connection still
  // up, was auto-played at full 15-second pace for ever and never left the
  // table. Mani's rule is about playing, not about the connection: miss
  // three in a row and the seat goes to bot play (bot pace, "bot playing"
  // on the chair, an "I'm back" button for the player); any real move or
  // that button hands it straight back; still away when the round ends and
  // they are out (applyAbsenceEliminations), with the usual way to ask back
  // in. A slow beginner is safe: one move in time resets the count, and the
  // button is on their screen the moment the bot takes over.
  //
  // A solo game (one person, bots) pauses instead: nobody is waiting, and
  // a bots-only table eliminating its only person for answering the phone
  // is what the solo pause exists to prevent (see soloPlayerAway).
  // ------------------------------------------------------------------
  const timedOut = room.players.get(pid);
  if (timedOut && !timedOut.isBot) {
    timedOut.awayStrikes = (timedOut.awayStrikes || 0) + 1;
    if (timedOut.awayStrikes >= ABSENCE_STRIKES) {
      if (soloHumanGame(room)) {
        if (!room.idlePause) Analytics.soloPaused(room);
        room.idlePause = true;   // held by scheduleTurnTimer
      } else {
        if (!timedOut.botMode) Analytics.takeover(room, pid, 'start');
        timedOut.botMode = true;
      }
    }
  }
  try {
    const cardIds = game.autoPickDiscard(pid);
    if (cardIds.length === 0 && game.chainCount === 0) {
      // An empty hand: their last cards went out matching the open card, so
      // there is nothing to throw and the only move left is to call -- and a
      // hand of 0 can always call. Without this the auto-play threw, the turn
      // never moved on, and the table sat on this seat for good (now with
      // the missed-turns rule, at bot pace).
      game.declare(pid);
      const newlyEliminated = (game.lastRoundResult && game.lastRoundResult.newlyEliminated) || [];
      for (const id of newlyEliminated) emitSeatReaction(room.code, 'eliminated', id);
    } else {
      game.playTurn(pid, cardIds);
      revealDrawIfAny(room);
      emitLogBasedReactions(room, room.code);
      checkLowCardReaction(room, room.code, pid);
      emitSeatReaction(room.code, 'timeout', pid);
    }
  } catch (e) {
    console.error(`Turn timeout auto-play failed for room ${room.code}:`, e.message);
  }

  if (game.roundOver || game.gameOver) {
    onRoundEnded(room);
  } else {
    scheduleTurnTimer(room);
  }

  broadcastRoom(room);
  broadcastGameState(room);
}

io.on('connection', (socket) => {
  socket.on('create_room', async ({ name, firebaseIdToken, platform }, ack) => {
    try {
      if (isRateLimited(socket, 'create_room')) throw new Error('Too many rooms created too quickly. Please wait a moment.');
      if (isIpRateLimited(socket, 'create_room')) throw new Error('Too many rooms created from this network too quickly. Please wait a moment.');
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      const code = makeRoomCode();
      const playerId = makePlayerId();
      const room = {
        code,
        hostPlayerId: playerId,
        players: new Map(),
        order: [],
        phase: 'lobby', // lobby | starting | playing | game_over
        game: null,
        turnTimer: null,
        turnDeadline: null,
        autoNextTimer: null,   // auto-advance to the next round (see AUTO_NEXT_ROUND_MS)
        autoNextRoundAt: null, // epoch ms the above fires, or null when not armed
        dealTimer: null,
        revealTimer: null,
        chatHistory: [],
        statsRecorded: false,
        pendingJoins: new Map(), // mid-game join requests awaiting host approval -- see join_room below
        // Which tier new bots are drawn from. Host-settable in the lobby.
        botDifficulty: DEFAULT_BOT_DIFFICULTY,
        allHumansDisconnectedAt: null, // set once every human is gone -- see the cleanup sweep below
      };
      room.players.set(playerId, { name: cleanName, socketId: socket.id, connected: true, isBot: false, firebaseUid: verifiedUid, platform: cleanPlatform(platform) });
      room.order.push(playerId);
      rememberPlayerUid(room, verifiedUid, playerId);
      room.mode = 'friends';
      Analytics.roomCreated(room);
      rooms.set(code, room);
      socketIndex.set(socket.id, { roomCode: code, playerId });
      socket.join(code);
      ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
      broadcastRoom(room);
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Solo play: one human + a chosen number of bots, in a fresh room that
  // skips the lobby entirely and jumps straight into the normal
  // countdown -> deal -> reveal sequence, exactly like a real multiplayer
  // game starting -- bots are just regular players to the game engine, the
  // only special handling is how quickly they act (see scheduleTurnTimer).
  socket.on('create_solo_room', async ({ name, botCount, botDifficulty, eliminationScore, firebaseIdToken, platform }, ack) => {
    try {
      if (isRateLimited(socket, 'create_solo_room')) throw new Error('Too many rooms created too quickly. Please wait a moment.');
      if (isIpRateLimited(socket, 'create_solo_room')) throw new Error('Too many rooms created from this network too quickly. Please wait a moment.');
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      const n = Math.max(1, Math.min(MAX_BOTS, Math.round(Number(botCount)) || 3));
      // How long the game runs (Oct 2026), picked on the Play vs Bots sheet
      // (100 / 150 / 200; the sheet starts at 100). Every bot game used to be
      // 200 with no choice, and most were abandoned part-way (GA4, Oct 2026:
      // left 161 times, finished 55). Not one of the usual options -- or an
      // older app sending nothing at all -- gets the old 200 rather than a
      // refused game.
      const soloMaxScore = MAX_SCORE_OPTIONS.includes(Number(eliminationScore))
        ? Number(eliminationScore) : DEFAULT_ELIMINATION_SCORE;
      // Set BEFORE the bots are created: addBotToRoom reads room.botDifficulty
      // to pick each archetype, so assigning it afterwards would seat everyone
      // from the default tier and silently ignore the player's choice.
      const soloDifficulty = cleanBotDifficulty(botDifficulty);
      const code = makeRoomCode();
      const playerId = makePlayerId();
      const room = {
        code,
        hostPlayerId: playerId,
        players: new Map(),
        order: [],
        phase: 'lobby',
        game: null,
        turnTimer: null,
        turnDeadline: null,
        autoNextTimer: null,   // auto-advance to the next round (see AUTO_NEXT_ROUND_MS)
        autoNextRoundAt: null, // epoch ms the above fires, or null when not armed
        dealTimer: null,
        revealTimer: null,
        chatHistory: [],
        statsRecorded: false,
        allHumansDisconnectedAt: null,
          // The difficulty the player picked on the landing screen. Must be set
          // HERE, in the literal, because addBotToRoom below reads it to choose
          // each archetype -- assigning it after the loop would seat everyone
          // from the default tier and silently ignore the choice.
          botDifficulty: soloDifficulty,
      };
      room.players.set(playerId, { name: cleanName, socketId: socket.id, connected: true, isBot: false, firebaseUid: verifiedUid, platform: cleanPlatform(platform) });
      room.order.push(playerId);
      for (let i = 1; i <= n; i++) addBotToRoom(room);
      rooms.set(code, room);
      socketIndex.set(socket.id, { roomCode: code, playerId });
      socket.join(code);

      clearAllRejoinRequests(room);
      room.game = new LeastCountGame(room.order.slice(), soloMaxScore);
      resetRatingState(room);
      room.game.startRound();
      room.mode = 'bots';
      Analytics.gameStarted(room);
      // Per-round counters for the bots' anti-stall overrides (see
      // botDeclareThreshold). Reset with the deal, or a patient bot would
      // inherit last round's turn count and give up being patient immediately.
      resetBotTurnCounts(room);
      beginStartSequence(room, code);

      ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // The tutorial coach's Next after a move in round 1: the bots may play now.
  socket.on('tutorial_go', () => {
    try {
      if (isRateLimited(socket, 'tutorial_go')) return;
      const entry = socketIndex.get(socket.id);
      const room = entry && rooms.get(entry.roomCode);
      if (!room || !room.tutorial || !room.tutorial.hold) return;
      room.tutorial.hold = false;
      clearTurnTimer(room);
      scheduleTurnTimer(room);
    } catch (e) { /* the hold ends on its own */ }
  });

  // The tutorial game (see tutorialPlan). Same start as a bot game.
  socket.on('create_tutorial_room', async ({ name, firebaseIdToken, platform } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'create_solo_room')) throw new Error('Too many rooms created too quickly. Please wait a moment.');
      if (isIpRateLimited(socket, 'create_solo_room')) throw new Error('Too many rooms created from this network too quickly. Please wait a moment.');
      const cleanName = (name || '').trim().slice(0, 20) || 'You';
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      const code = makeRoomCode();
      const playerId = makePlayerId();
      const room = {
        code, hostPlayerId: playerId, players: new Map(), order: [], phase: 'lobby', game: null,
        turnTimer: null, turnDeadline: null, autoNextTimer: null, autoNextRoundAt: null,
        dealTimer: null, revealTimer: null, chatHistory: [], statsRecorded: false,
        allHumansDisconnectedAt: null, botDifficulty: 'easy', mode: 'tutorial',
      };
      room.players.set(playerId, { name: cleanName, socketId: socket.id, connected: true, isBot: false, firebaseUid: verifiedUid, platform: cleanPlatform(platform) });
      room.order.push(playerId);
      addBotToRoom(room);
      addBotToRoom(room);
      const [b1, b2] = room.order.slice(1);
      const plan = tutorialPlan(playerId, b1, b2);
      room.tutorial = { bots: plan.bots };
      rooms.set(code, room);
      socketIndex.set(socket.id, { roomCode: code, playerId });
      socket.join(code);

      clearAllRejoinRequests(room);
      room.game = new LeastCountGame(room.order.slice(), TUTORIAL_MAX_SCORE);
      room.game.preset = plan.preset;
      resetRatingState(room);
      room.game.startRound();
      resetBotTurnCounts(room);
      beginStartSequence(room, code);

      ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---------------- "Play Online" matchmaking ----------------
  // Joins the waiting queue for a specific table size. Matches immediately
  // if enough strangers are already waiting for that same size; otherwise
  // just confirms they're queued -- the client shows its own waiting screen
  // and, after a while with no match, offers wait/fill-with-bots/cancel.
  // Actual matching happens via queue_matched (pushed, not an ack reply),
  // since a match can land seconds or minutes after this call returns.
  socket.on('queue_join', async ({ playerCount, name, firebaseIdToken, platform }, ack) => {
    try {
      if (isRateLimited(socket, 'join_room')) throw new Error('Too many attempts too quickly. Please wait a moment.');
      const n = Math.round(Number(playerCount));
      if (!QUEUE_SIZES.includes(n)) throw new Error('Invalid player count for online matchmaking.');
      if (queueIndex.has(socket.id)) throw new Error('Already in a matchmaking queue.');
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      // ONE PLACE PER PERSON (Nov 2026). Asked again AFTER the await: a
      // double tap on Play Online sent two of these, both passed the check
      // above while the token was being verified, and the matchmaker then sat
      // the same phone at a table twice. And a person already waiting from an
      // older connection (the app reconnected) keeps one place, on the new
      // connection -- never a match against themselves.
      if (queueIndex.has(socket.id)) throw new Error('Already in a matchmaking queue.');
      if (verifiedUid) {
        for (const [size, bucket] of matchQueues) {
          for (let i = bucket.length - 1; i >= 0; i--) {
            if (bucket[i].firebaseUid !== verifiedUid) continue;
            queueIndex.delete(bucket[i].socketId);
            bucket.splice(i, 1);
          }
        }
      }
      const playerId = makePlayerId();
      matchQueues.get(n).push({ playerId, socketId: socket.id, name: cleanName, firebaseUid: verifiedUid, platform: cleanPlatform(platform), queuedAt: Date.now(), size: n });
      queueIndex.set(socket.id, n);
      ack && ack({ ok: true, queued: true, playerId });
      tryMatchQueue(n);
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('queue_cancel', (_data, ack) => {
    const n = queueIndex.get(socket.id);
    if (n !== undefined) {
      const bucket = matchQueues.get(n);
      const idx = bucket.findIndex((e) => e.socketId === socket.id);
      if (idx !== -1) { Analytics.searchEnded(bucket[idx], 'gave-up'); bucket.splice(idx, 1); }
      queueIndex.delete(socket.id);
    }
    ack && ack({ ok: true });
  });

  // Host's choice after the client-side "still waiting" prompt times out:
  // take everyone currently queued for this exact size (usually just this
  // one player, occasionally a couple of others who were also waiting) and
  // start right away, padding whatever's left up to the ORIGINAL target size
  // with bots -- rather than leaving them stuck waiting indefinitely for
  // strangers who may never come.
  socket.on('queue_fill_bots', (_data, ack) => {
    try {
      const n = queueIndex.get(socket.id);
      if (n === undefined) throw new Error('Not currently in a queue.');
      const bucket = matchQueues.get(n);
      const idx = bucket.findIndex((e) => e.socketId === socket.id);
      if (idx === -1) throw new Error('Not currently in a queue.');
      const entries = bucket.splice(0); // take EVERYONE currently waiting for this size, not just self
      for (const e of entries) queueIndex.delete(e.socketId);

      const code = makeRoomCode();
      const hostPlayerId = entries[0].playerId;
      const room = {
        code, hostPlayerId, players: new Map(), order: [], phase: 'lobby', game: null,
        turnTimer: null, turnDeadline: null, dealTimer: null, revealTimer: null,
        chatHistory: [], statsRecorded: false, pendingJoins: new Map(),
        // Which tier new bots are drawn from. Host-settable in the lobby.
        botDifficulty: DEFAULT_BOT_DIFFICULTY,
        allHumansDisconnectedAt: null,
      };
      for (const e of entries) {
        room.players.set(e.playerId, { name: e.name, socketId: e.socketId, connected: true, isBot: false, firebaseUid: e.firebaseUid || null, platform: e.platform || 'unknown' });
        room.order.push(e.playerId);
        socketIndex.set(e.socketId, { roomCode: code, playerId: e.playerId });
        const s = io.sockets.sockets.get(e.socketId);
        if (s) s.join(code);
      }
      // Was an inline copy of the bot factory that had drifted from the other
      // two. Uses the shared factory now.
      while (room.order.length < n) addBotToRoom(room);
      rooms.set(code, room);
      clearAllRejoinRequests(room);
      room.game = new LeastCountGame(room.order.slice(), DEFAULT_ELIMINATION_SCORE);
      resetRatingState(room);
      room.game.startRound();
      room.mode = 'online';
      for (const e of entries) Analytics.searchEnded(e, 'bots');
      Analytics.gameStarted(room);
      // Per-round counters for the bots' anti-stall overrides (see
      // botDeclareThreshold). Reset with the deal, or a patient bot would
      // inherit last round's turn count and give up being patient immediately.
      resetBotTurnCounts(room);
      for (const e of entries) {
        io.to(e.socketId).emit('queue_matched', { roomCode: code, playerId: e.playerId, sessionToken: ensureSessionToken(room.players.get(e.playerId)), chatHistory: room.chatHistory });
      }
      beginStartSequence(room, code);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('join_room', async ({ roomCode, name, firebaseIdToken, platform }, ack) => {
    try {
      if (isRateLimited(socket, 'join_room')) throw new Error('Too many attempts too quickly. Please wait a moment.');
      // Two kinds of key arrive here (see the groups section above): a
      // 4-letter ad-hoc room code, which is case-insensitive and uppercased
      // as it always was, and a permanent group code. Both are uppercase;
      // only the LENGTH separates them (4 vs 5).
      // Both kinds of code are uppercase; only the LENGTH tells them apart
      // (4 = ad-hoc room, 5 = permanent group). That's why one input box can
      // accept either without the person typing knowing which they were given.
      const code = (roomCode || '').trim().toUpperCase();
      let room = rooms.get(code);
      // A group whose room isn't currently live -- i.e. the first person to
      // open it since the last game finished. Spin the room up on demand
      // rather than keeping empty rooms alive between sessions.
      if (!room && looksLikeGroupCode(code)) {
        room = await createRoomForGroup(code);
      }
      if (!room) throw new Error('Room not found. Check the code.');
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);

      // ONE SEAT PER PHONE (Nov 2026): "a player is getting added two times
      // from the same device". This connection may already be sitting at
      // this table -- a double tap on Join, the group's auto-join landing on
      // top of a tap, an invite link opened again -- or already be waiting
      // for the host to let it in. Everything above awaited, so a second
      // request from the same phone can arrive in that gap; and with no
      // account yet (sign-in still starting) there is no uid to match it on.
      // The connection itself is the proof: same socket, same seat.
      const already = socketIndex.get(socket.id);
      if (already && already.roomCode === code) {
        if (already.pending && room.pendingJoins && room.pendingJoins.has(already.playerId)) {
          ack && ack({ ok: true, pending: true, roomCode: code, playerId: already.playerId, needsAd: await needsAdToEnter(room, already.playerId, 'join', verifiedUid) });
          return;
        }
        const seat = !already.pending && room.players.get(already.playerId);
        if (seat && !seat.isBot) {
          // Sign-in finished since they sat down: the seat learns its
          // account, so a later join from a new connection finds it too.
          if (verifiedUid && !seat.firebaseUid && !findExistingSeat(room, verifiedUid, cleanName)) {
            seat.firebaseUid = verifiedUid;
            rememberPlayerUid(room, verifiedUid, already.playerId);
            if (room.seatUids && room.game && room.game.playerIds.includes(already.playerId)) room.seatUids[already.playerId] = verifiedUid;
          }
          seat.connected = true;
          room.allHumansDisconnectedAt = null;
          socket.join(code);
          ack && ack({ ok: true, roomCode: code, playerId: already.playerId, sessionToken: ensureSessionToken(seat), chatHistory: room.chatHistory });
          broadcastRoom(room);
          if (room.game) broadcastGameState(room);
          return;
        }
      }

      // Already have a chair at this table? Sit back down in it rather than
      // pulling up another one. See findExistingSeat() for why this matters
      // so much for permanent groups. Works in every phase, so it doubles as
      // a clean reconnect path mid-game.
      const existingId = findExistingSeat(room, verifiedUid, cleanName);
      if (existingId) {
        const p = room.players.get(existingId);
        p.socketId = socket.id;
        p.connected = true;
        // Back at the table -- hand control straight back rather than making
        // them watch their own cards auto-play for a turn or two.
        clearAbsenceStrikes(room, existingId);
        // Refresh the real name, but don't clobber a nickname they picked for
        // this table -- a wifi blip turning "Batman" back into "Mani" would
        // look like a bug.
        p.profileName = cleanName;
        if (!p.hasNickname) p.name = cleanName;
        p.platform = cleanPlatform(platform);
        room.allHumansDisconnectedAt = null; // a human is back
        rememberPlayerUid(room, verifiedUid, existingId);
        socketIndex.set(socket.id, { roomCode: code, playerId: existingId });
        socket.join(code);
        repairHost(room);
        ack && ack({ ok: true, roomCode: code, playerId: existingId, sessionToken: ensureSessionToken(p), chatHistory: room.chatHistory });
        broadcastRoom(room);
        if (room.game) broadcastGameState(room);
        return;
      }

      // No chair, but this account is already a player in the game that's
      // running -- an eliminated player who declined a rejoin and walked out
      // is the case this exists for. Put them back in their OWN seat rather
      // than minting a new one (see knownPlayerIdFor). They come back exactly
      // as they left: still eliminated, and still holding their one rejoin if
      // they never spent it, so they can ask the host again.
      const returningId = knownPlayerIdFor(room, verifiedUid);
      if (returningId) {
        let rp = room.players.get(returningId);
        if (!rp) {
          rp = { name: cleanName, isBot: false, firebaseUid: verifiedUid };
          room.players.set(returningId, rp);
        }
        if (!room.order.includes(returningId)) room.order.push(returningId);
        rp.socketId = socket.id;
        rp.connected = true;
        rp.profileName = cleanName;
        if (!rp.hasNickname) rp.name = cleanName;
        rp.platform = cleanPlatform(platform);
        rp.firebaseUid = verifiedUid;
        clearAbsenceStrikes(room, returningId);
        room.allHumansDisconnectedAt = null;
        socketIndex.set(socket.id, { roomCode: code, playerId: returningId });
        socket.join(code);
        repairHost(room);
        ack && ack({ ok: true, roomCode: code, playerId: returningId, sessionToken: ensureSessionToken(rp), chatHistory: room.chatHistory });
        broadcastRoom(room);
        broadcastGameState(room);
        return;
      }

      if (room.order.length >= 10) throw new Error('Room is full (max 10 players).');

      // Room hasn't started yet -- exactly the original behavior, join
      // straight into the lobby, no approval needed.
      if (room.phase === 'lobby') {
        const playerId = makePlayerId();
        room.players.set(playerId, { name: cleanName, socketId: socket.id, connected: true, isBot: false, firebaseUid: verifiedUid, platform: cleanPlatform(platform) });
        room.order.push(playerId);
        rememberPlayerUid(room, verifiedUid, playerId);
        Analytics.friendJoined(room);
        // A freshly-spun-up group room has no host yet (createRoomForGroup
        // leaves it null, since nobody was in it). repairHost also rescues
        // the case where the recorded host is an offline ghost, which is how
        // group rooms used to end up with nobody able to start a game.
        repairHost(room);
        socketIndex.set(socket.id, { roomCode: code, playerId });
        socket.join(code);
        ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
        broadcastRoom(room);
        return;
      }

      if (room.phase === 'starting') throw new Error('Game is starting -- try again in a few seconds.');
      if (room.phase === 'game_over') throw new Error('This game has already ended.');

      // Inside a permanent group, everybody holding the link is already a
      // member -- making them wait for someone to tap Admit is friction with
      // no benefit, and it's exactly the "6 in the group, 4 playing, other 2
      // want in" case. They're seated straight away and dealt in at the
      // start of the next round, the same way an admitted player is (see
      // startNextRound, which is the single place addPlayer happens).
      // Approval still applies to ad-hoc rooms, where a code could have
      // reached a stranger.
      if (room.groupCode) {
        const playerId = makePlayerId();
        room.players.set(playerId, { name: cleanName, socketId: socket.id, connected: true, isBot: false, firebaseUid: verifiedUid, platform: cleanPlatform(platform) });
        room.order.push(playerId);
        rememberPlayerUid(room, verifiedUid, playerId);
        repairHost(room);
        socketIndex.set(socket.id, { roomCode: code, playerId });
        socket.join(code);
        ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(room.players.get(playerId)), chatHistory: room.chatHistory });
        broadcastRoom(room);
        broadcastGameState(room);
        return;
      }

      // Mid-game join request: the room is actively 'playing'. Rather than
      // dropping straight in, this holds as a pending request the host has
      // to explicitly approve (see admit_join_request/ignore_join_request
      // below) -- privacy/consent for whoever's already at the table, same
      // idea as a meeting "waiting room". Not added to room.players/order
      // yet at all, so they don't show up anywhere in the UI until admitted.
      if (!room.pendingJoins) room.pendingJoins = new Map();
      // The same person asking again from a new connection (the app
      // reconnected, or they opened the link again while waiting): keep
      // their one place in line and move it to this connection, rather than
      // asking the host about them twice -- two "yes" taps were two seats.
      if (verifiedUid) {
        for (const [pid, req] of room.pendingJoins) {
          if (req.firebaseUid !== verifiedUid) continue;
          if (req.socketId && req.socketId !== socket.id) socketIndex.delete(req.socketId);
          req.socketId = socket.id;
          req.name = cleanName;
          req.platform = cleanPlatform(platform);
          socketIndex.set(socket.id, { roomCode: code, playerId: pid, pending: true });
          socket.join(code);
          ack && ack({ ok: true, pending: true, roomCode: code, playerId: pid, needsAd: await needsAdToEnter(room, pid, 'join', verifiedUid) });
          notifyHostOfJoinRequest(room);
          return;
        }
      }
      if (room.pendingJoins.size + room.order.length >= 10) throw new Error('Room is full (max 10 players).');
      const playerId = makePlayerId();
      const JOIN_REQUEST_TIMEOUT_MS = 120000; // 2 minutes -- see the "Waiting for host" screen client-side
      const timer = setTimeout(() => denyJoinRequest(room, playerId, 'timeout'), JOIN_REQUEST_TIMEOUT_MS);
      room.pendingJoins.set(playerId, {
        name: cleanName, firebaseUid: verifiedUid, socketId: socket.id, platform: cleanPlatform(platform), requestedAt: Date.now(), timer,
      });
      socketIndex.set(socket.id, { roomCode: code, playerId, pending: true });
      socket.join(code);
      // Whether an ad is involved has to travel with THIS ack. It is the
      // earliest moment the player can be told: until they tried to join we
      // did not know the game was already running, and until the server
      // checked we did not know whether they are exempt. They can still
      // cancel from the waiting screen, so this is disclosure BEFORE the
      // opt-in, not after -- the same rule the rejoin offer follows.
      const joinNeedsAd = await needsAdToEnter(room, playerId, 'join', verifiedUid);
      ack && ack({ ok: true, pending: true, roomCode: code, playerId, needsAd: joinNeedsAd });
      notifyHostOfJoinRequest(room);
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Creates a permanent named group and returns its code. Deliberately does
  // NOT create or join a room -- the client follows up with an ordinary
  // join_room using the code, which spins the room up via
  // createRoomForGroup() and promotes them to host. Keeping it that way
  // means there is exactly ONE join path in this file, so the mid-game
  // approval flow, room-full checks and host handover all keep working for
  // groups without a line of duplicated logic.
  socket.on('create_group', async ({ groupName, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'create_group')) throw new Error('Too many groups created too quickly. Please wait a moment.');
      if (isIpRateLimited(socket, 'create_room')) throw new Error('Too many rooms created from this network too quickly. Please wait a moment.');
      if (!db) throw new Error('Groups are unavailable right now. Please create a normal room instead.');
      const cleanName = (groupName || '').trim().slice(0, GROUP_NAME_MAX);
      if (cleanName.length < 2) throw new Error('Give your group a name (at least 2 characters).');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);

      // 5 letters from a 24-letter alphabet is ~8 million combinations, so a
      // clash is very unlikely -- but codes are reserved permanently, so
      // check and re-roll anyway. A silent collision would drop two families
      // into the same table and the same marathon.
      let code = makeGroupCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await db.collection('groups').doc(code).get();
        if (!existing.exists) break;
        code = makeGroupCode();
      }

      const nowIso = new Date().toISOString();
      await db.collection('groups').doc(code).set({
        name: cleanName,
        code,
        // Recorded so rename and delete can be restricted to the creator.
        // Membership itself stays open -- anyone with the code is in.
        adminUid: verifiedUid || null,
        createdAt: nowIso,
        members: {},
        // No marathon until an admin starts one (see MARATHON_DAY_OPTIONS).
        marathon: { active: false, points: {} },
        daily: { day: istDayKey(), points: {} },
        recent: [],
        champions: [],
      });
      invalidateGroupCache(code);
      console.log(`[Groups] Created "${cleanName}" -> ${code}`);
      ack && ack({ ok: true, code, name: cleanName });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Rename a group. Creator only -- membership is open to anyone with the
  // code, so without this restriction any passer-by could rename somebody's
  // family table. Updates the live room too, so anyone sitting in it sees the
  // new name without reloading.
  socket.on('rename_group', async ({ code, groupName, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'create_group')) throw new Error('Too many changes too quickly. Please wait a moment.');
      if (!db) throw new Error('Groups are unavailable right now.');
      const clean = (code || '').trim().toUpperCase();
      const newName = (groupName || '').trim().slice(0, GROUP_NAME_MAX);
      if (newName.length < 2) throw new Error('Give your group a name (at least 2 characters).');
      const group = await readGroup(clean);
      if (!group) throw new Error('Group not found.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid || group.adminUid !== verifiedUid) throw new Error('Only the person who created this group can rename it.');

      await db.collection('groups').doc(clean).set({ name: newName }, { merge: true });
      invalidateGroupCache(clean);   // or the old name is served for 20s
      const room = rooms.get(clean);
      if (room) { room.groupName = newName; broadcastRoom(room); }
      await broadcastGroup(clean);
      ack && ack({ ok: true, name: newName });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Delete a group and its marathon for everyone. Creator only, and
  // deliberately does NOT tear down a live room -- anyone mid-game plays to
  // the end; the record just stops existing afterwards.
  socket.on('delete_group', async ({ code, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'create_group')) throw new Error('Too many changes too quickly. Please wait a moment.');
      if (!db) throw new Error('Groups are unavailable right now.');
      const clean = (code || '').trim().toUpperCase();
      const group = await readGroup(clean);
      if (!group) throw new Error('Group not found.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid || group.adminUid !== verifiedUid) throw new Error('Only the person who created this group can delete it.');

      await db.collection('groups').doc(clean).delete();
      invalidateGroupCache(clean);   // a deleted group must not linger in cache
      clearTable(clean);
      const room = rooms.get(clean);
      // Unbind the live room so a finishing game can't resurrect a marathon
      // for a group that no longer exists (recordGroupGame no-ops with no
      // groupCode).
      if (room) { room.groupCode = null; room.groupName = null; broadcastRoom(room); }
      console.log(`[Groups] Deleted ${clean}`);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Full group state for the group screen. Also used by the join-by-code path
  // to show what you're about to walk into.
  socket.on('get_group', async ({ code, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'get_group')) throw new Error('Too many requests too quickly. Please wait a moment.');
      const clean = (code || '').trim().toUpperCase();
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      const payload = await groupPayload(clean, verifiedUid);
      if (!payload) throw new Error('Group not found.');
      ack && ack({ ok: true, group: payload });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Tells the server which groups this client is looking at, so it can be
  // counted as present and receive live updates. Sent on connect and whenever
  // the remembered-groups list changes.
  socket.on('watch_groups', async ({ codes, name, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'watch_groups')) throw new Error('Too many requests too quickly. Please wait a moment.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';
      const list = Array.isArray(codes) ? codes.slice(0, 20) : [];

      const wanted = new Set();
      for (const raw of list) {
        const c = String(raw || '').trim().toUpperCase();
        if (looksLikeGroupCode(c)) wanted.add(c);
      }

      // ----------------------------------------------------------------
      // Act on the DIFFERENCE, not a teardown-and-rebuild.
      //
      // This used to call removePresenceForSocket() and then re-add every
      // code, so an identical repeat call registered as a presence change in
      // every group and broadcast a group_update -- one Firestore read each
      // -- to every member. Paired with the client re-watching whenever it
      // received a group_update, that amplified without limit and is what
      // slowed the whole app down once groups shipped.
      //
      // Now nothing is broadcast unless somebody genuinely arrived or left.
      // ----------------------------------------------------------------
      const before = socketWatchedGroups.get(socket.id) || new Set();
      const changed = new Set();

      for (const c of before) {
        if (wanted.has(c)) continue;
        socket.leave(`g:${c}`);
        if (removePresenceFromGroup(c, socket.id)) changed.add(c);
      }
      for (const c of wanted) {
        if (!before.has(c)) socket.join(`g:${c}`);
        if (verifiedUid && addPresence(c, verifiedUid, cleanName, socket.id)) changed.add(c);
      }

      if (wanted.size) socketWatchedGroups.set(socket.id, wanted);
      else socketWatchedGroups.delete(socket.id);

      for (const c of changed) await broadcastGroup(c);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // The bell: "I want to play". Seats you at the table, makes you host if
  // you're first, and pings the group -- subject to the shared cooldown.
  socket.on('ring_bell', async ({ code, name, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'ring_bell')) throw new Error('Too many taps too quickly. Please wait a moment.');
      const clean = (code || '').trim().toUpperCase();
      const group = await readGroup(clean);
      if (!group) throw new Error('Group not found.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid) throw new Error('Could not identify you -- try again in a moment.');
      const cleanName = (name || '').trim().slice(0, 20) || 'Player';

      const { rang } = raiseHand(clean, verifiedUid, cleanName, (c) => { broadcastGroup(c); });
      if (rang) {
        // In-app ping for anyone with the group open. The push half (for
        // people who DON'T have the app open) is the FCM work still to come;
        // the mechanic doesn't change when it lands, it just reaches further.
        io.to(`g:${clean}`).emit('group_bell', { code: clean, byName: cleanName });
      }
      await broadcastGroup(clean);
      ack && ack({ ok: true, rang });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Start a marathon. Admin-only, fixed lengths, one at a time.
  socket.on('start_marathon', async ({ code, days, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'start_marathon')) throw new Error('Too many requests too quickly. Please wait a moment.');
      const clean = (code || '').trim().toUpperCase();
      if (!looksLikeGroupCode(clean)) throw new Error('Group not found.');
      if (!db) throw new Error('Not available right now.');
      const n = Number(days);
      // Validated against the same list the UI offers. The UI showing three
      // buttons is not a constraint -- anyone can emit this event directly.
      if (!MARATHON_DAY_OPTIONS.includes(n)) throw new Error('Pick 7, 14 or 30 days.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid) throw new Error('Could not identify you -- try again in a moment.');

      const ref = db.collection('groups').doc(clean);
      const now = Date.now();
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (!doc.exists) throw new Error('Group not found.');
        const data = doc.data() || {};
        // Enforced here, not merely hidden in the UI -- same rule as rename
        // and delete.
        if (data.adminUid && data.adminUid !== verifiedUid) {
          throw new Error('Only the group admin can start a marathon.');
        }
        const marathon = data.marathon || { active: false, points: {} };
        if (marathonRunning(marathon, now)) throw new Error('A marathon is already running.');
        // Starting the next one is the other moment an expired marathon gets
        // archived (see closeMarathon) -- otherwise a group that finishes a
        // marathon and immediately starts another would lose the champion.
        let champions = (data.champions || []).slice();
        if (marathonExpired(marathon, now)) {
          champions = closeMarathon(marathon, champions, data.members || {}).champions;
        }
        tx.set(ref, {
          marathon: {
            active: true,
            days: n,
            startedAt: now,
            endsAt: now + n * DAY_MS,
            startedByUid: verifiedUid,
            points: {},
          },
          champions,
        }, { merge: true });
      });
      invalidateGroupCache(clean);   // the countdown must appear immediately
      await broadcastGroup(clean);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Group chat. Lives in memory for 30 minutes -- see groupChats above for
  // why it deliberately never reaches Firestore.
  socket.on('group_chat_send', async ({ code, text, name, firebaseIdToken, mentions }, ack) => {
    try {
      if (isRateLimited(socket, 'group_chat_send')) throw new Error('You are sending messages too quickly. Please slow down.');
      const clean = (code || '').trim().toUpperCase();
      if (!looksLikeGroupCode(clean)) throw new Error('Group not found.');
      const group = await readGroup(clean);
      if (!group) throw new Error('Group not found.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid) throw new Error('Could not identify you -- try again in a moment.');
      // Same censor the in-room chat uses, so the two can't drift apart.
      const cleanText = censorText((text || '').toString().trim().slice(0, 300));
      if (!cleanText) throw new Error('Empty message.');

      const msg = {
        id: crypto.randomUUID(),
        uid: verifiedUid,
        name: (name || '').trim().slice(0, 20) || 'Player',
        text: cleanText,
        at: Date.now(),
        // Same rule as the table chat: ids, validated against real members.
        mentions: (Array.isArray(mentions) ? mentions : [])
          .map((x) => String(x || ''))
          .filter((uid) => (group.members || {})[uid] || onlineMembers(clean).has(uid))
          .slice(0, 8),
      };
      addGroupChat(clean, msg);
      // Pushed as a single message rather than by re-broadcasting the whole
      // group: a full group_update means a Firestore read, and paying for a
      // document read per chat message would be absurd.
      io.to(`g:${clean}`).emit('group_chat', { code: clean, msg });
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ------------------------------------------------------------------
  // THE MISSING STEP. Raising a hand puts you in the table QUEUE
  // (groupTables) -- an in-memory list of who wants to play. It does not put
  // you in the room. Nothing converted one into the other, so "Start Game"
  // took only the person who tapped it: the host landed in a lobby alone,
  // below the two-player minimum and unable to start, while everyone else
  // sat on the group screen with no button, because the "join" branch there
  // only appears once a game has actually been DEALT. Total deadlock, and
  // the whole reason groups didn't work.
  //
  // This pulls the queue into the room in one move: create the room if it
  // doesn't exist, then tell every seated member's client to join it. One tap
  // by the host, everyone arrives together.
  // ------------------------------------------------------------------
  socket.on('start_group_game', async ({ code, firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'start_group_game')) throw new Error('Too many requests too quickly. Please wait a moment.');
      const clean = (code || '').trim().toUpperCase();
      if (!looksLikeGroupCode(clean)) throw new Error('Group not found.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid) throw new Error('Could not identify you -- try again in a moment.');

      const table = getTable(clean);
      if (!table || !table.seats.length) throw new Error('Nobody is at the table yet.');
      // Whoever raised their hand first called the game. Enforced here, not
      // just hidden in the UI.
      const hostUid = tableHostUid(clean);
      if (hostUid && hostUid !== verifiedUid) {
        throw new Error('Only the person who called the game can start it.');
      }

      let room = rooms.get(clean);
      if (!room) room = await createRoomForGroup(clean);
      if (!room) throw new Error('Group not found.');

      // ----------------------------------------------------------------
      // Tell the seated members DIRECTLY, socket by socket.
      //
      // The first version broadcast to the whole group room and shipped a
      // seatUids list so each client could decide "is this for me?" -- which
      // meant the client had to know its own Firebase uid at that instant.
      // It often doesn't: LCAuth.getUser() returns whatever the auth state
      // callback has set so far, and it was observed returning null on a
      // client that was otherwise working fine. A member in that state was
      // silently skipped, which is exactly the reported bug -- the host went
      // in alone while everyone else sat there.
      //
      // The server already knows who is seated and which sockets belong to
      // them (groupPresence). Sending straight to those sockets removes the
      // guess: receiving the event IS the instruction, no matching needed.
      // ----------------------------------------------------------------
      const present = onlineMembers(clean);   // uid -> { name, sockets:Set }
      let notified = 0;
      for (const seat of table.seats) {
        const entry = present.get(seat.uid);
        if (!entry) continue;
        for (const sid of entry.sockets) {
          io.to(sid).emit('group_game_starting', { code: clean, roomCode: clean });
          notified++;
        }
      }
      // Fallback: presence knows nobody (all seats stale, or everyone
      // reconnected since raising a hand). A broad nudge with the seat list
      // is better than nobody moving -- clients match on it as before.
      if (!notified) {
        io.to(`g:${clean}`).emit('group_game_starting', {
          code: clean,
          roomCode: clean,
          seatUids: table.seats.map((s) => s.uid),
        });
      }
      console.log(`[Groups] ${clean} start -> notified ${notified} socket(s) of ${table.seats.length} seat(s)`);
      await broadcastGroup(clean);
      ack && ack({ ok: true, roomCode: clean });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Leave the table without leaving the group.
  socket.on('stand_down', async ({ code, firebaseIdToken }, ack) => {
    try {
      const clean = (code || '').trim().toUpperCase();
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (verifiedUid) standDown(clean, verifiedUid, (c) => { broadcastGroup(c); });
      await broadcastGroup(clean);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---- rejoin after elimination: the player asks ----
  socket.on('request_rejoin', ({ roomCode }, ack) => {
    try {
      if (isRateLimited(socket, 'request_rejoin')) throw new Error('Too many requests too quickly. Please wait a moment.');
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.roomCode !== roomCode) throw new Error('Not in this room.');
      const playerId = entry.playerId;

      // Solo-vs-bots has nobody who could approve it.
      if (!hasAnotherHuman(room)) throw new Error('Rejoining needs another player at the table.');
      // The engine owns the eligibility rules -- eliminated, between rounds,
      // not already used up, game still running.
      if (!room.game.canRejoin(playerId)) throw new Error('You cannot rejoin this game.');

      if (!room.pendingRejoins) room.pendingRejoins = new Map();
      if (room.pendingRejoins.has(playerId)) { ack && ack({ ok: true }); return; }

      const p = room.players.get(playerId);
      const score = room.game.rejoinScoreFor(playerId);
      room.pendingRejoins.set(playerId, {
        name: (p && p.name) || 'Player',
        score,
        askedAt: Date.now(),
        timer: setTimeout(() => {
          denyRejoin(room, playerId, 'No answer from the host.');
        }, REJOIN_DECISION_MS),
      });

      // Freeze the countdown NOW, before the host has even seen it -- the
      // scorecard hold is short and the decision must not race it.
      clearAutoNextRoundTimer(room);
      room.autoNextRoundAt = null;
      notifyHostOfRejoinRequests(room);
      broadcastRoom(room);
      broadcastGameState(room);
      ack && ack({ ok: true, score });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---- the player changes their mind ----
  socket.on('decline_rejoin', ({ roomCode }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.roomCode !== roomCode) throw new Error('Not in this room.');
      denyRejoin(room, entry.playerId, 'You chose to leave the game.');
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---- the host decides ----
  socket.on('respond_rejoin', ({ roomCode, playerId, accept }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== room.hostPlayerId) throw new Error('Only the host can answer that.');
      if (!room.pendingRejoins || !room.pendingRejoins.has(playerId)) {
        throw new Error('That request is no longer waiting.');
      }

      if (!accept) {
        denyRejoin(room, playerId, 'The host declined.');
        ack && ack({ ok: true });
        return;
      }

      // Re-check rather than trusting the request: rounds, eliminations and
      // players can all have moved between asking and answering.
      if (!room.game.canRejoin(playerId)) {
        denyRejoin(room, playerId, 'That is no longer possible.');
        throw new Error('That player can no longer rejoin.');
      }

      // Approval and seating are two steps now (see recordAdGrant). Whether
      // this player watches an ad first is decided here, server-side -- the
      // client is told what to do, never asked.
      const seatP = room.players.get(playerId);
      const uid = seatP && seatP.firebaseUid;
      clearRejoinRequest(room, playerId);
      notifyHostOfRejoinRequests(room);

      needsAdToEnter(room, playerId, 'rejoin', uid).then((needsAd) => {
        if (!needsAd) {
          seatRejoiner(room, playerId);
          return;
        }
        recordAdGrant(room, playerId, 'rejoin', null);
        // Only to the player whose seat it is. Nobody else at the table needs
        // to know, and the host must not be told to wait on an advert.
        if (seatP && seatP.socketId) {
          io.to(seatP.socketId).emit('ad_required', { kind: 'rejoin', roomCode: room.code });
        }
        broadcastRoom(room);
      }).catch((e) => {
        // Never strand an approved player behind a failed lookup -- seat them.
        console.warn('[ads] rejoin gate failed, seating without an ad:', e.message);
        seatRejoiner(room, playerId);
      });

      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('admit_join_request', ({ roomCode, playerId }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const hostEntry = socketIndex.get(socket.id);
      if (!hostEntry || hostEntry.playerId !== room.hostPlayerId) throw new Error('Only the host can admit players.');
      if (!room.pendingJoins || !room.pendingJoins.has(playerId)) throw new Error('That request is no longer waiting.');
      const req = room.pendingJoins.get(playerId);
      clearTimeout(req.timer);
      room.pendingJoins.delete(playerId);
      const uid = req.firebaseUid;

      // Same two-step as rejoin: approval here, seating in seatAdmittedPlayer,
      // possibly with a rewarded ad in between. Decided server-side.
      needsAdToEnter(room, playerId, 'join', uid).then((needsAd) => {
        if (!needsAd) {
          seatAdmittedPlayer(room, playerId, req);
          return;
        }
        recordAdGrant(room, playerId, 'join', req);
        if (req.socketId) {
          io.to(req.socketId).emit('ad_required', { kind: 'join', roomCode: room.code });
        }
        notifyHostOfJoinRequest(room);
        broadcastRoom(room);
      }).catch((e) => {
        console.warn('[ads] join gate failed, seating without an ad:', e.message);
        seatAdmittedPlayer(room, playerId, req);
      });

      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // The requester backing out of their own still-pending request (tapping
  // Cancel on the "Waiting for host" screen) -- distinct from the host's
  // ignore_join_request below, but shares the same cleanup path.
  socket.on('cancel_join_request', ({ roomCode, playerId }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== playerId) throw new Error('Not your request.');
      denyJoinRequest(room, playerId, 'cancelled');
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('ignore_join_request', ({ roomCode, playerId }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const hostEntry = socketIndex.get(socket.id);
      if (!hostEntry || hostEntry.playerId !== room.hostPlayerId) throw new Error('Only the host can respond to join requests.');
      denyJoinRequest(room, playerId, 'declined');
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Seats a player who has just finished a rewarded ad (or who skipped it
  // because they own Remove Ads -- the client decides that, see needsAdToEnter).
  //
  // The caller's identity comes from socketIndex, NOT the payload, so this
  // cannot be used to seat somebody else. The only thing the client supplies
  // is which of the two rewards it is claiming.
  socket.on('claim_ad_reward', ({ roomCode, kind }, ack) => {
    try {
      if (isRateLimited(socket, 'claim_ad_reward')) throw new Error('Too many requests. Please wait a moment.');
      const room = rooms.get((roomCode || '').trim().toUpperCase());
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      if (kind !== 'rejoin' && kind !== 'join') throw new Error('Unknown reward.');

      const grant = takeAdGrant(room, entry.playerId, kind);
      // One message for "no approval", "wrong kind" and "expired" -- a claim
      // that failed should not tell a prober which part it got right.
      if (!grant) throw new Error('That is no longer available. Please ask again.');

      const seated = kind === 'rejoin'
        ? seatRejoiner(room, entry.playerId)
        : seatAdmittedPlayer(room, entry.playerId, grant.payload);
      // For the reports: this seat was paid for with an ad (join or rejoin).
      if (seated) {
        const sp = room.players.get(entry.playerId);
        if (sp && kind === 'join') sp.joinedViaAd = true;
        if (kind === 'rejoin') Analytics.adSeat(room, entry.playerId);
      }

      // The table has been held up waiting for this ad; let it move again.
      if (!rejoinRequestsPending(room) && !adGrantsPending(room)) rearmAutoNextRound(room);
      ack && ack({ ok: !!seated });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('rejoin', ({ roomCode, playerId, sessionToken }, ack) => {
    try {
      const code = (roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || !room.players.has(playerId)) throw new Error('Session expired, please join again.');
      const p = room.players.get(playerId);
      // THE AUTHORIZATION CHECK. Before this existed, `room.players.has(playerId)`
      // above was the ONLY gate -- and since every client is handed every
      // playerId in turnOrder, that gate stopped nobody. See the note by
      // makeSessionToken() for the full chain.
      //
      // Deliberately one generic message for "no token", "wrong token" and
      // "no such seat": the reply must not tell a prober which part they got
      // right. A seat with no token at all (pre-fix session, or a bot) can
      // never be claimed this way.
      if (p.isBot || !sessionTokenMatches(p.sessionToken, sessionToken)) {
        throw new Error('Session expired, please join again.');
      }
      // The mobile watchdog on the client calls 'rejoin' every few seconds
      // as a routine "are we still connected" ping, even while the socket
      // never actually dropped. If we replayed the game_starting sequence
      // on every one of those pings, a deal animation running longer than
      // the ping interval would get interrupted and restarted mid-flight --
      // exactly the "distributes 6-7 cards, then restarts and does 13"
      // symptom. Only replay the sequence (or resend state) when this is a
      // genuinely NEW connection for this player, not a same-socket ping.
      const isFreshReconnect = p.socketId !== socket.id || !p.connected;
      if (!p.connected) Analytics.reconnected(room, playerId);
      p.socketId = socket.id;
      // If this reconnecting player is the host and someone's currently
      // waiting to be let in, re-send the banner -- otherwise a host who
      // refreshes mid-request would lose it until the next unrelated change.
      if (playerId === room.hostPlayerId && room.pendingJoins && room.pendingJoins.size) {
        notifyHostOfJoinRequest(room);
      }
      p.connected = true;
      room.allHumansDisconnectedAt = null; // a human is back -- cancel any pending abandoned-room cleanup
      socketIndex.set(socket.id, { roomCode: code, playerId });
      socket.join(code);
      ack && ack({ ok: true, roomCode: code, playerId, sessionToken: ensureSessionToken(p), chatHistory: room.chatHistory });
      broadcastRoom(room);
      // Their solo game was holding for them -- carry on (see soloPlayerAway).
      // Not when it is held for missed turns: a reconnect is not a person
      // tapping "Continue" (an app in the background reconnects by itself).
      if (room.awayPaused && !room.idlePause) resumeSoloGame(room);
      if (!isFreshReconnect) return; // just a keepalive ping -- client already has everything
      // Don't leak hands/joker/open-card to a reconnecting client while the
      // countdown/deal/reveal sequence is still in progress for everyone
      // else -- re-play the sequence for them instead so they don't skip it.
      if (room.game && room.phase === 'starting') {
        const dealOrder = (room.game.turnOrder && room.game.turnOrder.length) ? room.game.turnOrder : room.order;
        io.to(socket.id).emit('game_starting', {
          countdownMs: COUNTDOWN_MS,
          introMs: typeof room.currentIntroMs === 'number' ? room.currentIntroMs : introMsForRound(room.game.roundNumber),
          deckCount: deckCountForPlayers(dealOrder.length),
          dealMs: room.currentDealMs || DEAL_PASSES * dealOrder.length * DEAL_FLIGHT_MS,
          dealPasses: DEAL_PASSES,
          revealMs: REVEAL_MS,
          roundNumber: room.game.roundNumber,
          eliminationScore: room.game.eliminationScore,
          players: dealOrder.map((pid) => ({ playerId: pid, name: room.players.get(pid).name })),
        });
      } else if (room.game) {
        const state = room.game.getPublicState(playerId);
        state.turnDeadline = room.turnDeadline || null;
        addTwoCounts(room, state);
        io.to(socket.id).emit('game_state', state);
      }
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---- Bots at a shared table (Oct 2026) ----
  // A two-player game is thin; the host can pad it out. Deliberately NOT
  // automatic and NOT tied to how many people are in the room -- the host
  // decides, and can change their mind right up until the deal.
  //
  // Lobby only. Once a round is dealt the deck count is fixed by the number of
  // players (see deckCountForPlayers), so a bot appearing mid-game would change
  // the size of the shoe everyone is counting against.
  socket.on('add_bot', ({ roomCode }, ack) => {
    try {
      if (isRateLimited(socket, 'add_bot')) throw new Error('Too many changes too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== room.hostPlayerId) throw new Error('Only the host can add bots.');
      if (room.phase !== 'lobby') throw new Error('Bots can only be added before the game starts.');
      // The one hard limit: seats. Not a rule about how many humans are
      // present -- that is the host's call.
      if (room.order.length >= 10) throw new Error('Table is full (max 10 players).');

      addBotToRoom(room);
      Analytics.botAdded(room);
      broadcastRoom(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Difficulty is a property of the ROOM, not of each bot. The host sets it,
  // same as the elimination score and admitting players, and it re-assigns the
  // bots already seated -- nothing has been dealt, so there is no cost.
  socket.on('set_bot_difficulty', ({ roomCode, level }, ack) => {
    try {
      if (isRateLimited(socket, 'add_bot')) throw new Error('Too many changes too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== room.hostPlayerId) throw new Error('Only the host can change bot difficulty.');
      if (room.phase !== 'lobby') throw new Error('Difficulty can only be changed before the game starts.');

      room.botDifficulty = cleanBotDifficulty(level);
      reassignBotArchetypes(room);
      broadcastRoom(room);
      ack && ack({ ok: true, level: room.botDifficulty });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Removes one bot -- the most recently seated, so repeated taps peel them
  // off in the reverse of the order they were added. A specific botId can be
  // passed to remove a particular one from the player list.
  socket.on('remove_bot', ({ roomCode, botId }, ack) => {
    try {
      if (isRateLimited(socket, 'add_bot')) throw new Error('Too many changes too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== room.hostPlayerId) throw new Error('Only the host can remove bots.');
      if (room.phase !== 'lobby') throw new Error('Bots can only be removed before the game starts.');

      let target = null;
      if (botId) {
        const p = room.players.get(botId);
        // Checked rather than trusted: this id comes from the client, and
        // without the isBot test it would be a way for the host to remove a
        // real player from the table with no warning.
        if (p && p.isBot) target = botId;
      } else {
        for (let i = room.order.length - 1; i >= 0; i--) {
          const p = room.players.get(room.order[i]);
          if (p && p.isBot) { target = room.order[i]; break; }
        }
      }
      if (!target) throw new Error('No bots to remove.');

      room.players.delete(target);
      room.order = room.order.filter((id) => id !== target);
      broadcastRoom(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('start_game', ({ roomCode, eliminationScore }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      // ANY player at the table can start the game (Sept 2026), not just the
      // host. The case that forced this: six people in a group, four of them
      // free right now -- those four shouldn't have to wait on whoever
      // happens to hold the host flag, especially since that person might
      // not even be playing tonight. Whoever taps Start also picks the max
      // score, for the same reason: binding it to a host who isn't at the
      // table would just move the deadlock somewhere else.
      const entry = socketIndex.get(socket.id);
      if (!entry || !room.players.has(entry.playerId)) throw new Error('You are not in this room.');
      if (room.order.length < 2) throw new Error('Need at least 2 players.');
      if (room.order.length > 10) throw new Error('Maximum 10 players.');

      let maxScore = DEFAULT_ELIMINATION_SCORE;
      if (eliminationScore !== undefined && eliminationScore !== null) {
        if (!MAX_SCORE_OPTIONS.includes(Number(eliminationScore))) throw new Error('Invalid max score option.');
        maxScore = Number(eliminationScore);
      }

      // Cards are dealt on the server right away (the engine has no notion of
      // "not yet dealt"), but we deliberately withhold the full game_state
      // broadcast -- which is what actually reveals hands/joker/open card to
      // clients -- until the countdown + live-deal animation has played out.
      clearAllRejoinRequests(room);
      room.game = new LeastCountGame(room.order.slice(), maxScore);
      room.statsRecorded = false;
      // Rating: fresh for every game.
      resetRatingState(room);
      room.game.startRound();
      Analytics.gameStarted(room);
      // Per-round counters for the bots' anti-stall overrides (see
      // botDeclareThreshold). Reset with the deal, or a patient bot would
      // inherit last round's turn count and give up being patient immediately.
      resetBotTurnCounts(room);
      beginStartSequence(room, roomCode);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('play_turn', ({ roomCode, cardIds }, ack) => {
    try {
      if (isRateLimited(socket, 'play_turn')) throw new Error('Too many actions too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Game not active.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      room.game.playTurn(entry.playerId, cardIds || []);
      clearAbsenceStrikes(room, entry.playerId);
      // Tutorial round 1: the bots wait while the learner reads what just happened.
      if (room.tutorial && room.game.roundNumber === 1) room.tutorial.hold = true;
      revealDrawIfAny(room);
      emitLogBasedReactions(room, roomCode);
      checkLowCardReaction(room, roomCode, entry.playerId);
      if (room.game.roundOver || room.game.gameOver) clearTurnTimer(room);
      else scheduleTurnTimer(room);
      broadcastGameState(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // "I'm back" (Nov 2026): the button a player sees once a bot has taken
  // their seat for missing three turns in a row, or once their solo game has
  // paused for the same reason. Hands the seat straight back.
  socket.on('im_back', (_payload, ack) => {
    try {
      if (isRateLimited(socket, 'im_back')) throw new Error('Too many actions too quickly. Please slow down.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      const room = rooms.get(entry.roomCode);
      if (!room) throw new Error('Room not found.');
      const p = room.players.get(entry.playerId);
      if (!p || p.isBot) throw new Error('Not a player seat.');
      const wasOnBot = !!p.botMode;
      clearAbsenceStrikes(room, entry.playerId);   // also lifts a solo pause
      // Their own turn, ticking at bot pace: a full clock again.
      const g = room.game;
      if (wasOnBot && g && !g.roundOver && !g.gameOver && room.phase !== 'starting'
          && g.currentPlayer() === entry.playerId) {
        scheduleTurnTimer(room);
      }
      broadcastRoom(room);
      if (room.game) broadcastGameState(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // "Help me play" -- bots-mode-only assist. Reuses the exact same decision
  // logic the bots themselves act on (autoPickDiscard/declare threshold), but
  // returns it as a suggestion for the requesting human instead of playing it
  // automatically. Gated to solo-vs-bots rooms only (no other real player at
  // the table) so it can never give one human an edge over another in a real
  // match, and to the requester's own turn only.
  socket.on('request_hint', ({ roomCode }, ack) => {
    try {
      if (isRateLimited(socket, 'request_hint')) throw new Error('Too many actions too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Game not active.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      const pid = entry.playerId;
      const game = room.game;
      if (game.currentPlayer() !== pid) throw new Error('Hints are only available on your own turn.');

      const realPlayers = room.order.filter((id) => !room.players.get(id).isBot);
      if (realPlayers.length !== 1 || realPlayers[0] !== pid) {
        throw new Error('Hints are only available in a solo game against bots.');
      }

      const hand = game.hands[pid] || [];
      let hint;
      if (game.chainCount > 0) {
        const two = hand.find((c) => c.rank === '2');
        hint = two
          ? { type: 'discard', cardIds: [two.id], reason: 'Play your 2 to pass the +2 penalty on instead of taking it.' }
          : { type: 'take_penalty', cardIds: [], reason: `You don't have a 2 -- take the ${game.chainCount * 2}-card penalty now.` };
      } else {
        const myValue = handValue(hand, game.roundJokerRank);
        if (myValue <= DECLARE_MAX_VALUE) {
          hint = { type: 'declare', cardIds: [], reason: `Your hand is worth ${myValue} -- low enough to declare "Least Count!" now.` };
        } else {
          const cardIds = game.autoPickDiscard(pid);
          const chosen = hand.filter((c) => cardIds.includes(c.id));
          const rank = chosen[0] && chosen[0].rank;
          const plural = chosen.length > 1 ? 's' : '';
          const openCard = game.discardPile[game.discardPile.length - 1];
          const matchesOpen = openCard && rank === openCard.rank;
          const groupValue = chosen.reduce((sum, c) => sum + cardValue(c, game.roundJokerRank), 0);
          hint = matchesOpen
            ? { type: 'discard', cardIds, reason: `Discard your ${rank}${plural} -- it matches the open card, so no penalty card.` }
            : { type: 'discard', cardIds, reason: `No match for the open card. Release your ${rank}${plural} (worth ${groupValue} pts) -- your highest-value group, so it costs you the least.` };
        }
      }
      ack && ack({ ok: true, hint });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('declare', ({ roomCode }, ack) => {
    try {
      if (isRateLimited(socket, 'declare')) throw new Error('Too many actions too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Game not active.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      room.game.declare(entry.playerId);
      clearAbsenceStrikes(room, entry.playerId);
      onRoundEnded(room); // stops the turn timer, then either records the
                          // finished game or arms the auto-advance countdown
      const newlyEliminated = (room.game.lastRoundResult && room.game.lastRoundResult.newlyEliminated) || [];
      for (const id of newlyEliminated) emitSeatReaction(roomCode, 'eliminated', id);
      broadcastRoom(room);
      broadcastGameState(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('next_round', ({ roomCode, eliminationScore }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Game not active.');
      const entry = socketIndex.get(socket.id);
      // Anyone seated can start the next round (Sept 2026) -- consistent
      // with start_game, and largely moot now that the round advances on a
      // timer anyway. This is the "everyone's ready, skip the countdown"
      // path, so gating it on one person only ever caused waiting.
      if (!entry || !room.players.has(entry.playerId)) throw new Error('You are not in this room.');
      if (!room.game.roundOver) throw new Error('Round is still in progress.');
      if (room.game.gameOver) throw new Error('Game is already over.');
      // Checked here as well as inside startNextRound purely for the message.
      // Without it the refusal surfaced as "Round is no longer waiting to
      // start", which tells the tapper nothing and looks like a glitch.
      expireAdGrants(room);
      if (adGrantsPending(room)) throw new Error('Waiting for a player to take their seat.');
      // Same for an unanswered rejoin request: it used to fall through to
      // "Round is no longer waiting to start", which the app read as "the
      // round is starting anyway" and closed the scorecard on a dead table.
      if (rejoinRequestsPending(room)) throw new Error('Waiting for the host to answer a rejoin request.');

      // This is now the host's "Start now" override, not the only way a round
      // can begin -- the auto-advance countdown (scheduleAutoNextRound) starts
      // it on a timer regardless. startNextRound() cancels that timer as its
      // first act, so a host tapping just as the countdown expires can't deal
      // two rounds. Whichever fires first wins; the loser no-ops because
      // roundOver is already false by then.
      if (!startNextRound(room, eliminationScore)) throw new Error('Round is no longer waiting to start.');
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Change the max score between rounds, applied the moment it is picked
  // (Oct 2026). It used to travel only inside next_round -- that is, only when
  // somebody tapped "Start Now". But the round normally starts on the
  // countdown, and that path carries no max score at all, so in a bot game
  // (nobody else to tap it, and no reason to) a new max score could never take
  // effect. Applying it here means it holds however the next round begins.
  // Same permission as next_round: anyone seated at the table.
  socket.on('set_max_score', ({ roomCode, eliminationScore } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'set_max_score')) throw new Error('Too many changes too quickly. Please wait a moment.');
      const room = rooms.get(roomCode);
      if (!room || !room.game) throw new Error('Game not active.');
      const entry = socketIndex.get(socket.id);
      if (!entry || !room.players.has(entry.playerId)) throw new Error('You are not in this room.');
      if (room.game.gameOver) throw new Error('Game is already over.');
      if (!room.game.roundOver) throw new Error('The max score can only be changed between rounds.');
      const n = Number(eliminationScore);
      if (!MAX_SCORE_OPTIONS.includes(n)) throw new Error('Invalid max score option.');
      if (n !== room.game.eliminationScore) {
        // Refuses anything not above the current highest score.
        room.game.setEliminationScore(n);
        broadcastGameState(room);
      }
      ack && ack({ ok: true, eliminationScore: room.game.eliminationScore });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('new_game', ({ roomCode }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry || entry.playerId !== room.hostPlayerId) throw new Error('Only the host can start a new game.');
      clearTurnTimer(room);
      clearStartSequenceTimers(room);
      clearAutoNextRoundTimer(room); // never leave an auto-advance armed on a torn-down/reset room
      room.game = null;
      room.phase = 'lobby';
      room.lastRatingUpdate = null;
      broadcastRoom(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Share result (Dec 2026): the phone sends the picture it drew of the
  // finished game, and gets back the /r/<id> link to share. Only a player
  // seated at a table whose game has ended may send one, and the words on the
  // preview come from this server's copy of the game (game/resultCards.js).
  socket.on('result_card', ({ roomCode, image } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'result_card')) throw new Error('Too many shares too quickly. Please wait a moment.');
      const room = rooms.get(roomCode);
      const entry = socketIndex.get(socket.id);
      if (!room || !entry || entry.roomCode !== room.code || !room.players.has(entry.playerId)) {
        throw new Error('Not at this table.');
      }
      const game = room.game;
      if (!game || !game.gameOver) throw new Error('The game has not finished.');
      const buf = ResultCards.decodeJpeg(image);
      if (!buf) throw new Error('Could not use that picture.');
      let gameKey = shareKeyOfGame.get(game);
      if (!gameKey) { gameKey = crypto.randomBytes(6).toString('hex'); shareKeyOfGame.set(game, gameKey); }
      const nameOf = (pid) => (room.players.get(pid) ? room.players.get(pid).name : 'Player');
      const words = ResultCards.describeResult(game, nameOf, entry.playerId);
      const id = resultCards.put(`${gameKey}:${entry.playerId}`, {
        image: buf,
        title: words.title,
        description: words.description,
        target: room.groupCode ? `/?g=${encodeURIComponent(room.groupCode)}` : '/',
      });
      ack && ack({ ok: true, id });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('leave_room', ({ roomCode }, ack) => {
    try {
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      const playerId = entry.playerId;

      if (room.phase === 'starting') {
        throw new Error('Cannot leave while the game is starting. Wait for it to finish.');
      }
      // The mid-round hold applies only to players actually IN the hand.
      // An eliminated player is a spectator: no cards dealt, not in the turn
      // rotation, nothing about the round depends on them -- so making them
      // sit through a hand they aren't playing was pure obstruction. They
      // were the people most likely to want out, and the only ones who
      // couldn't go. (isSpectator covers quit too, though that one can't
      // reach here.)
      const spectating = room.game && room.game.isSpectator(playerId);

      // Solo-vs-bots is exempt from the mid-round hold entirely (Oct 2026).
      //
      // The hold exists to protect the OTHER people at the table: you cannot
      // pull a hand out of a live round that three other humans are playing.
      // When the only other players are bots there is nobody to protect, so
      // the rule was doing nothing but making someone sit through a round
      // against bots they had already decided to stop playing.
      //
      // Measured on the humans still seated, not on how the room was created:
      // a solo room someone was later admitted into is a real multiplayer game
      // and keeps the hold, while a multiplayer game everyone else has left is
      // effectively solo and does not.
      const humansSeated = room.order.filter((id) => {
        const pl = room.players.get(id);
        return pl && !pl.isBot;
      });
      const soloVsBots = humansSeated.length === 1 && humansSeated[0] === playerId;

      if (room.phase === 'playing' && room.game && !room.game.roundOver && !spectating && !soloVsBots) {
        throw new Error('Cannot leave in the middle of a round. Wait for it to finish.');
      }

      // A pending rejoin offer belonging to someone who is walking out has to
      // go with them, or rejoinRequestsPending() keeps returning true and
      // startNextRound() refuses to fire -- the table would sit frozen
      // waiting on a decision from a player who has already left. Safe to
      // call unconditionally; it's a no-op when there's nothing pending.
      clearRejoinRequest(room, playerId);

      // Before anything is torn down: if they played real rounds and are
      // walking out of an unfinished game, leave a trace. Solo rooms are
      // deleted a few lines below, so this is the last moment the evidence
      // exists at all.
      recordPartialActivity(room, playerId, { leaving: true });
      Analytics.playerLeft(room, playerId);
      if (socket.data) { socket.data.lastMode = room.mode || 'friends'; socket.data.lastModeAt = Date.now(); }

      // Only ask the game engine to remove the player if the game is still
      // going - if it already ended (e.g. because the last leave dropped the
      // active count to 1), removePlayer() would throw and wrongly block
      // this person from leaving a finished game.
      // Skipped when the last human is walking out of a solo game mid-round.
      // removePlayer() enforces the same between-rounds rule the gate above
      // just waived, so calling it here would throw "Cannot leave in the middle
      // of a round" and trap the player after all -- the exemption would have
      // looked like it worked and then failed one line later.
      //
      // Nothing is lost by skipping it: the room is deleted a few lines below,
      // so the engine state it would have updated is about to stop existing.
      const binningSoloRoom = soloVsBots && room.game && !room.game.roundOver;
      if (room.game && !room.game.gameOver && !binningSoloRoom) {
        room.game.removePlayer(playerId);
        if (room.game.gameOver) { room.phase = 'game_over'; recordGameResult(room, { notifySocketId: socket.id }); }
        // Rating (Nov 2026): if this leaves no person in the game -- a solo
        // table between rounds, or the last of several people -- it is rated
        // now, while the leaver can still be read (the room may be deleted
        // below). A no-op while anyone else is still playing.
        else recordRatings(room, { notifySocketId: socket.id });
      } else if (binningSoloRoom && !room.game.gameOver) {
        // Walking out of a solo game mid-round. The engine can't take them out
        // of a live hand, but their place is settled -- they left, so last --
        // and once the room is gone there is nothing left to rate. (Someone
        // already knocked out keeps that place; theirs was rated back then.)
        if (!room.game.isSpectator(playerId)) room.game._recordExit(playerId, 'quit');
        recordRatings(room, { force: true, notifySocketId: socket.id });
      }

      room.players.delete(playerId);
      room.order = room.order.filter((id) => id !== playerId);
      socketIndex.delete(socket.id);
      socket.leave(roomCode);

      // Also clean up a solo room once no human is left in it -- bots never
      // leave on their own, so without this a solo player leaving would
      // otherwise leak a room that lingers forever with only bots in it.
      const noHumansLeft = room.order.every((id) => room.players.get(id).isBot);
      if (room.order.length === 0 || noHumansLeft) {
        clearTurnTimer(room);
        clearStartSequenceTimers(room);
        clearAutoNextRoundTimer(room); // never leave an auto-advance armed on a torn-down/reset room
        // The last person is gone from a game the bots were still playing:
        // nobody can come back to it now, so it is rated as it stands (each
        // person's own exit is already on record). A no-op if it was rated.
        if (room.game && !room.game.gameOver) recordRatings(room, { force: true, notifySocketId: socket.id });
        Analytics.roomClosed(room);
        rooms.delete(roomCode);
        ack && ack({ ok: true });
        return;
      }

      if (room.hostPlayerId === playerId) {
        const nextHost = pickNextHost(room, playerId);
        if (nextHost) room.hostPlayerId = nextHost;
      }

      // Refresh the host's pending-request list (the leaver's row has to
      // disappear from it) and re-arm the countdown if theirs was the last
      // decision the table was waiting on. scheduleAutoNextRound() no-ops
      // unless the round is genuinely over, so this is safe on both the
      // mid-round spectator exit and the ordinary between-rounds one.
      // Armed BEFORE the broadcasts below so they carry the countdown, and it
      // keeps the round's own deadline: someone leaving the scorecard no
      // longer pushes everyone else's next round back.
      notifyHostOfRejoinRequests(room);
      if (!rejoinRequestsPending(room) && !adGrantsPending(room)) scheduleAutoNextRound(room);
      broadcastRoom(room);
      if (room.game) broadcastGameState(room);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Table nickname. Friends rename themselves for a laugh between rounds --
  // this changes what the table sees and nothing else. The saved profile name
  // is untouched, so it lasts for this room only, and the group leaderboard
  // still records the real one (see recordGroupGame).
  // Change your face without leaving the table. Same shape and the same
  // ownership rule as set_name below: the seat is taken from THIS socket's
  // own index entry, so there is no playerId in the payload to forge.
  // ---------------------------------------------------------------------------
  // "I'll leave when this round ends" (Oct 2026).
  //
  // The leave itself still happens client-side the moment the round is over --
  // the server won't take a mid-round exit from anyone still in the hand (see
  // leave_room). This only lets the rest of the table know it's coming, so a
  // chair doesn't simply empty at the next deal. `leaving: false` means they
  // tapped Stay. Nothing is stored: it's a heads-up, not state.
  // ---------------------------------------------------------------------------
  socket.on('announce_leave', ({ roomCode, leaving } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'announce_leave')) throw new Error('Too many changes too quickly. Please wait a moment.');
      const entry = socketIndex.get(socket.id);
      // The socket's OWN seat, never the code it sent -- nobody can announce
      // on behalf of somebody else, or into a room they aren't in.
      if (!entry || entry.roomCode !== roomCode) throw new Error('Not in a room.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const p = room.players.get(entry.playerId);
      if (!p) throw new Error('Not seated.');
      if (!room.game || room.phase !== 'playing' || room.game.roundOver) throw new Error('No round in progress.');
      // The whole room, the way every broadcast here goes; the sender's own
      // client ignores its own id.
      io.to(roomCode).emit('player_leaving', { playerId: entry.playerId, name: p.name, leaving: !!leaving });
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('set_name', ({ roomCode, name }, ack) => {
    try {
      if (isRateLimited(socket, 'set_name')) throw new Error('Too many changes too quickly. Please wait a moment.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      // Taken from the socket's OWN seat, which is what makes renaming
      // somebody else impossible rather than merely hidden in the UI.
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      const p = room.players.get(entry.playerId);
      if (!p) throw new Error('Not seated.');
      // Same censor as chat. A free-text name box is exactly where someone
      // tries something rude, and unlike a chat line it then sits on the
      // table for the rest of the game.
      const cleanName = censorText((name || '').toString().trim().slice(0, 20));
      if (!cleanName) throw new Error('Enter a name.');
      if (!p.profileName) p.profileName = p.name;
      p.name = cleanName;
      p.hasNickname = cleanName !== p.profileName;
      broadcastRoom(room);
      if (room.game) broadcastGameState(room);
      ack && ack({ ok: true, name: cleanName });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('chat_message', ({ roomCode, type, text, gifUrl, mentions }, ack) => {
    try {
      if (isRateLimited(socket, 'chat_message')) throw new Error('You are sending messages too quickly. Please slow down.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');

      const player = room.players.get(entry.playerId);
      const msg = {
        id: crypto.randomUUID(),
        playerId: entry.playerId,
        name: player ? player.name : '?',
        ts: Date.now(),
      };

      if (type === 'gif') {
        const cleanUrl = (gifUrl || '').toString().trim().slice(0, 500);
        if (!cleanUrl) throw new Error('No GIF selected.');
        // Only allow actual Giphy media links through, not arbitrary URLs.
        if (!/^https:\/\/media\d*\.giphy\.com\//.test(cleanUrl)) throw new Error('Invalid GIF link.');
        msg.type = 'gif';
        msg.gifUrl = cleanUrl;
      } else {
        const cleanText = censorText((text || '').toString().trim().slice(0, 300));
        if (!cleanText) throw new Error('Empty message.');
        msg.type = 'text';
        msg.text = cleanText;
        // Mentions travel as player IDS, never names -- two people at one
        // table can share a name, and a text match would light up for both or
        // neither. Validated against who is actually seated, so a crafted
        // payload can't fabricate one.
        msg.mentions = (Array.isArray(mentions) ? mentions : [])
          .map((x) => String(x || ''))
          .filter((id) => room.players.has(id))
          .slice(0, 8);
      }

      room.chatHistory.push(msg);
      if (room.chatHistory.length > CHAT_HISTORY_LIMIT) room.chatHistory.shift();
      io.to(roomCode).emit('chat_message', msg);
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // A player flagging another player's message. Deliberately not something
  // that takes automatic action (no auto-mute/auto-kick) -- it just records
  // the report to Firestore's "reports" collection so it can be reviewed by
  // hand, since there's no live moderator watching every room. Falls back to
  // a server log line if Firestore isn't connected, so nothing is silently
  // lost either way.
  socket.on('report_player', ({ roomCode, reportedPlayerId, reportedName, messageType, messageText }, ack) => {
    try {
      if (isRateLimited(socket, 'report_player')) throw new Error('Too many reports too quickly. Please wait a moment.');
      if (isIpRateLimited(socket, 'report_player')) throw new Error('Too many reports from this network too quickly. Please wait a moment.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const entry = socketIndex.get(socket.id);
      if (!entry) throw new Error('Not in a room.');
      const reporter = room.players.get(entry.playerId);
      const reportDoc = {
        roomCode: (roomCode || '').toString().slice(0, 10),
        reportedPlayerId: (reportedPlayerId || '').toString().slice(0, 100),
        reportedName: (reportedName || '').toString().slice(0, 40),
        reporterPlayerId: entry.playerId,
        reporterName: reporter ? reporter.name : '?',
        messageType: (messageType || 'text').toString().slice(0, 10),
        messageText: (messageText || '').toString().slice(0, 300),
        createdAt: new Date().toISOString(),
      };
      if (db) {
        db.collection('reports').add(reportDoc).catch((e) => {
          console.error('[Firebase] Failed to save report:', e.message);
        });
      } else {
        console.warn('[Report] (Firestore not connected, logged here instead):', reportDoc);
      }
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // ---------------- player-facing stats (own + opponents') ----------------
  // Both read the same `users` collection that recordGameResult() already
  // writes to after every finished game -- no new data collection, just a
  // read-only view onto stats that already exist. Neither handler ever sends
  // a firebaseUid back to the browser, including the requester's own -- only
  // the two numbers (gamesPlayed, wins), so tapping an opponent's seat can
  // never hand you a stable account identifier for them, just their record.
  // Admin reports in the app (Nov 2026): is this signed-in account on
  // ADMIN_UIDS? Asked when the profile opens; the button shows only on yes.
  socket.on('admin_check', async ({ firebaseIdToken } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'admin_check')) throw new Error('Too many requests. Please wait a moment.');
      const uid = await verifyFirebaseToken(firebaseIdToken);
      ack && ack({ ok: true, admin: !!uid && adminUids().has(uid) });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });
  // ...and the button: a 30-minute link to the reports, for that account only.
  socket.on('admin_link', async ({ firebaseIdToken } = {}, ack) => {
    try {
      if (isRateLimited(socket, 'admin_link')) throw new Error('Too many requests. Please wait a moment.');
      const uid = await verifyFirebaseToken(firebaseIdToken);
      if (!uid || !adminUids().has(uid)) throw new Error('Not allowed.');
      ack && ack({ ok: true, url: '/api/admin?t=' + makeAdminToken(uid) });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  // Our own analytics (Nov 2026): what the app reports about itself -- app
  // opens, tutorial, invites and ads. Numbers only (see game/analytics.js).
  // 'hello' carries the sign-in token once per connection, so everything
  // after it is counted per account without trusting an id the browser sends.
  // Never answers and never throws: a lost event costs a number, nothing else.
  socket.on('track', async (ev) => {
    try {
      if (!ev || typeof ev !== 'object' || typeof ev.e !== 'string') return;
      if (isRateLimited(socket, 'track')) return;
      const data = socket.data || (socket.data = {});
      if (ev.e === 'hello') {
        if (data.helloAt && Date.now() - data.helloAt < 30 * 1000) return;
        data.helloAt = Date.now();
        data.platform = cleanPlatform(ev.platform);
        // Set before waiting, so events right behind the hello wait for it.
        data.ready = verifyFirebaseToken(ev.firebaseIdToken)
          .then((uid) => { if (uid) data.uid = uid; })
          .catch(() => {});
        await data.ready;
        Analytics.opened(data.uid || null, data.platform);
        return;
      }
      if (data.ready) await data.ready;
      const entry = socketIndex.get(socket.id);
      const room = entry ? rooms.get(entry.roomCode) : null;
      // Where it happened: the kind of game they are in -- or the one they
      // just left (the full-screen ad on the way out comes after leaving).
      const place = room ? (room.mode || 'friends')
        : (data.lastMode && Date.now() - (data.lastModeAt || 0) < 3 * 60 * 1000 ? data.lastMode : 'home');
      Analytics.track(data.uid || null, data.platform || 'unknown', ev, room, place);
    } catch (e) { /* analytics never gets in the way */ }
  });

  socket.on('get_my_stats', async ({ firebaseIdToken }, ack) => {
    try {
      if (isRateLimited(socket, 'get_my_stats')) throw new Error('Too many requests. Please wait a moment.');
      if (!db) throw new Error('Stats are not available right now.');
      const verifiedUid = await verifyFirebaseToken(firebaseIdToken);
      if (!verifiedUid) throw new Error('Not signed in yet.');
      const doc = await db.collection('users').doc(verifiedUid).get();
      const data = doc.exists ? doc.data() : {};
      const r = Rating.ratingOf(data);
      ack && ack({ ok: true, stats: {
        gamesPlayed: data.gamesPlayed || 0, wins: data.wins || 0,
        rating: r.rating, ratedGames: r.ratedGames, peakRating: Math.max(r.peakRating, r.rating),
        lastRatingChange: Number(data.lastRatingChange) || 0,
        newPlayerGames: Rating.NEW_PLAYER_GAMES,
      } });
    } catch (e) {
      console.error('[Firebase] Failed to read own stats:', e.message);
      ack && ack({ ok: false, error: e.message || 'Could not load stats right now.' });
    }
  });

  socket.on('get_player_stats', ({ roomCode, playerId }, ack) => {
    try {
      if (isRateLimited(socket, 'get_player_stats')) throw new Error('Too many requests. Please wait a moment.');
      const room = rooms.get(roomCode);
      if (!room) throw new Error('Room not found.');
      const player = room.players.get(playerId);
      if (!player) throw new Error('Player not found.');
      // Bots and anyone who never got linked to a Firebase account (guest
      // whose sign-in hadn't finished yet when they joined) simply have no
      // record to show -- not an error, just null stats.
      if (player.isBot || !player.firebaseUid || !db) {
        ack && ack({ ok: true, stats: null });
        return;
      }
      db.collection('users').doc(player.firebaseUid).get()
        .then((doc) => {
          const data = doc.exists ? doc.data() : {};
          const r = Rating.ratingOf(data);
          ack && ack({ ok: true, stats: { gamesPlayed: data.gamesPlayed || 0, wins: data.wins || 0, rating: r.rating, ratedGames: r.ratedGames } });
        })
        .catch((e) => {
          console.error('[Firebase] Failed to read player stats:', e.message);
          ack && ack({ ok: false, error: 'Could not load stats right now.' });
        });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });

  socket.on('disconnect', () => {
    rateBuckets.delete(socket.id);
    // Drop this socket from every group it was watching, and tell the
    // remaining watchers so somebody who closes the app stops showing as
    // online. A member with a second device stays online -- presence is
    // tracked per socket but collapsed per person.
    for (const code of removePresenceForSocket(socket.id)) broadcastGroup(code); // this socket is gone -- no point keeping its rate-limit history around
    // Clean up matchmaking queue membership too -- someone who closes the
    // app while waiting for a match shouldn't count toward filling a table.
    const queuedSize = queueIndex.get(socket.id);
    if (queuedSize !== undefined) {
      const bucket = matchQueues.get(queuedSize);
      const idx = bucket.findIndex((e) => e.socketId === socket.id);
      if (idx !== -1) { Analytics.searchEnded(bucket[idx], 'gave-up'); bucket.splice(idx, 1); }
      queueIndex.delete(socket.id);
    }
    const entry = socketIndex.get(socket.id);
    if (!entry) return;
    socketIndex.delete(socket.id);
    const room = rooms.get(entry.roomCode);
    if (!room) return;
    // A still-pending mid-game join requester who closes the app/loses
    // connection isn't in room.players at all -- clean up their waiting
    // request (and its timer) immediately instead of leaving it sitting in
    // the host's banner for up to 2 minutes for someone who's already gone.
    if (entry.pending) {
      denyJoinRequest(room, entry.playerId, 'disconnected');
      return;
    }
    const p = room.players.get(entry.playerId);
    // An OLD socket going away after the player is already back on a new one
    // (a network blip: the reconnect's rejoin can land before the server
    // notices the old connection died) or after the seat moved to another
    // tab. They are here -- marking them gone would auto-play their turns,
    // and a solo game would stop and wait for someone who never left.
    if (p && p.socketId && p.socketId !== socket.id) return;
    if (p) {
      // Closing the app is how most sessions actually end -- far more common
      // than tapping Leave. Recorded here too, or the report would still miss
      // the ordinary case. Safe if they reconnect and go on to finish: the
      // per-uid guard means at most one partial row, and once the game
      // reaches game-over recordGameResult() writes the completed row on its
      // own separate track.
      recordPartialActivity(room, entry.playerId);
      Analytics.lostConnection(room, entry.playerId);
      p.connected = false;
      p.socketId = null;
      // If the disconnected player was the host, hand hosting off to an
      // actually-active player (see pickNextHost) -- otherwise a host who
      // closes the app/tab (rather than tapping Leave Room, e.g. right after
      // being eliminated) permanently strands the room. Every host-only
      // action (Next Round, changing max score, kicking) checks
      // hostPlayerId, and that id could otherwise never match a real
      // connected player again.
      if (room.hostPlayerId === entry.playerId) {
        const nextHost = pickNextHost(room, entry.playerId);
        if (nextHost) room.hostPlayerId = nextHost;
      }
      // If that was the last connected human in the room (bots don't count),
      // start the clock on the abandoned-room cleanup sweep below -- unlike
      // leave_room, closing the tab/losing connection was never actually
      // deleting the room, so without this a "Play with Bots" session (or a
      // friends room everyone just closes) sat in memory forever.
      const anyHumanConnected = room.order.some((id) => {
        const pl = room.players.get(id);
        return pl && !pl.isBot && pl.connected;
      });
      if (!anyHumanConnected && room.allHumansDisconnectedAt == null) {
        room.allHumansDisconnectedAt = Date.now();
      }
      // A solo game stops and waits for them (see soloPlayerAway).
      if (soloPlayerAway(room)) {
        clearTurnTimer(room);
        if (!room.awayPaused) Analytics.soloPaused(room);
        room.awayPaused = true;
      }
      broadcastRoom(room);
    }
  });
});

// --------------------------------------------------------------------------
// Abandoned-room cleanup sweep. A room only gets its allHumansDisconnectedAt
// timestamp set above once every human in it has disconnected (a bot-only
// room, or a friends room everyone closed the tab on); it's cleared the
// moment any human reconnects (see the 'rejoin' handler). This runs every
// minute and deletes any room that's been fully human-abandoned for 10+
// minutes -- long enough that a real reconnect (page refresh, brief network
// drop) never gets caught by it, short enough that a script looping
// "create solo room -> disconnect" can't grow server memory indefinitely.
// --------------------------------------------------------------------------
const ROOM_CLEANUP_SWEEP_MS = 60 * 1000;
const ROOM_ABANDONED_GRACE_MS = 10 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.allHumansDisconnectedAt != null && now - room.allHumansDisconnectedAt > ROOM_ABANDONED_GRACE_MS) {
      clearTurnTimer(room);
      clearStartSequenceTimers(room);
      clearAutoNextRoundTimer(room); // never leave an auto-advance armed on a torn-down/reset room
      // A game nobody came back to counts as left (last) for the rating.
      try { rateAbandonedGame(room); } catch (e) { console.error('[Rating] abandoned game:', e.message); }
      Analytics.roomClosed(room);
      rooms.delete(code);
      console.log(`[Cleanup] Deleted abandoned room ${code} (no human connected for 10+ minutes).`);
    }
  }
  // Approvals nobody acted on. An expired one must not hold a table's next
  // round hostage, and expireAdGrants also tells that player their window
  // closed rather than leaving them staring at a dead "watch to rejoin" sheet.
  for (const room of rooms.values()) {
    if (expireAdGrants(room) > 0 && !rejoinRequestsPending(room)) rearmAutoNextRound(room);
  }
  // Same sweep also prunes expired IP rate-limit buckets -- otherwise every
  // distinct visitor IP the server has ever seen stays in memory forever.
  for (const [ip, bucket] of ipRateBuckets) {
    let anyHitsLeft = false;
    for (const eventName of Object.keys(bucket)) {
      const limit = IP_RATE_LIMITS[eventName];
      const hits = bucket[eventName];
      while (hits.length && now - hits[0] > limit.windowMs) hits.shift();
      if (hits.length) anyHitsLeft = true;
    }
    if (!anyHitsLeft) ipRateBuckets.delete(ip);
  }
}, ROOM_CLEANUP_SWEEP_MS);

// --------------------------------------------------------------------------
// Analytics timers (Nov 2026). The day counters live in memory and are
// written every 5 minutes (and on shutdown -- Render sends SIGTERM before a
// deploy). Once a minute: how many people are online, playing, at how many
// tables, and searching for a match -- for "busy hours" and today's peak.
// --------------------------------------------------------------------------
function liveCounts() {
  const people = new Set();
  const socks = io.sockets && io.sockets.sockets;
  if (socks && typeof socks.values === 'function') {
    for (const s of socks.values()) people.add((s.data && s.data.uid) || s.id);
  }
  let playing = 0;
  let tables = 0;
  for (const room of rooms.values()) {
    if (!room.game || room.game.gameOver || room.phase === 'lobby' || room.phase === 'game_over') continue;
    let here = 0;
    for (const pid of room.order) {
      const p = room.players.get(pid);
      if (p && !p.isBot && p.connected) here += 1;
    }
    if (here) { tables += 1; playing += here; }
  }
  let searching = 0;
  for (const bucket of matchQueues.values()) searching += bucket.length;
  return { online: people.size, playing, tables, searching };
}
const ANALYTICS_SAMPLE_MS = 60 * 1000;
const ANALYTICS_FLUSH_MS = 5 * 60 * 1000;
const sampleTimer = setInterval(() => { try { Analytics.sample(liveCounts()); } catch (e) { /* nothing */ } }, ANALYTICS_SAMPLE_MS);
const flushTimer = setInterval(() => { Analytics.flush().catch(() => {}); }, ANALYTICS_FLUSH_MS);
if (sampleTimer.unref) sampleTimer.unref();
if (flushTimer.unref) flushTimer.unref();
process.once('SIGTERM', () => {
  const bye = setTimeout(() => process.exit(0), 4000);
  Analytics.flush().catch(() => {}).finally(() => { clearTimeout(bye); process.exit(0); });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Least Count server listening on port ${PORT}`);
});
