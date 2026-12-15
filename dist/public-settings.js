(() => {
  const section = document.getElementById('early-access');
  const form = document.getElementById('early-access-form');
  const feedback = document.getElementById('early-access-status');
  const defaultEmail = 'gradharbour@gmail.com';
  let publicEmail = defaultEmail;

  // One request for the public settings. Other page scripts (book-call.js) wait on window.GH_SITE_INFO instead of asking again.
  const siteInfo = section || document.querySelector('[data-public-github], [data-public-whatsapp], [data-waitlist-privacy], [data-company], [data-company-line]')
    ? fetch('/api/site-info').then((response) => response.ok ? response.json() : null).catch(() => null) : Promise.resolve(null);
  window.GH_SITE_INFO = siteInfo;
  siteInfo
    .then((info) => {
      if (!info) return;
      for (const link of document.querySelectorAll('[data-public-github]')) {
        if (!info.githubUrl) continue;
        link.href = info.githubUrl;
        link.hidden = false;
      }
      if (typeof info.email === 'string' && info.email && info.email !== defaultEmail) {
        publicEmail = info.email;
        const emailAddress = document.getElementById('public-email-address');
        if (emailAddress) emailAddress.textContent = publicEmail;
        const mailHref = 'mailto:' + encodeURIComponent(publicEmail).replace('%40', '@');
        for (const link of document.querySelectorAll('a[href="mailto:gradharbour@gmail.com"]')) {
          link.href = mailHref;
          if (link.textContent.trim() === defaultEmail) link.textContent = publicEmail;
        }
      }
      if (typeof info.whatsappUrl === 'string' && /^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(info.whatsappUrl)) {
        const links = document.querySelectorAll('[data-public-whatsapp]');
        for (const link of links) {
          link.href = info.whatsappUrl;
          link.hidden = false;
        }
        const channels = document.querySelector('[data-contact-channels]');
        if (channels && links.length) channels.textContent = 'Email or WhatsApp';
      }
      for (const name of document.querySelectorAll('[data-public-controller]')) name.textContent = info.controller;
      for (const privacy of document.querySelectorAll('[data-waitlist-privacy]')) privacy.hidden = !(info.email && info.controller);
      if (section && info.signupEnabled) section.hidden = false;
    })
    .catch(() => {});

  const copyEmail = document.getElementById('copy-public-email');
  if (copyEmail && navigator.clipboard?.writeText) {
    copyEmail.hidden = false;
    copyEmail.addEventListener('click', async () => {
      const address = document.getElementById('public-email-address').textContent.trim();
      const feedback = document.getElementById('copy-email-status');
      try {
        await navigator.clipboard.writeText(address);
        feedback.textContent = 'Email address copied.';
      } catch {
        feedback.textContent = 'Select and copy the email address above.';
      }
    });
  }

  const booking = document.getElementById('session-request-form');
  const contact = document.getElementById('public-contact-form') || booking;
  const requestId = contact?.elements.namedItem('requestId');
  contact?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = contact.querySelector('button[type="submit"]');
    const status = document.getElementById('public-contact-status');
    if (submit.disabled) return;
    submit.disabled = true;
    contact.setAttribute('aria-busy', 'true');
    status.removeAttribute('data-error');
    status.removeAttribute('data-success');
    status.textContent = booking ? 'Sending your session request.' : 'Sending your message.';
    const failedMessage = booking
      ? 'Your request could not be sent. Try again or email ' + publicEmail + '.'
      : 'Your message could not be sent. Try again or use the email address above.';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(contact.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The form's fields, then where the visit came from and how long the form took (site-v3.js).
        body: JSON.stringify({ ...Object.fromEntries(new FormData(contact)), ...(window.ghFormExtras ? window.ghFormExtras() : {}) }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.saved) throw new Error(result?.error || failedMessage);
      contact.reset();
      if (requestId && globalThis.crypto?.getRandomValues) {
        const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
        requestId.value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      }
      status.setAttribute('data-success', '');
      status.textContent = booking
        ? 'Session request received. We aim to reply by email within two working days to arrange a time.'
        : 'Message received. We aim to reply by email within two working days.';
    } catch (error) {
      status.setAttribute('data-error', '');
      status.textContent = error instanceof TypeError || controller.signal.aborted
        ? failedMessage : error.message;
    } finally {
      clearTimeout(timeout);
      contact.removeAttribute('aria-busy');
      submit.disabled = false;
    }
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    feedback.textContent = 'Saving your signup.';
    try {
      const data = new FormData(form);
      const response = await fetch('/api/signup', {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: data.get('email'), website: data.get('website'), consent: data.has('consent') }),
      });
      const result = await response.json();
      if (!response.ok || !result.saved) throw new Error(result.error || 'Could not save your signup.');
      feedback.textContent = 'Thanks. Your email is on the early access list.';
      form.reset();
    } catch (error) {
      feedback.textContent = error instanceof SyntaxError || error instanceof TypeError || error?.name === 'TimeoutError'
        ? 'Could not save your signup. Please try again.' : error.message;
    } finally {
      submit.disabled = false;
    }
  });
})();
