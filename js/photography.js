/* Gallery: one tile per entry in photos/manifest.json, and a viewer. */
(function () {
  'use strict';
  var grid = document.getElementById('grid'), box = document.getElementById('lightbox');
  var img = box.querySelector('img'), list = [], at = 0;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function src(size, p) { return 'photos/' + size + '/' + p.file.replace(/\.[^.]+$/, '') + '.webp'; }
  function caption(p) {
    var d = /^(\d{4})-(\d\d)/.exec(p.date || '');
    return [p.title || p.location, d ? MONTHS[d[2] - 1] + ' ' + d[1] : ''].filter(Boolean).join(', ');
  }
  function show(i) {
    at = (i + list.length) % list.length;
    var p = list[at];
    img.src = src('medium', p); img.alt = p.alt || caption(p) || 'Photograph';
    box.querySelector('.cap').textContent = caption(p);
    box.querySelector('.exif').textContent = [p.camera, p.exif].filter(Boolean).join(' · ');
    if (!box.open) box.showModal();
  }

  fetch('photos/manifest.json').then(function (r) {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }).then(function (all) {
    list = all.slice().sort(function (a, b) { return (b.w / b.h || 1) - (a.w / a.h || 1); });
    list.forEach(function (p, i) {
      var tile = document.createElement('button'), pic = document.createElement('img'), cap = document.createElement('span');
      tile.style.setProperty('--r', (p.w / p.h || 1.5).toFixed(4));
      pic.src = src('medium', p); pic.srcset = src('thumb', p) + ' 700w, ' + src('medium', p) + ' 1600w';
      pic.sizes = '(max-width:640px) 100vw, 45vw';
      pic.width = p.w || 3; pic.height = p.h || 2; pic.alt = p.alt || caption(p) || 'Photograph'; pic.decoding = 'async';
      if (i > 3) pic.loading = 'lazy';
      cap.textContent = caption(p);
      tile.append(pic, cap);
      tile.addEventListener('click', function () { show(i); });
      grid.appendChild(tile);
    });
  }).catch(function () { grid.textContent = 'The photographs could not be loaded. Please reload the page.'; });

  box.addEventListener('click', function (e) {
    var step = e.target.getAttribute('data-step');
    if (step) show(at + +step);
    else if (e.target === box || e.target.hasAttribute('data-close')) box.close();
  });
  box.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') show(at - 1);
    if (e.key === 'ArrowRight') show(at + 1);
  });
})();
