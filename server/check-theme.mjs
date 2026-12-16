import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Every page starts light, on every device. It turns dark only after the visitor picks dark with the toggle; the
// choice is kept for the next page and follows other tabs (dist/theme.js).
const source = await readFile(new URL('../dist/theme.js', import.meta.url), 'utf8');

// Runs theme.js on a stand-in page with one toggle button. deviceDark is the device's own dark setting.
function page({ stored = null, deviceDark = true } = {}) {
  const store = new Map(stored === null ? [] : [['hirebridge-theme', stored]]);
  const listeners = { document: {}, window: {} };
  const meta = { content: '', setAttribute(name, value) { this[name] = value; } };
  const label = { textContent: '' };
  const button = {
    hidden: true, attributes: {}, onClick: null, querySelector: () => label,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { if (type === 'click') this.onClick = handler; },
  };
  const document = {
    documentElement: { dataset: {} },
    querySelector: (selector) => selector === 'meta[name="theme-color"]' ? meta : null,
    querySelectorAll: (selector) => selector === '[data-theme-toggle]' ? [button] : [],
    addEventListener: (type, handler) => { listeners.document[type] = handler; },
  };
  vm.runInNewContext(source, {
    document,
    window: { addEventListener: (type, handler) => { listeners.window[type] = handler; } },
    localStorage: { getItem: (name) => store.get(name) ?? null, setItem: (name, value) => store.set(name, String(value)) },
    matchMedia: (query) => ({ matches: /prefers-color-scheme:\s*dark/.test(query) ? deviceDark : false, addEventListener() {} }),
  });
  listeners.document.DOMContentLoaded();
  return { theme: () => document.documentElement.dataset.theme, meta, label, button, store, listeners };
}

// A device set to dark still opens light: light theme colour, and the toggle offers dark.
const first = page({ deviceDark: true });
assert.equal(first.theme(), 'light');
assert.equal(first.meta.content, '#fffdf7');
assert.deepEqual([first.label.textContent, first.button.attributes['aria-label'], first.button.hidden], ['Dark', 'Switch to dark mode', false]);
assert.equal(page({ deviceDark: false }).theme(), 'light');

// Picking dark keeps it, on this page and the next one, even on a device set to light.
first.button.onClick();
assert.deepEqual([first.theme(), first.store.get('hirebridge-theme'), first.meta.content, first.label.textContent], ['dark', 'dark', '#101b17', 'Light']);
assert.equal(page({ stored: 'dark', deviceDark: false }).theme(), 'dark');

// Picking light again, a stored value that is neither, or the choice cleared in another tab: light.
first.button.onClick();
assert.deepEqual([first.theme(), first.store.get('hirebridge-theme')], ['light', 'light']);
assert.equal(page({ stored: 'blue' }).theme(), 'light');
const other = page({ stored: 'dark' });
other.listeners.window.storage({ key: 'hirebridge-theme', newValue: null });
assert.equal(other.theme(), 'light');
other.listeners.window.storage({ key: 'hirebridge-theme', newValue: 'dark' });
assert.equal(other.theme(), 'dark');

// The device's dark setting is never read.
assert.doesNotMatch(source, /prefers-color-scheme/);

console.log('Passed theme: every page starts light on every device; dark only after the visitor picks it, kept across pages and tabs.');
