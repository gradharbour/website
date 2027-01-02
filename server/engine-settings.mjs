// The settings of the tool that finds roles and writes CVs (docs/AGENT-LINK.md "Settings"). This file holds the one list of them: the
// pages of Operations and the tool itself read it, and nothing repeats it. Rules:
//   - A setting is named by the tool's own path (resume.limits.ats, sources.sites.linkedin.on, schedule.min_fit). Ours start with "gh.".
//   - What counts for a customer: the default here, then the value for everybody (crm_settings, key "engine"), then the customer's own
//     value (engine_settings). The server puts them together. The tool gets one finished list and never learns where a value came from.
//   - A value that already has a home stays there: `home` names it. The switch and the daily limit are in applydesk_autopilot, the weekly
//     goal in candidate_search_preferences.
//   - A default of null means "the look decides": the tool's look (resume.template) brings its own font, spacing and headings, and
//     naming one here would undo the look. Such a setting is left out of the finished list until somebody chooses.
//   - resume.template is one of the tool's looks or a template of ours (cv-templates.mjs). The tool gets the values of ours, never its id. The same choices are in the places 2 and 3 of
//     "More than one CV format" (CV_PLACES, cv-formats.mjs).
//   - gh.style, how a CV is written, stands only in a template of ours (home 'cv_templates'): it comes from a CV that somebody likes, together with its look.
//   - A saved value that is no longer one of the choices counts as not saved.
// Each entry: key, label, group, kind ('choice' one of the choices, 'switch' on or off, 'list' several of the choices, 'order' all of the
// choices in an order, 'number' min to max, 'text' up to max characters, 'hours' from and to), choices, standard (the default), who may change it ('ops' owners and admins, for one
// customer; 'settings' owners, for everybody), lower (more choices, which only an owner gives and only to one customer), home, hint where the label is not enough, and by: who acts on it. 'server' GradHarbour itself,
// 'tool' only a tool that reads this list (one that sends a beat), 'both' each its own part. Control says so while no such tool is connected,
// so no switch looks as if it did something when nothing reads it. check-staff-control.mjs looks for each name where it is said to be read.
const ENGINE_ATS_LOWEST = 85; // the lowest score for everybody; the server refuses a CV under it (AGENT_ATS_FLOOR, agents.mjs)
const ENGINE_ATS_OWN = [75, 80]; // lower ones, which only an owner gives and only to one customer (Akshay, 2 January 2027)
const ENGINE_JSON_MAX = 8000;
const engineSteps = (from, to, by, unit = '') => Array.from({ length: Math.floor((to - from) / by) + 1 }, (item, index) => ({ value: from + index * by, label: from + index * by + unit }));
const engineChoices = (values, unit = '') => values.map((value) => ({ value, label: value + unit }));
const engineOwn = (group, key, label, kind, standard, more = {}) => ({ key, label, group, kind, standard, who: 'ops', home: 'engine_settings', by: 'tool', ...more });
const engineTeam = (key, label, kind, standard, more = {}) => ({ key, label, group: 'team', kind, standard, who: 'settings', home: 'crm_settings.engine', by: 'server', ...more });
// A board or an employer's own site that the search reads. A site it does not read has no switch: one that does nothing would say something untrue.
const engineSite = (id, label, on) => engineOwn('search', 'sources.sites.' + id + '.on', label, 'switch', on, { part: 'Where to look' });
// Sites the search does not read. Scrape Studio finds jobs there, and the switch says whether such a job may be put forward (jobsFillTick, job-fits.mjs).
const engineLinkSite = (id, label) => engineOwn('search', 'sources.sites.' + id + '.on', label, 'switch', true, { part: 'Links of these sites', by: 'both',
  partHint: 'Off: a job that was found there is left out. Software never applies on these sites.' });
// The look: null stays with the look that was chosen. The limits keep a CV readable for a person and for a machine.
const engineSizes = (key, label, from, to) => engineOwn('look', 'resume.size.' + key, label, 'choice', null, { choices: engineSteps(from, to, 0.5, ' pt') });
const engineMargin = (key, label) => engineOwn('look', 'resume.margin.' + key, label, 'choice', null, { choices: engineChoices(Array.from({ length: 14 }, (item, index) => (12 + index) / 10), ' cm') });
// Dark enough on white paper for a person and for a scan (check-engine-link.mjs counts it).
const ENGINE_COLOURS = [['000000', 'Black'], ['404040', 'Dark grey'], ['1F3864', 'Dark blue'], ['157C8E', 'Teal'], ['1E4D2B', 'Dark green'], ['6B1D2A', 'Dark red'], ['6B21C0', 'Purple']].map(([value, label]) => ({ value, label }));
// A name holds the word that says what the section is, because an employer's system looks for it.
const engineSection = (id, label, names, optional = true) => [...(optional ? [engineOwn('sections', 'resume.sections.' + id + '.on', label, 'switch', true, { part: 'Sections' })] : []),
  engineOwn('sections', 'resume.sections.' + id + '.l', 'Name of "' + label + '"', 'choice', names[0], { choices: engineChoices(names) })];
