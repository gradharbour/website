// CV score: reads the file in the browser only. Nothing is uploaded.
(function () {
  'use strict';
  var PDFJS_WORKER = '/pdf-worker-6.5.438.mjs';
  var JSZIP = '/jszip-3.10.1.js';
  var MAX_BYTES = 5 * 1024 * 1024;

  // The page requires Trusted Types (server/security.mjs). This default policy lets exactly two files of this site load
  // as scripts: the PDF reader's worker (started by the reader) and JSZip. Any other script address is refused.
  if (window.trustedTypes && !window.trustedTypes.defaultPolicy) {
    window.trustedTypes.createPolicy('default', {
      createScriptURL: function (value) {
        var url = new URL(value, location.href);
        return url.origin === location.origin && !url.search && !url.hash && [PDFJS_WORKER, JSZIP].indexOf(url.pathname) !== -1 ? url.href : null;
      }
    });
  }

  var FIELDS = [
    ['Data and analytics', ['sql', 'python', 'tableau', 'power bi', 'excel', 'data analysis', 'analytics', 'statistics', 'dashboard', 'machine learning', 'etl', 'pandas', 'reporting']],
    ['Software engineering', ['javascript', 'java', 'react', 'node', 'api', 'git', 'aws', 'docker', 'typescript', 'c++', 'backend', 'frontend', 'kubernetes', 'software']],
    ['Sales and business development', ['sales', 'crm', 'salesforce', 'lead generation', 'pipeline', 'cold calling', 'prospecting', 'quota', 'account management', 'b2b', 'negotiation', 'revenue']],
    ['Marketing', ['marketing', 'seo', 'google ads', 'social media', 'content', 'campaign', 'email marketing', 'brand', 'meta ads', 'copywriting', 'google analytics']],
    ['Finance and accounting', ['accounting', 'finance', 'audit', 'reconciliation', 'accounts payable', 'accounts receivable', 'financial', 'sap', 'ledger', 'tax', 'budget', 'forecast', 'acca']],
    ['Customer support', ['customer service', 'customer support', 'zendesk', 'tickets', 'call centre', 'call center', 'complaints', 'customer experience', 'helpdesk', 'chat support']],
    ['Operations and supply chain', ['operations', 'supply chain', 'logistics', 'procurement', 'inventory', 'warehouse', 'lean', 'six sigma', 'scheduling', 'vendor']],
    ['Human resources', ['recruitment', 'human resources', 'onboarding', 'payroll', 'talent', 'employee relations', 'hris', 'interviewing']],
    ['Healthcare', ['patient', 'clinical', 'nursing', 'hospital', 'healthcare', 'care assistant', 'pharmacy', 'medical']],
    ['Engineering', ['mechanical', 'electrical', 'civil', 'autocad', 'solidworks', 'manufacturing', 'quality control', 'maintenance', 'commissioning']],
    ['Project management', ['project management', 'agile', 'scrum', 'stakeholder', 'jira', 'prince2', 'pmp', 'roadmap', 'delivery']],
    ['Hospitality and retail', ['retail', 'hospitality', 'barista', 'restaurant', 'store', 'till', 'stock', 'hotel', 'front of house']]
  ];
  // The score's six parts, in the order the result shows them. Every check adds its points to one part.
  var PARTS = [['contact', 'Contact details'], ['sections', 'Sections'], ['length', 'Length'],
    ['numbers', 'Results and numbers'], ['verbs', 'Action verbs'], ['dates', 'Dates and wording']];
  var VERBS = ['led', 'built', 'grew', 'cut', 'managed', 'created', 'designed', 'delivered', 'increased', 'reduced', 'launched', 'developed', 'improved', 'analysed', 'analyzed', 'won', 'trained', 'sold', 'negotiated', 'automated', 'implemented', 'organised', 'organized', 'resolved', 'achieved', 'generated', 'handled', 'supported', 'processed', 'prepared', 'planned', 'ran', 'saved', 'wrote', 'coordinated'];

  function loadScript(src) {
    return new Promise(function (ok, bad) {
      var s = document.createElement('script');
      s.src = src;
      var timer = setTimeout(failLoad, 12000);
      function failLoad() { clearTimeout(timer); s.remove(); bad(new Error('load')); }
      s.onload = function () { clearTimeout(timer); ok(); };
      s.onerror = failLoad;
      document.head.appendChild(s);
    });
  }

  async function readPdf(buf) {
    var pdf;
    try { pdf = await import('/pdf-reader-6.5.438.mjs'); } catch { throw new Error('load'); }
    pdf.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    var task = pdf.getDocument({ data: new Uint8Array(buf), isEvalSupported: false });
    try {
      var doc = await task.promise;
      var jobs = [];
      for (var i = 1; i <= Math.min(doc.numPages, 8); i++) {
        jobs.push(doc.getPage(i).then(function (p) { return p.getTextContent(); }).then(function (tc) {
          var out = '', lastY = null;
          tc.items.forEach(function (it) {
            var y = it.transform ? Math.round(it.transform[5]) : null;
            if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) out += '\n';
            out += it.str + (it.hasEOL ? '\n' : ' ');
            lastY = y;
          });
          return out;
        }));
      }
      var pages = await Promise.all(jobs);
      return { text: pages.join('\n'), pages: doc.numPages, photo: await pdfHasPicture(pdf, doc) };
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('password');
      throw new Error('pdf');
    } finally {
      await task.destroy().catch(function () {});
    }
  }

  // A picture on the first page is most often a photo of the person. Irish CVs leave photos out.
  async function pdfHasPicture(pdf, doc) {
    try {
      var ops = (await (await doc.getPage(1)).getOperatorList()).fnArray;
      var kinds = [pdf.OPS.paintImageXObject, pdf.OPS.paintJpegXObject, pdf.OPS.paintInlineImageXObject].filter(function (op) { return op !== undefined; });
      return ops.some(function (op) { return kinds.indexOf(op) !== -1; });
    } catch { return false; }
  }

  function readDocx(buf) {
    var photo = false;
    return (window.JSZip ? Promise.resolve() : loadScript(JSZIP)).then(function () {
      return window.JSZip.loadAsync(buf);
    }).then(function (zip) {
      var f = zip.file('word/document.xml');
      if (!f) throw new Error('docx');
      // A picture saved inside the Word file (word/media) is most often a photo of the person.
      photo = zip.file(/^word\/media\/[^/]+\.(?:png|jpe?g|gif|bmp|webp|tiff?)$/i).length > 0;
      return f.async('string');
    }).then(function (xml) {
      var text = xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      return { text: text, pages: 0, photo: photo };
    });
  }

  function readFile(file) {
    if (!file) return Promise.reject(new Error('none'));
    if (file.size > MAX_BYTES) return Promise.reject(new Error('big'));
    return file.arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf.slice(0, 4));
      if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return readPdf(buf);
      if (b[0] === 0x50 && b[1] === 0x4b) return readDocx(buf);
      if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('doc');
      if ((b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50)) throw new Error('image');
      if (file.name && !/\.(txt|md)$/i.test(file.name)) throw new Error('doc');
      var text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new Error('doc'); }
      return { text: text, pages: 0, photo: false };
    });
  }

  function has(text, word) {
    var esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-z0-9])' + esc + '($|[^a-z0-9])', 'i').test(text);
  }

  var SECTION_HEADINGS = {
    experience: ['experience', 'work experience', 'professional experience', 'relevant experience',
      'selected experience', 'employment experience', 'employment', 'employment history',
      'work history', 'career history', 'industry experience', 'technical experience',
      'research experience', 'volunteer experience', 'professional background', 'internships'],
    education: ['education', 'qualifications', 'education and qualifications',
      'education and professional qualifications', 'education and training',
      'education and certifications', 'academic background', 'educational background',
      'academic qualifications', 'academic history', 'qualifications and training'],
    skills: ['skills', 'key skills', 'core skills', 'technical skills', 'relevant skills',
      'professional skills', 'transferable skills', 'digital skills', 'additional skills',
      'technical and soft skills', 'skills and competencies', 'core competencies',
      'technical proficiencies', 'tools and technologies'],
    summary: ['summary', 'professional summary', 'career summary', 'profile',
      'personal profile', 'professional profile', 'career profile', 'personal statement',
      'about me', 'objective', 'career objective', 'summary of qualifications'],
  };

  function headingLabel(line) {
    return line.trim()
      .replace(/^(?:[•▪◦●*-]+|#{1,6}|\d{1,2}[.)])\s+/, '')
      .split(/[:：]|\s+[|–—-]\s+/, 1)[0]
      .trim()
      .replace(/^[_*]+|[_*]+$/g, '')
      .replace(/\s*[&/]\s*/g, ' and ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function hasPhone(lines) {
    return lines.some(function (line, index) {
      // Keep phone candidates on one line so adjacent dates and years cannot join.
      var blocks = line.matchAll(/(^|[ \t\u00a0\u202f:|;,·])((?:\(\+\d{1,3}\)|(?:\+|00)?(?:\(\d{1,4}\)|\d))[\d(). \t\u00a0\u202f-]{5,}\d)(?=$|[ \t\u00a0\u202f|;,·]|\.(?!\d))/g);
      for (var block of blocks) {
        var value = block[2];
        var digits = value.replace(/\D/g, '');
        var prefixed = value.startsWith('+') || value.startsWith('(+') || digits.startsWith('00');
        var nationalDigits = digits.startsWith('00') ? digits.slice(2) : digits;
        if (nationalDigits.length < 8 || nationalDigits.length > 15) continue;
        if (/^(?:(?:19|20)\d{2}[-.\s]+)+(?:19|20)\d{2}$/.test(value) ||
            /^\d{1,4}[-.]\d{1,2}[-.]\d{1,4}$/.test(value)) continue;
        var before = line.slice(0, block.index + block[1].length);
        var labelled = /\b(?:tel(?:ephone)?|mobile|phone|cell|call|contact number|whatsapp)(?:\s*(?:no\.?|number))?[\s:.-]*$/i.test(before);
        var after = line.slice(block.index + block[0].length);
        var besideEmail = /@[^@\s|;,·]+[ \t]*[|;,·][ \t]*$/.test(before) ||
          /^[ \t]*[|;,·][ \t]*[^@\s|;,·]+@/.test(after);
        var inContactHeader = index < 8 && (line.trim() === value || besideEmail);
        var northAmerican = /^[2-9]\d{2}[ .-]+[2-9]\d{2}[ .-]+\d{4}$/.test(value);
        if (prefixed ? /^[1-9]/.test(nationalDigits) :
            labelled || inContactHeader || northAmerican || /^[0(]/.test(value)) return true;
      }
      return false;
    });
  }

  // info (optional): { photo: true } when readFile found a picture in the file.
  function score(raw, info) {
    var text = raw.replace(/ /g, ' ');
    var low = text.toLowerCase();
    var sourceLines = text.split(/\r?\n/);
    var headings = new Set(sourceLines.map(headingLabel));
    function hasHeading(section) {
      return SECTION_HEADINGS[section].some(function (label) { return headings.has(label); });
    }
    var words = (text.match(/[A-Za-z][A-Za-z'’+#.-]*/g) || []).length;
    // Join wrapped lines (PDF line wraps) so PDF and Word files score alike.
    var lines = [];
    sourceLines.forEach(function (l) {
      l = l.trim();
      if (l.length < 3) return;
      var prev = lines[lines.length - 1];
      if (prev && /^[a-z(]/.test(l) && !/[.:;]$/.test(prev)) lines[lines.length - 1] = prev + ' ' + l; else lines.push(l);
    });
    var checks = [], total = 0, parts = {};
    function add(points, max, fix, part) {
      total += points;
      var sum = parts[part] || (parts[part] = { points: 0, max: 0 });
      sum.points += points;
      sum.max += max;
      if (points < max) checks.push({ lost: max - points, fix: fix });
    }

    add(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text) ? 5 : 0, 5, 'Add your email address at the top.', 'contact');
    add(hasPhone(sourceLines) ? 5 : 0, 5, 'Add a phone number with its country code.', 'contact');
    add(/linkedin\.com\/in\//i.test(text) ? 5 : 0, 5, 'Add your LinkedIn profile link.', 'contact');

    var len = words >= 350 && words <= 900 ? 15 : (words >= 250 && words <= 1100 ? 9 : (words >= 150 ? 4 : 0));
    add(len, 15, words < 350 ? 'Your CV is short (' + words + ' words). Add results to each job.' : 'Your CV is long (' + words + ' words). Cut it to two pages.', 'length');

    add(hasHeading('experience') ? 5 : 0, 5, 'Add a clear "Experience" heading.', 'sections');
    add(hasHeading('education') ? 5 : 0, 5, 'Add a clear "Education" heading.', 'sections');
    add(hasHeading('skills') ? 5 : 0, 5, 'Add a "Skills" section with the tools you use.', 'sections');
    add(hasHeading('summary') ? 5 : 0, 5, 'Add a short professional summary near the top.', 'sections');

    var body = lines.filter(function (l) { return l.split(/\s+/).length >= 6; });
    var withNum = body.filter(function (l) { return /(\d+\s?%|[€£$]\s?\d|\b\d{2,}\b)/.test(l.replace(/\b(19|20)\d{2}\b/g, '')); }).length;
    var share = body.length ? withNum / body.length : 0;
    var numPts = Math.min(20, Math.round(share / 0.6 * 20));
    add(numPts, 20, 'Only ' + withNum + ' of ' + body.length + ' lines show a number. Add results: %, €, counts.', 'numbers');

    var verbLines = body.filter(function (l) {
      var first = l.replace(/^[^A-Za-z]+/, '').split(/[\s,]+/)[0].toLowerCase();
      return VERBS.indexOf(first) !== -1;
    }).length;
    var vShare = body.length ? verbLines / body.length : 0;
    add(Math.min(15, Math.round(vShare / 0.6 * 15)), 15, 'Start each bullet with an action verb such as Led, Built or Cut.', 'verbs');

    var dates = (text.match(/\b(19|20)\d{2}\b/g) || []).length;
    add(dates >= 4 ? 10 : (dates >= 2 ? 5 : 0), 10, 'Give start and end dates for every job and course.', 'dates');

    var soft = (low.match(/\b(hard[- ]working|team player|passionate|detail[- ]oriented|responsible for|motivated)\b/g) || []).length;
    add(soft <= 1 ? 5 : (soft <= 3 ? 2 : 0), 5, 'Replace phrases like "team player" with proof of what you did.', 'dates');

    // Irish CV rules: personal details that Irish employers do not ask for, and should not see, cost points.
    var deducted = 0;
    function deduct(points, fix) {
      deducted += points;
      checks.push({ lost: points, fix: fix });
    }
    var personal = personalDetails(sourceLines, info && info.photo === true);
    PERSONAL.forEach(function (rule) {
      if (personal[rule[0]]) deduct(rule[1], rule[2]);
    });

    var fields = FIELDS.map(function (f) {
      var hit = f[1].filter(function (k) { return has(low, k); });
      return { name: f[0], hits: hit };
    }).filter(function (f) { return f.hits.length >= 2; })
      .sort(function (a, b) { return b.hits.length - a.hits.length; }).slice(0, 3);

    checks.sort(function (a, b) { return b.lost - a.lost; });
    var breakdown = PARTS.map(function (p) { var sum = parts[p[0]]; return { id: p[0], name: p[1], points: sum.points, max: sum.max }; });
    // Only shown when a personal detail was found: the points it costs, as a minus number out of 0.
    if (deducted) breakdown.push({ id: 'personal', name: 'Irish CV rules', points: -deducted, max: 0 });
    return {
      score: Math.max(0, Math.min(100, total - deducted)), words: words, fields: fields,
      fixes: checks.map(function (c) { return c.fix; }),
      gains: checks.map(function (c) { return c.lost; }), // the most points each fix can add, in the order of fixes
      parts: breakdown
    };
  }

  // Irish CV rules: [what was found, points it costs, the tip]. A photo comes from the file itself (readFile).
  var PERSONAL = [
    ['photo', 12, 'Irish CVs leave out a photo. Remove it.'],
    ['birth', 10, 'Irish CVs leave out your date of birth. Remove it.'],
    ['age', 8, 'Irish CVs leave out your age. Remove it.'],
    ['marital', 8, 'Irish CVs leave out your marital status. Remove it.'],
    ['nationality', 6, 'Irish CVs leave out your nationality. Remove it.'],
    ['gender', 6, 'Irish CVs leave out your gender. Remove it.'],
    ['religion', 6, 'Irish CVs leave out your religion. Remove it.'],
    ['pps', 10, 'Irish CVs leave out your PPS number. Remove it.']
  ];

  function personalDetails(lines, photo) {
    var found = { photo: photo };
    lines.forEach(function (raw) {
      var line = raw.replace(/[\u00a0\u202f]/g, ' ').trim();
      if (!line) return;
      var label = line.toLowerCase().replace(/^[•▪◦●*-]+\s*/, '');
      var short = line.split(/\s+/).length <= 5;
      if (/^(?:date of birth|d\.?o\.?b\.?|birth ?date|birthday|born)\b/.test(label) || /\bdate of birth\b/.test(label)) found.birth = true;
      if (/^age\s*[:\-]?\s*\d{2}\b/.test(label) || /\b\d{2} years? old\b/.test(label)) found.age = true;
      if (/\b(?:marital|civil) status\b/.test(label) ||
        (short && /^(?:status\s*[:\-]\s*)?(?:married|single|divorced|widowed|separated|engaged)\b[^a-z-]*(?:$|[,(])/.test(label))) found.marital = true;
      if (/^(?:nationality|citizenship)\s*[:\-]/.test(label) || /\bnationality\s*[:\-]/.test(label)) found.nationality = true;
      if (/^(?:gender|sex)\s*[:\-]/.test(label)) found.gender = true;
      if (/^(?:religion|faith)\s*[:\-]/.test(label)) found.religion = true;
      if (/\bpps(?:n| number| no\.?)\b/.test(label) || /\b\d{7}[a-w][a-iw]?\b/i.test(line) && /\bpps/i.test(line)) found.pps = true;
    });
    return found;
  }

  // Keyword match against a pasted job advert: the skills the advert asks for (from a fixed list), each matched with its
  // true synonyms and spelling variants, after benefits, equal-opportunity and legal text is removed from the advert.
  // [the name shown, ...the ways a CV or advert may write it]
  var SKILLS = [
    ['SQL', 'sql'], ['Python', 'python'], ['Tableau', 'tableau'], ['Power BI', 'power bi', 'powerbi'],
    ['Excel', 'excel', 'ms excel', 'microsoft excel'], ['Microsoft Office', 'microsoft office', 'ms office', 'office 365', 'microsoft 365'],
    ['Data analysis', 'data analysis', 'data analytics'], ['Statistics', 'statistics'], ['Machine learning', 'machine learning'],
    ['ETL', 'etl'], ['Pandas', 'pandas'], ['Dashboards', 'dashboards', 'dashboard'], ['Reporting', 'reporting'],
    ['JavaScript', 'javascript', 'js'], ['TypeScript', 'typescript'], ['Java', 'java'], ['React', 'react', 'react.js', 'reactjs'],
    ['Node.js', 'node.js', 'nodejs', 'node'], ['APIs', 'api', 'apis', 'rest api', 'rest apis'], ['Git', 'git'],
    ['AWS', 'aws', 'amazon web services'], ['Azure', 'azure', 'microsoft azure'], ['Google Cloud', 'google cloud', 'gcp'],
    ['Docker', 'docker'], ['Kubernetes', 'kubernetes', 'k8s'], ['Terraform', 'terraform'], ['C++', 'c++'], ['C#', 'c#', 'csharp'],
    ['Go', 'golang'], ['PostgreSQL', 'postgresql', 'postgres'], ['MySQL', 'mysql'], ['HTML', 'html', 'html5'], ['CSS', 'css', 'css3'],
    ['CI/CD', 'ci/cd', 'continuous integration'], ['Linux', 'linux'],
    ['Sales', 'sales'], ['CRM', 'crm'], ['Salesforce', 'salesforce'], ['HubSpot', 'hubspot'], ['Lead generation', 'lead generation'],
    ['Pipeline management', 'pipeline management'], ['Cold calling', 'cold calling', 'cold calls'], ['Prospecting', 'prospecting'],
    ['Account management', 'account management'], ['B2B', 'b2b'], ['Negotiation', 'negotiation', 'negotiating'],
    ['Marketing', 'marketing'], ['SEO', 'seo', 'search engine optimisation', 'search engine optimization'],
    ['Google Ads', 'google ads', 'google adwords', 'adwords'], ['Google Analytics', 'google analytics', 'ga4'],
    ['Social media', 'social media'], ['Email marketing', 'email marketing'], ['Copywriting', 'copywriting'], ['Content', 'content creation'],
    ['Accounting', 'accounting'], ['Audit', 'audit', 'auditing'], ['Reconciliation', 'reconciliation', 'reconciliations'],
    ['Accounts payable', 'accounts payable'], ['Accounts receivable', 'accounts receivable'], ['SAP', 'sap'],
    ['Forecasting', 'forecasting'], ['Budgeting', 'budgeting'], ['ACCA', 'acca'],
    ['Customer service', 'customer service', 'client service', 'customer care'], ['Customer support', 'customer support', 'client support'],
    ['Zendesk', 'zendesk'], ['Customer experience', 'customer experience'],
    ['Operations', 'operations'], ['Supply chain', 'supply chain'], ['Logistics', 'logistics'], ['Procurement', 'procurement', 'purchasing'],
    ['Inventory', 'inventory', 'stock control'], ['Lean', 'lean'], ['Six Sigma', 'six sigma'], ['Scheduling', 'scheduling'],
    ['Recruitment', 'recruitment', 'recruiting'], ['Onboarding', 'onboarding'], ['Payroll', 'payroll'], ['HRIS', 'hris'],
    ['Employee relations', 'employee relations'], ['Project management', 'project management'], ['Agile', 'agile'], ['Scrum', 'scrum'],
    ['Stakeholder management', 'stakeholder management'], ['Jira', 'jira'], ['PRINCE2', 'prince2'], ['PMP', 'pmp'],
    ['AutoCAD', 'autocad'], ['SolidWorks', 'solidworks'], ['Quality control', 'quality control'], ['Manufacturing', 'manufacturing'],
    ['Communication', 'communication skills'], ['Teamwork', 'teamwork'], ['Problem solving', 'problem solving', 'problem-solving'],
    ['Bachelor of Engineering', 'beng', 'b.eng', 'bachelor of engineering'], ['Bachelor of Science', 'bsc', 'b.sc', 'bachelor of science'],
    ['Bachelor of Commerce', 'bcomm', 'b.comm', 'bachelor of commerce'], ['Master of Science', 'msc', 'm.sc', 'master of science'],
    ['Level 8 degree', 'level 8', 'honours degree', 'honours bachelor']
  ];
  // Headings and lines about pay, benefits, equal opportunity and legal terms: not skills the job asks for.
  var EXTRA_HEADING = /^(?:what we offer|what's in it for you|what’s in it for you|benefits|perks|our benefits|rewards|compensation|why join us|why work for us|life at|equal opportunit|diversity|privacy|data protection|gdpr|how to apply|about us|about the company)\b/;
  var JOB_HEADING = /^(?:requirements|responsibilities|what you will do|what you'll do|what you’ll do|the role|about the role|role|duties|key responsibilities|you will|you have|skills|qualifications|essential|desirable|experience|who you are|what we're looking for|what we’re looking for|what you need|what you bring)\b/;
  var EXTRA_LINE = /\b(?:equal opportunit|eeo|discriminat|regardless of|gender identity|sexual orientation|disabilit|veteran|reasonable accommodation|privacy (?:notice|policy)|gdpr|data protection|recruitment agenc|agencies|pension|health insurance|annual leave|bonus|salary|benefits?|perks|free .*courses?|lunch|gym|wellbeing|employee assistance|hybrid allowance|bike to work|share options|we welcome applicants)\b/;

  function advertBody(advert) {
    var keep = [];
    var skipping = false;
    String(advert || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.replace(/[\u00a0\u202f]/g, ' ').trim();
      if (!line) return;
      var label = line.toLowerCase().replace(/^[#•▪◦●*\-\s]+/, '').replace(/[:：]\s*$/, '');
      var heading = line.length <= 60 && !/[.!?]$/.test(line);
      if (heading && EXTRA_HEADING.test(label)) { skipping = true; return; }
      if (heading && JOB_HEADING.test(label)) { skipping = false; return; }
      if (skipping || EXTRA_LINE.test(line.toLowerCase())) return;
      keep.push(line);
    });
    return keep.join('\n').toLowerCase();
  }

  function mentions(text, ways) {
    return ways.some(function (way) {
      var esc = way.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+');
      return new RegExp('(^|[^a-z0-9+#])' + esc + '($|[^a-z0-9+#])', 'i').test(text);
    });
  }

  function match(cvText, advertText) {
    var advert = advertBody(advertText);
    var cv = String(cvText || '').replace(/[\u00a0\u202f]/g, ' ').toLowerCase();
    var keywords = SKILLS.filter(function (skill) { return mentions(advert, skill.slice(1)); })
      .map(function (skill) { return { term: skill[0], found: mentions(cv, skill.slice(1)) }; });
    var found = keywords.filter(function (k) { return k.found; }).map(function (k) { return k.term; });
    var missing = keywords.filter(function (k) { return !k.found; }).map(function (k) { return k.term; });
    return { keywords: keywords, found: found, missing: missing,
      percent: keywords.length ? Math.round(100 * found.length / keywords.length) : null };
  }

  window.HBScore = { readFile: readFile, score: score, match: match };
})();
