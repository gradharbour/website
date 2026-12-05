(() => {
  'use strict';
  const form = document.getElementById('fit-check-form');
  if (!form) return;
  const config = window.GH_FUNNEL || { services: [] };
  const visas = {
    IE: [['Stamp 2', 'I am studying in Ireland'], ['Stamp 1G', 'I have graduated and can work'], ['Stamp 1', 'I hold an employment permit'],
      ['Stamp 4', 'I can work without a permit'], ['EU/Irish/UK citizen', 'EU, EEA, Swiss, UK or Irish citizen'], ['Not sure', 'I am not sure']],
  };
  const steps = [...form.querySelectorAll('.gh-quiz-step')];
  const error = document.getElementById('fit-error');
  const back = document.getElementById('fit-back');
  const next = document.getElementById('fit-next');
  const progress = document.getElementById('fit-progress');
  const progressLabel = document.getElementById('fit-progress-label');
  const chips = document.getElementById('fit-role-chips');
  const card = form.closest('.gh-book-card') || form;
  const dates = ['permissionEnd', 'graduationDate'].map((name) => form.elements.namedItem(name));
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const value = (name) => form.elements.namedItem(name)?.value?.trim() ?? '';
  const checked = (name) => form.querySelector('input[name="' + name + '"]:checked')?.value ?? '';
  let step = 0;
  let sending = false;
  let advance = 0;
  const saveKey = 'gh-fit-progress-ie';
  const saved = ['visaType', 'permissionEnd', 'graduationDate', 'targetRole', 'blocker', 'name', 'email', 'phone'];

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
    for (const name of saved) answers[name] = ['visaType', 'blocker'].includes(name) ? checked(name) : value(name);
    try { localStorage.setItem(saveKey, JSON.stringify(answers)); } catch {}
  }
  function forget() { try { localStorage.removeItem(saveKey); } catch {} }
  function restore() {
    let answers;
    try { answers = JSON.parse(localStorage.getItem(saveKey) || 'null'); } catch { answers = null; }
    if (!answers || typeof answers !== 'object') return 0;
    const pick = (name) => { const input = form.querySelector('input[name="' + name + '"][value="' + CSS.escape(String(answers[name] || '')) + '"]'); if (input) input.checked = true; };
    renderVisas();
    pick('visaType');
    pick('blocker');
    for (const name of ['permissionEnd', 'graduationDate', 'targetRole', 'name', 'email', 'phone']) {
      if (typeof answers[name] === 'string' && form.elements.namedItem(name)) form.elements.namedItem(name).value = answers[name];
    }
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

  // The job titles in the datalist, shown as chips: a tap fills the field, which stays editable.
  function renderChips() {
    if (!chips) return;
    const ideas = [...document.querySelectorAll('#fit-role-ideas option')].map((option) => option.value).filter(Boolean);
    chips.replaceChildren(...ideas.map((idea) => {
      const chip = Object.assign(document.createElement('button'), { type: 'button', className: 'gh-fit-chip', textContent: idea });
      chip.addEventListener('click', () => {
        const role = form.elements.namedItem('targetRole');
        role.value = idea;
        role.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return chip;
    }));
    chips.hidden = ideas.length === 0;
  }
  function markChips() {
    const role = value('targetRole').toLowerCase();
    for (const chip of chips ? chips.children : []) chip.classList.toggle('is-picked', chip.textContent.toLowerCase() === role);
  }

  // The first problem on a step, as [message, field to fix]. The dates stay optional, but a half-typed date is not dropped silently.
  function check(index) {
    if (index === 0 && !checked('visaType')) return ['Choose the option closest to yours. "I am not sure" is fine.'];
    if (index === 1) {
      const partial = dates.find((input) => input?.validity?.badInput);
      if (partial) return ['Finish the date or clear it.', partial];
    }
    if (index === 2 && value('targetRole').length < 2) return ['Type the job title you want most. One is enough.', form.elements.namedItem('targetRole')];
    if (index === 3 && !checked('blocker')) return ['Choose the one that fits best.'];
    if (index === 4) {
      if (value('name').length < 2) return ['Enter your name.', form.elements.namedItem('name')];
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email'))) return ['Enter a valid email address.', form.elements.namedItem('email')];
      if (!form.elements.consent.checked) return ['Tick the box so we can contact you about your result.', form.elements.consent];
    }
    return null;
  }
  function problem(index) { return check(index)?.[0] || ''; }

  // One calm message above the buttons; the field it is about is marked and focused.
  function setError(message, field) {
    error.textContent = message;
    for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
    if (!field) return;
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }

  // The main button reads "Skip" on the optional dates question until a date is typed.
  function updateNext() {
    if (sending) return;
    const typed = dates.some((input) => input && (input.value || input.validity?.badInput));
    const label = step === steps.length - 1 ? 'Show my reading' : step === 1 && !typed ? 'Skip' : 'Continue';
    if (next.textContent !== label) next.textContent = label;
  }

  // On a phone the buttons can sit low on the screen: bring the top of the card back into view for the next question.
  function keepInView(box) {
    const top = box.getBoundingClientRect().top;
    const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    if (top < header || top > innerHeight * 0.75) box.scrollIntoView({ block: 'start', behavior: motion.matches ? 'smooth' : 'auto' });
  }

  function show(index, direction) {
    step = index;
    if (direction) form.dataset.dir = direction;
    steps.forEach((section, n) => { section.hidden = n !== index; });
    back.hidden = index === 0;
    progress.value = index + 1;
    progressLabel.textContent = 'Question ' + (index + 1) + ' of ' + steps.length;
    setError('');
    updateNext();
    steps[index].querySelector('h2').focus({ preventScroll: true });
    keepInView(card);
  }

  function forward() {
    const issue = check(step);
    if (issue) { setError(...issue); return; }
    count('quiz_start');
    show(step + 1, 'next');
    remember();
  }

  function months(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    return (new Date(date + 'T12:00:00Z') - Date.now()) / (30.44 * 86400000);
  }

  // Date arithmetic on the dates the person gave us, in one short line. It never says what a permission allows.
  // Both dates are optional: a skipped date gets a calm line, never a "we cannot" message.
  function timeline() {
    const left = months(value('permissionEnd'));
    const grad = months(value('graduationDate'));
    const plural = (count, unit) => count + ' ' + unit + (count === 1 ? '' : 's');
    if (left === null) {
      if (grad === null) return 'We plan it with you on the intro call.';
      const span = plural(Math.max(1, Math.round(Math.abs(grad))), 'month');
      if (grad > 0) return 'You finish in about ' + span + '. We plan around that.';
      return 'You graduated about ' + span + ' ago. We plan from today.';
    }
    if (left <= 0) return 'Your end date has passed. Please check with the official immigration service first.';
    if (left < 3) return 'About ' + plural(Math.max(1, Math.round(left * 30.44 / 7)), 'week') + ' to your end date. Tight, so we will be frank with you on the call.';
    const span = 'About ' + plural(Math.round(left), 'month') + ' to your end date.';
    if (left < 6) return span + ' Workable if you start now.';
    if (left <= 12) return span + ' Enough for a steady search.';
    return span + ' Time to be selective.';
  }

  function showResult(result) {
    const service = config.services.find((item) => item.key === result.recommendedService) || config.services[2] || { name: 'Career Launch Package' };
    document.getElementById('fit-result-timeline').textContent = timeline();
    // We only record what the person told us; we never check it or advise on it.
    document.getElementById('fit-result-permission').textContent = checked('visaType') + ', as you told us. We only record it; we do not check it or advise on it.';
    // Just the name: "See all services" sits right below for the details.
    document.getElementById('fit-result-service').replaceChildren(Object.assign(document.createElement('strong'), { textContent: service.name }));
    // Hand the details to the booking page in this tab only, never in the address bar.
    try { sessionStorage.setItem('gh-fit-lead', JSON.stringify({ name: value('name'), email: value('email'), leadId: result.leadId || '', targetRole: value('targetRole') })); } catch {}
    form.hidden = true;
    const panel = document.getElementById('fit-result');
    panel.hidden = false;
    document.getElementById('fit-result-title').focus({ preventScroll: true });
    keepInView(card);
  }

  form.addEventListener('change', remember);
  form.addEventListener('input', (event) => {
    remember();
    if (error.textContent && !sending) setError('');
    else event.target.removeAttribute?.('aria-invalid');
    updateNext();
    markChips();
  });
  // A half-typed date fires no input event, so the button label is also checked on key presses and when a field is left.
  form.addEventListener('keyup', updateNext);
  form.addEventListener('focusout', updateNext);
  // A mouse click or tap on an answer moves on after a short pause. Keyboard picks (arrow keys, Space) wait for Continue.
  form.addEventListener('click', (event) => {
    if (event.detail < 1 || !event.target.closest?.('.gh-quiz-options label')) return;
    const at = step;
    clearTimeout(advance);
    advance = setTimeout(() => { if (step === at && !sending && !check(at)) forward(); }, 260);
  });
  back.addEventListener('click', () => { clearTimeout(advance); show(Math.max(0, step - 1), 'back'); remember(); });
  document.getElementById('fit-restart')?.addEventListener('click', () => {
    clearTimeout(advance);
    forget(); form.reset(); renderVisas(); markChips(); show(0, 'back');
    document.getElementById('fit-resumed').hidden = true;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearTimeout(advance);
    if (sending) return;
    if (step < steps.length - 1) { forward(); return; }
    const issue = check(step);
    if (issue) { setError(...issue); return; }
    sending = true;
    next.disabled = true;
    next.textContent = 'Sending…';
    setError('');
    try {
      const response = await fetch('/api/fit-check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        name: value('name'), email: value('email'), phone: value('phone'), country: 'IE', visaType: checked('visaType'),
        permissionEnd: value('permissionEnd'), graduationDate: value('graduationDate'), targetRole: value('targetRole'), blocker: checked('blocker'),
        consent: form.elements.consent.checked, marketingOptIn: form.elements.marketingOptIn.checked, website: value('website'), ...tracking,
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'We could not save your answers. Please try again.');
      forget();
      count('quiz_complete');
      showResult(body);
    } catch (failure) {
      setError(failure.message === 'Failed to fetch' ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message);
    } finally {
      sending = false;
      next.disabled = false;
      updateNext();
    }
  });
  form.hidden = false;
  renderVisas();
  renderChips();
  const resumeAt = restore();
  markChips();
  if (resumeAt > 0) {
    document.getElementById('fit-resumed').hidden = false;
    show(resumeAt);
  }
})();
