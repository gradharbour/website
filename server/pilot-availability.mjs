async function pilotQueueAvailability(env,row,event) {
  if (env.GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED!=='true') return;
  if (!event.replyTo || !/^<[^<>\s]+@[^<>\s]+>$/.test(event.replyTo) || event.replyTo.length>300 ||
    !event.subject || event.subject.length>210 || Date.parse(event.date)<Date.now()-3*86400000) return;
  const db=env.DB;
  const permission=await stmt(db,"SELECT mode,revision,profile_json FROM application_permissions WHERE candidate_id=?",row.candidate_id).first();
  const profile=JSON.parse(permission?.profile_json||'{}');
  if (permission?.mode!=='active' || profile.availabilityReplies!==true || !profile.availability?.trim()) return;
  // Only a general request for availability can use the standing answer.
  if (!JOB_AVAILABILITY.test(event.subject)) return;
  if(/\b(?:tomorrow|today|this week|next week|am|pm)\b|\d{1,2}[/:.-]\d{1,2}/i.test(event.subject)) return;
  const id=await serviceHex(jobEncoder.encode(row.id+':'+event.id));
  await run(stmt(db,"INSERT OR IGNORE INTO availability_replies(id,work_id,candidate_id,revision,address,reply_to,subject,availability,created_at,status,source_thread) VALUES (?,?,?,?,?,?,?,?,?,'pending',?)",
    id,row.id,row.candidate_id,permission.revision,event.sender,event.replyTo,event.subject,profile.availability.trim(),now(),event.sourceThread||null));
}

async function pilotAvailabilityReplies(env) {
  if (env.GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED!=='true' || env.GRADHARBOUR_SUBMISSIONS_ENABLED!=='true') return;
  const db=env.DB;
  const rows=await all(stmt(db,"SELECT v.*,COALESCE(v.source_thread,w.delivery_thread) AS delivery_thread,w.delivery_address FROM availability_replies v JOIN delegated_work w ON w.id=v.work_id WHERE v.status IN ('pending','checking') AND v.created_at>=? ORDER BY v.created_at LIMIT 4",serviceFuture(-4320)));
  for(const row of rows) {
    try {
      const account=await jobMailboxAccess(env,row.candidate_id);
      if(!account || account.address!==row.delivery_address) continue;
      const messageId='<gh-availability-'+row.id+'@'+account.address.split('@')[1]+'>';
      const finish=()=>run(stmt(db,"UPDATE availability_replies SET status='sent' WHERE id=? AND status='checking'",row.id));
      if(row.status==='checking') {
        const query=new URLSearchParams({q:'in:sent rfc822msgid:'+messageId,maxResults:'2'});
        const result=await jobMailCall(env,row.candidate_id,account,'messages?'+query);
        if(result.messages?.length===1 && result.messages[0].threadId===row.delivery_thread) await finish();
        continue;
      }
      if(!account.canSend) {
        await run(stmt(db,"UPDATE availability_replies SET status='manual' WHERE id=? AND status='pending'",row.id));
        continue;
      }
      const [claimed]=await batch(db,[stmt(db,"UPDATE availability_replies SET status='checking' WHERE id=? AND status='pending' AND EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=availability_replies.candidate_id AND p.mode='active' AND p.revision=availability_replies.revision AND json_extract(p.profile_json,'$.availabilityReplies')=1) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=availability_replies.candidate_id) RETURNING id",row.id)]);
      if(!claimed.results.length) {
        await run(stmt(db,"UPDATE availability_replies SET status='manual' WHERE id=? AND status='pending'",row.id));
        continue;
      }
      const subject='=?UTF-8?B?'+jobBase64(jobEncoder.encode(row.subject))+'?=';
      const body='Hello,\n\nThank you for getting in touch. My availability is:\n\n'+row.availability+'\n\nPlease let me know which time works for you.\n\nThank you.';
      const mime=['From: '+account.address,'To: '+row.address,'Subject: '+subject,'Message-ID: '+messageId,
        'In-Reply-To: '+row.reply_to,'References: '+row.reply_to,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64','',jobMimeLines(body),''].join('\r\n');
      const sent=await jobMailCall(env,row.candidate_id,account,'messages/send',{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify({threadId:row.delivery_thread,raw:jobBase64Url(jobEncoder.encode(mime))})});
      if(sent.threadId===row.delivery_thread) await finish();
    } catch { /* Leave an uncertain send for Sent reconciliation. */ }
  }
}

