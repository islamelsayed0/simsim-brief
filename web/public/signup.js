// The Simsim Brief signup form. No trackers, no third party code.
(function () {
  var form = document.getElementById('sb-form');
  var done = document.getElementById('sb-done');
  if (!form || !done) return;
  var labels = { ai_tech: 'AI and tech', business: 'Business and markets', world_us: 'World and US headlines', nyc: 'NYC local news' };
  var show = function (id, on) { document.getElementById(id).hidden = !on; };
  var busy = false;

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var email = form.email.value.trim();
    var name = form.first_name.value.trim();
    var picked = Object.keys(labels).filter(function (k) { return form[k].checked; });
    var emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
    var nameOk = name === '' || /^\p{L}[\p{L}\p{M} '.\-]{0,59}$/u.test(name);
    show('sb-email-error', !emailOk);
    show('sb-name-error', !nameOk);
    show('sb-sections-error', picked.length === 0);
    show('sb-form-error', false);
    form.email.setAttribute('aria-invalid', String(!emailOk));
    if (!emailOk) { form.email.focus(); return; }
    if (!nameOk) { form.first_name.focus(); return; }
    if (picked.length === 0) return;

    var body = { email: email, first_name: name, website: form.website.value };
    Object.keys(labels).forEach(function (k) { body[k] = form[k].checked; });
    busy = true;
    document.getElementById('sb-submit').disabled = true;
    fetch('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().then(function (j) { return { status: res.status, j: j }; }); })
      .then(function (r) {
        if (r.status === 200 && r.j.ok) {
          var names = picked.map(function (k) { return labels[k]; });
          var list = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
          document.getElementById('sb-done-title').textContent = "You're on the waitlist" + (name ? ', ' + name : '') + '.';
          document.getElementById('sb-done-text').textContent = 'Your brief will cover ' + list + '. Your first issue arrives once your spot is approved.';
          form.hidden = true;
          done.hidden = false;
          done.focus();
        } else if (r.j.code === 'bad_email') { show('sb-email-error', true); form.email.focus();
        } else if (r.j.code === 'bad_name') { show('sb-name-error', true); form.first_name.focus();
        } else if (r.j.code === 'no_sections') { show('sb-sections-error', true);
        } else { show('sb-form-error', true); }
      })
      .catch(function () { show('sb-form-error', true); })
      .then(function () { busy = false; document.getElementById('sb-submit').disabled = false; });
  });

  document.getElementById('sb-reset').addEventListener('click', function () {
    done.hidden = true;
    form.hidden = false;
    form.email.focus();
  });
})();
