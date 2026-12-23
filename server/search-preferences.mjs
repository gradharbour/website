// What the lists and the agents read about the job a customer wants. The answers of the customer's form are copied here
// (detailsCopies, customer-dashboard.mjs) and the team sets the weekly goal; role_family and keywords are older answers.
const SEARCH_PREFERENCES_DEFAULTS = Object.freeze({
  roleFamily: '',
  seniority: '',
  minimumAnnualPay: null,
  currency: '',
  keywords: '',
  weeklyGoal: null,
  permissionType: '',
  permissionEnd: null,
});

async function getSearchPreferences(db, candidateId) {
  const saved = await stmt(db, 'SELECT role_family AS roleFamily, seniority, ' +
    'minimum_annual_pay AS minimumAnnualPay, currency, keywords, weekly_goal AS weeklyGoal, ' +
    'permission_type AS permissionType, permission_end AS permissionEnd ' +
    'FROM candidate_search_preferences WHERE candidate_id = ?', candidateId).first();
  return saved ?? { ...SEARCH_PREFERENCES_DEFAULTS };
}
