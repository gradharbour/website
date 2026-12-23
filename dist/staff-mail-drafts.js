// Operations > Messages > Emails to approve (server/customer-mail.mjs). New automated customer emails wait here as
// drafts: a team member reads each one, may correct the subject or text, then presses Send or Discard. Owners switch
// the fit check and intro call drafts and the AI draft answers to support@ mail on or off. A draft's note (team only) says
// what made it, for example which library entries an AI draft used. A draft that is no longer true, or whose person asked for
// no contact, says why it cannot be sent (draft.blocked) and offers only Discard.
import { api, byId } from '/portal-shared.js';
import { chip, el, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { isOld, onTabOpen } from '/staff-desk.js';

const root = byId('mail-drafts');

function draftCard(draft, reload, feedback) {
  const subject = el('input', { name: 'subject', maxlength: '180', value: draft.subject, required: true });
  const body = el('textarea', { name: 'body', rows: '10', maxlength: '12000', required: true });
  body.value = draft.body;
  const send = el('button', { type: 'submit', class: 'button primary', text: 'Send' });
  const discard = el('button', { type: 'button', class: 'button secondary', text: 'Discard' });
  const decide = async (action) => {
    send.disabled = discard.disabled = true;
    try {
      await api('/api/staff/mail-drafts/' + encodeURIComponent(draft.id), { method: 'POST',
        data: action === 'send' ? { action, subject: subject.value, body: body.value } : { action } });
      say(feedback, action === 'send' ? 'Sent to ' + draft.toEmail + '.' : 'Draft discarded.');
      await reload();
    } catch (error) {
      say(feedback, error.message, true);
      send.disabled = discard.disabled = false;
    }
  };
  discard.addEventListener('click', () => decide('discard'));
  const form = el('form', { class: 'portal-form', 'aria-label': 'Email to ' + draft.toEmail },
    draft.blocked ? el('p', { class: 'crm-meta', text: draft.blocked }) : null,
    draft.stopped ? el('p', { class: 'crm-meta', text: 'Sending stopped part way, so this email may already have gone. Send tries once more, Discard takes it off the list.' }) : null,
    draft.note ? el('p', { class: 'crm-meta', text: draft.note }) : null,
    el('label', {}, 'Subject', subject), el('label', {}, 'Email text', body),
    el('div', { class: 'button-row' }, draft.blocked ? null : send, discard));
  form.addEventListener('submit', (event) => { event.preventDefault(); if (!draft.blocked) decide('send'); });
  const tone = draft.state === 'failed' || draft.blocked || draft.stopped ? 'bad' : 'muted';
  const state = draft.blocked ? 'Cannot be sent' : draft.stopped ? 'Sending stopped' : draft.state === 'failed' ? 'Not sent: ' + (draft.lastError || 'error') : draft.state === 'sending' ? 'Sending' : 'Waiting';
  return el('li', {},
    el('details', {},
      el('summary', {}, el('strong', { text: draft.label }), ' ', chip(state, tone),
        el('span', { text: ' To ' + draft.toEmail + ' · ' + when(draft.createdAt) + (draft.marketing ? ' · Tips and offers' : '') })),
      form));
}

function start(session) {
  if (!root || !session.can.has('ops')) return;
  root.hidden = false;
  const list = el('ul', { class: 'portal-list', 'data-compact': '6' });
  const recent = el('ul', { class: 'portal-list' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const sender = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const funnel = el('input', { type: 'checkbox', id: 'mail-drafts-funnel' });
  // Each switch on its own line (a paragraph round the label).
  const funnelRow = el('p', { hidden: !session.can.has('settings') }, el('label', {}, funnel, ' Make drafts of fit check and intro call emails'));
  const supportAi = el('input', { type: 'checkbox', id: 'mail-drafts-support-ai' });
  const supportAiRow = el('p', { hidden: !session.can.has('settings') }, el('label', {}, supportAi, ' Make AI draft answers to support@ mail'));
  const aiNote = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const refresh = el('button', { type: 'button', class: 'button secondary', text: 'Refresh' });
  let askedAt = 0;
  const reload = async () => {
    askedAt = Date.now();
    try {
      const data = await api('/api/staff/mail-drafts');
      funnel.checked = data.funnel;
      supportAi.checked = data.supportAi;
      aiNote.hidden = data.aiReady || !session.can.has('settings');
      if (!data.aiReady) say(aiNote, 'No AI drafts are made: ANTHROPIC_API_KEY is not set. Receipts to the sender still go.');
      sender.hidden = data.senderReady;
      if (!data.senderReady) say(sender, 'No email sender is set up, so nothing can be sent yet. Set GRADHARBOUR_RESEND_KEY.', true);
      list.replaceChildren(...(data.drafts.length ? data.drafts.map((draft) => draftCard(draft, reload, feedback)) : [el('li', { class: 'empty', text: 'No emails are waiting.' })]));
      recent.replaceChildren(...(data.recent.length ? data.recent.map((draft) => el('li', {}, el('strong', { text: draft.label }),
        el('span', { text: ' · ' + (draft.state === 'sent' ? 'Sent ' + when(draft.sentAt) : 'Discarded ' + when(draft.decidedAt)) + ' · ' + draft.toEmail + (draft.decidedBy ? ' · ' + draft.decidedBy : '') })))
        : [el('li', { class: 'empty', text: 'Nothing decided yet.' })]));
    } catch (error) {
      askedAt = 0;
      say(feedback, error.message, true);
    }
  };
  refresh.addEventListener('click', reload);
  funnel.addEventListener('change', async () => {
    try {
      await api('/api/staff/mail-drafts/settings', { method: 'PUT', data: { funnel: funnel.checked } });
      say(feedback, funnel.checked ? 'Fit check and intro call drafts are on.' : 'Fit check and intro call drafts are off.');
    } catch (error) {
      funnel.checked = !funnel.checked;
      say(feedback, error.message, true);
    }
  });
  supportAi.addEventListener('change', async () => {
    try {
      await api('/api/staff/mail-drafts/settings', { method: 'PUT', data: { supportAi: supportAi.checked } });
      say(feedback, supportAi.checked ? 'AI draft answers are on. They use only the published library; check every word before you send.' : 'AI draft answers are off.');
    } catch (error) {
      supportAi.checked = !supportAi.checked;
      say(feedback, error.message, true);
    }
  });
  root.replaceChildren(el('h2', { text: 'Emails to approve' }),
    el('p', { text: 'New emails to customers wait here. Read each one, correct it if needed, then send or discard it. Nothing is sent without a team member.' }),
    el('div', { class: 'button-row' }, refresh), funnelRow, supportAiRow, aiNote, sender, feedback, list,
    el('details', {}, el('summary', { text: 'Recently sent or discarded' }), recent));
  onTabOpen(root, () => { if (isOld(askedAt)) reload(); });
}

whenStaffReady(start);
