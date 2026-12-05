// One place for the public offer shown by the fit check and the price section.
// showPrices stays false until Akshay confirms the offer and prices (COMPANY.md).
// While it is false, every service shows "Get a written quote", as the site does today.
window.GH_FUNNEL = Object.freeze({
  showPrices: false,
  currency: 'EUR',
  // WhatsApp number in international format without + or spaces, e.g. '3538xxxxxxxx'. Empty hides the button.
  whatsappNumber: '',
  services: [
    { key: 'cv', name: 'CV Rewrite', summary: 'An editable CV tailored to your target role, with one round of revisions.',
      price: 99, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=cv' },
    { key: 'linkedin', name: 'LinkedIn Profile Optimisation', summary: 'A rewritten headline, About section and key experience entries you publish yourself.',
      price: 79, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=linkedin' },
    { key: 'career-launch-package', name: 'Career Launch Package', summary: 'CV Rewrite and LinkedIn Profile Optimisation, a cover letter for one vacancy and a mock interview.',
      price: 199, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=career-launch-package', featured: true },
    { key: 'application-support', name: 'Application support', summary: 'Help preparing applications for roles you choose. You approve each one first.',
      price: null, priceNote: 'PLACEHOLDER - quote only until release approval', quote: '/contact?service=application-support' },
  ],
});
