// A page of a form that our filler does not know (../docs/APPLYJET-WINDOW.md of the website, "A page that our filler does not know"). The AI of this computer reads a list of what stands
// there and says the next steps. They are done here one by one, and then our own filler goes on.
//
// It is asked only where a person had to come before, and a person still comes when it can not go on. Nothing that it says is trusted, for strangers write the page that it reads: right before
// each step our rules look at the page as it stands at that moment (pilotRefuses in server/applydesk-pilot.mjs). What they refuse is not done. The values of the customer never go to it.
import { browserPage, pilotEnter, pilotFile, pilotHelps, pilotKnown, pilotLook, pilotPage, pilotPress, pilotRead, pilotRefuses } from '/engine.js';

// The most asks for one page and for one form, and how long a page may go on loading, in milliseconds. A check makes that shorter.
export const PACE = { page: 6, form: 14, load: 5000 };
const FILES = { cv: 'the CV', letter: 'the cover letter' };
const SAYS = { press: ['press', 'pressed'], fill: ['fill in', 'filled in'], choose: ['choose an answer at', 'chose an answer at'], file: ['put a file into', 'put a file into'], ask: ['answer', 'filled in'], wait: ['wait for', 'waited for'] };
const TRIED = 'The AI tried to go on with this page too, and did not get further.';
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// What an AI writes after it read a page of strangers: no address in it that somebody could follow.
const calm = (text) => text.replace(/\S*(?:https?:|www\.|@)\S*/gi, '…');
// The name of a thing as somebody reads it: without the star that says that it is needed.
const called = (thing) => (thing?.label || '').replace(/^\s*[*✱]\s*|\s*[*✱]\s*$/g, '').slice(0, 80);