const ENGINE_SECTIONS = [engineSection('summary', 'Summary', ['Professional Summary', 'Summary', 'Profile', 'Professional Profile']), engineSection('skills', 'Skills', ['Key Skills', 'Skills', 'Core Skills', 'Skills and Tools']),
  engineSection('experience', 'Experience', ['Professional Experience', 'Work Experience', 'Experience', 'Employment History'], false), engineSection('projects', 'Projects', ['Projects', 'Selected Projects', 'Key Projects']),
  engineSection('education', 'Education', ['Education', 'Academic Background', 'Qualifications']), engineSection('certifications', 'Certifications', ['Certifications', 'Certificates', 'Licences and Certificates'])].flat();
const engineNames = (word) => [['-' + word + '-{company}', 'Company'], ['-' + word + '-{company}-{role}', 'Company-Role'], ['-' + word + '-{company}-{date}', 'Company-Date'], ['-' + word + '-{company}-{role}-{date}', 'Company-Role-Date']]
  .map(([pattern, words]) => ({ value: '{name}' + pattern, label: 'Name-' + word + '-' + words }));

const CV_LOOK_CHOICES = [{ value: 'gradharbour', label: 'GradHarbour' }, { value: 'classic', label: 'Classic' }, { value: 'modern', label: 'Modern' }, { value: 'compact', label: 'Compact' }, { value: 'recruiter', label: 'Recruiter' }];
const ENGINE_DAY_GOALS = [...Array.from({ length: 20 }, (_, index) => index + 1), 25, 30, 40, 50];
const ENGINE_JOB_DAYS = [1, 2, 3, 5, 7, 14, 30];
const ENGINE_GROUPS = [{ id: 'search', label: 'Search' }, { id: 'rhythm', label: 'Rhythm' }, { id: 'cv', label: 'CV' }, { id: 'look', label: 'Look' }, { id: 'sections', label: 'Sections' },
  { id: 'letter', label: 'Letter' }, { id: 'more', label: 'Files' }, { id: 'team', label: 'Defaults' }];
