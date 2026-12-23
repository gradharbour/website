(() => {
  'use strict';
  // After the in-browser CV check, offer to email the score and fix list. Only the score and the fix sentences are sent.
  const result = document.getElementById('cv-result');
  const form = document.getElementById('cv-lead-form');
  if (!result || !form) return;
  const error = document.getElementById('cv-lead-error');
  const done = document.getElementById('cv-lead-done');
  let counted = false;
  // One reference per submission, kept until the results are saved: a retry after a lost answer sends one email, not two.
  let requestId = '';
  new MutationObserver(() => {
    if (result.hidden) return;
    if (!counted) {
      counted = true;
      fetch('/api/funnel-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'cv_check' }), keepalive: true }).catch(() => {});
    }
  }).observe(result, { attributes: true, attributeFilter: ['hidden'] });

  document.getElementById('cv-reset')?.addEventListener('click', () => {
    [...form.elements].forEach((element) => { element.disabled = false; });
    done.hidden = true;
    error.textContent = '';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const name = form.elements.name.value.trim();
    const email = form.elements.email.value.trim();
    if (name.length < 2) { error.textContent = 'Enter your name.'; form.elements.name.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { error.textContent = 'Enter a valid email address.'; form.elements.email.focus(); return; }
    if (!form.elements.consent.checked) { error.textContent = 'Tick the box so we can email your results.'; return; }
    const score = Number.parseInt(document.getElementById('score-value').textContent, 10);
    const fixes = [...document.querySelectorAll('#score-fixes li')].map((item) => (item.dataset.fix || item.textContent).trim().slice(0, 200)).filter(Boolean).slice(0, 12);
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    requestId ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    try {
      // The country is not asked: the column holds only IE or UK, and IE says nothing about where the person lives.
      const response = await fetch('/api/cv-check-lead', { signal: AbortSignal.timeout(30000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        requestId, name, email, country: form.querySelector('input[name=country]:checked')?.value || 'IE', consent: true,
        marketingOptIn: form.elements.marketingOptIn.checked, score, fixes, website: form.elements.website.value,
        ...(window.ghFormExtras ? window.ghFormExtras() : {}),
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'We could not send that. Please try again.');
      try { sessionStorage.setItem('gh-fit-lead', JSON.stringify({ name, email, leadId: body.leadId || '' })); } catch {}
      [...form.elements].forEach((element) => { if (element.type !== 'hidden') element.disabled = true; });
      done.hidden = false;
      requestId = '';
    } catch (failure) {
      error.textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
      submit.disabled = false;
    }
  });
})();
