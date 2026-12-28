/*
 * A4L visitor-action tracking (Vercel Web Analytics custom events).
 * Loaded on every page after the Vercel analytics script.
 *
 * Events sent:
 *  - "Book Free Call"      -> any click on a cal.com link (the free Athlete Comeback Call) {page, section, label}
 *  - "Purchase Test Click" -> any "Purchase My Comeback Test" button {page, section}
 *  - "In-Person Check"     -> any "Check In-Person Availability" link {page, section}
 *  - "Score Quiz Click"    -> any click on a /score/ link            {page, section, src}
 *  - "Instagram Click"     -> any click on an instagram.com link    {page, section}
 *  - "Location Choice"     -> "I'm near Cary" / "I'm not local"     {page, choice}
 *  - "Section Viewed"      -> key sections seen (once per visit)    {page, section}
 *
 * Funnel steps (Dec 16): custom events only reach Vercel on the Pro plan, so every funnel
 * step ALSO sends a virtual pageview under /funnel/..., which the free Hobby plan counts.
 * Read them in Vercel > Analytics > Pages, filtered to "/funnel/".
 *  /funnel/call-click/<page>/<section>      free call click (before Dec 28 test bookings were /funnel/book-click/)
 *  /funnel/purchase-click/<page>/<section>  Comeback Test purchase click
 *  /funnel/inperson-click/<page>/<section>  in-person availability click
 *  /funnel/score-click/<page>/<section>  any click to the free Athlete Score
 *  /funnel/quiz-start, /funnel/quiz-complete, /funnel/quiz-lead  (sent by /score/)
 *  Real pages /booked/ and /welcome/ count test bookings and enrollments once
 *  Cal.com and Stripe redirect there after payment.
 * Every event also carries hero = the main button of that site version ("call"; before Dec 28 "score" or "book").
 *
 * page    = "home", "method", "pricing", "online", "score" or "55plus"
 * section = id of the page section the click happened in (e.g. "offers", "pricing"), or "nav"/"footer"/"hero".
 */
(function () {
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };

  var path = location.pathname;
  var page = path.indexOf('/online') === 0 ? 'online' : path.indexOf('/55-plus') === 0 ? '55plus' : path.indexOf('/score') === 0 ? 'score' : path.indexOf('/method') === 0 ? 'method' : path.indexOf('/pricing') === 0 ? 'pricing' : 'home';
  var hero = window.A4L_HERO || (function () { try { return localStorage.getItem('a4l_hero_v') || 'none'; } catch (e) { return 'none'; } })();

  function track(name, data) {
    data = data || {}; data.hero = hero;
    try { window.va('event', { name: name, data: data }); } catch (e) { /* never break the page */ }
  }
  // Virtual pageview: counted on the free plan (custom events are not).
  function step(path) {
    try { window.va('pageview', { route: path.split('/').slice(0, 3).join('/'), path: path }); } catch (e) {}
  }
  window.a4lStep = step;

  function sectionOf(el) {
    if (el.closest('nav')) return 'nav';
    if (el.closest('footer')) return 'footer';
    if (el.closest('#a4l-bar')) return 'bar';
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
    var buy = e.target && e.target.closest ? e.target.closest('[data-buy]') : null;
    if (buy) {
      track('Purchase Test Click', { page: page, section: sectionOf(buy) });
      step('/funnel/purchase-click/' + page + '/' + sectionOf(buy));
      return;
    }
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';

    if (href.indexOf('cal.com') !== -1) {
      track('Book Free Call', { page: page, section: sectionOf(a), label: clean(a.textContent) });
      step('/funnel/call-click/' + page + '/' + sectionOf(a));
    } else if (href.indexOf('/score/') === 0) {
      track('Score Quiz Click', { page: page, section: sectionOf(a), src: (href.split('src=')[1] || '') });
      step('/funnel/score-click/' + page + '/' + sectionOf(a));
    } else if (href.indexOf('mailto:') === 0 && href.indexOf('In-person%20Comeback') !== -1) {
      track('In-Person Check', { page: page, section: sectionOf(a) });
      step('/funnel/inperson-click/' + page + '/' + sectionOf(a));
    } else if (href.indexOf('instagram.com') !== -1) {
      track('Instagram Click', { page: page, section: sectionOf(a) });
    } else if (a.closest('.loc-toggle') || /I.m (near Cary|not local|55\+)/i.test(a.textContent || '')) {
      var choice = href.indexOf('/online') === 0 ? 'online' : href.indexOf('/55-plus') === 0 ? '55plus' : 'local';
      track('Location Choice', { page: page, choice: choice });
    }
  }, true);

  // Key sections: count once per page load when the section reaches the middle of the screen.
  var KEY = ({
    home: ['about', 'who', 'start', 'how', 'online', 'why', 'community', 'begin'],
    method: ['test', 'packages', 'online-test', 'phases', 'proof', 'start'],
    pricing: ['offers', 'planned', 'faq'],
    score: [],
    online: ['how', 'need', 'faq', 'pricing'],
    '55plus': ['goals', 'test', 'where', 'pricing', 'faq']
  })[page] || [];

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
