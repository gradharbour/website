const SUPPORT_PAGE_LIMIT = 25;

async function candidateSupportPage(db, candidateId, query) {
  const before = query.get('before');
  const after = query.get('after');
  if ((before !== null || after !== null) && (!before || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before) ||
      !after || after.length > 200)) fail(422, 'Choose a valid support message page.');
  const rows = await all(stmt(db, 'SELECT id, message, created_at AS createdAt, reply, replied_at AS repliedAt, ' +
    '(SELECT count(*) FROM support_replies r WHERE r.message_id = m.id) AS replyCount ' +
    'FROM support_messages m WHERE candidate_id = ? AND shelf IS NOT \'deleted\' AND (? IS NULL OR created_at < ? OR (created_at = ? AND id > ?)) ' +
    'ORDER BY created_at DESC, id LIMIT ?', candidateId, before, before, before, after, SUPPORT_PAGE_LIMIT + 1));
  const messages = rows.slice(0, SUPPORT_PAGE_LIMIT);
  const last = messages.at(-1);
  return json({ messages, next: rows.length > SUPPORT_PAGE_LIMIT ? { before: last.createdAt, after: last.id } : null });
}

async function candidateSupportReplies(db, candidateId, messageId, query) {
  const after = Number(query.get('after') ?? 0);
  if (!Number.isSafeInteger(after) || after < 0) fail(422, 'Choose a valid support reply page.');
  const message = await stmt(db, "SELECT reply, replied_at AS repliedAt FROM support_messages WHERE id = ? AND candidate_id = ? AND shelf IS NOT 'deleted'",
    messageId, candidateId).first();
  if (!message) fail(404, 'This support message was not found.');
  const rows = await all(stmt(db, 'SELECT r.id, r.reply, r.created_at AS createdAt FROM support_replies r ' +
    'JOIN support_messages m ON m.id = r.message_id WHERE m.candidate_id = ? AND r.message_id = ? AND r.id > ? ' +
    'ORDER BY r.id LIMIT ?', candidateId, messageId, after, SUPPORT_PAGE_LIMIT + 1));
  if (!after && !rows.length && message.reply) {
    return json({ replies: [{ reply: message.reply, createdAt: message.repliedAt }], next: null });
  }
  const replies = rows.slice(0, SUPPORT_PAGE_LIMIT);
  return json({ replies, next: rows.length > SUPPORT_PAGE_LIMIT ? replies.at(-1).id : null });
}