// tools: what the window lends (work.js, form()). { on: true }: something changed on the page, our filler looks again. { asked: true }: somebody is asked a question now.
// { said }: a person has to go on, with what was tried here in one sentence, or ''.
export async function pilot(job, tools) {
  // For one form, until its page is opened anew. tried: steps with the page as it stood then. before: what was done, as the AI hears it. gave: pages that nobody here could go on with.
  const all = job.pilot ??= { asks: 0, pages: new Map(), tried: new Set(), before: [], gave: new Map(), frames: new Set() };
  const page = (work) => { tools.stop(); return tools.page(async (cdp, tab) => work(cdp, tab, (await browserPage(cdp, tab)).sessionId)); };
  const look = () => page((cdp, tab, sessionId) => pilotLook(cdp, sessionId));
  const began = () => job.typed.size > 0, know = ({ standing }) => pilotKnown({ ...tools.details(), typed: [...[...job.typed].map(([id, one]) => ({ key: id.split('|')[0], label: one.label, value: one.value })), ...standing.map(([label, value]) => ({ key: null, label, value }))] });
  let said = '';

  for (;;) {
    const first = await look(), known = know(first), count = all.pages.get(first.place) || 0;
    const ends = (text) => { all.gave.set(first.print, text); return { said: text }; };
    // The form stands in a frame of a host that our filler knows: it opens that by itself, as at the start.
    if (first.frame && !all.frames.has(first.frame)) { all.frames.add(first.frame); await tools.open(first.frame); return { on: true }; }
    if (all.gave.has(first.print)) return { said: all.gave.get(first.print) };
    if (!pilotHelps(first, known, began())) return ends(said);
    if (count >= PACE.page || all.asks >= PACE.form) return ends(said || TRIED);

    all.pages.set(first.place, count + 1); all.asks += 1;
    tools.say('The AI reads the page');
    const begun = Date.now(), answer = await unlessStopped(tools, tools.send('pilot', pilotPage(first, known, all.before.slice(-14), began())).catch((error) => ({ none: error.message })));
    const plan = answer.none ? null : pilotRead(answer);
    if (!plan) { tools.did('The AI did not help with this page: ' + (answer.none || 'its answer did not fit')); return { said }; }
    tools.did('The AI read the page (' + ((Date.now() - begun) / 1000).toFixed(1) + ' seconds)' + (plan.why ? ': “' + calm(plan.why) + '”' : ''));
    if (plan.person) return ends('The AI read the page too and says: “' + calm(plan.person) + '”');

    let changed = false, idle = true; // idle: this answer holds nothing that has to be done
    const open = []; // questions of this answer that neither the saved details nor an answer of the team know. They are asked together
    // One step: the page as it stands now, our rules, then the hand.
    const one = (step, again) => page(async (cdp, tab, sessionId) => {
      const seen = await pilotLook(cdp, sessionId), gone = (now) => now.load !== first.load || now.place !== first.place;
      if (gone(seen)) return { moved: true };
      // A page may draw a thing anew: then it is the only one of its kind and name. A button that says something else by now is not the one that was meant.
      const was = first.things.find(({ n }) => n === step.n), alike = seen.things.filter((each) => each.kind === was?.kind && each.label === was.label);
      const thing = (was && seen.things.find(({ n }) => n === step.n)) || (alike.length === 1 ? alike[0] : null), name = called(thing), now = know(seen);
      if (step.do !== 'wait' && !thing) return { no: 'there is no such number' };
      if (step.do === 'press' && thing.label !== was.label) return { name, no: 'it says something else by now' };
      if (thing?.filled && step.do !== 'press') return { name, skip: 'it is filled in already' };
      const id = [seen.print, step.do, thing?.kind, name, step.with].join('|');
      if (all.tried.has(id) && !again) return { name, twice: true };
      all.tried.add(id);
      const no = pilotRefuses({ ...step, n: thing?.n }, seen, now, began());
      if (no) return { name, no };
      if (step.do === 'wait') {
        for (const until = Date.now() + PACE.load; Date.now() < until;) { await wait(300); tools.stop(); if ((await pilotLook(cdp, sessionId)).print !== seen.print) return { moved: true }; }
        return { why: 'nothing changed on the page' };
      }
      if (step.do === 'press') {
        const out = await pilotPress(cdp, tab, sessionId, thing, seen);
        // Another window: the form goes on there, in its own tab, unless something that is filled in would be lost.
        if (out.open) return began() ? { name, why: 'it opened another window, and that was closed' } : { name, open: out.open };
        return { name, why: out.why, away: out.away, moved: gone(out.now) };
      }
      if (step.do === 'file') {
        const file = await tools.file(step.with).catch((error) => ({ why: error.message }));
        if (file.why) return { name, why: file.why };
        return await pilotFile(cdp, sessionId, thing, file) ? { name, put: { key: step.with, value: file.filename } } : { name, why: 'the page did not take the file' };
      }
      const { key, value, ask } = await pilotEnter(cdp, sessionId, thing, now, step.do === 'ask' ? null : step.with, seen.host);
      if (value !== undefined) return { name, put: { key, value } };
      if (ask && (thing.needed || thing.error)) return { ask };
      if (ask) { all.tried.delete(id); return { name, skip: 'it is not needed, so nobody is asked' }; }
      return { name, why: step.do === 'ask' ? 'our rules can not answer it' : 'what was filled in did not stay there' };
    });
    // The same with a word for everybody who reads it: 'on', 'moved' when the page went on, 'failed' when this answer of the AI ends here, 'over' when a person has to come.
    async function take(step, again = false) {
      let out;
      try { out = await one(step, again); } catch (error) {
        tools.stop();
        if (/^The (?:browser|application tab|page of this form)\b/.test(error.message)) throw error;
        out = { why: 'the page did not answer' };
      }
      const [will, did] = SAYS[step.do], at = ' ' + (out.name ? '“' + out.name + '”' : 'something'), heard = (text) => { all.before.push(step.do + (out.name ? ' "' + out.name + '"' : '') + (step.with ? ' with ' + step.with : '') + ': ' + text); };
      if (out.twice) return 'over';
      if (out.skip) { heard(out.skip); return 'on'; } // the other steps may be good all the same
      idle = false;
      if (out.ask) { open.push({ step, ask: out.ask }); return 'on'; }
      if (out.no || out.why) {
        heard(out.no ? 'refused, ' + out.no : out.why);
        said = out.no ? `The AI wanted to ${will}${at} too, and that was refused: ${out.no}.` : `The AI tried to ${will}${at} too: ${out.why}.`;
        tools.did(said);
        return out.away ? 'over' : 'failed';
      }
      changed = true;
      if (out.name) { heard('done'); tools.did(`The AI ${did}${at}` + (step.do === 'file' ? ': ' + FILES[step.with] : '')); } // else the page went on by itself
      if (out.put) tools.typed(out.put.key, out.name, out.put.value);
      if (out.open) await tools.open(out.open);
      return out.open || out.moved ? 'moved' : 'on';
    }
    // Before the page goes on, and at the end. false: somebody is asked now.
    async function answered() {
      while (open.length) {
        const some = open.splice(0);
        if (!await tools.questions(some.map(({ ask }) => ask))) return false;
        for (const { step } of some) await take(step, true);
      }
      return true;
    }
    for (const step of plan.steps) {
      if (step.do === 'wait' && changed) continue; // the page is looked at again anyway
      if (step.do === 'press' && !await answered()) return { asked: true };
      const how = await take(step);
      if (how === 'over') return ends(said || TRIED);
      if (how !== 'on') break;
    }
    if (!await answered()) return { asked: true };
    if (changed) return { on: true };
    if (idle && all.idle) return ends(said || TRIED);
    all.idle = idle;
  }
}

// Pause and Stop do not wait for the AI.
async function unlessStopped(tools, work) {
  let over = false;
  const watch = async () => { while (!over) { tools.stop(); await wait(150); } };
  try { return await Promise.race([work, watch()]); } finally { over = true; }
}
