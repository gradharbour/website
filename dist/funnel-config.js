// One place for the public offer shown by the fit check and the price section.
// showPrices stays false until Akshay confirms the offer and prices (COMPANY.md).
// While it is false, every service shows "Get a written quote", as the site does today.
window.GH_FUNNEL = Object.freeze({
  showPrices: false,
  currency: 'EUR',
  // WhatsApp number in international format without + or spaces, e.g. '3538xxxxxxxx'. Empty hides the button.
  whatsappNumber: '',
  // Founding-member offer. Off until Akshay approves the wording, the number of places and the end date.
  foundingOffer: { show: false, title: 'Founding member places', text: 'PLACEHOLDER - not approved. Describe the offer here.', places: null, until: '' },
  // Real testimonials only: written permission, dated, unedited in substance (docs/compliance.md). Empty renders nothing.
  // Shape: { quote: '', name: '', detail: 'MSc Data Analytics, 2026', permissionDate: 'YYYY-MM-DD' }
  testimonials: [],
  // Company details for the site footer. TODO(Akshay): fill in from the CRO registration. Never guess.
  // An empty value is not shown on the live site; on 127.0.0.1 or localhost the footer shows it as a TODO so it is not forgotten.
  company: { legalName: '', croNumber: '', registeredAddress: '', location: '' },
  services: [
    { key: 'cv', name: 'CV Rewrite', summary: 'An editable CV tailored to your target role, with one round of revisions.',
      price: 99, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=cv' },
    { key: 'linkedin', name: 'LinkedIn Profile Optimisation', summary: 'A rewritten headline, About section and key experience entries you publish yourself.',
      price: 79, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=linkedin' },
    { key: 'career-launch-package', name: 'Career Launch Package', summary: 'CV Rewrite and LinkedIn Profile Optimisation, a cover letter for one vacancy and a mock interview.',
      price: 199, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=career-launch-package', featured: true },
    { key: 'application-support', name: 'Application support', summary: 'We pick the roles and apply for you, with a CV tailored to each. A named team member checks each one first.',
      price: null, priceNote: 'PLACEHOLDER - quote only until release approval', quote: '/contact?service=application-support' },
  ],
});
