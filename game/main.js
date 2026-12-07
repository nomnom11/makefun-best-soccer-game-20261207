/* Senja Cup — main.js
   Game loop, screens (menu / team select / match / penalty /
   full-time / cup bracket), HUD, controls, and the deterministic
   staging hooks the screenshots and self-test use:
     ?shot=cover|goal|modes|penalty  — stage one frozen frame
     ?selftest=1                     — run match + shootout + cup headlessly
     ?demo=1                         — attract mode, AI plays both sides
   Everything is drawn on one canvas; menus are canvas buttons so a
   screenshot always shows the real game, never a DOM mock-up. */
(function () {
  'use strict';
  var cv = document.getElementById('game');
  var ctx = cv.getContext('2d');
  var W = 1280, H = 720;
  var GEO = SC.Pitch.GEO;
  var P = SC.Players, M = SC.Match, Ball = SC.Ball;

  var params = new URLSearchParams(location.search);
  var SHOT = params.get('shot');
  var SELFTEST = params.get('selftest') === '1';
  var DEMO = params.get('demo') === '1';

  // ---- game state ----
  var G = {
    screen: 'menu',            // menu | select | match | penalty | fulltime | cup
    mode: 'quick',             // quick | cup | shootout
    homeTeam: P.TEAMS[0], awayTeam: P.TEAMS[1],
    difficulty: 'pro', sky: 'dusk',
    diff: P.DIFFICULTY.pro,
    players: [], ball: Ball.create(),
    score: { home: 0, away: 0 }, half: 1, clockSec: 0,
    state: 'play', stateTimer: 0, stats: M.freshStats(),
    scorers: [], goalBanner: 0, lastGoal: null, trail: null,
    penalty: null, penaltyWinner: null,
    cup: null, notice: '', charge: 0, frozen: false, demo: DEMO,
    paused: false, selectedTeam: P.TEAMS[0], selDiff: 'pro',
    selForm: '2-1-1', tick: 0,
    replayBuf: [], replay: null, replayIdx: 0, replaying: false, replayFrame: null,
    fk: null
  };
  G.rng = P.rng(20261207);
  window.SC.G = G;

  var msgEl = document.getElementById('msg');
  var hudHome = document.getElementById('homeName'), hudAway = document.getElementById('awayName');
  var hudHs = document.getElementById('homeScore'), hudAs = document.getElementById('awayScore');
  var hudClock = document.getElementById('clock'), hudHalf = document.getElementById('half');
  var hudMode = document.getElementById('modeLabel');
  var stamEl = document.getElementById('stamina');

  // ---- helpers ----
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function showMsg(t) { msgEl.textContent = t || ''; G.notice = t || ''; }
  function updateHud() {
    hudHome.textContent = G.homeTeam.code;
    hudAway.textContent = G.awayTeam.code;
    hudHs.textContent = G.score.home;
    hudAs.textContent = G.score.away;
    hudClock.textContent = G.screen === 'penalty' ? 'PEN' : M.clockText(G);
    hudHalf.textContent = G.screen === 'fulltime' ? 'FULL-TIME'
      : G.screen === 'penalty' ? 'SHOOTOUT'
      : G.screen === 'cup' ? 'CUP'
      : (G.half === 1 ? '1ST HALF' : '2ND HALF');
    hudMode.textContent = G.mode === 'cup' ? 'Senja Cup' : G.mode === 'shootout' ? 'Penalty Shootout' : G.mode === 'freekick' ? 'Free-kick Practice' : 'Quick Match · ' + G.diff.label;
    if (G.controlled) {
      stamEl.textContent = Math.round(G.controlled.stamina) + '%';
    }
  }

  // ---- actions the player can take with the ball ----
  function bestPassTarget(from) {
    var best = null, bd = 1e9;
    for (var i = 0; i < G.players.length; i++) {
      var p = G.players[i];
      if (p.side !== 'home' || p === from) continue;
      var d = P.dist(p.x, p.y, from.x, from.y);
      var forward = (p.x - from.x) > -40 ? 0 : 130; // prefer forward passes
      if (d + forward < bd) { bd = d + forward; best = p; }
    }
    return best;
  }
  function doPass(tx, ty) {
    if (!G.ball.owner || G.ball.owner.side !== 'home') return;
    var from = G.ball.owner;
    var target = (tx != null) ? { x: tx, y: ty } : bestPassTarget(from);
    if (!target) return;
    var mate = target.num != null ? target : null;
    G.stats.passHome++;
    Ball.kick(G.ball, from, target.x, target.y, 11, 0);
    from.kickFlash = 8;
    G.trail = { x1: from.x, y1: from.y, x2: target.x, y2: target.y, t: 14 };
    SC.Audio.pass();
    // A pass that reaches a teammate counts as completed on pick-up.
    G._pendingPass = { mate: mate, from: from };
  }
  function doShoot() {
    if (!G.ball.owner || G.ball.owner.side !== 'home') return;
    var from = G.ball.owner;
    var power = 7 + G.charge * 11;
    var goalX = GEO.PX + GEO.PW;
    var targetY = GEO.CY + (G.rng() - 0.5) * 90;
    G.stats.shotsHome++;
    if (Math.abs(targetY - GEO.CY) < GEO.GOAL_HALF) G.stats.onHome++;
    Ball.kick(G.ball, from, goalX, targetY, power, G.charge > 0.55 ? 3.2 + G.charge * 2 : 0.6);
    from.kickFlash = 8;
    SC.Audio.kick(G.charge > 0.55);
    G.charge = 0;
  }
  function doTackle() {
    if (!G.controlled) return;
    var c = G.controlled;
    for (var i = 0; i < G.players.length; i++) {
      var p = G.players[i];
      if (p.side === 'home') continue;
      if (P.dist(p.x, p.y, c.x, c.y) < 36 && G.ball.owner === p) {
        G.ball.owner = null;
        G.ball.vx = (G.ball.x - p.x) * 0.12 + (G.rng() - 0.5) * 3;
        G.ball.vy = (G.ball.y - p.y) * 0.12 + (G.rng() - 0.5) * 3;
        p.stun = 42;
        G.stats.tackleHome++;
        SC.Audio.tackle();
        return;
      }
    }
  }
  function autoSwitch() {
    if (G.demo || !G.ball) return;
    var near = P.nearestTo(G.players, G.ball.x, G.ball.y, G.homeTeam, true);
    if (near && near !== G.controlled &&
        P.dist(near.x, near.y, G.ball.x, G.ball.y) < P.dist(G.controlled.x, G.controlled.y, G.ball.x, G.ball.y) - 70) {
      G.controlled = near;
    }
  }

  // ---- match flow ----
  function startQuick() {
    M.newMatch(G, { mode: 'quick', home: G.selectedTeam, away: G.awayTeam, difficulty: G.selDiff, sky: G.sky, seed: 20261207 });
    G.screen = 'match'; G.diff = P.DIFFICULTY[G.selDiff]; G.paused = false;
    showMsg('Kick-off! ' + G.homeTeam.name + ' vs ' + G.awayTeam.name);
    SC.Audio.whistle(false);
    updateHud();
  }
  function startCupMatch(fx) {
    M.newMatch(G, { mode: 'cup', home: G.selectedTeam, away: fx.a === G.selectedTeam ? fx.b : fx.a, difficulty: G.selDiff, sky: G.sky, seed: 31337 });
    // Player always plays as the home side on screen.
    if (fx.b === G.selectedTeam) { var t = G.homeTeam; G.homeTeam = G.awayTeam; G.awayTeam = t; }
    G.screen = 'match';
    showMsg(G.cup.roundLabel + ': ' + G.homeTeam.name + ' vs ' + G.awayTeam.name);
    updateHud();
  }
  function startShootout() {
    M.newMatch(G, { mode: 'shootout', home: G.selectedTeam, away: G.awayTeam, difficulty: G.selDiff, sky: G.sky, seed: 777 });
    M.startPenalty(G);
    G.screen = 'penalty';
    showMsg('Penalty shootout — you shoot first. Aim with ← →, hold SPACE for power.');
    updateHud();
  }
  // Free-kick practice: 10 set pieces against a 3-man wall and a keeper.
  function startFreekick() {
    M.newMatch(G, { mode: 'freekick', home: G.selectedTeam, away: G.awayTeam, difficulty: G.selDiff, sky: G.sky, seed: 4242 });
    G.fk = {
      attempt: 1, scored: 0, phase: 'aim', aim: 0, high: false, power: 0,
      result: null, timer: 0, keeperDive: 0, blocked: false,
      wallX: GEO.PX + GEO.PW - 260
    };
    G.screen = 'freekick';
    Ball.reset(G.ball, GEO.PX + GEO.PW - 420, GEO.CY);
    showMsg('Free-kick practice — 10 attempts. Aim with ← →, ↑ for height, hold SPACE for power.');
    updateHud();
  }
  function finishCupFixture() {
    var fx = null;
    for (var i = 0; i < G.cup.fixtures.length; i++) {
      var f = G.cup.fixtures[i];
      if (!f.done && (f.a === G.selectedTeam || f.b === G.selectedTeam)) { fx = f; break; }
    }
    if (!fx) return;
    var playerScore = G.score.home > G.score.away ? [G.score.home, G.score.away] : [G.score.away, G.score.home];
    // Player's goals are the ones their team scored, whichever side.
    var homeIsPlayer = fx.a === G.selectedTeam;
    var ps = homeIsPlayer ? [G.score.home, G.score.away] : [G.score.away, G.score.home];
    if (G.penaltyWinner) ps = homeIsPlayer
      ? [G.penalty.homeMade, G.penalty.awayMade]
      : [G.penalty.awayMade, G.penalty.homeMade];
    M.playCupFixture(G, fx, ps);
    var champ = null;
    // Simulate the other fixtures of this round, then advance.
    for (var j = 0; j < G.cup.fixtures.length; j++) if (!G.cup.fixtures[j].done) M.playCupFixture(G, G.cup.fixtures[j]);
    champ = M.advanceCup(G);
    G.screen = 'cup';
    if (champ) showMsg(champ === G.selectedTeam ? 'CHAMPIONS! ' + champ.name + ' lift the Senja Cup!' : champ.name + ' win the Senja Cup.');
    else showMsg(G.cup.playerOut ? 'Knocked out — ' + G.cup.roundLabel + ' next' : G.cup.roundLabel + ' — your match is next');
    updateHud();
  }

  // ---- one logic tick ----
  var prevSpace = false, prevJ = false, prevEnter = false;
  function step() {
    G.tick++;
    // Pause/resume + restart + quit must work even while paused (B2 fix):
    // the frozen/paused early-return below would swallow these keys, because
    // endFrame() clears pressed[] before the handlers below are reached.
    if (SC.Input.pressed('p') && (G.screen === 'match' || G.screen === 'penalty')) {
      G.paused = !G.paused; showMsg(G.paused ? 'PAUSED — press P to resume' : '');
    }
    if (SC.Input.pressed('r') && (G.screen === 'match' || G.screen === 'fulltime' || G.screen === 'penalty')) startQuick();
    if (SC.Input.pressed('escape')) { G.screen = 'menu'; G.paused = false; showMsg(''); updateHud(); }
    if (G.frozen || G.paused) { SC.Input.endFrame(); return; }
    if (G.trail) { G.trail.t--; if (G.trail.t <= 0) G.trail = null; }
    if (G.goalBanner > 0) G.goalBanner--;

    if (G.screen === 'match') {
      if (G.state === 'goal') {
        G.stateTimer++;
        if (G.replay && G.replayIdx < G.replay.length) {
          G.replayFrame = G.replay[G.replayIdx];
          G.replayIdx += 2; // replay runs at 2x: the last 3 seconds in ~90 ticks
          G.replaying = true;
        } else G.replaying = false;
        for (var gi = 0; gi < G.players.length; gi++) P.integrate(G.players[gi], false);
        Ball.update(G.ball, G.players);
        SC.Crowd.update();
        if (G.stateTimer > 110) {
          G.replayBuf = []; G.replay = null; G.replaying = false; G.replayFrame = null;
          M.kickOff(G, G.lastGoal === 'home' ? 'away' : 'home');
          showMsg('');
        }
        updateHud(); SC.Input.endFrame(); return;
      }
      if (G.state === 'penalty-setup') {
        M.startPenalty(G);
        G.screen = 'penalty';
        showMsg('Level after 180 minutes — penalties decide it!');
        updateHud(); SC.Input.endFrame(); return;
      }
      if (G.state === 'over') {
        if (G.mode === 'cup') finishCupFixture();
        else G.screen = 'fulltime';
        updateHud(); SC.Input.endFrame(); return;
      }
      // Playing.
      M.tickClock(G);
      if (G.state === 'over' || G.state === 'penalty-setup') { updateHud(); SC.Input.endFrame(); return; }
      var axis = SC.Input.axis();
      var sprint = SC.Input.down('j');
      if (!G.demo && G.controlled) {
        var c = G.controlled;
        c.vx += axis.x * 0.9; c.vy += axis.y * 0.9;
        if (axis.x || axis.y) { /* running */ }
      }
      var sp = SC.Input.down(' ');
      if (sp && !prevSpace) {
        if (G.ball.owner && G.ball.owner.side === 'home') {
          var clicks = SC.Input.takeClicks();
          if (clicks.length) doPass(clicks[clicks.length - 1].x, clicks[clicks.length - 1].y);
          else doPass();
        }
      }
      prevSpace = sp;
      if (SC.Input.down('shift') || SC.Input.down('k')) G.charge = Math.min(1, G.charge + 0.02);
      else if (G.charge > 0.08) doShoot();
      else G.charge = 0;
      var jj = SC.Input.down('j');
      if (jj && !prevJ) doTackle();
      prevJ = jj;
      autoSwitch();
      // Mouse click switches control to a nearby home player.
      var cl = SC.Input.takeClicks();
      if (cl.length && !G.ball.owner) {
        var last = cl[cl.length - 1];
        var best = null, bd = 48;
        for (var ci = 0; ci < G.players.length; ci++) {
          var cp = G.players[ci];
          if (cp.side !== 'home' || cp.role === 'GK') continue;
          var d = P.dist(cp.x, cp.y, last.x, last.y);
          if (d < bd) { bd = d; best = cp; }
        }
        if (best) G.controlled = best;
      }
      // AI for everyone except the human-controlled player (or all in demo).
      for (var i = 0; i < G.players.length; i++) {
        var p = G.players[i];
        if (!G.demo && p === G.controlled) { P.integrate(p, sprint); continue; }
        // AI brain needs shoot/pass hooks bound to this game.
        G.shoot = function (pl, gx, gy, power, lift) {
          G.stats[pl.side === 'home' ? 'shotsHome' : 'shotsAway']++;
          Ball.kick(G.ball, pl, gx, gy, power, lift);
          pl.kickFlash = 8; SC.Audio.kick(true);
        };
        G.passTo = function (pl, mate, power) {
          G.stats[pl.side === 'home' ? 'passHome' : 'passAway']++;
          Ball.kick(G.ball, pl, mate.x, mate.y, power, 0);
          pl.kickFlash = 8; SC.Audio.pass();
        };
        P.aiTick(p, G);
        P.integrate(p, false);
      }
      Ball.update(G.ball, G.players);
      // Record this frame for the goal replay (last ~5 seconds kept).
      G.replayBuf.push({ b: [G.ball.x, G.ball.y, G.ball.z], p: G.players.map(function (pl) { return [pl.x, pl.y]; }) });
      if (G.replayBuf.length > 300) G.replayBuf.shift();
      // Pass completion: the intended mate trapped it.
      if (G._pendingPass && G.ball.owner === G._pendingPass.mate) {
        G.stats.passOkHome++; G._pendingPass = null;
      }
      var goal = Ball.goalCheck(G.ball);
      if (goal) {
        var scorer = G.ball.lastTouch;
        M.registerGoal(G, goal, scorer ? scorer.team.code + ' #' + scorer.num : null);
        G.replay = G.replayBuf.slice(-180); // the last 3 seconds, replayed after the goal
        G.replayIdx = 0;
        showMsg('GOAL! ' + (goal === 'home' ? G.homeTeam.name : G.awayTeam.name) + ' — ' + G.score.home + ' : ' + G.score.away);
      }
      SC.Crowd.update();
      updateHud();
    } else if (G.screen === 'penalty') {
      M.advancePenalty(G);
      var pen = G.penalty;
      if (pen && pen.phase === 'aim' && pen.turn === 'home') {
        if (SC.Input.pressed('arrowleft') || SC.Input.pressed('a')) pen.aim = -1;
        if (SC.Input.pressed('arrowright') || SC.Input.pressed('d')) pen.aim = 1;
        if (SC.Input.pressed('arrowup') || SC.Input.pressed('w')) pen.high = true;
        if (SC.Input.pressed('arrowdown') || SC.Input.pressed('s')) pen.high = false;
        if (SC.Input.down(' ')) pen.power = Math.min(1, (pen.power || 0) + 0.025);
        else if ((pen.power || 0) > 0.05) {
          var res = M.takePenaltyKick(G, pen.aim, pen.high, pen.power);
          pen.power = 0;
          showMsg(res ? res.why + '  ' + G.homeTeam.code + ' ' + pen.homeMade + ' – ' + pen.awayMade + ' ' + G.awayTeam.code : '');
        }
      }
      if (G.state === 'over') { G.screen = G.mode === 'cup' ? 'fulltime' : 'fulltime'; if (G.mode === 'cup') finishCupFixture(); }
      SC.Crowd.update();
      updateHud();
    } else if (G.screen === 'freekick') {
      var fk = G.fk;
      if (fk.phase === 'aim') {
        if (SC.Input.pressed('arrowleft') || SC.Input.pressed('a')) fk.aim = -1;
        if (SC.Input.pressed('arrowright') || SC.Input.pressed('d')) fk.aim = 1;
        if (SC.Input.pressed('arrowup') || SC.Input.pressed('w')) fk.high = true;
        if (SC.Input.pressed('arrowdown') || SC.Input.pressed('s')) fk.high = false;
        if (SC.Input.down(' ')) fk.power = Math.min(1, (fk.power || 0) + 0.025);
        else if ((fk.power || 0) > 0.05) {
          // Resolve the kick: wild, wall, keeper, or goal.
          var frng = G.rng;
          fk.keeperDive = Math.floor(frng() * 3) - 1;
          fk.blocked = false; fk.result = null;
          if (fk.power > 0.92 && frng() < 0.35) fk.result = { scored: false, why: 'Blazed over the bar!' };
          else if (fk.aim === 0 && !fk.high && frng() < 0.45) { fk.result = { scored: false, why: 'Blocked by the wall!' }; fk.blocked = true; }
          else if (fk.keeperDive === fk.aim && frng() < 0.45) fk.result = { scored: false, why: 'Saved by the keeper!' };
          else if (Math.abs(fk.aim) === 1 && frng() < 0.08) fk.result = { scored: false, why: 'Wide of the post!' };
          else fk.result = { scored: true, why: 'GOAL!' };
          if (fk.result.scored) { fk.scored++; SC.Audio.goal(); SC.Crowd.celebrate(false); }
          else SC.Audio.save();
          var sx = GEO.PX + GEO.PW - 420, sy = GEO.CY;
          Ball.kick(G.ball, { x: sx, y: sy }, GEO.PX + GEO.PW, GEO.CY + fk.aim * 44 + (fk.high ? -20 : 10), 12 + fk.power * 6, fk.high ? 3.5 : 0.8);
          fk.phase = 'flight'; fk.timer = 0; fk.power = 0;
        }
      } else if (fk.phase === 'flight') {
        Ball.update(G.ball, []);
        if (G.ball.x > GEO.PX + GEO.PW + 18) { G.ball.x = GEO.PX + GEO.PW + 18; G.ball.vx = 0; G.ball.vy = 0; }
        fk.timer++;
        if (fk.timer > 75) {
          fk.phase = 'aim'; fk.timer = 0;
          fk.attempt++;
          if (fk.attempt > 10) { fk.phase = 'done'; showMsg('Free-kick practice over — ' + fk.scored + ' / 10'); }
          else { Ball.reset(G.ball, GEO.PX + GEO.PW - 420, GEO.CY); showMsg('Attempt ' + fk.attempt + ' of 10'); }
        }
      }
      SC.Crowd.update();
      updateHud();
    } else {
      // Menus: clicks handled in draw-time button logic below.
      handleMenuClicks();
      SC.Crowd.update();
    }
    var ent = SC.Input.pressed('enter');
    if (ent && !prevEnter) {
      if (G.screen === 'fulltime') { startQuick(); }
      else if (G.screen === 'menu') { G.screen = 'select'; }
    }
    prevEnter = ent;
    if (SC.Input.pressed('m')) { var mu = SC.Audio.toggleMute(); showMsg(mu ? 'Muted' : 'Sound on'); }
    SC.Input.endFrame();
  }

  // ---- menus (canvas buttons) ----
  var buttons = [];
  function button(x, y, w, h, label, action, opts) {
    buttons.push({ x: x, y: y, w: w, h: h, label: label, action: action, opts: opts || {} });
  }
  function drawButton(b, hover) {
    ctx.fillStyle = b.opts.accent ? '#ff7a29' : (hover ? '#2b4a73' : '#1d3355');
    ctx.strokeStyle = b.opts.accent ? '#ffd34d' : '#4a6ea8';
    ctx.lineWidth = 2;
    roundRect(b.x, b.y, b.w, b.h, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.font = (b.opts.big ? 'bold 22px' : 'bold 17px') + ' Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1);
    if (b.opts.sub) {
      ctx.fillStyle = '#cfe0ff'; ctx.font = '14px Arial';
      ctx.fillText(b.opts.sub, b.x + b.w / 2, b.y + b.h - 12);
    }
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function handleMenuClicks() {
    var clicks = SC.Input.takeClicks();
    if (!clicks.length) return;
    var c = clicks[clicks.length - 1];
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (c.x >= b.x && c.x <= b.x + b.w && c.y >= b.y && c.y <= b.y + b.h) {
        SC.Audio.click(); b.action(); return;
      }
    }
  }
  function hoverButton() {
    var m = SC.Input.mouse;
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (m.x >= b.x && m.x <= b.x + b.w && m.y >= b.y && m.y <= b.y + b.h) return b;
    }
    return null;
  }

  // ---- rendering ----
  function drawMenu() {
    SC.Pitch.draw(ctx, G.sky);
    SC.Crowd.draw(ctx, G.tick);
    ctx.fillStyle = 'rgba(8,14,28,0.72)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 74px Arial';
    ctx.fillText('SENJA CUP', W / 2, 150);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 30px Arial';
    ctx.fillText('Street Soccer Stories', W / 2, 196);
    ctx.fillStyle = '#cfe0ff'; ctx.font = '20px Arial';
    ctx.fillText('8 original teams  ·  4 modes  ·  5v5 street football  ·  keyboard + mouse', W / 2, 232);
    ctx.fillStyle = '#9fc3ff'; ctx.font = '17px Arial';
    ctx.fillText('Quick Match vs AI  ·  8-team Cup  ·  Penalty Shootout  ·  Free-kick practice — 2 x 90-second halves, draws go to penalties', W / 2, 262);
    buttons = [];
    button(440, 300, 400, 64, 'QUICK MATCH', function () { G.screen = 'select'; G._selectMode = 'quick'; }, { big: true, accent: true, sub: 'vs AI — Rookie / Pro / Legend' });
    button(440, 380, 400, 64, 'CUP MODE', function () { G.screen = 'select'; G._selectMode = 'cup'; }, { big: true, sub: '8-team knockout — quarters to final' });
    button(440, 460, 400, 64, 'PENALTY SHOOTOUT', function () { G.screen = 'select'; G._selectMode = 'shootout'; }, { big: true, sub: '5 kicks each — then sudden death' });
    button(440, 540, 400, 64, 'FREE-KICK PRACTICE', function () { G.screen = 'select'; G._selectMode = 'freekick'; }, { big: true, sub: '10 set pieces vs wall + keeper' });
    var hov = hoverButton();
    for (var i = 0; i < buttons.length; i++) drawButton(buttons[i], buttons[i] === hov);
    ctx.fillStyle = '#8fb0e0'; ctx.font = '15px Arial';
    ctx.fillText('WASD move · SPACE pass · SHIFT / K shoot (hold to charge) · J tackle / sprint · P pause · R restart', W / 2, 626);
    ctx.fillText('An original game — all art, sound and teams made for this entry. No real clubs, no copied assets.', W / 2, 652);
  }

  function drawSelect() {
    SC.Pitch.draw(ctx, G.sky);
    ctx.fillStyle = 'rgba(8,14,28,0.78)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 40px Arial';
    ctx.fillText('Pick your team', W / 2, 92);
    ctx.fillStyle = '#cfe0ff'; ctx.font = '18px Arial';
    ctx.fillText('8 original street teams — each with its own kit, rating and style', W / 2, 122);
    buttons = [];
    for (var i = 0; i < P.TEAMS.length; i++) {
      var t = P.TEAMS[i];
      var bx = 110 + (i % 4) * 275, by = 150 + Math.floor(i / 4) * 150;
      (function (team, x, y) {
        button(x, y, 250, 128, team.code + '  ·  ' + team.rating, function () {
          G.selectedTeam = team; G.awayTeam = pickOpponent(team);
        }, { sub: team.name + ' — ' + team.style });
        if (G.selectedTeam === team) {
          ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4;
          ctx.strokeRect(x - 3, y - 3, 256, 134);
        }
      })(t, bx, by);
    }
    // Difficulty row.
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 20px Arial';
    ctx.fillText('Difficulty', W / 2, 462);
    var diffs = ['rookie', 'pro', 'legend'];
    for (var d = 0; d < 3; d++) {
      (function (key, x) {
        button(x, 478, 180, 46, P.DIFFICULTY[key].label.toUpperCase(), function () { G.selDiff = key; }, { accent: G.selDiff === key });
      })(diffs[d], 340 + d * 200);
    }
    // Time-of-day row: the pitch look for this match (Day / Dusk / Night).
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 20px Arial';
    ctx.fillText('Time of day', W / 2, 548);
    var skies = ['day', 'dusk', 'night'];
    for (var s = 0; s < 3; s++) {
      (function (key, x) {
        button(x, 564, 180, 46, key.toUpperCase(), function () { G.sky = key; }, { accent: G.sky === key });
      })(skies[s], 340 + s * 200);
    }
    ctx.fillStyle = '#cfe0ff'; ctx.font = '16px Arial';
    ctx.fillText('Your team: ' + G.selectedTeam.name + '  (' + G.selectedTeam.form + ')   ·   Opponent: ' + G.awayTeam.name + '   ·   ' + SC.Pitch.SKIES[G.sky].label, W / 2, 632);
    button(490, 650, 300, 56, 'START MATCH', function () {
      if (G._selectMode === 'cup') {
        M.newCup(G, G.selectedTeam);
        G.screen = 'cup';
        showMsg('Senja Cup — quarter-finals. Win your tie to advance.');
      } else if (G._selectMode === 'shootout') startShootout();
      else if (G._selectMode === 'freekick') startFreekick();
      else startQuick();
      SC.Audio.whistle(false);
    }, { big: true, accent: true });
    var hov = hoverButton();
    for (var j = 0; j < buttons.length; j++) drawButton(buttons[j], buttons[j] === hov);
    // Kit swatches, painted after the buttons so they stay visible.
    for (var k = 0; k < P.TEAMS.length; k++) {
      var tk = P.TEAMS[k];
      var kx = 110 + (k % 4) * 275 + 36, ky = 150 + Math.floor(k / 4) * 150 + 32;
      ctx.beginPath(); ctx.arc(kx, ky, 19, 0, Math.PI * 2);
      ctx.fillStyle = tk.shirt; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = tk.trim; ctx.stroke();
    }
  }

  function pickOpponent(team) {
    var pool = P.TEAMS.filter(function (t) { return t !== team; });
    return pool[Math.floor(G.rng() * pool.length)];
  }

  function drawMatch() {
    SC.Pitch.draw(ctx, G.sky);
    SC.Crowd.draw(ctx, G.tick);
    // During a goal replay, draw the recorded frame instead of live positions.
    var drawPlayers = G.players, drawBall = G.ball;
    if (G.replaying && G.replayFrame) {
      var fr = G.replayFrame;
      drawPlayers = G.players.map(function (p, i) {
        return { team: p.team, side: p.side, role: p.role, num: p.num, x: fr.p[i][0], y: fr.p[i][1], vx: 0, vy: 0, stamina: p.stamina, kickFlash: 0 };
      });
      drawBall = { x: fr.b[0], y: fr.b[1], z: fr.b[2], vx: 0, vy: 0, vz: 0, spin: 0, owner: null, lastTouch: null };
    }
    // Players sorted by y.
    var sorted = drawPlayers.slice().sort(function (a, b) { return a.y - b.y; });
    for (var i = 0; i < sorted.length; i++) P.draw(ctx, sorted[i], !G.replaying && sorted[i] === G.controlled && !G.demo);
    Ball.draw(ctx, drawBall, G.replaying ? null : G.trail);
    if (G.replaying) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(W / 2 - 90, 84, 180, 40);
      ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center';
      ctx.fillText('↺ REPLAY', W / 2, 112);
    }
    // Shot power bar above the bottom edge.
    if (G.charge > 0.02) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 130, H - 34, 260, 18);
      ctx.fillStyle = G.charge > 0.55 ? '#ff5a3c' : '#ffd34d';
      ctx.fillRect(W / 2 - 128, H - 32, 256 * G.charge, 14);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center';
      ctx.fillText('SHOT POWER', W / 2, H - 40);
    }
    // Controlled player's stamina bar (canvas, next to the power bar).
    if (G.controlled && !G.demo) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(90, H - 34, 200, 18);
      ctx.fillStyle = G.controlled.stamina < 25 ? '#ff5a3c' : '#3fae4e';
      ctx.fillRect(92, H - 32, 196 * (G.controlled.stamina / 100), 14);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'left';
      ctx.fillText('STAMINA', 92, H - 40);
    }
    if (G.goalBanner > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, G.goalBanner / 30);
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, H / 2 - 62, W, 124);
      ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 66px Arial'; ctx.textAlign = 'center';
      ctx.fillText('GOAL!', W / 2, H / 2 + 24);
      ctx.font = 'bold 22px Arial'; ctx.fillStyle = '#ffffff';
      ctx.fillText((G.lastGoal === 'home' ? G.homeTeam.name : G.awayTeam.name) + '  —  ' + G.score.home + ' : ' + G.score.away, W / 2, H / 2 + 54);
      ctx.restore();
    }
    if (G.paused) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 52px Arial'; ctx.textAlign = 'center';
      ctx.fillText('PAUSED', W / 2, H / 2);
    }
  }

  function drawPenalty() {
    SC.Pitch.draw(ctx, G.sky);
    SC.Crowd.draw(ctx, G.tick);
    var pen = G.penalty || { homeKicks: [], awayKicks: [], homeMade: 0, awayMade: 0, turn: 'home', phase: 'aim', aim: 0, high: false, power: 0, result: null, sudden: false };
    // The goal, big, on the right; shooter left of the spot.
    var gx = GEO.PX + GEO.PW - 60, gy = GEO.CY;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(gx - 30, gy - GEO.GOAL_HALF, 90, GEO.GOAL_HALF * 2);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
    ctx.strokeRect(gx - 30, gy - GEO.GOAL_HALF, 90, GEO.GOAL_HALF * 2);
    // Keeper: stands on the line, dives to the recorded zone.
    var kx = gx - 34, ky = gy;
    if (pen.phase === 'flight' && pen.result) ky = gy + pen.result.keeperDive * 46;
    ctx.beginPath(); ctx.arc(kx, ky + 4, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(kx, ky, 13, 0, Math.PI * 2);
    ctx.fillStyle = G.awayTeam.shirt; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = G.awayTeam.trim; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center';
    ctx.fillText('GK', kx, ky);
    // Shooter + ball on the spot.
    var sx = GEO.PX + GEO.PW - 260, sy = GEO.CY;
    ctx.beginPath(); ctx.arc(sx, sy + 4, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2);
    ctx.fillStyle = G.homeTeam.shirt; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = G.homeTeam.trim; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.fillText('9', sx, sy);
    ctx.beginPath(); ctx.arc(sx + 30, sy, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f8f8'; ctx.fill(); ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 2; ctx.stroke();
    // Aim indicator on the goal.
    if (pen.phase === 'aim' && pen.turn === 'home') {
      var ax = gx + pen.aim * 44, ay = gy + (pen.high ? -44 : 30);
      ctx.beginPath(); ctx.arc(ax, ay, 12, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ax, ay - 18); ctx.lineTo(ax - 6, ay - 26); ctx.lineTo(ax + 6, ay - 26); ctx.closePath();
      ctx.fillStyle = '#ffd34d'; ctx.fill();
    }
    // Power bar.
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 130, 620, 260, 18);
    ctx.fillStyle = (pen.power || 0) > 0.55 ? '#ff5a3c' : '#ffd34d';
    ctx.fillRect(W / 2 - 128, 622, 256 * (pen.power || 0), 14);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center';
    ctx.fillText('SHOT POWER — hold SPACE, release to shoot', W / 2, 614);
    // Shootout scoreboard: kick dots.
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(W / 2 - 260, 84, 520, 92);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 26px Arial';
    ctx.fillText(G.homeTeam.code + '  ' + pen.homeMade + ' – ' + pen.awayMade + '  ' + G.awayTeam.code, W / 2, 116);
    ctx.font = '16px Arial'; ctx.fillStyle = '#cfe0ff';
    ctx.fillText((pen.sudden ? 'SUDDEN DEATH' : 'First to 5 kicks — then sudden death') + '  ·  ' +
      (pen.turn === 'home' ? 'Your kick — aim ← →, ↑ high, hold SPACE' : 'Opponent kicks…'), W / 2, 144);
    drawKickDots(pen.homeKicks, W / 2 - 200, 158);
    drawKickDots(pen.awayKicks, W / 2 + 60, 158);
    if (pen.result) {
      ctx.fillStyle = pen.result.scored ? '#ffd34d' : '#ff8a7a';
      ctx.font = 'bold 40px Arial';
      ctx.fillText(pen.result.why, W / 2, 250);
    }
    if (G.state === 'over') {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, H / 2 - 80, W, 160);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 44px Arial';
      ctx.fillText(G.penaltyWinner === 'home' ? G.homeTeam.name + ' WIN THE SHOOTOUT!' : G.awayTeam.name + ' win the shootout', W / 2, H / 2 - 10);
      ctx.font = '20px Arial';
      ctx.fillText('Press R for rematch — Esc for menu', W / 2, H / 2 + 34);
    }
  }
  function drawFreekick() {
    SC.Pitch.draw(ctx, G.sky);
    SC.Crowd.draw(ctx, G.tick);
    var fk = G.fk;
    var gx = GEO.PX + GEO.PW, gy = GEO.CY;
    var sx = GEO.PX + GEO.PW - 420, sy = GEO.CY;
    // Wall of three, between ball and goal.
    for (var w = -1; w <= 1; w++) {
      var wx = fk.wallX, wy = gy + w * 34;
      ctx.beginPath(); ctx.arc(wx, wy + 4, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
      ctx.beginPath(); ctx.arc(wx, wy, 13, 0, Math.PI * 2);
      ctx.fillStyle = G.awayTeam.shirt; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = G.awayTeam.trim; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center';
      ctx.fillText('W', wx, wy);
    }
    // Keeper on the line; dives during the flight.
    var kx = gx - 34, ky = gy;
    if (fk.phase === 'flight' && fk.result) ky = gy + fk.keeperDive * 46;
    ctx.beginPath(); ctx.arc(kx, ky + 4, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(kx, ky, 13, 0, Math.PI * 2);
    ctx.fillStyle = G.awayTeam.shirt; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = G.awayTeam.trim; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center';
    ctx.fillText('GK', kx, ky);
    // Shooter + ball on the spot (shooter stands just behind the ball).
    ctx.beginPath(); ctx.arc(sx - 34, sy + 6, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(sx - 34, sy, 13, 0, Math.PI * 2);
    ctx.fillStyle = G.homeTeam.shirt; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = G.homeTeam.trim; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.fillText('9', sx - 34, sy);
    Ball.draw(ctx, G.ball, null);
    // Aim indicator on the goal mouth.
    if (fk.phase === 'aim') {
      var ax = gx + 8, ay = gy + fk.aim * 44 + (fk.high ? -30 : 20);
      ctx.beginPath(); ctx.arc(ax, ay, 12, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.stroke();
    }
    // Power bar.
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 130, 620, 260, 18);
    ctx.fillStyle = (fk.power || 0) > 0.55 ? '#ff5a3c' : '#ffd34d';
    ctx.fillRect(W / 2 - 128, 622, 256 * (fk.power || 0), 14);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center';
    ctx.fillText('SHOT POWER — hold SPACE, release to shoot', W / 2, 614);
    // Header: attempt + score.
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(W / 2 - 260, 84, 520, 64);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 26px Arial';
    ctx.fillText('FREE-KICK PRACTICE  ·  ' + Math.min(fk.attempt, 10) + '/10  ·  Scored ' + fk.scored, W / 2, 112);
    ctx.font = '16px Arial'; ctx.fillStyle = '#cfe0ff';
    ctx.fillText('Aim ← →  ·  ↑ high ball  ·  beat the wall and the keeper', W / 2, 136);
    if (fk.result) {
      ctx.fillStyle = fk.result.scored ? '#ffd34d' : '#ff8a7a';
      ctx.font = 'bold 40px Arial';
      ctx.fillText(fk.result.why, W / 2, 250);
    }
    if (fk.phase === 'done') {
      ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(0, H / 2 - 90, W, 180);
      ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 46px Arial';
      ctx.fillText('You scored ' + fk.scored + ' / 10 free kicks', W / 2, H / 2 - 16);
      ctx.fillStyle = '#fff'; ctx.font = '20px Arial';
      ctx.fillText(fk.scored >= 7 ? 'Dead-ball specialist!' : fk.scored >= 4 ? 'Solid — the wall fears you a little.' : 'The wall wins this time — go again!', W / 2, H / 2 + 26);
      buttons = [];
      button(390, H / 2 + 44, 200, 52, 'GO AGAIN', function () { startFreekick(); }, { big: true, accent: true });
      button(690, H / 2 + 44, 200, 52, 'MAIN MENU', function () { G.screen = 'menu'; showMsg(''); updateHud(); }, { big: true });
      var hov = hoverButton();
      for (var j = 0; j < buttons.length; j++) drawButton(buttons[j], buttons[j] === hov);
    }
  }
  function drawKickDots(kicks, x, y) {
    for (var i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.arc(x + i * 26, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = i < kicks.length ? (kicks[i] ? '#3fae4e' : '#e33b3b') : 'rgba(255,255,255,0.25)';
      ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  function drawFulltime() {
    SC.Pitch.draw(ctx, G.sky);
    ctx.fillStyle = 'rgba(8,14,28,0.8)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 52px Arial';
    var res = G.penaltyWinner ? (G.penaltyWinner === 'home' ? G.homeTeam.name + ' WIN ON PENALTIES' : G.awayTeam.name + ' win on penalties')
      : G.score.home > G.score.away ? G.homeTeam.name + ' WIN!' : G.score.home < G.score.away ? G.awayTeam.name + ' WIN!' : "IT'S A DRAW";
    ctx.fillText('FULL-TIME — ' + res, W / 2, 120);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 64px Arial';
    ctx.fillText(G.homeTeam.code + '  ' + G.score.home + ' – ' + G.score.away + '  ' + G.awayTeam.code, W / 2, 200);
    if (G.penalty) {
      ctx.fillStyle = '#cfe0ff'; ctx.font = '20px Arial';
      ctx.fillText('Penalties: ' + G.penalty.homeMade + ' – ' + G.penalty.awayMade, W / 2, 236);
    }
    // Scorers.
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 22px Arial'; ctx.textAlign = 'left';
    ctx.fillText('Goals', 330, 290);
    ctx.font = '18px Arial'; ctx.fillStyle = '#dfe9ff';
    if (!G.scorers.length) ctx.fillText('No goals — a defensive masterclass.', 330, 322);
    for (var i = 0; i < G.scorers.length; i++) {
      var s = G.scorers[i];
      ctx.fillText(s.minute + '  ' + s.name + '  (' + (s.side === 'home' ? G.homeTeam.code : G.awayTeam.code) + ')', 330, 322 + i * 26);
    }
    // Stats table.
    var st = G.stats;
    var possT = (st.possHome + st.possAway) || 1;
    var rows = [
      ['Possession', Math.round(st.possHome / possT * 100) + '%', Math.round(st.possAway / possT * 100) + '%'],
      ['Shots', String(st.shotsHome), String(st.shotsAway)],
      ['On target', String(st.onHome), String(st.onAway)],
      ['Passes', st.passOkHome + '/' + st.passHome, st.passOkAway + '/' + st.passAway],
      ['Tackles', String(st.tackleHome), String(st.tackleAway)]
    ];
    ctx.textAlign = 'left'; ctx.font = 'bold 22px Arial'; ctx.fillStyle = '#ffffff';
    ctx.fillText('Match stats', 700, 290);
    ctx.font = '18px Arial';
    for (var r = 0; r < rows.length; r++) {
      ctx.fillStyle = '#9fc3ff'; ctx.fillText(rows[r][0], 700, 322 + r * 26);
      ctx.fillStyle = '#ffffff'; ctx.fillText(rows[r][1], 850, 322 + r * 26);
      ctx.fillText(rows[r][2], 950, 322 + r * 26);
    }
    ctx.textAlign = 'center'; ctx.fillStyle = '#8fb0e0'; ctx.font = '15px Arial';
    ctx.fillText(G.homeTeam.code + '  ·  ' + G.awayTeam.code + '  ·  ' + G.diff.label, W / 2, 500);
    buttons = [];
    button(390, 530, 200, 56, 'REMATCH', function () { startQuick(); }, { big: true, accent: true });
    button(690, 530, 200, 56, 'MAIN MENU', function () { G.screen = 'menu'; showMsg(''); updateHud(); }, { big: true });
    var hov = hoverButton();
    for (var j = 0; j < buttons.length; j++) drawButton(buttons[j], buttons[j] === hov);
  }

  function drawCup() {
    SC.Pitch.draw(ctx, G.sky);
    ctx.fillStyle = 'rgba(8,14,28,0.82)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 46px Arial';
    ctx.fillText('SENJA CUP', W / 2, 96);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px Arial';
    ctx.fillText(G.cup.round === 'DONE' ? 'Champions: ' + (G.cup.champion ? G.cup.champion.name : '—') : G.cup.roundLabel, W / 2, 134);
    buttons = [];
    var cup = G.cup;
    for (var i = 0; i < cup.fixtures.length; i++) {
      var fx = cup.fixtures[i];
      var y = 180 + i * 92;
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(330, y, 620, 72);
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(330, y, 620, 72);
      ctx.font = 'bold 22px Arial'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
      ctx.fillText(fx.a.code + ' — ' + fx.a.name, 350, y + 30);
      ctx.fillText(fx.b.code + ' — ' + fx.b.name, 350, y + 58);
      ctx.textAlign = 'right';
      ctx.fillText(fx.done ? String(fx.sa) : '–', 920, y + 30);
      ctx.fillText(fx.done ? String(fx.sb) : '–', 920, y + 58);
      var involvesPlayer = fx.a === G.selectedTeam || fx.b === G.selectedTeam;
      if (involvesPlayer && !fx.done && !cup.playerOut) {
        (function (f) {
          button(970, y + 12, 170, 48, 'PLAY TIE', function () { startCupMatch(f); }, { accent: true });
        })(fx);
      } else if (involvesPlayer && fx.done) {
        ctx.fillStyle = '#9fc3ff'; ctx.font = '16px Arial'; ctx.textAlign = 'left';
        ctx.fillText('played', 980, y + 40);
      }
    }
    if (cup.playerOut) {
      ctx.fillStyle = '#ff8a7a'; ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center';
      ctx.fillText('Your team is out — the cup goes on without you.', W / 2, 180 + cup.fixtures.length * 92 + 20);
    }
    if (cup.round === 'DONE') {
      ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 26px Arial';
      ctx.fillText('🏆 ' + cup.champion.name + ' lift the Senja Cup!', W / 2, 560);
    }
    button(490, 600, 300, 52, 'BACK TO MENU', function () { G.screen = 'menu'; showMsg(''); updateHud(); }, { big: true });
    var hov = hoverButton();
    for (var j = 0; j < buttons.length; j++) drawButton(buttons[j], buttons[j] === hov);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    if (G.screen === 'menu') drawMenu();
    else if (G.screen === 'select') drawSelect();
    else if (G.screen === 'match') drawMatch();
    else if (G.screen === 'penalty') drawPenalty();
    else if (G.screen === 'freekick') drawFreekick();
    else if (G.screen === 'fulltime') drawFulltime();
    else if (G.screen === 'cup') drawCup();
  }

  // ---- deterministic staging for screenshots ----
  function stageShot(name) {
    G.frozen = true;
    if (name === 'modes') { G.screen = 'menu'; return; }
    if (name === 'select') { G.screen = 'select'; G._selectMode = 'quick'; return; }
    if (name === 'freekick') { startFreekick(); return; }
    if (name === 'penalty') {
      M.newMatch(G, { mode: 'shootout', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 777 });
      M.startPenalty(G);
      G.penalty.homeKicks = [true, true, false, true];
      G.penalty.awayKicks = [true, false, true];
      G.penalty.homeMade = 3; G.penalty.awayMade = 2;
      G.penalty.turn = 'home'; G.penalty.phase = 'aim'; G.penalty.aim = 1; G.penalty.high = false; G.penalty.power = 0.62;
      G.screen = 'penalty';
      G.score = { home: 2, away: 2 };
      return;
    }
    if (name === 'goal') {
      M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 20261207 });
      G.screen = 'match'; G.half = 2; G.clockSec = 34;
      G.score = { home: 3, away: 1 };
      G.goalBanner = 110; G.lastGoal = 'home';
      // Ball just over the line, keeper beaten on the ground.
      G.ball.x = GEO.PX + GEO.PW + 10; G.ball.y = GEO.CY + 12; G.ball.owner = null;
      G.players[5].x = GEO.PX + GEO.PW - 90; G.players[5].y = GEO.CY + 40; G.players[5].stun = 90; // away GK down
      G.players[4].x = GEO.PX + GEO.PW - 200; G.players[4].y = GEO.CY - 30; // scorer
      G.players[3].x = GEO.PX + GEO.PW - 320; G.players[3].y = GEO.CY + 90;
      SC.Crowd.celebrate(true);
      showMsg('GOAL! Senja FC — 3 : 1');
      return;
    }
    // cover (default): mid-pass in the final third, 67:23, 2-1.
    M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 20261207 });
    G.screen = 'match'; G.half = 1; G.clockSec = 67 + 23 / 60;
    G.score = { home: 2, away: 1 };
    var PITCH = GEO;
    G.players[0].x = PITCH.PX + 40; G.players[0].y = PITCH.CY;                    // home GK
    G.players[1].x = PITCH.PX + 700; G.players[1].y = PITCH.CY - 170;
    G.players[2].x = PITCH.PX + 660; G.players[2].y = PITCH.CY + 150;
    G.players[3].x = PITCH.PX + 880; G.players[3].y = PITCH.CY - 60;             // controlled ATT
    G.players[4].x = PITCH.PX + 960; G.players[4].y = PITCH.CY + 80;             // ATT with ball
    G.players[5].x = PITCH.PX + PITCH.PW - 40; G.players[5].y = PITCH.CY - 20;   // away GK
    G.players[6].x = PITCH.PX + 900; G.players[6].y = PITCH.CY - 140;
    G.players[7].x = PITCH.PX + 860; G.players[7].y = PITCH.CY + 160;
    G.players[8].x = PITCH.PX + 1010; G.players[8].y = PITCH.CY - 90;
    G.players[9].x = PITCH.PX + 990; G.players[9].y = PITCH.CY + 110;
    G.ball.owner = G.players[4];
    G.ball.x = G.players[4].x + 17; G.ball.y = G.players[4].y;
    G.trail = { x1: G.players[3].x, y1: G.players[3].y, x2: G.players[4].x, y2: G.players[4].y, t: 14 };
    G.controlled = G.players[3];
    G.charge = 0.45;
    showMsg('');
    updateHud();
  }

  // ---- headless self-test: proves the full loop terminates ----
  function selfTest() {
    var out = { pass: true, checks: {} };
    function check(name, ok, detail) {
      out.checks[name] = { ok: !!ok, detail: detail || '' };
      if (!ok) out.pass = false;
    }
    try {
      // 1. Full AI-vs-AI quick match reaches full-time.
      G.demo = true;
      M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 42 });
      G.screen = 'match';
      var steps = 0;
      while (G.state !== 'over' && G.state !== 'penalty-setup' && steps < 20000) { step(); steps++; }
      check('full_match_terminates', G.state === 'over' || G.state === 'penalty-setup',
        'state=' + G.state + ' score=' + G.score.home + '-' + G.score.away + ' steps=' + steps);
      // 2. A forced draw goes to penalties and the shootout decides.
      M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 43 });
      G.screen = 'match'; G.half = 2; G.clockSec = 89.9; G.score = { home: 0, away: 0 };
      steps = 0;
      while (G.state !== 'penalty-setup' && steps < 500) { step(); steps++; }
      check('draw_goes_to_penalties', G.state === 'penalty-setup', 'state=' + G.state);
      step(); // penalty-setup -> startPenalty
      check('penalty_starts', G.screen === 'penalty' && !!G.penalty, 'screen=' + G.screen);
      steps = 0;
      while (G.state !== 'over' && steps < 5000) {
        var pen = G.penalty;
        if (pen && pen.phase === 'aim' && pen.turn === 'home') M.takePenaltyKick(G, Math.floor(G.rng() * 3) - 1, G.rng() < 0.4, 0.5 + G.rng() * 0.3);
        step(); steps++;
      }
      check('shootout_decides', G.state === 'over' && !!G.penaltyWinner,
        'winner=' + G.penaltyWinner + ' pens=' + (G.penalty ? G.penalty.homeMade + '-' + G.penalty.awayMade : '?') + ' steps=' + steps);
      // 3. A decided match (win and loss) ends at full-time, no shootout.
      M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 44 });
      G.screen = 'match'; G.half = 2; G.clockSec = 89.9; G.score = { home: 2, away: 1 };
      steps = 0;
      while (G.state !== 'over' && steps < 500) { step(); steps++; }
      check('win_ends_fulltime', G.state === 'over', 'state=' + G.state + ' score=2-1');
      // 4. Cup bracket simulates to a champion.
      M.newCup(G, P.TEAMS[0]);
      var champ = null, rounds = 0;
      while (!champ && rounds < 5) { champ = M.advanceCup(G); rounds++; }
      check('cup_has_champion', !!champ, 'champion=' + (champ ? champ.code : 'none') + ' rounds=' + rounds);
      // 5. Free-kick practice plays 10 attempts and ends.
      startFreekick();
      check('freekick_setup', G.screen === 'freekick' && !!G.fk, 'screen=' + G.screen);
      steps = 0;
      while (G.fk.phase !== 'done' && steps < 5000) {
        var fk = G.fk;
        if (fk.phase === 'aim') { fk.aim = Math.floor(G.rng() * 3) - 1; fk.high = G.rng() < 0.4; fk.power = 0.6; }
        step(); steps++;
      }
      check('freekick_completes_10', G.fk.phase === 'done' && G.fk.attempt === 11, 'scored=' + G.fk.scored + '/10 steps=' + steps);
      // 6. Screens render without throwing.
      var screens = ['menu', 'select', 'match', 'penalty', 'freekick', 'fulltime', 'cup'];
      for (var i = 0; i < screens.length; i++) {
        G.screen = screens[i];
        if (screens[i] === 'match') { M.newMatch(G, { mode: 'quick', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 45 }); G.screen = 'match'; }
        if (screens[i] === 'penalty') { M.newMatch(G, { mode: 'shootout', home: P.TEAMS[0], away: P.TEAMS[1], difficulty: 'pro', sky: 'dusk', seed: 46 }); M.startPenalty(G); G.screen = 'penalty'; }
        if (screens[i] === 'freekick') { startFreekick(); }
        if (screens[i] === 'cup') { M.newCup(G, P.TEAMS[0]); G.screen = 'cup'; }
        draw();
      }
      check('all_screens_render', true, 'menu/select/match/penalty/freekick/fulltime/cup drawn');
    } catch (e) {
      check('no_exception', false, String(e && e.stack || e));
    }
    var el = document.getElementById('selftest');
    el.textContent = JSON.stringify(out);
    el.style.display = 'block';
    document.title = out.pass ? 'SELFTEST PASS' : 'SELFTEST FAIL';
    return out;
  }

  // ---- boot ----
  SC.Input.bindCanvas(cv, W, H);
  G.awayTeam = P.TEAMS[1];
  if (params.get('screen')) { G.screen = params.get('screen'); if (G.screen === 'select') G._selectMode = 'quick'; }
  if (SHOT) { stageShot(SHOT); draw(); updateHud(); }
  else if (SELFTEST) { setTimeout(function () { selfTest(); draw(); }, 50); }
  else if (DEMO) {
    G.selectedTeam = P.TEAMS[0];
    startQuick();
    G.demo = true;
  }
  updateHud();
  var last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (!last) last = t;
    last = t;
    if (!G.frozen) step();
    draw();
  }
  requestAnimationFrame(frame);

  window.__senja = {
    state: function () { return { screen: G.screen, mode: G.mode, state: G.state, score: G.score, half: G.half, clock: G.clockSec }; },
    selfTest: selfTest,
    startQuick: startQuick
  };
})();
