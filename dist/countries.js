// Every country that a customer can live in or look for work in (Deepak, 31 December 2026: "our customers can be from any part of world"). One list for the pages and the
// server (server/build.mjs takes it in). Its names come from the browser or the server itself. For each country: its two letters, the code of its phones, what people there
// dial in front at home and leave out behind that code ("-": nothing; Italy keeps its 0), and its money.
const LANDS = 'IE 353 0 EUR|GB 44 0 GBP|US 1 1 USD|CA 1 1 CAD|AU 61 0 AUD|NZ 64 0 NZD|DE 49 0 EUR|FR 33 0 EUR|ES 34 - EUR|PT 351 - EUR|IT 39 - EUR|NL 31 0 EUR|BE 32 0 EUR|LU 352 - EUR|CH 41 0 CHF|AT 43 0 EUR|LI 423 - CHF|DK 45 - DKK'
  + '|SE 46 0 SEK|NO 47 - NOK|FI 358 0 EUR|IS 354 - ISK|EE 372 - EUR|LV 371 - EUR|LT 370 0,8 EUR|PL 48 - PLN|CZ 420 - CZK|SK 421 0 EUR|HU 36 06 HUF|RO 40 0 RON|BG 359 0 EUR|GR 30 - EUR|CY 357 - EUR|MT 356 - EUR|HR 385 0 EUR|SI 386 0 EUR'
  + '|RS 381 0 RSD|BA 387 0 BAM|ME 382 0 EUR|MK 389 0 MKD|AL 355 0 ALL|XK 383 0 EUR|MD 373 0 MDL|UA 380 0 UAH|BY 375 80 BYN|RU 7 8 RUB|TR 90 0 TRY|GE 995 0 GEL|AM 374 0 AMD|AZ 994 0 AZN|MC 377 - EUR|AD 376 - EUR|SM 378 - EUR|VA 39 - EUR'
  + '|GI 350 - GIP|JE 44 0 GBP|GG 44 0 GBP|IM 44 0 GBP|FO 298 - DKK|GL 299 - DKK|IL 972 0 ILS|PS 970 0 ILS|JO 962 0 JOD|LB 961 0 LBP|SY 963 0 SYP|IQ 964 0 IQD|IR 98 0 IRR|KW 965 - KWD|SA 966 0 SAR|BH 973 - BHD|QA 974 - QAR|AE 971 0 AED'
  + '|OM 968 - OMR|YE 967 0 YER|EG 20 0 EGP|MA 212 0 MAD|DZ 213 0 DZD|TN 216 - TND|LY 218 0 LYD|SD 249 0 SDG|ET 251 0 ETB|KE 254 0 KES|UG 256 0 UGX|TZ 255 0 TZS|RW 250 0 RWF|NG 234 0 NGN|GH 233 0 GHS|CI 225 - XOF|SN 221 - XOF|CM 237 - XAF'
  + '|CD 243 0 CDF|CG 242 - XAF|AO 244 - AOA|ZM 260 0 ZMW|ZW 263 0 USD|MZ 258 - MZN|MG 261 0 MGA|MU 230 - MUR|BW 267 - BWP|NA 264 0 NAD|ZA 27 0 ZAR|BJ 229 - XOF|TG 228 - XOF|ML 223 - XOF|BF 226 - XOF|NE 227 - XOF|SL 232 0 SLE|LR 231 0 LRD'
  + '|GM 220 - GMD|MW 265 0 MWK|SO 252 0 SOS|SC 248 - SCR|IN 91 0 INR|PK 92 0 PKR|BD 880 0 BDT|LK 94 0 LKR|NP 977 0 NPR|BT 975 - BTN|MV 960 - MVR|AF 93 0 AFN|KZ 7 8 KZT|UZ 998 - UZS|KG 996 0 KGS|TJ 992 - TJS|TM 993 8 TMT|MN 976 0 MNT'
  + '|CN 86 0 CNY|HK 852 - HKD|MO 853 - MOP|TW 886 0 TWD|JP 81 0 JPY|KR 82 0 KRW|SG 65 - SGD|MY 60 0 MYR|ID 62 0 IDR|TH 66 0 THB|VN 84 0 VND|PH 63 0 PHP|KH 855 0 KHR|LA 856 0 LAK|MM 95 0 MMK|BN 673 - BND|TL 670 - USD|PG 675 - PGK|FJ 679 - FJD'
  + '|MX 52 - MXN|GT 502 - GTQ|BZ 501 - BZD|HN 504 - HNL|SV 503 - USD|NI 505 - NIO|CR 506 - CRC|PA 507 - USD|CU 53 0 CUP|DO 1 1 DOP|HT 509 - HTG|JM 1 1 JMD|TT 1 1 TTD|BB 1 1 BBD|BS 1 1 BSD|PR 1 1 USD|BM 1 1 BMD|KY 1 1 KYD|CO 57 0 COP'
  + '|VE 58 0 VES|EC 593 0 USD|PE 51 0 PEN|BO 591 0 BOB|BR 55 0 BRL|PY 595 0 PYG|UY 598 0 UYU|AR 54 0 ARS|CL 56 - CLP|GY 592 - GYD|SR 597 0 SRD';
