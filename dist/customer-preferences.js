import { api, byId, run, tell } from './portal-shared.js';

const endpoint = '/api/search-preferences';
const fields = ['roleFamily', 'seniority', 'minimumAnnualPay', 'currency', 'keywords', 'weeklyGoal'];
let weeklyGoal = null;
let submittedThisWeek = null;

function updateWeeklyGoal() {
  const progress = byId('weekly-goal-progress');
  if (!progress) return;
  progress.hidden = weeklyGoal === null || submittedThisWeek === null;
  progress.textContent = progress.hidden ? '' :
    submittedThisWeek + ' of ' + weeklyGoal + ' applications this week' +
      (submittedThisWeek >= weeklyGoal ? ' · Goal reached' : '');
}

export function renderWeeklyGoal(weekSubmitted) {
  submittedThisWeek = Number.isSafeInteger(weekSubmitted) && weekSubmitted >= 0 ? weekSubmitted : null;
  updateWeeklyGoal();
}

export function bindSearchPreferences() {
  const form = byId('search-preferences-form');
  const feedback = byId('search-preferences-feedback');
  if (!form || !feedback) return async () => {};

  let editRevision = 0;
  let savedRevision = 0;
  let requestRevision = 0;
  let saving = false;

  function requireCurrency() {
    form.elements.currency.required = form.elements.minimumAnnualPay.value !== '';
  }

  function display(preferences, updateForm) {
    if (updateForm) {
      for (const name of fields) form.elements[name].value = preferences[name] ?? '';
      requireCurrency();
    }
    weeklyGoal = preferences.weeklyGoal;
    updateWeeklyGoal();
  }

  form.addEventListener('input', () => {
    editRevision += 1;
    requireCurrency();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(form, feedback, async () => {
      saving = true;
      requestRevision += 1;
      const edit = editRevision;
      const data = Object.fromEntries(fields.map((name) => [name, form.elements[name].value]));
      data.minimumAnnualPay = data.minimumAnnualPay === '' ? null : form.elements.minimumAnnualPay.valueAsNumber;
      data.weeklyGoal = data.weeklyGoal === '' ? null : form.elements.weeklyGoal.valueAsNumber;
      try {
        const { preferences } = await api(endpoint, { method: 'PUT', data });
        savedRevision = edit;
        display(preferences, editRevision === edit);
        tell(feedback, editRevision === edit ? 'Search preferences saved.' :
          'Search preferences saved. Your latest changes are still unsaved.');
        // The overview's weekly goal reads these preferences: tell it they changed.
        document.dispatchEvent(new CustomEvent('gh:changed', { detail: { preferences } }));
      } finally {
        saving = false;
      }
    });
  });
  requireCurrency();

  return async () => {
    if (saving) return;
    const request = ++requestRevision;
    try {
      const { preferences } = await api(endpoint);
      if (request !== requestRevision) return;
      display(preferences, editRevision === savedRevision);
      if (feedback.hasAttribute('data-error')) feedback.hidden = true;
    } catch (error) {
      if (request !== requestRevision) return;
      tell(feedback, 'Search preferences could not be loaded. Refresh the dashboard to try again.', true);
      throw error;
    }
  };
}
