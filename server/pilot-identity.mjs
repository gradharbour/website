function pilotCanonicalUrl(value) {
  try {
    const url=new URL(value);
    if(url.protocol!=='https:' || url.username || url.password) return '';
    if (url.hostname==='boards.greenhouse.io') url.hostname='job-boards.greenhouse.io';
    url.hash='';
    url.pathname=url.pathname.replace(/\/+$/,'') || '/';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|gh_src|source|ref|trk|trackingId)$/i.test(key)) url.searchParams.delete(key);
    }
    const greenhouse=url.hostname==='job-boards.greenhouse.io';
    const match=greenhouse?url.pathname.match(/^\/(?:embed\/job_app|[^/]+\/jobs\/(\d+))$/):null;
    const greenhouseId=match?.[1] || (match && url.searchParams.get('token')) || url.searchParams.get('gh_jid');
    if (/^\d+$/.test(greenhouseId || '')) return 'greenhouse:'+greenhouseId;
    // A company-wide careers page is not a vacancy identifier.
    if (!url.search && (url.pathname==='/' || /\/(?:careers|jobs|vacancies|open-roles)$/i.test(url.pathname))) return '';
    url.searchParams.sort();
    return url.href;
  } catch { return ''; }
}

function pilotJobIdentity(job) {
  const identity=['req:'+JSON.stringify([job.employerKey,job.requisition])];
  for(const alias of job.aliases||[]) identity.push('req:'+JSON.stringify([alias.employerKey,alias.requisition]));
  const address=pilotCanonicalUrl(job.url);
  if(address) identity.push('url:'+address);
  return [...new Set(identity)];
}

async function pilotAlreadySent(db,row,keys) {
  const placeholders=keys.map(()=>'?').join(',');
  const claim=await stmt(db,'SELECT work_id FROM vacancy_send_claims WHERE candidate_id=? AND work_id<>? AND identity_key IN ('+placeholders+') LIMIT 1',row.candidate_id,row.id,...keys).first();
  if (claim) return true;
  const legacy=await all(stmt(db,"SELECT w.vacancy_json AS value,m.url FROM applications a JOIN matches m ON m.id=a.match_id LEFT JOIN delegated_work w ON w.id=m.id WHERE m.candidate_id=? AND m.id<>? UNION ALL SELECT vacancy_json AS value,'' AS url FROM delegated_work WHERE candidate_id=? AND id<>? AND state IN ('checking','emailed','submitted')",
    row.candidate_id,row.id,row.candidate_id,row.id));
  const candidates=new Set(keys);
  return legacy.some(prior=>prior.value ? pilotJobIdentity(JSON.parse(prior.value)).some(key=>candidates.has(key)) :
    candidates.has('url:'+pilotCanonicalUrl(prior.url)));
}

