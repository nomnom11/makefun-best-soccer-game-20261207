/* Senja Cup — pitch.js
   The pitch, its markings, both goals, and the time-of-day look.
   Canvas 1280x720. Stands ring the pitch on all four sides; the
   crowd module paints the people, this file paints the ground. */
window.SC = window.SC || {};
(function () {
  'use strict';
  // Pitch geometry, shared by physics, AI and rendering.
  var GEO = {
    W: 1280, H: 720,
    PX: 56, PY: 64, PW: 1168, PH: 592,
    GOAL_HALF: 64,       // goal mouth half-height
    GOAL_DEPTH: 26
  };
  GEO.CX = GEO.PX + GEO.PW / 2;
  GEO.CY = GEO.PY + GEO.PH / 2;

  var SKIES = {
    day:  { grassA: '#2f9e4f', grassB: '#2a8f47', line: 'rgba(255,255,255,0.9)', glow: 0,    label: 'Day' },
    dusk: { grassA: '#1e7a3c', grassB: '#1b6e36', line: 'rgba(255,255,255,0.85)', glow: 0.12, label: 'Dusk — Senja' },
    night: { grassA: '#175c2e', grassB: '#145228', line: 'rgba(255,255,255,0.85)', glow: 0.3, label: 'Night — Floodlights' }
  };

  function drawPitch(ctx, skyName) {
    var sky = SKIES[skyName] || SKIES.dusk;
    var P = GEO;
    // Sky / stand surround behind the grass.
    var grad = ctx.createLinearGradient(0, 0, 0, P.H);
    if (skyName === 'night') { grad.addColorStop(0, '#0a1226'); grad.addColorStop(1, '#101a33'); }
    else if (skyName === 'day') { grad.addColorStop(0, '#7ec8f2'); grad.addColorStop(1, '#bfe6fb'); }
    else { grad.addColorStop(0, '#ff9a4d'); grad.addColorStop(0.55, '#c65f7e'); grad.addColorStop(1, '#5b3a6e'); }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, P.W, P.H);
    // Grass with mow stripes.
    ctx.fillStyle = sky.grassA;
    ctx.fillRect(P.PX, P.PY, P.PW, P.PH);
    ctx.fillStyle = sky.grassB;
    for (var s = 0; s < 8; s += 2) ctx.fillRect(P.PX + s * (P.PW / 8), P.PY, P.PW / 8, P.PH);
    if (sky.glow > 0) {
      ctx.fillStyle = 'rgba(255,220,140,' + sky.glow + ')';
      ctx.fillRect(P.PX, P.PY, P.PW, P.PH);
    }
    // Line markings.
    ctx.strokeStyle = sky.line; ctx.lineWidth = 3;
    ctx.strokeRect(P.PX, P.PY, P.PW, P.PH);
    ctx.beginPath(); ctx.moveTo(P.CX, P.PY); ctx.lineTo(P.CX, P.PY + P.PH); ctx.stroke();
    ctx.beginPath(); ctx.arc(P.CX, P.CY, 70, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = sky.line;
    ctx.beginPath(); ctx.arc(P.CX, P.CY, 5, 0, Math.PI * 2); ctx.fill();
    // Penalty boxes and six-yard boxes, both ends.
    ctx.strokeRect(P.PX, P.CY - 130, 150, 260);
    ctx.strokeRect(P.PX + P.PW - 150, P.CY - 130, 150, 260);
    ctx.strokeRect(P.PX, P.CY - 70, 60, 140);
    ctx.strokeRect(P.PX + P.PW - 60, P.CY - 70, 60, 140);
    // Penalty spots + corner arcs.
    ctx.beginPath(); ctx.arc(P.PX + 105, P.CY, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(P.PX + P.PW - 105, P.CY, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(P.PX, P.PY, 14, 0, Math.PI / 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(P.PX + P.PW, P.PY, 14, Math.PI / 2, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(P.PX, P.PY + P.PH, 14, -Math.PI / 2, 0); ctx.stroke();
    ctx.beginPath(); ctx.arc(P.PX + P.PW, P.PY + P.PH, 14, Math.PI, Math.PI * 1.5); ctx.stroke();
    // Goals: net boxes outside the touchlines, white posts.
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(P.PX - P.GOAL_DEPTH, P.CY - P.GOAL_HALF, P.GOAL_DEPTH, P.GOAL_HALF * 2);
    ctx.fillRect(P.PX + P.PW, P.CY - P.GOAL_HALF, P.GOAL_DEPTH, P.GOAL_HALF * 2);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
    ctx.strokeRect(P.PX - P.GOAL_DEPTH, P.CY - P.GOAL_HALF, P.GOAL_DEPTH, P.GOAL_HALF * 2);
    ctx.strokeRect(P.PX + P.PW, P.CY - P.GOAL_HALF, P.GOAL_DEPTH, P.GOAL_HALF * 2);
    // Net mesh.
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
    for (var ny = -P.GOAL_HALF; ny <= P.GOAL_HALF; ny += 16) {
      ctx.beginPath(); ctx.moveTo(P.PX - P.GOAL_DEPTH, P.CY + ny); ctx.lineTo(P.PX, P.CY + ny); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(P.PX + P.PW, P.CY + ny); ctx.lineTo(P.PX + P.PW + P.GOAL_DEPTH, P.CY + ny); ctx.stroke();
    }
    // Floodlight glow at night.
    if (skyName === 'night') {
      ctx.fillStyle = 'rgba(255,244,190,0.10)';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(300, 0); ctx.lineTo(760, 720); ctx.lineTo(180, 720); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(1280, 0); ctx.lineTo(980, 0); ctx.lineTo(520, 720); ctx.lineTo(1100, 720); ctx.closePath(); ctx.fill();
    }
  }

  SC.Pitch = { GEO: GEO, SKIES: SKIES, draw: drawPitch };
})();
