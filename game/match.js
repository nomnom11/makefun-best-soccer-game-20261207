/* Senja Cup — match.js
   Match rules: the clock, halves, goals, scorers, kick-offs,
   the penalty shootout (5 kicks + sudden death), full-time stats,
   and the 8-team Cup bracket. Nothing here draws — main.js renders
   what these functions record. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var GEO = SC.Pitch.GEO;
  var HALF_SECONDS = 90; // one half = 90 real seconds; clock shows 00:00 -> 90:00

  function freshStats() {
    return {
      possHome: 0, possAway: 0,
      shotsHome: 0, shotsAway: 0, onHome: 0, onAway: 0,
      passHome: 0, passAway: 0, passOkHome: 0, passOkAway: 0,
      tackleHome: 0, tackleAway: 0
    };
  }

  function newMatch(G, opts) {
    G.mode = opts.mode || 'quick';
    G.homeTeam = opts.home;
    G.awayTeam = opts.away;
    G.diff = SC.Players.DIFFICULTY[opts.difficulty || 'pro'];
    G.difficulty = opts.difficulty || 'pro';
    G.sky = opts.sky || 'dusk';
    G.players = SC.Players.lineUp(opts.home, 'home').concat(SC.Players.lineUp(opts.away, 'away'));
    G.ball = SC.Ball.create();
    G.score = { home: 0, away: 0 };
    G.half = 1; G.clockSec = 0;
    G.state = 'play'; G.stateTimer = 0;
    G.stats = freshStats();
    G.scorers = [];
    G.goalBanner = 0;
    G.lastGoal = null;
    G.trail = null;
    G.penalty = null;
    G.controlled = G.players[3];
    G.rng = SC.Players.rng(opts.seed || 20261207);
  }

  function clockText(G) {
    // Per-half clock, like a real broadcast: 00:00 -> 90:00 each half.
    var mins = Math.min(90, Math.floor(G.clockSec));
    var mm = String(mins).padStart(2, '0');
    var ss = String(Math.floor((G.clockSec % 1) * 60)).padStart(2, '0');
    return mm + ':' + ss;
  }

  function kickOff(G, concedingSide) {
    // Re-line both teams; the side that conceded restarts from the spot.
    G.players = SC.Players.lineUp(G.homeTeam, 'home').concat(SC.Players.lineUp(G.awayTeam, 'away'));
    SC.Ball.reset(G.ball);
    var kickSide = concedingSide === 'home' ? 'away' : 'home';
    var team = kickSide === 'home' ? G.homeTeam : G.awayTeam;
    var fwd = SC.Players.nearestTo(G.players, GEO.CX, GEO.CY, team, true);
    G.ball.owner = fwd; G.ball.lastTouch = fwd;
    G.controlled = G.players[3];
    G.state = 'play'; G.stateTimer = 0;
  }

  function registerGoal(G, side, scorerName) {
    if (side === 'home') G.score.home++; else G.score.away++;
    G.scorers.push({ side: side, name: scorerName || (side === 'home' ? G.homeTeam.code : G.awayTeam.code) + ' #' + (2 + Math.floor(G.rng() * 3)), minute: clockText(G) + (G.half === 2 ? ' (2H)' : '') });
    G.lastGoal = side;
    G.goalBanner = 110;
    G.state = 'goal'; G.stateTimer = 0;
    SC.Audio.goal();
    SC.Crowd.celebrate(true);
  }

  function tickClock(G) {
    if (G.state !== 'play') return;
    G.clockSec += 1 / 60;
    // Possession follows the ball.
    if (G.ball.owner) {
      if (G.ball.owner.side === 'home') G.stats.possHome += 1 / 60; else G.stats.possAway += 1 / 60;
    }
    if (G.clockSec >= HALF_SECONDS) {
      if (G.half === 1) {
        G.half = 2; G.clockSec = 0;
        kickOff(G, 'away');
        G.notice = 'Second half — ' + G.homeTeam.name + ' kick off';
        SC.Audio.whistle(true);
      } else {
        endMatch(G);
      }
    }
  }

  function endMatch(G) {
    G.state = G.score.home === G.score.away && G.mode !== 'freekick' ? 'penalty-setup' : 'over';
    G.stateTimer = 0;
    SC.Audio.whistle(true);
    if (G.state === 'over') G.notice = 'Full-time';
  }

  // ---- Penalty shootout ----
  // turn: 'home' | 'away'. Each side takes 5, then sudden death.
  // A kick: { aim: -1|0|1 (left/centre/right), high: bool, power: 0..1 }.
  function startPenalty(G) {
    G.penalty = {
      turn: 'home', homeKicks: [], awayKicks: [],
      homeMade: 0, awayMade: 0, round: 1, sudden: false,
      phase: 'aim', // aim -> flight -> done
      aim: 0, high: false, power: 0, keeperDive: 0, result: null, timer: 0
    };
    G.state = 'penalty'; G.stateTimer = 0;
    G.notice = 'Penalty shootout — 5 kicks each';
  }

  function penaltyDecided(G) {
    var p = G.penalty;
    var hLeft = 5 - p.homeKicks.length, aLeft = 5 - p.awayKicks.length;
    if (!p.sudden) {
      if (p.homeMade > p.awayMade + aLeft) return 'home';
      if (p.awayMade > p.homeMade + hLeft) return 'away';
      if (p.homeKicks.length === 5 && p.awayKicks.length === 5) {
        if (p.homeMade !== p.awayMade) return p.homeMade > p.awayMade ? 'home' : 'away';
        p.sudden = true;
      }
    } else if (p.homeKicks.length === p.awayKicks.length && p.homeKicks.length > 5) {
      if (p.homeMade !== p.awayMade) return p.homeMade > p.awayMade ? 'home' : 'away';
    }
    return null;
  }

  // Resolve one kick. keeperSkill 0..1 is the keeper's save chance base.
  function resolveKick(G, aim, high, power, keeperSkill, isPlayerKick) {
    var rng = G.rng;
    var keeperDive = Math.floor(rng() * 3) - 1; // -1 left, 0 centre, 1 right
    // A wild shot misses outright.
    if (power > 0.92 && rng() < 0.35) return { scored: false, why: 'over the bar!', keeperDive: keeperDive };
    if (Math.abs(aim) === 1 && rng() < 0.08) return { scored: false, why: 'wide of the post!', keeperDive: keeperDive };
    // Keeper reads the kick: same zone + reaction beats it.
    var read = keeperSkill + (isPlayerKick ? 0 : 0.1);
    if (keeperDive === aim && rng() < read) return { scored: false, why: 'SAVED by the keeper!', keeperDive: keeperDive };
    if (keeperDive === aim && high && rng() < read * 0.5) return { scored: false, why: 'tipped over!', keeperDive: keeperDive };
    return { scored: true, why: 'GOAL!', keeperDive: keeperDive };
  }

  function takePenaltyKick(G, aim, high, power) {
    var p = G.penalty;
    if (!p || p.phase !== 'aim') return null;
    var isHome = p.turn === 'home';
    var keeperSkill = isHome ? 0.35 + (G.diff.react * 0.25) : 0.3;
    var res = resolveKick(G, aim, high, power, keeperSkill, isHome);
    if (isHome) { p.homeKicks.push(res.scored); if (res.scored) p.homeMade++; }
    else { p.awayKicks.push(res.scored); if (res.scored) p.awayMade++; }
    p.result = res; p.phase = 'flight'; p.timer = 0;
    if (res.scored) { SC.Audio.goal(); SC.Crowd.celebrate(false); }
    else SC.Audio.save();
    return res;
  }

  function aiPenaltyKick(G) {
    var p = G.penalty;
    var aim = Math.floor(G.rng() * 3) - 1;
    var high = G.rng() < 0.35;
    var power = 0.55 + G.rng() * 0.3;
    return takePenaltyKick(G, aim, high, power);
  }

  function advancePenalty(G) {
    var p = G.penalty;
    if (!p || p.phase !== 'flight') return;
    p.timer++;
    if (p.timer < 70) return;
    p.phase = 'aim'; p.result = null; p.timer = 0;
    var winner = penaltyDecided(G);
    if (winner) {
      G.state = 'over';
      G.penaltyWinner = winner;
      G.notice = winner === 'home' ? G.homeTeam.name + ' win the shootout!' : G.awayTeam.name + ' win the shootout!';
      SC.Audio.whistle(true);
      return;
    }
    p.turn = p.turn === 'home' ? 'away' : 'home';
    if (p.turn === 'away') aiPenaltyKick(G);
  }

  // ---- Cup bracket ----
  function newCup(G, playerTeam) {
    var teams = SC.Players.TEAMS.slice();
    // Seeded shuffle, deterministic per run.
    var rng = SC.Players.rng(1207);
    for (var i = teams.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = teams[i]; teams[i] = teams[j]; teams[j] = t;
    }
    G.cup = {
      teams: teams, playerTeam: playerTeam,
      round: 'QF', roundLabel: 'Quarter-finals',
      fixtures: [[0, 1], [2, 3], [4, 5], [6, 7]].map(function (f) {
        return { a: teams[f[0]], b: teams[f[1]], sa: null, sb: null, done: false };
      }),
      champion: null, playerOut: false
    };
    return G.cup;
  }

  function simScore(a, b, rng) {
    // Rating gap tilts the scoreline; goals stay street-small.
    var gap = (a.rating - b.rating) / 8;
    var ga = Math.max(0, Math.round(1.6 + gap + (rng() - 0.5) * 2.4));
    var gb = Math.max(0, Math.round(1.6 - gap + (rng() - 0.5) * 2.4));
    if (ga === gb) { if (rng() < 0.5) ga++; else gb++; }
    return [ga, gb];
  }

  function playCupFixture(G, fx, playerScore) {
    var rng = SC.Players.rng(9000 + fx.a.rating * 31 + fx.b.rating * 17 + G.cup.fixtures.indexOf(fx));
    var s;
    if (playerScore) s = playerScore;
    else s = simScore(fx.a, fx.b, rng);
    fx.sa = s[0]; fx.sb = s[1]; fx.done = true;
    var winner = s[0] > s[1] ? fx.a : fx.b;
    if ((fx.a === G.cup.playerTeam || fx.b === G.cup.playerTeam) && winner !== G.cup.playerTeam) G.cup.playerOut = true;
    return winner;
  }

  function advanceCup(G) {
    var cup = G.cup;
    var winners = [];
    for (var i = 0; i < cup.fixtures.length; i++) {
      var fx = cup.fixtures[i];
      if (!fx.done) playCupFixture(G, fx);
      winners.push(fx.sa > fx.sb ? fx.a : fx.b);
    }
    if (winners.length === 1) { cup.champion = winners[0]; cup.round = 'DONE'; return winners[0]; }
    var next = [];
    for (var k = 0; k < winners.length; k += 2) next.push({ a: winners[k], b: winners[k + 1], sa: null, sb: null, done: false });
    cup.fixtures = next;
    cup.round = next.length === 2 ? 'SF' : 'F';
    cup.roundLabel = next.length === 2 ? 'Semi-finals' : 'THE FINAL';
    return null;
  }

  SC.Match = {
    HALF_SECONDS: HALF_SECONDS, freshStats: freshStats,
    newMatch: newMatch, clockText: clockText, kickOff: kickOff,
    registerGoal: registerGoal, tickClock: tickClock, endMatch: endMatch,
    startPenalty: startPenalty, takePenaltyKick: takePenaltyKick,
    aiPenaltyKick: aiPenaltyKick, advancePenalty: advancePenalty,
    penaltyDecided: penaltyDecided,
    newCup: newCup, playCupFixture: playCupFixture, advanceCup: advanceCup
  };
})();
