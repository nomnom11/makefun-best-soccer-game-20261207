/* Senja Cup — crowd.js
   The stands: seeded dots of fans around the pitch, a Mexican wave
   and confetti when a goal goes in, a low groan when a big chance
   is missed. The crowd is decoration with a memory — it never
   touches gameplay, only the feel. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var GEO = SC.Pitch.GEO;
  var rng = SC.Players.rng(77007);

  var COLORS = ['#ffd34d', '#ff7a29', '#e33b3b', '#2f7fe0', '#3fae4e', '#f2f2f2', '#8b5cf6', '#12a5a0'];
  var fans = [];
  var wave = 0;        // 0..1, wave progress across the stands
  var cheering = 0;    // frames of celebration left
  var confetti = [];

  function buildFans() {
    fans = [];
    var i, x, y;
    // Top + bottom stands.
    for (i = 0; i < 260; i++) {
      x = 30 + rng() * (GEO.W - 60);
      y = rng() < 0.5 ? 8 + rng() * 44 : GEO.H - 52 + rng() * 44;
      fans.push({ x: x, y: y, c: COLORS[Math.floor(rng() * COLORS.length)], ph: rng() * Math.PI * 2, standing: false });
    }
    // Left + right stands.
    for (i = 0; i < 90; i++) {
      x = rng() < 0.5 ? 8 + rng() * 34 : GEO.W - 42 + rng() * 34;
      y = GEO.PY + 20 + rng() * (GEO.PH - 40);
      fans.push({ x: x, y: y, c: COLORS[Math.floor(rng() * COLORS.length)], ph: rng() * Math.PI * 2, standing: false });
    }
  }

  function celebrate(big) {
    cheering = big ? 200 : 120;
    wave = 0.001;
    var n = big ? 160 : 90;
    for (var i = 0; i < n; i++) {
      confetti.push({
        x: GEO.CX + (rng() - 0.5) * 700, y: 40 + rng() * 120,
        vx: (rng() - 0.5) * 2.4, vy: 1 + rng() * 2.2,
        c: COLORS[Math.floor(rng() * COLORS.length)], s: 3 + rng() * 4, rot: rng() * 6.28, vr: (rng() - 0.5) * 0.3
      });
    }
  }

  function update() {
    if (cheering > 0) cheering--;
    if (wave > 0) { wave += 0.011; if (wave > 1.4) wave = 0; }
    for (var i = confetti.length - 1; i >= 0; i--) {
      var c = confetti[i];
      c.x += c.vx; c.y += c.vy; c.rot += c.vr; c.vy += 0.03;
      if (c.y > GEO.H + 10) confetti.splice(i, 1);
    }
  }

  function draw(ctx, t) {
    // Stand base.
    ctx.fillStyle = 'rgba(10,16,32,0.55)';
    ctx.fillRect(0, 0, GEO.W, GEO.PY - 8);
    ctx.fillRect(0, GEO.PY + GEO.PH + 8, GEO.W, GEO.H - GEO.PY - GEO.PH - 8);
    ctx.fillRect(0, GEO.PY - 8, GEO.PX - 8, GEO.PH + 16);
    ctx.fillRect(GEO.PX + GEO.PW + 8, GEO.PY - 8, GEO.W - GEO.PX - GEO.PW - 8, GEO.PH + 16);
    for (var i = 0; i < fans.length; i++) {
      var f = fans[i];
      var jump = 0;
      if (cheering > 0) {
        // Wave: fans stand as the wave front passes their x.
        var front = wave * (GEO.W + 200) - 100;
        if (Math.abs(f.x - front) < 90) jump = -7 - 4 * Math.sin(t / 90 + f.ph);
        else if (cheering > 60) jump = -3 * Math.abs(Math.sin(t / 160 + f.ph));
      }
      ctx.beginPath(); ctx.arc(f.x, f.y + jump, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = f.c; ctx.fill();
      ctx.beginPath(); ctx.arc(f.x, f.y + jump - 5.5, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = '#f0c8a0'; ctx.fill();
    }
    // Confetti on top of everything.
    for (var j = 0; j < confetti.length; j++) {
      var c = confetti[j];
      ctx.save();
      ctx.translate(c.x, c.y); ctx.rotate(c.rot);
      ctx.fillStyle = c.c;
      ctx.fillRect(-c.s / 2, -c.s / 4, c.s, c.s / 2);
      ctx.restore();
    }
  }

  buildFans();
  SC.Crowd = { draw: draw, update: update, celebrate: celebrate, buildFans: buildFans };
})();
