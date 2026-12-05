(() => {
  'use strict';
  // Renders the price cards from window.GH_FUNNEL. With showPrices false the static "Get a written quote" cards stay as they are.
  const config = window.GH_FUNNEL;
  const grid = document.getElementById('price-grid');
  if (!config || !grid || config.showPrices !== true) return;
  const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: config.currency, maximumFractionDigits: 0 });
  grid.replaceChildren(...config.services.map((service) => {
    const card = document.createElement('article');
    card.className = 'gh-price-card' + (service.featured ? ' featured' : '');
    const price = document.createElement('p');
    price.className = 'gh-price';
    price.textContent = service.price == null ? 'Written quote' : money.format(service.price);
    const title = document.createElement('h3');
    title.textContent = service.name;
    const summary = document.createElement('p');
    summary.textContent = service.summary;
    const action = document.createElement('a');
    action.className = 'button secondary';
    action.href = service.price == null ? service.quote : '/book-call';
    action.textContent = service.price == null ? 'Get a written quote' : 'Book a free intro call';
    card.append(title, price, summary, action);
    return card;
  }));
})();
