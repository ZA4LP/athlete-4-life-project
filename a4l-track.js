/*
 * A4L visitor-action tracking (Vercel Web Analytics custom events).
 * Loaded on every page after the Vercel analytics script.
 *
 * Events sent:
 *  - "Book Comeback Test"  -> any click on a cal.com booking link   {page, section, label}
 *  - "Score Quiz Click"    -> any click on a /score/ link            {page, section, src}
 *  - "Instagram Click"     -> any click on an instagram.com link    {page, section}
 *  - "Location Choice"     -> "I'm near Cary" / "I'm not local"     {page, choice}
 *  - "Section Viewed"      -> key sections seen (once per visit)    {page, section}
 *
 * page    = "home", "online" or "55plus"
 * section = id of the page section the click happened in (e.g. "offers", "pricing"), or "nav"/"footer"/"hero".
 */
(function () {
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };

  var path = location.pathname;
  var page = path.indexOf('/online') === 0 ? 'online' : path.indexOf('/55-plus') === 0 ? '55plus' : 'home';

  function track(name, data) {
    try { window.va('event', { name: name, data: data }); } catch (e) { /* never break the page */ }
  }

  function sectionOf(el) {
    if (el.closest('nav')) return 'nav';
    if (el.closest('footer')) return 'footer';
    var s = el.closest('section[id], header[id]');
    if (s) return s.id === 'top' ? 'hero' : s.id;
    var h = el.closest('header');
    return h ? 'hero' : 'other';
  }

  function clean(text) {
    return (text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  document.addEventListener('click', function (e) {
    // Home page location switch (buttons, not links): online is the default view.
    var btn = e.target && e.target.closest ? e.target.closest('.loc-toggle button[data-loc]') : null;
    if (btn) {
      track('Location Choice', { page: page, choice: btn.getAttribute('data-loc') === 'online' ? 'online' : 'local' });
      return;
    }
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';

    if (href.indexOf('cal.com') !== -1) {
      track('Book Comeback Test', { page: page, section: sectionOf(a), label: clean(a.textContent) });
    } else if (href.indexOf('/score/') === 0) {
      track('Score Quiz Click', { page: page, section: sectionOf(a), src: (href.split('src=')[1] || '') });
    } else if (href.indexOf('instagram.com') !== -1) {
      track('Instagram Click', { page: page, section: sectionOf(a) });
    } else if (a.closest('.loc-toggle') || /I.m (near Cary|not local|55\+)/i.test(a.textContent || '')) {
      var choice = href.indexOf('/online') === 0 ? 'online' : href.indexOf('/55-plus') === 0 ? '55plus' : 'local';
      track('Location Choice', { page: page, choice: choice });
    }
  }, true);

  // Key sections: count once per page load when the section reaches the middle of the screen.
  var KEY = {
    home: ['test', 'journey', 'proof', 'offers', 'start'],
    online: ['how', 'pricing', 'proof', 'faq'],
    '55plus': ['goals', 'test', 'where', 'pricing', 'faq']
  }[page];

  if (!('IntersectionObserver' in window)) return;

  function watch() {
    var seen = {};
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var id = en.target.id;
        if (en.isIntersecting && !seen[id]) {
          seen[id] = true;
          track('Section Viewed', { page: page, section: id });
          io.unobserve(en.target);
        }
      });
    }, { rootMargin: '0px 0px -50% 0px', threshold: 0 });
    KEY.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) io.observe(el);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch);
  else watch();
})();
