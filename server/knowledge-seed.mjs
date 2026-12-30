// The starter knowledge library (Operations > Workflow > Knowledge library > Load starter library). Written from what the
// site says on 16 Dec 2026, after #91 (the team decides which roles to apply for; job accounts): dist/faq.html,
// dist/terms.html, dist/refunds.html, dist/data-privacy.html, dist/services.html, dist/book-call.html and the reply
// templates in CRM_DEFAULTS (crm.mjs). Loading inserts the missing ids as drafts; an owner reviews and publishes each one.
// Live values are placeholders ({call_minutes}, {company_email}, ...), never typed in. Prices stay out.
const KB_SEED_FAQ = [
  ['who-for', 'services', 'Who is GradHarbour for?', 'Anyone looking for a job, whether it is your first role, a new field or a step up.'],
  ['get-started', 'how-it-works', 'How do I get started?', 'Take the two-minute fit check, or pick a time for a free intro call. You can also create your account now and upload your CV. Fit check: {fit_check_link} Intro call: {booking_link}'],
  ['cost', 'prices', 'How much does it cost?', 'You get a written quote with the scope, price and start date before any work starts. The fit check and intro call are free.'],
  ['one-service', 'services', 'Can I buy just one service?', 'Yes. You can buy any of our four on its own: Application Support, which includes a CV tailored to every job, LinkedIn Profile Optimisation, LinkedIn Daily Posts and HR Email Outreach.'],
  ['countries', 'services', 'Which countries do you cover?', 'Any country. Tell us where you want to work and our team searches there.'],
  ['who-decides', 'how-it-works', 'Who decides which jobs you apply to?', 'Our team does, within the job titles, places and other preferences you set, and a named team member checks each role and its tailored CV before it goes out. You see every role in your dashboard, and you can pause or stop applications at any time.'],
  ['job-logins', 'account', 'Do you need my LinkedIn or Indeed login?', 'Only if you want us to apply through those sites, or to update your LinkedIn profile or post there for you. A team member signs in by hand, never software. The login is stored encrypted, every look at it is logged, and it is deleted 30 days after your service ends. You can say no and apply there yourself.'],
  ['apply-for-me', 'how-it-works', 'Can you apply for jobs on my behalf?', 'Yes, it is our main service. Where the employer allows it, we send the application for you. Otherwise we prepare everything and you send it.'],
  ['never-invent', 'how-it-works', 'Will you add anything to my CV that is not true?', 'No. We never add experience, qualifications or other facts you have not given us. We tailor how your real experience is written for each role.'],
  ['pause-withdraw', 'account', 'Can I pause or stop the applications?', 'Yes. In your dashboard, under Details, choose Pause or Stop at any time, and start again there when you want. It does not undo applications already sent.'],
  ['track-applications', 'account', 'Where can I see my applications?', 'In your dashboard. Every role we apply to for you shows there, with any employer replies.'],
  ['cv-checker', 'data', 'What happens to my CV in the CV checker?', 'The checker reads your file on your device and never sends it to us. If you ask us to email your results, we receive your score and list of fixes, not your CV.'],
  ['trust', 'other', 'Is GradHarbour a real company I can trust?', 'We are a career support service, not a recruitment or employment agency. Meet us first on a free intro call: {booking_link}'],
];

