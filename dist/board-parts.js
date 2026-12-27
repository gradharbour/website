// What the dashboard of Operations (staff-board.js) and the customer's own Overview (customer-home.js) share, so that both look and count alike:
// the ring toward a goal, and the numbers of one customer. Both pages read the same rows (customerProgress, server/customer-services.mjs);
// server/check-customer-board.mjs holds the numbers of this file against the ones Operations gets from GET /api/staff/board.
// Nothing about how the team works belongs here: customers load this file.
const make = (tag, attrs) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};
const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value });

// done of goal, as a ring with the number in it. words: what is counted ("sent today"). Without a goal it is the number alone.
export function ring(done, goal, words) {
  const number = (value) => value.toLocaleString('en-IE');
  const svg = make('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true', focusable: 'false' });
  const circle = { cx: 18, cy: 18, r: 15.5, pathLength: 100 };
  svg.append(make('circle', { ...circle, class: 'cb-ring-track' }));
  const share = goal ? Math.min(100, done / goal * 100) : 0;
  if (share) svg.append(make('circle', { ...circle, class: 'cb-ring-fill', 'stroke-dasharray': share + ' 100' }));
  const inside = document.createElement('span');
  inside.className = 'cb-ring-in';
  inside.setAttribute('aria-hidden', 'true');
  inside.append(text('strong', number(done)), ...(goal ? [text('span', 'of ' + number(goal))] : []), text('span', words));
  const box = document.createElement('div');
  box.className = 'cb-ring';
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', done + (goal ? ' of ' + goal : '') + ' ' + words);
  box.append(svg, inside);
  return box;
}

// The steps in their order, as the server counts them (PROGRESS_REACH): a later step also counts as the earlier ones.
export const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
// The first moment a role reached a step or a later one (an interview counts as an employer reply), or null.
export function firstReach(item, stage) {
  const from = ORDER.indexOf(stage);
  const dates = item.timeline.filter((step) => step.date && ORDER.indexOf(step.stage) >= from).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
}

// The numbers of one customer from their roles. since: the moment this week began. The names are those of totals in GET /api/staff/board.
export function boardNumbers(roles, since) {
  const reached = (stage) => roles.filter((item) => firstReach(item, stage) !== null).length;
  return {
    sent: reached('submitted'), interviews: reached('interview'), offers: reached('offer'),
    week: roles.filter((item) => firstReach(item, 'submitted') >= since && firstReach(item, 'submitted') !== null).length,
    waiting: roles.filter((item) => item.stage === 'submitted').length, // sent, and nothing was heard yet
    preparing: roles.filter((item) => ['shortlisted', 'approved'].includes(item.stage)).length,
  };
}
