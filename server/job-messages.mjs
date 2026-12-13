function jobMessageId(row,address) { return '<gh-' + row.id + '@' + address.split('@')[1] + '>'; }
function jobMimeLines(value) { return jobBase64(jobEncoder.encode(value)).match(/.{1,76}/g)?.join('\r\n') || ''; }
function jobPart(type,filename,body) {
  return ['Content-Type: '+type,'Content-Transfer-Encoding: base64',
    ...(filename?['Content-Disposition: attachment; filename="'+filename+'"']:[]),'',body].join('\r\n');
}
function jobApplicationMime(row,job,account,profile,cv,bytes) {
  const subject = (job.pilotBoard?'[GradHarbour pilot] ':'') + 'Application for ' + job.role + ' | GH-' + row.id;
  const boundary = 'GradHarbour-' + row.id;
  const body = job.pilotBoard ? 'This controlled test uses a fictional candidate and an open vacancy for discovery. The attached CV is for the GradHarbour pilot.\n\nThe GradHarbour team' :
    'Hello,\n\nI am applying for the ' + job.role + ' role at ' + job.company + '. Please find my CV attached.\n\nThank you for considering my application.\n\nKind regards,\n' + profile.name;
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
    stmt(db,"UPDATE delegated_work SET state='emailed',reason=?,delivery_thread=?,next_at=?,sent_at=COALESCE(sent_at,?) WHERE id=?",
      JSON.parse(row.vacancy_json).pilotBoard ? 'Gmail accepted the controlled test email. Awaiting a simulated reply.' : 'Gmail accepted the application email. Employer receipt is pending.',result.threadId,at,at,row.id),
    stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at) VALUES (?,?,'sent-email',?,?)",'sent-email-'+row.id,row.candidate_id,row.id,at),
    // Logged once: the notice row above is only new the first time this email is recorded.
    systemActivity(db,ACTIVITY_ENGINE,'Application emailed to the employer',row.id,row.candidate_id,at),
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
  if (await stmt(db,'SELECT provider_id FROM job_mail_events WHERE work_id=? AND provider_id=?',row.id,event.id).first()) return;
  const meeting=event.meeting||null;
  const mailPayload=JSON.stringify({category:event.category,subject:event.subject,date:event.date,details:event.details || '',link:event.link || '',meeting});
  const queries=[stmt(db,'INSERT OR IGNORE INTO job_mail_events(work_id,provider_id,category,received_at,subject,meeting_json,source_thread) VALUES (?,?,?,?,?,?,?)',row.id,event.id,event.category,event.date,event.subject,meeting?JSON.stringify(meeting):null,event.sourceThread||null),
    systemActivity(db,ACTIVITY_ENGINE,'Employer update: '+event.category,row.id,row.candidate_id,at)];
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


function jobMessageMetadata() {
  const params=new URLSearchParams({format:'metadata'});
  for(const key of ['From','Subject','Auto-Submitted','Authentication-Results','Message-ID','Reply-To','References','In-Reply-To'])
    params.append('metadataHeaders',key);
  return params;
}

function jobExactReference(message,row,account) {
  const subject=jobHeader(message,'Subject').toLowerCase();
  const marker='gh-'+row.id.toLowerCase();
  const index=subject.indexOf(marker);
  if(index>=0 && !/[a-z0-9-]/i.test(subject.charAt(index-1)) && !/[a-z0-9-]/i.test(subject.charAt(index+marker.length))) return true;
  const references=jobHeader(message,'References')+' '+jobHeader(message,'In-Reply-To');
  return row.delivery_method==='gmail' && references.toLowerCase().split(/\s+/).includes(jobMessageId(row,account.address).toLowerCase());
}

