// The activity log on the Team page: everything that was done, by day, with the drawing of every other timeline (timeline.js). Its answer is
// GET /api/staff/activity (server/staff.mjs). It is read when the page is opened, 50 lines at a time.
// Shown: all of it, or one topic, one customer, one person of the team, some days, and any words, such as a tracking ID.
import { api, byId } from '/portal-shared.js';
import { el } from '/staff-crm-kit.js';
import { pick } from '/staff-pick.js';
import { storyList } from '/staff-timeline.js';

const KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const ROLE = { owner: 'Owner', admin: 'Admin', applications: 'Applications', bookings: 'Bookings' };
const windowOf = (row, more) => '#customers?' + new URLSearchParams({ customer: row.candidateId, ...more });

// A line of the log as an entry of the list. It leads to the role it is about, or to the timeline of its customer.
function entryOf(row) {
  const customer = row.customer || row.candidateEmail || '';
  // What it was about when that was no customer. A page address or the person themself says nothing new.
  const about = customer || [row.actorId, row.actorEmail].includes(row.subjectId) || row.subjectId?.startsWith('/') || row.roleId ? '' : row.subjectId;
  const who = [row.kind === 'staff' && row.actorEmail ? '' : KIND[row.kind] || row.kind, ROLE[row.details?.role] || '', row.kind === 'customer' && customer ? '' : row.actorEmail === 'applydesk@system' ? 'ApplyJet' : row.actorEmail].filter(Boolean).join(' · ');
  return { at: row.occurredAt, timed: true, topic: row.topic, kind: row.alert ? 'bad' : '', title: row.title + (row.role ? ': ' + [row.role, row.company].filter(Boolean).join(' at ') : ''), who,
    text: [customer || about, row.from, row.trackingId].filter(Boolean).join(' · '), ref: row.roleId ? windowOf(row, { tab: 'jobs', job: row.roleId }) : row.candidateId && row.candidateEmail ? windowOf(row, { tab: 'timeline' }) : null };
}

export function openActivity() {
  const form = byId('activity-search'), { q, topic, kind, from, to } = form.elements;
  let choices = null, asked = {}, story = null;
  const customer = pick('Customer', 'customer', { empty: 'All customers', choices: () => (choices?.customers || []).map(({ id, name, email }) => ({ value: id, label: name || email, more: name ? email : '' })) });
  byId('activity-customer').replaceWith(customer);

  // What is asked for is what stood in the boxes when it was asked: "Show more" goes on with it, not with words typed since.
  const filters = () => {
    const [who, person] = kind.value.startsWith('person:') ? ['', kind.value.slice(7)] : [kind.value, ''];
    return Object.fromEntries(Object.entries({ q: q.value.trim(), topic: topic.value, kind: who, person, customer: form.elements.customer.value, from: from.value, to: to.value }).filter(([, value]) => value));
  };
  async function ask({ before }) {
    const answer = await api('/api/staff/activity?' + new URLSearchParams({ ...asked, ...(before && { before }), ...(!choices && { choices: 1 }) }));
    if (answer.choices && !choices) {
      choices = answer.choices;
      topic.append(...choices.topics.map(([value, text]) => el('option', { value, text })));
      kind.append(el('optgroup', { label: 'One person of the team' }, choices.people.map((email) => el('option', { value: 'person:' + email, text: email }))));
    }
    return { entries: answer.activity.map(entryOf).reverse(), before: answer.nextBefore };
  }
  const read = () => {
    asked = filters();
    return story.again();
  };
  story = storyList(ask, { label: 'Activity by day', empty: 'Nothing recorded for this search.', shown: 15, days: true });
  byId('staff-activity').replaceChildren(story.box);
  form.addEventListener('submit', (event) => { event.preventDefault(); read(); });
  // A choice shows at once, as the filters on the other pages do. Words are searched with Enter or the button.
  form.addEventListener('change', (event) => {
    // A year that is being typed is "0002" at first.
    if (event.target !== q && !(event.target.type === 'date' && event.target.value && event.target.value < '2020')) read();
  });
  byId('refresh-staff-activity').addEventListener('click', read);
  return read;
}
