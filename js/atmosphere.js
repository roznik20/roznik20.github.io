/* Geomagnetic activity, and what it does to the air at satellite height.

   One shared state (NR.storm) drives the 3D scene, the readouts and the density chart.

   Physics, simplified but not invented:
   - Density: Bates-Walker profile above 120 km with the US Standard Atmosphere 1976
     composition at the base. Within 2% of the Standard Atmosphere from 200 to 600 km.
   - Storm heating: Jacchia (1971), dT = 28 Kp + 0.03 exp(Kp) kelvin. The increase at
     400 km stays within about 15% of NRLMSIS.
   - Orbit loss: circular orbit, da/dt = -(Cd A / m) rho sqrt(mu a), Cd A / m = 0.01 m2/kg.
   - Aurora: equatorward edge from the NOAA SWPC table, 66.5 deg at Kp 0 to 48.1 deg at Kp 9. */
(function () {
  'use strict';
  var NR = window.NR = window.NR || {};
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- model ---------- */
  var kB = 1.380649e-23, amu = 1.66054e-27, Re = 6356.766, S = 0.01875, T120 = 360;
  var g120 = 9.80665 * Math.pow(Re / (Re + 120), 2);
  // [mass in amu, number density at 120 km in m^-3, thermal diffusion factor]: N2, O2, O, He
  var GAS = [[28.0134, 3.726e17, 0], [31.9988, 4.395e16, 0], [15.9994, 9.275e16, 0], [4.0026, 3.888e13, -0.38]];

  function exoTemp(kp) { return 1000 + 28 * kp + 0.03 * Math.exp(kp); }
  function density(z, kp) {
    var Ti = exoTemp(kp), zeta = (z - 120) * (Re + 120) / (Re + z);
    var T = Ti - (Ti - T120) * Math.exp(-S * zeta), rho = 0;
    for (var i = 0; i < GAS.length; i++) {
      var m = GAS[i][0] * amu, gam = m * g120 * 1e3 / (kB * Ti * S);
      rho += GAS[i][1] * m * Math.pow(T120 / T, 1 + GAS[i][2] + gam) * Math.exp(-S * gam * zeta);
    }
    return rho; // kg/m^3
  }
  function orbitLoss(z, kp) { // metres per day
    return 0.01 * density(z, kp) * Math.sqrt(3.986004e14 * (6371 + z) * 1e3) * 86400;
  }
  function auroraLat(kp) { return 66.5 - 2.044 * kp; }
  NR.model = { density: density, orbitLoss: orbitLoss, auroraLat: auroraLat };

  /* ---------- shared storm state ---------- */
  var START = 2, PEAK = 8.3, FAR = 12, listeners = [];
  var st = NR.storm = {
    kp: START, base: START, active: false,
    front: -99, rear: -99,          // the ejecta fill rear > x > front (Sun at +x, Earth radii)
    on: function (f) { listeners.push(f); f(st); },
    set: function (kp) { st.active = false; st.front = st.rear = -99; st.kp = st.base = kp; emit(); },
    launch: function () {
      if (reduce) { st.active = !st.active; st.kp = st.active ? PEAK : st.base; emit(); return; }
      st.active = true; st.t = 0; st.front = FAR; st.rear = 99; st.last = 0; emit();
      if (!raf) raf = requestAnimationFrame(tick);
    }
  };
  var raf = 0;
  function emit() { for (var i = 0; i < listeners.length; i++) listeners[i](st); }
  function tick(now) {
    raf = 0;
    if (!st.active) return;
    var dt = st.last ? Math.min((now - st.last) / 1000, 0.05) : 0.016;
    st.last = now; st.t += dt;
    st.front -= 5.2 * dt;
    if (st.t > 7.5) { if (st.rear > FAR) st.rear = FAR; st.rear -= 4.2 * dt; }
    if (st.front < 3 && st.rear > 3) st.kp += (PEAK - st.kp) * (1 - Math.exp(-dt / 0.8));
    else if (st.rear <= 3) st.kp += (st.base - st.kp) * (1 - Math.exp(-dt / 3.2));
    if (st.rear < -16 && Math.abs(st.kp - st.base) < 0.04) { st.kp = st.base; st.active = false; st.front = st.rear = -99; }
    emit();
    if (st.active) raf = requestAnimationFrame(tick);
  }

  /* ---------- controls and readouts ---------- */
  function each(sel, f) { Array.prototype.forEach.call(document.querySelectorAll(sel), f); }
  function level(kp) { return kp < 4 ? 'quiet' : kp < 5 ? 'unsettled' : kp < 7 ? 'storm' : 'severe storm'; }
  each('[data-kp]', function (el) {
    el.addEventListener('input', function () { st.set(+el.value); });
  });
  each('[data-launch]', function (el) { el.addEventListener('click', st.launch); });
  function text(sel, v) { each(sel, function (el) { if (el.textContent !== v) el.textContent = v; }); }

  st.on(function () {
    var kp = st.kp, ratio = density(400, kp) / density(400, 0);
    each('[data-kp]', function (el) {
      if (document.activeElement !== el || st.active) el.value = kp;
      el.style.setProperty('--fill', (kp / 9 * 100).toFixed(1) + '%');
      el.setAttribute('aria-valuetext', 'Kp ' + kp.toFixed(1) + ', ' + level(kp));
    });
    text('[data-out="kp"]', kp.toFixed(1));
    text('[data-out="level"]', level(kp));
    text('[data-out="ratio"]', ratio.toFixed(1) + '×');
    text('[data-out="loss"]', Math.round(orbitLoss(400, kp)) + ' m');
    text('[data-out="aurora"]', Math.round(auroraLat(kp)) + '°');
    text('[data-launch]', st.active ? (reduce ? 'End the storm' : 'Storm on its way') : 'Launch a solar storm');
    if (st.active && !reduce && st.front < 3) text('[data-launch]', st.rear > 3 ? 'Storm at the Earth' : 'Recovering');
  });

  /* ---------- density chart ---------- */
  var svg = document.getElementById('density');
  if (!svg) return;
  var NSV = 'http://www.w3.org/2000/svg', Z0 = 200, Z1 = 600, D0 = -13.3, D1 = -9.2;
  var box = svg.parentNode, tip = box.querySelector('.tip'), W = 0, H = 0, hover = null;
  var M = { l: 58, r: 18, t: 14, b: 46 };
  function X(rho) { return M.l + (Math.log(rho) / Math.LN10 - D0) / (D1 - D0) * (W - M.l - M.r); }
  function Y(z) { return H - M.b - (z - Z0) / (Z1 - Z0) * (H - M.t - M.b); }
  function add(tag, at, txt) {
    var e = document.createElementNS(NSV, tag);
    for (var k in at) e.setAttribute(k, at[k]);
    if (txt != null) e.textContent = txt;
    svg.appendChild(e); return e;
  }
  function pts(kp) {
    var a = [];
    for (var z = Z0; z <= Z1; z += 10) a.push(X(density(z, kp)).toFixed(1) + ',' + Y(z).toFixed(1));
    return a;
  }
  var el = {};
  function frame() {
    W = svg.clientWidth; H = svg.clientHeight;
    if (!W) return;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.textContent = '';
    for (var z = 200; z <= 600; z += 100) {
      add('line', { x1: M.l, x2: W - M.r, y1: Y(z), y2: Y(z), 'class': 'grid' });
      add('text', { x: M.l - 10, y: Y(z) + 4, 'text-anchor': 'end', 'class': 'tick' }, z + (z === 600 ? ' km' : ''));
    }
    [[-13, '10⁻¹³'], [-12, '10⁻¹²'], [-11, '10⁻¹¹'], [-10, '10⁻¹⁰']].forEach(function (d) {
      add('text', { x: X(Math.pow(10, d[0])), y: H - M.b + 20, 'text-anchor': 'middle', 'class': 'tick' }, d[1]);
    });
    add('text', { x: W - M.r, y: H - 6, 'text-anchor': 'end', 'class': 'tick' }, 'Air density, kg/m³');
    el.band = add('polygon', { 'class': 'band-fill' });
    add('polyline', { points: pts(0).join(' '), 'class': 'quiet' });
    el.now = add('polyline', { 'class': 'now' });
    el.gap = add('line', { 'class': 'gap' });
    el.q = add('circle', { r: 5, 'class': 'dot-quiet' });
    el.n = add('circle', { r: 5, 'class': 'dot-now' });
    // names sit at opposite ends of the pair, where the curves are far enough apart to hold them
    add('text', { x: X(density(255, 0)) - 12, y: Y(255) + 4, 'text-anchor': 'end', 'class': 'name' }, 'Quiet, Kp 0');
    el.name = add('text', { 'class': 'name' });
    update();
  }
  function update() {
    if (!W || !el.now) return;
    var kp = st.kp, now = pts(kp), z = hover == null ? 400 : hover;
    var a = density(z, 0), b = density(z, kp);
    el.now.setAttribute('points', now.join(' '));
    el.band.setAttribute('points', pts(0).concat(now.slice().reverse()).join(' '));
    el.gap.setAttribute('x1', X(a)); el.gap.setAttribute('x2', X(b));
    el.gap.setAttribute('y1', Y(z)); el.gap.setAttribute('y2', Y(z));
    el.q.setAttribute('cx', X(a)); el.q.setAttribute('cy', Y(z));
    el.n.setAttribute('cx', X(b)); el.n.setAttribute('cy', Y(z));
    el.name.setAttribute('x', X(density(500, kp)) + 14); el.name.setAttribute('y', Y(500) + 4);
    el.name.textContent = 'Now, Kp ' + kp.toFixed(1);
    if (tip) {
      tip.textContent = (b / a).toFixed(1) + '× denser at ' + z + ' km';
      tip.style.transform = 'translate(' + Math.min(X(b) + 14, W - tip.offsetWidth - 4).toFixed(1) + 'px,' + (Y(z) - 15).toFixed(1) + 'px)';
    }
    each('[data-z]', function (td) {
      var v = density(+td.dataset.z, td.dataset.col === 'now' ? kp : 0), e = Math.floor(Math.log(v) / Math.LN10);
      td.textContent = (v / Math.pow(10, e)).toFixed(1) + ' × 10' + String(e).replace(/./g, function (c) { return c === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]; });
    });
  }
  function move(e) {
    var y = e.clientY - svg.getBoundingClientRect().top;
    var z = Z0 + (H - M.b - y) / (H - M.t - M.b) * (Z1 - Z0);
    hover = Math.round(Math.min(Z1, Math.max(Z0, z)) / 10) * 10; update();
  }
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', function () { hover = null; update(); });
  var ro = new ResizeObserver(frame);
  ro.observe(svg);
  frame();
  st.on(update);
})();
