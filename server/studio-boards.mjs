// Scrape Studio inside GradHarbour: the public job lists of the systems employers use (docs/SCRAPE-STUDIO.md). No sign-in, one polite
// request at a time, and never a way around a refusal. A board is written "system:name": greenhouse:stripe, workday:mastercard/wd1/CorporateCareers.
//   sbDetect(url)                which board an address belongs to: "greenhouse:stripe", or ''
//   sbFind(html)                 the boards a page links to or shows inside itself, the most mentioned first
//   SB_SYSTEMS[system].read(name, net, want)    { jobs, complete, narrowed, note }: every open job on it. narrowed: it was only asked for the wanted places
//   SB_SYSTEMS[system].fill(name, job, net)     the facts of one job that the list does not carry
//   SB_SYSTEMS[system].all(name, net)           the whole list with all texts in one request, where a system has that
//   SB_SYSTEMS[system].one(name, job, net)      one advert by itself, where fill is not there for that. texts: its list has every text, so that is asked for
// A job has text(), the words our rules read, and html(), what its employer wrote, for the opened job (studio-advert.mjs). Neither is stored.
// net.json and net.text ask (studio-run.mjs): they obey robots.txt, wait between two requests to one site and throw what went wrong.
// Not here on purpose: Pinpoint and the programming door of SmartRecruiters, whose robots.txt say no, and LinkedIn, Indeed and Glassdoor.
const SB_CAP = 400; // the most jobs read from one very large list; a longer one is "read in part"
const SB_NAME = '[A-Za-z0-9][A-Za-z0-9_.+-]{0,80}';
const sbJoin = (parts, by = ', ') => [...new Set(parts.map(ssOne).filter(Boolean))].join(by);
const sbNeed = (ok) => { if (!ok) throw Object.assign(new Error('gone'), { status: 404 }); }; // a name that no longer exists often answers 200 with something else

// YYYY-MM-DD from the ways these lists write a date, or ''.
function sbDay(value) {
  const text = ssOne(value);
  const time = /^\d{12,13}$/.test(text) ? Number(text) : /^\d{10}$/.test(text) ? Number(text) * 1000 : null;
  const exact = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (exact) return jfDay([exact[1], exact[2].padStart(2, '0'), exact[3].padStart(2, '0')].join('-')) || '';
  const date = new Date(time ?? (/^(?:[A-Za-z]{3}, )?\d{1,2} [A-Za-z]{3,9} \d{4}|^[A-Za-z]{3,9} \d{1,2}, \d{4}/.test(text) ? text.replace(/^([^:]*\d{4})(?!.*\d:).*$/, '$1 UTC') : NaN));
  return Number.isNaN(date.getTime()) ? '' : jfDay(date.toISOString()) || '';
}

// A feed in XML. Only what these feeds use: elements, CDATA and character references. One with entities of its own is not read.
function sbXml(text) {
  if (/<!ENTITY/i.test(text)) throw new Error('a feed with entities of its own');
  return text;
}
const sbParts = (xml, name) => [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, 'g'))].map((hit) => hit[1]);
const sbRaw = (xml, name) => { const inside = sbParts(xml, name)[0]; return inside === undefined ? '' : inside.includes('<![CDATA[') ? inside.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : ssUnescape(inside); };
const sbTag = (xml, name) => ssOne(sbRaw(xml, name));
// A part of an advert that a system gives by itself, with its heading.
const sbPart = (name, html) => (html ? (name ? `<h3>${String(name).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h3>` : '') + html : '');

// ---------- Greenhouse ----------
const sbGreenhouse = (name) => `https://boards-api.greenhouse.io/v1/boards/${name}/jobs`;
// Some employers write only "Hybrid" where the place belongs, and keep the place itself in a field of their own or in the job's offices.
function sbGreenhousePlace(job) {
  const said = ssOne(job.location?.name);
  if (!spVague(said)) return said;
  const own = (job.metadata || []).filter((one) => /\b(?:locations?|offices?|city|cities|country|countries)\b/i.test(one?.name || '')).flatMap((one) => one.value);
  for (const names of [own, (job.offices || []).map((one) => one?.name)]) {
    const real = names.filter((one) => typeof one === 'string' && !spVague(one));
    if (real.length) return sbJoin(real.slice(0, 12), ' / ');
  }
  return said;
}
function sbGreenhouseJob(job) {
  const said = String(job.location?.name || '').toLowerCase();
  return { id: String(job.id || ''), title: job.title, url: job.absolute_url, place: sbGreenhousePlace(job), posted: sbDay(job.first_published), until: sbDay(job.application_deadline), department: sbJoin((job.departments || []).map((one) => one?.name), ' / '),
    mode: said.includes('hybrid') ? 'hybrid' : /\bremote\b|\bdistributed\b/.test(said) ? 'remote' : '', company: job.company_name, ...(job.content === undefined ? {} : { text: () => ssPlain(job.content), html: () => job.content }) };
}
async function sbReadGreenhouse(name, net, want, texts = false) {
  const data = await net.json(sbGreenhouse(name) + (texts ? '?content=true' : ''));
  sbNeed(Array.isArray(data?.jobs));
  return { jobs: data.jobs.map(sbGreenhouseJob) };
}
const sbAllGreenhouse = async (name, net) => (await sbReadGreenhouse(name, net, null, true)).jobs;
const sbFillGreenhouse = async (name, job, net) => sbGreenhouseJob(await net.json(sbGreenhouse(name) + '/' + encodeURIComponent(job.id)));

