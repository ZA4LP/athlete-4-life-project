/* A4L in-person inquiry form (/in-person/#ask).
   Sends one email to Zac through the same Web3Forms inbox the Athlete Score quiz uses.
   It never touches Sender, adds anyone to a list, books a session or takes a payment.
   Without JavaScript the form still posts to Web3Forms. */
(function () {
  var form = document.getElementById('ask-form');
  if (!form) return;
  var $ = function (id) { return document.getElementById(id); };
  var sel = $('ask-interest'), status = $('ask-status'), btn = form.querySelector('button[type=submit]');

  function kind() { var o = sel.options[sel.selectedIndex]; return (o && o.getAttribute('data-k')) || ''; }

  // Youth inquiries come from a parent or guardian, never the child.
  function sync() {
    var youth = kind() === 'youth', team = kind() === 'team';
    $('ask-name-l').textContent = youth ? 'Parent or guardian name' : 'Your name';
    $('ask-email-l').textContent = youth ? 'Parent or guardian email' : 'Your email';
    $('ask-goals-l').textContent = youth ? 'What would you like your athlete to work on?' : team ? 'Tell me about your team' : 'What are your goals?';
    $('ask-goals-h').textContent = youth ? 'Their age, sport and goals. Please leave out your child\u2019s name.' : team ? 'Sport, age group, number of athletes and season.' : 'Your sport, what you want to improve, or anything I should know.';
    $('ask-guard').hidden = !youth;
    $('ask-adult').required = youth;
    if (!youth) $('ask-adult').checked = false;
  }
  function pick(k) {
    for (var i = 0; i < sel.options.length; i++) if (sel.options[i].getAttribute('data-k') === k) { sel.selectedIndex = i; sync(); return; }
  }
  sel.addEventListener('change', sync);
  try { pick(new URLSearchParams(location.search).get('interest')); } catch (e) {}
  sync();

  // Buttons on this page pick the option without reloading.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-interest]');
    if (!a) return;
    e.preventDefault();
    pick(a.getAttribute('data-interest'));
    $('ask').scrollIntoView();
    sel.focus({ preventScroll: true });
  });

  function mailLink(d) {
    var body = 'Interest: ' + d.interest + '\nName: ' + d.name + '\nAvailability: ' + d.preferred_availability + '\nGoals: ' + d.goals;
    return 'mailto:zac@athlete4lifeproject.com?subject=' + encodeURIComponent('Training inquiry: ' + d.interest) + '&body=' + encodeURIComponent(body);
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (form.botcheck.checked || btn.disabled) return;
    var d = {};
    ['access_key', 'from_name', 'interest', 'name', 'email', 'preferred_availability', 'goals'].forEach(function (k) { d[k] = form.elements[k].value.trim(); });
    d.subject = 'A4L inquiry: ' + d.interest;
    d.replyto = d.email;
    if (kind() === 'youth') d.parent_or_guardian = 'Yes, 18 or older';
    btn.disabled = true; btn.textContent = 'Sending';
    status.textContent = '';
    var ctrl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 12000);
    fetch(form.action, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(d), signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.success) throw new Error('send'); }); })
      .then(function () {
        clearTimeout(t);
        if (window.a4lStep) window.a4lStep('/funnel/inquiry-sent/' + kind());
        form.classList.add('sent');
        status.textContent = 'Got it. I\u2019ll read it and email you back. This doesn\u2019t reserve a spot or sign you up.';
        status.focus();
      })
      .catch(function () {
        clearTimeout(t);
        btn.disabled = false; btn.textContent = 'Send my inquiry';
        status.textContent = 'That didn\u2019t send. ';
        var a = document.createElement('a'); a.href = mailLink(d); a.textContent = 'Email me instead';
        status.appendChild(a); status.focus();
      });
  });
})();
