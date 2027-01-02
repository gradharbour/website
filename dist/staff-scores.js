// What a CV's score means, for every screen of the team that shows one: who scored it, what is good, what is below the goal and
// what is not accepted. The server decides with its own number (AGENT_ATS_FLOOR in server/agents.mjs) and the CV maker with its own
// (applyjet/tools/gradharbour.py and applyjet/gradharbour/rules/CV-RULES.md); server/check-cv-checker.mjs proves that all of them are the same.
// Two scorers: ATS Hound gives points out of 100 to a CV made for one job. The application engine counts the share of the advert's
// listed requirements it finds in the CV. The two are never averaged together, and the scorer's name stands beside every score.
export const SCORERS = {
  'ats-hound': { name: 'ATS Hound', unit: '', goal: 90, lowest: 85, low: 'Not accepted', about: 'ATS Hound score out of 100', column: 'ATS Hound (out of 100)' },
  requirements: { name: 'Requirements', unit: '%', goal: 80, lowest: 65, low: 'Low', about: 'share of the advert’s listed requirements found in the CV', column: 'Requirements found (%)' },
};
export const scorer = (kind) => SCORERS[kind]?.name || 'Unknown scorer';
// Under it nothing goes to an employer, whoever sends it (applydeskRequireScore, server/applydesk-autopilot.mjs). Another score, or none, says nothing about that.
// limits: those of the customer. An owner may have given them a lower one; a higher one is a wish to the tool and stops nothing here.
export const lowestToSend = (limits) => Math.min(SCORERS['ats-hound'].lowest, limits?.lowest ?? SCORERS['ats-hound'].lowest);
export const tooLow = (score, kind, limits) => kind === 'ats-hound' && Number.isFinite(score) && score < lowestToSend(limits);
export const points = (score, kind) => score + (SCORERS[kind]?.unit || '');
export const scoreText = (score, kind) => scorer(kind) + ' ' + points(score, kind);
// limits: the goal and the lowest score of one customer, when they have their own. What is not in it is the limit for everybody.
export const limitsOf = (kind, limits = {}) => SCORERS[kind] && { goal: limits.goal ?? SCORERS[kind].goal, lowest: limits.lowest ?? SCORERS[kind].lowest };
export const scoreTone = (score, kind, limits) => { const own = limitsOf(kind, limits); return !own ? 'muted' : score < own.lowest ? 'bad' : score < own.goal ? 'warn' : 'good'; };
export const scoreWord = (score, kind, limits) => ({ good: 'Good', warn: 'Below the goal', bad: SCORERS[kind]?.low, muted: '' })[scoreTone(score, kind, limits)];
// The words that one version of a CV is known to have and the older one lacks. The server keeps at most KEPT_MISSING missing words of a CV
// (agentAtsReport, server/agents.mjs), so a word that stands on neither list of a CV with that many is not known, and is not counted.
export const KEPT_MISSING = 20;
const same = (word) => word.toLowerCase().trim();
export function wordsGained(now, then) {
  const found = new Set((now.matched || []).map(same)), missing = new Set(now.missing.map(same));
  return then.missing.filter((word) => found.has(same(word)) || (missing.size < KEPT_MISSING && !missing.has(same(word))));
}
export function scoreTip(score, kind, limits) {
  const by = SCORERS[kind], own = limitsOf(kind, limits);
  return by ? scoreWord(score, kind, limits) + ': ' + by.about + ', the goal is ' + own.goal + by.unit + (kind === 'ats-hound' ? ', a new CV needs ' + own.lowest + ' or more' : '') : '';
}
