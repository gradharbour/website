// Jobs from "Jobs found" for a customer's list. How many a day may be added without a person: the settings gh.jobs and gh.jobs_most
// (engine-settings.mjs), where "same" means as many as the customer's CVs a day. Nothing is added yet; this only says what is set.
// settings: the merged list of one customer.
function jobFitsPlan(settings, dailyCap) {
  const most = settings['gh.jobs_most'] === 'same' ? dailyCap : settings['gh.jobs_most'];
  return { mode: settings['gh.jobs'], mostToday: settings['gh.jobs'] === 'add' ? most : 0 };
}

// GET, POST /api/staff/job-fits go here. null: no such page.
const jobFitsRoute = (request, env, url, user) => null;
