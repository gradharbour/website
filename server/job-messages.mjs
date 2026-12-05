function jobMessageId(row,address) { return '<gh-' + row.id + '@' + address.split('@')[1] + '>'; }
function jobMimeLines(value) { return jobBase64(jobEncoder.encode(value)).match(/.{1,76}/g)?.join('\r\n') || ''; }
function jobPart(type,filename,body) {
  return ['Content-Type: '+type,'Content-Transfer-Encoding: base64',
    ...(filename?['Content-Disposition: attachment; filename="'+filename+'"']:[]),'',body].join('\r\n');
}
function jobApplicationMime(row,job,account,profile,cv,bytes) {
  const subject = 'Application for ' + job.role + ' | ' + row.id.slice(0,8);
  const boundary = 'GradHarbour-' + row.id;
  const body = 'Hello,\n\nI am applying for the ' + job.role + ' role at ' + job.company + '. Please find my CV attached.\n\nThank you for considering my application.\n\nKind regards,\n' + profile.name;
  const parts = [jobPart('text/plain; charset=UTF-8',null,jobMimeLines(body)),
    jobPart('application/pdf',cv.filename.replace(/[^a-zA-Z0-9 ._-]/g,'_'),jobBase64(bytes).match(/.{1,76}/g).join('\r\n'))];
  if (row.cover_text) parts.push(jobPart('text/plain; charset=UTF-8','GradHarbour-cover-letter.txt',jobMimeLines(row.cover_text)));
  const message = ['From: '+account.address,'To: '+job.email,'Subject: =?UTF-8?B?'+jobBase64(jobEncoder.encode(subject))+'?=',
    'Message-ID: '+jobMessageId(row,account.address),'MIME-Version: 1.0','Content-Type: multipart/mixed; boundary="'+boundary+'"',
    '',...parts.flatMap(part=>['--'+boundary,part]),'--'+boundary+'--',''].join('\r\n');
  return jobBase64Url(jobEncoder.encode(message));
}

async function jobEmailRecord(db,row,result) {
  if (typeof result.threadId !== 'string' || !/^[\w-]{3,200}$/.test(result.threadId)) throw new Error('Missing Gmail thread confirmation');
  const at = now();
  await batch(db,[
    stmt(db,"UPDATE delegated_work SET state='emailed',reason='Gmail accepted the application email. Employer receipt is pending.',delivery_thread=?,next_at=? WHERE id=?",result.threadId,at,row.id),
    stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at) VALUES (?,?,'sent-email',?,?)",'sent-email-'+row.id,row.candidate_id,row.id,at),
  ]);
}

async function jobEmailLookup(env,row) {
  const account = await jobMailboxAccess(env,row.candidate_id);
  if (!account || account.address !== row.delivery_address) throw new Error('Reconnect the original job-search mailbox');
  const query = new URLSearchParams({q:'in:sent rfc822msgid:'+jobMessageId(row,account.address),maxResults:'2'});
  const results = await jobMailCall(env,row.candidate_id,account,'messages?'+query);
  if (results.messages?.length === 1) return jobEmailRecord(env.DB,row,results.messages[0]);
  throw new Error('Waiting for positive Gmail Sent confirmation');
}

function jobHeader(message,name) {
  return message.payload?.headers?.find(item=>item.name.toLowerCase()===name.toLowerCase())?.value || '';
}
function jobVerifiedSender(message,sender) {
  if (!sender) return false;
  const domain=sender.split('@')[1];
  const auth=jobHeader(message,'Authentication-Results');
  return auth.trim().toLowerCase().startsWith('mx.google.com;') &&
    auth.split(';').some(part=>/\bdmarc=pass\b/i.test(part) &&
      part.toLowerCase().match(/\bheader\.from=([a-z0-9.-]+)/)?.[1]===domain);
}
function jobReplyType(subject) {
  const value = subject.replace(/^(?:(?:re|fw|fwd):\s*)+/i,'').trim().toLowerCase();
  if (/\binterview\b.*\b(cancelled|canceled)\b|\b(cancelled|canceled)\b.*\binterview\b/.test(value)) return 'interview-cancelled';
  if (/\binterview\b.*\b(rescheduled|new time)\b|\b(rescheduled|new time)\b.*\binterview\b/.test(value)) return 'interview-rescheduled';
  if (/\b(invitation to interview|interview invitation|interview confirmed)\b/.test(value)) return 'interview';
  if (/\b(assessment invitation|online assessment)\b/.test(value)) return 'assessment';
  if (/\b(your availability|availability request)\b/.test(value)) return 'availability';
  if (/\b(documents requested|request for documents)\b/.test(value)) return 'documents';
  if (/\b(application unsuccessful|application rejection|unsuccessful application)\b/.test(value)) return 'rejected';
  if (/\b(offer of employment|job offer)\b/.test(value)) return 'offer';
  if (/\b(application received|application confirmation)\b/.test(value)) return 'receipt';
  return 'review';
}