const KB_SEED_POLICIES = [
  ['how-we-apply', 'how-it-works', 'How we apply for you', 'How do you choose and send my applications?',
    'Our team decides which roles to apply for, within the job titles, places and other preferences you set. A named member of our team checks each role and its tailored CV before we submit it. We never add experience, qualifications or other facts you have not given us. Every role shows in your dashboard. You can pause or stop applications there at any time. That does not undo applications already sent.',
    '/terms#how-we-apply', ['dist/terms.html', 'dist/faq.html', 'dist/data-privacy.html']],
  ['job-accounts', 'account', 'Your job accounts', 'What happens if I give you a job site login?',
    'If you give us the login for a job account, such as your job email, LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie or an employer portal, a member of our team signs in to it by hand to apply and to follow up on replies. Our software never signs in to job sites for you. We fill in each application form with your details and CV, and a named team member checks and approves every application before it is sent. We keep the login encrypted, log every time a team member views it, and delete it 30 days after your service ends, or sooner if you ask. Some sites ask for extra checks, or limit an account used from a new device or by another person, and their own terms may not allow it. You can refuse or take back access at any time.',
    '/terms#job-accounts', ['dist/terms.html', 'dist/faq.html', 'dist/privacy.html']],
  ['interview-guarantee', 'refunds', 'Our Interview Guarantee', 'What if I get no interviews?',
    'We guarantee you will receive at least one interview invitation during your agreed Application Support period from the jobs we apply to on your behalf. If you receive zero interview invitations in that period, you get back 100% of what you paid for Application Support. An invitation from the employer, or a recruiter acting for it, to a phone screen, video call, recorded video interview or in-person interview counts, whether or not you accept it. An online test on its own, an automatic reply or a request for more information does not, and jobs you applied to yourself are not counted. Ask within 14 days after your support period ends: use the contact form and choose Refund or cancellation, or email {company_email} with the subject "Interview refund" from your account address. We reply within 5 working days, and if you qualify the refund reaches the card or account you paid with within 14 days of our reply. The guarantee covers only the Application Support fee, not LinkedIn Profile Optimisation, LinkedIn Daily Posts, HR Email Outreach or any other service, and it does not affect your consumer rights.',
    '/refunds', ['dist/refunds.html', 'dist/terms.html', 'dist/faq.html']],
  ['refunds', 'refunds', 'Refunds and cancellation', 'Can I cancel, and do you give refunds?',
    'If you buy online, consumer law gives you a 14-day cancellation period, starting on the day you agree to the service. Your written quote says how to cancel and by when. If you ask us to start within the cancellation period and then cancel, you pay only for the work already done. To cancel, email {company_email} or use the contact form. If we owe you money, it goes back to the card or account you paid with within 14 days of your cancellation. Apart from the Interview Guarantee for Application Support, your fee is for the work we do, not for a hiring result.',
    '/refunds', ['dist/refunds.html', 'dist/faq.html', 'dist/terms.html']],
  ['data-use', 'data', 'What we do with your data', 'What do you do with my data?',
    'We store your name, email, profile, job preferences, CVs, the roles we apply to or skip for you, any job-site logins you give us (kept encrypted) and messages with us. Only you and authorised GradHarbour staff see it; when we apply for a job for you, that application goes to the employer or its application provider. Website messages are kept for up to {retention_days} days; account data until you close your account or ask us to delete it, and an account that never had a service and that nobody has logged in to for at least 3 months may go sooner, 28 days after we email you; job-site logins are deleted 30 days after your service ends. We never sell your data and use no advertising trackers. In your dashboard, under Details, you can download your records or delete your account; without an account, email {company_email}. We reply within one month.',
    '/data-privacy', ['dist/data-privacy.html', 'dist/privacy.html', 'dist/faq.html']],
  ['visa-questions', 'visa', 'Visa and immigration questions', 'Do you give visa or immigration advice?',
    'No. We point you to official sources such as https://www.irishimmigration.ie and refer you to a regulated adviser.',
    '/terms', ['dist/faq.html', 'dist/terms.html']],
];

const KB_SEED_SERVICES = [
  ['application-support', 'We find the right roles, tailor your CV to every job and apply for you. We agree which steps we handle. Where the employer allows it, we send the application for you; otherwise we prepare the materials for you. You track it all in your dashboard.'],
  ['linkedin', 'Your headline, About and the key entries recruiters notice. We agree the new text with you first, then our team updates your profile.'],
  ['linkedin-posts', 'A fresh post for every day, in your own voice, so your profile stays active. Each post is built on your real skills and projects. We agree the topics with you first, then our team writes and publishes the posts.'],
  ['hr-outreach', 'Short, personal emails that introduce you to HR teams where you want to work. Each email is written for one company. We agree the companies with you first, then our team writes and sends the emails. An email is an introduction: whether a company replies is up to the company.'],
];

