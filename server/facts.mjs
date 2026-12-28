// Customer facts that live in code, not in Operations (docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md, 5.2.3).
// Facts an owner edits (booking hours, support hours, the WhatsApp number) live in their settings; only their defaults
// count here. When a value below or in factsManifest changes, add a line to docs/KNOWLEDGE-CHANGES.md
// (server/check-knowledge-drift.mjs asks for it), and owners see a notice in the knowledge library.

// How long website messages stay. The cleanup jobs use it, and the privacy pages state it.
const RETENTION_DAYS = 90;
// Where our customers look for work. The site is for job seekers everywhere (it said Ireland until 23 Dec 2026).
const AREA = 'Any country';
// Shown when GRADHARBOUR_PUBLIC_EMAIL is not set.
const COMPANY_EMAIL_DEFAULT = 'gradharbour@gmail.com';
// Our own mailbox is never a customer (Akshay, 28 Dec 2026): it opens no dashboard, cannot be added or given a service, and an account it
// already has is shown as a team account and counted nowhere.
const COMPANY_IS_NO_CUSTOMER = 'This is the GradHarbour company mailbox, so it cannot be a customer. Use another email address.';
const isCompanyEmail = (env, email) => Boolean(email) && [COMPANY_EMAIL_DEFAULT, cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL)].includes(cleanEmail(email));

// Reads the other modules' constants when it is called, so the module order in build.mjs does not matter.
function factsManifest() {
  const { minutes, days, start, end } = INTRO_CALL_DEFAULTS;
  return {
    area: AREA,
    retentionDays: RETENTION_DAYS,
    services: SERVICE_CATALOGUE.map(({ id, name, onSale, aliases }) => ({ id, name, onSale, aliases: [...aliases] })),
    booking: { minutes, days: [...days], start, end },
    support: CRM_DEFAULTS.support,
  };
}

// The first 16 hex characters of a text's SHA-256: enough to see that something changed.
async function factsDigest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const factsHash = () => factsDigest(JSON.stringify(factsManifest()));
