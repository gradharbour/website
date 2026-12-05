(() => {
  'use strict';
  const form = document.getElementById('intro-call-form');
  if (!form) return;
  const daysBox = document.getElementById('call-days');
  const timesBox = document.getElementById('call-times');
  const error = document.getElementById('call-error');
  const zone = 'Europe/Dublin';
  let days = [];
  let chosenDay = '';
  let chosenSlot = '';
  let lead = {};
  try { lead = JSON.parse(sessionStorage.getItem('gh-fit-lead') || '{}'); } catch {}
  if (lead.name) form.elements.name.value = lead.name;
  if (lead.email) form.elements.email.value = lead.email;

  const dayLabel = (day) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(day + 'T12:00:00Z'));
  const fullLabel = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ' (Irish time)';

  function pressButton(text, pressed, action) {
    const element = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
    element.setAttribute('aria-pressed', String(pressed));
    element.addEventListener('click', action);
    return element;
  }

  // The three soonest free times, one tap each.
  function renderSoonest() {
    const box = document.getElementById('call-soonest');
    const soonest = days.flatMap((day) => day.slots).slice(0, 3);
    box.replaceChildren(...soonest.map((slot) => pressButton(fullLabel(slot.startsAt).replace(' (Irish time)', ''), slot.startsAt === chosenSlot, () => {
      chosenSlot = slot.startsAt;
      chosenDay = days.find((day) => day.slots.some((item) => item.startsAt === slot.startsAt)).date;
      render();
    })));
  }

  let showAllDays = false;
  function render() {
    renderSoonest();
    // One working week of days at a time; the rest sit behind "More dates".
    const open = days.filter((day) => day.slots.length);
    const chosenAt = open.findIndex((day) => day.date === chosenDay);
    const shown = showAllDays || chosenAt >= 5 ? open : open.slice(0, 5);
    const dayButtons = shown.map((day) =>
      pressButton(dayLabel(day.date), day.date === chosenDay, () => { chosenDay = day.date; chosenSlot = ''; render(); }));
    if (shown.length < open.length) {
      const more = Object.assign(document.createElement('button'), { type: 'button', className: 'gh-more-dates', textContent: 'More dates' });
      more.addEventListener('click', () => { showAllDays = true; render(); daysBox.children[5]?.focus(); });
      dayButtons.push(more);
    }
    daysBox.replaceChildren(...dayButtons);
    const day = days.find((item) => item.date === chosenDay);
    timesBox.replaceChildren(...(day ? day.slots.map((slot) =>
      pressButton(slot.time, slot.startsAt === chosenSlot, () => { chosenSlot = slot.startsAt; render(); timesBox.querySelector('[aria-pressed="true"]')?.focus(); })) : []));
  }

  async function load() {
    const response = await fetch('/api/intro-call/slots', { cache: 'no-store' });
    if (!response.ok) throw new Error('We could not load open times. Please try again or send a written request instead.');
    days = (await response.json()).days;
    const firstOpen = days.find((day) => day.slots.length);
    if (!firstOpen) throw new Error('There are no open times in the next two weeks. Please send a written request instead.');
    if (!days.some((day) => day.date === chosenDay && day.slots.length)) chosenDay = firstOpen.date;
    render();
  }

  // Build the calendar file in the browser. Nothing is sent anywhere.
  function icsFile(startsAt) {
    const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = new Date(startsAt);
    const end = new Date(start.getTime() + 30 * 60000);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GradHarbour//Intro call//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      'UID:' + stamp(start) + '-intro-call@gradharbour', 'DTSTAMP:' + stamp(new Date()), 'DTSTART:' + stamp(start), 'DTEND:' + stamp(end),
      'SUMMARY:GradHarbour intro call', 'DESCRIPTION:Free 30-minute intro call with GradHarbour. We will email you the call link.', 'END:VEVENT', 'END:VCALENDAR'];
    return URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar' }));
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    if (!chosenSlot) { error.textContent = 'Choose a day and a time first.'; return; }
    if (form.elements.name.value.trim().length < 2) { error.textContent = 'Enter your name.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.elements.email.value.trim())) { error.textContent = 'Enter a valid email address.'; return; }
    if (!form.elements.consent.checked) { error.textContent = 'Tick the box so we can contact you about your call.'; return; }
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    try {
      const response = await fetch('/api/intro-call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        name: form.elements.name.value.trim(), email: form.elements.email.value.trim(), note: form.elements.note.value.trim(),
        startsAt: chosenSlot, leadId: lead.email && lead.email === form.elements.email.value.trim() ? lead.leadId || '' : '',
        consent: true, website: form.elements.website.value,
      }) });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && /taken/.test(body.error || '')) {
        await load();
        throw new Error(body.error);
      }
      if (!response.ok) throw new Error(body.error || 'We could not book that time. Please try again.');
      document.getElementById('call-confirmed-time').textContent = 'Your free 30-minute intro call is on ' + fullLabel(chosenSlot) + '.';
      document.getElementById('call-ics').href = icsFile(chosenSlot);
      try { sessionStorage.removeItem('gh-fit-lead'); } catch {}
      form.hidden = true;
      document.getElementById('call-confirmed').hidden = false;
      document.getElementById('call-confirmed-title').focus();
    } catch (failure) {
      error.textContent = failure.message === 'Failed to fetch' ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
    } finally {
      submit.disabled = false;
    }
  });

  // WhatsApp fallback, only when the founders have set a number.
  const whatsapp = (window.GH_FUNNEL || {}).whatsappNumber;
  if (/^[1-9][0-9]{7,14}$/.test(whatsapp || '')) {
    const link = document.getElementById('call-whatsapp');
    const role = lead.targetRole ? ' I am looking for ' + lead.targetRole + ' roles.' : '';
    link.href = 'https://wa.me/' + whatsapp + '?text=' + encodeURIComponent('Hi GradHarbour, I would like to book an intro call.' + role);
    link.hidden = false;
  }
  fetch('/api/funnel-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'book_view' }), keepalive: true }).catch(() => {});
  form.hidden = false;
  load().catch((failure) => { error.textContent = failure.message; });
})();
