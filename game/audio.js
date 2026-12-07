/* Senja Cup — audio.js
   All sound is synthesized with WebAudio. No audio files, no network.
   Whistle, kick thump, crowd swell, UI click, goal horn. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var ctx = null;
  var muted = false;

  function ac() {
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { ctx = null; }
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (muted) return;
    var a = ac(); if (!a) return;
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, a.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.1, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    o.connect(g); g.connect(a.destination);
    o.start(); o.stop(a.currentTime + dur);
  }

  function noise(dur, vol, filterFreq) {
    if (muted) return;
    var a = ac(); if (!a) return;
    var len = Math.floor(a.sampleRate * dur);
    var buf = a.createBuffer(1, len, a.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = a.createBufferSource(); src.buffer = buf;
    var f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = filterFreq || 1200;
    var g = a.createGain(); g.gain.value = vol || 0.15;
    src.connect(f); f.connect(g); g.connect(a.destination);
    src.start();
  }

  SC.Audio = {
    unlock: function () { ac(); },
    toggleMute: function () { muted = !muted; return muted; },
    isMuted: function () { return muted; },
    click: function () { tone(720, 0.06, 'triangle', 0.08); },
    kick: function (hard) { tone(hard ? 140 : 190, 0.09, 'sawtooth', hard ? 0.16 : 0.1, 70); noise(0.05, 0.06, 900); },
    pass: function () { tone(520, 0.06, 'triangle', 0.09); },
    whistle: function (long) {
      tone(2300, 0.16, 'square', 0.06);
      setTimeout(function () { tone(2300, long ? 0.5 : 0.16, 'square', 0.06); }, 190);
    },
    goal: function () {
      tone(392, 0.5, 'square', 0.1, 523);
      tone(523, 0.5, 'square', 0.08, 659);
      setTimeout(function () { tone(659, 0.7, 'square', 0.1); }, 220);
      noise(1.4, 0.22, 1100);
    },
    cheer: function () { noise(1.1, 0.18, 1000); },
    groan: function () { noise(0.6, 0.1, 700); },
    tackle: function () { noise(0.08, 0.12, 500); tone(160, 0.08, 'square', 0.08); },
    save: function () { tone(300, 0.12, 'triangle', 0.12, 180); noise(0.4, 0.1, 800); }
  };
})();