// ---------- Lever ----------
const SB_LEVER_WAYS = { remote: 'remote', hybrid: 'hybrid', 'on-site': 'onsite', onsite: 'onsite' };
const sbLever = (eu, name) => `https://api${eu ? '.eu' : ''}.lever.co/v0/postings/${name}`;
function sbLeverJob(job) {
  const said = job.categories || {}, pay = job.salaryRange || {}, spots = (said.allLocations?.length ? said.allLocations : [said.location]).filter(Boolean);
  return { id: job.id, title: job.text, url: job.hostedUrl, applyUrl: job.applyUrl, place: spots.length === 1 ? ssWithCountry(spots[0], job.country) : sbJoin(spots, ' / '), posted: sbDay(job.createdAt), department: sbJoin([said.department, said.team], ' / '),
    type: said.commitment, mode: SB_LEVER_WAYS[String(job.workplaceType || '').toLowerCase()] || '', pay: pay.min && pay.max ? `${pay.currency || ''} ${pay.min} to ${pay.max}` : '',
    text: () => ssLines([job.descriptionPlain, ...(job.lists || []).map((one) => (one.text || '') + '\n' + ssPlain(one.content)), job.additionalPlain].filter(Boolean).join('\n')).slice(0, SS_TEXT_MAX),
    html: () => [job.description, ...(job.lists || []).map((one) => sbPart(one.text, `<ul>${one.content || ''}</ul>`)), job.additional].filter(Boolean).join('\n') };
}
const sbReadLever = (eu) => async (name, net) => {
  const list = await net.json(sbLever(eu, name) + '?mode=json');
  sbNeed(Array.isArray(list));
  return { jobs: list.map(sbLeverJob) };
};
const sbOneLever = (eu) => async (name, job, net) => sbLeverJob(await net.json(sbLever(eu, name) + '/' + encodeURIComponent(job.id)));

// ---------- Ashby ----------
async function sbReadAshby(name, net) {
  const data = await net.json(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(name)}?includeCompensation=true`);
  sbNeed(Array.isArray(data?.jobs));
  return { jobs: data.jobs.filter((job) => job.isListed !== false).map((job) => {
    const way = String(job.workplaceType || (job.isRemote ? 'remote' : '')).toLowerCase();
    return { id: job.id, title: job.title, url: job.jobUrl, applyUrl: job.applyUrl, place: sbJoin([ssWithCountry(job.location, job.address?.postalAddress?.addressCountry), ...(job.secondaryLocations || []).map((one) => one?.location)], ' / '), posted: sbDay(job.publishedAt),
      department: sbJoin([job.department, job.team], ' / '), type: String(job.employmentType || '').replace(/(?<=[a-z])(?=[A-Z])/g, ' ').toLowerCase(), mode: way, pay: String(job.compensation?.scrapeableCompensationSalarySummary || job.compensation?.compensationTierSummary || '').replace(/(?<![A-Z])\$/g, 'US$'), // it writes CA$ and A$ itself
      text: () => ssLines(job.descriptionPlain).slice(0, SS_TEXT_MAX) || ssPlain(job.descriptionHtml), html: () => job.descriptionHtml || job.descriptionPlain };
  }) };
}

// ---------- Workable ----------
async function sbReadWorkable(name, net) {
  const data = await net.json(`https://apply.workable.com/api/v1/widget/accounts/${name}?details=true`);
  sbNeed(Array.isArray(data?.jobs));
  const jobs = new Map();
  for (const job of data.jobs) {
    const id = job.shortcode || job.url, spots = (job.locations || []).filter((one) => !one.hidden).map((one) => sbJoin([one.city, one.region, one.country]));
    const place = sbJoin(spots.length ? spots : [sbJoin([job.city, job.state, job.country])], ' / ');
    if (jobs.has(id)) jobs.get(id).place = sbJoin([jobs.get(id).place, place], ' / '); // one job in several towns comes as several rows
    else jobs.set(id, { id, title: job.title, url: job.url, applyUrl: job.application_url, place, posted: sbDay(job.published_on || job.created_at), department: job.department, type: String(job.employment_type || '').toLowerCase(), mode: job.telecommuting ? 'remote' : '',
      company: data.name, text: () => ssPlain(job.description), html: () => job.description });
  }
  return { jobs: [...jobs.values()] };
}

