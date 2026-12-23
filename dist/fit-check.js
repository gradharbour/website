(() => {
  'use strict';
  const form = document.getElementById('fit-check-form');
  if (!form) return;
  const config = window.GH_FUNNEL || { services: [] };
  const visas = {
    IE: [['Stamp 2', 'I am studying in Ireland'], ['Stamp 1G', 'I have graduated and can work'], ['Stamp 1', 'I hold an employment permit'],
      ['Stamp 4', 'I can work without a permit'], ['EU/Irish/UK citizen', 'EU, EEA, Swiss, UK or Irish citizen'],
      ['I live outside Ireland', 'I live in another country'], ['Not sure', 'I am not sure']],
  };
  const steps = [...form.querySelectorAll('.gh-quiz-step')];
  const error = document.getElementById('fit-error');
  const back = document.getElementById('fit-back');
  const next = document.getElementById('fit-next');
  const progress = document.getElementById('fit-progress');
  const progressLabel = document.getElementById('fit-progress-label');
  const value = (name) => form.elements.namedItem(name)?.value?.trim() ?? '';
  const checked = (name) => form.querySelector('input[name="' + name + '"]:checked')?.value ?? '';
  // EU, EEA, Swiss, UK and Irish citizens have no permission dates, and people outside Ireland have no Irish permission, so both skip
  // the dates question.
  const citizen = () => checked('visaType') === 'EU/Irish/UK citizen';
  const outside = () => checked('visaType') === 'I live outside Ireland';
  const noDates = () => citizen() || outside();
  const skipped = (index) => index === 1 && noDates();
  const total = () => steps.length - (noDates() ? 1 : 0);
  let step = 0;
  // One reference per submission, kept until the answers are saved, so a retry after a lost response does not make a
  // second lead (the server returns the saved result).
  let requestId = '';
  const saveKey = 'gh-fit-progress-ie';
  const saved = ['visaType', 'permissionEnd', 'graduationDate', 'targetRole', 'blocker', 'name', 'email', 'phone'];
  const sensitive = ['visaType', 'permissionEnd', 'name', 'email', 'phone'];

  // Anonymous step counts for the founders. No answers or contact details are sent.
  const counted = new Set();
  function count(event) {
    // Once per browser tab, so a reload or a resumed visit is not counted twice.
    try { if (sessionStorage.getItem('gh-counted-' + event)) return; sessionStorage.setItem('gh-counted-' + event, '1'); } catch {}
    if (counted.has(event)) return;
    counted.add(event);
    fetch('/api/funnel-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event }), keepalive: true }).catch(() => {});
  }

  // Keep answers on this device only, so a returning visitor can carry on where they stopped. Contact and immigration
  // details (name, email, phone, visa status, permission end date) never go in localStorage: they stay in this tab's
  // sessionStorage and are gone when the tab closes (Akshay's QA round 2, 10 Dec 2026). "Clear my answers" removes both.
  function remember() {
    const kept = { step }, tab = {};
    for (const name of saved) (sensitive.includes(name) ? tab : kept)[name] = ['visaType', 'blocker'].includes(name) ? checked(name) : value(name);
    kept.datesUnknown = form.elements.datesUnknown.checked;
    try { localStorage.setItem(saveKey, JSON.stringify(kept)); } catch {}
    try { sessionStorage.setItem(saveKey, JSON.stringify(tab)); } catch {}
    draftNote(true);
  }
  function forget() {
    try { localStorage.removeItem(saveKey); } catch {}
    try { sessionStorage.removeItem(saveKey); } catch {}
    draftNote(false);
  }
  // While answers are kept in this browser, say so and offer "Clear my answers".
  function draftNote(on) {
    const note = document.getElementById('fit-resumed');
    if (note) note.hidden = !on;
  }
  function readDraft(store) {
    try { const value = JSON.parse(store.getItem(saveKey) || 'null'); return value && typeof value === 'object' ? value : null; } catch { return null; }
  }
  function restore() {
    let kept = null, tab = null;
    try { kept = readDraft(localStorage); } catch {}
    try { tab = readDraft(sessionStorage); } catch {}
    // Drafts saved before 10 Dec 2026 held contact and visa answers in localStorage: drop them from there now.
    if (kept && sensitive.some((name) => name in kept)) {
      for (const name of sensitive) delete kept[name];
      try { localStorage.setItem(saveKey, JSON.stringify(kept)); } catch {}
    }
    if (!kept && !tab) return 0;
    draftNote(true);
    const answers = { ...(kept || {}), ...(tab || {}) };
    const pick = (name) => { const input = form.querySelector('input[name="' + name + '"][value="' + CSS.escape(String(answers[name] || '')) + '"]'); if (input) input.checked = true; };
    renderVisas();
    pick('visaType');
    pick('blocker');
    for (const name of ['permissionEnd', 'graduationDate', 'targetRole', 'name', 'email', 'phone']) {
      if (typeof answers[name] === 'string' && form.elements.namedItem(name)) form.elements.namedItem(name).value = answers[name];
    }
    form.elements.datesUnknown.checked = answers.datesUnknown === true;
    const resume = Number.isSafeInteger(answers.step) ? Math.min(Math.max(answers.step, 0), steps.length - 1) : 0;
    let reached = 0;
    while (reached < resume && !problem(reached)) reached++;
    return skipped(reached) ? reached + 1 : reached;
  }

  function renderVisas() {
    const box = document.getElementById('fit-visa-options');
    const previous = checked('visaType');
    box.replaceChildren(...visas.IE.map(([option, hint]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'visaType', value: option, checked: option === previous });
      const text = document.createElement('span');
      text.append(option === 'EU/Irish/UK citizen' ? 'Citizen or settled' : option === 'Not sure' ? 'I am not sure' : option);
      if (option !== 'Not sure') text.append(Object.assign(document.createElement('small'), { textContent: hint }));
      label.append(input, text);
      return label;
    }));
  }

  function problem(index) {
    if (index === 0 && !checked('visaType')) return 'Choose the option closest to yours. "I am not sure" is fine.';
    if (index === 1 && !noDates() && !value('permissionEnd') && !value('graduationDate') && !form.elements.datesUnknown.checked) {
      return 'Give at least one date, or tick the box if you do not know them yet.';
    }
    if (index === 2 && value('targetRole').length < 2) return 'Type the job title you want most. One is enough.';
    if (index === 3 && !checked('blocker')) return 'Choose the one that fits best.';
    if (index === 4) {
      if (value('name').length < 2) return 'Enter your name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email'))) return 'Enter a valid email address.';
      if (!form.elements.consent.checked) return 'Tick the box so we can contact you about your result.';
    }
    return '';
  }

  function show(index) {
    step = index;
    steps.forEach((section, n) => { section.hidden = n !== index; });
    back.hidden = index === 0;
    next.textContent = index === steps.length - 1 ? 'Show my reading' : 'Continue';
    mark();
    error.textContent = '';
    steps[index].querySelector('h2').focus();
  }

  function mark() {
    const position = step + 1 - (noDates() && step > 1 ? 1 : 0);
    progress.max = total();
    progress.value = position;
    progressLabel.textContent = 'Question ' + position + ' of ' + total();
  }

  function months(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    return (new Date(date + 'T12:00:00Z') - Date.now()) / (30.44 * 86400000);
  }

  // The dates the person gave us, read back plainly (audit item 23). It never says what a date means for their search or
  // their permission: the result panel links to the official immigration service for that.
  function timeline() {
    if (citizen()) return 'You told us you are an EU, EEA, Swiss, UK or Irish citizen.';
    if (outside()) return 'We did not ask you for dates, because you live outside Ireland.';
    const end = value('permissionEnd');
    const left = months(end);
    const grad = months(value('graduationDate'));
    const count = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
    const finish = grad !== null && grad > 0 ? ' You told us you finish your course in about ' + count(Math.max(1, Math.round(grad)), 'month') + '.' : '';
    if (left === null) return 'You did not give a permission end date.' + finish;
    const date = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(end + 'T12:00:00Z'));
    if (left <= 0) return 'The end date you gave is ' + date + ', which has passed.' + finish;
    const away = left < 2 ? count(Math.max(1, Math.round(left * 30.44 / 7)), 'week') : count(Math.round(left), 'month');
    return 'The end date you gave is ' + date + ', about ' + away + ' from today.' + finish;
  }

  function showResult(result) {
    const service = config.services.find((item) => item.key === result.recommendedService) || config.services[2] || { name: 'Career Launch Package', summary: '' };
    document.getElementById('fit-result-timeline').textContent = timeline();
    document.getElementById('fit-result-permission').textContent = (outside() ? 'You live outside Ireland' : checked('visaType') + ' in Ireland')
      + '. We have recorded this as you told it to us. We do not check it or advise on it.'
      + (outside() ? ' On the intro call, tell us which countries you want to work in: our team searches there.' : '');
    // The Irish immigration service is the wrong place to look for someone who lives elsewhere.
    if (outside()) document.getElementById('fit-result-note').textContent = 'General information, not immigration advice. Check your own permission with the official immigration service of the country you want to work in.';
    document.getElementById('fit-result-service').textContent = service.name + '. ' + service.summary;
    // Hand the details to the booking page in this tab only, never in the address bar.
    try { sessionStorage.setItem('gh-fit-lead', JSON.stringify({ name: value('name'), email: value('email'), leadId: result.leadId || '', targetRole: value('targetRole') })); } catch {}
    form.hidden = true;
    const panel = document.getElementById('fit-result');
    panel.hidden = false;
    document.getElementById('fit-result-title').focus();
  }

  form.addEventListener('change', (event) => { if (event.target.name === 'visaType') mark(); remember(); });
  form.addEventListener('input', remember);
  back.addEventListener('click', () => { const to = Math.max(0, step - 1); show(skipped(to) ? to - 1 : to); remember(); });
  document.getElementById('fit-restart')?.addEventListener('click', () => { forget(); requestId = ''; form.reset(); renderVisas(); show(0); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const issue = problem(step);
    if (issue) { error.textContent = issue; return; }
    if (step < steps.length - 1) { count('quiz_start'); show(skipped(step + 1) ? step + 2 : step + 1); remember(); return; }
    next.disabled = true;
    error.textContent = '';
    requestId ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    try {
      const response = await fetch('/api/fit-check', { signal: AbortSignal.timeout(30000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        requestId, name: value('name'), email: value('email'), phone: value('phone'), country: 'IE', visaType: checked('visaType'),
        permissionEnd: noDates() ? '' : value('permissionEnd'), graduationDate: noDates() ? '' : value('graduationDate'),
        targetRole: value('targetRole'), blocker: checked('blocker'),
        consent: form.elements.consent.checked, marketingOptIn: form.elements.marketingOptIn.checked, website: value('website'),
        // Where the visit came from and how long the form took (site-v3.js).
        ...(window.ghFormExtras ? window.ghFormExtras() : {}),
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'We could not save your answers. Please try again.');
      requestId = '';
      forget();
      count('quiz_complete');
      showResult(body);
    } catch (failure) {
      error.textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
    } finally {
      next.disabled = false;
    }
  });
  form.hidden = false;
  renderVisas();
  const resumeAt = restore();
  if (resumeAt > 0) show(resumeAt);
})();
