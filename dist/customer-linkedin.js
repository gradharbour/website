import { api, byId, node, tell } from './portal-shared.js';

// The person's LinkedIn profile link: the card in Profile, and a line under "CV and LinkedIn work" in My services.
// The team sees the same link in Operations. An empty link removes it.
const form = byId('linkedin-form');
const state = byId('linkedin-state');
const feedback = byId('linkedin-feedback');
const servicesLine = byId('services-linkedin');

function profileLink(url, text) {
  const link = node('a', text, 'd-link');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function show(linkedin) {
  if (!form) return;
  form.elements.url.value = linkedin.url || '';
  const who = linkedin.by === 'team' ? 'Added by the GradHarbour team' : linkedin.updatedAt ? 'Saved' : 'From your application form';
  if (linkedin.url) {
    state.replaceChildren(profileLink(linkedin.url, linkedin.url.replace(/^https:\/\/www\./, '')),
      node('span', ' · ' + who + (linkedin.updatedAt ? ' ' + new Date(linkedin.updatedAt).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' }) : '')));
  } else {
    state.textContent = 'Add your profile link so the team can review it and use it with your applications.';
  }
  if (servicesLine) {
    servicesLine.hidden = false;
    servicesLine.replaceChildren(...(linkedin.url ? [node('span', 'Your LinkedIn: '), profileLink(linkedin.url, 'Open profile')]
      : [node('span', 'No LinkedIn link yet. '), Object.assign(node('a', 'Add it in Profile', 'd-link'), { href: '#profile' })]));
  }
}

async function load() {
  try { show((await api('/api/linkedin')).linkedin); } catch { /* A new account has no record yet: the card stays as it is. */ }
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = form.querySelector('button[type="submit"]');
  save.disabled = true;
  try {
    const { linkedin } = await api('/api/linkedin', { method: 'PUT', data: { url: form.elements.url.value.trim() } });
    show(linkedin);
    tell(feedback, linkedin.url ? 'LinkedIn link saved. The team can see it now.' : 'LinkedIn link removed.');
  } catch (error) {
    tell(feedback, error.message, true);
    form.elements.url.focus();
  } finally { save.disabled = false; }
});

load();
