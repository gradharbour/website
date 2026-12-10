const SITE = 'https://gradharbour.com';
const PILOT_SITE = 'https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site';
const MAILBOX = 'gradharbour@gmail.com';
const SESSION_LABEL = 'Session Requests';

function prepareBookingMail() {
  checkCompanyAccount();
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('BOOKING_MAIL_KEY')) {
    properties.setProperty('BOOKING_MAIL_KEY', Utilities.getUuid() + Utilities.getUuid());
  }
}

function startBookingMail() {
  checkCompanyAccount();
  deliverBookingMail();
  if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'deliverBookingMail')) {
    ScriptApp.newTrigger('deliverBookingMail').timeBased().everyMinutes(5).create();
  }
}

function checkCompanyAccount() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== MAILBOX) {
    throw new Error('Open Apps Script using the GradHarbour Gmail account.');
  }
}

function deliverBookingMail() {
  checkCompanyAccount();
  if (MailApp.getRemainingDailyQuota() < 4) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const properties = PropertiesService.getScriptProperties();
    const key = properties.getProperty('BOOKING_MAIL_KEY');
    if (!key || key.length < 32) throw new Error('Run prepareBookingMail and configure the site key first.');
    const { lease, messages } = bookingMailRequest('claim', key, { version: 2 });
    for (const mail of messages) {
      const sentKey = 'SENT_' + mail.id;
      const customer = mail.kind === 'customer';
      const contact = mail.enquiryKind === 'contact';
      const followUp = mail.enquiryKind === 'follow-up';
      const introCall = (mail.enquiryKind === 'intro-call' || followUp) && typeof mail.startsAt === 'string';
      const callName = followUp ? '1-on-1 session' : 'intro call';
      // The call length set in Operations > Settings (older servers send none: 30 minutes).
      const minutes = Number(mail.durationMin) || 30;
      const callTime = introCall ? Utilities.formatDate(new Date(mail.startsAt), 'Europe/Dublin', "EEEE d MMMM yyyy 'at' HH:mm") + ' (Irish time)' : '';
      const ref = mail.reference.toUpperCase();
      // A CV check request carries its score and fix list; every other contact gets the plain acknowledgement.
      const results = customer && contact && mail.results && Number.isInteger(mail.results.score)
        && Array.isArray(mail.results.fixes) && mail.results.fixes.length ? mail.results : null;
      const subject = introCall ? (customer ? 'Your GradHarbour ' + callName + ' is booked' : 'New GradHarbour ' + callName)
        : results ? 'Your GradHarbour CV check results'
        : contact ? 'We received your GradHarbour enquiry' : customer ? 'We received your GradHarbour session request' : 'New GradHarbour session request';
      const sentQuery = 'in:sent subject:"' + subject + '" "' + ref + '"';
      if (!properties.getProperty(sentKey)) {
        const sent = GmailApp.search(sentQuery, 0, 1);
        if (!sent.length) {
          const greeting = mail.name ? 'Hi ' + mail.name + ',\n\n' : 'Hi,\n\n';
          const body = introCall
            ? (customer
              ? greeting + 'Your ' + (followUp ? minutes + '-minute 1-on-1 session' : 'free ' + minutes + '-minute intro call') + ' with GradHarbour is booked for ' + callTime + '. We will email you the call link before the call. To move or cancel it, reply to this email.\n\nThanks,\nThe GradHarbour team\n\nBooking reference: ' + ref
              : 'A new ' + callName + ' is booked for ' + callTime + '. Details are in Website messages.\n\nBooking reference: ' + ref + '\n' + SITE + '/staff#enquiries')
            : results
            ? greeting + 'Thanks for using the GradHarbour CV check. Your CV structure score is ' + results.score + ' out of 100.\n\n'
              + 'Your top fixes, biggest first:\n' + results.fixes.map((fix, i) => (i + 1) + '. ' + fix).join('\n') + '\n\n'
              + 'When you have made the changes, check your CV again: ' + SITE + '/#cv\n'
              + 'To see which GradHarbour service suits you, start the fit check: ' + SITE + '/fit-check\n\n'
              + 'The score checks the structure and content of your CV only. You can reply to this email with any question.\n\nThanks,\nThe GradHarbour team\n\nRequest reference: ' + ref
            : contact
            ? greeting + 'Thanks for contacting GradHarbour. We received your enquiry and will get back to you by email. You can reply here if you need to add anything.\n\nThanks,\nThe GradHarbour team\n\nRequest reference: ' + ref
            : customer
            ? greeting + 'Thanks for requesting a session with GradHarbour. We received your request and will email you to arrange a time.\n\nThanks,\nThe GradHarbour team\n\nRequest reference: ' + ref
            : 'A new session request is ready in Website messages.\n\nRequest reference: ' + ref + '\n' + SITE + '/staff#enquiries';
          GmailApp.sendEmail(mail.to, subject, body, { name: 'GradHarbour', replyTo: MAILBOX });
        }
        properties.setProperty(sentKey, String(Date.now()));
      }
      const thread = GmailApp.search(sentQuery + ' to:' + mail.to, 0, 1)[0];
      if (!thread) continue;
      if (!customer) {
        const label = GmailApp.getUserLabelByName(SESSION_LABEL) || GmailApp.createLabel(SESSION_LABEL);
        thread.addLabel(label).moveToInbox().markUnread();
      }
      for (const address of (Array.isArray(mail.copies) ? mail.copies : [])) {
        const copyKey = 'SENT_' + mail.id + '_' + address;
        if (properties.getProperty(copyKey)) continue;
        if (!GmailApp.search(sentQuery + ' to:' + address, 0, 1).length) {
          GmailApp.sendEmail(address, subject,
            'A new GradHarbour session request is open in the shared queue.\n\nRequest reference: ' + ref + '\n' + SITE + '/staff#enquiries',
            { name: 'GradHarbour', replyTo: MAILBOX });
        }
        properties.setProperty(copyKey, String(Date.now()));
      }
      bookingMailRequest('sent', key, { id: mail.id, lease, threadId: thread.getId() });
    }
    if (properties.getProperty('ENABLE_CONTROLLED_PILOT_MAIL') === 'true') {
      try { deliverControlledPilotNotices(properties); }
      catch (_) { console.error('GradHarbour controlled pilot notices need attention.'); }
    }
    const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
    for (const [name, value] of Object.entries(properties.getProperties())) {
      if (name.startsWith('SENT_') && Number(value) < cutoff) properties.deleteProperty(name);
    }
  } finally {
    lock.releaseLock();
  }
}

