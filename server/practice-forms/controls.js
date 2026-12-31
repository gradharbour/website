// The controls of the practice forms, made to behave as those of real job sites: they answer to real clicks and typed letters only, not to a
// value that a script puts into them. <gh-list> is a search box with options, <gh-menu> a button that opens a list, <gh-yesno> two buttons.
const make = (tag, text = '', attributes = {}) => { const el = document.createElement(tag); el.textContent = text; for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value); return el; };
const COUNTRIES = [['Germany', '49'], ['Greece', '30'], ['Iceland', '354'], ['India', '91'], ['Ireland', '353'], ['Italy', '39'], ['Northern Mariana Islands', '1'], ['United Kingdom', '44'], ['United States', '1']];
const TOWNS = ['Cork, Ireland', 'Dublin, California, United States', 'Dublin, County Dublin, Ireland', 'Dublin, Georgia, United States', 'Galway, Ireland'];
const optionsOf = (el) => (el.getAttribute('options') === 'countries' ? COUNTRIES.map(([name]) => name) : el.getAttribute('options') === 'codes' ? COUNTRIES.map(([name, code]) => name + ' +' + code) : (el.getAttribute('options') || '').split('|').filter(Boolean));

customElements.define('gh-list', class extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute('name'), towns = this.getAttribute('options') === 'towns';
    const control = make('div', '', { class: 'select__control' }), box = make('div', '', { class: 'select__value-container' }), hint = make('div', 'Select...', { class: 'select__placeholder' });
    const input = make('input', '', { id, role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', autocomplete: 'off', type: 'text' });
    if (this.hasAttribute('needed')) input.setAttribute('aria-required', 'true');
    box.append(hint, input); control.append(box); this.append(control);
    let menu = null, timer = 0;
    const close = () => { menu?.remove(); menu = null; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-controls'); };
    const choose = (text) => { this.value = text; box.querySelector('.select__single-value')?.remove(); hint.hidden = true; box.prepend(make('div', text, { class: 'select__single-value' })); input.value = ''; close(); this.dispatchEvent(new Event('change', { bubbles: true })); };
    const show = (list, words = 'No options') => {
      menu?.remove();
      menu = make('div', '', { class: 'select__menu', role: 'listbox', id: id + '-listbox' });
      for (const text of list) { const one = make('div', text, { role: 'option', class: 'select__option' }); one.addEventListener('mousedown', (event) => event.preventDefault()); one.addEventListener('click', () => choose(text)); menu.append(one); }
      if (!list.length) menu.append(make('div', words, { class: 'select__notice' }));
      this.append(menu); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', id + '-listbox');
    };
    const open = () => {
      const said = input.value.trim().toLowerCase();
      if (!towns) return show(optionsOf(this).filter((text) => text.toLowerCase().includes(said)));
      clearTimeout(timer);
      if (!said) return show([], 'Type to search');
      show([], 'Loading...');
      timer = setTimeout(() => show(TOWNS.filter((text) => text.toLowerCase().startsWith(said))), 350);
    };
    control.addEventListener('mousedown', (event) => { event.preventDefault(); input.focus(); if (menu) close(); else open(); });
    input.addEventListener('input', open);
    input.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); if (event.key === 'ArrowDown' && !menu) open(); });
    input.addEventListener('blur', () => { clearTimeout(timer); input.value = ''; close(); });
  }
});

customElements.define('gh-menu', class extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute('name'), button = make('button', 'Select one', { type: 'button', id, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-labelledby': id + '-label ' + id });
    if (this.hasAttribute('needed')) button.setAttribute('aria-required', 'true');
    this.append(button);
    let list = null;
    const close = () => { list?.remove(); list = null; button.setAttribute('aria-expanded', 'false'); };
    button.addEventListener('click', () => {
      if (list) return close();
      list = make('ul', '', { role: 'listbox', class: 'select__menu', id: id + '-list' });
      for (const text of optionsOf(this)) { const one = make('li', text, { role: 'option', class: 'select__option' }); one.addEventListener('click', () => { this.value = text; button.textContent = text; close(); this.dispatchEvent(new Event('change', { bubbles: true })); }); list.append(one); }
      this.append(list); button.setAttribute('aria-controls', id + '-list'); button.setAttribute('aria-expanded', 'true');
    });
    button.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  }
});

customElements.define('gh-yesno', class extends HTMLElement {
  connectedCallback() {
    const hidden = make('input', '', { type: 'checkbox', tabindex: '-1', name: this.getAttribute('name') + '-box', class: 'away' });
    if (this.hasAttribute('needed')) hidden.required = true;
    for (const text of ['Yes', 'No']) {
      const button = make('button', text, { type: 'button' });
      button.addEventListener('click', () => { this.value = text; hidden.checked = text === 'Yes'; for (const other of this.querySelectorAll('button')) other.classList.toggle('chosen', other === button); });
      this.append(button);
    }
    this.append(hidden);
  }
});

