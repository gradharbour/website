// Long lists stay short. A list marked data-compact="N" shows its first N rows and a "Show all" button under it.
// The page's own code still renders every row; this only hides the extra rows until the button is pressed.
// data-compact-pager="id" names the list's "Load older" button, which waits until the list is opened.
function apply(list, toggle) {
  const limit = Math.max(1, Number(list.dataset.compact) || 5);
  const rows = [...list.children].filter((row) => !row.hidden);
  // Hiding a single row saves no space, so a list one row over the limit shows in full.
  const extra = rows.length > limit + 1;
  const open = list.classList.contains('is-open');
  rows.forEach((row, index) => row.classList.toggle('gh-over', extra && index >= limit));
  toggle.hidden = !extra;
  toggle.textContent = open ? 'Show fewer' : 'Show all ' + rows.length;
  toggle.setAttribute('aria-expanded', String(open));
  const pager = list.dataset.compactPager && document.getElementById(list.dataset.compactPager);
  pager?.classList.toggle('gh-wait', extra && !open);
  if (!open && document.activeElement?.closest?.('.gh-over') && list.contains(document.activeElement)) toggle.focus();
}

function setup(list) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'button secondary gh-more';
  toggle.hidden = true;
  if (list.id) toggle.setAttribute('aria-controls', list.id);
  (list.tagName === 'TBODY' ? list.closest('.gh-table-scroll') || list.closest('table') : list).after(toggle);
  toggle.addEventListener('click', () => {
    const open = !list.classList.contains('is-open');
    list.classList.toggle('is-open', open);
    const limit = Math.max(1, Number(list.dataset.compact) || 5);
    apply(list, toggle);
    if (open) {
      // Keyboard and screen reader users land on the first row that was hidden.
      const first = [...list.children].filter((row) => !row.hidden)[limit];
      if (first) {
        if (!first.hasAttribute('tabindex')) first.tabIndex = -1;
        first.focus({ preventScroll: true });
      }
    } else if (toggle.getBoundingClientRect().top < 0) {
      toggle.scrollIntoView({ block: 'center' });
    }
  });
  apply(list, toggle);
  new MutationObserver(() => apply(list, toggle)).observe(list, { childList: true });
}

for (const list of document.querySelectorAll('[data-compact]')) setup(list);
