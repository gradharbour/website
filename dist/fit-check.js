(() => {
  'use strict';
  const form = document.getElementById('fit-check-form');
  if (!form) return;
  const config = window.GH_FUNNEL || { services: [] };
  const visas = {
    IE: [['Stamp 2', 'I am studying in Ireland'], ['Stamp 1G', 'I have graduated and can work'], ['Stamp 1', 'I hold an employment permit'],
      ['Stamp 4', 'I can work without a permit'], ['EU/Irish/UK citizen', 'EU, Irish or UK citizen'], ['Not sure', 'I am not sure']],
    UK: [['Student visa (UK)', 'I am studying in the UK'], ['Graduate Route', 'I have graduated and can work'], ['Skilled Worker', 'An employer sponsors me'],
      ['EU/Irish/UK citizen', 'UK or Irish citizen, or settled'], ['Not sure', 'I am not sure']],
  };
  const steps = [...form.querySelectorAll('.gh-quiz-step')];
  const error = document.getElementById('fit-error');
  const back = document.getElementById('fit-back');
  const next = document.getElementById('fit-next');
  const progress = document.getElementById('fit-progress');
  const progressLabel = document.getElementById('fit-progress-label');
  const value = (name) => form.elements.namedItem(name)?.value?.trim() ?? '';
  const checked = (name) => form.querySelector('input[name="' + name + '"]:checked')?.value ?? '';
  let step = 0;
  const saveKey = 'gh-fit-progress';
  const saved = ['country', 'visaType', 'permissionEnd', 'graduationDate', 'targetRole', 'blocker', 'name', 'email', 'phone'];

  // Anonymous step counts for the founders. No answers or contact details are sent.
  const counted = new Set();
  function count(event) {
    // Once per browser tab, so a reload or a resumed visit is not counted twice.
    try { if (sessionStorage.getItem('gh-counted-' + event)) return; sessionStorage.setItem('gh-counted-' + event, '1'); } catch {}
    if (counted.has(event)) return;
    counted.add(event);
    fetch('/api/funnel-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event }), keepalive: true }).catch(() => {});
  }

  // Keep answers on this device only, so a returning visitor can carry on where they stopped.
  function remember() {
    const answers = { step };
    for (const name of saved) answers[name] = ['country', 'visaType', 'blocker'].includes(name) ? checked(name) : value(name);
    answers.datesUnknown = form.elements.datesUnknown.checked;
    try { localStorage.setItem(saveKey, JSON.stringify(answers)); } catch {}
  }
  function forget() { try { localStorage.removeItem(saveKey); } catch {} }
  function restore() {
    let answers;
    try { answers = JSON.parse(localStorage.getItem(saveKey) || 'null'); } catch { answers = null; }
    if (!answers || typeof answers !== 'object') return 0;
    const pick = (name) => { const input = form.querySelector('input[name="' + name + '"][value="' + CSS.escape(String(answers[name] || '')) + '"]'); if (input) input.checked = true; };
    pick('country');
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
    return reached;
  }

  // Keep campaign details from the first page of the visit.
  const query = new URLSearchParams(location.search);
  let tracking = {};
  try { tracking = JSON.parse(sessionStorage.getItem('gh-tracking') || '{}'); } catch {}
  if (query.get('utm_source') || !tracking.landingPage) {
    tracking = { utmSource: query.get('utm_source') || '', utmMedium: query.get('utm_medium') || '', utmCampaign: query.get('utm_campaign') || '',
      landingPage: (location.pathname + location.search).slice(0, 300) };
    try { sessionStorage.setItem('gh-tracking', JSON.stringify(tracking)); } catch {}
  }

  function renderVisas() {
    const box = document.getElementById('fit-visa-options');
    const previous = checked('visaType');
    box.replaceChildren(...(visas[checked('country')] || []).map(([option, hint]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'visaType', value: option, checked: option === previous });
      const text = document.createElement('span');
      text.append(option === 'EU/Irish/UK citizen' ? 'Citizen or settled' : option === 'Not sure' ? 'I am not sure' : option);
      text.append(Object.assign(document.createElement('small'), { textContent: hint }));
      label.append(input, text);
      return label;
    }));
  }

  function problem(index) {
    if (index === 0 && !checked('country')) return 'Choose Ireland or the UK to continue.';
    if (index === 1 && !checked('visaType')) return 'Choose the option closest to yours. "I am not sure" is fine.';
    if (index === 2 && !value('permissionEnd') && !value('graduationDate') && !form.elements.datesUnknown.checked) {
      return 'Give at least one date, or tick the box if you do not know them yet.';
    }
    if (index === 3 && value('targetRole').length < 2) return 'Type the job title you want most. One is enough.';
    if (index === 4 && !checked('blocker')) return 'Choose the one that fits best.';
    if (index === 5) {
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
    progress.value = index + 1;
    progressLabel.textContent = 'Question ' + (index + 1) + ' of ' + steps.length;
    error.textContent = '';
    steps[index].querySelector('h2').focus();
  }

  function months(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    return (new Date(date + 'T12:00:00Z') - Date.now()) / (30.44 * 86400000);
  }

  // Date arithmetic on the dates the person gave us. It never says what a permission allows.
  function timeline() {
    const left = months(value('permissionEnd'));
    const grad = months(value('graduationDate'));
    if (left === null) {
      if (grad !== null && grad > 0) return 'You finish your course in about ' + Math.max(1, Math.round(grad)) + ' months. You did not give a permission end date, so bring it to the intro call and we will plan around it.';
      return 'You did not give a permission end date, so we cannot read your timeline yet. Bring it to the intro call and we will plan around it.';
    }
    if (left <= 0) return 'The end date you gave has already passed. Please check your position with the official immigration service before anything else.';
    if (left < 3) return 'You told us your permission ends in about ' + Math.max(1, Math.round(left * 30.44 / 7)) + ' weeks. That is very tight for a job search. On the call we will tell you plainly whether starting now makes sense.';
    const rounded = Math.round(left);
    if (left < 6) return 'You told us your permission ends in about ' + rounded + ' months. That is workable, but applications need to start soon and keep going every week.';
    if (left <= 12) return 'You told us your permission ends in about ' + rounded + ' months. That is enough time for a steady, focused search if it starts now.';
    return 'You told us your permission ends in about ' + rounded + ' months. Time is on your side, so you can be selective about the roles you target.';
  }

  function showResult(result) {
    const service = config.services.find((item) => item.key === result.recommendedService) || config.services[2] || { name: 'Career Launch Package', summary: '' };
    document.getElementById('fit-result-timeline').textContent = timeline();
    document.getElementById('fit-result-permission').textContent = checked('visaType') + ' in ' + (checked('country') === 'IE' ? 'Ireland' : 'the UK')
      + '. We have recorded this as you told it to us. We do not check it or advise on it.';
    document.getElementById('fit-result-service').textContent = service.name + '. ' + service.summary;
    // Hand the details to the booking page in this tab only, never in the address bar.
    try { sessionStorage.setItem('gh-fit-lead', JSON.stringify({ name: value('name'), email: value('email'), leadId: result.leadId || '', targetRole: value('targetRole') })); } catch {}
    form.hidden = true;
    const panel = document.getElementById('fit-result');
    panel.hidden = false;
    document.getElementById('fit-result-title').focus();
  }

  form.addEventListener('change', (event) => { if (event.target.name === 'country') renderVisas(); remember(); });
  form.addEventListener('input', remember);
  back.addEventListener('click', () => { show(Math.max(0, step - 1)); remember(); });
  document.getElementById('fit-restart')?.addEventListener('click', () => { forget(); form.reset(); renderVisas(); show(0); document.getElementById('fit-resumed').hidden = true; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const issue = problem(step);
    if (issue) { error.textContent = issue; return; }
    if (step < steps.length - 1) { count('quiz_start'); show(step + 1); remember(); return; }
    next.disabled = true;
    error.textContent = '';
    try {
      const response = await fetch('/api/fit-check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        name: value('name'), email: value('email'), phone: value('phone'), country: checked('country'), visaType: checked('visaType'),
        permissionEnd: value('permissionEnd'), graduationDate: value('graduationDate'), targetRole: value('targetRole'), blocker: checked('blocker'),
        consent: form.elements.consent.checked, marketingOptIn: form.elements.marketingOptIn.checked, website: value('website'), ...tracking,
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'We could not save your answers. Please try again.');
      forget();
      count('quiz_complete');
      showResult(body);
    } catch (failure) {
      error.textContent = failure.message === 'Failed to fetch' ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
    } finally {
      next.disabled = false;
    }
  });
  form.hidden = false;
  const resumeAt = restore();
  if (resumeAt > 0) {
    document.getElementById('fit-resumed').hidden = false;
    show(resumeAt);
  }
})();