// ---------- Recruitee: its feed for job sites ----------
async function sbReadRecruitee(name, net) {
  const xml = sbXml(await net.text(`https://${name.includes('.') ? name : name + '.recruitee.com'}/api/feeds/offers.xml`));
  sbNeed(/<offers[\s/>]/.test(xml));
  return { jobs: sbParts(xml, 'offer').map((offer) => {
    const locations = sbParts(offer, 'locations')[0] || '', rest = offer.replace(/<locations[\s\S]*?<\/locations>/, ''), tag = (one) => sbTag(rest, one);
    const spots = sbParts(locations, 'location').map((one) => sbJoin([sbTag(one, 'city'), sbTag(one, 'state'), sbTag(one, 'country')]));
    return { id: tag('id') || tag('slug'), title: tag('title'), url: tag('careers_url'), applyUrl: tag('apply_url'), place: sbJoin(spots.length ? spots : [sbJoin([tag('city'), tag('country')])], ' / '), posted: sbDay(tag('published_at')), until: sbDay(tag('close_at')),
      department: tag('department'), type: tag('employment_type_code').replace(/_/g, ' '), mode: ['remote', 'hybrid'].find((one) => tag(one) === 'true') || (tag('on_site') === 'true' ? 'onsite' : ''), company: tag('company_name'),
      text: () => ssPlain(sbRaw(rest, 'description') + '\n' + sbRaw(rest, 'requirements')), html: () => sbRaw(rest, 'description') + sbPart('Requirements', sbRaw(rest, 'requirements')) };
  }) };
}

// ---------- Rippling ----------
async function sbReadRippling(name, net) {
  const list = await net.json(`https://api.rippling.com/platform/api/ats/v1/board/${name}/jobs`);
  sbNeed(Array.isArray(list));
  const jobs = new Map();
  for (const job of list) {
    const place = ssOne(job.workLocation?.label);
    if (jobs.has(job.uuid)) jobs.get(job.uuid).place = sbJoin([jobs.get(job.uuid).place, place], ' / ');
    else jobs.set(job.uuid, { id: job.uuid, title: job.name, url: job.url, place, department: job.department?.label, mode: /remote/i.test(place) ? 'remote' : '' });
  }
  return { jobs: [...jobs.values()] };
}

// ---------- Personio ----------
async function sbReadPersonio(name, net) {
  const hosts = name.includes('.') ? [name] : [name + '.jobs.personio.de', name + '.jobs.personio.com'];
  let xml, host;
  for (host of hosts) {
    try { xml = sbXml(await net.text(`https://${host}/xml?language=en`)); break; } catch (error) { if (![404, 410].includes(error.status) || host === hosts.at(-1)) throw error; }
  }
  sbNeed(/<workzag-jobs[\s/>]/.test(xml));
  return { jobs: sbParts(xml, 'position').map((job) => {
    const advert = sbParts(job, 'jobDescriptions')[0] || '', offices = sbParts(job, 'additionalOffices')[0] || '', rest = job.replace(/<jobDescriptions[\s\S]*?<\/jobDescriptions>|<additionalOffices[\s\S]*?<\/additionalOffices>/g, ''), tag = (one) => sbTag(rest, one);
    return { id: tag('id'), title: tag('name'), url: `https://${host}/job/${tag('id')}`, place: sbJoin([tag('office'), ...sbParts(offices, 'office')], ' / '), posted: sbDay(tag('createdAt')), department: tag('department'), type: sbJoin([tag('employmentType'), tag('schedule')], ' / ').replace(/-/g, ' '),
      company: tag('subcompany'), text: () => sbParts(advert, 'jobDescription').map((one) => sbTag(one, 'name') + '\n' + ssPlain(sbRaw(one, 'value'))).join('\n').slice(0, SS_TEXT_MAX),
      html: () => sbParts(advert, 'jobDescription').map((one) => sbPart(sbTag(one, 'name'), sbRaw(one, 'value'))).join('\n') };
  }) };
}

