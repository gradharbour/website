// What is new, told by the numbers of the activity log (staff_activity.id), which only grow. The tool compares the newest number today
// (the roster and the beat). The live updates of the team's and the customer's pages are answered from here too; until those pages ask,
// their addresses do not exist.
const LIVE_LAST = 'SELECT MAX(id) AS id FROM staff_activity';
const liveLastNumber = async (db) => (await stmt(db, LIVE_LAST).first())?.id || 0;

// GET /api/staff/changes and GET /api/changes go here. null: no such page.
const liveStaffRoute = (request, env, url, user) => null;
const liveCustomerRoute = (request, env, url, user) => null;
