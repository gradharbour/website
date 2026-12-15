const nav = document.querySelector('#staff-tabs, .c-top .c-tabs');
if (nav) {
  const staff = nav.id === 'staff-tabs';
  const label = document.createElement('label');
  label.className = 'harbour-workspace-picker';
  label.hidden = true;
  const title = document.createElement('span');
  title.textContent = staff ? 'Operations section' : 'Dashboard section';
  const picker = document.createElement('select');
  label.append(title, picker);
  nav.after(label);
  let entries = [];

  function sync() {
    const links = [...nav.querySelectorAll('a[href^="#"]:not([hidden])')];
    const visible = !nav.hidden && links.length > 0;
    label.hidden = !visible;
    nav.classList.toggle('has-workspace-picker', visible);
    if (!visible) return;

    // The tab's own words only: a count badge added inside the link is not part of its name.
    const name = (link) => link.querySelector('.s-tab-name')?.textContent.trim()
      || [...link.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim()
      || link.textContent.trim();
    const next = links.map((link) => [link.getAttribute('href'), name(link)]);
    if (JSON.stringify(next) !== JSON.stringify(entries)) {
      entries = next;
      picker.replaceChildren(...entries.map(([value, name]) => new Option(name, value)));
    }
    const current = links.find((link) => link.hasAttribute('aria-current'));
    picker.value = current?.getAttribute('href') || entries[0][0];
  }

  picker.addEventListener('change', () => { location.hash = picker.value; });
  new MutationObserver(sync).observe(nav, {
    attributes: true, subtree: true, attributeFilter: ['aria-current', 'hidden'],
  });
  sync();
}
