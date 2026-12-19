/* ==========================================================================
   CHRISTMAS AND NEW YEAR -- A SNOWY NIGHT (Dec 2026 - Jan 2027)
   ==========================================================================
   Both holidays share one look: the screens become a winter night. Behind
   Home, the groups screen, the lobby and the game: a night sky, the moon,
   stars and a snowy village with warm windows; snow falls gently on every
   screen. At Christmas Santa's sleigh crosses the moon now and then; at New
   Year fireworks open over the village instead.

   Pictures:
     - Santa, the Christmas tree, the snowman, gifts, the cake, balloons, the
       clock, the party face, confetti and fireworks are Microsoft's Fluent
       Emoji (MIT licence, the same set as the app's other 3D icons; the
       notice is in style.css, 3D ICONS). Files in public/holiday/, listed
       with their sources in ASSET-CREDITS.md.
     - The village, the sleigh and the seat hats are drawn here as SVG.

   Loaded straight after the opening screen in index.html (not deferred), so
   the splash scene is in place for its very first frame. It only reads the
   `holiday` / `xmas` / `newyear` classes that index.html's early script put
   on <html> -- the date rules live there and in holidayPhase() in app.js.
   With neither class it does nothing at all. Everything it adds is
   decoration: pointer-events none, nothing to tap, no game timing touched.
   ========================================================================== */
