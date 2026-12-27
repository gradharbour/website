(() => {
  'use strict';
  const form = document.getElementById('intro-call-form');
  if (!form) return;
  const byId = (id) => document.getElementById(id);
  const error = byId('call-error');
  const zone = 'Europe/Dublin';
  // The time picker draws into the booking form, or into the manage section when the page opens from a private link.
  let picker = { soonest: byId('call-soonest'), days: byId('call-days'), times: byId('call-times') };
  let days = [];
  let chosenDay = '';
  let chosenSlot = '';
  // One reference per booking, kept until it is confirmed, so a retry after a lost response returns the same booking.
  let requestId = '';
  let minutes = 30;
  // What the server says we may promise about emails (crmBookingPromise in server/crm-booking.mjs).
  let promise = { confirmation: 'email', meet: false, changes: 'none' };
  let lead = {};
  try { lead = JSON.parse(sessionStorage.getItem('gh-fit-lead') || '{}'); } catch {}
  if (lead.name) form.elements.name.value = lead.name;
  if (lead.email) form.elements.email.value = lead.email;

  const dayLabel = (day) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(day + 'T12:00:00Z'));
  const fullLabel = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ' (Irish time)';
  const link = (text, href, external = false) => {
    const element = Object.assign(document.createElement('a'), { textContent: text, href });
    if (external) Object.assign(element, { target: '_blank', rel: 'noopener noreferrer' });
    return element;
  };
  const httpsUrl = (value) => { try { return new URL(value).protocol === 'https:' ? value : ''; } catch { return ''; } };

  // The call length, booking hours and email promise come from the owner's booking settings.
  function applyInfo(data) {
    if (Number.isInteger(data.durationMin)) minutes = data.durationMin;
    byId('call-minutes').textContent = String(minutes);
    if (typeof data.hours === 'string' && data.hours) byId('call-hours').textContent = data.hours;
    promise = { confirmation: data.confirmation === 'none' ? 'none' : 'email', meet: data.meet === true, changes: data.changes === 'email' ? 'email' : 'none' };
    byId('call-confirm-note').textContent = promise.confirmation === 'email' ? 'Confirmed straight away by email' : 'Your time is held as soon as you book';
  }

  function pressButton(text, pressed, action) {
    const element = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
    element.setAttribute('aria-pressed', String(pressed));
    element.addEventListener('click', action);
    return element;
  }

  // The three soonest free times, one tap each.
  function renderSoonest() {
    const soonest = days.flatMap((day) => day.slots).slice(0, 3);
    picker.soonest.replaceChildren(...soonest.map((slot) => pressButton(fullLabel(slot.startsAt).replace(' (Irish time)', ''), slot.startsAt === chosenSlot, () => {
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
      more.addEventListener('click', () => { showAllDays = true; render(); picker.days.children[5]?.focus(); });
      dayButtons.push(more);
    }
    picker.days.replaceChildren(...dayButtons);
    const day = days.find((item) => item.date === chosenDay);
    picker.times.replaceChildren(...(day ? day.slots.map((slot) =>
      pressButton(slot.time, slot.startsAt === chosenSlot, () => { chosenSlot = slot.startsAt; render(); picker.times.querySelector('[aria-pressed="true"]')?.focus(); })) : []));
  }

  function useDays(list, keep = '') {
    days = Array.isArray(list) ? list : [];
    const firstOpen = days.find((day) => day.slots.length);
    if (!days.some((day) => day.date === chosenDay && day.slots.length)) chosenDay = firstOpen?.date || '';
    if (!days.some((day) => day.slots.some((slot) => slot.startsAt === chosenSlot))) chosenSlot = keep;
    render();
    return Boolean(firstOpen);
  }

  async function load() {
    const response = await fetch('/api/intro-call/slots', { signal: AbortSignal.timeout(30000), cache: 'no-store' });
    if (!response.ok) throw new Error('We could not load open times. Please try again or send a written request instead.');
    const data = await response.json();
    applyInfo(data);
    if (data.paused) throw new Error('Online booking is paused for now. Please send a written request instead and we will find a time.');
    if (!useDays(data.days)) throw new Error('There are no open times in the next two weeks. Please send a written request instead.');
  }

  // Build the calendar file in the browser. Nothing is sent anywhere.
  function icsFile(startsAt, manage) {
    const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = new Date(startsAt);
    const end = new Date(start.getTime() + minutes * 60000);
    const about = 'Free ' + minutes + '-minute intro call with GradHarbour. '
      + (promise.meet ? 'The Google Meet link is in your confirmation email.' : 'We will email you the call link.')
      + (manage ? ' Move or cancel: ' + manage : '');
    const text = (value) => value.replace(/\\/g, '\\\\').replace(/[,;]/g, (match) => '\\' + match);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GradHarbour//Intro call//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      'UID:' + stamp(start) + '-intro-call@gradharbour', 'DTSTAMP:' + stamp(new Date()), 'DTSTART:' + stamp(start), 'DTEND:' + stamp(end),
      'SUMMARY:GradHarbour intro call', 'DESCRIPTION:' + text(about), 'END:VEVENT', 'END:VCALENDAR'];
    // Calendar files keep lines to 75 characters; longer ones carry on in lines that start with a space.
    const fold = (line) => [line.slice(0, 75), ...(line.slice(75).match(/.{1,74}/g) || []).map((part) => ' ' + part)].join('\r\n');
    return URL.createObjectURL(new Blob([lines.map(fold).join('\r\n') + '\r\n'], { type: 'text/calendar' }));
  }

  // The private move-or-cancel link, kept on this website (the server writes it with the site's main address).
  const manageHref = (value) => {
    try { const url = new URL(value, location.origin); return url.pathname === '/book-call' && url.searchParams.get('manage') ? url.pathname + url.search : ''; } catch { return ''; }
  };

  // After booking: what happens next, worded to match the emails the server will really send.
  function nextSteps(manage) {
    const box = byId('call-next');
    const first = promise.meet ? 'We are emailing your confirmation now. It has the Google Meet link.'
      : promise.confirmation === 'email' ? 'We are emailing your confirmation now. We will send the call link before the call.'
        : 'We will email you the call link before the call.';
    if (manage) box.replaceChildren(first + ' Need to move or cancel it? ', link('Use your private link', manage), '.');
    else if (promise.confirmation === 'email') box.replaceChildren(first + ' To move or cancel it, reply to that email or ', link('contact us', '/contact'), '.');
    else box.replaceChildren(first + ' To move or cancel it, ', link('contact us', '/contact'), '.');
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
    requestId ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    try {
      const response = await fetch('/api/intro-call', { signal: AbortSignal.timeout(30000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        requestId, name: form.elements.name.value.trim(), email: form.elements.email.value.trim(), note: form.elements.note.value.trim(),
        startsAt: chosenSlot, leadId: lead.email && lead.email === form.elements.email.value.trim() ? lead.leadId || '' : '',
        consent: true, website: form.elements.website.value,
        // Where the visit came from and how long the booking took (site-v3.js).
        ...(window.ghFormExtras ? window.ghFormExtras() : {}),
      }) });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && /taken/.test(body.error || '')) {
        await load();
        throw new Error(body.error);
      }
      if (!response.ok) throw new Error(body.error || 'We could not book that time. Please try again.');
      requestId = '';
      if (typeof body.confirmation === 'string') applyInfo(body);
      const manage = manageHref(body.manage);
      byId('call-confirmed-time').textContent = 'Your free ' + minutes + '-minute intro call is on ' + fullLabel(chosenSlot) + '.';
      nextSteps(manage);
      byId('call-ics').href = icsFile(chosenSlot, manage ? location.origin + manage : '');
      try { sessionStorage.removeItem('gh-fit-lead'); } catch {}
      form.hidden = true;
      byId('call-confirmed').hidden = false;
      byId('call-confirmed-title').focus();
    } catch (failure) {
      error.textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
      // A taken time shows fresh times; anything else also offers the contact page (the server's own "contact us"
      // becomes the link, so it is not said twice).
      if (!/taken/.test(failure.message)) {
        const [before, after] = error.textContent.split(/contact us/i);
        if (after !== undefined) error.replaceChildren(before, link('contact us', '/contact'), after);
        else error.append(' ', link('Contact us', '/contact'), ' if it keeps happening.');
      }
    } finally {
      submit.disabled = false;
    }
  });

  // ---------- The private link from the confirmation email: see, move or cancel one booked call ----------
  async function manageCall(token) {
    const box = byId('call-manage');
    const say = byId('call-manage-error');
    const done = byId('call-manage-done');
    const actions = byId('call-manage-actions');
    const pickerBox = byId('call-manage-picker');
    const sure = byId('call-manage-sure');
    const busy = (on) => box.querySelectorAll('button').forEach((button) => { button.disabled = on; });
    picker = { soonest: byId('manage-soonest'), days: byId('manage-days'), times: byId('manage-times') };
    form.hidden = true;
    box.hidden = false;
    byId('call-title').textContent = 'Move or cancel your intro call';
    document.title = 'Your intro call | GradHarbour';
    let call = null;

    const post = async (data) => {
      const response = await fetch('/api/intro-call/manage', { signal: AbortSignal.timeout(30000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...data }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { const problem = new Error(body.error || 'That did not work. Please try again.'); problem.status = response.status; throw problem; }
      return body;
    };

    async function show() {
      const response = await fetch('/api/intro-call/manage?token=' + encodeURIComponent(token), { signal: AbortSignal.timeout(30000), cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'We could not load your call. Please try again.');
      applyInfo(data);
      // On this page the side note is about changes, not about a new booking.
      byId('call-confirm-note').textContent = promise.changes === 'email' ? 'Every change is confirmed by email' : 'Changes show here straight away';
      call = data.call;
      const label = call.label || fullLabel(call.startsAt);
      const booked = call.status === 'booked';
      byId('call-manage-time').textContent = booked && call.canChange ? 'Your free ' + call.minutes + '-minute intro call is on ' + label + '.'
        : call.status === 'cancelled' ? 'Your call on ' + label + ' is cancelled.'
          : booked ? 'Your call on ' + label + ' has started or taken place.' : 'Your call on ' + label + ' has taken place.';
      const meet = booked ? httpsUrl(call.meetUrl) : '';
      const join = byId('call-manage-join');
      join.hidden = !meet;
      if (meet) join.href = meet;
      const note = byId('call-manage-note');
      if (call.status === 'cancelled') note.replaceChildren('Want to talk after all? ', link('Book a new time', '/book-call'), '.');
      else note.textContent = booked && call.canChange && !meet ? (promise.meet ? 'Your Google Meet link is on its way by email.'
        : promise.confirmation === 'email' ? 'We will email you the call link before the call.' : '') : '';
      note.hidden = !note.textContent;
      byId('call-manage-move').hidden = !call.canChange;
      byId('call-manage-cancel').hidden = !call.canChange;
      actions.hidden = !call.canChange && !meet;
      pickerBox.hidden = true;
      sure.hidden = true;
      useDays(data.days);
    }

    const finished = (parts) => {
      done.replaceChildren(...parts);
      done.hidden = false;
      done.focus();
    };

    byId('call-manage-move').addEventListener('click', () => {
      say.textContent = '';
      if (!days.some((day) => day.slots.length)) { say.textContent = 'There are no other open times in the next two weeks. Contact us and we will find a time.'; return; }
      chosenSlot = '';
      render();
      actions.hidden = true;
      pickerBox.hidden = false;
      picker.soonest.querySelector('button')?.focus();
    });
    byId('call-manage-back').addEventListener('click', () => { say.textContent = ''; pickerBox.hidden = true; actions.hidden = false; byId('call-manage-move').focus(); });
    byId('call-manage-save').addEventListener('click', async () => {
      say.textContent = '';
      if (!chosenSlot) { say.textContent = 'Choose a day and a time first.'; return; }
      busy(true);
      try {
        const moved = await post({ action: 'move', startsAt: chosenSlot });
        await show();
        finished(['Your call is moved to ' + (moved.label || fullLabel(moved.startsAt)) + '.' + (promise.changes === 'email' ? ' We are emailing you the new time.' : '')]);
      } catch (failure) {
        // A taken time: show the fresh times again. A call cancelled or started elsewhere: show its new state only.
        if (failure.status === 409) await show().then(() => { if (call.canChange) { actions.hidden = true; pickerBox.hidden = false; } }).catch(() => {});
        say.textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
      } finally {
        busy(false);
      }
    });
    byId('call-manage-cancel').addEventListener('click', () => {
      say.textContent = '';
      byId('call-manage-sure-text').textContent = 'Cancel your call on ' + (call.label || fullLabel(call.startsAt)) + '?';
      actions.hidden = true;
      sure.hidden = false;
      byId('call-manage-no').focus();
    });
    byId('call-manage-no').addEventListener('click', () => { sure.hidden = true; actions.hidden = false; byId('call-manage-cancel').focus(); });
    byId('call-manage-yes').addEventListener('click', async () => {
      say.textContent = '';
      busy(true);
      try {
        await post({ action: 'cancel' });
        await show();
        // The note above now offers a new booking, so this message only confirms the cancellation.
        finished(['Your call is cancelled.' + (promise.changes === 'email' ? ' We are emailing you to confirm.' : '')]);
      } catch (failure) {
        if (failure.status === 409) await show().catch(() => {});
        say.textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
      } finally {
        busy(false);
      }
    });

    try {
      await show();
    } catch (failure) {
      byId('call-manage-time').textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and reload the page.' : failure.message;
      finished(['Or ', link('book a new call', '/book-call'), '.']);
    }
  }

  const token = new URLSearchParams(location.search).get('manage');
  if (token) {
    manageCall(token);
    return;
  }

  // WhatsApp button, only when a number is set (Operations > WhatsApp): the same number as the footer and the Contact page,
  // from /api/site-info through public-settings.js.
  const chatTo = (address) => {
    const chat = byId('call-whatsapp');
    const role = lead.targetRole ? ' I am looking for ' + lead.targetRole + ' roles.' : '';
    chat.href = address + '?text=' + encodeURIComponent('Hi GradHarbour, I would like to book an intro call.' + role);
    chat.hidden = false;
  };
  Promise.resolve(window.GH_SITE_INFO).then((info) => {
    if (typeof info?.whatsappUrl === 'string' && /^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(info.whatsappUrl)) chatTo(info.whatsappUrl);
  }).catch(() => {});
  fetch('/api/funnel-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'book_view' }), keepalive: true }).catch(() => {});
  form.hidden = false;
  // No times to show: one message with a way on, at the top, in place of the empty boxes and a form nobody can send.
  const again = byId('call-again');
  const open = () => {
    again.disabled = true;
    return load().then(() => { byId('call-none').hidden = true; form.classList.remove('gh-times-off'); }, (failure) => {
      byId('call-none-text').textContent = (failure instanceof TypeError || failure.name === 'TimeoutError') ? 'We could not reach GradHarbour. Check your connection and try again.' : failure.message;
      byId('call-none').hidden = false;
      form.classList.add('gh-times-off');
    }).finally(() => { again.disabled = false; });
  };
  again.addEventListener('click', open);
  open();
})();