// ---------- Teamtailor ----------
const SB_TT_PAGE = 100; // jobs on one page of its feed
async function sbReadTeamtailor(name, net) {
  const host = name.includes('.') ? name : name + '.teamtailor.com', jobs = new Map();
  let complete = false;
  for (let at = 0; !complete && at < 5 * SB_TT_PAGE; at += SB_TT_PAGE) {
    const xml = sbXml(await net.text(`https://${host}/jobs.rss${at ? '?offset=' + at : ''}`));
    sbNeed(/<rss[\s>]/.test(xml));
    const page = sbParts(xml, 'item'), before = jobs.size;
    for (const item of page) {
      const link = sbTag(item, 'link'), id = /\/jobs\/(\d+)/.exec(link)?.[1] || link, way = sbTag(item, 'remoteStatus').toLowerCase();
      const spots = sbParts(item, 'tt:location').map((one) => sbJoin([sbTag(one, 'tt:city') || sbTag(one, 'tt:name'), sbTag(one, 'tt:country')]));
      jobs.set(id, { id, title: sbTag(item, 'title'), url: link, place: sbJoin(spots, ' / '), posted: sbDay(sbTag(item, 'pubDate')), department: sbTag(item, 'tt:department'), mode: { fully: 'remote', hybrid: 'hybrid', none: 'onsite' }[way] || '', text: () => ssPlain(sbRaw(item, 'description')), html: () => sbRaw(item, 'description') });
    }
    complete = page.length < SB_TT_PAGE || jobs.size === before;
  }
  return { jobs: [...jobs.values()], complete };
}

// ---------- BambooHR ----------
async function sbReadBamboo(name, net) {
  const url = `https://${name}.bamboohr.com/careers/list`, data = await net.json(url, { stay: name.toLowerCase() + '.bamboohr.com' }); // an unknown name is sent to its own home page
  sbNeed(Array.isArray(data?.result));
  return { jobs: data.result.map((job) => {
    const own = job.atsLocation || {}, said = job.location || {};
    return { id: String(job.id), title: job.jobOpeningName, url: `https://${name}.bamboohr.com/careers/${job.id}`, place: sbJoin([own.city || said.city, own.state || own.province || said.state, own.country]), department: job.departmentLabel, type: String(job.employmentStatusLabel || '').toLowerCase(),
      mode: { 1: 'remote', 2: 'hybrid' }[job.locationType] || (job.isRemote ? 'remote' : '') };
  }) };
}
async function sbFillBamboo(name, job, net) {
  const said = (await net.json(`https://${name}.bamboohr.com/careers/${encodeURIComponent(job.id)}/detail`))?.result?.jobOpening || {}, place = said.location || {};
  return { place: sbJoin([place.city, place.state, place.addressCountry]), posted: sbDay(said.datePosted), text: ssPlain(said.description), html: () => said.description, pay: typeof said.compensation === 'string' ? said.compensation : '' };
}

// ---------- Breezy, HireHive, HiBob ----------
async function sbReadBreezy(name, net) {
  const list = await net.json(`https://${name}.breezy.hr/json`);
  sbNeed(Array.isArray(list));
  return { jobs: list.map((job) => ({ id: job.id, title: job.name, url: job.url, place: sbJoin([job.location, ...(job.locations || [])].filter(Boolean).map((one) => sbJoin([one.city || one.name, one.country?.name])), ' / '), posted: sbDay(job.published_date),
    type: job.type?.name, department: job.department, pay: job.salary, mode: job.location?.is_remote ? 'remote' : '', company: job.company?.name })) };
}
async function sbReadHireHive(name, net) {
  const jobs = [];
  let more = true;
  for (let page = 1; more && page <= 5; page++) {
    const data = await net.json(`https://${name}.hirehive.com/api/v2/jobs?page=${page}&page_size=100`);
    sbNeed(Array.isArray(data?.items));
    jobs.push(...data.items.map((job) => ({ id: String(job.id || '').replace(/^job_/, ''), title: job.title, url: job.hosted_url, place: sbJoin([job.location, job.country?.name]), posted: sbDay(job.published_date), type: String(job.type?.name || '').toLowerCase(), pay: job.salary,
      department: job.category?.name ?? job.category, text: () => ssLines(job.description?.text).slice(0, SS_TEXT_MAX) || ssPlain(job.description?.html), html: () => job.description?.html || job.description?.text })));
    more = Boolean(data.meta?.has_next_page);
  }
  return { jobs, complete: !more };
}
async function sbReadHiBob(name, net) {
  const home = `https://${name}.careers.hibob.com`, data = await net.json(home + '/api/job-ad', { headers: { companyidentifier: name } });
  sbNeed(Array.isArray(data?.jobAdDetails));
  return { jobs: data.jobAdDetails.map((job) => ({ id: String(job.id || ''), title: job.title, url: `${home}/jobs/${job.id}`, place: ssWithCountry(job.site, job.country), posted: sbDay(job.publishedAt), department: job.department, type: String(job.employmentType || '').toLowerCase(),
    mode: /hybrid|remote/i.exec(job.workspaceType || '')?.[0].toLowerCase() || '', text: () => ['description', 'responsibilities', 'requirements', 'benefits'].map((key) => ssPlain(job[key])).filter(Boolean).join('\n').slice(0, SS_TEXT_MAX),
    html: () => [['', job.description], ['Responsibilities', job.responsibilities], ['Requirements', job.requirements], ['Benefits', job.benefits]].map(([name, html]) => sbPart(name, html)).join('\n') })) };
}

