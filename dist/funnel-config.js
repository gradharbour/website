// One place for the public offer shown by the fit check and the price section.
// showPrices stays false until Akshay confirms the offer and prices (COMPANY.md).
// While it is false, every service shows "Get a written quote", as the site does today.
window.GH_FUNNEL = Object.freeze({
  showPrices: false,
  currency: 'EUR',
  // Founding-member offer. Off until Akshay approves the wording, the number of places and the end date.
  foundingOffer: { show: false, title: 'Founding member places', text: 'PLACEHOLDER - not approved. Describe the offer here.', places: null, until: '' },
  // Real testimonials only: written permission, dated, unedited in substance (docs/compliance.md). Empty renders nothing.
  // Shape: { quote: '', name: '', detail: 'MSc Data Analytics, 2026', permissionDate: 'YYYY-MM-DD' }
  testimonials: [],
  // Company details for the site footer, from the CRO registration. Never guess.
  // An empty value is not shown on the live site; on 127.0.0.1 or localhost the footer shows it as a TODO so it is not forgotten.
  company: { legalName: '', croNumber: '', registeredAddress: '', location: '' },
  services: [
    { key: 'application-support', name: 'Application Support', summary: 'We find the roles, tailor your CV to every job and apply for you. A named team member checks each one first.',
      price: null, priceNote: 'PLACEHOLDER - quote only until release approval', quote: '/contact?service=application-support' },
    { key: 'linkedin', name: 'LinkedIn Profile Optimisation', summary: 'A rewritten headline, About section and key experience entries, agreed with you and updated by our team.',
      price: 79, priceNote: 'PLACEHOLDER - not approved', quote: '/contact?service=linkedin' },
    { key: 'linkedin-posts', name: 'LinkedIn Daily Posts', summary: 'A fresh post for every day, in your own voice, so your profile stays active.',
      price: null, priceNote: 'PLACEHOLDER - quote only until release approval', quote: '/contact?service=linkedin-posts' },
    { key: 'hr-outreach', name: 'HR Email Outreach', summary: 'Short, personal emails that introduce you to HR teams where you want to work.',
      price: null, priceNote: 'PLACEHOLDER - quote only until release approval', quote: '/contact?service=hr-outreach' },
  ],
});
