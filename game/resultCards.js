// --------------------------------------------------------------------------
// Shared result cards (Dec 2026).
//
// "Share result" used to send a line of text and the home page link, and
// WhatsApp drew the home page's generic preview under it: three cards and
// "Create a room, share the link..." -- nothing about the game that was just
// played. Mani's ask: the share should SHOW the result, well enough that the
// people who see it want to come and play.
//
// So the phone draws a result picture (public/result-card.js) and sends it
// here once, and the shared link becomes /r/<id>. That page carries Open
// Graph tags whose image is the picture and whose title is the result, so
// WhatsApp's preview IS the result card -- in every share route, including
// plain text shares from app builds that cannot attach a file. A person who
// taps the link is sent straight on to the game (or to the group's table).
//
// What is trusted from where:
//   - The words (title, description) come from the SERVER's own copy of the
//     finished game, never from the phone, so nobody can put words of their
//     choosing on a preview of this domain.
//   - The picture comes from the phone. It is accepted only from a player
//     seated in a game that has just ended, only as a JPEG, and only up to
//     MAX_IMAGE_BYTES.
//
// Kept in memory, like the rooms: a restart forgets them. That costs little,
// because WhatsApp fetches the preview once, when the message is written,
// and keeps its own copy in the chat; an old /r/ link that is no longer
// known just goes to the home page.
//
// Pure functions and a store only -- no Express, no sockets -- so the tests
// can drive it.
// --------------------------------------------------------------------------

const crypto = require('crypto');

const MAX_IMAGE_BYTES = 300 * 1024;   // WhatsApp drops preview images much over ~300KB
const MAX_CARDS = 150;                // ~150 x <=300KB: tens of MB at the very worst
const CARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function cleanName(name) {
  return String(name || 'Player').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20) || 'Player';
}

// The preview's words, worked out from the server's game and room.
//   game: a finished LeastCountGame (standings(), winner, roundHistory)
//   nameOf: playerId -> display name
//   sharerId: the player who pressed Share
function describeResult(game, nameOf, sharerId) {
  const standings = typeof game.standings === 'function' ? game.standings() : [];
  const playerCount = standings.length || (game.playerIds || []).length;
  const rounds = (game.roundHistory || []).length || game.roundNumber || 0;
  const mine = standings.find((s) => s.playerId === sharerId);
  const me = cleanName(nameOf(sharerId));
  const won = !!game.winner && game.winner === sharerId;
  const title = won
    ? `${me} won at Least Count!`
    : (mine ? `${me} finished ${ordinal(mine.place)} of ${playerCount} at Least Count` : `${me} played Least Count`);
  const facts = [`${playerCount} players`, `${rounds} round${rounds === 1 ? '' : 's'}`];
  const description = `${facts.join(' · ')}. Think you can beat ${me}? Play free, no download.`;
  return { title, description, won };
}

// A JPEG data URL from the phone -> Buffer, or null if it isn't one.
function decodeJpeg(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const prefix = 'data:image/jpeg;base64,';
  if (!dataUrl.startsWith(prefix)) return null;
  // Base64 is 4/3 the size; refuse before decoding anything oversized.
  if (dataUrl.length - prefix.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 4) return null;
  let buf;
  try { buf = Buffer.from(dataUrl.slice(prefix.length), 'base64'); } catch (e) { return null; }
  if (buf.length < 1000 || buf.length > MAX_IMAGE_BYTES) return null;
  // JPEG magic number: FF D8 FF. Anything else is not a picture we drew.
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  return buf;
}

function createStore(opts) {
  const o = opts || {};
  const maxCards = o.maxCards || MAX_CARDS;
  const ttlMs = o.ttlMs || CARD_TTL_MS;
  const now = o.now || (() => Date.now());
  const cards = new Map();   // id -> { image, title, description, target, createdAt }
  const byKey = new Map();   // one card per player per finished game -> id

  function prune() {
    const t = now();
    for (const [id, c] of cards) {
      if (t - c.createdAt > ttlMs) { cards.delete(id); byKey.delete(c.key); }
    }
    // Oldest first (a Map keeps insertion order).
    while (cards.size > maxCards) {
      const [id, c] = cards.entries().next().value;
      cards.delete(id);
      byKey.delete(c.key);
    }
  }

  // key: identifies the player's finished game, so pressing Share twice
  // replaces the picture behind the same link instead of filling the store.
  function put(key, card) {
    const existing = byKey.get(key);
    if (existing && cards.has(existing)) {
      const c = cards.get(existing);
      Object.assign(c, card);
      return existing;
    }
    let id;
    do { id = crypto.randomBytes(6).toString('base64url'); } while (cards.has(id));
    cards.set(id, Object.assign({ key, createdAt: now() }, card));
    byKey.set(key, id);
    prune();
    return id;
  }

  function get(id) {
    const c = cards.get(id);
    if (!c) return null;
    if (now() - c.createdAt > ttlMs) { cards.delete(id); byKey.delete(c.key); return null; }
    return c;
  }

  return { put, get, prune, size: () => cards.size };
}

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// The /r/<id> page: Open Graph tags for the link preview, and an immediate
// hop to the game for a person who taps it. The hop is script only, never a
// meta refresh: some link-preview crawlers follow a meta refresh and would
// then read the home page's generic tags instead of these.
function renderSharePage(card, id, origin) {
  const target = origin + (card.target || '/');
  const image = `${origin}/r/${id}.jpg`;
  const t = escHtml(card.title);
  const d = escHtml(card.description);
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${t}</title>
<meta name="description" content="${d}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Least Count" />
<meta property="og:title" content="${t}" />
<meta property="og:description" content="${d}" />
<meta property="og:url" content="${escHtml(`${origin}/r/${id}`)}" />
<meta property="og:image" content="${escHtml(image)}" />
<meta property="og:image:type" content="image/jpeg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${t}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${t}" />
<meta name="twitter:description" content="${d}" />
<meta name="twitter:image" content="${escHtml(image)}" />
<meta name="theme-color" content="#123d30" />
</head><body style="background:#0b2a20;color:#fff;font-family:Georgia,serif;text-align:center;padding:40px">
<p>${t}</p>
<p><a style="color:#f3c969" href="${escHtml(target)}">Play Least Count</a></p>
<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')});</script>
</body></html>`;
}

module.exports = {
  MAX_IMAGE_BYTES,
  ordinal,
  describeResult,
  decodeJpeg,
  createStore,
  renderSharePage,
};