// ---------- Workday ----------
function sbWorkday(name) {
  const [tenant, number, site] = name.split('/'), host = `https://${tenant}.${number === 'wd' ? '' : number + '.'}myworkdayjobs.com`;
  return { host, home: `${host}/${site}`, api: `${host}/wday/cxs/${tenant}/${site}` };
}
// Every filter it offers, flat: [its field, its name, [[the name of a value, its id]]].
const sbFacets = (nodes) => (nodes || []).flatMap((node) => {
  const values = node.values || [], plain = values.filter((one) => one.id && !('facetParameter' in one)).map((one) => [one.descriptor || '', one.id]);
  return [...(plain.length ? [[node.facetParameter || '', node.descriptor || '', plain]] : []), ...sbFacets(values.filter((one) => 'facetParameter' in one))];
});
// The filter for the wanted places: { ids: { field: [id] }, country, cut }. By country when every wanted place is one ("London" is none), else by every
// office whose name fits or does not say. null: it offers no filter for places at all. No ids: no office fits. cut: it has more offices than can be asked for.
const SB_OFFICES = 60;
function sbWorkdayFilter(facets, want) {
  let offices = null, cut = false;
  for (const [field, name, values] of sbFacets(facets)) {
    const words = (field + ' ' + name).toLowerCase();
    if (words.includes('country')) {
      const ids = values.filter(([label]) => ssFits(label, want) === true).map(([, id]) => id);
      if (ids.length && want.every((word) => jpLandOf(word) || values.some(([label]) => ssFits(label, [word]) === true))) return { ids: { [field]: ids }, country: true, cut: false };
    } else if (/\blocations?\b/.test(words) && !words.includes('type')) {
      const said = values.map(([label, id]) => [ssFits(label, want), id]), ids = [...said.filter(([fits]) => fits === true), ...said.filter(([fits]) => fits === null)].map(([, id]) => id);
      cut ||= ids.length > SB_OFFICES;
      offices = { ...offices, ...(ids.length ? { [field]: ids.slice(0, SB_OFFICES) } : {}) };
    }
  }
  return offices && { ids: offices, country: false, cut };
}
function sbWorkdayDay(text) {
  const said = String(text || '').toLowerCase(), ago = said.includes('today') ? 0 : said.includes('yesterday') ? 1 : Number(/(?<!\d)(\d{1,4})\+? days? ago/.exec(said)?.[1] ?? NaN);
  return Number.isNaN(ago) ? '' : new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
}
async function sbReadWorkday(name, net, want) {
  const { home, api } = sbWorkday(name), ask = (appliedFacets, offset) => net.json(api + '/jobs', { body: { appliedFacets, limit: 20, offset, searchText: '' } });
  const everywhere = ssEverywhere(want), irish = !everywhere && want.every((word) => jpLandOf(word) === 'IE'), jobs = new Map();
  let page = await ask({}, 0), filter = null;
  if (!everywhere) {
    filter = sbWorkdayFilter(page.facets, want);
    if (filter && !Object.keys(filter.ids).length) return { jobs: [], narrowed: true, note: 'None of its offices are in your places.' };
    if (filter) page = await ask(filter.ids, 0);
  }
  let seen = 0, total = Number(page.total) || 0; // only the first page says how many there are
  while (page.jobPostings?.length) {
    for (const job of page.jobPostings) {
      const path = job.externalPath || '';
      // here: a list that was asked for Ireland has only jobs there, whatever its places say ("2 Locations"). asked: it is one of the wanted places, or
      // an office whose name does not say where it is. What such a job says itself decides (srFill).
      if (path) jobs.set(path, { id: (/_([A-Za-z0-9-]+)$/.exec(path)?.[1] || path.split('/').at(-1)).slice(0, 80), title: job.title, url: home + path, place: job.locationsText, posted: sbWorkdayDay(job.postedOn), here: Boolean(irish && filter?.country), asked: Boolean(filter) });
    }
    seen += page.jobPostings.length;
    if (jobs.size >= total || seen >= SB_CAP) break; // a job that came in between two pages moves the others on: one more page then
    page = await ask(filter?.ids || {}, seen);
    total = Math.max(total, Number(page.total) || 0);
  }
  // Whole: every job it speaks of is here, and it was asked for all of the wanted places. Its offices alone say that only when whole countries are wanted.
  const whole = jobs.size >= total;
  return { jobs: [...jobs.values()], complete: whole && (everywhere || Boolean(filter && !filter.cut && (filter.country || want.every((word) => jpLandOf(word))))), narrowed: !everywhere, note: whole ? '' : `The newest ${jobs.size} of ${total}.` };
}
async function sbFillWorkday(name, job, net) {
  const { home, api } = sbWorkday(name), said = (await net.json(api + job.url.slice(home.length)))?.jobPostingInfo;
  if (!said || said.posted === false || said.canApply === false) return null;
  return { title: said.title, place: sbJoin([ssWithCountry(said.location, said.country?.descriptor), ...(said.additionalLocations || [])], ' / '), posted: sbDay(said.startDate), until: sbDay(said.endDate), text: ssPlain(said.jobDescription), html: () => said.jobDescription, type: String(said.timeType || '').toLowerCase(),
    mode: /hybrid|remote/i.exec(said.remoteType || '')?.[0].toLowerCase() || '' };
}

