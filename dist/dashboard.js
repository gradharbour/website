(() => {
  'use strict';

  const roles = [
    { role: 'Data Analyst', company: 'Example Analytics', city: 'Dublin', status: 'To review' },
    { role: 'Finance Associate', company: 'Example Finance', city: 'Limerick', status: 'To review' },
    { role: 'Junior Software Tester', company: 'Example Software', city: 'Cork', status: 'Approved' },
    { role: 'Operations Associate', company: 'Example Logistics', city: 'Galway', status: 'Applied' },
    { role: 'Business Analyst', company: 'Example Consulting', city: 'Dublin', status: 'Interview' },
  ];
  const styles = { 'To review': 'pending', Approved: 'approved', Applied: 'sent', Interview: 'approved', Declined: 'sent' };
  const byId = (id) => document.getElementById(id);
  const search = byId('search-roles');
  const filter = byId('filter-roles');
  const list = byId('applications');
  const modal = byId('job-detail');

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function statusBadge(status) {
    return element('span', `status ${styles[status]}`, status);
  }

  function action(label, style, job, handler) {
    const button = element('button', `button ${style}`, label);
    button.type = 'button';
    button.setAttribute('aria-label', `${label}: ${job.role}`);
    button.addEventListener('click', handler);
    return button;
  }

  function showDetails(job) {
    byId('job-title').textContent = job.role;
    byId('job-meta').textContent = `${job.company} · ${job.city}`;
    byId('job-state').replaceChildren(statusBadge(job.status));
    byId('job-proof').hidden = job.status !== 'Applied' && job.status !== 'Interview';
    modal.showModal();
  }

  function decide(job, status) {
    job.status = status;
    render(job);
    byId('demo-status').textContent = `${job.role} marked ${status.toLowerCase()} in the sample dashboard.`;
  }

  function render(focusJob) {
    const query = search.value.trim().toLowerCase();
    const visible = roles.filter((job) => {
      const matches = `${job.role} ${job.company} ${job.city}`.toLowerCase().includes(query);
      return matches && (!filter.value || job.status === filter.value);
    });
    let focusTarget = filter;
    list.replaceChildren(...visible.map((job) => {
      const row = element('li');
      const info = element('div', 'application-info');
      info.append(element('strong', '', job.role), element('small', '', `${job.company} · ${job.city}`));
      const controls = element('div', 'actions application-controls');
      if (job.status === 'To review') {
        controls.append(action('Approve', 'primary', job, () => decide(job, 'Approved')));
        controls.append(action('Decline', 'secondary', job, () => decide(job, 'Declined')));
      }
      const details = action('Details', 'secondary', job, () => showDetails(job));
      controls.append(details);
      const badge = statusBadge(job.status);
      if (job === focusJob) {
        badge.classList.add('is-updated');
        focusTarget = details;
      }
      row.append(info, badge, controls);
      return row;
    }));
    byId('empty-roles').hidden = visible.length > 0;
    byId('count-review').textContent = roles.filter((job) => job.status === 'To review').length;
    byId('count-approved').textContent = roles.filter((job) => job.status === 'Approved').length;
    byId('count-submitted').textContent = roles.filter((job) => job.status === 'Applied' || job.status === 'Interview').length;
    if (focusJob) focusTarget.focus();
  }

  search.addEventListener('input', () => render());
  filter.addEventListener('change', () => render());
  render();
})();
