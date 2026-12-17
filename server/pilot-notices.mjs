function pilotNoticeCopy(row,origin) {
  const job=JSON.parse(row.vacancy_json || '{}');
  const role=job.role+' at '+job.company;
  const dashboard=origin+'/dashboard#profile';
  const base=jobMailCopy(row,origin);
  if (base) return base;
  // The first step is the CV, so the link opens My CVs.
  if(row.kind==='welcome') return ['Welcome to GradHarbour','Thanks for signing up. Open your dashboard to upload your CV, confirm your preferences, and connect your dedicated job-search mailbox.\n\n'+origin+'/dashboard#cv'];
  if(row.kind==='application') return ['Test application confirmation: '+role,'Your controlled application for '+role+' has a recorded simulated reply.\n\nSee the exact CV sent: '+origin+'/api/cv/'+encodeURIComponent(row.cv_id)+'\n\n'+dashboard];
  if(row.kind==='pilot-source-failure') {
    const incident=JSON.parse(row.payload_json||'{}');
    return ['Vacancy feed interruption: '+(incident.source||'Ireland pilot'),
      'Check the source status in Operations. The search will retry automatically. Recruiter reply check: '+(incident.outcomes||'unknown')+'.\n\n'+origin+'/staff#service-operations'];
  }
  if(row.kind==='action') return ['Your input is needed: '+role,row.reason+'\n\nOpen the dashboard for the next step: '+dashboard];
  return null;
}

async function pilotNoticeFounders(env,pilot) {
  const [, ...granted]=await pilotFounderRecipients(env,pilot.company);
  return granted.filter(email=>email!==pilot.candidate && email!==pilot.mailbox);
}

async function pilotSourceIncident(env,pilot,discovery,outcomes) {
  const db=env.DB;
  if (discovery==='completed') {
    await run(stmt(db,"DELETE FROM service_control WHERE key='pilot:source-incident'"));
    return;
  }
  if (!['retry','partial'].includes(discovery)) return;
  const incident=crypto.randomUUID();
  await batch(db,[
    stmt(db,"INSERT OR IGNORE INTO service_control(key,value) VALUES ('pilot:source-incident',?)",incident),
    stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at,payload_json) SELECT 'pilot-source-'||s.value,c.id,'pilot-source-failure',?,? FROM candidates c JOIN service_control s ON s.key='pilot:source-incident' WHERE c.email=?",now(),JSON.stringify({source:pilot.employer,outcomes}),pilot.candidate),
  ]);
}

async function pilotNoticeRoute(env,url,data) {
  const pilot=controlledPilot(env);
  if(!pilot?.companyMail) fail(404,'Controlled pilot notices are disabled.');
  const db=env.DB;
  const founders=await pilotNoticeFounders(env,pilot);
  const recipients=[pilot.candidate,...founders];
  const slots=recipients.map(()=>'?').join(',');
  const staffKinds="'interview-staff','pilot-source-failure'";
  if(url.pathname.endsWith('/pilot-sent')) {
    if(typeof data.id!=='string' || typeof data.lease!=='string') fail(422,'Missing delivery reference.');
    const [closed]=await batch(db,[stmt(db,"UPDATE pilot_notice_deliveries SET sent_at=COALESCE(sent_at,?) WHERE id=? AND lease=? RETURNING mail_id",now(),data.id,data.lease)]);
    const id=closed.results[0]?.mail_id;
    if(!id) fail(409,'This pilot delivery lease has expired.');
    await run(stmt(db,`UPDATE service_mail SET sent_at=COALESCE(sent_at,?) WHERE id=? AND
      (SELECT COUNT(*) FROM pilot_notice_deliveries d WHERE d.mail_id=service_mail.id AND d.sent_at IS NOT NULL AND d.recipient IN (${slots}))
      >= CASE WHEN kind IN (${staffKinds}) THEN 3 ELSE 1 END`,now(),id,...recipients));
    return json({saved:true});
  }
  if(!(await jobSwitches(db)).notifications) return json({lease:null,messages:[]});
  const rows=await all(stmt(db,`SELECT m.*,c.email,p.profile_json,w.vacancy_json,w.cv_id,w.reason
    FROM service_mail m JOIN candidates c ON c.id=m.candidate_id LEFT JOIN application_permissions p ON p.candidate_id=c.id
    LEFT JOIN delegated_work w ON w.id=m.work_id
    WHERE c.email=? AND m.sent_at IS NULL AND m.next_at<=? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=c.id)
    AND (m.kind NOT IN (${staffKinds}) OR (SELECT COUNT(*) FROM pilot_notice_deliveries d WHERE d.mail_id=m.id AND d.recipient IN (${slots}))<?)
    ORDER BY m.next_at LIMIT 12`,pilot.candidate,now(),...recipients,founders.length));
  for(const row of rows) {
    const mailPreference=JSON.parse(row.profile_json||'{}').mail;
    if(['application','sent-email'].includes(row.kind) && ['none','digest'].includes(mailPreference)) {
      await run(stmt(db,'DELETE FROM service_mail WHERE id=? AND NOT EXISTS (SELECT 1 FROM pilot_notice_deliveries WHERE mail_id=?)',row.id,row.id));
      continue;
    }
    const copy=pilotNoticeCopy(row,url.origin);
    if(!copy) continue;
    const [subject,body]=copy;
    const staff=['interview-staff','pilot-source-failure'].includes(row.kind);
    const to=staff?founders:[pilot.candidate];
    await batch(db,to.map(address=>stmt(db,"INSERT OR IGNORE INTO pilot_notice_deliveries(id,mail_id,recipient,subject,body,created_at) VALUES (?,?,?,?,?,?)",
      row.id+'|'+address,row.id,address,'[Simulated] '+subject.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,225),body+'\n\nThanks,\nThe GradHarbour team',now())));
  }
  const lease=crypto.randomUUID();
  const [picked]=await batch(db,[stmt(db,"UPDATE pilot_notice_deliveries SET lease=?,lease_until=? WHERE id IN (SELECT d.id FROM pilot_notice_deliveries d JOIN service_mail m ON m.id=d.mail_id JOIN candidates c ON c.id=m.candidate_id WHERE c.email=? AND m.sent_at IS NULL AND d.sent_at IS NULL AND (d.lease_until IS NULL OR d.lease_until<?) AND d.recipient IN ("+slots+") AND NOT EXISTS (SELECT 1 FROM service_deletion_requests dreq WHERE dreq.candidate_id=c.id) ORDER BY d.created_at,d.id LIMIT 4) RETURNING id,recipient,subject,body",lease,serviceFuture(15),pilot.candidate,now(),...recipients)]);
  const messages=await Promise.all(picked.results.map(async row=>({id:row.id,to:row.recipient,subject:row.subject,body:row.body,
    reference:'GH-NOTICE-'+(await serviceHex(jobEncoder.encode(row.id))).slice(0,24)})));
  return json({lease,messages});
}

