# The look of Operations: where to change what

For founders and any AI that changes the look. One thing stands in one place. After a change run `node server/build.mjs` and the checks named here.

The public website keeps its own look, and it is always blue (Akshay, 28 Dec 2026). The customer's dashboard keeps its look too, and wears the seven colours like Operations (`dist/dash-colours.css`). Everything else on this page belongs to Operations only: `dist/staff-look.css` is loaded by `staff.html` alone.

| I want to change | Where | Good to know |
|---|---|---|
| A colour, for both dashboards | `dist/dash-colours.css` | Each colour is two blocks, light and dark. Blue is the standard and stands in `dist/customer-board.css` |
| Which day has which colour | `WEEK` in `dist/dash-colour.js` (Sunday first) and `COLOURS` in `dist/dash-colour-pick.js` | Both must say the same day. The check compares them |
| The round button with two arrows | `dist/staff-large.js`, its style `dialog.lg` in `dist/staff-customers.css` | It shows a box large over the page. Every graph has it by itself; a list gets it with `listCard()` in `dist/staff-board.js` |
| The colours of the graphs | `--lk-first` and `--lk-second` in `dist/dash-colours.css` | Every graph is drawn by `dist/staff-charts.js`, its style is part 7 of `dist/staff-look.css` |
| An icon, or a new one | `DRAWINGS` in `dist/staff-icons.js` | One line: the path of a 24 by 24 drawing. Use it with `icon('name', 'tone')` |
| The colours of the icon tiles | `--ico-…` in part 4 of `dist/staff-look.css` (all parts below are in this file) | The words `violet`, `good`, `warn`, `rose`, `teal`, `muted`; with no word it is the colour of the day |
| Cards, buttons, titles | part 2, and `dist/customer-board.css` for what both dashboards share | A change in `customer-board.css` also changes the customer's dashboard |
| The top bar and the search box | part 3; its height in `staff-premium.css`, "Shell and top bar" | One height always, 56px: the menu at the side is measured from it (`--s-top-h`), so a bar that changes moves the menu |
| The menu: a page in another group | `data-group` of the link in `dist/staff.html` | The first page of a group also has `data-head`, the name over it |
| The bar at the foot of a phone, "All pages" | `bar` in `dist/staff-menu.js`, part 5 | |
| Overview | `todayParts` in `dist/staff-command.js`, part 6 | |
| One single page | part 8 | |

## A new colour

1. Copy the two blocks of a colour in `dist/dash-colours.css` and give them a new name in `data-look`.
2. `--k` the flat colour, `--k-press` a darker one, `--k-text` links and icons, `--k-rgb` the colour for tints, `--k-ink` the words on it, `--k-fill` the shaded surface, `--lk-first` and `--lk-second` the graph.
3. Put its name on a day in `WEEK` and in `COLOURS`, in place of the one that had that day.
4. Run `node server/check-staff-look.mjs`. It stops when words on the colour cannot be read, light or dark, and says which value is too weak.

## How the colour of the day works

A new colour every day is on from the start, on Operations and on the customer's dashboard. **Colour** in the account menu (top right) turns it off or keeps one colour; owners have it in Settings too. It is kept in the browser of that person (`gh-colour`, `gh-colour-daily`), like dark mode: nobody else sees it and the server knows nothing of it. The logo and the website stay blue.

## Checks

- `check-staff-look`: every colour can be read, seven days, the switch on both dashboards, and nothing of it on the website.
- `check-staff-menu`: the menu, the phone bar and "All pages".
- `check-staff-scroll`: nothing is cut off or covered, on five screen sizes.
- `check-pages-steady`: every page opens still, with one title size, no wider than the window.
- `check-page-faults`: every button, field, tab and title of every page, on six screens: nothing pulled out of shape, cut off, squeezed, lying on something else or beyond the edge, and on a computer also with everything unfolded. The measuring is `scripts/page-faults.mjs`. Made-up records (`scripts/busy-site.mjs`) have names as long as in real life: a long computer name once made three big circles of the numbers on Control, and no check had such a name.
- `check-charts`: the graphs. `check-ops-look` and `check-staff-pages`: every page.
- `check-customer-look`: the customer's dashboard keeps its own look.

## The rules every page of Operations follows

They come from the design videos Akshay chose (December 2026). Keep them when a page is added or changed; most stand at the end of `dist/staff-look.css`.

1. **One large title** per page, 28 px (24 on a phone): `class="lk-title"`, or the first `h2` of the first panel. The titles of the panels under it are 21 px.
2. **The main button is at the right of the title**, on every screen, with Refresh beside it.
3. **Tabs stand in one row.** On a phone the row slides and the chosen tab is brought into sight. They never wrap.
4. **An empty place says what to do next.** A conversation nobody has opened shows a speech bubble and one sentence.
5. **Inner corners fit the card**: the corner of the card minus the space between, never under half of it. Boxes to type in have 12 px.
6. **Three dots alone** are a round button: `drop('…', …)` in `staff-customer-kit.js` does it.
7. **Calm movement**: numbers roll in, a finished line folds away (`foldAway` in `staff-desk.js`), a dragged card lifts. All of it stops when the device asks for less motion.
8. **Pages open at once, and nothing jumps**: the script of a page is fetched when the mouse or the keyboard reaches its name in the menu (`LATER` in `staff.js`), and what the page asked the server the last time is asked while the mouse rests there (`expect` in `staff-views.js`). On the first visit the page before stays until the new one has its answers and is drawn, half a second at most (`showView` in `staff-views.js`). When the server needs longer, the page shows its name and the rest in one go (`is-filling`). A new page gets this by itself. What a page scrolls to by itself goes through `whenShown`, because nothing can be scrolled to before the page is seen. `server/check-pages-steady.mjs` opens every page of the menu and measures what moves. The window of one customer follows the same rule in its tabs: a part that still loads holds back what stands after it (`later` and `coming` in `staff-customer-kit.js`), so a tab opens from the top down. A part that can be late or fail while a list stands under it has its place from the first drawing on, with the same lines, shut (`template` in `staff-customer-cvs.js`).
9. **Compact, without empty areas** (Deepak, 30 December 2026). Title, number, search, tabs and Refresh share one row where the window has room. What one does on a page is said by the "?" beside its name, not by a sentence under it. Panels of unequal height stand in two columns that each fill from the top (`s-stack`). A record is one line on a computer: its name, its state and what is said about it stand beside each other, in columns as wide as their longest entry, and two lines on a phone. Columns of a page end at about the same height: `server/check-page-faults.mjs` fails when 100 points of nothing stand under a panel or at its end. Rare forms stay folded behind one line. The model is Operations > Database (`staff-data.css`), and `server/check-data-screens.mjs` measures it there.

## The menu of a piece of work, and the pictures of the team

- The menu behind the three dots on My work, Board and Tasks is one file, `dist/staff-line-menu.js`: the main buttons, Status, Due, Give to, and at the end Dismiss. Each page only says what is in it (`menuOf`). Its look is the part "The menu of a piece of work" in `dist/staff-look.css`; on a phone it is a sheet from the bottom.
- The animals are drawn in `dist/staff-animals.js`. A new one: draw it there, and add its name to `WORK_ANIMALS` in `server/team-work.mjs`. `personFace(email)` puts the picture of a teammate anywhere. They are for Operations only; customers never see them.
- Every box that opens over the page needs `height: auto` and `align-content: start`. Without them Safari on an iPhone stretches it over the whole screen.
