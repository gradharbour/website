// Whether Gmail would find a mail with a search, for the checks that play Gmail (check-employer-mail, check-connect-link).
// The search words that the mail tick uses: from:, "a phrase", words, OR, { any of these }, ( ), - and after:. A search that Gmail would read in another way must not pass here.
export function gmailFinds(query, mail) {
  const tokens = query.match(/"[^"]*"|[(){}]|-(?=[({])|[^\s(){}]+/g), head = (name) => (mail.payload.headers.find((item) => item.name === name)?.value || '').toLowerCase();
  const text = ' ' + (head('From') + ' ' + head('Subject') + ' ' + mail.text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ', labels = mail.labelIds;
  let at = 0;
  const one = (token) => {
    if (token.startsWith('-')) return !one(token.slice(1));
    const [key, value] = /^([a-z]+):(.*)$/.exec(token) ? [RegExp.$1, RegExp.$2.toLowerCase()] : ['', token];
    if (key === 'from') return (' ' + head('From').replace(/[^a-z0-9]+/g, ' ') + ' ').includes(' ' + value.replace(/[^a-z0-9]+/g, ' ') + ' ');
    if (key === 'after') return Number(mail.internalDate) / 1000 > Number(value);
    if (key === 'in') return labels.includes(value.toUpperCase());
    return text.includes(' ' + value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ');
  };
  const group = (end, any) => {
    const parts = []; let or = false;
    while (at < tokens.length && tokens[at] !== end) {
      let token = tokens[at++], not = false;
      if (token === 'OR') { or = true; continue; }
      if (token === '-') { not = true; token = tokens[at++]; }
      const value = token === '(' ? group(')', false) : token === '{' ? group('}', true) : one(token);
      if (or) parts.push(parts.pop() || value); else parts.push(not ? !value : value);
      or = false;
    }
    at += 1;
    return any ? parts.some(Boolean) : parts.every(Boolean);
  };
  return group(null, false);
}
