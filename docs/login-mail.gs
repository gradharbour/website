// GradHarbour account codes. The website asks this Apps Script web app to email a 6-digit code from the company Gmail
// when someone creates an account or sets a new password and Resend (noreply@gradharbour.com) is not set up or refuses
// the code. Set-up: docs/HOSTING.md, "Email accounts". LOGIN_MAIL_KEY lives
// in Script properties and in the site secret GRADHARBOUR_LOGIN_MAIL_KEY only. Never paste it into this file, chat or email.
const MAILBOX = 'gradharbour@gmail.com';

function prepareLoginMail() {
  checkCompanyAccount();
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('LOGIN_MAIL_KEY')) {
    properties.setProperty('LOGIN_MAIL_KEY', Utilities.getUuid() + Utilities.getUuid());
  }
  console.log('Account emails left today: ' + MailApp.getRemainingDailyQuota());
}

function checkCompanyAccount() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== MAILBOX) {
    throw new Error('Open Apps Script using the GradHarbour Gmail account.');
  }
}

// The site sends JSON {key, to, code, minutes, purpose} and needs {ok: true} back. purpose is 'create' (Create account)
// or 'reset' (Forgot password). Nothing here logs the address or the code.
function doPost(e) {
  try {
    checkCompanyAccount();
    const key = PropertiesService.getScriptProperties().getProperty('LOGIN_MAIL_KEY');
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!key || key.length < 32 || !sameText(String(data.key || ''), key)) return answer({ ok: false, error: 'Not allowed.' });
    const to = String(data.to || '').trim();
    const code = String(data.code || '');
    const minutes = Number(data.minutes);
    const purpose = data.purpose === 'reset' ? 'reset' : data.purpose === 'create' ? 'create' : '';
    if (to.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return answer({ ok: false, error: 'Bad address.' });
    if (!/^\d{6}$/.test(code) || !Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
      return answer({ ok: false, error: 'Bad code.' });
    }
    if (!purpose) return answer({ ok: false, error: 'Bad purpose.' });
    if (MailApp.getRemainingDailyQuota() < 1) return answer({ ok: false, error: 'Mail quota reached.' });
    const ask = purpose === 'reset'
      ? 'Enter this code on the GradHarbour page to set your new password:'
      : 'Enter this code on the GradHarbour page to confirm your email:';
    const note = 'It works for ' + minutes + ' minutes. ' + (purpose === 'reset'
      ? 'If you did not ask for a new password, you can ignore this email. Your password stays the same.'
      : 'If you did not ask for it, you can ignore this email. Nothing changes until the code is used.');
    MailApp.sendEmail({
      to,
      subject: code + ' is your GradHarbour code',
      body: ask + ' ' + code + '\n\n' + note + '\n\nThe GradHarbour team',
      htmlBody: '<p>' + ask + '</p>'
        + '<p style="margin:8px 0;font:600 28px/1.2 monospace;letter-spacing:4px">' + code + '</p>'
        + '<p>' + note + '</p><p>The GradHarbour team</p>',
      name: 'GradHarbour',
    });
    return answer({ ok: true });
  } catch (_) {
    console.error('A GradHarbour account email could not be sent.');
    return answer({ ok: false, error: 'Send failed.' });
  }
}

// Compares the key in constant time, so the answer time does not leak how much of a guess was right.
function sameText(given, expected) {
  let difference = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i += 1) difference |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  return difference === 0;
}

function answer(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