// ---------- Amazon and TikTok: one list for each country or town ----------
async function sbReadAmazon(country, net) {
  const jobs = new Map();
  let total = 0, seen = 0, more = true;
  while (more) {
    const data = await net.json(`https://www.amazon.jobs/en/search.json?country=${country}&result_limit=100&offset=${seen}&sort=recent`), page = data.jobs;
    if (data.error || !Array.isArray(page)) throw new Error('its list answers with an error');
    total = Math.max(total, Number(data.hits) || 0);
    for (const job of page) {
      const id = String(job.id_icims || job.id);
      jobs.set(id, { id, title: job.title, url: 'https://www.amazon.jobs' + job.job_path, place: job.normalized_location || job.location, posted: sbDay(job.posted_date), department: job.job_category || job.business_category, type: String(job.job_schedule_type || '').replace(/-/g, ' '), company: 'Amazon',
        text: () => ssPlain((job.description || '') + '\n' + (job.basic_qualifications || '')) });
    }
    seen += page.length;
    more = page.length > 0 && jobs.size < total && seen < SB_CAP;
  }
  return { jobs: [...jobs.values()], complete: jobs.size >= total, narrowed: true, note: jobs.size >= total ? '' : `The newest ${jobs.size} of ${total}.` };
}
async function sbReadTikTok(town, net) {
  const jobs = new Map();
  let total = 0, seen = 0, more = true;
  while (more) {
    const data = await net.json('https://api.lifeattiktok.com/api/v1/public/supplier/search/job/posts', { body: { keyword: '', limit: 100, offset: seen, location_code_list: [town] }, headers: { 'website-path': 'tiktok' } }), page = data.data?.job_post_list || [];
    if (data.code) throw new Error('its list answers with error ' + Number(data.code));
    total = Math.max(total, Number(data.data?.count) || 0);
    for (const job of page) {
      const names = [], kind = String(job.recruit_type?.en_name || '').toLowerCase();
      for (let at = job.city_info; at && names.length < 6; at = at.parent) names.push(at.en_name);
      jobs.set(String(job.id), { id: String(job.id), title: job.title, url: 'https://lifeattiktok.com/search/' + job.id, place: sbJoin(names), department: job.job_category?.en_name, type: kind === 'regular' ? 'full-time' : kind, company: 'TikTok',
        text: () => [job.description, job.requirement].map((one) => ssPlain(one)).filter(Boolean).join('\n').slice(0, SS_TEXT_MAX) });
    }
    seen += page.length;
    more = page.length > 0 && jobs.size < total && seen < SB_CAP;
  }
  return { jobs: [...jobs.values()], complete: jobs.size >= total, narrowed: true, note: jobs.size >= total ? '' : `The first ${jobs.size} of ${total}.` };
}

