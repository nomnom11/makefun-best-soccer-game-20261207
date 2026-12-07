/* Senja Cup — players.js
   Eight original street teams, formations, stamina, and the AI:
   teammates hold shape and support, opponents press, mark and
   counter, keepers track the ball and dive. Difficulty scales the
   away side's speed, reaction and shooting nerve. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var GEO = SC.Pitch.GEO;

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Eight original teams. Names, kits and ratings are invented here —
  // no real club, no licensed likeness.
  var TEAMS = [
    { code: 'SEN', name: 'Senja FC',        shirt: '#ff7a29', trim: '#ffd34d', shorts: '#20242e', rating: 82, form: '2-1-1', style: 'Balanced build-up' },
    { code: 'VOL', name: 'Volcano United',  shirt: '#e33b3b', trim: '#ffffff', shorts: '#1c1c1c', rating: 84, form: '2-1-1', style: 'High press' },
    { code: 'HAR', name: 'Harbor Lights',  shirt: '#2f7fe0', trim: '#aee2ff', shorts: '#10233d', rating: 79, form: '1-2-1', style: 'Wing play' },
    { code: 'MON', name: 'Monsoon City',   shirt: '#12a5a0', trim: '#e8fff6', shorts: '#0c2b2a', rating: 80, form: '2-1-1', style: 'Counter attack' },
    { code: 'KID', name: 'Kidul Rovers',    shirt: '#3fae4e', trim: '#e6ffcc', shorts: '#12351a', rating: 76, form: '1-2-1', style: 'Patient passing' },
    { code: 'BAT', name: 'Batik Athletic',  shirt: '#8b5cf6', trim: '#ffd34d', shorts: '#241239', rating: 83, form: '2-1-1', style: 'Through balls' },
    { code: 'LAV', name: 'Lava Flow',       shirt: '#7c2d12', trim: '#ff9a4d', shorts: '#160b08', rating: 78, form: '1-2-1', style: 'Long shots' },
    { code: 'COR', name: 'Coral Bay',       shirt: '#0ea5b7', trim: '#fff7d6', shorts: '#083344', rating: 81, form: '2-1-1', style: 'Quick one-twos' }
  ];

  var DIFFICULTY = {
    rookie: { label: 'Rookie', speed: 0.86, react: 0.35, shootNerve: 0.25, press: 0.5 },
    pro:    { label: 'Pro',    speed: 1.0,  react: 0.6,  shootNerve: 0.5,  press: 0.8 },
    legend: { label: 'Legend', speed: 1.12, react: 0.85, shootNerve: 0.8,  press: 1.0 }
  };

  // Formation slots as fractions of the pitch (x from own goal, y from top).
  // Home attacks right, away attacks left — away slots are mirrored.
  var FORMATIONS = {
    '2-1-1': [
      { role: 'GK',  x: 0.035, y: 0.50 },
      { role: 'DEF', x: 0.24,  y: 0.28 },
      { role: 'DEF', x: 0.24,  y: 0.72 },
      { role: 'MID', x: 0.46,  y: 0.50 },
      { role: 'ATT', x: 0.62,  y: 0.50 }
    ],
    '1-2-1': [
      { role: 'GK',  x: 0.035, y: 0.50 },
      { role: 'DEF', x: 0.22,  y: 0.50 },
      { role: 'MID', x: 0.44,  y: 0.26 },
      { role: 'MID', x: 0.44,  y: 0.74 },
      { role: 'ATT', x: 0.64,  y: 0.50 }
    ]
  };

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }

  function makePlayer(team, side, slot, idx) {
    var x = slot.x, y = slot.y;
    var px = GEO.PX + (side === 'home' ? x : 1 - x) * GEO.PW;
    var py = GEO.PY + y * GEO.PH;
    return {
      team: team, side: side, role: slot.role, num: idx + 1,
      x: px, y: py, vx: 0, vy: 0,
      home: { x: px, y: py },
      stamina: 100, sprinting: false, stun: 0, kickFlash: 0,
      baseSpeed: 2.55 + (team.rating - 76) * 0.02
    };
  }

  function lineUp(team, side) {
    var slots = FORMATIONS[team.form] || FORMATIONS['2-1-1'];
    var out = [];
    for (var i = 0; i < slots.length; i++) out.push(makePlayer(team, side, slots[i], i));
    return out;
  }

  function nearestTo(list, x, y, team, excludeGk) {
    var best = null, bd = 1e9;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (team && p.team !== team) continue;
      if (excludeGk && p.role === 'GK') continue;
      var d = dist(p.x, p.y, x, y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  function steer(p, tx, ty, power) {
    var dx = tx - p.x, dy = ty - p.y;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d > 4) { p.vx += (dx / d) * power; p.vy += (dy / d) * power; }
  }

  // One AI tick for a single player. `G` is the live game state:
  // { ball, players, diff, rng, stats }.
  function aiTick(p, G) {
    if (p.stun > 0) { p.stun--; return; }
    var ball = G.ball;
    var attackRight = p.side === 'home';
    var goalX = attackRight ? GEO.PX + GEO.PW : GEO.PX;
    var diff = G.diff || DIFFICULTY.pro;
    var speedMul = p.side === 'away' ? diff.speed : 1;
    var eff = p.baseSpeed * speedMul * (0.72 + 0.28 * (p.stamina / 100));
    var tx, ty;

    if (p.role === 'GK') {
      tx = p.home.x;
      ty = clamp(ball.y, GEO.CY - 95, GEO.CY + 95);
      var threat = ball.owner && ball.owner.side !== p.side;
      if (threat && dist(ball.x, ball.y, goalX, GEO.CY) < 150) { tx = ball.x; ty = ball.y; }
      steer(p, tx, ty, 0.5 * eff);
    } else if (ball.owner === p) {
      // Dribble at goal, sidestep the nearest presser.
      tx = goalX; ty = GEO.CY + (p.y > GEO.CY ? -46 : 46);
      var foe = nearestTo(G.players, p.x, p.y, p.side === 'home' ? G.awayTeam : G.homeTeam, false);
      if (foe && dist(foe.x, foe.y, p.x, p.y) < 78) ty += (p.y < foe.y ? -70 : 70);
      steer(p, tx, ty, 0.62 * eff);
      // Away AI decides: shoot close in, pass when pressed.
      // In demo / self-test mode the home side uses the same brain.
      if (p.side === 'away' || G.demo) {
        var gd = dist(p.x, p.y, goalX, GEO.CY);
        if (gd < 250 && G.rng() < 0.05 * diff.shootNerve * 2) {
          G.shoot(p, goalX, GEO.CY + (G.rng() - 0.5) * 100, 11 + G.rng() * 3, 1.4);
        } else if (G.rng() < 0.006 * diff.react * 2) {
          var mate = nearestTo(G.players, p.x + (attackRight ? 170 : -170), p.y, p.team, true);
          if (mate && mate !== p) G.passTo(p, mate, 10);
        }
      }
    } else if (!ball.owner && nearestTo(G.players, ball.x, ball.y, p.team, true) === p) {
      steer(p, ball.x, ball.y, 0.66 * eff); // chase the loose ball
    } else if (ball.owner && ball.owner.side === p.side) {
      // Support run: push up-field, stay open.
      steer(p, p.home.x + (attackRight ? 110 : -110), p.home.y, 0.5 * eff);
    } else {
      // Defensive shape, shifted toward the ball; pressers close down.
      var press = p.side === 'away' ? diff.press : 0.7;
      var isPresser = nearestTo(G.players, ball.x, ball.y, p.team, true) === p;
      if (ball.owner && ball.owner.side !== p.side && isPresser && G.rng() < press * 0.02 + 0.004) {
        steer(p, ball.x, ball.y, 0.6 * eff);
      } else {
        steer(p, p.home.x + (ball.x - GEO.CX) * 0.22, p.home.y + (ball.y - GEO.CY) * 0.22, 0.5 * eff);
      }
    }
  }

  function integrate(p, sprint) {
    // Stamina: sprinting drains, jogging restores.
    if (sprint && p.stamina > 4) { p.stamina = Math.max(0, p.stamina - 0.45); p.sprinting = true; }
    else { p.stamina = Math.min(100, p.stamina + 0.16); p.sprinting = false; }
    var sp = p.sprinting ? 1.42 : 1;
    p.vx *= 0.82; p.vy *= 0.82;
    p.x = clamp(p.x + p.vx * sp, GEO.PX + 8, GEO.PX + GEO.PW - 8);
    p.y = clamp(p.y + p.vy * sp, GEO.PY + 8, GEO.PY + GEO.PH - 8);
    if (p.kickFlash > 0) p.kickFlash--;
  }

  function draw(ctx, p, isControlled) {
    // Shadow, then the kit circle with the shirt number.
    ctx.beginPath(); ctx.arc(p.x, p.y + 4, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
    ctx.fillStyle = p.team.shirt; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = p.team.trim; ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 11px Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.role === 'GK' ? 'GK' : String(p.num), p.x, p.y);
    // Stamina ring under a tired player.
    if (p.stamina < 35) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (p.stamina / 100));
      ctx.strokeStyle = p.stamina < 18 ? '#ff5a3c' : '#ffd34d'; ctx.lineWidth = 2.5; ctx.stroke();
    }
    if (isControlled) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 19, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 26); ctx.lineTo(p.x - 6, p.y - 35); ctx.lineTo(p.x + 6, p.y - 35); ctx.closePath();
      ctx.fillStyle = '#ffd34d'; ctx.fill();
    }
    if (p.kickFlash > 0) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 19 + (8 - p.kickFlash), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  SC.Players = {
    TEAMS: TEAMS, DIFFICULTY: DIFFICULTY, FORMATIONS: FORMATIONS,
    rng: mulberry32, lineUp: lineUp, nearestTo: nearestTo,
    aiTick: aiTick, integrate: integrate, draw: draw,
    clamp: clamp, dist: dist
  };
})();
