// Log-in page: Log in, Create account, Forgot password and the 6-digit code step, without reloading the page.
// The switch slides between Log in and Create account. Each step slides in from the side it comes from while the card
// eases to its new height, and a wrong password or code shakes the card. With reduced motion nothing moves.
// Without JavaScript the same forms post to the server, and #create, #forgot and #code open those steps.
(() => {
  const card = document.querySelector('[data-login-card]');
  const views = card && card.querySelector('[data-login-views]');
  if (!views) return; // Google only: email accounts are not set up, or this is the team log-in.
  const panels = {};
  for (const form of views.querySelectorAll('[data-login-panel]')) panels[form.dataset.loginPanel] = form;
  const wave = card.querySelector('.harbour-auth-wave');
  const formSide = card.querySelector('.harbour-auth-form');
  let transition = [];
  const switcher = card.querySelector('[data-login-switch]');
  const tabs = [...switcher.querySelectorAll('[data-login-go]')];
  const title = card.querySelector('[data-login-title]');
  const code = panels.code.elements.code;
  const note = panels.code.querySelector('[data-code-note]');
  const resend = panels.code.querySelector('[data-resend]');
  const other = panels.code.querySelector('[data-other-email]');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const TITLES = { 'sign-in': 'Welcome back', create: 'Create your account', forgot: 'Reset your password', code: 'Check your email' };
  const STEP = { 'sign-in': 0, create: 1, forgot: 1, code: 2 };
  const RULE = 'Use at least 8 characters, with a letter and a number.';
  const EASE = 'cubic-bezier(.2, .8, .2, 1)';
  const WAIT = 30;
  let view = null;
  let pending = null; // the Create account or Forgot password form whose code is on its way
  let timer = 0;
  let busy = false;

  const passwordOk = (value) => value.length >= 8 && value.length <= 200 && /\p{L}/u.test(value) && /\d/.test(value);
  const emailOk = (input) => input.value.trim() !== '' && input.checkValidity();
  const fields = (form) => [...form.querySelectorAll('input:not([tabindex="-1"])')];

  // Moves to another step: the new step slides in from the side it comes from and the card eases to its new height.
  function show(next, { focus = true } = {}) {
    if (!panels[next]) next = 'sign-in';
    const from = view;
    const crosses = (from === 'sign-in' && next === 'create') || (from === 'create' && next === 'sign-in');
    for (const animation of transition) animation.cancel();
    transition = [];
    const apply = () => {
      view = next;
      card.dataset.loginView = next;
      for (const [name, form] of Object.entries(panels)) form.classList.toggle('is-on', name === next);
      for (const tab of tabs) {
        const on = tab.dataset.loginGo === next;
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
      }
      title.textContent = TITLES[next];
    };
    if (from === null || from === next || still.matches) apply();
    else if (crosses && wave && formSide && matchMedia('(min-width: 760px)').matches) liquid(apply, next === 'create', panels[next]);
    else glide(apply, STEP[next] >= STEP[from] ? 1 : -1, panels[next]);
    const hash = next === 'sign-in' ? '' : '#' + next;
    if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
    if (focus) (fields(panels[next]).find((input) => !input.value) || fields(panels[next])[0]).focus();
  }

  function liquid(apply, creating, panel) {
    apply();
    const start = creating ? '0%' : '100%';
    const end = creating ? '100%' : '0%';
    transition.push(wave.animate([
      { opacity: 1, clipPath: 'ellipse(1% 68% at ' + start + ' 38%)' },
      { opacity: 1, clipPath: 'ellipse(83% 112% at 50% 48%)', offset: .47 },
      { opacity: 1, clipPath: 'ellipse(1% 74% at ' + end + ' 61%)', offset: .85 },
      { opacity: 0, clipPath: 'ellipse(0% 74% at ' + end + ' 61%)' },
    ], { duration: 720, easing: 'ease-in-out' }));
    const firstField = panel.querySelector('input:not([tabindex="-1"])');
    // Keep the focused control visible from the first rendered frame of the incoming form.
    transition.push(formSide.animate([{ opacity: .8 }, { opacity: 1 }], { duration: 320, easing: EASE }));
    const parts = [title, ...Array.from(panel.children).filter((node) =>
      !node.hidden && !node.classList.contains('signup-trap') && !node.contains(firstField))];
    for (const [index, node] of parts.entries()) {
      transition.push(node.animate([{ opacity: .25, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
        delay: 160 + Math.min(index, 6) * 42, duration: 260, easing: EASE, fill: 'backwards',
      }));
    }
  }

  function glide(apply, direction, panel) {
    const before = card.offsetHeight;
    apply();
    const after = card.offsetHeight;
    if (Math.abs(after - before) > 1) {
      card.animate([{ height: before + 'px', overflow: 'hidden' }, { height: after + 'px', overflow: 'hidden' }], { duration: 380, easing: EASE });
    }
    panel.animate([{ opacity: 0, transform: `translateX(${direction * 28}px)` }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EASE });
    title.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'ease-out' });
  }

  // Carries the email typed so far to the next form, so nobody types it twice.
  function carry(from, to) {
    const source = panels[from] && panels[from].elements.email;
    const target = panels[to] && panels[to].elements.email;
    if (source && target && source.value.trim() && !target.value) target.value = source.value.trim();
  }

  function say(form, message, field) {
    const box = form.querySelector('[data-login-error]');
    box.textContent = message || '';
    box.hidden = !message;
    for (const input of fields(form)) input.removeAttribute('aria-invalid');
    if (field) field.setAttribute('aria-invalid', 'true');
  }

  function refuse(form, message, field) {
    say(form, message, field);
    if (field) field.focus();
  }

  // Create account with an email that already has an account: the message gets the ways in, Log in and Reset password,
  // both with the email already filled in. Someone who joined with Google uses the Google button above.
  function taken(form, message) {
    say(form, message, form.elements.email);
    const email = form.elements.email.value.trim();
    for (const step of ['sign-in', 'forgot']) panels[step].elements.email.value = email;
    const box = form.querySelector('[data-login-error]');
    const ways = document.createElement('span');
    ways.className = 'gh-login-ways';
    for (const [step, text] of [['sign-in', 'Log in'], ['forgot', 'Reset password']]) {
      const link = document.createElement('a');
      link.className = 'gh-login-link';
      link.href = '#' + step;
      link.dataset.loginGo = step;
      link.textContent = text;
      ways.append(link);
    }
    box.append(ways);
  }

  // A wrong password or code: the card shakes, the field turns red and is selected, so typing replaces it.
  function wrong(form, message, field) {
    refuse(form, message, field);
    field.select();
    if (!still.matches) {
      card.animate([
        { transform: 'none' }, { transform: 'translateX(-10px)' }, { transform: 'translateX(9px)' }, { transform: 'translateX(-7px)' },
        { transform: 'translateX(5px)' }, { transform: 'translateX(-2px)' }, { transform: 'none' },
      ], { duration: 480, easing: 'ease-in-out' });
    }
  }

  function setBusy(form, on) {
    busy = on;
    form.setAttribute('aria-busy', String(on));
    form.querySelector('button[type="submit"]').disabled = on;
  }

  async function post(form, data) {
    let response;
    try {
      response = await fetch(form.action, {
        method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(data),
      });
    } catch {
      throw Object.assign(new Error('We could not reach GradHarbour. Check your connection and try again.'), { status: 0 });
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || 'Something went wrong. Try again, or continue with Google.'), { status: response.status, taken: body.taken });
    return body;
  }

  // Passwords go back to dots before the page moves on, so the browser can offer to save them.
  function conceal(form) {
    for (const button of form.querySelectorAll('[data-reveal]')) {
      button.parentElement.querySelector('input').type = 'password';
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', 'Show password');
    }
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

  // Emails a code for the Create account or Forgot password form, then opens the code step.
  async function sendCode(form, again) {
    const data = Object.fromEntries(new FormData(form));
    data.email = String(data.email || '').trim();
    const body = await post(form, data);
    pending = form;
    note.textContent = 'We sent ' + (again ? 'a new' : 'a 6-digit') + ' code to ' + (body.email || data.email) + '. It works for 10 minutes.';
    resend.hidden = false;
    say(panels.code, '');
    if (!again) code.value = '';
    conceal(form);
    show('code');
    countdown(WAIT);
  }

  panels['sign-in'].addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy) return;
    const { email, password } = form.elements;
    say(form, '');
    if (!emailOk(email)) { refuse(form, 'Enter a valid email address.', email); return; }
    if (!password.value) { refuse(form, 'Enter your password.', password); return; }
    setBusy(form, true);
    try {
      const body = await post(form, { email: email.value.trim(), password: password.value });
      conceal(form);
      location.assign(body.redirect || '/dashboard');
    } catch (error) {
      setBusy(form, false);
      if (error.status === 401 || error.status === 429) wrong(form, error.message, password);
      else refuse(form, error.message, error.status === 422 ? email : null);
    }
  });

  for (const form of [panels.create, panels.forgot]) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const { name, email, password } = form.elements;
      say(form, '');
      if (name && !name.value.trim()) { refuse(form, 'Enter your name.', name); return; }
      if (!emailOk(email)) { refuse(form, 'Enter a valid email address.', email); return; }
      if (!passwordOk(password.value)) { refuse(form, password.value.length > 200 ? 'Use a shorter password (200 characters at most).' : RULE, password); return; }
      setBusy(form, true);
      try { await sendCode(form, false); } catch (error) {
        if (error.taken) taken(form, error.message); else refuse(form, error.message, null);
      } finally { setBusy(form, false); }
    });
  }

  panels.code.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy) return;
    say(form, '');
    const digits = code.value.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(digits)) { refuse(form, 'Enter the 6-digit code from the email.', code); return; }
    setBusy(form, true);
    try {
      const body = await post(form, { code: digits });
      location.assign(body.redirect || '/dashboard');
    } catch (error) {
      setBusy(form, false);
      if (error.status === 400 || error.status === 429) wrong(form, error.message, code);
      else refuse(form, error.message, null);
    }
  });

  // Typing or pasting the sixth digit confirms. Spaces and dashes from a pasted code are dropped.
  code.addEventListener('input', () => {
    const digits = code.value.replace(/\D/g, '').slice(0, 6);
    if (digits !== code.value) code.value = digits;
    if (digits.length === 6 && !busy) {
      if (panels.code.requestSubmit) panels.code.requestSubmit(); else panels.code.querySelector('button[type="submit"]').click();
    }
  });

  resend.addEventListener('click', async () => {
    if (!pending) { show('create'); return; }
    say(panels.code, '');
    resend.disabled = true;
    busy = true;
    try { await sendCode(pending, true); } catch (error) { say(panels.code, error.message); countdown(0); } finally { busy = false; }
  });

  other.addEventListener('click', (event) => {
    event.preventDefault();
    const back = pending === panels.forgot ? 'forgot' : 'create';
    pending = null;
    clearInterval(timer);
    resend.hidden = true;
    code.value = '';
    show(back, { focus: false });
    const email = panels[back].elements.email;
    email.focus();
    email.select(); // typing replaces the old address
  });

  // The switch and the links between steps (Forgot password?, Back to log in).
  card.addEventListener('click', (event) => {
    const link = event.target.closest('[data-login-go]');
    if (!link) return;
    event.preventDefault();
    carry(view, link.dataset.loginGo);
    show(link.dataset.loginGo, { focus: !tabs.includes(link) });
  });

  // The switch works as tabs: arrow keys, Home and End move between Log in and Create account.
  switcher.setAttribute('role', 'tablist');
  switcher.setAttribute('aria-label', 'Log in or create an account');
  for (const tab of tabs) {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[tab.dataset.loginGo].id);
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      const next = tabs[(to + tabs.length) % tabs.length];
      carry(view, next.dataset.loginGo);
      show(next.dataset.loginGo, { focus: false });
      next.focus();
    });
  }

  // Show or hide a password. The button keeps focus, so a keyboard user can toggle it again.
  for (const button of card.querySelectorAll('[data-reveal]')) {
    const input = button.parentElement.querySelector('input');
    button.hidden = false;
    button.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(reveal));
      button.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    });
  }

  // The password rule ticks itself once it is met. It never asks for more.
  for (const input of card.querySelectorAll('input[autocomplete="new-password"]')) {
    const rule = document.getElementById(input.getAttribute('aria-describedby'));
    const check = () => rule.classList.toggle('is-met', passwordOk(input.value));
    input.addEventListener('input', check);
    check();
  }

  // Typing in a field marked wrong clears the mark and its message, so a fixed password does not stay under a red line.
  card.addEventListener('input', (event) => {
    if (!event.target.getAttribute || !event.target.getAttribute('aria-invalid')) return;
    event.target.removeAttribute('aria-invalid');
    const box = event.target.form && event.target.form.querySelector('[data-login-error]');
    if (box) box.hidden = true;
  });

  card.classList.add('is-js');
  const first = location.hash.slice(1);
  show(panels[first] ? first : 'sign-in', { focus: first === 'code' });
  window.addEventListener('hashchange', () => {
    const next = location.hash.slice(1) || 'sign-in';
    if (panels[next] && next !== view) show(next);
  });
})();
