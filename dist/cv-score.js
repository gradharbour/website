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
      return { text: pages.join('\n'), pages: doc.numPages };
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('password');
      throw new Error('pdf');
    } finally {
      await task.destroy().catch(function () {});
    }
  }

  function readDocx(buf) {
    return (window.JSZip ? Promise.resolve() : loadScript(JSZIP)).then(function () {
      return window.JSZip.loadAsync(buf);
    }).then(function (zip) {
      var f = zip.file('word/document.xml');
      if (!f) throw new Error('docx');
      return f.async('string');
    }).then(function (xml) {
      var text = xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      return { text: text, pages: 0 };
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
      return { text: text, pages: 0 };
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

  function score(raw) {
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

    var fields = FIELDS.map(function (f) {
      var hit = f[1].filter(function (k) { return has(low, k); });
      return { name: f[0], hits: hit };
    }).filter(function (f) { return f.hits.length >= 2; })
      .sort(function (a, b) { return b.hits.length - a.hits.length; }).slice(0, 3);

    checks.sort(function (a, b) { return b.lost - a.lost; });
    return {
      score: Math.max(0, Math.min(100, total)), words: words, fields: fields,
      fixes: checks.map(function (c) { return c.fix; }),
      gains: checks.map(function (c) { return c.lost; }), // the most points each fix can add, in the order of fixes
      parts: PARTS.map(function (p) { var sum = parts[p[0]]; return { id: p[0], name: p[1], points: sum.points, max: sum.max }; })
    };
  }

  window.HBScore = { readFile: readFile, score: score };
})();
