/* Header logo motion. The CSS plays it on page load. This replays it twice more, a few seconds apart,
   then again when the visitor scrolls back to the top or taps the logo. Off with reduced motion. */
(function () {
  var logo = document.querySelector('.hdr-logo-anim');
  if (!logo || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var LENGTH = 3400, GAP = 4000, last = performance.now(), away = false;
  function play() {
    if (performance.now() - last < LENGTH) return;
    last = performance.now();
    logo.classList.add('replay');
    logo.getBoundingClientRect(); /* restart the CSS animations */
    logo.classList.remove('replay');
  }
  setTimeout(play, LENGTH + GAP);
  setTimeout(play, 2 * (LENGTH + GAP));
  logo.closest('a').addEventListener('click', play);
  window.addEventListener('pageshow', function (e) { if (e.persisted) play(); });
  window.addEventListener('scroll', function () {
    if (window.scrollY > 600) away = true;
    else if (away && window.scrollY < 40) { away = false; play(); }
  }, { passive: true });
})();
