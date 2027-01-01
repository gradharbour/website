// The countries somebody looks for work in, as the customer's own form and the team's show them: the list of all countries, the statuses that exist in one, its money beside
// the pay, and a row for each further country with the answers that count there alone (serviceMore, server/application-service.mjs).
import { landList, landMoney, landName, landPayMost } from '/countries.js';

export const DATELESS = ['citizen', 'eu-eea-uk', 'stamp-4', 'none']; // a status without an end date
export const IRISH = ['stamp-4', 'stamp-1g', 'stamp-2', 'critical-skills', 'general-employment']; // these exist in Ireland alone
const STATUS = [['', 'Choose one'], ['citizen', 'Citizen or permanent resident there'], ['eu-eea-uk', 'EU, EEA or UK citizen'], ['stamp-4', 'Stamp 4'], ['stamp-1g', 'Stamp 1G'], ['stamp-2', 'Stamp 2'],
  ['critical-skills', 'Critical Skills Employment Permit'], ['general-employment', 'General Employment Permit'], ['other', 'Another permit'], ['none', 'No permission yet']];
const MOST = 7;

const make = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) if (key === 'text') node.textContent = value; else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  node.append(...kids.filter(Boolean));
  return node;
};
const options = (list) => list.map(([value, text]) => make('option', { value, text }));
// Every country, by its name.
export const fillLands = (select) => { select.append(...options(landList())); return select; };
// The Irish statuses are no answer for another country.
export function statusFor(select, country) {
  for (const one of select.options) if (IRISH.includes(one.value)) one.hidden = one.disabled = country !== 'IE';
  if (select.selectedOptions[0]?.disabled) select.value = '';
}
// "Expected salary (EUR per year)" with the money of the country, and how high the box goes in it.
export function moneyFor(input, country) {
  const words = [...input.closest('label').childNodes].find((node) => node.nodeType === 3 && / per year\)/.test(node.data));
  if (words) words.data = words.data.replace(/\([A-Z]{3} per year\)/, '(' + landMoney(country) + ' per year)');
  input.max = landPayMost(country);
}
// The permission in one country in words: "Stamp 1G", or the name of another permit.
export const statusWords = (one) => (one.visaType === 'other' && one.workRight?.trim()) || STATUS.find(([value]) => value && value === one.visaType)?.[1] || '';
export const moneyWords = (amount, country) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: landMoney(country) || 'EUR', maximumFractionDigits: 0 }).format(amount);

// The rows. fields and button: the classes of the page's own boxes and buttons. taken: the country of the first answers, which gets no second row.
// first: the first answers are a row too, one that nobody takes away (staff-app-lands.js).
export function landRows({ fields, button, taken = () => [], first = false }) {
  const rows = make('div', { class: 'land-rows' }), count = () => rows.children.length;
  const told = () => rows.dispatchEvent(new Event('input', { bubbles: true }));
  function add(saved = {}, { open = false, why = '' } = {}) {
    if (count() >= MOST + (first ? 1 : 0)) return null;
    const box = (key, label, input, more = {}) => { input.dataset.key = key; input.value = saved[key] ?? ''; return make('label', more, label, input); };
    const country = make('select', { required: true }, make('option', { value: '', text: 'Choose one' })); fillLands(country);
    const status = make('select', {}, ...options(STATUS)), until = make('input', { type: 'date' }), note = make('input', { maxlength: '60', autocomplete: 'off' });
    const pay = () => make('input', { type: 'number', min: '1', step: '1', inputmode: 'numeric' }), expected = pay(), least = pay();
    const name = make('strong'), now = make('span', { class: 'land-now' }), remove = make('button', { type: 'button', class: button, text: 'Remove' });
    const row = make('details', { class: 'land-row', open }, make('summary', {}, name, now), make('div', { class: fields },
      box('country', 'Country', country), box('locations', 'Places there, or leave it empty for all', make('input', { maxlength: '400', autocomplete: 'off' })),
      box('authorised', 'Authorised to work there', make('select', {}, ...options([['', 'Choose one'], ['yes', 'Yes'], ['no', 'No']]))), box('visaType', 'Visa or residence status', status),
      box('visaExpiry', 'Permission valid until', until), box('workRight', 'Name of the permit', note),
      box('sponsorship', 'Sponsorship', make('select', {}, ...options([['', 'Choose one'], ['needs', 'Needed there'], ['no', 'Not needed there']]))),
      box('expectedPay', 'Expected salary (EUR per year)', expected), box('minimumPay', 'Minimum salary (EUR per year)', least)), first && !count() ? '' : remove);
    const show = () => {
      statusFor(status, country.value);
      const type = status.value, dated = Boolean(type) && !DATELESS.includes(type), place = row.querySelector('[data-key="locations"]').value.trim();
      until.parentElement.hidden = !dated; if (!dated) until.value = '';
      note.parentElement.hidden = type !== 'other'; if (type !== 'other') note.value = '';
      name.textContent = landName(country.value) || 'New country';
      // What the list of details says about it stands on its line until somebody types here.
      now.textContent = why || [place, status.selectedOptions[0]?.value ? status.selectedOptions[0].text : ''].filter(Boolean).join(' · ');
      now.classList.toggle('land-why', Boolean(why));
      remove.setAttribute('aria-label', 'Remove ' + (landName(country.value) || 'this country'));
      if (country.value) for (const one of [expected, least]) moneyFor(one, country.value);
      // One row for a country, and none for the first one.
      const others = [...rows.children].filter((one) => one !== row).map((one) => one.querySelector('[data-key="country"]').value).concat(taken());
      country.setCustomValidity(country.value && others.includes(country.value) ? landName(country.value) + ' has its answers already.' : '');
    };
    row.addEventListener('input', () => { why = ''; show(); });
    remove.addEventListener('click', () => { const next = row.nextElementSibling || row.previousElementSibling; row.remove(); told(); (next?.querySelector('summary') || rows.parentElement?.querySelector('[data-add]'))?.focus(); });
    rows.append(row);
    show();
    return country;
  }
  return { rows, add: () => { const first = add({}, { open: true }); told(); return first; },
    // items: what the list of details says about each of them, by its key ("country-de").
    fill: (list, items = []) => { rows.replaceChildren(); for (const one of list || []) { const said = items.find((item) => item.key === 'country-' + one.country.toLowerCase()); add(one, { why: said && said.status !== 'done' ? said.why : '' }); } },
    read: () => [...rows.children].map((row) => Object.fromEntries([...row.querySelectorAll('[data-key]')].map((one) => [one.dataset.key, one.value.trim()]))) };
}