(function () {
  var root = document.documentElement;
  var phase = root.classList.contains('xmas') ? 'xmas'
    : root.classList.contains('newyear') ? 'newyear' : '';

  // A Fluent Emoji picture from public/holiday/.
  function pic(name, cls) {
    return '<img class="hx-pic ' + (cls || '') + '" src="holiday/' + name + '.webp" alt="" draggable="false" decoding="async">';
  }

  var A = {};
  A.sleigh = function () {
    // Santa's sleigh and three reindeer, as one silhouette against the moon.
    var deer = function (x) {
      return '<g transform="translate(' + x + ' 0)">'
        + '<ellipse cx="10" cy="18" rx="10" ry="4.6"/>'
        + '<path d="M17 16 L23 8 L26 9 L21 17 Z"/>'
        + '<ellipse cx="25" cy="8" rx="3.4" ry="2.4"/>'
        + '<path d="M24 6 L22 0 M23 3 L20 2 M26 6 L28 0 M27 3 L30 2" stroke="currentColor" stroke-width="1.2" fill="none"/>'
        + '<path d="M3 20 L0 27 M6 21 L5 28 M14 21 L17 28 M17 20 L21 26" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
        + '</g>';
    };
    return '<svg class="hx-sleigh" viewBox="0 0 160 40" aria-hidden="true" fill="currentColor">'
      + deer(84) + deer(108) + deer(132)
      + '<path d="M60 20 L84 18" stroke="currentColor" stroke-width="1" />'
      + '<path d="M14 14 L54 14 Q62 14 62 22 L62 26 L20 26 Q12 26 12 18 Z"/>'
      + '<path d="M8 30 L64 30 Q70 30 70 24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>'
      + '<path d="M22 26 L20 30 M52 26 L54 30" stroke="currentColor" stroke-width="2"/>'
      + '<circle cx="40" cy="8" r="5"/><path d="M33 14 Q40 4 47 14 Z"/><path d="M36 5 Q42 -2 48 4 L50 2" stroke="currentColor" stroke-width="2.6" fill="none"/>'
      + '<rect x="18" y="6" width="14" height="10" rx="2"/>'
      + '</svg>';
  };

  // A snowy village at night: far mountains, a hill of pines, cosy houses
  // with warm windows and chimney smoke, and a lamp post in the snow bank.
  A.snowVillage = function () {
    var pines = function (list, fill, snow) {
      return list.map(function (t) {
        var x = t[0], y = t[1], k = t[2] || 1;
        return '<g transform="translate(' + x + ' ' + y + ') scale(' + k + ')">'
          + '<path d="M0 -40 L12 -18 L6 -18 L16 -2 L-16 -2 L-6 -18 L-12 -18 Z" fill="' + fill + '"/>'
          + '<path d="M0 -40 L6 -29 L-6 -29 Z M-12 -18 L-6 -18 L-9 -15 Z M12 -18 L6 -18 L9 -15 Z M-16 -2 L-8 -2 L-12 1 Z M16 -2 L8 -2 L12 1 Z" fill="' + snow + '"/>'
          + '<rect x="-2" y="-2" width="4" height="5" fill="#2b1d16"/></g>';
      }).join('');
    };
    var house = function (x, y, w, h, body, d) {
      var r = '<g transform="translate(' + x + ' ' + y + ')">'
        + '<rect x="' + (w * 0.62) + '" y="' + (-h - 18) + '" width="7" height="16" fill="#3a2a2a"/>'
        + '<g class="hx-smoke" style="animation-delay:' + d + 's"><circle cx="' + (w * 0.62 + 3.5) + '" cy="' + (-h - 22) + '" r="3" fill="rgba(220,230,245,.35)"/><circle cx="' + (w * 0.62 + 6) + '" cy="' + (-h - 29) + '" r="4" fill="rgba(220,230,245,.25)"/></g>'
        + '<rect x="0" y="' + (-h) + '" width="' + w + '" height="' + h + '" fill="' + body + '"/>'
        + '<path d="M-5 ' + (-h + 2) + ' L' + (w / 2) + ' ' + (-h - 16) + ' L' + (w + 5) + ' ' + (-h + 2) + ' Z" fill="#f4f9ff"/>'
        + '<path d="M-5 ' + (-h + 2) + ' L' + (w + 5) + ' ' + (-h + 2) + ' L' + (w + 3) + ' ' + (-h + 5) + ' L-3 ' + (-h + 5) + ' Z" fill="#cfdeee"/>';
      var cols = Math.max(1, Math.floor(w / 13));
      for (var i = 0; i < cols; i++) {
        var wx = 5 + i * ((w - 10) / cols) + ((w - 10) / cols - 7) / 2;
        r += '<rect class="hx-win" x="' + wx.toFixed(1) + '" y="' + (-h + 7) + '" width="7" height="8" rx="1" fill="#ffcf7a"/>';
      }
      r += '<rect x="' + (w / 2 - 4) + '" y="-11" width="8" height="11" fill="#2b1d16"/>';
      return r + '</g>';
    };
    return '<svg class="hx-village" viewBox="0 0 400 230" preserveAspectRatio="xMidYMax slice" aria-hidden="true">'
      + '<defs><linearGradient id="hxMt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f8fb8"/><stop offset="1" stop-color="#3b5a86"/></linearGradient>'
      + '<linearGradient id="hxHill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dbe8f5"/><stop offset="1" stop-color="#a9c2dc"/></linearGradient>'
      + '<linearGradient id="hxBank" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d3e3f1"/></linearGradient>'
      + '<radialGradient id="hxLamp"><stop offset="0" stop-color="rgba(255,214,140,.75)"/><stop offset="1" stop-color="rgba(255,214,140,0)"/></radialGradient></defs>'
      // far mountains with snowy tops
      + '<path d="M0 120 L40 82 L70 104 L112 60 L150 98 L186 72 L230 108 L270 66 L314 100 L352 76 L400 106 L400 230 L0 230 Z" fill="url(#hxMt)" opacity=".75"/>'
      + '<path d="M112 60 L124 72 L116 70 L110 76 L104 70 L100 72 Z M270 66 L282 78 L274 76 L268 82 L262 76 L258 78 Z M40 82 L50 92 L42 90 L36 94 Z M352 76 L362 86 L354 84 L348 88 Z" fill="#eef5fc" opacity=".9"/>'
      // middle hill with pines
      + '<path d="M0 146 Q70 118 150 136 Q230 112 310 134 Q360 124 400 132 L400 230 L0 230 Z" fill="url(#hxHill)"/>'
      + pines([[22,146,0.8],[44,140,0.95],[118,136,0.85],[214,128,0.9],[236,132,0.75],[330,134,0.9],[352,138,0.8],[380,136,0.95]], '#1e4b45', '#eef5fc')
      // the village
      + house(70, 176, 40, 26, '#6b3f34', 0) + house(124, 170, 30, 22, '#3f5c8a', 1.4) + house(176, 178, 46, 30, '#7a5132', 0.7)
      + house(258, 172, 34, 24, '#3d6b58', 2.1) + house(306, 178, 42, 28, '#6b3f34', 1.1)
      // front snow bank
      + '<path d="M0 182 Q60 168 120 180 Q200 192 270 178 Q340 166 400 180 L400 230 L0 230 Z" fill="url(#hxBank)"/>'
      // lamp post with a glow
      + '<circle cx="238" cy="160" r="22" fill="url(#hxLamp)"/>'
      + '<rect x="236.5" y="160" width="3" height="28" fill="#1f2a3a"/><rect x="232" y="154" width="12" height="8" rx="2" fill="#1f2a3a"/><rect x="234" y="156" width="8" height="5" fill="#ffe3a3"/>'
      + '</svg>';
  };

  // Hats for the seats (CSS background images): Santa's hat, a party hat.
  A.santaHatURI = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 36"><path d="M5 28 Q8 6 26 5 Q38 6 41 20 L36 22 Q33 13 26 14 Q20 16 28 28 Z" fill="#d81f2a"/><path d="M14 10 Q20 7 26 7" stroke="#ff6b6b" stroke-width="2" fill="none" opacity=".6"/><rect x="2" y="25" width="30" height="9" rx="4.5" fill="#fff"/><circle cx="39" cy="22" r="5" fill="#fff"/></svg>');
  A.partyHatURI = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 38"><path d="M15 5 L27 34 L3 34 Z" fill="#3b4cca"/><path d="M11 14 L19 14 L20.6 18 L9.4 18 Z M7.6 22 L22.4 22 L24 26 L6 26 Z" fill="#f2c14e"/><path d="M5 30 L25 30 L26.6 34 L3.4 34 Z" fill="#e5252c"/><circle cx="15" cy="5" r="4" fill="#ffd166"/><path d="M15 1 L15 -3" stroke="#ffd166" stroke-width="1.4"/></svg>');

  // A snowy village at night: far mountains, a hill of pines, cosy houses
  // with warm windows and chimney smoke, a lamp post, a lit tree and a
  // snowman in the snow bank at the front.
  A.snowVillage = function () {
    var pines = function (list, fill, snow) {
      return list.map(function (t) {
        var x = t[0], y = t[1], k = t[2] || 1;
        return '<g transform="translate(' + x + ' ' + y + ') scale(' + k + ')">'
          + '<path d="M0 -40 L12 -18 L6 -18 L16 -2 L-16 -2 L-6 -18 L-12 -18 Z" fill="' + fill + '"/>'
          + '<path d="M0 -40 L6 -29 L-6 -29 Z M-12 -18 L-6 -18 L-9 -15 Z M12 -18 L6 -18 L9 -15 Z M-16 -2 L-8 -2 L-12 1 Z M16 -2 L8 -2 L12 1 Z" fill="' + snow + '"/>'
          + '<rect x="-2" y="-2" width="4" height="5" fill="#2b1d16"/></g>';
      }).join('');
    };
    var house = function (x, y, w, h, body, d) {
      var r = '<g transform="translate(' + x + ' ' + y + ')">'
        + '<rect x="' + (w * 0.62) + '" y="' + (-h - 18) + '" width="7" height="16" fill="#3a2a2a"/>'
        + '<g class="hx-smoke" style="animation-delay:' + d + 's"><circle cx="' + (w * 0.62 + 3.5) + '" cy="' + (-h - 22) + '" r="3" fill="rgba(220,230,245,.35)"/><circle cx="' + (w * 0.62 + 6) + '" cy="' + (-h - 29) + '" r="4" fill="rgba(220,230,245,.25)"/></g>'
        + '<rect x="0" y="' + (-h) + '" width="' + w + '" height="' + h + '" fill="' + body + '"/>'
        + '<path d="M-5 ' + (-h + 2) + ' L' + (w / 2) + ' ' + (-h - 16) + ' L' + (w + 5) + ' ' + (-h + 2) + ' Z" fill="#f4f9ff"/>'
        + '<path d="M-5 ' + (-h + 2) + ' L' + (w + 5) + ' ' + (-h + 2) + ' L' + (w + 3) + ' ' + (-h + 5) + ' L-3 ' + (-h + 5) + ' Z" fill="#cfdeee"/>';
      var cols = Math.max(1, Math.floor(w / 13));
      for (var i = 0; i < cols; i++) {
        var wx = 5 + i * ((w - 10) / cols) + ((w - 10) / cols - 7) / 2;
        r += '<rect class="hx-win" x="' + wx.toFixed(1) + '" y="' + (-h + 7) + '" width="7" height="8" rx="1" fill="#ffcf7a"/>';
      }
      r += '<rect x="' + (w / 2 - 4) + '" y="-11" width="8" height="11" fill="#2b1d16"/>';
      return r + '</g>';
    };
    var lights = '';
    [[-9,-28,'#ff6b6b'],[6,-24,'#ffd166'],[-5,-16,'#7bdff2'],[9,-12,'#ff9de2'],[-11,-6,'#ffd166'],[3,-5,'#ff6b6b']].forEach(function (l, i) {
      lights += '<circle class="hx-tw" style="animation-delay:' + (i * 0.4) + 's" cx="' + l[0] + '" cy="' + l[1] + '" r="1.7" fill="' + l[2] + '"/>';
    });
    return '<svg class="hx-village" viewBox="0 0 400 230" preserveAspectRatio="xMidYMax slice" aria-hidden="true">'
      + '<defs><linearGradient id="hxMt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f8fb8"/><stop offset="1" stop-color="#3b5a86"/></linearGradient>'
      + '<linearGradient id="hxHill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dbe8f5"/><stop offset="1" stop-color="#a9c2dc"/></linearGradient>'
      + '<linearGradient id="hxBank" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d3e3f1"/></linearGradient>'
      + '<radialGradient id="hxLamp"><stop offset="0" stop-color="rgba(255,214,140,.75)"/><stop offset="1" stop-color="rgba(255,214,140,0)"/></radialGradient></defs>'
      // far mountains with snowy tops
      + '<path d="M0 120 L40 82 L70 104 L112 60 L150 98 L186 72 L230 108 L270 66 L314 100 L352 76 L400 106 L400 230 L0 230 Z" fill="url(#hxMt)" opacity=".75"/>'
      + '<path d="M112 60 L124 72 L116 70 L110 76 L104 70 L100 72 Z M270 66 L282 78 L274 76 L268 82 L262 76 L258 78 Z M40 82 L50 92 L42 90 L36 94 Z M352 76 L362 86 L354 84 L348 88 Z" fill="#eef5fc" opacity=".9"/>'
      // middle hill with pines
      + '<path d="M0 146 Q70 118 150 136 Q230 112 310 134 Q360 124 400 132 L400 230 L0 230 Z" fill="url(#hxHill)"/>'
      + pines([[22,146,0.8],[44,140,0.95],[118,136,0.85],[214,128,0.9],[236,132,0.75],[330,134,0.9],[352,138,0.8],[380,136,0.95]], '#1e4b45', '#eef5fc')
      // the village
      + house(70, 176, 40, 26, '#6b3f34', 0) + house(124, 170, 30, 22, '#3f5c8a', 1.4) + house(176, 178, 46, 30, '#7a5132', 0.7)
      + house(258, 172, 34, 24, '#3d6b58', 2.1) + house(306, 178, 42, 28, '#6b3f34', 1.1)
      // front snow bank
      + '<path d="M0 182 Q60 168 120 180 Q200 192 270 178 Q340 166 400 180 L400 230 L0 230 Z" fill="url(#hxBank)"/>'
      // lamp post with a glow
      + '<circle cx="238" cy="160" r="22" fill="url(#hxLamp)"/>'
      + '<rect x="236.5" y="160" width="3" height="28" fill="#1f2a3a"/><rect x="232" y="154" width="12" height="8" rx="2" fill="#1f2a3a"/><rect x="234" y="156" width="8" height="5" fill="#ffe3a3"/>'
      // a lit Christmas tree in the snow
      + '<g transform="translate(36 202)">'
      + '<path d="M0 -44 L14 -22 L7 -22 L18 -4 L-18 -4 L-7 -22 L-14 -22 Z" fill="#1c6b45"/>'
      + '<path d="M0 -44 L6 -34 L-6 -34 Z M-14 -22 L-7 -22 L-10 -19 Z M14 -22 L7 -22 L10 -19 Z" fill="#f4f9ff"/>'
      + '<rect x="-2.5" y="-4" width="5" height="6" fill="#4a2f1f"/>' + lights
      + '<path d="M0 -50 L1.6 -46.4 L5.4 -46 L2.6 -43.4 L3.4 -39.6 L0 -41.6 L-3.4 -39.6 L-2.6 -43.4 L-5.4 -46 L-1.6 -46.4 Z" fill="#ffd166"/></g>'
      // a snowman
      + '<g transform="translate(362 206)"><circle cx="0" cy="-8" r="10" fill="#fbfdff"/><circle cx="0" cy="-23" r="7" fill="#fbfdff"/>'
      + '<rect x="-6" y="-33" width="12" height="3" fill="#1b1b1f"/><rect x="-4" y="-40" width="8" height="8" fill="#1b1b1f"/>'
      + '<path d="M-6 -18 Q0 -15 6 -18 L6 -16 Q0 -13 -6 -16 Z" fill="#e5252c"/><path d="M0 -23 L6 -22 L0 -21 Z" fill="#ff8c1a"/>'
      + '<circle cx="-2.4" cy="-25" r="1" fill="#1b1b1f"/><circle cx="2.4" cy="-25" r="1" fill="#1b1b1f"/></g>'
      + '</svg>';
  };

  // The whole snowy night behind Home and the lobby: sky, moon, stars,
  // Santa's sleigh now and then, two layers of falling snow, the village.
  function nightLayer() {
    var stars = '';
    for (var i = 0; i < 26; i++) {
      stars += '<i class="hx-star" style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 55).toFixed(1)
        + '%;animation-delay:' + (Math.random() * 3).toFixed(2) + 's;transform:scale(' + (0.5 + Math.random() * 0.6).toFixed(2) + ')"></i>';
    }
    var flakes = function (n, cls, smin, smax, dmin, dmax) {
      var f = '<div class="hx-flakes ' + cls + '">';
      for (var j = 0; j < n; j++) {
        var sz = smin + Math.random() * (smax - smin);
        var dur = dmin + Math.random() * (dmax - dmin);
        f += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;width:' + sz.toFixed(1) + 'px;height:' + sz.toFixed(1)
          + 'px;animation-duration:' + dur.toFixed(1) + 's;animation-delay:-' + (Math.random() * dur).toFixed(1) + 's"></i>';
      }
      return f + '</div>';
    };
    return '<div class="hx-night" aria-hidden="true"><div class="hx-night-sky">' + stars
      + '<span class="hx-moon"></span><span class="hx-sleigh-path">' + A.sleigh() + '</span></div>'
      + flakes(30, 'hx-far', 1.5, 3, 14, 22)
      + '<div class="hx-night-village">' + A.snowVillage() + '</div>'
      + flakes(16, 'hx-near', 3.5, 6, 8, 13) + '</div>';
  }

  // Each drawing can appear several times on a page; give every copy its own
  // gradient ids (a gradient in a display:none SVG does not paint in Chrome).
  var uidN = 0;
  Object.keys(A).forEach(function (k) {
    var f = A[k];
    if (typeof f !== 'function') return;
    A[k] = function () {
      var n = ++uidN;
      return f.apply(null, arguments).replace(/id="(hx[A-Za-z]+)"/g, 'id="$1_' + n + '"')
        .replace(/url\(#(hx[A-Za-z]+)\)/g, 'url(#$1_' + n + ')');
    };
  });

  // A strand of fairy lights: real bulbs, each with its own glow, hung in
  // scallops; they brighten and dim in turn (slowly -- never a flash).
  function strand(n) {
    var html = '<div class="hx-strand" aria-hidden="true"><svg class="hx-wire" viewBox="0 0 100 10" preserveAspectRatio="none">';
    var d = 'M0 1';
    for (var i = 0; i < n; i++) {
      var x0 = (i * 100) / n, x1 = ((i + 1) * 100) / n;
      d += ' Q' + ((x0 + x1) / 2).toFixed(2) + ' 9 ' + x1.toFixed(2) + ' 1';
    }
    html += '<path d="' + d + '" stroke="#24362c" stroke-width="1.2" fill="none" vector-effect="non-scaling-stroke"/></svg>';
    var colors = ['#ff5b5b', '#ffd166', '#4ade80', '#60a5fa', '#ff7ab8'];
    if (phase === 'newyear') colors = ['#ffd166', '#fff4c7', '#f2c14e', '#ffe9a8'];
    for (var j = 0; j < n; j++) {
      html += '<span class="hx-bulb" style="left:' + (((j + 0.5) * 100) / n).toFixed(2) + '%;--c:' + colors[j % colors.length]
        + ';animation-delay:' + ((j % 5) * 0.45).toFixed(2) + 's"></span>';
    }
    return html + '</div>';
  }

  // The night behind a screen: sky, moon, stars, the village (with a Fluent
  // Christmas tree and snowman standing in its snow bank), and the season's
  // touch in the sky -- Santa's sleigh, or fireworks.
  function nightLayer() {
    var stars = '';
    for (var i = 0; i < 26; i++) {
      stars += '<i class="hx-star" style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 55).toFixed(1)
        + '%;animation-delay:' + (Math.random() * 3).toFixed(2) + 's;transform:scale(' + (0.5 + Math.random() * 0.6).toFixed(2) + ')"></i>';
    }
    var sky = '';
    if (phase === 'xmas') sky = '<span class="hx-sleigh-path">' + A.sleigh() + '</span>';
    else {
      [[18, 20, '#ffd166', 0], [74, 14, '#ff6fa5', 1.3], [46, 9, '#7bdff2', 2.4], [86, 30, '#fff4c7', 3.3], [30, 34, '#b794ff', 4.1]].forEach(function (b) {
        sky += '<i class="hx-burst" style="left:' + b[0] + '%;top:' + b[1] + '%;--burst:' + b[2] + ';animation-delay:' + b[3] + 's"></i>';
      });
    }
    return '<div class="hx-night" aria-hidden="true"><div class="hx-night-sky">' + stars
      + '<span class="hx-moon"></span>' + sky + '</div>'
      + '<div class="hx-night-village">' + A.snowVillage()
      + pic('christmas-tree', 'hx-v-tree') + pic('snowman', 'hx-v-snowman') + '</div></div>';
  }

  // Falling snow over every screen: one layer for the whole app, under the
  // popups. Small, sparse flakes, so cards and buttons always read clearly.
  function snowAll() {
    if (document.getElementById('hx-snow')) return;
    var f = '<div id="hx-snow" aria-hidden="true">';
    for (var j = 0; j < 34; j++) {
      var near = j % 3 === 0;
      var sz = near ? 3.5 + Math.random() * 2.5 : 1.6 + Math.random() * 1.8;
      var dur = near ? 9 + Math.random() * 5 : 14 + Math.random() * 9;
      f += '<i class="' + (near ? 'n' : 'f') + '" style="left:' + (Math.random() * 100).toFixed(1) + '%;width:' + sz.toFixed(1) + 'px;height:' + sz.toFixed(1)
        + 'px;animation-duration:' + dur.toFixed(1) + 's;animation-delay:-' + (Math.random() * dur).toFixed(1) + 's"></i>';
    }
    document.body.insertAdjacentHTML('beforeend', f + '</div>');
  }

  window.LCHoliday = { phase: phase, pic: pic };
  if (!phase) return;
  root.style.setProperty('--hx-hat', 'url("' + (phase === 'xmas' ? A.santaHatURI : A.partyHatURI) + '")');

  // ------------------------------------------------------------- SPLASH --
  (function splash() {
    var intro = document.getElementById('screen-intro');
    var box = intro && intro.querySelector('.intro-holiday');
    if (!box) return;
    // The night goes first in the splash, under the cards and the words.
    var scene = document.createElement('div');
    scene.className = 'hx-intro-scene';
    scene.innerHTML = nightLayer();
    intro.insertAdjacentElement('afterbegin', scene);
    var lights = box.querySelector('.intro-lights');
    if (lights) lights.outerHTML = strand(11).replace('hx-strand', 'hx-strand intro-lights');
  })();

  // -------------------------------------------------------- PAGE PARTS --
  function decorate() {
    ['screen-landing', 'screen-group', 'screen-lobby', 'screen-game'].forEach(function (id) {
      var s = document.getElementById(id);
      if (s && !s.querySelector(':scope > .hx-night')) s.insertAdjacentHTML('afterbegin', nightLayer());
    });
    snowAll();
    // The game-over card: Santa and the tree beside the trophy (Christmas),
    // the confetti ball and the cake (New Year).
    var art = document.querySelector('#overlay-gameover .gameover-art');
    if (art && !art.querySelector('.hx-go')) {
      art.insertAdjacentHTML('afterbegin', '<span class="hx-go hx-go-left">' + (phase === 'xmas' ? pic('santa-claus') : pic('confetti-ball')) + '</span>');
      art.insertAdjacentHTML('beforeend', '<span class="hx-go hx-go-right">' + (phase === 'xmas' ? pic('christmas-tree') : pic('cake')) + '</span>');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate);
  else decorate();
})();
