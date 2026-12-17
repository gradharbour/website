// GradHarbour company Gmail bridge (Google Apps Script, V8 runtime).
//
// It runs every 5 minutes in the company Google account and works through the jobs the website queues:
// booking emails, new form alerts, task emails, Google Calendar events with Google Meet links, the company
// calendar's busy times, the Google Sheet copy of the CRM, and the team's Gmail replies to website messages.
// Set-up steps are in docs/CRM.md ("Connect the company Gmail").
//
// The bridge key lives only in this project's Script properties (BRIDGE_KEY) and in the site secret
// GRADHARBOUR_BRIDGE_KEY. Never paste it into this file, a chat or an email.

const SITE = 'https://gradharbour.com';
const MAILBOX = 'gradharbour@gmail.com';
const ZONE = 'Europe/Dublin';
const AUTOMATED_LABEL = 'gh-automated';
// 2 (17 Dec 2026): the Sent-mail reply check runs every 15 minutes, not on every run. On a free Google account the
// triggers of a project may run about 90 minutes a day in all; up to 25 Gmail searches every 5 minutes used most of
// that, and once it ran out Google stopped the trigger until the next day, holding every email (the website alerts
// owners when the bridge is out of date or has not run for an hour).
const VERSION = 2;

// Run once after adding BRIDGE_KEY: it checks the account and the key, does one run, and starts the 5-minute trigger.
function startBridge() {
  checkCompanyAccount();
  bridgeKey();
  runBridge();
  if (!ScriptApp.getProjectTriggers().some((trigger) => trigger.getHandlerFunction() === 'runBridge')) {
    ScriptApp.newTrigger('runBridge').timeBased().everyMinutes(5).create();
  }
  console.log('The GradHarbour bridge is running every 5 minutes.');
}

// Stops the bridge. The website keeps the jobs: emails wait up to 2 days, then show as not sent in Operations.
function stopBridge() {
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'runBridge') ScriptApp.deleteTrigger(trigger);
  }
  console.log('The GradHarbour bridge is stopped.');
}

function checkCompanyAccount() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== MAILBOX) {
    throw new Error('Open Apps Script with the GradHarbour Gmail account (' + MAILBOX + ').');
  }
}

function bridgeKey() {
  const key = PropertiesService.getScriptProperties().getProperty('BRIDGE_KEY') || '';
  if (key.length < 32) throw new Error('Add the script property BRIDGE_KEY with the same value as the site secret GRADHARBOUR_BRIDGE_KEY.');
  return key;
}

// One call to the website. Errors name the step and the status, never the key.
function bridgeRequest(path, key, payload) {
  const response = UrlFetchApp.fetch(SITE + '/api/bridge/' + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const status = response.getResponseCode();
  if (status !== 200) {
    let message = '';
    try { message = JSON.parse(response.getContentText()).error || ''; } catch (error) { message = ''; }
    const failure = new Error('The website answered ' + path + ' with HTTP ' + status + (message ? ': ' + message : '') + '.');
    failure.status = status;
    throw failure;
  }
  return JSON.parse(response.getContentText());
}

// Google Calendar needs the Calendar advanced service (Services > Google Calendar API, identifier "Calendar").
// Set the script property CALENDAR to "off" to stop calendar work without removing the service.
function calendarReady() {
  if (PropertiesService.getScriptProperties().getProperty('CALENDAR') === 'off') return false;
  return typeof Calendar !== 'undefined' && Boolean(Calendar.Events);
}

// The 5-minute run. The website decides what to send; this script only sends it and reports back.
function runBridge() {
  checkCompanyAccount();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const key = bridgeKey();
    const properties = PropertiesService.getScriptProperties();
    const calendar = calendarReady();
    const claim = bridgeRequest('claim', key, { quota: MailApp.getRemainingDailyQuota(), calendar, version: VERSION });
    for (const job of claim.jobs || []) {
      try {
        const result = job.kind === 'calendar' ? calendarJob(job) : mailJob(job, properties);
        bridgeRequest('done', key, Object.assign({ id: job.id, lease: claim.lease, ok: true }, result));
      } catch (error) {
        // 409: the job's 10-minute lease ran out, so the website hands it out again on a later run.
        if (error.status === 409) continue;
        console.error('Job ' + job.topic + ' failed: ' + error.message);
        try {
          bridgeRequest('done', key, { id: job.id, lease: claim.lease, ok: false, error: String(error.message).slice(0, 400) });
        } catch (report) {
          console.error('Could not report the failed job: ' + report.message);
        }
      }
    }
    if (calendar) sendBusyTimes(key, properties);
    if (claim.watch && claim.watch.length && Date.now() - Number(properties.getProperty('REPLIES_AT') || 0) >= 15 * 60000) {
      sendReplies(key, claim.watch, properties);
      properties.setProperty('REPLIES_AT', String(Date.now()));
    }
    if (claim.sheet) updateSheet(key, properties);
    forgetOldEntries(properties);
  } finally {
    lock.releaseLock();
  }
}

