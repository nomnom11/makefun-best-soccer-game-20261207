/* Senja Cup — ball.js
   Ball physics: rolling friction, wall bounces (except through the
   goal mouths), lobbed shots with a height axis and a ground shadow,
   and the goal test — the whole ball must cross the line between
   the posts. A pass leaves a fading dashed trail for the eye. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var GEO = SC.Pitch.GEO;

  function createBall() {
    return { x: GEO.CX, y: GEO.CY, vx: 0, vy: 0, z: 0, vz: 0, spin: 0, owner: null, lastTouch: null };
  }

  function resetBall(ball, x, y) {
    ball.x = x == null ? GEO.CX : x;
    ball.y = y == null ? GEO.CY : y;
    ball.vx = 0; ball.vy = 0; ball.z = 0; ball.vz = 0; ball.spin = 0;
    ball.owner = null; ball.lastTouch = null;
  }

  function kick(ball, from, tx, ty, power, lift) {
    var dx = tx - from.x, dy = ty - from.y;
    var d = Math.sqrt(dx * dx + dy * dy) || 1;
    ball.owner = null;
    ball.vx = (dx / d) * power;
    ball.vy = (dy / d) * power;
    ball.vz = lift || 0;
    ball.lastTouch = from;
    ball.spin = (Math.random() - 0.5) * 0.4;
  }

  // Returns 'home' | 'away' | null. Home defends the left goal.
  function goalCheck(ball) {
    if (ball.x < GEO.PX - 6 && Math.abs(ball.y - GEO.CY) < GEO.GOAL_HALF) return 'away';
    if (ball.x > GEO.PX + GEO.PW + 6 && Math.abs(ball.y - GEO.CY) < GEO.GOAL_HALF) return 'home';
    return null;
  }

  function update(ball, players) {
    if (ball.owner) {
      var o = ball.owner;
      // Sit slightly ahead of the dribbler's run.
      var dl = Math.sqrt(o.vx * o.vx + o.vy * o.vy);
      if (dl > 0.4) { ball.x = o.x + (o.vx / dl) * 17; ball.y = o.y + (o.vy / dl) * 17; }
      else { ball.x = o.x + 17; ball.y = o.y; }
      ball.z = 0; ball.vz = 0;
      return;
    }
    ball.x += ball.vx; ball.y += ball.vy;
    ball.vx *= 0.985; ball.vy *= 0.985;
    ball.spin += 0.02;
    if (ball.z > 0 || ball.vz > 0) {
      ball.z += ball.vz; ball.vz -= 0.28;
      if (ball.z <= 0) { ball.z = 0; ball.vz = 0; }
    }
    var top = GEO.PY + 7, bot = GEO.PY + GEO.PH - 7;
    if (ball.y < top) { ball.y = top; ball.vy = Math.abs(ball.vy) * 0.7; }
    if (ball.y > bot) { ball.y = bot; ball.vy = -Math.abs(ball.vy) * 0.7; }
    var inMouth = Math.abs(ball.y - GEO.CY) < GEO.GOAL_HALF;
    if (ball.x < GEO.PX + 7 && !inMouth) { ball.x = GEO.PX + 7; ball.vx = Math.abs(ball.vx) * 0.7; }
    if (ball.x > GEO.PX + GEO.PW - 7 && !inMouth) { ball.x = GEO.PX + GEO.PW - 7; ball.vx = -Math.abs(ball.vx) * 0.7; }
    if (Math.abs(ball.vx) < 0.2 && Math.abs(ball.vy) < 0.2) { ball.vx = 0; ball.vy = 0; }
    // Pick-up: a nearby player traps a slow, low ball.
    if (ball.z < 14 && players) {
      for (var i = 0; i < players.length; i++) {
        var p = players[i];
        if (p.stun > 0) continue;
        var dx = p.x - ball.x, dy = p.y - ball.y;
        if (dx * dx + dy * dy < 400 && Math.abs(ball.vx) + Math.abs(ball.vy) < 13.5) {
          ball.owner = p; ball.lastTouch = p; ball.vx = 0; ball.vy = 0; ball.z = 0;
          break;
        }
      }
    }
  }

  function draw(ctx, ball, trail) {
    if (trail && trail.t > 0) {
      ctx.save();
      ctx.setLineDash([9, 9]);
      ctx.strokeStyle = 'rgba(255,255,255,' + Math.min(0.9, trail.t / 14) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(trail.x1, trail.y1); ctx.lineTo(trail.x2, trail.y2); ctx.stroke();
      ctx.restore();
    }
    var scale = 1 + ball.z * 0.022;
    // Ground shadow stays on the grass, the ball rises above it.
    ctx.beginPath(); ctx.arc(ball.x, ball.y + 4, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.fill();
    var bx = ball.x, by = ball.y - ball.z;
    ctx.beginPath(); ctx.arc(bx, by, 8 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f8f8'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#1c1c1c'; ctx.stroke();
    // Spinning pentagon patches, so a fast ball reads as moving.
    ctx.save();
    ctx.translate(bx, by); ctx.rotate(ball.spin);
    ctx.beginPath(); ctx.arc(-2.5, -1.5, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#1c1c1c'; ctx.fill();
    ctx.beginPath(); ctx.arc(3, 2.5, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Lob height marker: a small ring under a high ball.
    if (ball.z > 26) {
      ctx.beginPath(); ctx.arc(ball.x, ball.y, 5 + ball.z * 0.12, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  SC.Ball = { create: createBall, reset: resetBall, kick: kick, goalCheck: goalCheck, update: update, draw: draw };
})();
