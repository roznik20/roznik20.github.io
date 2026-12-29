/* Theme, navigation and the phone menu. Shared by both pages. */
(function () {
  'use strict';
  var root = document.documentElement, nav = document.querySelector('nav');

  document.getElementById('themeToggle').addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('nr-theme', next); } catch (e) {}
  });

  function onScroll() { nav.classList.toggle('scrolled', window.scrollY > 24); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  var menu = document.getElementById('menuBtn');
  function open(yes) {
    nav.classList.toggle('open', yes);
    menu.setAttribute('aria-expanded', yes);
    menu.textContent = yes ? 'Close' : 'Menu';
  }
  menu.addEventListener('click', function () { open(!nav.classList.contains('open')); });
  document.getElementById('navLinks').addEventListener('click', function (e) { if (e.target.closest('a')) open(false); });
  document.addEventListener('click', function (e) { if (!nav.contains(e.target)) open(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') open(false); });
})();
