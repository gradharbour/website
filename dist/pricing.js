(() => {
  'use strict';
  // Renders the price cards from window.GH_FUNNEL. With showPrices false the static "Get a written quote" cards stay as they are.
  const config = window.GH_FUNNEL;
  if (!config) return;
  const make = (tag, text, className) => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };

  // Founding-member offer: shown only when switched on in funnel-config.js.
  const offer = document.getElementById('founding-offer');
  if (offer && config.foundingOffer && config.foundingOffer.show === true) {
    const item = config.foundingOffer;
    offer.replaceChildren(make('h3', item.title), make('p', item.text),
      ...(Number.isSafeInteger(item.places) ? [make('p', item.places + ' places' + (item.until ? ', until ' + item.until : '') + '.', 'gh-small')] : []));
    offer.hidden = false;
  }

  // Testimonials: real, permitted entries only. Nothing renders until one is added.
  const proof = document.getElementById('testimonials');
  const quotes = (config.testimonials || []).filter((item) => item && item.quote && item.name && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(item.permissionDate || ''));
  if (proof && quotes.length) {
    proof.replaceChildren(make('h3', 'What clients say'), ...quotes.map((item) => {
      const figure = make('figure', null, 'gh-quote');
      figure.append(make('blockquote', item.quote), make('figcaption', item.name + (item.detail ? ', ' + item.detail : '')));
      return figure;
    }), make('p', 'Results vary. Employers make every hiring decision.', 'gh-small'));
    proof.hidden = false;
  }

  const grid = document.getElementById('price-grid');
  if (!grid || config.showPrices !== true) return;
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
