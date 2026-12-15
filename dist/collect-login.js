// The one-time collect-login page (server/applydesk-connections.mjs, /collect-login). The token is read from the #fragment and the address
// bar is cleared at once, so the token is not left in the history or sent as a referrer. Nothing typed here is stored in the browser.
const byId = (id) => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
const intro = byId('collect-intro');
const form = byId('collect-form');
const error = byId('collect-error');

async function post(path, data) {
  let response;
  try {
    response = await fetch(path, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  } catch { throw new Error('We could not reach GradHarbour. Check your connection and try again.'); }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'This request could not be completed.');
  return result;
}

async function start() {
  try {
    const link = await post('/api/collect-login/check', { token });
    byId('collect-title').textContent = 'Send your ' + link.site + ' login';
    intro.textContent = 'Type the email and password you use for ' + link.site + '. They go straight into our encrypted vault.';
    form.hidden = false;
    byId('collect-email').focus();
  } catch (problem) {
    intro.textContent = problem.message;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  form.setAttribute('aria-busy', 'true');
  error.hidden = true;
  const password = byId('collect-password');
  try {
    const saved = await post('/api/collect-login', { token, loginEmail: byId('collect-email').value, password: password.value });
    password.value = '';
    form.reset();
    form.hidden = true;
    intro.hidden = true;
    const done = byId('collect-done');
    done.textContent = 'Thank you. Your ' + saved.site + ' login is saved securely. You can close this page.';
    done.hidden = false;
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
  } finally {
    submit.disabled = false;
    form.removeAttribute('aria-busy');
  }
});

start();
