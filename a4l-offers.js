/* Fills in Comeback Test prices, opens checkout, and shows the credit offer when it is on.
   Everything comes from /api/offers, so prices are changed in Vercel settings, not in the pages.
   If that call fails, the pages say "Price on request" and the purchase button explains what to do. */
(function () {
  var CALL = 'https://cal.com/zac-beachler-gfqzq9/15min';
  var ready = fetch('/api/offers').then(function (r) { return r.json(); }).catch(function () { return { products: {} }; });

  document.querySelectorAll('[data-price]').forEach(function (el) { el.classList.add('none'); });
  ready.then(function (o) {
    document.querySelectorAll('[data-price]').forEach(function (el) {
      var p = o.products && o.products[el.getAttribute('data-price')];
      if (!p || !p.price) return;
      el.textContent = '$' + p.price;
      el.classList.remove('none');
      if (o.preview) {
        var note = document.createElement('small');
        note.className = 'proposed';
        note.textContent = 'Proposed price, preview only';
        el.appendChild(note);
      }
    });
    if (o.credit) document.querySelectorAll('[data-credit]').forEach(function (el) { el.textContent = o.credit; el.hidden = false; });
  });

  function closed(msg, text) {
    msg.textContent = text + ' ';
    [['Email me', 'mailto:zac@athlete4lifeproject.com?subject=Online%20Comeback%20Test'], [' or ', null], ['book a free call', CALL], [' and I’ll help you get started.', null]].forEach(function (part) {
      if (!part[1]) { msg.appendChild(document.createTextNode(part[0])); return; }
      var a = document.createElement('a');
      a.href = part[1]; a.textContent = part[0];
      if (part[1] === CALL) { a.target = '_blank'; a.rel = 'noopener'; }
      msg.appendChild(a);
    });
  }

  document.querySelectorAll('[data-buy]').forEach(function (btn) {
    var msg = document.createElement('p');
    msg.className = 'buy-msg'; msg.setAttribute('role', 'status');
    btn.insertAdjacentElement('afterend', msg);
    var busy = false;
    function done() { busy = false; btn.removeAttribute('aria-disabled'); }
    btn.addEventListener('click', function () {
      if (busy) return;
      busy = true; btn.setAttribute('aria-disabled', 'true'); msg.textContent = '';
      var id = btn.getAttribute('data-buy');
      ready.then(function (o) {
        if (!(o.products && o.products[id] && o.products[id].checkout)) {
          closed(msg, 'Online checkout isn’t open yet, and nothing was charged.'); done(); return;
        }
        return fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product: id }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (!j.ok) throw new Error(j.error); location.href = j.url; });
      }).catch(function () { closed(msg, 'Checkout didn’t open, and nothing was charged.'); done(); });
    });
  });
  // Coming back from Stripe with the browser's Back button restores a usable page.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
})();
