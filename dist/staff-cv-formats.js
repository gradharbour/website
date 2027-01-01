// The CV formats of a customer in the browser (server/cv-formats.mjs): reading a CV that waits in each of them, and choosing them. The same file runs in Operations and in the app, so it knows the kit of neither, and
// what draws the pages (staff-cv-pages.js) is loaded when something is drawn.
//   cvFormats({ … })            the row 1, 2, 3 over the pages of a CV, and those pages in the format that is pressed there
//   formatChoice(model, { … })  the switch and the three places as somebody presses them, saved one after the other
const part = (tag, attrs, ...kids) => { const node = document.createElement(tag); for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value); node.append(...kids); return node; };
const LETTERS = 4000; // milliseconds: without its own letters a page is drawn with the closest ones of this computer

// ---------- Reading ----------
// What is shown is what Approve takes. The files have one look, and that one is shown as it was printed. The others are drawn here from the same words, so a press asks nothing and saves nothing.
//   names    [{ id, name }] in their order. They are known before the words come, so the row has its place from the beginning and nothing moves
//   files    the look of the files, '' when nobody wrote it down or a person gave the CV its own. Files in none of the formats have a button of their own at the end
//   place    where the pages go, box() what holds those of one format
//   real(box)  shows the printed PDF and says when it is there, ask()  the answer of GET /api/staff/cvs/:id/layout
//   pressed(byMouse)  somebody pressed a button of the row
export function cvFormats({ names, files, place, real, ask, box = () => part('div', { class: 'cvf-pages' }), look = '', pressed = () => {} }) {
  const row = part('div', { class: 'cvf-row ' + look, role: 'group', 'aria-label': 'Format of this CV' }), boxes = new Map(), full = new Set(), printed = (one) => one.id === null || one.id === files;
  let list = [], at = 0, now = null, words = null, high = 0, end = 0; // full: the boxes whose pages are there. high: how far down somebody reads, end: how far that is in a format with fewer pages

  function offer(formats, chosen) {
    list = [...formats, ...(formats.some((one) => one.id === files) ? [] : [{ id: null, name: 'As it is' }])];
    at = Math.max(0, list.findIndex((one) => one.id === chosen));
    row.replaceChildren(...list.map((one, n) => {
      const button = part('button', { type: 'button', title: one.name, 'aria-pressed': String(n === at) }, ...(one.id === null ? [] : [part('b', {}, String(n + 1)), ' ']), part('span', {}, one.name));
      button.addEventListener('click', (event) => { show(n); pressed(event.detail > 0); });
      return button;
    }));
  }
  // The words and the exact layouts, asked for once. When they do not come, the next press asks again.
  function load() {
    words ??= Promise.all([ask(), import('/staff-cv-pages.js')]).then(async ([answer, tools]) => {
      const formats = answer.formats?.list ?? [];
      await Promise.race([Promise.allSettled(formats.map((one) => tools.lettersOf(one.layout))), new Promise((go) => setTimeout(go, LETTERS))]);
      // Somebody chose other formats since the page was read.
      if (formats.map((one) => one.id).join() !== list.filter((one) => one.id !== null).map((one) => one.id).join()) { offer(formats, list[at].id); show(at); } else list = list.map((one) => formats.find((each) => each.id === one.id) ?? one);
      return { page: answer.page, tools };
    }).catch((error) => { words = null; throw error; });
    return words;
  }
  async function draw(id, into) {
    into.replaceChildren(part('p', { class: 'cvf-said', role: 'status' }, 'Loading the pages…'));
    const { page, tools } = await load(), one = list.find((each) => each.id === id && each.layout);
    if (into !== now || !into.isConnected || !one) { into.replaceChildren(); return false; } // nobody looks at it: it is drawn when somebody does
    const view = tools.pagesView(page);
    into.replaceChildren(view.host);
    view.show(one.layout);
    return true;
  }
  // Every format stands at the same place of the page, to compare. One that is drawn a moment after the press goes there too.
  const stands = () => Math.max(place.scrollTop, now.scrollTop), keep = () => { place.scrollTop = now.scrollTop = high; end = stands(); };
  async function fill(one, into) {
    delete into.dataset.lost;
    full.delete(into);
    try { if (await (printed(one) ? real(into) : draw(one.id, into)) !== false) { full.add(into); if (into === now) keep(); } }
    catch (error) { into.replaceChildren(part('p', { class: 'cvf-said', role: 'alert' }, 'This format did not load: ' + error.message)); into.dataset.lost = ''; }
  }
  function show(n) {
    if (!list[n]) return false;
    const one = list[n], keys = place.contains(document.activeElement); // the keyboard is in the pages, and it stays there
    if (full.has(now) && stands() !== end) high = stands(); // they read on since the last press
    at = n;
    for (const [index, button] of [...row.children].entries()) button.setAttribute('aria-pressed', String(index === n));
    if (!boxes.has(one.id)) { boxes.set(one.id, box()); place.append(boxes.get(one.id)); }
    now = boxes.get(one.id);
    for (const other of boxes.values()) other.hidden = other !== now;
    if (keys) now.focus({ preventScroll: true });
    if (!now.childElementCount || now.dataset.lost !== undefined) fill(one, now);
    keep();
    return true;
  }
  offer(names, files === '' ? null : names[0].id);
  return {
    row, load,
    begin() { show(at); load().catch(() => {}); },
    // As a press on the button with this number. false when there is none.
    number(n) { const there = show(n - 1); if (there) pressed(true); return there; },
    // What Approve sends for what is shown. makes: the files have another look, so they are made first.
    chosen() { const one = list[at], makes = !printed(one); return { name: one.name, makes, sends: { ...(one.id === null ? {} : { format: one.id }), ...(makes && one.mark ? { mark: one.mark } : {}) } }; },
  };
}

