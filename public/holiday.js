/* ==========================================================================
   CHRISTMAS AND NEW YEAR -- ARTWORK AND DECORATIONS (Dec 2026 - Jan 2027)
   ==========================================================================
   Original artwork, drawn here as inline SVG (no images, nothing to
   download): Santa, a decorated Christmas tree, a Christmas cake, gift boxes,
   a snowman, holly, fairy lights, Santa's sleigh across the moon; and for
   the New Year a gold 2027, a city skyline under fireworks, a midnight
   clock, balloons and a New Year cake.

   Loaded straight after the opening screen in index.html (not deferred), so
   the splash scene is in place for its very first frame. It only reads the
   `holiday` / `xmas` / `newyear` classes that index.html's early script put
   on <html> -- the date rules live there and in holidayPhase() in app.js.
   With neither class it does nothing at all.

   What it adds, all decoration (pointer-events: none, nothing to tap):
     - the splash scene
     - fairy-light strands under every top bar (Home, lobby)
     - gentle snowfall (Christmas) or drifting gold sparkles (New Year) on the
       Home and lobby screens -- never over the game table
     - a little tree and Santa (or balloons and the cake) in the empty corners
       of the game table, under the seats
     - Santa and the tree (or the cake and balloons) beside the trophy on the
       game-over card
   app.js uses window.LCHoliday.art(name) for the Home panel's scene.
   ========================================================================== */