// One email. A job is sent at most once: its id is kept for 3 days, so a retry after a lost answer does not send twice.
// The sent message's id is kept for 15 days, so the reply check never counts our own automatic emails as a reply.
function mailJob(job, properties) {
  const sentKey = 'SENT_' + job.id;
  if (properties.getProperty(sentKey)) return {};
  const to = (job.to || []).filter((address) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(address));
  if (!to.length) throw new Error('The email has no valid recipient.');
  const options = { name: 'GradHarbour', replyTo: job.replyTo || MAILBOX };
  if (job.ics) options.attachments = [Utilities.newBlob(job.ics, 'text/calendar', job.icsName || 'gradharbour.ics')];
  const message = GmailApp.createDraft(to.join(','), job.subject, job.text, options).send();
  const at = String(Date.now());
  properties.setProperty(sentKey, at);
  properties.setProperty('AUTO_' + message.getId(), at);
  message.getThread().addLabel(automatedLabel());
  return {};
}

function automatedLabel() {
  return GmailApp.getUserLabelByName(AUTOMATED_LABEL) || GmailApp.createLabel(AUTOMATED_LABEL);
}

// Events go in the company account's main calendar. Google emails the guest the invite with the Meet link, the new
// time and the cancellation itself (sendUpdates: 'all'). Each event carries the call's id, so a retry finds it
// instead of making a second one.
function calendarJob(job) {
  const zone = job.timeZone || ZONE;
  if (job.topic === 'calendar-create') {
    const found = Calendar.Events.list('primary', { privateExtendedProperty: 'ghCall=' + job.callId, maxResults: 1 }).items || [];
    let event = found[0] || Calendar.Events.insert({
      summary: job.summary,
      description: job.description,
      start: { dateTime: job.start, timeZone: zone },
      end: { dateTime: job.end, timeZone: zone },
      attendees: [{ email: job.guest.email, displayName: job.guest.name || job.guest.email }],
      conferenceData: { createRequest: { requestId: job.callId, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      extendedProperties: { private: { ghCall: job.callId } },
      guestsCanInviteOthers: false,
      guestsCanModify: false,
    }, 'primary', { conferenceDataVersion: 1, sendUpdates: 'all' });
    // Google sometimes adds the Meet link a moment later.
    if (!meetLink(event)) {
      Utilities.sleep(2000);
      event = Calendar.Events.get('primary', event.id);
    }
    return { eventId: event.id, meetUrl: meetLink(event) };
  }
  if (job.topic === 'calendar-move') {
    Calendar.Events.patch({ start: { dateTime: job.start, timeZone: zone }, end: { dateTime: job.end, timeZone: zone } },
      'primary', job.eventId, { sendUpdates: 'all' });
    return {};
  }
  if (job.topic === 'calendar-cancel') {
    try {
      Calendar.Events.remove('primary', job.eventId, { sendUpdates: 'all' });
    } catch (error) {
      // Someone already deleted the event in Google Calendar: nothing is left to cancel.
      if (!/not found|deleted|404|410/i.test(String(error.message))) throw error;
    }
    return {};
  }
  throw new Error('Unknown calendar job: ' + job.topic + '.');
}

function meetLink(event) {
  if (event.hangoutLink) return event.hangoutLink;
  const points = (event.conferenceData && event.conferenceData.entryPoints) || [];
  const video = points.find((point) => point.entryPointType === 'video');
  return video ? video.uri : '';
}

// The company calendar's busy times for the next 60 days, so the booking page never offers a time the team is busy.
// Sent at most every 15 minutes. The website stops using them when they are more than 2 hours old.
function sendBusyTimes(key, properties) {
  if (Date.now() - Number(properties.getProperty('BUSY_AT') || 0) < 15 * 60000) return;
  const from = new Date();
  const until = new Date(from.getTime() + 60 * 86400000);
  const answer = Calendar.Freebusy.query({ timeMin: from.toISOString(), timeMax: until.toISOString(), timeZone: ZONE, items: [{ id: 'primary' }] });
  const busy = (((answer.calendars || {}).primary || {}).busy || []).map((item) => ({ start: item.start, end: item.end }));
  bridgeRequest('busy', key, { busy });
  properties.setProperty('BUSY_AT', String(Date.now()));
}

// The team's own replies from the company Gmail to people with open website messages (the website's watch list).
// Emails this script sent are left out, so a booking confirmation never marks a message Replied. Checked at most every
// 15 minutes (runBridge), to keep each run short.
function sendReplies(key, watch, properties) {
  const replies = [];
  for (const item of watch.slice(0, 25)) {
    const since = Date.parse(item.since);
    const email = String(item.email || '').toLowerCase();
    if (!/^[^\s@"()]+@[^\s@"()]+$/.test(email) || !Number.isFinite(since)) continue;
    let newest = null;
    for (const thread of GmailApp.search('in:sent to:' + email + ' after:' + Math.floor(since / 1000), 0, 5)) {
      for (const message of thread.getMessages()) {
        const sentAt = message.getDate().getTime();
        if (sentAt <= since || properties.getProperty('AUTO_' + message.getId())) continue;
        if (message.getFrom().toLowerCase().indexOf(MAILBOX) < 0) continue;
        if ((message.getTo() + ',' + message.getCc()).toLowerCase().indexOf(email) < 0) continue;
        if (!newest || sentAt > newest.sentAt) newest = { sentAt, threadId: thread.getId() };
      }
    }
    if (newest) replies.push({ email, sentAt: new Date(newest.sentAt).toISOString(), threadId: newest.threadId });
  }
  if (replies.length) bridgeRequest('replies', key, { replies });
}

// The Google Sheet copy of the CRM (the last 365 days, spam left out), when the owner turns it on in Operations >
// Settings. Updated at most once an hour. The first run makes the sheet in this account's Google Drive; its link is in
// the Executions log and its id in the script property SHEET_ID. Share it only with the team.
function updateSheet(key, properties) {
  if (Date.now() - Number(properties.getProperty('SHEET_AT') || 0) < 60 * 60000) return;
  const data = bridgeRequest('sheet', key, {});
  if (!data.enabled) return;
  let book = null;
  const id = properties.getProperty('SHEET_ID');
  if (id) {
    try { book = SpreadsheetApp.openById(id); } catch (error) { book = null; }
  }
  if (!book) {
    book = SpreadsheetApp.create('GradHarbour CRM');
    properties.setProperty('SHEET_ID', book.getId());
    console.log('Made the GradHarbour CRM sheet: ' + book.getUrl());
  }
  book.setSpreadsheetTimeZone(ZONE);
  const names = data.sheets.map((sheet) => sheet.name);
  for (const sheet of data.sheets) writeSheet(book, sheet);
  // The empty first tab of a new spreadsheet goes; tabs the team added and filled stay.
  for (const tab of book.getSheets()) {
    if (names.indexOf(tab.getName()) < 0 && tab.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(tab);
  }
  properties.setProperty('SHEET_AT', String(Date.now()));
}

function writeSheet(book, sheet) {
  const tab = book.getSheetByName(sheet.name) || book.insertSheet(sheet.name);
  tab.clear();
  const width = sheet.columns.length;
  const rows = [sheet.columns.map((column) => column.label)]
    .concat(sheet.rows.map((row) => row.map((value, index) => cellValue(value, sheet.columns[index].type))));
  tab.getRange(1, 1, rows.length, width).setValues(rows);
  tab.getRange(1, 1, 1, width).setFontWeight('bold');
  tab.setFrozenRows(1);
  if (rows.length < 2) return;
  sheet.columns.forEach((column, index) => {
    const range = tab.getRange(2, index + 1, rows.length - 1, 1);
    if (column.type === 'datetime') range.setNumberFormat('yyyy-mm-dd hh:mm');
    else if (column.type === 'date') range.setNumberFormat('yyyy-mm-dd');
  });
}

// Dates become real dates in Irish time. Text that starts like a formula (= + - @) stays plain text.
function cellValue(value, type) {
  if (value === '' || value === null || value === undefined) return '';
  if (type === 'number') return typeof value === 'number' ? value : (Number(value) || String(value));
  if ((type === 'datetime' || type === 'date') && typeof value === 'string') {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T12:00:00Z') : new Date(value);
    if (!isNaN(date.getTime())) return date;
  }
  const text = String(value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

// Sent-job ids are kept for 3 days and our own message ids for 15 days. Checked at most once an hour.
function forgetOldEntries(properties) {
  if (Date.now() - Number(properties.getProperty('CLEAN_AT') || 0) < 60 * 60000) return;
  const now = Date.now();
  const all = properties.getProperties();
  for (const name of Object.keys(all)) {
    const age = now - Number(all[name]);
    if ((name.indexOf('SENT_') === 0 && age > 3 * 86400000) || (name.indexOf('AUTO_') === 0 && age > 15 * 86400000)) {
      properties.deleteProperty(name);
    }
  }
  properties.setProperty('CLEAN_AT', String(now));
}
