const SEARCH_FAMILIES_LENGTH = 80;
const SEARCH_KEYWORDS_LENGTH = 500;
const SEARCH_SENIORITIES = new Set(['', 'entry', 'mid', 'senior', 'lead']);
const SEARCH_CURRENCIES = new Set(['', 'EUR', 'GBP', 'USD', 'CAD', 'AUD', 'INR']);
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

function optionalPreferenceNumber(value, label, maximum) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    fail(422, label + ' must be a whole number from 1 to ' + maximum.toLocaleString('en-IE') + '.');
  }
  return value;
}

async function searchPreferencesRoute(request, env, user) {
  const { DB } = env;
  if (request.method === 'GET') return json({ preferences: await getSearchPreferences(DB, user.id) });
  if (request.method !== 'PUT') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, PUT', 'Cache-Control': 'no-store' } });
  }
  const input = await readJson(request);
  const roleFamily = field(input.roleFamily, 'Role family', SEARCH_FAMILIES_LENGTH);
  const seniority = field(input.seniority, 'Seniority', 12);
  const minimumAnnualPay = optionalPreferenceNumber(input.minimumAnnualPay, 'Minimum annual pay', 10_000_000);
  const suppliedCurrency = field(input.currency, 'Currency', 3);
  const keywords = field(input.keywords, 'Keywords', SEARCH_KEYWORDS_LENGTH);
  const weeklyGoal = optionalPreferenceNumber(input.weeklyGoal, 'Weekly application goal', 250);

  if (!SEARCH_SENIORITIES.has(seniority)) fail(422, 'Choose a listed seniority.');
  if (!SEARCH_CURRENCIES.has(suppliedCurrency) || (minimumAnnualPay !== null && !suppliedCurrency)) {
    fail(422, 'Choose a supported currency for your minimum annual pay.');
  }
  const currency = minimumAnnualPay === null ? '' : suppliedCurrency;
  // Self-declared permission details. Older clients that leave them out keep the saved values.
  const saved = await getSearchPreferences(DB, user.id);
  const permissionType = input.permissionType === undefined ? saved.permissionType : field(input.permissionType, 'Permission type', 40);
  const permissionEnd = input.permissionEnd === undefined ? saved.permissionEnd : field(input.permissionEnd, 'Permission end date', 10) || null;
  if (!PERMISSION_TYPES.has(permissionType)) fail(422, 'Choose a listed permission type.');
  if (permissionEnd !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(permissionEnd) || !(Date.parse(permissionEnd + 'T00:00:00Z') >= 0 && new Date(permissionEnd + 'T00:00:00Z').toISOString().slice(0, 10) === permissionEnd))) {
    fail(422, 'Enter the permission end date as a date.');
  }
  // Only a new end date is held to the limit: a date saved before the limit can still be kept while other fields change.
  if (permissionEnd !== saved.permissionEnd) permissionEndCheck(permissionEnd);
  // A new permission answer here updates the same answer in the application form (customer-services.mjs).
  const permissionChanged = permissionType !== saved.permissionType || permissionEnd !== saved.permissionEnd;
  const synced = permissionChanged ? await permissionToProfileWrites(DB, user.id, permissionType, permissionEnd) : [];
  await batch(DB, [
    ensureCandidate(DB, user),
    stmt(DB, 'INSERT INTO candidate_search_preferences ' +
      '(candidate_id, role_family, seniority, minimum_annual_pay, currency, keywords, weekly_goal, permission_type, permission_end) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET ' +
      'role_family = excluded.role_family, seniority = excluded.seniority, ' +
      'minimum_annual_pay = excluded.minimum_annual_pay, currency = excluded.currency, ' +
      'keywords = excluded.keywords, weekly_goal = excluded.weekly_goal, ' +
      'permission_type = excluded.permission_type, permission_end = excluded.permission_end',
    user.id, roleFamily, seniority, minimumAnnualPay, currency, keywords, weeklyGoal, permissionType, permissionEnd),
    ...synced,
  ]);
  return json({ preferences: { roleFamily, seniority, minimumAnnualPay, currency, keywords, weeklyGoal, permissionType, permissionEnd } });
}
