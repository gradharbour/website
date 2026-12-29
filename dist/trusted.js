// The page requires Trusted Types (server/security.mjs), with one policy for the whole page. It lets exactly those files of this site load as a
// background script that were named here, and nothing else.
const allowed = new Set();
export function allowScript(path) {
  allowed.add(path);
  if (!window.trustedTypes || window.trustedTypes.defaultPolicy) return;
  window.trustedTypes.createPolicy('default', {
    createScriptURL(value) {
      const url = new URL(value, location.href);
      return url.origin === location.origin && !url.search && !url.hash && allowed.has(url.pathname) ? url.href : null;
    },
  });
}