const KB_SEED_FACTS = [
  ['booking-call', 'booking', 'Free intro call', 'Intro calls last {call_minutes} minutes, {booking_hours}, on Google Meet. They are free, confirmed straight away by email, and closed on Irish public holidays. No payment is taken on the call; any quote comes in writing afterwards. Book here: {booking_link}'],
  ['area', 'services', 'Where we work', 'GradHarbour works with job seekers in any country.'],
  ['not-agency', 'other', 'What we are not', 'GradHarbour is a career support service, not a recruitment or employment agency: we do not find, offer or arrange jobs, and hiring decisions are made by employers alone. We do not give immigration advice.'],
  ['search-plan', 'services', 'Free 90-day search plan', 'A free plan on our Services page, in three stages. Days 1 to 14: pick two job titles and one or two cities, save live adverts and match each key skill to an example. Days 15 to 45: tailor your CV, most relevant experience first and one achievement per bullet. Days 46 to 90: log each application, check replies weekly and do more of what gets interviews. {site}/services'],
  ['contact', 'other', 'How to reach us', 'Email {company_email}, use the contact form on {site}, or book a free intro call: {booking_link}'],
];

// Words that bring an answer up on WhatsApp (docs/WHATSAPP.md): the longest matching phrase wins, whole words only.
const KB_SEED_MATCH = {
  'get-started': 'get started, how do i start, sign up',
  cost: 'price, prices, cost, how much, fee, fees, quote, pay',
  'one-service': 'just one service, only cv, only linkedin, one service',
  countries: 'country, countries, uk, abroad, outside ireland',
  'who-decides': 'who decides, who picks, which jobs, choose jobs, pick jobs, approve',
  'job-logins': 'login, log in, password, linkedin login, indeed login, my account details',
  'apply-for-me': 'apply for me, apply on my behalf, do you apply',
  'never-invent': 'lie, fake, made up, add experience',
  'pause-withdraw': 'pause, stop applications, withdraw, stop applying',
  'track-applications': 'my applications, where are my applications, track, status',
  'cv-checker': 'cv checker, cv check, score',
  trust: 'scam, legit, trust, real company',
  'interview-guarantee': 'guarantee, no interviews, zero interviews, interview refund',
  refunds: 'refund, cancel, cancellation, money back',
  'data-use': 'data, privacy, gdpr, delete my data, delete my account',
  'visa-questions': 'visa, stamp, permission, immigration, irp, gnib',
  'booking-call': 'call, book a call, intro call, meeting, talk to someone',
  contact: 'email, contact, reach you, phone',
  'search-plan': '90 day, search plan, free plan',
};

// One library entry with every field set.
const knowledgeEntry = (id, kind, topic, title, extra) => ({ id, kind, topic, title, service_id: null, channel: null, subject: '', surfaces: [],
  bot_mode: 'answer', question: '', answer: '', short: '', legal_anchor: '', also_on: [], match: '', ...extra });

function knowledgeSeed() {
  const entry = (id, kind, topic, title, extra) => knowledgeEntry(id, kind, topic, title, { match: KB_SEED_MATCH[id] || '', ...extra });
  let sort = 0;
  const next = () => (sort += 10);
  return [
    ...KB_SEED_FAQ.map(([id, topic, question, answer]) => entry(id, 'faq', topic, question, { question, answer, surfaces: ['faq', 'bot'], sort: next() })),
    // Refund questions go to a person: the team checks the jobs and replies before any money moves.
    ...KB_SEED_POLICIES.map(([id, topic, title, question, answer, legal, alsoOn]) => entry(id, 'policy', topic, title,
      { question, answer, legal_anchor: legal, also_on: alsoOn, surfaces: ['faq', 'bot', 'site'],
        bot_mode: ['visa-questions', 'interview-guarantee', 'refunds'].includes(id) ? 'handoff' : 'answer', sort: next() })),
    ...KB_SEED_SERVICES.map(([id, answer]) => entry(id, 'service', 'services', SERVICE_ACCESS.get(id) || id,
      { service_id: id, answer, surfaces: ['site', 'bot'], sort: next() })),
    ...KB_SEED_FACTS.map(([id, topic, title, answer]) => entry(id, 'fact', topic, title, { answer, surfaces: ['bot', 'site'], sort: next() })),
    ...CRM_DEFAULTS.templates.items.map((item) => entry(item.id, 'template', item.channel === 'whatsapp' ? 'greeting' : 'other', item.name,
      { channel: item.channel, subject: item.subject, answer: item.body, surfaces: ['templates'], sort: next() })),
  ];
}
