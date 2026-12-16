// The starter knowledge library (Operations > Workflow > Knowledge library > Load starter library). Written from what the
// site says on 10 Dec 2026: dist/faq.html, dist/refunds.html, dist/data-privacy.html, dist/services.html, dist/book-call.html
// and the reply templates in CRM_DEFAULTS (crm.mjs). Loading inserts the missing ids as drafts; an owner reviews and
// publishes each one. Live values are placeholders ({call_minutes}, {company_email}, ...), never typed in.
const KB_SEED_FAQ = [
  ['who-for', 'services', 'Who is GradHarbour for?', 'Anyone looking for a job in Ireland, whether it is your first role, a new field or a step up.'],
  ['get-started', 'how-it-works', 'How do I get started?', 'Take the two-minute fit check, or pick a time for a free intro call. You can also create your account now and upload your CV.'],
  ['cost', 'prices', 'How much does it cost?', 'You get a written quote before any work starts. The fit check and intro call are free.'],
  ['one-service', 'services', 'Can I buy just one service?', 'Yes. Choose a CV Rewrite or LinkedIn Profile Optimisation on its own, or the Career Launch Package.'],
  ['countries', 'services', 'Which countries do you cover?', 'Ireland only.'],
  ['approve-each', 'how-it-works', 'Who decides which jobs you apply to?', 'Our team does, within the job titles and places you set, and a named team member checks each application before it goes out. You see every role in your dashboard, and you can pause or withdraw permission at any time.'],
  ['apply-for-me', 'how-it-works', 'Can you apply for jobs on my behalf?', 'Yes, it is our main service. Where the employer allows it, we apply within the permission you give us. Otherwise we prepare everything and you send it.'],
  ['cv-checker', 'data', 'What happens to my CV in the CV checker?', 'The checker reads your file on your device and never sends it to us.'],
  ['trust', 'other', 'Is GradHarbour a real company I can trust?', 'We are a career support service, not a recruitment or employment agency. Meet us first on a free intro call: {booking_link}'],
];

const KB_SEED_POLICIES = [
  ['refunds', 'refunds', 'Refunds and cancellation', 'Can I cancel, and do you give refunds?',
    'If you buy online you have the cancellation rights consumer law gives you. Your written quote says how to cancel and by when. If you ask us to start within the cancellation period and then cancel, you pay only for the work already done. If you get no interview invitation during your agreed Application Support period, we refund what you paid for Application Support. The full terms, with what counts as an invitation, are at {site}/refunds. To cancel, email {company_email} or use the contact form.',
    '/refunds', ['dist/refunds.html', 'dist/faq.html', 'dist/terms.html']],
  ['data-use', 'data', 'What we do with your data', 'What do you do with my data?',
    'We store your name, email, profile, job preferences, CVs, the roles we apply to or skip for you, any job-site logins you give us (kept encrypted), and messages with us. Only you and authorised GradHarbour staff see it; when we apply for a job for you, that application goes to the employer or its application provider. Website messages are kept for up to {retention_days} days; account data until you close your account or ask us to delete it. Job-site logins are deleted 30 days after your service ends, or sooner if you ask. We never sell your data. You can export or delete it from your dashboard, or email {company_email}.',
    '/data-privacy', ['dist/data-privacy.html', 'dist/privacy.html', 'dist/faq.html']],
  ['visa-questions', 'visa', 'Visa and immigration questions', 'Do you give visa or immigration advice?',
    'No. We point you to official sources such as https://www.irishimmigration.ie and refer you to a regulated adviser.',
    '/terms', ['dist/faq.html', 'dist/terms.html']],
];

const KB_SEED_SERVICES = [
  ['application-support', 'We pick the roles and apply for you, with a CV tailored to each. Where the employer allows it, we submit within the permission you give; otherwise we prepare the materials for you. You track it all in your dashboard.'],
  ['job-search', 'Find the roles worth your time: role titles, employers and places in Ireland that fit your experience, and a realistic search plan.'],
  ['interview-prep', 'Practise answers from your own examples. Bring the job description and format, and we work through likely questions and what to read.'],
  ['cv-rewrite', 'Your summary and bullets rewritten around real evidence. You get an editable CV for your target role, with one round of revisions.'],
  ['linkedin', 'Your headline, About and the key entries recruiters notice. You get copy you review and publish from your own account.'],
  ['career-launch', 'One clear story across CV, LinkedIn and interview: a CV Rewrite, LinkedIn Profile Optimisation, a cover letter for one vacancy and a mock interview with feedback.'],
];

const KB_SEED_FACTS = [
  ['booking-call', 'booking', 'Free intro call', 'Intro calls last {call_minutes} minutes, {booking_hours}, on Google Meet. They are free, confirmed straight away by email, and closed on Irish public holidays. No payment is taken on the call; any quote comes in writing afterwards. Book here: {booking_link}'],
  ['area', 'services', 'Where we work', 'GradHarbour works with job seekers in Ireland only.'],
  ['contact', 'other', 'How to reach us', 'Email {company_email}, use the contact form on {site}, or book a free intro call: {booking_link}'],
];

// One library entry with every field set.
const knowledgeEntry = (id, kind, topic, title, extra) => ({ id, kind, topic, title, service_id: null, channel: null, subject: '', surfaces: [],
  bot_mode: 'answer', question: '', answer: '', short: '', legal_anchor: '', also_on: [], match: '', ...extra });

function knowledgeSeed() {
  const entry = knowledgeEntry;
  let sort = 0;
  const next = () => (sort += 10);
  return [
    ...KB_SEED_FAQ.map(([id, topic, question, answer]) => entry(id, 'faq', topic, question, { question, answer, surfaces: ['faq', 'bot'], sort: next() })),
    ...KB_SEED_POLICIES.map(([id, topic, title, question, answer, legal, alsoOn]) => entry(id, 'policy', topic, title,
      { question, answer, legal_anchor: legal, also_on: alsoOn, surfaces: ['faq', 'bot', 'site'], bot_mode: id === 'visa-questions' ? 'handoff' : 'answer',
        match: id === 'visa-questions' ? 'visa, stamp, permission, immigration, irp, gnib' : '', sort: next() })),
    ...KB_SEED_SERVICES.map(([id, answer]) => entry(id, 'service', 'services', SERVICE_ACCESS.get(id) || id,
      { service_id: id, answer, surfaces: ['site', 'bot'], sort: next() })),
    ...KB_SEED_FACTS.map(([id, topic, title, answer]) => entry(id, 'fact', topic, title, { answer, surfaces: ['bot', 'site'], sort: next() })),
    ...CRM_DEFAULTS.templates.items.map((item) => entry(item.id, 'template', item.channel === 'whatsapp' ? 'greeting' : 'other', item.name,
      { channel: item.channel, subject: item.subject, answer: item.body, surfaces: ['templates'], sort: next() })),
  ];
}