// ---------- The table of systems ----------
// calls: how many requests one list may take, so that a step has room for all of them.
const SB_SYSTEMS = {
  greenhouse: { label: 'Greenhouse', read: sbReadGreenhouse, fill: sbFillGreenhouse, all: sbAllGreenhouse, home: (name) => 'https://job-boards.greenhouse.io/' + name },
  greenhouse_eu: { label: 'Greenhouse', read: sbReadGreenhouse, fill: sbFillGreenhouse, all: sbAllGreenhouse, home: (name) => 'https://job-boards.eu.greenhouse.io/' + name },
  lever: { label: 'Lever', read: sbReadLever(false), one: sbOneLever(false), home: (name) => 'https://jobs.lever.co/' + name }, lever_eu: { label: 'Lever', read: sbReadLever(true), one: sbOneLever(true), home: (name) => 'https://jobs.eu.lever.co/' + name },
  ashby: { label: 'Ashby', read: sbReadAshby, texts: true, home: (name) => 'https://jobs.ashbyhq.com/' + encodeURIComponent(name) }, workable: { label: 'Workable', read: sbReadWorkable, texts: true, home: (name) => `https://apply.workable.com/${name}/` },
  recruitee: { label: 'Recruitee', read: sbReadRecruitee, texts: true, home: (name) => `https://${name.includes('.') ? name : name + '.recruitee.com'}/` }, rippling: { label: 'Rippling', read: sbReadRippling, home: (name) => `https://ats.rippling.com/${name}/jobs` },
  personio: { label: 'Personio', read: sbReadPersonio, calls: 2, texts: true, home: (name) => `https://${name.includes('.') ? name : name + '.jobs.personio.de'}/` }, teamtailor: { label: 'Teamtailor', read: sbReadTeamtailor, calls: 5, texts: true, home: (name) => `https://${name.includes('.') ? name : name + '.teamtailor.com'}/jobs` },
  bamboohr: { label: 'BambooHR', read: sbReadBamboo, fill: sbFillBamboo, home: (name) => `https://${name}.bamboohr.com/careers` }, breezy: { label: 'Breezy', read: sbReadBreezy, home: (name) => `https://${name}.breezy.hr/` },
  hirehive: { label: 'HireHive', read: sbReadHireHive, calls: 5, texts: true, home: (name) => `https://${name}.hirehive.com/` }, hibob: { label: 'HiBob', read: sbReadHiBob, texts: true, home: (name) => `https://${name}.careers.hibob.com/` },
  workday: { label: 'Workday', read: sbReadWorkday, fill: sbFillWorkday, calls: 3 + SB_CAP / 20, home: (name) => sbWorkday(name).home },
  amazon: { label: 'Amazon Jobs', read: sbReadAmazon, calls: 5, home: (country) => 'https://www.amazon.jobs/en/search?country=' + country }, tiktok: { label: 'TikTok Careers', read: sbReadTikTok, calls: 5, home: (town) => 'https://lifeattiktok.com/search?location_code_list=' + town },
};
const sbCut = (board) => { const at = String(board).indexOf(':'); return [String(board).slice(0, at), String(board).slice(at + 1)]; };
const SB_WRITTEN = { workday: /^[a-z0-9-]+\/wd\d*\/[\w.-]+$/i, ashby: /^[^\s:|/?#](?:[^:|/?#]{0,118}[^\s:|/?#])?$/, amazon: /^[A-Z]{3}$/ };
// "greenhouse:stripe" as it is kept, or '' when it is no board.
function sbBoard(text) {
  const [system, name] = sbCut(String(text || '').trim());
  if (!Object.hasOwn(SB_SYSTEMS, system) || !(SB_WRITTEN[system] || new RegExp(`^${SB_NAME}$`)).test(name)) return '';
  return system + ':' + (system === 'personio' ? name.replace(/\.jobs\.personio\.(?:de|com)$/i, '') : name);
}

// ---------- Which board is this? ----------
const SB_HOSTS = [['greenhouse_eu', `^(?:job-boards|boards)\\.eu\\.greenhouse\\.io/(?!embed)(${SB_NAME})`], ['greenhouse', `^(?:job-boards|boards)\\.greenhouse\\.io/(?!embed)(${SB_NAME})`], ['greenhouse', `^(?:boards-api|api)\\.greenhouse\\.io/v1/boards/(${SB_NAME})`],
  ['lever_eu', `^(?:jobs|api)\\.eu\\.lever\\.co/(?:v0/postings/)?(${SB_NAME})`], ['lever', `^(?:jobs|api)\\.lever\\.co/(?:v0/postings/)?(${SB_NAME})`], ['ashby', '^(?:jobs\\.ashbyhq\\.com|api\\.ashbyhq\\.com/posting-api/job-board)/([^/?#]+)'],
  ['workable', `^apply\\.workable\\.com/(?!api/|j/)(${SB_NAME})`], ['workable', `^(?!www\\.|apply\\.|jobs\\.|help\\.|resources\\.)([a-z0-9-]+)\\.workable\\.com(?:/|$)`], ['rippling', `^ats\\.rippling\\.com/(?:[a-z]{2}(?:-[A-Z]{2})?/)?(${SB_NAME})/jobs`]]
  .map(([system, pattern]) => [system, new RegExp(pattern, 'i')]);
const SB_SUBS = [['recruitee', 'recruitee.com'], ['teamtailor', 'teamtailor.com'], ['breezy', 'breezy.hr'], ['hirehive', 'hirehive.com'], ['bamboohr', 'bamboohr.com'], ['personio', 'jobs.personio.de'], ['personio', 'jobs.personio.com'], ['hibob', 'careers.hibob.com']];
const SB_NO_NAMES = new Set(['embed', 'api', 'v0', 'v1', 'www', 'static', 'assets', 'app', 'support', 'help', 'docs', 'status', 'blog', 'careers', 'developer', 'partners', 'info', 'get', 'try', 'cdn', 'resources', 'career']);
function sbDetect(address) {
  let url;
  try { url = new URL(String(address || '').trim().replace(/^\/\//, 'https://')); } catch { return ''; }
  if (!/^https?:$/.test(url.protocol)) return '';
  const host = url.hostname.toLowerCase(), ask = url.searchParams;
  if (host.endsWith('greenhouse.io') && url.pathname.includes('/embed/')) return sbBoard((host.includes('.eu.') ? 'greenhouse_eu:' : 'greenhouse:') + (ask.get('for') || '').toLowerCase());
  for (const [system, pattern] of SB_HOSTS) {
    const name = pattern.exec(host + url.pathname)?.[1];
    if (name && !SB_NO_NAMES.has(name.toLowerCase())) { let plain = name; try { plain = decodeURIComponent(name); } catch { /* as it is written */ } return sbBoard(system + ':' + (['ashby', 'lever', 'lever_eu'].includes(system) ? plain : plain.toLowerCase())); }
  }
  const tenant = /^(?!www\.)([a-z0-9-]+)(?:\.(wd\d+))?\.myworkdayjobs\.com$/.exec(host), site = /^(wd\d+)\.myworkdaysite\.com$/.exec(host);
  if (tenant) {
    let parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'wday' && parts[1] === 'cxs') return sbBoard(`workday:${tenant[1]}/${tenant[2] || 'wd'}/${parts[3] || ''}`);
    if (/^[a-z]{2}-[A-Z]{2}$/.test(parts[0] || '')) parts = parts.slice(1);
    return parts[0] && !['wday', 'job'].includes(parts[0]) ? sbBoard(`workday:${tenant[1]}/${tenant[2] || 'wd'}/${parts[0]}`) : '';
  }
  if (site) { const parts = /\/recruiting\/([^/]+)\/([^/]+)/.exec(url.pathname); return parts ? sbBoard(`workday:${parts[1]}/${site[1]}/${parts[2]}`) : ''; }
  for (const [system, base] of SB_SUBS) if (host.endsWith('.' + base)) { const name = host.slice(0, -base.length - 1); return name.includes('.') || SB_NO_NAMES.has(name) ? '' : sbBoard(system + ':' + name); }
  if (/^(?:www\.)?lifeattiktok\.com$/.test(host)) return sbBoard('tiktok:' + (ask.get('location_code_list') || ''));
  if (/(?:^|\.)amazon\.jobs$/.test(host)) return 'amazon:IRL';
  return '';
}
const SB_ANY = /(?:https?:)?(?:\\?\/){2}[a-z0-9.-]+\.(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|recruitee\.com|rippling\.com|myworkdayjobs\.com|myworkdaysite\.com|jobs\.personio\.(?:de|com)|teamtailor\.com|breezy\.hr|hirehive\.com|bamboohr\.com|careers\.hibob\.com)(?:\\?\/[^\s"'<>\\)]*)*(?:\?[^\s"'<>\\)]*)?/gi;
const SB_INSIDE = /ashbyhq\.com\/(?<ashby>[\w.-]+)\/embed|Grnhse\.Settings\s*=.{0,200}?boardToken["']?\s*:\s*["'](?<greenhouse>[\w-]+)/gi;
function sbFind(html) {
  const seen = new Map(), add = (board) => { if (board) seen.set(board, (seen.get(board) || 0) + 1); }, text = String(html || '');
  for (const [address] of text.matchAll(SB_ANY)) add(sbDetect(address.replaceAll('\\/', '/').replaceAll('&amp;', '&')));
  for (const { groups } of text.matchAll(SB_INSIDE)) add(sbBoard(groups.ashby ? 'ashby:' + groups.ashby : 'greenhouse:' + groups.greenhouse.toLowerCase()));
  return [...seen].sort((a, b) => b[1] - a[1]).map(([board]) => board);
}
