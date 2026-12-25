// Operations > Team > Keys for ApplyJet and Scrape Studio. The owner creates one key per agent (shown once) and revokes keys; admins see
// the list. Presentation only: the server checks the role on every request (server/agents.mjs).
import { api, node, button, byId, tell, showList, refocus } from '/portal-shared.js';
import { whenViewOpens } from '/staff-crm-kit.js';

const panel = byId('agents');
const list = byId('agent-list');
const form = byId('agent-form');
const feedback = byId('agent-feedback');
const reveal = byId('agent-key');
const keyField = byId('agent-key-value');
const time = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const when = (value) => (value ? time.format(new Date(value)) : 'never');
const day = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeZone: 'Europe/Dublin' });
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
// Where a new key goes, by what it opens (AGENT_SCOPES in server/agents.mjs).
const WHERE = { all: 'It goes in the agent computer’s agent.env file.', scraper: 'Paste it in Scrape Studio, under Connections, GradHarbour, Agent key.' };
let owner = false;

async function loadAgents() {
  const { agents } = await api('/api/staff/agents');
  showList(list, agents.map((agent) => {
    const row = node('li', '', 's-member');
    row.append(node('h3', agent.name + (agent.scope === 'scraper' ? ' · Scrape Studio only' : '') + (agent.revokedAt ? ' · revoked' : agent.expired ? ' · key ended' : '')), node('p', agent.revokedAt ? 'Revoked ' + when(agent.revokedAt)
      : 'Last seen ' + when(agent.lastSeenAt) + (agent.scope === 'scraper' ? '' : ' · ' + count(agent.recordsThisWeek, 'record', 'records') + ' this week · ' + count(agent.activeLeases, 'person', 'people') + ' in progress')
        + ' · ' + (agent.expired ? 'Key ended ' : 'Key ends ') + day.format(new Date(agent.expiresAt))));
    if (owner && !agent.revokedAt) {
      const actions = node('div', '', 'portal-actions');
      actions.append(button('Revoke key', async (event) => {
        const control = event.currentTarget;
        if (!window.confirm('Revoke the key for ' + agent.name + '? It stops working at once.')) return;
        control.disabled = true;
        try {
          await api('/api/staff/agents/' + encodeURIComponent(agent.name), { method: 'DELETE' });
          tell(feedback, 'Key revoked for ' + agent.name + '.');
          await loadAgents();
        } catch (error) {
          tell(feedback, error.message, true);
          control.disabled = false;
        }
        refocus(control, feedback, true); // the button is gone with the key, or off: the message has the keyboard
      }));
      row.append(actions);
    }
    return row;
  }), 'No agents yet.');
}

function refreshAgents() {
  feedback.hidden = true;
  return loadAgents().catch((error) => tell(feedback, error.message, true));
}

// Only Scrape Studio makes its own key. A hidden box is empty, or a wrong code in it would block the form without a word.
const showCode = () => {
  byId('agent-code').hidden = form.elements.scope.value !== 'scraper';
  if (byId('agent-code').hidden) form.elements.code.value = '';
};
form.elements.scope.addEventListener('change', showCode);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"]');
  const name = form.elements.name.value.trim().toLowerCase();
  submit.disabled = true;
  feedback.hidden = true;
  try {
    const code = form.elements.code.value.trim();
    const { key, agent } = await api('/api/staff/agents', { method: 'POST', data: { name, scope: form.elements.scope.value, ...(code ? { code } : {}) } });
    form.reset();
    showCode();
    if (!key) { // Scrape Studio has its key already, so there is nothing to copy
      reveal.hidden = true;
      await loadAgents();
      tell(feedback, name + ' is added. It connects by itself within a few minutes.');
      return;
    }
    byId('agent-key-name').textContent = name;
    byId('agent-key-where').textContent = WHERE[agent.scope];
    keyField.value = key;
    reveal.hidden = false;
    keyField.focus();
    keyField.select();
    await loadAgents();
  } catch (error) {
    tell(feedback, error.message, true);
  } finally {
    submit.disabled = false;
    refocus(submit, feedback, true);
  }
});

byId('agent-key-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(keyField.value);
    tell(feedback, 'Key copied. ' + byId('agent-key-where').textContent);
  } catch {
    keyField.select();
    tell(feedback, 'Select the key and copy it.', true);
  }
  feedback.scrollIntoView({ block: 'nearest' }); // it stands under the button (QA 23 Dec 2026)
});
byId('agent-key-done').addEventListener('click', () => {
  keyField.value = '';
  reveal.hidden = true;
  form.closest('details').querySelector('summary').focus();
});
byId('refresh-agents').addEventListener('click', refreshAgents);

// The list is read when the Team tab is first opened.
document.addEventListener('gh:staff-ready', (event) => {
  owner = event.detail?.role === 'owner';
  if (!panel.hidden) whenViewOpens(panel, refreshAgents);
});
