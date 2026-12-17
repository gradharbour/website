import { api, byId, node } from './portal-shared.js';

// Profile > "Your details on file": the facts the GradHarbour team keeps for your CVs and cover letters (GET /api/pool).
// Read-only: the team checks and changes them. Confirmed facts are the only ones used; the rest wait for the team to check.
const card = byId('pool-card');
const list = byId('pool-list');
const summary = byId('pool-summary');

const TITLES = { role: 'Experience', project: 'Projects', skill: 'Skills', credential: 'Certificates, education and awards' };

function line(item, bullets) {
  const d = item.data || {};
  const text = item.kind === 'role' ? [d.title, d.employer, [d.start, d.end].filter(Boolean).join(' to ')].filter(Boolean).join(', ')
    : item.kind === 'project' ? [d.name, d.when].filter(Boolean).join(', ')
      : item.kind === 'skill' ? d.name + (d.level ? ' (' + d.level + ')' : '')
        : [d.name, d.issuer, d.year].filter(Boolean).join(', ');
  const row = node('li', text);
  if (item.status !== 'confirmed') row.append(node('span', ' · being checked by the team', 'c-pf-sub'));
  if (bullets.length) {
    const inner = node('ul');
    for (const bullet of bullets) inner.append(node('li', bullet.data?.text || ''));
    row.append(inner);
  }
  return row;
}

async function load() {
  if (!card) return;
  try {
    const { items } = await api('/api/pool');
    const shown = items.filter((item) => TITLES[item.kind]);
    if (!shown.length) { card.hidden = true; return; }
    const confirmed = shown.filter((item) => item.status === 'confirmed').length;
    summary.textContent = confirmed + ' of ' + shown.length + ' details checked by the team. Ask us in Support if something is wrong.';
    list.replaceChildren();
    for (const [kind, title] of Object.entries(TITLES)) {
      const group = shown.filter((item) => item.kind === kind);
      if (!group.length) continue;
      const ul = node('ul');
      for (const item of group) ul.append(line(item, items.filter((b) => b.kind === 'bullet' && b.parentId === item.id && b.status === 'confirmed')));
      list.append(node('h3', title), ul);
    }
    card.hidden = false;
  } catch {
    card.hidden = true;
  }
}

load();