const ENGINE_CATALOGUE = [
  engineOwn('rhythm', 'running', 'Running', 'switch', false, { home: 'applydesk_autopilot.running', by: 'server' }),
  engineOwn('search', 'schedule.min_fit', 'Lowest fit', 'choice', 70, { choices: engineChoices([60, 70, 80, 90]), hint: 'A role with a lower fit gets no CV.', by: 'both' }),
  // "always get fresh jobs and add options to choose minimum date to scrape" (Deepak, 2 January 2027).
  engineOwn('search', 'gh.job_days', 'Jobs from', 'choice', 7, { choices: ENGINE_JOB_DAYS.map((days) => ({ value: days, label: days === 1 ? 'Since yesterday' : 'The last ' + days + ' days' })), by: 'both',
    hint: 'An older advert is not suggested, and a role that waited longer is left out, with or without a CV. A person may still ask for a new CV.' }),
  // "also add job filter that i can set" (Deepak, 2 January 2027): with the age, the fit and the places these are the job filter of the app (jobFilter, staff-app-lands.js).
  engineOwn('search', 'gh.title_only', 'Only these titles', 'text', '', { words: true, max: 300, by: 'both', hint: 'Words with commas between them. A job counts when its title has one of them.' }),
  engineOwn('search', 'gh.title_never', 'Never these titles', 'text', '', { words: true, max: 300, by: 'both', hint: 'Words with commas between them. A job whose title has one of them is left out.' }),
  engineOwn('search', 'gh.at_employer', 'At one employer at most', 'choice', 2, { choices: [...engineChoices([1, 2, 3]), { value: 'none', label: 'No limit' }], by: 'both',
    hint: 'Open applications, and CVs that wait for a decision. One more waits until one of them closes or had no answer for 90 days, or until a person asks for its CV.' }),
  engineOwn('search', 'gh.jobs', 'Jobs found', 'choice', 'suggest', { choices: [{ value: 'off', label: 'Off' }, { value: 'suggest', label: 'Suggest' }, { value: 'add', label: 'Add' }], by: 'server',
    hint: 'Suggest: a person chooses. Add: they go to the list for a decision by themselves.' }),
  engineOwn('search', 'gh.jobs_most', 'Most added a day', 'choice', 'same', { choices: [{ value: 'same', label: 'As "CVs a day"' }, ...engineChoices([5, 10, 15, 20])], by: 'server' }),
  engineSite('greenhouse', 'Greenhouse', true), engineSite('ashby', 'Ashby', true), engineSite('lever', 'Lever', true),
  engineSite('workable', 'Workable', true), engineSite('personio', 'Personio', true), engineSite('boards', 'Career pages of employers', true), engineSite('workday', 'Workday', false),
  engineLinkSite('linkedin', 'LinkedIn'), engineLinkSite('indeed', 'Indeed'), engineLinkSite('irishjobs', 'IrishJobs'), engineLinkSite('jobsie', 'Jobs.ie'),
  engineOwn('rhythm', 'dailyCap', 'CVs a day', 'choice', 12, { choices: engineChoices([5, 8, 10, 12, 15, 20]), home: 'applydesk_autopilot.daily_cap', by: 'server' }),
  engineOwn('rhythm', 'goal', 'Goal a week', 'number', null, { choices: engineChoices([25, 50, 75, 100]), min: 1, max: 250, home: 'candidate_search_preferences.weekly_goal', by: 'server' }),
  engineOwn('rhythm', 'gh.day_goal', 'Goal a day', 'choice', 'week', { choices: [{ value: 'week', label: 'A fifth of the weekly goal' }, ...engineChoices(ENGINE_DAY_GOALS)], by: 'server',
    hint: 'How many applications go out in a day. "CVs a day" is the most the tool makes, so it has to be as high.' }),
  // "moved to next room to apply jobs" (Deepak, 31 December 2026): the door from the CV to the form (roomsPass, app-rooms.mjs). Submit stays a person's.
  engineOwn('rhythm', 'gh.pass', 'CV to form', 'choice', 'person', { choices: [{ value: 'person', label: 'A person approves' }, { value: 'auto', label: 'By itself from 85' }], by: 'server',
    hint: 'By itself: a CV of 85 or more goes on to its form, up to the goal of the day. A person still reads it there and presses Submit.' }),
  engineOwn('rhythm', 'schedule.days', 'Days', 'list', ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], { choices: [{ value: 'mon', label: 'Monday' }, { value: 'tue', label: 'Tuesday' },
    { value: 'wed', label: 'Wednesday' }, { value: 'thu', label: 'Thursday' }, { value: 'fri', label: 'Friday' }, { value: 'sat', label: 'Saturday' }, { value: 'sun', label: 'Sunday' }] }),
  engineOwn('rhythm', 'schedule.slots', 'Hours', 'hours', [{ start: '08:00', end: '22:00' }], { hint: 'Irish time' }),
  engineOwn('rhythm', 'schedule.max_per_run', 'CVs in one run', 'choice', 3, { choices: engineChoices([1, 2, 3, 5, 8, 10]) }),
  engineOwn('cv', 'gh.titles', 'Job titles', 'choice', 'official', { choices: [{ value: 'official', label: 'The real title' }, { value: 'official-fit', label: 'The real title and one true bracket' }] }),
  engineOwn('cv', 'gh.headline', 'Headline', 'choice', 'kind', { choices: [{ value: 'kind', label: 'The kind of work' }, { value: 'role', label: 'The job they apply for' }, { value: 'official', label: 'The real present title' },
    { value: 'official-fit', label: 'The real title and one true bracket' }, { value: 'none', label: 'None' }] }),
  engineOwn('cv', 'gh.length', 'Length', 'choice', 'by-experience', { choices: [{ value: 'by-experience', label: 'By experience' }, { value: '1', label: 'One page' }, { value: '2', label: 'Two pages' }],
    hint: 'By experience: one page up to about 5 years, then two' }),
  engineOwn('cv', 'gh.order', 'Order of sections', 'choice', 'by-field', { choices: [{ value: 'by-field', label: 'By field and level' }, { value: 'graduate', label: 'Graduate' },
    { value: 'experienced', label: 'Experienced' }, { value: 'regulated', label: 'Regulated work' }] }),
  engineOwn('cv', 'gh.summary', 'Summary', 'choice', 40, { choices: engineChoices([40, 50], ' words') }),
  engineOwn('cv', 'gh.skills', 'Skill groups', 'choice', 3, { choices: engineChoices([3, 4]) }),
  engineOwn('cv', 'gh.bullets', 'Bullets', 'choice', 'full', { template: true, choices: [{ value: 'full', label: 'Full' }, { value: 'short', label: 'Short' }] }),
  engineOwn('cv', 'gh.style', 'How it is written', 'text', '', { template: true, home: 'cv_templates', max: 900 }),
  engineOwn('cv', 'resume.limits.ats', 'Lowest ATS score', 'choice', ENGINE_ATS_LOWEST, { choices: engineSteps(ENGINE_ATS_LOWEST, 95, 5), lower: ENGINE_ATS_OWN, hint: 'A CV with a lower score is not accepted.', by: 'both' }),
  engineOwn('cv', 'resume.limits.aim', 'Goal of the ATS score', 'choice', 90, { choices: engineSteps(ENGINE_ATS_LOWEST, 95, 5), by: 'both' }),
  engineOwn('cv', 'gh.audit', 'Own check of the CV', 'choice', 80, { choices: engineChoices([80, 85]) }),
  engineOwn('cv', 'resume.limits.keywords', 'Words of the advert', 'choice', 95, { choices: engineChoices([90, 95, 100], ' %'), hint: 'Counted only over words the facts of the customer prove' }),
  // "i beleive applyjets new cv format was this right?" (Deepak, 2 January 2027): the company first, as their own ApplyJet prints it.
  engineOwn('cv', 'resume.template', 'Template', 'choice', 'recruiter', { choices: CV_LOOK_CHOICES, by: 'both' }),
  // "for a single customer i can have multiple resume format and this option can turned off and on" (Deepak, 31 December 2026): cv-formats.mjs.
  engineOwn('cv', 'gh.formats', 'More than one CV format', 'switch', false, { by: 'server', hint: 'On: a CV that waits can be read in up to three formats, and Approve takes the one that is shown. The template is number 1, and only that one goes by itself.' }),
  engineOwn('cv', 'gh.format_2', 'CV format 2', 'choice', 'none', { choices: [{ value: 'none', label: 'None' }, ...CV_LOOK_CHOICES], by: 'server' }),
  engineOwn('cv', 'gh.format_3', 'CV format 3', 'choice', 'none', { choices: [{ value: 'none', label: 'None' }, ...CV_LOOK_CHOICES], by: 'server' }),
  // "also cover letter if the site is asking" (Deepak, 2 January 2027). An advert seldom says that its form has a box for a letter, so each CV has one ready. The form takes it only where there is a box.
  engineOwn('letter', 'gh.letter', 'Cover letter', 'choice', 'always', { choices: [{ value: 'always', label: 'Always' }, { value: 'asked', label: 'When the advert asks' }, { value: 'never', label: 'Never' }] }),
  engineOwn('letter', 'gh.follow_days', 'Follow up after', 'choice', 7, { choices: [...engineChoices([5, 7, 10, 14], ' days'), { value: 'never', label: 'Never' }], by: 'server' }),
  engineOwn('letter', 'gh.note', 'Notes for the writer', 'text', '', { max: 600 }),
  engineOwn('more', 'resume.file_name', 'File name of the CV', 'choice', '{name}-{code}', { choices: [{ value: '{name}-{code}', label: 'Name-Short name of the company' }, ...engineNames('CV'), { value: '{name}-{company}-{date}', label: 'Name-Company-Date' }] }),
  engineOwn('more', 'resume.letter_name', 'File name of the letter', 'choice', '{name}-Letter-{code}', { choices: [{ value: '{name}-Letter-{code}', label: 'Name-Letter-Short name of the company' }, ...engineNames('Letter')] }),
  engineOwn('more', 'resume.page', 'Paper', 'choice', 'auto', { template: true, choices: [{ value: 'auto', label: 'A4, and Letter for the US and Canada' }, { value: 'A4', label: 'A4' }, { value: 'Letter', label: 'Letter' }] }),
  engineOwn('look', 'resume.font', 'Font', 'choice', null, { choices: ['Calibri', 'Arial', 'Georgia', 'Cambria', 'Garamond', 'Helvetica', 'Times New Roman', 'Verdana'].map((value) => ({ value, label: value })) }),
  engineSizes('body', 'Size of the text', 9.5, 12), engineSizes('name', 'Size of the name', 16, 28), engineSizes('contact', 'Size of the contact line', 9, 11), engineSizes('heading', 'Size of the headings', 10, 15),
  engineSizes('job', 'Size of a job title', 10, 13), engineSizes('company', 'Size of the line under it', 9, 12), engineMargin('top', 'Margin above and below'), engineMargin('side', 'Margin left and right'),
  engineOwn('look', 'resume.space', 'Spacing', 'choice', null, { choices: [{ value: 'tight', label: 'Tight' }, { value: 'normal', label: 'Normal' }, { value: 'airy', label: 'Airy' }] }),
  engineOwn('look', 'resume.name_align', 'Place of the name', 'choice', null, { choices: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }] }),
  engineOwn('look', 'resume.heading_caps', 'Headings in capitals', 'switch', null),
  engineOwn('look', 'resume.heading_line', 'Line under headings', 'switch', null),
  engineOwn('look', 'resume.color', 'Colour of the headings', 'choice', null, { choices: ENGINE_COLOURS }),
  engineOwn('look', 'resume.layout', 'First line of a job', 'choice', null, { choices: [{ value: 'title', label: 'Job title' }, { value: 'role', label: 'Job title and dates' }, { value: 'company', label: 'Company and dates' }] }),
  engineOwn('look', 'resume.color2', 'Colour of the companies', 'choice', null, { choices: ENGINE_COLOURS, hint: 'Where the dates stand in the first line of a job' }),
  ...ENGINE_SECTIONS.filter((entry) => entry.part),
  engineOwn('sections', 'gh.sections', 'Own order', 'order', null, { choices: [['summary', 'Summary'], ['skills', 'Skills'], ['experience', 'Experience'], ['projects', 'Projects'], ['education', 'Education'], ['certifications', 'Certifications']]
    .map(([value, label]) => ({ value, label })), hint: 'Counts before "Order of sections" under CV' }),
  ...ENGINE_SECTIONS.filter((entry) => !entry.part),
  engineOwn('sections', 'resume.contact', 'Contact line', 'list', ['city', 'phone', 'email', 'linkedin', 'website'], { choices: [{ value: 'city', label: 'City' }, { value: 'phone', label: 'Phone' },
    { value: 'email', label: 'Email' }, { value: 'linkedin', label: 'LinkedIn' }, { value: 'website', label: 'Website' }] }),
  engineOwn('sections', 'resume.contact_sep', 'Sign between contact details', 'choice', '  |  ', { choices: [{ value: '  |  ', label: 'Line' }, { value: '  \u00b7  ', label: 'Dot' }, { value: '  -  ', label: 'Dash' }, { value: ', ', label: 'Comma' }] }),
  engineTeam('autoStart', 'Start ready customers by themselves', 'switch', false, { hint: 'In the support hours only, because the customer gets an email' }),
  engineTeam('autoConnect', 'Ask for the Gmail by itself', 'switch', true, { hint: 'The customer gets the connect email at Start and one reminder after 3 days' }),
  engineTeam('autoClose', 'Close a role nobody decided when its advert is closed', 'switch', false),
  engineTeam('studioOpen', 'Scrape Studio\'s look counts as "advert open"', 'switch', true),
  engineTeam('remindHours', 'Remind the team after', 'choice', 4, { choices: engineChoices([2, 3, 4, 8, 24], ' hours'), hint: 'An email to the owner of the queue, about roles that nobody has' }),
  engineTeam('sameJob', 'Same job for at most', 'choice', 2, { choices: [{ value: 1, label: '1 customer' }, ...engineChoices([2, 3, 5], ' customers')] }),
  engineTeam('owner', 'Owner of the queue', 'choice', null, { home: 'crm_settings.applydesk', route: '/api/staff/applydesk/settings' }),
  engineTeam('parallel', 'Customers at once', 'choice', 4, { choices: engineSteps(1, 8, 1), home: 'crm_settings.applydesk', route: '/api/staff/applydesk/settings' }),
  engineTeam('cloudRuns', 'Runs a day', 'number', 50, { min: 0, max: 500, home: 'crm_settings.spend', route: '/api/staff/crm/settings' }),
];
// The looks of the tool as it draws them: applyjet/config/applyjet.json and _MORE in applyjet/tools/docstyle.py. check-cv-templates.mjs compares them.
const cvLook = (font, [name, contact, heading, job, company, body], [top, side], space, align, caps, line, color, layout = 'title', color2 = '000000') => ({ 'resume.font': font, 'resume.size.body': body, 'resume.size.name': name, 'resume.size.contact': contact,
  'resume.size.heading': heading, 'resume.size.job': job, 'resume.size.company': company, 'resume.margin.top': top, 'resume.margin.side': side, 'resume.space': space, 'resume.name_align': align,
  'resume.heading_caps': caps, 'resume.heading_line': line, 'resume.color': color, 'resume.layout': layout, 'resume.color2': color2 });
