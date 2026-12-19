// --------------------------------------------------------------------------
// The shared result picture (Dec 2026).
//
// "Share result" used to send words and a home-page link, so WhatsApp showed
// the generic three-cards preview: nothing of the game itself. This draws the
// game -- who won, the final table, how many players and rounds -- as a
// 1200x630 picture: the size WhatsApp and every other link preview expect,
// so the same picture works as the preview behind the shared link (see
// game/resultCards.js on the server) and as a picture sent on its own.
//
// Its job is to make the people who see it want to play: the result is big
// and readable at thumbnail size, the sharer's row is lit up, and the right
// side is a dare ("Can you beat me?") with where to play.
//
// Everything is drawn with shapes and text, no emoji and no image files, so
// it looks the same on every phone and needs nothing to load. Pure drawing:
// draw(ctx, data) touches only the canvas it is given, so it can be checked
// outside the browser too.
//
// data = {
//   headline:  'Mani won!'                 (big line)
//   subline:   '4 players · 9 rounds'      (under it)
//   won:       true / false                (the sharer won)
//   rows:      [{ place, name, points, me, left }]   (at most 5, in order)
//   moreCount: players not shown in rows
//   holiday:   'xmas' | 'newyear' | ''
//   host:      'least-count-game.onrender.com'
//   titleFont: a loaded display face (e.g. 'Cinzel'), or '' for serif
// }
// --------------------------------------------------------------------------
(function () {
  const W = 1200;
  const H = 630;
  const GOLD = '#f3c969';
  const GOLD_DEEP = '#c9962e';
  const CREAM = '#fff8e6';
  const SERIF = "Georgia, 'Times New Roman', 'Noto Serif', 'DejaVu Serif', serif";

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Shrink text until it fits, then cut it with an ellipsis if it still
  // doesn't: a long name must never run into the points column.
  function fitText(ctx, text, maxWidth, size, weight, family, minSize) {
    let s = size;
    ctx.font = `${weight} ${s}px ${family}`;
    while (ctx.measureText(text).width > maxWidth && s > minSize) {
      s -= 2;
      ctx.font = `${weight} ${s}px ${family}`;
    }
    if (ctx.measureText(text).width <= maxWidth) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '\u2026').width > maxWidth) t = t.slice(0, -1);
    return t + '\u2026';
  }

  // Seeded, so the same game always draws the same snow.
  function rng(seed) {
    let x = seed >>> 0 || 1;
    return () => {
      x ^= x << 13; x >>>= 0;
      x ^= x >> 17;
      x ^= x << 5; x >>>= 0;
      return x / 4294967296;
    };
  }

  function background(ctx, holiday) {
    const g = ctx.createRadialGradient(W * 0.42, H * 0.45, 40, W * 0.5, H * 0.5, W * 0.75);
    g.addColorStop(0, '#1f6b4e');
    g.addColorStop(0.55, '#123d30');
    g.addColorStop(1, '#061710');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // A soft spotlight behind the card fan.
    const s = ctx.createRadialGradient(950, 250, 10, 950, 250, 330);
    s.addColorStop(0, 'rgba(243,201,105,0.28)');
    s.addColorStop(1, 'rgba(243,201,105,0)');
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, W, H);

    const r = rng(holiday === 'newyear' ? 2027 : 1225);
    if (holiday === 'xmas') {
      for (let i = 0; i < 90; i++) {
        const x = r() * W;
        const y = r() * H;
        const rad = 1 + r() * 3.2;
        ctx.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.55})`;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (holiday === 'newyear') {
      const colours = [GOLD, '#ffffff', '#ff7a8a', '#7fd6ff'];
      for (let i = 0; i < 70; i++) {
        ctx.save();
        ctx.translate(r() * W, r() * H);
        ctx.rotate(r() * Math.PI);
        ctx.fillStyle = colours[i % colours.length];
        ctx.globalAlpha = 0.35 + r() * 0.45;
        ctx.fillRect(-5, -2, 10, 4);
        ctx.restore();
      }
    }

    // Gold frame.
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(243,201,105,0.85)';
    roundRect(ctx, 18, 18, W - 36, H - 36, 26);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(243,201,105,0.35)';
    roundRect(ctx, 30, 30, W - 60, H - 60, 20);
    ctx.stroke();
  }

  // One playing card, drawn about its centre.
  function card(ctx, cx, cy, angle, rank, suit, red) {
    const w = 150;
    const h = 210;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, -w / 2, -h / 2, w, h, 14);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#e4dcc8';
    ctx.stroke();
    ctx.fillStyle = red ? '#c62828' : '#1b1b1b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 34px ${SERIF}`;
    ctx.fillText(rank, -w / 2 + 14, -h / 2 + 12);
    drawSuit(ctx, suit, -w / 2 + 30, -h / 2 + 66, 22);
    drawSuit(ctx, suit, 0, 18, 64);
    ctx.restore();
  }

  // Suits as shapes, so no font has to have them.
  function drawSuit(ctx, suit, x, y, size) {
    const s = size / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    if (suit === 'H') {
      ctx.moveTo(0, s * 0.9);
      ctx.bezierCurveTo(-s * 1.4, -s * 0.1, -s * 0.7, -s * 1.15, 0, -s * 0.45);
      ctx.bezierCurveTo(s * 0.7, -s * 1.15, s * 1.4, -s * 0.1, 0, s * 0.9);
      ctx.fill();
    } else if (suit === 'D') {
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.72, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s * 0.72, 0);
      ctx.closePath();
      ctx.fill();
    } else if (suit === 'S') {
      ctx.moveTo(0, -s);
      ctx.bezierCurveTo(s * 1.45, -s * 0.05, s * 0.75, s * 0.95, 0, s * 0.35);
      ctx.bezierCurveTo(-s * 0.75, s * 0.95, -s * 1.45, -s * 0.05, 0, -s);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, s * 0.2);
      ctx.lineTo(s * 0.35, s);
      ctx.lineTo(-s * 0.35, s);
      ctx.closePath();
      ctx.fill();
    } else {
      [[0, -s * 0.45], [-s * 0.5, s * 0.15], [s * 0.5, s * 0.15]].forEach(([dx, dy]) => {
        ctx.beginPath();
        ctx.arc(dx, dy, s * 0.42, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(s * 0.32, s);
      ctx.lineTo(-s * 0.32, s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function crown(ctx, cx, cy, size) {
    const s = size;
    ctx.save();
    ctx.translate(cx, cy);
    const g = ctx.createLinearGradient(0, -s, 0, s * 0.5);
    g.addColorStop(0, '#ffe7a3');
    g.addColorStop(1, GOLD_DEEP);
    ctx.fillStyle = g;
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(-s, s * 0.45);
    ctx.lineTo(-s, -s * 0.35);
    ctx.lineTo(-s * 0.5, s * 0.05);
    ctx.lineTo(0, -s * 0.75);
    ctx.lineTo(s * 0.5, s * 0.05);
    ctx.lineTo(s, -s * 0.35);
    ctx.lineTo(s, s * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fff4cf';
    [[-s, -s * 0.35], [0, -s * 0.75], [s, -s * 0.35]].forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, s * 0.13, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  // Gold / silver / bronze discs for the top three, a quiet ring after that.
  function medal(ctx, cx, cy, place) {
    const fills = { 1: ['#ffe08a', '#c9962e'], 2: ['#f1f1f1', '#9da3a8'], 3: ['#f0b98a', '#a5622d'] };
    const r = 22;
    if (fills[place]) {
      const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
      g.addColorStop(0, fills[place][0]);
      g.addColorStop(1, fills[place][1]);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2b1d05';
    } else {
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
    }
    ctx.font = `700 22px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(place), cx, cy + 1);
  }

  function draw(ctx, data) {
    const d = data || {};
    const titleFamily = d.titleFont ? `'${d.titleFont}', ${SERIF}` : SERIF;
    ctx.save();
    background(ctx, d.holiday);

    // ---- Left: what happened ----
    const left = 70;
    const colW = 560;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = GOLD;
    ctx.font = `700 22px ${titleFamily}`;
    const label = d.holiday === 'xmas' ? 'LEAST COUNT  \u00b7  MERRY CHRISTMAS'
      : (d.holiday === 'newyear' ? 'LEAST COUNT  \u00b7  HAPPY NEW YEAR' : 'LEAST COUNT');
    if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
    ctx.fillText(label, left, 92);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

    ctx.fillStyle = '#ffffff';
    const headline = fitText(ctx, d.headline || 'Game over', colW, 70, 800, titleFamily, 40);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 12;
    ctx.fillText(headline, left, 170);
    ctx.shadowColor = 'transparent';

    ctx.fillStyle = 'rgba(255,248,230,0.82)';
    ctx.font = `400 26px ${SERIF}`;
    ctx.fillText(d.subline || '', left, 214);

    // The final table.
    const rows = (d.rows || []).slice(0, 5);
    const rowH = rows.length > 4 ? 60 : 68;
    let y = 246;
    rows.forEach((row) => {
      if (row.me) {
        ctx.fillStyle = 'rgba(243,201,105,0.2)';
        roundRect(ctx, left - 14, y, colW + 28, rowH - 8, 14);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(243,201,105,0.8)';
        ctx.stroke();
      }
      const mid = y + (rowH - 8) / 2;
      medal(ctx, left + 22, mid, row.place);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = row.me ? '#ffffff' : CREAM;
      const nameText = row.name + (row.me ? ' (me)' : '') + (row.left ? ' \u00b7 left' : '');
      ctx.fillText(fitText(ctx, nameText, 330, 30, row.place === 1 ? 700 : 600, SERIF, 22), left + 62, mid + 1);
      ctx.textAlign = 'right';
      ctx.fillStyle = row.place === 1 ? GOLD : CREAM;
      ctx.font = `700 30px ${SERIF}`;
      ctx.fillText(String(row.points), left + colW - 54, mid + 1);
      ctx.fillStyle = 'rgba(255,248,230,0.6)';
      ctx.font = `400 20px ${SERIF}`;
      ctx.fillText('pts', left + colW, mid + 3);
      y += rowH;
    });
    // A footnote: who else played, and the one rule a stranger needs to read
    // the table (low is good, unlike most games).
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(255,248,230,0.6)';
    ctx.font = `italic 400 19px ${SERIF}`;
    const more = d.moreCount > 0 ? `+ ${d.moreCount} more player${d.moreCount === 1 ? '' : 's'}  \u00b7  ` : '';
    ctx.fillText(more + 'Lowest points wins', left, H - 46);

    // ---- Right: the dare ----
    card(ctx, 862, 258, -0.36, 'K', 'H', true);
    card(ctx, 1038, 258, 0.36, 'Q', 'D', true);
    card(ctx, 950, 232, 0, 'A', 'S', false);
    if (d.won) crown(ctx, 950, 92, 42);

    const cx = 950;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 10;
    ctx.font = `800 44px ${titleFamily}`;
    ctx.fillText(d.won ? 'Can you beat me?' : 'Your turn next?', cx, 430);
    ctx.shadowColor = 'transparent';

    // The button-looking pill: what to do, and that it costs nothing.
    const pillW = 360;
    const pillH = 70;
    const px = cx - pillW / 2;
    const py = 458;
    const pg = ctx.createLinearGradient(0, py, 0, py + pillH);
    pg.addColorStop(0, '#ffe08a');
    pg.addColorStop(1, GOLD_DEEP);
    ctx.fillStyle = pg;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    roundRect(ctx, px, py, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = '#2b1d05';
    ctx.font = `800 30px ${titleFamily}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('PLAY FREE', cx, py + pillH / 2 + 1);

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(255,248,230,0.85)';
    ctx.font = `400 21px ${SERIF}`;
    ctx.fillText('No download \u00b7 play with friends or bots', cx, 562);
    if (d.host) {
      ctx.fillStyle = GOLD;
      ctx.font = `600 20px ${SERIF}`;
      ctx.fillText(d.host, cx, 592);
    }
    ctx.restore();
  }

  const api = { draw, WIDTH: W, HEIGHT: H };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.LCResultCard = api;
})();
