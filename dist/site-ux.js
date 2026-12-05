// Small public-site helpers: search inside the FAQ, and closing the mobile menu when you tap outside it.
// No dependencies; does nothing on pages without these parts.
(() => {
  const ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn());
  ready(() => {
    const box = document.querySelector('.gh-faq-search');
    const list = document.querySelector('.faq-list');
    if (box && list) {
      const input = box.querySelector('input');
      const count = box.querySelector('[role="status"]');
      const items = [...list.querySelectorAll(':scope > details')];
      box.hidden = false;
      input.addEventListener('input', () => {
        const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
        let shown = 0;
        for (const item of items) {
          const hit = words.every((word) => item.textContent.toLowerCase().includes(word));
          item.hidden = !hit;
          if (hit) shown++;
          // Open the matches while searching so the answer is visible without another tap.
          if (words.length) item.open = hit && shown <= 3; else item.open = false;
        }
        count.textContent = words.length ? (shown ? shown + ' of ' + items.length + ' questions match' : 'No question matches. Try another word or ask the team on the contact page.') : '';
      });
    }
    document.addEventListener('click', (event) => {
      for (const menu of document.querySelectorAll('.gh-mobile-nav[open]')) if (!menu.contains(event.target)) menu.open = false;
    });
  });
})();
