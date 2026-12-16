/* A4L header menu (Dec 16): hamburger toggle for phones and tablets. No dialogs, no tracking changes
   (a4l-track.js still sees every link click; menu clicks report section "nav"). */
(function () {
  var btn = document.querySelector('.hdr-burger');
  var menu = document.getElementById('a4l-menu');
  if (!btn || !menu) return;
  function set(open) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.querySelector('.a4l-sr').textContent = open ? 'Close menu' : 'Open menu';
    menu.hidden = !open;
  }
  btn.addEventListener('click', function () { set(menu.hidden); });
  menu.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a')) set(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !menu.hidden) { set(false); btn.focus(); }
  });
  document.addEventListener('click', function (e) {
    if (!menu.hidden && !e.target.closest('nav.a4l-hdr')) set(false);
  });
  window.addEventListener('resize', function () { if (window.innerWidth >= 1100 && !menu.hidden) set(false); });
})();
