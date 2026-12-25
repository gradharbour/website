// What waits for the team, counted from rows that are read already, so it costs no call. customers: as engineOverview (engine-staff.mjs)
// gives them. Each customer is in one of running, paused, ready and blocked. Running means that work is done for them: a missing answer does
// not stop that, a service that is off or has ended does. needsPerson is a count of roles, like toDecide.
function teamWorkTotals(customers) {
  const count = (test) => customers.filter(test).length, sum = (name) => customers.reduce((total, row) => total + row[name], 0);
  const place = (row) => row.running && !['service-off', 'service-ended'].includes(row.state) ? 'running' : ['paused', 'ready'].includes(row.state) ? row.state : 'blocked';
  const at = (name) => count((row) => place(row) === name);
  return { running: at('running'), paused: at('paused'), ready: at('ready'), blocked: at('blocked'),
    toDecide: sum('toDecide'), toApply: sum('toApply'), needsPerson: sum('needsPerson'), failed: count((row) => row.lastRun?.state === 'failed' && !row.now), silent: count((row) => row.now?.silent), factsToCheck: count((row) => row.facts === 'check') };
}
