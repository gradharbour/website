const SITE = 'https://hirebridge-ireland.akshaykumardbs1.chatgpt.site';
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
      const ref = mail.reference.toUpperCase();
      const subject = contact ? 'We received your GradHarbour enquiry' : customer ? 'We received your GradHarbour session request' : 'New GradHarbour session request';
      const sentQuery = 'in:sent subject:"' + subject + '" "' + ref + '"';
      if (!properties.getProperty(sentKey)) {
        const sent = GmailApp.search(sentQuery, 0, 1);
        if (!sent.length) {
          const body = contact
            ? 'Hi,\n\nThanks for contacting GradHarbour. We received your enquiry and will get back to you by email. You can reply here if you need to add anything.\n\nThanks,\nThe GradHarbour team\n\nRequest reference: ' + ref
            : customer
            ? 'Hi,\n\nThanks for requesting a session with GradHarbour. We received your request and will email you to arrange a time.\n\nThanks,\nThe GradHarbour team\n\nRequest reference: ' + ref
            : 'A new session request is ready in Website messages.\n\nRequest reference: ' + ref + '\n' + SITE + '/staff.html#enquiries';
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
      bookingMailRequest('sent', key, { id: mail.id, lease, threadId: thread.getId() });
    }
    const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
    for (const [name, value] of Object.entries(properties.getProperties())) {
      if (name.startsWith('SENT_') && Number(value) < cutoff) properties.deleteProperty(name);
    }
  } finally {
    lock.releaseLock();
  }
}

function bookingMailRequest(action, key, payload) {
  const response = UrlFetchApp.fetch(SITE + '/api/booking-mail/' + action, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const status = response.getResponseCode();
  if (status !== 200) throw new Error('GradHarbour booking email request returned HTTP ' + status + '.');
  return JSON.parse(response.getContentText());
}
