// The score of a tailored CV as the team reads it: the number, and its parts when the tool sent them (agentAtsReport, agents.mjs). An
// older CV has only the number, and then every part is null: a missing part is never shown as a bad one. For the team only.
function cvPanelScore(score, detailJson, missingJson = null) {
  const detail = jsonOr(detailJson, null), missing = jsonOr(missingJson, null);
  const part = (name) => detail?.[name] ?? null;
  return { score: score ?? null, goal: part('goal'), scorer: part('scorer'), rules: part('rules'), keywords: part('keywords'), technical: part('technical'), title: part('title'), pages: part('pages'),
    matched: part('matched'), missing: Array.isArray(missing) ? missing : null, checks: part('checks') };
}

// GET /api/staff/cvs/:id goes here with the CV panel. null: no such page.
const cvPanelRoute = (request, env, url, user) => null;
