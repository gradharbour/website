# The look of Operations: where to change what

For founders and any AI that changes the look. One thing stands in one place. After a change run `node server/build.mjs` and the checks named here.

The public website keeps its own look, and it is always blue (Akshay, 28 Dec 2026). The customer's dashboard keeps its look too, and wears the seven colours like Operations (`dist/dash-colours.css`). Everything else on this page belongs to Operations only: `dist/staff-look.css` is loaded by `staff.html` alone.

| I want to change | Where | Good to know |
|---|---|---|
| A colour, for both dashboards | `dist/dash-colours.css` | Each colour is two blocks, light and dark. Blue is the standard and stands in `dist/customer-board.css` |
| Which day has which colour | `WEEK` in `dist/dash-colour.js` (Sunday first) and `COLOURS` in `dist/dash-colour-pick.js` | Both must say the same day. The check compares them |
| The colours of the graphs | `--lk-first` and `--lk-second` in `dist/dash-colours.css` | Every graph is drawn by `dist/staff-charts.js`, its style is part 7 of `dist/staff-look.css` |
| An icon, or a new one | `DRAWINGS` in `dist/staff-icons.js` | One line: the path of a 24 by 24 drawing. Use it with `icon('name', 'tone')` |
| The colours of the icon tiles | `--ico-…` in part 4 of `dist/staff-look.css` (all parts below are in this file) | The words `violet`, `good`, `warn`, `rose`, `teal`, `muted`; with no word it is the colour of the day |
| Cards, buttons, titles | part 2, and `dist/customer-board.css` for what both dashboards share | A change in `customer-board.css` also changes the customer's dashboard |
| The top bar and the search box | part 3 | |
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
- `check-charts`: the graphs. `check-ops-look` and `check-staff-pages`: every page.
- `check-customer-look`: the customer's dashboard keeps its own look.
