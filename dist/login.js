// Log-in page: /login?area=staff sends the button to the staff sign-in and hides the example-dashboard line.
(() => {
  if (new URLSearchParams(location.search).get('area') !== 'staff') return;
  document.querySelector('[data-login-link]').href = '/auth/sign-in?area=staff';
  document.querySelector('[data-tour-line]')?.remove();
})();