async function jobEmployerMessage(env,row,account,recruiter,message,sourceThread,requireReference) {
  if (!message || !/^[\w-]{3,200}$/.test(message.id || '') || !/^[\w-]{3,200}$/.test(sourceThread || '')) return;
  if (message.labelIds?.some(label=>['SENT','DRAFT','SPAM','TRASH'].includes(label))) return;
  if (jobHeader(message,'Auto-Submitted') && jobHeader(message,'Auto-Submitted').toLowerCase()!=='no') return;
  const millis=Number(message.internalDate);
  const started=Date.parse(row.send_started_at || row.sent_at || row.delivery_day || '1970-01-01');
  if (!Number.isSafeInteger(millis) || millis<started || millis>Date.now()+60000) return;
  const author=jobHeader(message,'From').trim();
  const sender=cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author);
  const subject=jobHeader(message,'Subject').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,240);
  const verified=Boolean(recruiter && sender===recruiter && jobVerifiedSender(message,sender));
  const exact=jobExactReference(message,row,account);
  // Search matches can come from quoted or forwarded text. Only authoritative
  // headers and an exact reference can attach a previously unknown thread.
  if(requireReference && (!verified || !exact)) return;
  const db=env.DB;
  if(await stmt(db,'SELECT provider_id FROM job_mail_events WHERE work_id=? AND provider_id=?',row.id,message.id).first()) return;
  await run(stmt(db,'INSERT OR IGNORE INTO recruiter_message_claims VALUES (?,?,?)',row.candidate_id,message.id,row.id));
  const owner=await stmt(db,'SELECT work_id FROM recruiter_message_claims WHERE candidate_id=? AND message_id=?',row.candidate_id,message.id).first();
  if(owner?.work_id!==row.id) return;
  const category=verified ? jobReplyType(subject) : 'review';
  const date=new Date(millis).toISOString();
  if(row.state==='emailed' && ['receipt','interview','rejected','offer'].includes(category)) {
    const simulated=Boolean(JSON.parse(row.vacancy_json).pilotBoard);
    await serviceRecordSubmission(db,row,{confirmation:(simulated?'Simulated recruiter email ':'Employer email ')+message.id,cvHash:row.cv_hash,coverHash:row.cover_hash});
    row.state='submitted';
  }
  await jobEvent(db,row,{id:message.id,category,subject,date,sourceThread});
  const replyTo=jobHeader(message,'Reply-To');
  if(!controlledPilotMode(env) && category==='availability' && (!replyTo || cleanEmail(replyTo)===sender))
    await pilotQueueAvailability(env,row,{id:message.id,sender,subject,date,sourceThread,replyTo:jobHeader(message,'Message-ID')});
}

// maxRows: most delegated_work rows read in this call (oldest first); the rest wait for the next call.
// budget ({room(),row}): stop before a row when room() is below one row's worst case; unread rows keep their due time.
// Returns true when the budget stopped it.
async function jobReadReplies(env,candidateEmail=null,maxRows=8,budget=null) {
  const db=env.DB;
  const rows=await all(stmt(db,"SELECT w.* FROM delegated_work w JOIN candidates c ON c.id=w.candidate_id WHERE (? IS NULL OR c.email=?) AND state IN ('emailed','submitted') AND (delivery_thread IS NOT NULL OR provider_recruiter IS NOT NULL OR json_extract(vacancy_json,'$.recruiter')<>'') AND COALESCE(reply_next_at,'1970-01-01')<=? ORDER BY COALESCE(reply_next_at,'1970-01-01') LIMIT ?",candidateEmail,candidateEmail,now(),Math.max(0,Math.min(8,maxRows))));
  let stopped=false;
  for(const row of rows) {
    if(budget && budget.room()<budget.row) { stopped=true; break; }
    try {
      const account=await jobMailboxAccess(env,row.candidate_id);
      if(!account || account.address!==row.delivery_address) continue;
      const job=JSON.parse(row.vacancy_json);
      const recruiter=job.email || row.provider_recruiter || job.recruiter;
      const params=jobMessageMetadata();
      if(row.delivery_thread) {
        const thread=await jobMailCall(env,row.candidate_id,account,'threads/'+encodeURIComponent(row.delivery_thread)+'?'+params);
        const messages=(thread.messages||[]).slice().sort((a,b)=>Number(a.internalDate)-Number(b.internalDate));
        for(const message of messages) await jobEmployerMessage(env,row,account,recruiter,message,row.delivery_thread,false);
      }
      if(!recruiter) continue;
      const after=Math.max(Math.floor(Date.parse(row.send_started_at||row.sent_at||'1970-01-01')/1000)-1,
        Math.floor(Date.now()/1000)-30*86400);
      const query=new URLSearchParams({q:'-in:sent from:'+recruiter+' after:'+after+' "GH-'+row.id+'"',maxResults:'10'});
      const found=await jobMailCall(env,row.candidate_id,account,'messages?'+query);
      for(const stub of (found.messages||[]).slice().reverse()) {
        if(!/^[\w-]{3,200}$/.test(stub.id||'') || !/^[\w-]{3,200}$/.test(stub.threadId||'') || stub.threadId===row.delivery_thread) continue;
        const owner=await stmt(db,'SELECT work_id FROM recruiter_message_claims WHERE candidate_id=? AND message_id=?',row.candidate_id,stub.id).first();
        if(owner && owner.work_id!==row.id) continue;
        const message=await jobMailCall(env,row.candidate_id,account,'messages/'+encodeURIComponent(stub.id)+'?'+params);
        if(message.id===stub.id && message.threadId===stub.threadId) await jobEmployerMessage(env,row,account,recruiter,message,stub.threadId,true);
      }
    } catch { /* Leave this customer's thread for retry; continue with others. */ }
    finally { await run(stmt(db,'UPDATE delegated_work SET reply_next_at=? WHERE id=?',serviceFuture(15),row.id)); }
  }
  return stopped;
}
