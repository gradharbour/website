// Log-in page, email steps: ask for a 6-digit code, then enter it, without reloading the page.
// Without JavaScript the same forms post to the server, which answers with pages and shows step 2 at /login#code.
(() => {
  const card = document.querySelector('[data-login-card]');
  const start = document.querySelector('[data-email-start]');
  const finish = document.querySelector('[data-email-finish]');
  if (!card || !start || !finish) return;
  card.classList.add('is-js');
  const email = start.elements.email;
  const code = finish.elements.code;
  const startError = start.querySelector('[data-login-error]');
  const finishError = finish.querySelector('[data-login-error]');
  const note = finish.querySelector('[data-code-note]');
  const resend = finish.querySelector('[data-resend]');
  const other = finish.querySelector('[data-other-email]');
  const title = card.querySelector('[data-login-title]');
  const titleText = title.textContent;
  const KEY = 'gh-login-email';
  const WAIT = 30;
  let timer = 0;
  let busy = false;

  const saved = {
    get() { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } },
    set(value) { try { if (value) sessionStorage.setItem(KEY, value); else sessionStorage.removeItem(KEY); } catch { /* Private mode: the step still works. */ } },
  };

  function say(box, message) {
    box.textContent = message || '';
    box.hidden = !message;
  }

  function setBusy(form, on) {
    busy = on;
    form.setAttribute('aria-busy', String(on));
    form.querySelector('button[type="submit"]').disabled = on;
  }

  async function post(form, data) {
    const response = await fetch(form.action, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Something went wrong. Try again, or continue with Google.');
    return body;
  }

  function countdown(seconds) {
    clearInterval(timer);
    let left = seconds;
    const tick = () => {
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? 'Send a new code (' + left + ')' : 'Send a new code';
      if (left-- <= 0) clearInterval(timer);
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function showCode(address) {
    card.classList.add('is-code');
    title.textContent = 'Check your email';
    if (address) note.textContent = 'We sent a code to ' + address + '. It works for 10 minutes.';
    resend.hidden = !address;
    if (location.hash !== '#code') history.replaceState(null, '', location.pathname + location.search + '#code');
    code.focus();
  }

  function showStart() {
    clearInterval(timer);
    card.classList.remove('is-code');
    title.textContent = titleText;
    say(finishError, '');
    code.value = '';
    history.replaceState(null, '', location.pathname + location.search);
    email.focus();
    email.select(); // "Use another email": typing replaces the old address.
  }

  async function sendCode(address) {
    await post(start, { email: address, website: start.elements.website.value });
    saved.set(address);
    showCode(address);
    countdown(WAIT);
  }

  start.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    say(startError, '');
    const address = email.value.trim();
    if (!address || !email.checkValidity()) {
      say(startError, 'Enter a valid email address.');
      email.focus();
      return;
    }
    setBusy(start, true);
    try { await sendCode(address); } catch (error) { say(startError, error.message); email.focus(); } finally { setBusy(start, false); }
  });

  finish.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    say(finishError, '');
    const digits = code.value.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(digits)) {
      say(finishError, 'Enter the 6-digit code from the email.');
      code.focus();
      return;
    }
    setBusy(finish, true);
    try {
      const body = await post(finish, { code: digits });
      saved.set('');
      location.assign(body.redirect || '/dashboard.html');
    } catch (error) {
      say(finishError, error.message);
      setBusy(finish, false);
      code.select();
    }
  });

  // Typing or pasting the sixth digit logs in. Spaces and dashes from a pasted code are dropped.
  code.addEventListener('input', () => {
    const digits = code.value.replace(/\D/g, '').slice(0, 6);
    if (digits !== code.value) code.value = digits;
    if (digits.length === 6 && !busy) {
      if (finish.requestSubmit) finish.requestSubmit(); else finish.querySelector('button[type="submit"]').click();
    }
  });

  resend.addEventListener('click', async () => {
    const address = saved.get();
    if (!address) { showStart(); return; }
    say(finishError, '');
    resend.disabled = true;
    try {
      await sendCode(address);
      note.textContent = 'We sent a new code to ' + address + '. It works for 10 minutes.';
    } catch (error) {
      say(finishError, error.message);
      countdown(0);
    }
  });

  other.addEventListener('click', (event) => {
    event.preventDefault();
    saved.set('');
    showStart();
  });

  if (location.hash === '#code') {
    const address = saved.get();
    showCode(address);
    if (address) countdown(0);
  } else {
    const address = saved.get();
    if (address && !email.value) email.value = address;
  }
})();