async function jobEvent(db,row,event) {
  const at=now();
  const id=await serviceHex(jobEncoder.encode(row.id+':'+event.id));
  const mailPayload=JSON.stringify({category:event.category,subject:event.subject,date:event.date,details:event.details || '',link:event.link || ''});
  const queries=[stmt(db,'INSERT OR IGNORE INTO job_mail_events VALUES (?,?,?,?,?)',row.id,event.id,event.category,event.date,event.subject)];
  if (['interview','interview-rescheduled','interview-cancelled','assessment','availability','documents','offer','rejected'].includes(event.category)) {
    queries.push(stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at,payload_json) VALUES (?,?,'recruiter',?,?,?)",
      'recruiter-'+id,row.candidate_id,row.id,at,mailPayload));
  }
  if (['interview','interview-rescheduled','interview-cancelled'].includes(event.category)) {
    queries.push(stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at,payload_json) VALUES (?,?,'interview-staff',?,?,?)",
      'interview-'+id,row.candidate_id,row.id,at,mailPayload));
  }
  const status = ['interview','rejected','offer'].includes(event.category) ? event.category : null;
  if (status) queries.push(stmt(db,"UPDATE applications SET status=?,updated_at=?,first_interview_at=CASE WHEN ?='interview' THEN COALESCE(first_interview_at,?) ELSE first_interview_at END,first_offer_at=CASE WHEN ?='offer' THEN COALESCE(first_offer_at,?) ELSE first_offer_at END WHERE id=? AND status<>? AND status<>'withdrawn'",
    status,at,status,at,status,at,row.id,status));
  if (event.category === 'interview-cancelled') {
    queries.push(stmt(db,"UPDATE applications SET status='submitted',updated_at=? WHERE id=? AND status='interview'",at,row.id));
  }
  if (event.category === 'interview-rescheduled' || event.category === 'interview-cancelled') {
    queries.push(stmt(db,'UPDATE delegated_work SET reason=? WHERE id=?',event.category === 'interview-cancelled' ? 'Recruiter cancelled the interview. Check the original email.' : 'Recruiter updated the interview time. Check the original email.',row.id));
  }
  await batch(db,queries);
}

async function jobReadReplies(env) {
  const db=env.DB;
  const rows=await all(stmt(db,"SELECT * FROM delegated_work WHERE delivery_method='gmail' AND delivery_thread IS NOT NULL AND state IN ('emailed','submitted') AND next_at<=? ORDER BY next_at LIMIT 8",now()));
  for (const row of rows) {
    try {
      const account=await jobMailboxAccess(env,row.candidate_id);
      if (!account || account.address !== row.delivery_address) continue;
      const job=JSON.parse(row.vacancy_json);
      const params=new URLSearchParams({format:'metadata'});
      for (const key of ['From','Subject','Auto-Submitted','Authentication-Results']) params.append('metadataHeaders',key);
      const thread=await jobMailCall(env,row.candidate_id,account,'threads/'+encodeURIComponent(row.delivery_thread)+'?'+params);
      for (const message of thread.messages || []) {
        if (message.labelIds?.some(label=>['SENT','DRAFT','SPAM','TRASH'].includes(label))) continue;
        if (jobHeader(message,'Auto-Submitted') && jobHeader(message,'Auto-Submitted').toLowerCase() !== 'no') continue;
        const subject=jobHeader(message,'Subject').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,240);
        const author=jobHeader(message,'From');
        const sender=cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author);
        const millis=Number(message.internalDate);
        if (!message.id || !Number.isSafeInteger(millis) || millis<0 || millis>Date.now()+60000 || new Date(millis).toISOString().slice(0,10)<(row.delivery_day || '1970-01-01') ||
            await stmt(db,'SELECT provider_id FROM job_mail_events WHERE work_id=? AND provider_id=?',row.id,message.id).first()) continue;
        const category=sender === job.email && jobVerifiedSender(message,sender) ? jobReplyType(subject) : 'review';
        const date=new Date(millis).toISOString();
        if (row.state === 'emailed' && ['receipt','interview','rejected','offer'].includes(category)) {
          await serviceRecordSubmission(db,row,{confirmation:'Employer email '+message.id,cvHash:row.cv_hash});
          row.state='submitted';
        }
        await jobEvent(db,row,{id:message.id,category,subject,date});
      }
    } catch { /* Leave this customer's thread for retry; continue with others. */ }
    finally { await run(stmt(db,'UPDATE delegated_work SET next_at=? WHERE id=?',serviceFuture(15),row.id)); }
  }
}

