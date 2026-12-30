// The languages a job needs (server/studio-languages.mjs). The sentences are as employers wrote them in public adverts that were read on 30 December 2026:
// 10,569 of them, of which 911 need a language besides English and 232 name one that is only a plus.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bundle = await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8');
const probe = bundle.replace('export default createWorker(', 'export const __probe = { languages: ssLanguages, words: fitTongues };\nexport default createWorker(');
const { __probe: P } = await import('data:text/javascript;base64,' + Buffer.from(probe).toString('base64'));
const wrong = [], says = (text, speaks, plus = '', title = 'Account Manager') => {
  const said = P.languages(title, text);
  if (said.speaks !== speaks || said.plus !== plus) wrong.push(`${title} | ${text} => "${said.speaks}" + "${said.plus}", not "${speaks}" + "${plus}"`);
};

// ---------- 1. One language ----------
says('- Fluent German and English, spoken and written', 'de');
says('- Lithuanian language ability.', 'lt');
says('- Greek language.', 'el');
says('- Russian language.', 'ru');
says('● Polish language; English level - B2 or higher', 'pl');
says('• Professional German language communication is required.', 'de');
says('German language and regional experience required', 'de');
says('- Native-level Japanese and strong business English.', 'ja');
says('- Language: Native-level Bosnian and professional-level English', 'bs');
says('Business-level Japanese language skills and working English', 'ja');
says('- Full professional fluency in Brazilian Portuguese and English, with the ability to engage credibly with legal professionals across Brazil.', 'pt');
says('Native fluency in Simplified Chinese', 'zh');
says('Native-level proficiency in Spanish (Chile), with excellent grammar and editing skills.', 'es');
says('Language: French (Canada)', 'fr');
says('Language:Bengali (India)', 'bn');
says('We are looking for an Portuguese (Brazil) speaker in Brazil.', 'pt');
says('Fluency in both Japanese and English (business level or above)', 'ja');
says('Excellent verbal and written communication skills in both English and Japanese (JLPT N1 or higher).', 'ja');
says('Strong written and verbal communication skills in French and English*', 'fr');
says('- Strong communication skills, with the ability to convey complex information in an understandable manner, in both Japanese and English.', 'ja');
says('- Support customers in Japan in Japanese and English across email, chat and calls.', 'ja');
says('Provide simple, actionable reports to stakeholders at all levels, in German and English', 'de');
says('- Written clear customer-facing messaging in Korean and worked effectively with global teams in English.', 'ko');
says('Must speak, read and write proficiently in Spanish and English', 'es');
says('Turkish — Fluent / Native (essential for interaction with tax authorities, customs, and auditors).', 'tr');
says('Chinese — conversational proficiency (HSK 4/ HSK 5, with speaking proficiency of at least HSKK Intermediate level).', 'zh');
says('Fluent in English; Dutch at B1 level or higher, enough to deal professionally with customs', 'nl');
says('German at a minimum of CEFR level B1, and comfortable leading client meetings', 'de');
says('- Ukrainian at working level is mandatory, as Ukrainian is the team’s working language.', 'uk');
says('Candidates should be based locally and have Italian as their first language with a good level of written English.', 'it');
says('Fluency in a French language is a requirement.', 'fr');
says('This role is ideal for someone with native-level Bulgarian fluency and strong attention to detail.', 'bg');
says('Spanish native and fluent English', 'es');
says('Spanish speaker and fluent in english', 'es');
says('English at B2+ level and fluent Ukrainian.', 'uk');
says('Fluency in English, both written and verbal, alongside Portuguese for local stakeholder conversations.', 'pt');
says('- Language pair: English into Bosnian', 'bs');
says('We are looking for translators with experience in translating patents from English into Korean with immediate availability.', 'ko');
says('- Native or near-native fluency in Maltese', 'mt');
says('Languages\n- German\n- English', 'de');

// ---------- 2. All of them ----------
says('- Fluent in French and Arabic, strong written English', 'ar fr');
says('- Fluent in English, Portuguese and Spanish.', 'es pt');
says('Fluent level of both Spanish and Portuguese Languages in addition to English', 'es pt');
says('Advanced proficiency in Ukrainian and Russian.', 'ru uk');
says('Languages: English, Mandarin and Cantonese (all three required)', 'yue zh', '', 'Commercial Manager');
says('Native or professional fluency in Cantonese, Mandarin (Traditional Chinese) and English is mandatory', 'yue zh');
says('Native-level or near-native proficiency in both Japanese & Korean.', 'ja ko');
says('- Fluent in German.\n- You also speak fluent French.', 'de fr');
says('You speak native German (C1) and fluent French (B2).', 'de fr');
says('Fluent German and Italian or Spanish', 'de es/it');
says('', 'de it', '', 'Project Planner (German and Italian Speaking)');
says('', 'ja ko', '', 'Lyric Translation Reviewer: Japanese > Korean');
says('Must be fluent, both verbal and written in Portuguese, Spanish, and English', 'es pt', '', 'Customer Success Manager, Multilingual (Brazilian Portuguese/Spanish/English)');

