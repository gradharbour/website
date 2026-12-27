// The choices of the team's drop-downs (staff-pick.js), in one place. They are suggestions: whatever else a customer said can be typed,
// and an answer that is not here stays as it is. The words are what is saved, because the server compares words (serviceReason in
// application-service.mjs). Customers can look for work anywhere, so nothing here is only for one country.
const inWords = (type, codes) => {
  let names;
  try { names = new Intl.DisplayNames(['en'], { type, fallback: 'none' }); } catch { return []; } // a browser without them: what is needed is typed
  return codes.split(' ').map((code) => names.of(code)).filter(Boolean).sort((a, b) => a.localeCompare(b));
};
export const LANGUAGES = inWords('language', 'af am ar az be bg bn bs ca cs cy da de el en es et eu fa fi fil fr ga gl gu ha he hi hr hu hy id ig is it ja ka kk km kn ko ku ky lb lo lt lv mk ml mn mr ms mt my ne nl no or pa pl ps pt ro ru rw si sk sl so sq sr sv sw ta te tg th ti tk tr uk ur uz vi xh yo yue zh zu');
export const COUNTRIES = inWords('region', 'AE AR AT AU BE BG BR CA CH CL CO CY CZ DE DK EE EG ES FI FR GB GR HR HU ID IE IL IN IS IT JP KE KR LT LU LV MA MT MX MY NG NL NO NZ PH PL PT QA RO RS SA SE SG SI SK TH TR TW UA US VN ZA');
const IRISH = ['Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford', 'Kilkenny', 'Sligo', 'Athlone', 'Dundalk', 'Drogheda', 'Letterkenny', 'Tralee', 'Wexford', 'Carlow', 'Cavan', 'Clare', 'Donegal', 'Kerry', 'Kildare',
  'Laois', 'Leitrim', 'Longford', 'Louth', 'Mayo', 'Meath', 'Monaghan', 'Offaly', 'Roscommon', 'Tipperary', 'Westmeath', 'Wicklow', 'Belfast'];
const CITIES = ['Amsterdam', 'Athens', 'Barcelona', 'Bengaluru', 'Berlin', 'Birmingham', 'Boston', 'Bristol', 'Brussels', 'Bucharest', 'Budapest', 'Cambridge', 'Chicago', 'Cologne', 'Copenhagen', 'Delhi', 'Dubai', 'Edinburgh',
  'Frankfurt', 'Geneva', 'Glasgow', 'Hamburg', 'Helsinki', 'Hong Kong', 'Hyderabad', 'Kraków', 'Leeds', 'Lisbon', 'London', 'Lyon', 'Madrid', 'Manchester', 'Melbourne', 'Milan', 'Mumbai', 'Munich', 'New York', 'Oslo', 'Oxford', 'Paris',
  'Porto', 'Prague', 'Rome', 'Rotterdam', 'San Francisco', 'Singapore', 'Stockholm', 'Stuttgart', 'Sydney', 'Toronto', 'Valencia', 'Vancouver', 'Vienna', 'Warsaw', 'Zurich'];
export const TOWNS = [...IRISH, ...CITIES];
export const PLACES = [...new Set([...TOWNS, ...COUNTRIES])]; // Singapore is both
export const ROLES = ['Account Executive', 'Account Manager', 'Accountant', 'Administrator', 'Audit Associate', 'Backend Developer', 'Biomedical Engineer', 'Business Analyst', 'Business Development Representative', 'Civil Engineer',
  'Cloud Engineer', 'Compliance Analyst', 'Content Writer', 'Customer Success Manager', 'Customer Support Specialist', 'Cyber Security Analyst', 'Data Analyst', 'Data Engineer', 'Data Scientist', 'DevOps Engineer',
  'Digital Marketing Executive', 'Electrical Engineer', 'Financial Analyst', 'Frontend Developer', 'Full Stack Developer', 'Fund Accountant', 'Graduate Engineer', 'Graphic Designer', 'HR Generalist', 'IT Support Specialist',
  'Lab Analyst', 'Machine Learning Engineer', 'Manufacturing Engineer', 'Marketing Executive', 'Mechanical Engineer', 'Network Engineer', 'Operations Analyst', 'Pharmacist', 'Process Engineer', 'Procurement Specialist',
  'Product Manager', 'Product Owner', 'Project Coordinator', 'Project Manager', 'QA Engineer', 'Quality Engineer', 'Quantity Surveyor', 'Recruiter', 'Regulatory Affairs Associate', 'Research Assistant', 'Risk Analyst',
  'Sales Development Representative', 'Social Media Executive', 'Software Engineer', 'Supply Chain Analyst', 'Tax Associate', 'UX Designer', 'Validation Engineer', 'Web Developer'];