(function () {
  var root = document.documentElement;
  var phase = root.classList.contains('xmas') ? 'xmas'
    : root.classList.contains('newyear') ? 'newyear' : '';

  // ---------------------------------------------------------------- ART --
  var A = {};

  A.santa = function () {
    return '<svg class="hx-santa" viewBox="0 0 120 150" aria-hidden="true">'
      + '<defs>'
      + '<linearGradient id="hxCoat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ef3b3b"/><stop offset="1" stop-color="#a5121c"/></linearGradient>'
      + '<radialGradient id="hxFace" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#ffe0c7"/><stop offset="1" stop-color="#f0b48f"/></radialGradient>'
      + '</defs>'
      + '<ellipse cx="60" cy="146" rx="36" ry="4" fill="rgba(0,0,0,.28)"/>'
      // boots
      + '<rect x="36" y="134" width="20" height="11" rx="5" fill="#1b1b1f"/><rect x="64" y="134" width="20" height="11" rx="5" fill="#1b1b1f"/>'
      // waving arm (behind body)
      + '<g class="hx-wave"><path d="M40 86 Q24 72 20 50" stroke="url(#hxCoat)" stroke-width="15" stroke-linecap="round" fill="none"/>'
      + '<rect x="11" y="49" width="17" height="6" rx="3" fill="#fff" transform="rotate(-15 19 52)"/>'
      + '<circle cx="18" cy="42" r="8" fill="#1f6b3c"/></g>'
      // coat
      + '<path d="M30 138 Q27 104 40 82 Q60 72 80 82 Q93 104 90 138 Z" fill="url(#hxCoat)"/>'
      + '<rect x="27" y="128" width="66" height="12" rx="6" fill="#fff"/>'
      + '<rect x="56" y="84" width="8" height="46" rx="3" fill="#fff"/>'
      + '<rect x="31" y="108" width="58" height="9" rx="2" fill="#1b1b1f"/>'
      + '<rect x="53" y="106" width="14" height="13" rx="2.5" fill="none" stroke="#f2c14e" stroke-width="3"/>'
      // other arm, holding the Christmas cake on a plate
      + '<path d="M82 88 Q96 100 94 112" stroke="url(#hxCoat)" stroke-width="14" stroke-linecap="round" fill="none"/>'
      + '<ellipse cx="96" cy="114" rx="20" ry="4" fill="#ffe08a" stroke="#d6a62c" stroke-width="1"/>'
      + '<path d="M82 99 L82 111 Q96 116 110 111 L110 99 Z" fill="#7a3e1d"/>'
      + '<circle cx="87" cy="107" r="1.2" fill="#3b1a0b"/><circle cx="96" cy="109" r="1.2" fill="#3b1a0b"/><circle cx="104" cy="106" r="1.2" fill="#3b1a0b"/>'
      + '<ellipse cx="96" cy="99" rx="14" ry="3.6" fill="#fffaf2"/>'
      + '<path d="M82 99 Q83 104 85 102 Q87 106 89 102.5 Q91 105 93 102.5 Q95 106 97 102.5 Q99 105 101 102.5 Q103 106 105 102.5 Q107 105 110 99 Z" fill="#fffaf2"/>'
      + '<path d="M96 97 Q90 91 86 95 Q90 96 96 97 Q102 91 106 95 Q102 96 96 97" fill="#1f8a4c"/>'
      + '<circle cx="94.4" cy="96" r="1.8" fill="#e5252c"/><circle cx="97.6" cy="96" r="1.8" fill="#e5252c"/><circle cx="96" cy="93.6" r="1.8" fill="#d01f28"/>'
      + '<circle cx="84" cy="113" r="6" fill="#1f6b3c"/>'
      // head
      + '<circle cx="60" cy="60" r="16" fill="url(#hxFace)"/>'
      + '<path d="M40 62 Q40 96 60 100 Q80 96 80 62 Q72 72 60 70 Q48 72 40 62 Z" fill="#fff"/>'
      + '<path d="M50 70 Q55 64 60 69 Q65 64 70 70 Q65 74 60 71 Q55 74 50 70 Z" fill="#f4f4f4" stroke="#e6e6e6" stroke-width=".6"/>'
      + '<circle cx="60" cy="65" r="3.4" fill="#e9898a"/>'
      + '<circle cx="53.5" cy="58" r="1.9" fill="#2a1d1d"/><circle cx="66.5" cy="58" r="1.9" fill="#2a1d1d"/>'
      + '<circle cx="50" cy="64" r="3" fill="#f7a3a3" opacity=".7"/><circle cx="70" cy="64" r="3" fill="#f7a3a3" opacity=".7"/>'
      + '<path d="M49 53 q4 -3 8 0 M63 53 q4 -3 8 0" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/>'
      // hat
      + '<path d="M43 50 Q47 22 72 22 Q92 26 98 46 L90 47 Q85 34 74 35 Q66 37 77 50 Z" fill="url(#hxCoat)"/>'
      + '<rect x="40" y="45" width="40" height="10" rx="5" fill="#fff"/>'
      + '<circle cx="96" cy="48" r="6.5" fill="#fff"/>'
      + '</svg>';
  };

  A.tree = function () {
    var b = '';
    var baubles = [[52,50,'#e5252c'],[70,58,'#f2c14e'],[44,78,'#3b82f6'],[76,86,'#e5252c'],[58,96,'#c084fc'],
      [36,112,'#f2c14e'],[86,116,'#3b82f6'],[62,122,'#e5252c'],[48,128,'#c084fc'],[78,130,'#f2c14e']];
    baubles.forEach(function (o) {
      b += '<circle cx="' + o[0] + '" cy="' + o[1] + '" r="4.6" fill="' + o[2] + '"/>'
        + '<circle cx="' + (o[0] - 1.4) + '" cy="' + (o[1] - 1.6) + '" r="1.4" fill="rgba(255,255,255,.75)"/>';
    });
    var lights = '';
    [[60,36,'#fff3b0'],[48,64,'#ff8a8a'],[66,72,'#9be7ff'],[58,84,'#fff3b0'],[40,98,'#9be7ff'],[80,100,'#ff8a8a'],
      [70,110,'#fff3b0'],[30,126,'#ff8a8a'],[92,126,'#9be7ff'],[56,112,'#ffd1f0']].forEach(function (o, i) {
      lights += '<circle class="hx-tw" style="animation-delay:' + (i * 0.37).toFixed(2) + 's" cx="' + o[0] + '" cy="' + o[1] + '" r="2.2" fill="' + o[2] + '"/>';
    });
    return '<svg class="hx-tree" viewBox="0 0 120 160" aria-hidden="true">'
      + '<defs><linearGradient id="hxPine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3cbf6c"/><stop offset=".55" stop-color="#1c8a4a"/><stop offset="1" stop-color="#0f5a31"/></linearGradient>'
      + '<radialGradient id="hxStarGlow"><stop offset="0" stop-color="rgba(255,220,120,.85)"/><stop offset="1" stop-color="rgba(255,220,120,0)"/></radialGradient></defs>'
      + '<ellipse cx="60" cy="154" rx="46" ry="5" fill="rgba(0,0,0,.25)"/>'
      + '<rect x="53" y="136" width="14" height="16" rx="2" fill="#7a4a21"/>'
      + '<path d="M60 70 L104 134 Q92 140 82 135 Q71 141 60 135 Q49 141 38 135 Q28 140 16 134 Z" fill="url(#hxPine)"/>'
      + '<path d="M60 40 L94 98 Q84 103 76 99 Q68 104 60 99 Q52 104 44 99 Q36 103 26 98 Z" fill="url(#hxPine)"/>'
      + '<path d="M60 14 L84 62 Q76 66 68 62 Q60 67 52 62 Q44 66 36 62 Z" fill="url(#hxPine)"/>'
      // snow on the branch tips
      + '<path d="M36 62 Q44 66 52 62 Q60 67 68 62 Q76 66 84 62 L82 59 Q75 62 68 59 Q60 63 52 59 Q45 62 38 59 Z" fill="#f4fbff" opacity=".9"/>'
      + '<path d="M26 98 Q36 103 44 99 Q52 104 60 99 Q68 104 76 99 Q84 103 94 98 L92 95 Q84 99 76 96 Q68 100 60 96 Q52 100 44 96 Q36 99 28 95 Z" fill="#f4fbff" opacity=".9"/>'
      + '<path d="M16 134 Q28 140 38 135 Q49 141 60 135 Q71 141 82 135 Q92 140 104 134 L102 131 Q92 136 82 132 Q71 137 60 132 Q49 137 38 132 Q28 136 18 131 Z" fill="#f4fbff" opacity=".9"/>'
      // gold garland
      + '<path d="M42 52 Q60 60 78 48 M34 88 Q60 100 86 84 M24 124 Q62 136 98 118" stroke="#f2c14e" stroke-width="1.6" fill="none" opacity=".9"/>'
      + b + lights
      + '<circle cx="60" cy="13" r="14" fill="url(#hxStarGlow)" class="hx-glow"/>'
      + '<path d="M60 3 L63.2 10.6 L71.4 11.3 L65.2 16.6 L67.1 24.6 L60 20.3 L52.9 24.6 L54.8 16.6 L48.6 11.3 L56.8 10.6 Z" fill="#ffd166" stroke="#e7a92b" stroke-width="1"/>'
      + '</svg>';
  };

  A.gift = function (body, ribbon, w, h) {
    w = w || 30; h = h || 24;
    return '<svg class="hx-gift" viewBox="0 0 ' + (w + 4) + ' ' + (h + 12) + '" aria-hidden="true">'
      + '<rect x="2" y="12" width="' + w + '" height="' + h + '" rx="2.5" fill="' + body + '"/>'
      + '<rect x="0" y="8" width="' + (w + 4) + '" height="7" rx="2" fill="' + body + '" style="filter:brightness(1.15)"/>'
      + '<rect x="' + (w / 2 - 1) + '" y="8" width="6" height="' + (h + 4) + '" fill="' + ribbon + '"/>'
      + '<path d="M' + (w / 2 + 2) + ' 9 q-10 -10 -13 -2 q3 5 13 2 q10 -10 13 -2 q-3 5 -13 2" fill="' + ribbon + '" stroke="rgba(0,0,0,.15)" stroke-width=".8"/>'
      + '</svg>';
  };

  A.cake = function () {
    return '<svg class="hx-cake" viewBox="0 0 100 92" aria-hidden="true">'
      + '<defs><linearGradient id="hxCakeBody" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6b3418"/><stop offset=".5" stop-color="#8d4a24"/><stop offset="1" stop-color="#5a2a12"/></linearGradient></defs>'
      + '<ellipse cx="50" cy="82" rx="44" ry="8" fill="#f2c14e"/><ellipse cx="50" cy="80" rx="44" ry="8" fill="#ffe08a"/>'
      + '<path d="M16 46 L16 76 Q50 88 84 76 L84 46 Z" fill="url(#hxCakeBody)"/>'
      + '<circle cx="28" cy="64" r="2" fill="#3b1a0b"/><circle cx="44" cy="72" r="2" fill="#3b1a0b"/><circle cx="62" cy="66" r="2" fill="#3b1a0b"/><circle cx="74" cy="72" r="2" fill="#3b1a0b"/><circle cx="36" cy="58" r="1.6" fill="#c0392b"/><circle cx="68" cy="58" r="1.6" fill="#c0392b"/>'
      + '<ellipse cx="50" cy="46" rx="34" ry="9" fill="#fffaf2"/>'
      + '<path d="M16 46 Q17 56 21 52 Q24 60 28 54 Q32 62 36 55 Q40 60 44 55 Q48 63 53 55 Q57 61 61 55 Q65 62 69 54 Q73 59 77 53 Q81 58 84 46 Q50 58 16 46 Z" fill="#fffaf2"/>'
      // holly on top
      + '<path d="M50 42 Q40 30 30 38 Q34 40 34 44 Q40 42 42 46 Q46 42 50 42 Z" fill="#1f8a4c"/>'
      + '<path d="M50 42 Q60 30 70 38 Q66 40 66 44 Q60 42 58 46 Q54 42 50 42 Z" fill="#17703c"/>'
      + '<circle cx="47" cy="40" r="3.4" fill="#e5252c"/><circle cx="53" cy="40" r="3.4" fill="#e5252c"/><circle cx="50" cy="35.5" r="3.4" fill="#d01f28"/>'
      + '<circle cx="46" cy="39" r="1" fill="rgba(255,255,255,.7)"/>'
      + '</svg>';
  };

  A.snowman = function () {
    return '<svg class="hx-snowman" viewBox="0 0 80 110" aria-hidden="true">'
      + '<defs><radialGradient id="hxSnow" cx=".4" cy=".35" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cfe3f2"/></radialGradient></defs>'
      + '<ellipse cx="40" cy="106" rx="30" ry="4" fill="rgba(0,0,0,.22)"/>'
      + '<path d="M18 66 L4 52 M62 66 L76 50 M8 56 L2 58 M72 54 L78 56" stroke="#6b4423" stroke-width="2.6" stroke-linecap="round"/>'
      + '<circle cx="40" cy="84" r="22" fill="url(#hxSnow)"/>'
      + '<circle cx="40" cy="54" r="16" fill="url(#hxSnow)"/>'
      + '<circle cx="40" cy="28" r="13" fill="url(#hxSnow)"/>'
      + '<path d="M27 38 Q40 46 53 38 L54 43 Q40 51 26 43 Z" fill="#e5252c"/><path d="M47 42 L50 58 L56 56 L52 41 Z" fill="#c81d26"/>'
      + '<rect x="27" y="10" width="26" height="5" rx="2" fill="#1b1b1f"/><rect x="31" y="-4" width="18" height="16" rx="2" fill="#1b1b1f"/><rect x="31" y="6" width="18" height="3" fill="#e5252c"/>'
      + '<circle cx="35" cy="25" r="1.8" fill="#1b1b1f"/><circle cx="45" cy="25" r="1.8" fill="#1b1b1f"/>'
      + '<path d="M40 29 L52 31 L40 32 Z" fill="#ff8c1a"/>'
      + '<circle cx="40" cy="52" r="2" fill="#1b1b1f"/><circle cx="40" cy="60" r="2" fill="#1b1b1f"/><circle cx="40" cy="78" r="2.2" fill="#1b1b1f"/>'
      + '</svg>';
  };

  A.holly = function () {
    return '<svg class="hx-holly" viewBox="0 0 60 40" aria-hidden="true">'
      + '<path d="M30 22 Q16 4 2 14 Q8 16 7 22 Q14 20 16 27 Q22 22 30 22 Z" fill="#1f8a4c"/>'
      + '<path d="M30 22 Q44 4 58 14 Q52 16 53 22 Q46 20 44 27 Q38 22 30 22 Z" fill="#17703c"/>'
      + '<path d="M30 22 Q18 14 8 16 M30 22 Q42 14 52 16" stroke="rgba(255,255,255,.25)" stroke-width="1" fill="none"/>'
      + '<circle cx="26" cy="24" r="4.4" fill="#e5252c"/><circle cx="34" cy="24" r="4.4" fill="#d01f28"/><circle cx="30" cy="17.5" r="4.4" fill="#e5252c"/>'
      + '<circle cx="24.8" cy="22.6" r="1.3" fill="rgba(255,255,255,.75)"/><circle cx="28.8" cy="16" r="1.3" fill="rgba(255,255,255,.75)"/>'
      + '</svg>';
  };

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

  A.bells = function () {
    return '<svg class="hx-bells" viewBox="0 0 60 50" aria-hidden="true">'
      + '<defs><linearGradient id="hxBell" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#c99a2e"/></linearGradient></defs>'
      + '<path d="M18 16 Q10 18 10 32 L6 38 L30 38 L26 32 Q26 18 18 16 Z" fill="url(#hxBell)" transform="rotate(-14 18 28)"/>'
      + '<path d="M42 16 Q34 18 34 32 L30 38 L54 38 L50 32 Q50 18 42 16 Z" fill="url(#hxBell)" transform="rotate(14 42 28)"/>'
      + '<circle cx="16" cy="41" r="3" fill="#c99a2e"/><circle cx="44" cy="41" r="3" fill="#c99a2e"/>'
      + '<path d="M30 12 q-12 -12 -16 -2 q4 6 16 2 q12 -12 16 -2 q-4 6 -16 2" fill="#e5252c"/><circle cx="30" cy="12" r="3.4" fill="#b3121b"/>'
      + '</svg>';
  };

  // ---- New Year ----
  A.nyCake = function () {
    return '<svg class="hx-nycake" viewBox="0 0 100 110" aria-hidden="true">'
      + '<ellipse cx="50" cy="100" rx="44" ry="7" fill="#c99a2e"/><ellipse cx="50" cy="98" rx="44" ry="7" fill="#ffe08a"/>'
      + '<rect x="16" y="66" width="68" height="32" rx="4" fill="#fbe4ee"/>'
      + '<path d="M16 70 Q22 80 28 72 Q34 82 40 72 Q46 82 52 72 Q58 82 64 72 Q70 82 76 72 Q80 78 84 70 L84 66 L16 66 Z" fill="#fff"/>'
      + '<rect x="16" y="86" width="68" height="4" fill="#f2c14e"/>'
      + '<rect x="28" y="42" width="44" height="26" rx="4" fill="#f9cfe0"/>'
      + '<path d="M28 46 Q33 54 38 47 Q43 55 48 47 Q53 55 58 47 Q63 55 68 47 Q70 50 72 46 L72 42 L28 42 Z" fill="#fff"/>'
      + '<rect x="28" y="60" width="44" height="3" fill="#f2c14e"/>'
      + '<text x="50" y="36" text-anchor="middle" font-family="Georgia,serif" font-weight="800" font-size="17" fill="#f2c14e" stroke="#a9781c" stroke-width=".6">2027</text>'
      + '<path d="M50 20 L50 10" stroke="#e8e8e8" stroke-width="2"/>'
      + '<g class="hx-spark"><circle cx="50" cy="8" r="2.4" fill="#fff6c8"/><path d="M50 1 L50 4 M43 8 L46 8 M54 8 L57 8 M45 3 L47 5 M55 3 L53 5" stroke="#ffd166" stroke-width="1.4" stroke-linecap="round"/></g>'
      + '</svg>';
  };

  A.balloons = function () {
    var one = function (x, y, c, d) {
      return '<g class="hx-bob" style="animation-delay:' + d + 's">'
        + '<path d="M' + x + ' ' + (y + 17) + ' Q' + (x - 4) + ' ' + (y + 34) + ' ' + (x + 2) + ' ' + (y + 52) + '" stroke="rgba(255,255,255,.55)" stroke-width="1" fill="none"/>'
        + '<ellipse cx="' + x + '" cy="' + y + '" rx="12" ry="15" fill="' + c + '"/>'
        + '<path d="M' + (x - 2) + ' ' + (y + 15) + ' L' + (x + 2) + ' ' + (y + 15) + ' L' + x + ' ' + (y + 18) + ' Z" fill="' + c + '"/>'
        + '<ellipse cx="' + (x - 4) + '" cy="' + (y - 6) + '" rx="3" ry="5" fill="rgba(255,255,255,.45)"/></g>';
    };
    return '<svg class="hx-balloons" viewBox="0 0 70 90" aria-hidden="true">'
      + one(18, 22, '#f2c14e', 0) + one(50, 18, '#e5252c', 0.6) + one(34, 34, '#7c8cff', 1.1) + '</svg>';
  };

  A.clock = function () {
    var ticks = '';
    for (var i = 0; i < 12; i++) {
      ticks += '<rect x="29" y="5" width="2" height="5" fill="#2b2b2b" transform="rotate(' + (i * 30) + ' 30 30)"/>';
    }
    return '<svg class="hx-clock" viewBox="0 0 60 60" aria-hidden="true">'
      + '<circle cx="30" cy="30" r="27" fill="#fff8e1" stroke="#f2c14e" stroke-width="4"/>' + ticks
      + '<path d="M30 30 L30 12" stroke="#1b1b1f" stroke-width="3" stroke-linecap="round"/>'
      + '<path d="M30 30 L28.6 17" stroke="#1b1b1f" stroke-width="2" stroke-linecap="round"/>'
      + '<circle cx="30" cy="30" r="2.6" fill="#e5252c"/></svg>';
  };

  A.skyline = function () {
    // A generic night skyline with lit windows.
    var w = '';
    var blocks = [[0,40,26],[24,26,22],[44,52,18],[60,34,26],[84,58,14],[110,30,24],[132,46,20],[150,22,28],[176,50,16],[190,36,26],[214,60,14],[226,28,22],[246,44,26],[270,32,30],[298,54,22]];
    var bars = '';
    blocks.forEach(function (b) {
      bars += '<rect x="' + b[0] + '" y="' + (80 - b[1]) + '" width="' + b[2] + '" height="' + b[1] + '"/>';
      for (var yy = 80 - b[1] + 6; yy < 76; yy += 8) {
        for (var xx = b[0] + 4; xx < b[0] + b[2] - 3; xx += 6) {
          if ((xx * 7 + yy * 13) % 5 < 2) w += '<rect x="' + xx + '" y="' + yy + '" width="2.4" height="3" fill="#ffd98a" opacity=".85"/>';
        }
      }
    });
    return '<svg class="hx-skyline" viewBox="0 0 320 80" preserveAspectRatio="xMidYMax slice" aria-hidden="true">'
      + '<g fill="#0a0f26">' + bars
      + '</g>' + w + '</svg>';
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

  // ------------------------------------------------------------- SCENES --
  // The Home panel's picture (app.js puts it in the panel).
  A.xmasScene = function () {
    var stars = '';
    [[8,10],[22,24],[40,8],[58,30],[74,12],[92,22],[30,40],[86,40],[14,52],[66,46]].forEach(function (s, i) {
      stars += '<i class="hx-star" style="left:' + s[0] + '%;top:' + s[1] + '%;animation-delay:' + (i * 0.43).toFixed(2) + 's"></i>';
    });
    return '<div class="hx-scene hx-scene-xmas" aria-hidden="true">'
      + '<div class="hx-sky">' + stars + '<span class="hx-moon"></span>'
      + '<span class="hx-sleigh-path">' + A.sleigh() + '</span></div>'
      + '<div class="hx-ground"></div>'
      + '<div class="hx-place hx-p-snowman">' + A.snowman() + '</div>'
      + '<div class="hx-place hx-p-tree">' + A.tree() + '</div>'
      + '<div class="hx-place hx-p-gifts">' + A.gift('#e5252c', '#f2c14e', 30, 22) + A.gift('#2b8a4e', '#e5252c', 24, 18) + A.gift('#f2c14e', '#b3121b', 20, 16) + '</div>'
      + '<div class="hx-place hx-p-santa">' + A.santa() + '</div>'
      + '</div>';
  };
  A.nyScene = function () {
    var stars = '';
    [[6,12],[18,30],[30,8],[46,22],[62,10],[78,28],[90,14],[54,40],[24,46],[84,46]].forEach(function (s, i) {
      stars += '<i class="hx-star" style="left:' + s[0] + '%;top:' + s[1] + '%;animation-delay:' + (i * 0.41).toFixed(2) + 's"></i>';
    });
    var bursts = '';
    [[22,30,'#ffd166',0],[72,22,'#ff6fa5',1.2],[48,14,'#7bdff2',2.3],[86,38,'#fff4c7',3.1],[10,20,'#b794ff',4]].forEach(function (b) {
      bursts += '<i class="hx-burst" style="left:' + b[0] + '%;top:' + b[1] + '%;--burst:' + b[2] + ';animation-delay:' + b[3] + 's"></i>';
    });
    return '<div class="hx-scene hx-scene-ny" aria-hidden="true">'
      + '<div class="hx-sky">' + stars + bursts + '</div>'
      + '<div class="hx-place hx-p-skyline">' + A.skyline() + '</div>'
      + '<div class="hx-place hx-p-balloons">' + A.balloons() + '</div>'
      + '<div class="hx-place hx-p-year">2027</div>'
      + '<div class="hx-place hx-p-nycake">' + A.nyCake() + '</div>'
      + '<div class="hx-place hx-p-clock">' + A.clock() + '</div>'
      + '</div>';
  };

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

  function snowLayer(id) {
    var s = '<div id="' + id + '" class="hx-snowfall" aria-hidden="true">';
    for (var i = 0; i < 26; i++) {
      var size = 2 + Math.round(Math.random() * 4);
      s += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;width:' + size + 'px;height:' + size + 'px;'
        + 'animation-duration:' + (9 + Math.random() * 9).toFixed(1) + 's;animation-delay:-' + (Math.random() * 18).toFixed(1) + 's;'
        + 'opacity:' + (0.45 + Math.random() * 0.5).toFixed(2) + '"></i>';
    }
    return s + '</div>';
  }

  // Each drawing can appear several times on a page (and in hidden places,
  // like the game-over card). A gradient referenced from an SVG that is
  // display:none does not paint in Chrome, so every copy gets its own ids.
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

  window.LCHoliday = {
    phase: phase,
    art: function (name) { return A[name] ? A[name]() : ''; },
  };
  if (!phase) return;
  root.style.setProperty('--hx-hat', 'url("' + (phase === 'xmas' ? A.santaHatURI : A.partyHatURI) + '")');

  // ------------------------------------------------------------- SPLASH --
  (function splash() {
    var box = document.querySelector('#screen-intro .intro-holiday');
    if (!box) return;
    var scene = document.createElement('div');
    scene.className = 'hx-intro-scene';
    if (phase === 'xmas') {
      scene.innerHTML = '<span class="hx-moon"></span><span class="hx-sleigh-path">' + A.sleigh() + '</span>'
        + '<div class="hx-intro-ground"></div>'
        + '<div class="hx-intro-left">' + A.tree() + '</div>'
        + '<div class="hx-intro-right">' + A.snowman() + '</div>';
    } else {
      scene.innerHTML = '<div class="hx-intro-skyline">' + A.skyline() + '</div>';
    }
    box.insertAdjacentElement('afterbegin', scene);
    var lights = box.querySelector('.intro-lights');
    if (lights) lights.outerHTML = strand(11).replace('hx-strand', 'hx-strand intro-lights');
  })();

  // -------------------------------------------------------- PAGE PARTS --
  function decorate() {
    if (phase === 'xmas') return decorateSnowyNight();
    // Lights under every top bar (Home, lobby).
    document.querySelectorAll('.landing-topbar').forEach(function (bar) {
      if (bar.querySelector('.hx-strand')) return;
      bar.insertAdjacentHTML('beforeend', strand(9));
    });
    // Snowfall / gold sparkles behind the Home and lobby content.
    ['screen-landing', 'screen-lobby'].forEach(function (id) {
      var s = document.getElementById(id);
      if (s && !s.querySelector('.hx-snowfall')) s.insertAdjacentHTML('afterbegin', snowLayer('hx-snow-' + id));
    });
    // The lobby: a little scene at the foot of the panels while people
    // gather (hidden on short screens, see style.css).
    var lobbyBody = document.querySelector('#screen-lobby .landing-body');
    if (lobbyBody && !lobbyBody.querySelector('.hx-lobby-scene')) {
      var ls = phase === 'xmas'
        ? '<div class="hx-ls-ground"></div><span class="hx-ls hx-ls-snowman">' + A.snowman() + '</span>'
          + '<span class="hx-ls hx-ls-tree">' + A.tree() + '</span>'
          + '<span class="hx-ls hx-ls-gifts">' + A.gift('#e5252c', '#f2c14e', 30, 22) + A.gift('#2b8a4e', '#e5252c', 24, 18) + '</span>'
          + '<span class="hx-ls hx-ls-santa">' + A.santa() + '</span>'
        : '<span class="hx-ls hx-ls-balloons">' + A.balloons() + '</span>'
          + '<span class="hx-ls hx-ls-year">2027</span>'
          + '<span class="hx-ls hx-ls-nycake">' + A.nyCake() + '</span>';
      lobbyBody.insertAdjacentHTML('beforeend', '<div class="hx-lobby-scene" aria-hidden="true">' + ls + '</div>');
    }
    // The table's empty corners.
    var table = document.getElementById('oval-table');
    if (table && !table.querySelector('.hx-table-decor')) {
      var deco = phase === 'xmas'
        ? '<div class="hx-td hx-td-tl">' + A.holly() + '</div><div class="hx-td hx-td-tr">' + A.bells() + '</div>'
          + '<div class="hx-td hx-td-bl">' + A.tree() + '</div>'
          + '<div class="hx-td hx-td-br">' + A.gift('#e5252c', '#f2c14e', 26, 20) + A.cake() + '</div>'
        : '<div class="hx-td hx-td-tl">' + A.balloons() + '</div><div class="hx-td hx-td-tr">' + A.clock() + '</div>'
          + '<div class="hx-td hx-td-br">' + A.nyCake() + '</div>';
      table.insertAdjacentHTML('afterbegin', '<div class="hx-table-decor" aria-hidden="true">' + deco + '</div>');
    }
    // The game-over card: Santa and the tree beside the trophy (Christmas),
    // the cake and balloons (New Year); a snow-capped, lit edge on the card.
    var art = document.querySelector('#overlay-gameover .gameover-art');
    if (art && !art.querySelector('.hx-go')) {
      art.insertAdjacentHTML('afterbegin', '<span class="hx-go hx-go-left">' + (phase === 'xmas' ? A.santa() : A.balloons()) + '</span>');
      art.insertAdjacentHTML('beforeend', '<span class="hx-go hx-go-right">' + (phase === 'xmas' ? A.tree() : A.nyCake()) + '</span>');
    }
    document.querySelectorAll('#overlay-gameover .card-panel, #overlay-round-result .card-panel').forEach(function (p) {
      if (!p.querySelector(':scope > .hx-strand')) p.insertAdjacentHTML('afterbegin', strand(8));
    });
  }
  // CHRISTMAS: a snowy night (Dec 2026 redesign). Not stickers on the old
  // look: the screens themselves become a winter night -- the sky, snow and
  // village behind Home and the lobby, frosted glass in front; and on the
  // game screen the same night around a table of winter-blue felt banked
  // with snow (style.css, SNOWY NIGHT).
  function decorateSnowyNight() {
    ['screen-landing', 'screen-lobby', 'screen-game'].forEach(function (id) {
      var s = document.getElementById(id);
      if (s && !s.querySelector(':scope > .hx-night')) s.insertAdjacentHTML('afterbegin', nightLayer());
    });
    var art = document.querySelector('#overlay-gameover .gameover-art');
    if (art && !art.querySelector('.hx-go')) {
      art.insertAdjacentHTML('afterbegin', '<span class="hx-go hx-go-left">' + A.snowman() + '</span>');
      art.insertAdjacentHTML('beforeend', '<span class="hx-go hx-go-right">' + A.tree() + '</span>');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate);
  else decorate();
})();
