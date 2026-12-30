// Operations > Messages > Emails to approve (server/customer-mail.mjs). New automated customer emails wait here as drafts: a team member
// opens one, may correct the subject or text, then sends or discards it. Each one is a short row. An email that is no longer true, or
// whose person asked for no contact, says so on the row and can only be discarded (draft.blocked). A draft's note (team only) says what
// made it, for example which library entries an AI draft used. Owners choose here which emails are written.
import { api, byId, refocus } from '/portal-shared.js';
import { chip, el, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { customerButtons, customerNames, forget, isOld, onNews, onTabOpen, panelCount, pause, redraw, time } from '/staff-desk.js';
import { workBadge } from '/staff-give.js';
import { whenShown } from '/staff-views.js';

const drafts = {
  list: byId('mail-drafts-list'), decided: byId('drafts-decided'), done: byId('drafts-done'), refresh: byId('refresh-drafts'), feedback: byId('draft-feedback'),
  sender: byId('draft-sender'), funnel: byId('drafts-funnel'), supportAi: byId('drafts-support-ai'), aiNote: byId('drafts-ai-note'), rows: new Map(), customers: new Set(), askedAt: 0,
};

// Why this one needs a look before anything else: [chip, tone, sentence]. An email that simply waits has none.
function stateOf(draft) {
  if (draft.blocked) return ['Cannot be sent', 'bad', draft.blocked];
  if (draft.stopped) return ['Sending stopped', 'bad', 'Sending stopped part way, so this email may already have gone. Send email tries once more, Discard takes it off the list.'];
  if (draft.state === 'failed') return ['Not sent', 'bad', 'The last try did not work (' + (draft.lastError || 'error') + '). Send it again, or discard it.'];
  if (draft.state === 'sending') return ['Sending', 'info', ''];
  return null;
}

function draftRow(draft, name, senderReady) {
  const state = stateOf(draft);
  const fixed = Boolean(draft.blocked) || (draft.state === 'sending' && !draft.stopped);
  const subject = el('input', { name: 'subject', maxlength: '180', value: draft.subject, required: true, readonly: fixed });
  const body = el('textarea', { name: 'body', rows: '10', maxlength: '12000', required: true, readonly: fixed });
  body.value = draft.body;
  const problem = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const send = fixed ? null : el('button', { type: 'submit', class: 'button primary', text: 'Send email', disabled: !senderReady });
  const discard = el('button', { type: 'button', class: 'button secondary', text: 'Discard', disabled: fixed && !draft.blocked });
  let busy = false;
  const decide = async (action, pressed) => {
    if (busy || (action === 'discard' && !draft.blocked && !window.confirm('Discard this email? It is not sent and cannot be brought back.'))) return;
    busy = true;
    for (const item of [send, discard]) if (item) item.disabled = true;
    row.setAttribute('aria-busy', 'true');
    say(problem, '');
    say(drafts.feedback, '');
    let said = '';
    let refused = false;
    try {
      await api('/api/staff/mail-drafts/' + encodeURIComponent(draft.id), { method: 'POST', data: action === 'send' ? { action, subject: subject.value, body: body.value } : { action } });
      said = action === 'send' ? 'Sent to ' + draft.toEmail + '.' : 'Draft discarded.';
    } catch (error) {
      // Decided by a teammate meanwhile, or no longer true: the list shows how it stands now. Anything else keeps the text, with the
      // reason under it.
      refused = true;
      if (error.status === 409) said = error.message; else say(problem, error.message, true);
    }
    busy = false;
    row.removeAttribute('aria-busy');
    if (!said) {
      if (send) send.disabled = !senderReady;
      discard.disabled = false;
      refocus(pressed, problem, true);
      return;
    }
    if (!refused) {
      drafts.rows.delete(draft.id);
      row.remove();
      // An answer to a support@ email is saved with the message it answers (supportAnswerThread, server/support-drafts.mjs).
      if (action === 'send' && draft.kind === 'support-answer') {
        for (const [path, channel] of [['/api/staff/support', 'support'], ['/api/staff/contact', 'website']]) {
          forget(path);
          document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: channel }));
        }
      }
    }
    await load();
    say(drafts.feedback, said, refused);
    refocus(pressed, drafts.feedback, true); // whoever is writing in another email by now stays there
  };
  discard.addEventListener('click', () => decide('discard', discard));
  const form = el('form', { class: 'portal-form crm-draft-form', 'aria-label': 'Email to ' + draft.toEmail },
    draft.note ? el('p', { class: 'crm-meta', text: draft.note }) : null,
    el('label', {}, 'Subject', subject), el('label', {}, 'Email text', body), problem,
    el('div', { class: 'portal-actions' }, send, draft.blocked ? null : discard, customerButtons({ id: draft.candidateId, email: draft.candidateId ? draft.toEmail : '' })));
  form.addEventListener('submit', (event) => { event.preventDefault(); if (send) decide('send', send); });
  const row = el('li', { class: 'crm-draft', 'data-id': draft.id },
    el('details', {}, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('strong', { text: draft.subject }),
      el('span', { class: 'crm-chips' }, workBadge({ kind: 'draft', id: draft.id, lead: draft.lead, person: draft.person, customer: { id: draft.candidateId } }), state ? chip(state[0], state[1]) : null)),
      el('span', { class: 'crm-meta' }, 'To ' + (name ? name + ', ' : '') + draft.toEmail + ' · ' + draft.label + (draft.marketing ? ', tips and offers' : '') + ' · ', time(draft.createdAt))), form),
    state?.[2] ? el('p', { class: 'crm-why', text: state[2] }) : null,
    draft.blocked ? el('div', { class: 'portal-actions' }, discard) : null);
  return row;
}