export const INDUSTRIES = ['Aviation', 'Banking', 'Biotechnology', 'Construction', 'Consulting', 'Consumer goods', 'Education', 'Energy', 'Engineering', 'Finance', 'Food and drink', 'Healthcare', 'Hospitality', 'Insurance', 'Law', 'Logistics',
  'Manufacturing', 'Marketing and media', 'Medical devices', 'Non-profit', 'Pharmaceuticals', 'Property', 'Public sector', 'Retail', 'Software', 'Technology', 'Telecommunications', 'Travel'];
export const EMPLOYMENT = ['Full time', 'Part time', 'Permanent', 'Fixed term', 'Contract', 'Temporary', 'Internship'];
export const PROGRAMMES = ['Graduate programme', 'Internship', 'Placement year', 'Apprenticeship', 'Traineeship', 'Returner programme'];
export const TIMES = ['Any time', 'Weekdays', 'Weekday mornings', 'Weekday afternoons', 'Weekday evenings', 'Lunchtime', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Weekends'];
export const SUBJECTS = ['Accounting', 'Artificial Intelligence', 'Biochemistry', 'Biomedical Engineering', 'Biotechnology', 'Business', 'Business Analytics', 'Chemical Engineering', 'Chemistry', 'Civil Engineering', 'Computer Science', 'Construction Management',
  'Cyber Security', 'Data Analytics', 'Data Science', 'Digital Marketing', 'Economics', 'Education', 'Electrical Engineering', 'Electronic Engineering', 'Environmental Science', 'Finance', 'Food Science', 'Human Resources',
  'Information Systems', 'International Business', 'Law', 'Management', 'Marketing', 'Mathematics', 'Mechanical Engineering', 'Nursing', 'Pharmaceutical Science', 'Pharmacy', 'Physics', 'Project Management', 'Psychology',
  'Public Health', 'Software Engineering', 'Statistics', 'Supply Chain Management'];
// What can be wrong with a job account of a customer.
export const ACCOUNT_TROUBLE = ['The password was changed', 'The password does not work', 'The account is locked', 'It asks for a code', 'The site wants an identity check', 'The customer must accept new terms', 'There is no account with this email'];
// How fast the team answers. It ends the sentence "We aim to reply by email ...".
export const REPLY_TIMES = ['within 4 hours', 'within one working day', 'within two working days'];

// What a field of an automation can hold, for the fields the server sends no list for (automationFilterValues in automations.mjs). The
// codes are the ones the server writes: CRM_CHANNELS (crm.mjs), FUNNEL_SERVICES (funnel.mjs), the CHECKs of funnel_leads and intro_calls,
// and the reasons in whatsapp.mjs. check-automations.mjs compares them.
export const FILTER_VALUES = {
  'enquiry.created': { source: [['linkedin', 'LinkedIn'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['x', 'X'], ['whatsapp', 'WhatsApp'], ['tiktok', 'TikTok'], ['reddit', 'Reddit'],
    ['search', 'Search engine'], ['email', 'Email'], ['ads', 'Paid ads'], ['referral', 'Other website'], ['direct', 'Direct or unknown']] },
  'fitcheck.created': { source: [['fit-check', 'Fit check'], ['cv-check', 'CV check']],
    recommended_service: [['application-support', 'Application Support'], ['linkedin', 'LinkedIn Profile Optimisation'], ['cv', 'CV Rewrite (no longer offered)'], ['career-launch-package', 'Career Launch Package (no longer offered)']] },
  'call.booked': { kind: [['intro', 'Intro call'], ['session', '1-on-1 session']] },
  'whatsapp.handoff': { reason: [['Asked for a person'], ['No answer in the library'], ['The automatic assistant is off'], ['Daily AI answer limit reached']].map(([text]) => [text, text]) },
};
