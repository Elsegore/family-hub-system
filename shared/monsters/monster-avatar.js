/* Monster Pack v7 — vanilla JS avatar for the Family Hub System apps
   (clara-app / parent-app are plain HTML/CSS/JS, no React).
   Copy this file + monster-animations.css + catalog.json + monsters/ + items/
   into shared/monsters/ (see FAMILY-HUB-INTEGRATION.md), then:

     <link rel="stylesheet" href="../shared/monsters/monster-animations.css">
     <script src="../shared/monsters/monster-avatar.js"></script>
     <div id="monster"></div>
     <script>
       MonsterAvatar.mount(document.getElementById('monster'), {
         basePath: '../shared/monsters/',   // folder holding catalog.json
         monster: 'pip', color: 'teal',
         equipped: { hats:'party-hat', clothes:'star-tee', face:null,
                     props:null, pets:null, backdrops:'meadow' },
         animation: 'idle'
       }).then(function (api) {
         // api.setMonster(id), api.setColor(id), api.equip(category, itemId|null),
         // api.play('clap'), api.getState()
       });
     </script>

   Tap = surprise, double-tap = spin, hold = dance, then back to idle.
   Stars only in the UI — never show Clara or the TV a dollar value. */
(function (global) {
  'use strict';
  var SHADE_FACTORS = [1.45, 1.3, 1.12, 0.92, 0.82, 0.72, 0.68, 0.62, 0.6];
  var LAYER_ORDER = ['backdrops', null, 'clothes', 'face', 'hats', 'pets', 'props']; // null = monster

  function shade(hex, f) {
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); });
    var o = c.map(function (v) {
      return Math.min(255, Math.round(f < 1 ? v * f : v + (255 - v) * (f - 1)));
    });
    return '#' + o.map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
  }

  /* Recolor by palette swap so the shading/highlights are kept. */
  function recolorMonster(svg, from, to) {
    if (!from || !to || from.body === to.body) return svg;
    var pairs = [[from.body, to.body], [from.belly, to.belly],
      [shade(from.belly, 0.88), shade(to.belly, 0.88)]]
      .concat(SHADE_FACTORS.map(function (f) { return [shade(from.body, f), shade(to.body, f)]; }));
    var out = svg;
    pairs.forEach(function (p) { out = out.split(p[0]).join(p[1]); });
    return out;
  }

  function mount(el, opts) {
    opts = opts || {};
    var basePath = opts.basePath || './';
    var state = {
      monster: opts.monster || 'pip',
      color: opts.color || null,
      equipped: Object.assign(
        { hats: null, clothes: null, face: null, props: null, pets: null, backdrops: null },
        opts.equipped || {}),
      animation: opts.animation || 'idle'
    };
    var catalog = opts.catalog || null;
    var svgCache = {};

    function fetchText(path) {
      if (!svgCache[path]) {
        svgCache[path] = fetch(basePath + path).then(function (r) {
          if (!r.ok) throw new Error('monster asset ' + path + ': ' + r.status);
          return r.text();
        });
      }
      return svgCache[path];
    }
    function meta() { return catalog.monsters.find(function (m) { return m.id === state.monster; }); }
    function itemPath(category) {
      var id = state.equipped[category];
      if (!id) return null;
      var it = catalog.items.find(function (i) { return i.id === id; });
      if (!it) return null;
      return it.fitted ? it.fitted[state.monster].svg : it.svg; // fitted = native fit
    }

    function render() {
      var m = meta();
      var from = catalog.colors.find(function (c) { return c.id === m.default_color; });
      var to = catalog.colors.find(function (c) { return c.id === (state.color || m.default_color); });
      var jobs = LAYER_ORDER.map(function (cat) {
        var path = cat === null ? m.svg : itemPath(cat);
        return path ? fetchText(path) : Promise.resolve('');
      });
      return Promise.all(jobs).then(function (layers) {
        layers[1] = recolorMonster(layers[1], from, to);
        el.innerHTML = '<div class="monster-stage anim-' + state.animation + '" style="--sh-l:' +
          (300 - m.anchors.shoulder_dx) + 'px ' + m.anchors.shoulder_y + 'px;--sh-r:' +
          (300 + m.anchors.shoulder_dx) + 'px ' + m.anchors.shoulder_y + 'px">' +
          layers.join('') + '</div>';
      });
    }

    /* tap = surprise, double-tap = spin, hold = dance; back to idle after */
    var holdTimer = null, lastTap = 0, revertTimer = null;
    function play(name, ms) {
      state.animation = name;
      var stage = el.querySelector('.monster-stage');
      if (stage) stage.className = 'monster-stage anim-' + name;
      clearTimeout(revertTimer);
      if (name !== 'idle' && name !== 'sleep') {
        revertTimer = setTimeout(function () { play('idle'); }, ms || 1600);
      }
    }
    el.addEventListener('pointerdown', function () {
      holdTimer = setTimeout(function () { play('dance', 2400); }, 450);
    });
    el.addEventListener('pointerup', function () {
      clearTimeout(holdTimer);
      var now = Date.now();
      if (now - lastTap < 350) { play('spin', 1200); lastTap = 0; }
      else { lastTap = now; setTimeout(function () {
        if (lastTap === now && state.animation !== 'dance') play('surprise', 900);
      }, 360); }
    });

    var ready = catalog ? Promise.resolve()
      : fetch(basePath + 'catalog.json').then(function (r) { return r.json(); })
          .then(function (c) { catalog = c; });
    return ready.then(render).then(function () {
      return {
        setMonster: function (id) { state.monster = id; return render(); },
        setColor: function (id) { state.color = id; return render(); },
        equip: function (category, itemId) { state.equipped[category] = itemId || null; return render(); },
        play: play,
        getState: function () { return JSON.parse(JSON.stringify(state)); },
        catalog: function () { return catalog; }
      };
    });
  }

  global.MonsterAvatar = { mount: mount, recolorMonster: recolorMonster };
})(typeof window !== 'undefined' ? window : this);