function bookingMailRequest(action, key, payload, site = SITE, siteAccess = '') {
  const headers = { Authorization: 'Bearer ' + key };
  if (siteAccess) headers['OAI-Sites-Authorization'] = 'Bearer ' + siteAccess;
  const response = UrlFetchApp.fetch(site + '/api/booking-mail/' + action, {
    method: 'post',
    contentType: 'application/json',
    headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const status = response.getResponseCode();
  if (status !== 200) throw new Error('GradHarbour booking email request returned HTTP ' + status + '.');
  return JSON.parse(response.getContentText());
}

function deliverControlledPilotNotices(properties) {
  if (MailApp.getRemainingDailyQuota() < 4) return;
  const key = properties.getProperty('CONTROLLED_PILOT_MAIL_KEY');
  const siteAccess = properties.getProperty('CONTROLLED_PILOT_SITE_ACCESS');
  if (!key || key.length < 32 || !siteAccess) throw new Error('Controlled pilot mail settings are incomplete.');
  const { lease, messages } = bookingMailRequest('pilot-claim', key, {}, PILOT_SITE, siteAccess);
  for (const mail of messages) {
    const query = 'in:sent to:' + mail.to + ' "' + mail.reference + '"';
    const sentKey = 'SENT_' + mail.reference;
    if (!properties.getProperty(sentKey)) {
      if (!GmailApp.search(query, 0, 1).length) {
        GmailApp.sendEmail(mail.to, mail.subject, mail.body + '\n\nDelivery reference: ' + mail.reference,
          { name: 'GradHarbour', replyTo: MAILBOX });
      }
      properties.setProperty(sentKey, String(Date.now()));
    }
    bookingMailRequest('pilot-sent', key, { id: mail.id, lease }, PILOT_SITE, siteAccess);
  }
}