// news: read by itself (onNews). Nothing is drawn while somebody is at work, and a failure is not told.
async function load({ news = null } = {}) {
  drafts.askedAt = Date.now();
  const resume = pause(drafts.refresh);
  try {
    const [data, names] = await Promise.all([api('/api/staff/mail-drafts'), customerNames()]);
    if (news && !news()) return;
    if (drafts.feedback.hasAttribute('data-error')) say(drafts.feedback, ''); // why the last load did not work
    drafts.funnel.checked = data.funnel;
    drafts.supportAi.checked = data.supportAi;
    say(drafts.aiNote, data.aiReady ? '' : 'No AI answers are written yet: ANTHROPIC_API_KEY is not set. The sender still gets a receipt.');
    say(drafts.sender, data.senderReady ? '' : 'No email sender is set up, so nothing can be sent yet. Set GRADHARBOUR_RESEND_KEY.', true);
    // An email that did not change keeps its row, open or not, with what is typed in it.
    const before = drafts.rows;
    drafts.customers = new Set(data.drafts.map((draft) => draft.candidateId));
    drafts.rows = new Map(data.drafts.map((draft) => {
      const name = names.get(draft.candidateId) || '';
      const key = JSON.stringify([draft, name, data.senderReady]);
      const known = before.get(draft.id);
      return [draft.id, known?.key === key ? known : { key, row: draftRow(draft, name, data.senderReady) }];
    }));
    redraw(drafts.list, ...(drafts.rows.size ? [...drafts.rows.values()].map(({ row }) => row) : [el('li', { class: 'empty', text: 'No emails are waiting.' })]));
    drafts.decided.hidden = !data.recent.length;
    drafts.done.replaceChildren(...data.recent.map((draft) => el('li', {}, el('strong', { text: draft.subject }),
      el('p', { class: 'crm-meta', text: [(draft.state === 'sent' ? 'Sent ' + when(draft.sentAt) : 'Discarded ' + when(draft.decidedAt)) + (draft.decidedBy ? ' by ' + draft.decidedBy : ''),
        'to ' + draft.toEmail, draft.label].join(' · ') }))));
    panelCount('mail-drafts', data.drafts.length);
  } catch (error) {
    if (news) return;
    drafts.askedAt = 0;
    say(drafts.feedback, error.message, true);
  } finally { resume(); }
}

// Owners choose which emails are written. A choice that was not saved goes back.
function startChoice(box, key, on, off) {
  box.addEventListener('change', async () => {
    try {
      await api('/api/staff/mail-drafts/settings', { method: 'PUT', data: { [key]: box.checked } });
      say(drafts.feedback, box.checked ? on : off);
    } catch (error) {
      box.checked = !box.checked;
      say(drafts.feedback, error.message, true);
    }
  });
}

whenStaffReady((session) => {
  if (!drafts.list || !session.can.has('ops')) return;
  drafts.refresh.addEventListener('click', () => { say(drafts.feedback, ''); load(); });
  startChoice(drafts.funnel, 'funnel', 'Emails after a fit check or an intro call are written again.', 'Emails after a fit check or an intro call are no longer written.');
  startChoice(drafts.supportAi, 'supportAi', 'AI writes answers again, only from the published library. Check every word before you send.', 'AI no longer writes answers.');
  onNews(drafts.list, { key: 'mail-drafts', about: ({ area, customer }) => area === 'messages' || (area === 'work' && customer && drafts.customers.has(customer)), read: (news) => load({ news }), off: () => { drafts.askedAt = 0; },
    askedAt: () => drafts.askedAt }); // some are written at night, without a line in the log
  // My work opens one email to read.
  document.addEventListener('gh:open-line', async ({ detail }) => {
    if (detail.kind !== 'draft') return;
    if (!drafts.rows.has(detail.id)) await load();
    const row = drafts.rows.get(detail.id)?.row;
    if (!row) { say(drafts.feedback, 'This email is not waiting any more.', true); return; }
    row.querySelector('details').open = true;
    whenShown(() => row.scrollIntoView({ block: 'start' }));
    row.querySelector('summary').focus({ preventScroll: true });
  });
  // Loads with the tab, not only with this list: how many wait is on the switch above every list of Messages.
  for (const part of [byId('message-switch'), drafts.list]) onTabOpen(part, () => { if (isOld(drafts.askedAt)) load(); });
});