const CV_LOOKS = {
  gradharbour: cvLook('Calibri', [22, 9.5, 11.5, 11, 10.5, 10.5], [1.4, 1.6], 'normal', 'left', true, true, '1F3864', 'role', '1F3864'),
  classic: cvLook('Calibri', [20, 9.5, 12, 11, 10, 10.5], [1.5, 1.7], 'normal', 'center', true, true, '000000'),
  modern: cvLook('Arial', [20, 9, 12, 10.5, 9.5, 9.5], [1.5, 1.8], 'normal', 'left', false, true, '000000'),
  compact: cvLook('Calibri', [16, 9, 11, 10.5, 9.5, 10], [1.2, 1.4], 'tight', 'center', true, true, '000000'),
  recruiter: cvLook('Arial', [21, 9, 10.5, 10, 10.5, 9.5], [1.4, 1.6], 'normal', 'left', true, true, '157C8E', 'company', '6B21C0'),
};
const ENGINE_BY_KEY = new Map(ENGINE_CATALOGUE.map((entry) => [entry.key, entry]));
const CV_PLACES = ['resume.template', 'gh.format_2', 'gh.format_3']; // the formats of a customer in their order: number 1 is the template itself (cv-formats.mjs)
const engineCustomerKeys = ENGINE_CATALOGUE.filter((entry) => entry.home === 'engine_settings');
const ENGINE_SETTABLE = ENGINE_CATALOGUE.filter((entry) => entry.home !== 'cv_templates'); // what the pages of the settings show
const engineTeamKeys = ENGINE_CATALOGUE.filter((entry) => entry.home === 'crm_settings.engine');