// ---------- Choosing ----------
// model: the answer of GET /api/staff/candidates/:id/formats, read(): that question again, save(data): PUT, which answers the same. changed(error): draw it again. A press is shown at once. What is pressed while an
// answer is under way goes out in one piece behind it, so two quick presses never meet as two versions.
export function formatChoice(model, { read, save, changed }) {
  const of = ({ on, places }) => ({ on, places }), same = (one, two) => one.on === two.on && one.places.join() === two.places.join();
  let now = of(model), busy = null;
  async function send() {
    let wrong = null;
    while (!wrong && !same(now, model)) {
      const asked = now;
      try {
        model = await save({ version: model.version, ...(asked.on === model.on ? {} : { on: asked.on }), ...(asked.places.join() === model.places.join() ? {} : { places: asked.places }) });
        if (now === asked) now = of(model);
      } catch (error) { wrong = error; model = await read().catch(() => model); now = of(model); }
    }
    busy = null;
    changed(wrong);
  }
  const put = (next) => { now = { ...now, ...next }; changed(null); busy ??= send(); return busy; };
  return {
    get on() { return now.on; }, get places() { return now.places; }, get model() { return model; },
    look: (id) => model.looks.find((one) => one.id === id),
    turn: (on) => put({ on }),
    // The looks to choose from for a place: one that stands in another place is there, but closed.
    offers: (at) => model.looks.map((one) => ({ ...one, taken: now.places.indexOf(one.id) >= 0 && now.places.indexOf(one.id) !== at ? now.places.indexOf(one.id) + 1 : 0 })),
    pick(at, id) { const places = [...now.places]; if (id) places[at] = id; else places.splice(at, 1); return put({ places }); },
    move(at, by) { const places = [...now.places]; [places[at], places[at + by]] = [places[at + by], places[at]]; return put({ places }); },
    // What GradHarbour says now, unless something pressed here is still on its way.
    fresh(next) { if (!busy) { model = next; now = of(model); } },
    async again() { this.fresh(await read()); changed(null); },
  };
}
