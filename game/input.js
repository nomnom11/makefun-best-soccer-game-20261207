/* Senja Cup — input.js
   Keyboard + mouse, in one place. The game reads keys by name
   (lower-case) and consumes edge-triggered actions (press, not hold)
   through SC.Input.pressed(). Mouse clicks are queued with canvas
   coordinates so menus and player switching share one path. */
window.SC = window.SC || {};
(function () {
  'use strict';
  var keys = {};
  var pressed = {};
  var clicks = [];
  var mouse = { x: 0, y: 0, down: false };

  window.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(k) >= 0) e.preventDefault();
    if (!keys[k]) pressed[k] = true;
    keys[k] = true;
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
  window.addEventListener('blur', function () { keys = {}; });

  function bindCanvas(cv, W, H) {
    cv.addEventListener('mousemove', function (e) {
      var r = cv.getBoundingClientRect();
      mouse.x = (e.clientX - r.left) * (W / r.width);
      mouse.y = (e.clientY - r.top) * (H / r.height);
    });
    cv.addEventListener('mousedown', function (e) {
      mouse.down = true;
      var r = cv.getBoundingClientRect();
      clicks.push({ x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) });
    });
    window.addEventListener('mouseup', function () { mouse.down = false; });
  }

  SC.Input = {
    bindCanvas: bindCanvas,
    down: function (k) { return !!keys[k]; },
    pressed: function (k) { return !!pressed[k]; },
    axis: function () {
      var x = 0, y = 0;
      if (keys['a'] || keys['arrowleft']) x -= 1;
      if (keys['d'] || keys['arrowright']) x += 1;
      if (keys['w'] || keys['arrowup']) y -= 1;
      if (keys['s'] || keys['arrowdown']) y += 1;
      if (x || y) { var l = Math.sqrt(x * x + y * y); x /= l; y /= l; }
      return { x: x, y: y };
    },
    mouse: mouse,
    takeClicks: function () { var c = clicks; clicks = []; return c; },
    endFrame: function () { pressed = {}; }
  };
})();