// ---------- One value ----------
const engineHour = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// The value as it is stored, or undefined when it is not one of this setting's.
// one: the value of one customer, which may be one of the lower ones.
function engineValue(entry, value, one = false) {
  if (entry.kind === 'switch') return typeof value === 'boolean' ? value : undefined;
  if (CV_PLACES.includes(entry.key) && typeof value === 'string' && CV_TEMPLATE_ID.test(value)) return value; // that it is there and theirs: engineApply
  if (entry.kind === 'choice') return entry.choices?.some((choice) => choice.value === value) || (one && entry.lower?.includes(value)) ? value : undefined;
  if (entry.kind === 'number') return Number.isInteger(value) && value >= entry.min && value <= entry.max ? value : undefined;
  if (entry.kind === 'text') {
    if (typeof value !== 'string') return undefined;
    const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
    if (!entry.words) return text.length <= entry.max ? text : undefined;
    // A list of words: none of the signs that a title is read without (engineTitleOut), and each word once.
    const seen = new Set(), words = text.split(/[,;\n]/).map((word) => word.replace(/[-"\\/().:|]/g, ' ').replace(/\s+/g, ' ').trim()).filter((word) => /[\p{L}\p{N}]/u.test(word) && !seen.has(word.toLowerCase()) && seen.add(word.toLowerCase())).join(', ');
    return words.length <= entry.max ? words : undefined;
  }
  if (entry.kind === 'list') {
    if (!Array.isArray(value) || !value.length || value.some((item) => !entry.choices.some((choice) => choice.value === item))) return undefined;
    return entry.choices.map((choice) => choice.value).filter((item) => value.includes(item));
  }
  if (entry.kind === 'order') return Array.isArray(value) && value.length === entry.choices.length && entry.choices.every((choice) => value.includes(choice.value)) ? value : undefined;
  if (entry.kind === 'hours') {
    const slot = Array.isArray(value) && value.length === 1 && value[0] && typeof value[0] === 'object' ? value[0] : null;
    if (!slot || typeof slot.start !== 'string' || typeof slot.end !== 'string' || !engineHour.test(slot.start) || !(engineHour.test(slot.end) || slot.end === '24:00') || slot.start >= slot.end) return undefined;
    return [{ start: slot.start, end: slot.end }];
  }
  return undefined;
}

function engineRefusal(entry, one = false) {
  const name = '"' + entry.label + '"';
  if (entry.key === 'resume.limits.ats') return 'The lowest ATS score is one of ' + [...(one ? entry.lower : []), ...entry.choices.map((choice) => choice.value)].join(', ') + '.' + (one ? '' : ' Only an owner sets a lower one, for one customer.');
  if (entry.kind === 'switch') return name + ' is on or off.';
  if (entry.kind === 'text') return name + ' takes up to ' + entry.max + ' characters.';
  if (entry.kind === 'hours') return name + ' needs one start and one end on the same day, for example 08:00 to 22:00.';
  if (entry.kind === 'order') return name + ' names each of these once: ' + entry.choices.map((choice) => choice.label).join(', ') + '.';
  if (entry.kind === 'number') return name + ' is a whole number from ' + entry.min + ' to ' + entry.max + '.';
  return name + (entry.kind === 'list' ? ' needs at least one of: ' : ' is one of: ') + entry.choices.map((choice) => choice.label).join(', ') + '.';
}

// ---------- Many values ----------
// A saved text as an object. Anything else counts as empty.
function engineParse(text) {
  try {
    const value = JSON.parse(text || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

// The values for everybody: { customer, team } with only what was saved and still fits.
function engineShared(text) {
  const saved = engineParse(text);
  const part = (value, entries) => {
    const from = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return Object.fromEntries(entries.filter((entry) => Object.hasOwn(from, entry.key)).map((entry) => [entry.key, engineValue(entry, from[entry.key])]).filter(([, item]) => item !== undefined));
  };
  return { customer: part(saved.customer, engineCustomerKeys), team: part(saved.team, engineTeamKeys) };
}
const engineTeamValues = (shared) => Object.fromEntries(engineTeamKeys.map((entry) => [entry.key, shared.team[entry.key] ?? entry.standard]));

// The finished list for one customer. The goal never lies under the lowest score, also when the two were set in different places.
// The template goes over the values for everybody, and the customer's own single values go over the template. templates: what this customer can
// use (cvTemplatesOf, cv-templates.mjs), needed only where the look matters.
function engineMerge(shared, own, templates = []) {
  const merged = {}, { id, mine: chosen, template } = engineTemplate(shared, own, templates);
  for (const entry of engineCustomerKeys) {
    const mine = Object.hasOwn(own, entry.key) ? engineValue(entry, own[entry.key], true) : undefined;
    // A look of the tool that was chosen for this customer brings its own font, sizes and so on, so those for everybody do not count.
    const value = mine ?? template?.values[entry.key] ?? (chosen && !template && entry.group === 'look' ? undefined : shared.customer[entry.key]) ?? entry.standard;
    if (value !== null) merged[entry.key] = value;
  }
  merged['resume.template'] = template ? 'classic' : id;
  for (const key of CV_PLACES.slice(1)) if (!ENGINE_BY_KEY.get(key).choices.some((choice) => choice.value === merged[key])) merged[key] = 'none'; // the other formats are drawn by GradHarbour: the tool never gets the id of a template of ours
  if (template?.values['gh.style']) merged['gh.style'] = template.values['gh.style'];
  merged['resume.limits.aim'] = Math.max(merged['resume.limits.aim'], merged['resume.limits.ats']);
  return merged;
}

// Which template counts: { id, mine: chosen for this customer, template: the row when it is one of ours }. One that is gone or somebody else's counts as not chosen.
function engineTemplate(shared, own, templates) {
  const entry = ENGINE_BY_KEY.get('resume.template');
  for (const [id, mine] of [[own[entry.key], true], [shared.customer[entry.key], false]]) {
    const template = templates.find((item) => item.id === id);
    if (template || entry.choices.some((choice) => choice.value === id)) return { id, mine, template };
  }
  return { id: entry.standard, mine: false };
}

// Puts a change into what is saved: { key: value }, null takes a value away. Refuses a key it does not know and a value outside the
// choices. entries: the settings this place holds. one: for one customer alone (engineValue).
function engineChange(saved, change, entries, one = false) {
  if (!change || typeof change !== 'object' || Array.isArray(change) || !Object.keys(change).length) fail(422, 'Send the settings to change.');
  const next = { ...saved };
  for (const [key, value] of Object.entries(change)) {
    const entry = ENGINE_BY_KEY.get(key);
    if (!entry) fail(422, 'There is no setting "' + key.slice(0, 60) + '".');
    if (!entries.includes(entry)) fail(422, '"' + entry.label + '" is not changed here.');
    if (value === null) { delete next[key]; continue; }
    const clean = engineValue(entry, value, one);
    if (clean === undefined) fail(422, engineRefusal(entry, one));
    next[key] = clean;
  }
  if (JSON.stringify(next).length > ENGINE_JSON_MAX) fail(422, 'These settings are too long to keep.');
  return next;
}

// The goal may not lie under the lowest score. shared and own as they will be after the change.
function engineScoresFit(shared, own = {}) {
  const of = (key) => own[key] ?? shared.customer[key] ?? ENGINE_BY_KEY.get(key).standard;
  return of('resume.limits.aim') >= of('resume.limits.ats');
}
const ENGINE_GOAL_LOW = 'The goal of the ATS score cannot be under the lowest score.';

// ---------- Reading ----------
const engineSharedRow = (db) => stmt(db, "SELECT value, updated_by AS updatedBy, updated_at AS updatedAt FROM crm_settings WHERE key = 'engine'").first();
const ENGINE_OWN_COLUMNS = 'settings_json AS settingsJson, version, updated_by AS updatedBy, updated_at AS updatedAt';
const engineOwnRow = (db, id) => stmt(db, `SELECT ${ENGINE_OWN_COLUMNS} FROM engine_settings WHERE candidate_id = ?`, id).first();

// settingsRev: a short text the tool only compares. It changes when anything the tool works by changes. Everything in it exists already,
// so nothing extra is written. ENGINE_REV reads the parts for the customer `c`; engineRev puts them together. services: the live ones.
const ENGINE_REV = `(SELECT revision FROM application_permissions WHERE candidate_id = c.id) AS revPermission,
  (SELECT version FROM applydesk_autopilot WHERE candidate_id = c.id) AS revSwitch,
  (SELECT version FROM engine_settings WHERE candidate_id = c.id) AS revSettings,
  (SELECT weekly_goal FROM candidate_search_preferences WHERE candidate_id = c.id) AS revGoal,
  (SELECT substr(id, 1, 8) FROM candidate_cvs WHERE candidate_id = c.id) AS revCv,
  (SELECT version FROM customer_facts WHERE candidate_id = c.id) AS revFacts,
  (SELECT jobs_at FROM customer_addresses WHERE candidate_id = c.id) AS revAddress, (SELECT SUM(number) FROM writer_rules) AS revRules`;
function engineRev(parts, services, sharedAt) {
  const last = services.map((live) => live.expiresOn).sort().at(-1) || '';
  return ['p' + (parts.revPermission ?? 0), 'a' + (parts.revSwitch ?? 0), 'e' + (parts.revSettings ?? 0), 'g' + (parts.revGoal ?? 0), 'c' + (parts.revCv || 0),
    's' + services.length + (last && '-' + last.replaceAll('-', '')), 'f' + (parts.revFacts ?? 0), ...(parts.revAddress ? ['m' + Math.floor(Date.parse(parts.revAddress) / 1000).toString(36)] : []), ...(parts.revRules ? ['w' + parts.revRules] : []), 'd' + (Date.parse(sharedAt || '') || 0).toString(36)].join('.').slice(0, 64);
}

// The parts of it that can change what a CV may say: the form, the CV, the facts, the settings and the writer's rules. Not the switch, the goal or the services.
const engineCvRev = (rev) => String(rev || '').split('.').filter((part) => /^[pcfewd]/.test(part)).join('.');

// One setting of a customer as SQL: their own value, else the one for everybody, else the standard.
const engineOf = (key) => (customer) => `COALESCE((SELECT json_extract(jo.settings_json, '$."${key}"') FROM engine_settings jo WHERE jo.candidate_id = ${customer}),
  (SELECT json_extract(ja.value, '$.customer."${key}"') FROM crm_settings ja WHERE ja.key = 'engine'), ${JSON.stringify(ENGINE_BY_KEY.get(key).standard).replaceAll('"', "'")})`;
const engineJobDays = engineOf('gh.job_days'), engineMinFit = engineOf('schedule.min_fit'), engineTitleOnly = engineOf('gh.title_only'), engineTitleNever = engineOf('gh.title_never'); // the job filter
// Does the job filter leave this title out? As SQL for roles on the list, and as titleLeftOut for jobs that were found. A word counts whole, also with an "s" behind it, so "intern" is not "internal".
// The words are kept without those signs (engineValue), and the title is read in a row of its own: an expression may be 100 levels deep here and no deeper.
const engineTitleRow = (title) => `(SELECT lower(${['-', '/', '(', ')', ',', '.', ':'].reduce((sql, sign) => `replace(${sql}, '${sign}', ' ')`, title)} || ' ') AS t) tt`;
const ENGINE_TITLE_HAS = "max(instr(' ' || tt.t, ' ' || lower(tw.value) || ' '), instr(' ' || tt.t, ' ' || lower(tw.value) || 's ')) > 0";
const engineTitleWords = (list) => `json_each('["' || replace(${list}, ', ', '","') || '"]') tw`; // an empty list is one empty word
const engineTitleOut = (title, customer) => `(NOT EXISTS (SELECT 1 FROM ${engineTitleWords(engineTitleOnly(customer))} CROSS JOIN ${engineTitleRow(title)} WHERE tw.value = '' OR ${ENGINE_TITLE_HAS})
  OR EXISTS (SELECT 1 FROM ${engineTitleWords(engineTitleNever(customer))} CROSS JOIN ${engineTitleRow(title)} WHERE tw.value <> '' AND ${ENGINE_TITLE_HAS}))`;
// The job filter as the pages of the app show it, out of the finished list.
const engineFilter = (settings) => ({ days: settings['gh.job_days'], fit: settings['schedule.min_fit'], only: settings['gh.title_only'], never: settings['gh.title_never'] });
const titleWords = (text) => String(text || '').split(',').map((word) => jfWords(word)).filter((word) => word.trim());
function titleLeftOut(title, { only, never }) {
  const line = jfWords(title), has = (word) => line.includes(word) || line.includes(word.trimEnd() + 's ');
  return never.some(has) || (only.length > 0 && !only.some(has));
}
// After how many days without an answer the team follows up with an employer (gh.follow_days), as SQL: the customer's own value, else the
// one for everybody, else the standard. It gives a number, or 'never', from which date() makes no date. customer: SQL of the customer's id.
const engineFollowDays = (customer) => `COALESCE((SELECT json_extract(fo.settings_json, '$."gh.follow_days"') FROM engine_settings fo WHERE fo.candidate_id = ${customer}),
  (SELECT json_extract(fa.value, '$.customer."gh.follow_days"') FROM crm_settings fa WHERE fa.key = 'engine'), ${ENGINE_BY_KEY.get('gh.follow_days').standard})`;