// ---------- 3. One of them is enough ----------
says('- Must be fluent in English and Spanish or Portuguese', 'es/pt');
says('- Fluent in Spanish and / or Portuguese', 'es/pt');
says('Superior verbal and written communication skills in English and in either Polish or Romanian', 'pl/ro');
says('Fluency in English plus at least one of the following languages; German or Spanish', 'de/es');
says('In addition to English, fluency in one or more of French, Italian, Spanish or Portuguese, and experience leading teams.', 'es/fr/it/pt');
says('Fluency in at least one of French, German and Dutch', 'de/fr/nl');
says('Fluency in Mandarin and/or Japanese to communicate directly with Mandarin- and/or Japanese-speaking customers.', 'ja/zh');
says('We are looking for French, German and Dutch speakers for our support team.', 'de/fr/nl');
says('We are seeking freelance interpreters with a native ability in Japanese and Korean to provide interpreting services.', 'ja/ko');
says('', 'fr/it', '', 'Renewals Account Manager (French / Italian)');
says('Fluent in German or Dutch', 'de', '', 'Account Manager - German Speaking'); // the title already says which one

// ---------- 4. Only a plus ----------
says('- Fluent in French and English; Dutch a plus.', 'fr', 'nl');
says('Fluency in English is required, Swedish is beneficial', '', 'sv');
says('- Must have professional working proficiency in Portuguese, Spanish also preferred.', 'pt', 'es');
says('Fluent in German, French is a plus', 'de', 'fr');
says('- Fluent in German and ideally French', 'de', 'fr');
says('- Fluent German, ideally at C1', 'de');
says('Professional proficiency in Italian, French, Spanish, German is a plus', '', 'de es fr it');
says('Nice to have\n- Fluency in Swedish or Norwegian.', '', 'no sv');
says('Plus: Proficiency in Arabic.', '', 'ar');
says('- [Strongly preferred] Professional proficiency in at least one relevant regional business language, such as Mandarin, Japanese, or Korean', '', 'ja ko zh');
says('Ideally speak Mandarin or Korean, with business level proficiency (not essential, but very nice to have!)', '', 'ko zh');
says('Additional language capabilities such as Mandarin, Bahasa Indonesia, Thai, or Japanese are an advantage.', '', 'id ja th xx zh');
says('Priority for a candidate who speaks fluent German, regardless of location', '', 'de');
says('You’re fluent in Spanish or have experience selling into the LATAM market.', '', 'es');
says('Spanish knowledge is a big plus', '', 'es');
says('Ability to communicate with German and English speaking partners, both verbally and in writing is a plus', '', 'de');
says('Fluency in Finnish is mandatory for municipal roles, and proficiency in Swedish (Finland’s second official language) and English is highly valued.', 'fi', 'sv');
says('Languages\n● Spanish — Fluent.\n● Ukrainian/Russian — Nice to have', 'es', 'ru uk');
says('Nice to Have\n- Experience with payment schemes\nLanguages\n- Fluent Spanish', 'es'); // the next heading ends it
says('2+ years of business experience preferred\nFluent in Japanese and English', 'ja'); // a line of the list, no heading
says('Fluent German, a driving licence is an advantage', 'de'); // that is about the licence

// ---------- 5. A language it does not name ----------
says('Fluency in another European language in addition to English', 'xx');
says('- Fluent English required; additional European language is a plus.', '', 'xx');
says('', 'xx', '', 'Account Executive, Mid Market (Language Speakers)');
says('- Native fluency in English (and/or other supported languages)', '');

// ---------- 6. None ----------
for (const text of ['Working knowledge of Irish employment law and HR best practice.', 'Knowledge of Irish, UK and EU regulations is required.', 'Strong knowledge of IFRS, French GAAP, and U.S. GAAP', 'Selected work on our Tech blog (written in Korean).',
  'Grow our business with German-speaking customers across the region.', 'Practical command of Spanish public procurement, including tenders and framework agreements', 'Fluent in French or English', 'Our product is available in English, French and German.',
  'German is not required.', 'We lead with integrity and polish, and communicate clearly.', 'Our German team is growing and works with European clients.', 'Multilingual retrieval, including word segmentation for Chinese, Japanese, and Korean.', 'English B2+ level, technical communication with Chinese suppliers.']) says(text, '');
for (const title of ['Irish Tax Accountant', 'Italian Restaurant Manager', 'Account Executive, Germany', 'Polisher']) says('', '', '', title);
// Without its text the title is all there is, and it is taken at its word.
says('', 'de', '', 'German Account Manager');
says('You will look after our accounts in the region.', '', '', 'German Account Manager');
says('Support Dutch-speaking merchants with questions, mainly by phone.', 'nl');
says('You are the voice of our team for our Italian-speaking merchants.\nFluency in Dutch and strong English skills', 'nl'); // the clearer sentence counts

assert.deepEqual(wrong, []);

// ---------- 7. In words ----------
assert.deepEqual(['', 'de', 'de fr', 'de/fr', 'de fr/nl', 'xx', 'yue zh'].map((speaks) => P.words(speaks)), ['', 'German', 'German and French', 'German or French', 'German, and French or Dutch', 'another language', 'Cantonese and Chinese']);
assert.equal(P.words('de/fr', new Map([['de', 'B1']])), 'German (theirs is B1) or French');
assert.ok(P.languages('Tester', Array.from({ length: 60 }, () => 'Fluent in French and German and Italian and Spanish and Dutch and Danish and Polish and Czech and Greek and Thai').join('\n')).speaks.length <= 120);
console.log('Languages of a job: ok');