export const LAND = new Map(LANDS.split('|').map((line) => { const [code, dial, front, money] = line.split(' '); return [code, { code, dial, front: front === '-' ? [] : front.split(','), money }]; }));

let landNames = null;
export const landName = (code) => (LAND.has(code) ? (landNames ??= new Intl.DisplayNames(['en'], { type: 'region' })).of(code) : '');
// Its name in a sentence: "in the United Kingdom".
export const landWords = (code) => (/^(?:GB|US|NL|AE|PH|BS|GM|CD|CG|DO|MV|KY|FO|IM)$/.test(code) ? 'the ' : '') + landName(code);
export const landMoney = (code) => LAND.get(code)?.money || '';
// A salary a year above this is a slip of the finger. Ten million is one in euro and not in rupees, yen or naira.
export const landPayMost = (code) => (/^(?:EUR|GBP|USD|CHF|AUD|CAD|NZD|SGD|ILS|SAR|AED|QAR|KWD|BHD|OMR|JOD)$/.test(landMoney(code)) ? 10000000 : 2000000000);
// "Remote in Europe" is open to people who may work in one of these.
export const LAND_EUROPE = new Set('IE GB DE FR ES PT IT NL BE LU CH AT LI DK SE NO FI IS EE LV LT PL CZ SK HU RO BG GR CY MT HR SI'.split(' '));
// Every country by its name, for a list: [[code, name]].
export const landList = () => [...LAND.keys()].map((code) => [code, landName(code)]).sort((a, b) => a[1].localeCompare(b[1], 'en'));

// A number with the code of its country: "+353 851234567". home: the country the person lives in, never the one of a job. '' when nobody can say which country it is from:
// a number as people write it at home, without a home. A wrong code would ring at somebody else's.
export function phoneWhole(typed, home = '') {
  const text = String(typed ?? '').trim().replace(/^(\+|00)\s*(\d{1,3})\s*\(0\)/, '$1$2'), digits = text.replace(/\D/g, ''), land = LAND.get(home);
  const whole = (all) => { const dial = [3, 2, 1].map((n) => all.slice(0, n)).find((code) => [...LAND.values()].some((one) => one.dial === code)); return dial && all.length - dial.length >= 5 && all.length <= 15 ? '+' + dial + ' ' + all.slice(dial.length) : ''; };
  if (!digits) return '';
  if (/^\(?\+/.test(text)) return whole(digits);
  if (/^00[1-9]/.test(digits)) return whole(digits.slice(2));
  if (!land) return '';
  const front = land.front.find((one) => digits.startsWith(one) && (one !== '1' || digits.length === 11) && (one !== '8' || digits.length === 11 || land.dial.length === 3)); // 1 and 8 begin ordinary numbers too
  if (front) return whole(land.dial + digits.slice(front.length));
  // The code of the country is there and only its plus is missing: "353851234567".
  if (digits.length >= 11 && digits.startsWith(land.dial)) return whole(digits);
  return whole(land.dial + digits);
}
// Is it the same phone? "085 123 4567" of somebody in Ireland and "+353 (0)85 1234567" are.
export const samePhone = (one, two, home = '') => { const [a, b] = [one, two].map((text) => phoneWhole(text, home) || String(text ?? '').replace(/\D/g, '')); return Boolean(a) && a === b; };

// ---------- The answers for one country ----------
// The saved answers of a customer (profile_json) say in `country` which country the first ones speak about, and in `more` the same answers for each further one:
export const LAND_ANSWERS = ['locations', 'authorised', 'visaType', 'visaExpiry', 'workRight', 'sponsorship', 'expectedPay', 'minimumPay'];
// Did somebody say so? Until 31 December 2026 every form wrote Ireland into `country`, whoever filled it in.
export const landSaid = (profile) => Boolean(profile?.lives || profile?.more?.length || (profile?.country && profile.country !== 'IE'));
// The countries somebody looks for work in, the first one first.
export const landsOf = (profile) => [profile?.country || 'IE', ...(Array.isArray(profile?.more) ? profile.more : []).map((one) => one.country)];
// The answers as they count for a job in this country. A country nobody spoke about has no permission, no pay and no places (unknown), so a form asks a person.
export function landOf(profile, code) {
  const p = profile || {};
  if (!code || code === (p.country || 'IE')) return p;
  const row = (Array.isArray(p.more) ? p.more : []).find((one) => one.country === code);
  return { ...p, country: code, ...Object.fromEntries(LAND_ANSWERS.map((key) => [key, row?.[key] ?? null])), unknown: !row };
}