// As Workable draws its choices: each one is named by the question and by itself, and its picture holds words for old browsers.
customElements.define('gh-drawn', class extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute('name'), group = make('fieldset', '', { role: 'radiogroup', 'aria-labelledby': id + '-label' }), question = make('span', this.getAttribute('words') + ' *', { id: id + '-label', class: 'name' });
    optionsOf(this).forEach((text, i) => {
      const row = make('label', '', { role: 'presentation', class: 'choice' }), dot = make('div', '', { role: 'radio', 'aria-checked': 'false', 'aria-labelledby': id + '-label ' + id + '-' + i, tabindex: '0', style: 'display:inline-block;width:16px;height:16px;border:1px solid' });
      const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      picture.textContent = 'SVGs not supported by this browser.';
      picture.setAttribute('width', '10'); picture.setAttribute('height', '10');
      dot.append(make('input', '', { type: 'radio', name: id + '-box', class: 'away', tabindex: '-1', 'aria-hidden': 'true' }), picture);
      row.addEventListener('click', (event) => { event.preventDefault(); this.value = text; for (const other of this.querySelectorAll('[role=radio]')) other.setAttribute('aria-checked', String(other === dot)); });
      row.append(dot, make('span', text, { id: id + '-' + i }));
      group.append(row);
    });
    this.append(question, group);
  }
});
// And its lists: a box that opens on a click and takes no letters. That an answer is needed says only the hidden box beside it.
customElements.define('gh-closed', class extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute('name'), question = make('span', '', { class: 'name' }), open = make('label'), kept = make('input', '', { name: id + '-kept', class: 'away', tabindex: '-1', 'aria-hidden': 'true' });
    const box = make('input', '', { id, role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': id + '-listbox', 'aria-autocomplete': 'list', 'aria-labelledby': id + '-label', placeholder: 'Select an option…', type: 'text', autocomplete: 'off' });
    box.readOnly = true; kept.required = true;
    question.append(make('strong', '*'), make('span', this.getAttribute('words'), { id: id + '-label' }));
    open.append(box); this.append(question, open, kept);
    let list = null;
    const close = () => { list?.remove(); list = null; box.setAttribute('aria-expanded', 'false'); };
    open.addEventListener('click', (event) => {
      event.preventDefault();
      if (list) return close();
      list = make('ul', '', { role: 'listbox', class: 'select__menu', id: id + '-listbox' });
      for (const text of optionsOf(this)) { const one = make('li', text, { role: 'option', class: 'select__option' }); one.addEventListener('click', () => { this.value = kept.value = box.value = text; close(); }); list.append(one); }
      this.append(list); box.setAttribute('aria-expanded', 'true');
    });
    box.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  }
});

// A human check as Google and others build it: a frame of another site, and a hidden field beside it that takes its answer. The box stays on the page with its tick.
customElements.define('gh-human', class extends HTMLElement {
  connectedCallback() {
    const frame = make('iframe', '', { title: 'Human check', src: 'http://' + location.host.replace('larkspur-mills', 'human-check') + '/captcha', width: '304', height: '78', frameborder: '0' });
    const answer = make('textarea', '', { name: 'g-recaptcha-response', hidden: '' });
    addEventListener('message', (event) => { if (event.source === frame.contentWindow) answer.value = event.data; });
    this.append(frame, answer);
  }
});

// A file takes a moment to upload, as it does on a real site.
document.addEventListener('change', (event) => {
  if (event.target.type !== 'file' || !event.target.files.length) return;
  const note = make('p', 'Uploading ' + event.target.files[0].name, { class: 'note' });
  event.target.after(note);
  setTimeout(() => { note.textContent = event.target.files[0].name; }, 400);
});
// What stands in the form now, by the name of each control.
window.filled = () => {
  const all = {};
  for (const el of document.querySelectorAll('gh-list, gh-menu, gh-yesno, gh-drawn, gh-closed')) all[el.getAttribute('name')] = el.value || '';
  for (const el of document.querySelectorAll('form [name]')) {
    if (el.matches('gh-list, gh-menu, gh-yesno, gh-drawn, gh-closed, .away')) continue;
    if (el.type === 'radio') { if (el.checked) all[el.name] = el.value; else all[el.name] ??= ''; }
    else if (el.type === 'checkbox') { if (document.getElementsByName(el.name).length > 1) { all[el.name] ??= []; if (el.checked) all[el.name].push(el.value); } else all[el.name] = el.checked; }
    else all[el.name] = el.type === 'file' ? [...el.files].map((file) => file.name).join() : el.value;
  }
  return all;
};
