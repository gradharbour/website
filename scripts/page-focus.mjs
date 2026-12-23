// The keyboard focus as a browser has it, for a check that runs a screen with scripts/page-probe.mjs: import this file too. What is taken
// off the page, also to be put back a moment later, loses the focus to the page, and nothing that is hidden or switched off can have it.
import { Element } from './page-probe.mjs';

for (const name of ['drop', 'replaceChildren']) {
  const change = Element.prototype[name];
  Element.prototype[name] = function (...items) {
    const at = this.page.activeElement;
    const lost = name === 'drop' ? items[0].contains?.(at) : at !== this && this.contains(at);
    change.apply(this, items);
    if (lost) this.page.activeElement = this.page.body;
  };
}
const giveFocus = Element.prototype.focus;
Element.prototype.focus = function () { if (!this.disabled && !this.closest('[hidden]')) giveFocus.call(this); };
