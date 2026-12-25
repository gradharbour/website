// Tasks and projects for the team (Operations > Tasks, docs/CRM.md).
// Owners and admins ('tasks-all') manage every task and project. Bookings teammates see the tasks assigned to them, can
// create tasks for themselves, and update status, notes and checklist on their own tasks. Only an owner deletes.

const CRM_TASK_FIELDS = `t.id, t.project_id AS projectId, p.name AS projectName, t.title, t.notes, t.status, t.priority,
  t.assignee_email AS assignee, t.due_on AS dueOn, t.contact_email AS contactEmail, t.enquiry_id AS enquiryId, t.candidate_id AS customerId, t.match_id AS roleId, t.checklist,
  t.position, t.created_by AS createdBy, t.created_at AS createdAt, t.updated_at AS updatedAt, t.done_at AS doneAt, t.done_by AS doneBy, t.given_by AS givenBy,
  (SELECT COUNT(*) FROM staff_task_comments c WHERE c.task_id = t.id) AS commentCount, (SELECT l.lead_email FROM candidates l WHERE l.id = t.candidate_id) AS lead`;
// A task without a person of its own is with the lead of the customer it is about (team-work.mjs).
function crmTaskLead(t = '') { return `CASE WHEN ${t}assignee_email IS NULL THEN (SELECT l.lead_email FROM candidates l WHERE l.id = ${t}candidate_id) END`; }

// team: who does whose work today, for the person who has the task now (lead, or who covers). scope: who sees only own tasks ("bookings") hears of no lead.
function crmTaskRecord(row, team, scope) {
  let checklist = [];
  try {
    checklist = JSON.parse(row.checklist || '[]');
  } catch {
    checklist = [];
  }
  // Somebody who only applies does the task and learns nothing about whom it is, unless its text says so.
  return { ...row, checklist, ...(scope?.desk === false ? { customerId: null, contactEmail: null, enquiryId: null, roleId: null } : {}), lead: scope?.all ? row.lead : null, person: workPerson(row.assignee, row.lead, 'task', team) };
}

function crmChecklist(value) {
  if (!Array.isArray(value) || value.length > 30) fail(422, 'A checklist can have up to 30 items.');
  const items = value.map((item) => {
    if (!item || typeof item !== 'object') fail(422, 'Each checklist item needs text.');
    const text = field(item.text, 'Checklist item', 200, true);
    if (item.done !== undefined && typeof item.done !== 'boolean') fail(422, 'Tick or untick each checklist item.');
    return { text, done: item.done === true };
  });
  const text = JSON.stringify(items);
  if (text.length > 8000) fail(422, 'The checklist is too long.');
  return text;
}

async function crmTaskScope(env, user) {
  const can = roleCan(await operationsRole(env, user));
  return { all: can.includes('tasks-all'), owner: can.includes('delete'), desk: can.includes('bookings') };
}

// Cleans the task fields a request sends. Fields left out stay as they are (create starts from the defaults).
// Without 'tasks-all' a teammate works only on their own tasks, so they can not give a task to someone else.
async function crmTaskInput(env, input, scope, user) {
  if (!scope.desk && input.enquiryId) fail(403, 'Your team role does not include website messages.');
  if (!scope.desk && 'contactEmail' in input) fail(403, 'Your team role does not include whom a task is about.');
  const out = {};
  if ('title' in input) out.title = field(input.title, 'Title', 160, true);
  if ('notes' in input) out.notes = field(input.notes, 'Notes', 4000) || null;
  if ('status' in input) {
    if (!CRM_TASK_STATUS.has(input.status)) fail(422, 'Choose To do, In progress, Waiting or Done.');
    out.status = input.status;
  }
  if ('priority' in input) {
    if (!CRM_TASK_PRIORITY.has(input.priority)) fail(422, 'Choose Low, Normal, High or Urgent.');
    out.priority = input.priority;
  }
  if ('checklist' in input) out.checklist = crmChecklist(input.checklist);
  if ('position' in input) {
    if (typeof input.position !== 'number' || !Number.isFinite(input.position) || Math.abs(input.position) > 1e15) fail(422, 'Choose a place on the board.');
    out.position = input.position;
  }
  if ('dueOn' in input) out.dueOn = crmDay(input.dueOn, 'Due date');
  if ('assignee' in input) {
    const email = input.assignee ? cleanEmail(input.assignee) : null;
    if (!scope.all && email !== user.email) fail(403, 'Only an owner or admin can give a task to someone else.');
    if (input.assignee && (!email || !(await crmTeam(env)).some((person) => person.email === email))) fail(422, 'Give the task to an owner or a team member.');
    out.assignee = email;
  }
  if ('contactEmail' in input) {
    const email = input.contactEmail ? cleanEmail(input.contactEmail) : null;
    if (input.contactEmail && !email) fail(422, 'Enter a valid email address for the person.');
    out.contactEmail = email;
  }
  if ('projectId' in input) {
    // Blank text means none: '' is no project and the database refuses it (QA 23 Dec 2026, G8).
    const id = field(input.projectId, 'Project', 36) || null;
    if (id && !await stmt(env.DB, 'SELECT 1 FROM staff_projects WHERE id = ?', id).first()) fail(422, 'Choose a listed project.');
    out.projectId = id;
  }
  if ('enquiryId' in input) {
    const id = field(input.enquiryId, 'Message', 36) || null;
    if (id && !await stmt(env.DB, 'SELECT 1 FROM public_enquiries WHERE id = ?', id).first()) fail(422, 'This website message was removed.');
    out.enquiryId = id;
  }
  return out;
}

// The assignee hears about a new task by email when that is on in Settings, unless it is their own. The statement stands after the one that
// writes the task: a task that is with the lead of its customer has no person of its own, and then no email is queued.
async function crmTaskMailJob(env, task, user, at) {
  if (!task.assignee || task.assignee === user.email || task.status === 'done' || !crmBridgeOn(env)) return [];
  const tasks = await crmSetting(env.DB, 'tasks');
  if (!tasks.assignMail) return [];
  return [stmt(env.DB, `INSERT INTO crm_jobs (id, kind, topic, ref_id, recipient, dedupe, not_before, created_at)
    SELECT ?1, 'mail', 'task-assigned', id, assignee_email, 'task-assigned:' || id || ':' || assignee_email || ':' || ?4, ?4, ?4
    FROM staff_tasks WHERE id = ?2 AND assignee_email = ?3 ON CONFLICT(dedupe) DO NOTHING`, crypto.randomUUID(), task.id, task.assignee, at)];
}

// The Due filter, as in Asana and Linear: overdue, due today, in the next 7 days (today and the 6 days after), this
// calendar month, no due date, or custom dates (from, to). The date choices keep done tasks, so the Done column shows
// what was finished; overdue never includes them.
const CRM_TASK_DUE = ['', 'overdue', 'today', 'week', 'month', 'none', 'custom'];
const crmMonthEnd = (day) => crmNextDay(crmNextDay(day.slice(0, 8) + '01', 32).slice(0, 8) + '01', -1);

async function crmListTasks(env, user, query) {
  const db = env.DB;
  const scope = await crmTaskScope(env, user);
  const range = crmRange(query);
  const project = field(query.get('project'), 'Project', 36);
  const assignee = query.get('assignee') === 'me' ? user.email : cleanEmail(query.get('assignee') || '') || '';
  const search = searchWays(field(query.get('q'), 'Search', 100));
  // from and to without a due choice are custom dates too.
  const due = query.get('due') || (range.from || range.to ? 'custom' : '');
  if (!CRM_TASK_DUE.includes(due)) fail(422, 'Choose a listed due date filter.');
  const today = todayInDublin();
  const [low, high] = { today: [today, today], week: [today, crmNextDay(today, 6)], month: [today.slice(0, 8) + '01', crmMonthEnd(today)],
    custom: [range.from, range.to] }[due] || [null, null];
  const own = scope.all ? 1 : 0;
  const [rows, projects, counts, team] = await Promise.all([
    all(stmt(db, `SELECT ${CRM_TASK_FIELDS} FROM staff_tasks t LEFT JOIN staff_projects p ON p.id = t.project_id
      WHERE (?1 = 1 OR t.assignee_email = ?2) AND (?3 = '' OR t.project_id = ?3) AND (?4 = '' OR t.assignee_email = ?4 OR ${crmTaskLead('t.')} = ?4)
      AND (?5 IS NULL OR t.due_on >= ?5) AND (?6 IS NULL OR t.due_on <= ?6)
      AND (?7 <> 'overdue' OR (t.due_on < ?8 AND t.status <> 'done')) AND (?7 <> 'none' OR t.due_on IS NULL)
      AND (t.status <> 'done' OR t.done_at >= ?9)
      AND (?10 IS NULL OR ${searchIn("concat_ws(' ', t.title, t.notes" + (scope.desk ? ', t.contact_email)' : ')'), '?10')})
      ORDER BY CASE t.status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, t.position, t.created_at LIMIT 500`,
    own, user.email, project, assignee, low, high, due, today, new Date(Date.now() - 30 * 86400000).toISOString(), search)),
    all(stmt(db, `SELECT p.id, p.name, p.description, p.owner_email AS owner, p.status, p.due_on AS dueOn, p.updated_at AS updatedAt,
      COUNT(t.id) AS total, COALESCE(SUM(t.status = 'done'), 0) AS done FROM staff_projects p LEFT JOIN staff_tasks t ON t.project_id = p.id
      GROUP BY p.id ORDER BY p.status = 'done', p.name LIMIT 200`)),
    stmt(db, `SELECT COALESCE(SUM((assignee_email = ?1 OR ${crmTaskLead()} = ?1) AND status <> 'done'), 0) AS mine,
      COALESCE(SUM(due_on < ?2 AND status <> 'done' AND (?3 = 1 OR assignee_email = ?1)), 0) AS overdue FROM staff_tasks`,
    user.email, today, own).first(),
    workTeam(env),
  ]);
  return json({ tasks: rows.map((row) => crmTaskRecord(row, team, scope)), projects, team: [...team.people.values()].map(({ email, role }) => ({ email, role })), me: user.email, today, canManage: scope.all, canDelete: scope.owner,
    counts: { mine: counts?.mine || 0, overdue: counts?.overdue || 0 } });
}

async function crmTaskById(env, id, scope) {
  const [row, team] = await Promise.all([stmt(env.DB, `SELECT ${CRM_TASK_FIELDS} FROM staff_tasks t LEFT JOIN staff_projects p ON p.id = t.project_id WHERE t.id = ?`, id).first(), workTeam(env)]);
  return row ? crmTaskRecord(row, team, scope) : null;
}

async function crmVisibleTask(env, user, scope, id) {
  const task = await crmTaskById(env, id, scope);
  if (!task || (!scope.all && task.assignee !== user.email)) fail(404, 'This task was not found.');
  return task;
}

// The customer a task is about, by the address on it. A task without a person of its own is their lead's (team-work.mjs).
const CRM_TASK_CUSTOMER = 'SELECT id FROM candidates WHERE email = ? COLLATE NOCASE';

async function crmCreateTask(request, env, user) {
  const scope = await crmTaskScope(env, user);
  const input = await readJson(request, 16384);
  // A teammate without 'tasks-all' can add a task only for themselves.
  if (!scope.all) input.assignee = user.email;
  const fields = await crmTaskInput(env, input, scope, user);
  if (!fields.title) fail(422, 'Title is required.');
  const enquiry = fields.enquiryId
    ? await stmt(env.DB, 'SELECT reply_email AS email FROM public_enquiries WHERE id = ?', fields.enquiryId).first() : null;
  const task = { id: crypto.randomUUID(), status: 'todo', priority: 'normal', checklist: '[]', position: Date.now(), notes: null,
    projectId: null, assignee: null, dueOn: null, contactEmail: enquiry?.email || null, enquiryId: null, ...fields };
  const at = now();
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at, done_by, given_by, candidate_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (${CRM_TASK_CUSTOMER}))`,
    task.id, task.projectId, task.title, task.notes, task.status, task.priority, task.assignee, task.dueOn, task.contactEmail, task.enquiryId,
    task.checklist, task.position, user.email, at, at, task.status === 'done' ? at : null, task.status === 'done' ? user.email : null, task.assignee ? user.email : null, task.contactEmail),
    auditStaff(env.DB, user, 'Created task', task.id, at, false, task.assignee && task.assignee !== user.email ? { to: task.assignee, day: task.dueOn ? 1 : 0, due: task.dueOn } : null),
    ...await crmTaskMailJob(env, task, user, at),
  ]);
  return json(await crmTaskById(env, task.id, scope), 201);
}

// What changed, for the history of the task (workStory, team-work.mjs): who had it and who gets it, the day, and only the names of the rest.
function crmTaskChange(current, fields) {
  const changed = Object.keys(fields).filter((key) => ['title', 'notes', 'priority', 'checklist', 'projectId', 'contactEmail'].includes(key) && fields[key] !== (key === 'checklist' ? JSON.stringify(current.checklist) : current[key]));
  const given = 'assignee' in fields && fields.assignee !== current.assignee, day = 'dueOn' in fields && fields.dueOn !== current.dueOn;
  return changed.length || given || day ? { ...(changed.length ? { changed } : {}), ...(given || day ? { from: current.assignee, to: given ? fields.assignee : current.assignee } : {}), ...(day ? { day: 1, due: fields.dueOn } : {}) } : null;
}
async function crmUpdateTask(request, env, user, id) {
  const scope = await crmTaskScope(env, user);
  const current = await crmVisibleTask(env, user, scope, id);
  const input = await readJson(request, 16384);
  if (input.updatedAt !== undefined && input.updatedAt !== current.updatedAt) fail(409, 'Someone else changed this task. Reload tasks and try again.');
  const fields = await crmTaskInput(env, input, scope, user);
  const columns = { title: 'title', notes: 'notes', status: 'status', priority: 'priority', assignee: 'assignee_email', dueOn: 'due_on',
    contactEmail: 'contact_email', enquiryId: 'enquiry_id', projectId: 'project_id', checklist: 'checklist', position: 'position' };
  const keys = Object.keys(fields).filter((key) => columns[key]);
  if (!keys.length) fail(422, 'Nothing to change.');
  const at = now();
  const sets = keys.map((key) => columns[key] + ' = ?');
  const values = keys.map((key) => fields[key]);
  if ('status' in fields) {
    // Who ticked it, not who had it. Saved again as done, it stays with who did it first.
    sets.push("done_at = CASE WHEN ? = 'done' THEN COALESCE(done_at, ?) ELSE NULL END", "done_by = CASE WHEN ? = 'done' THEN CASE WHEN done_at IS NULL THEN ? ELSE done_by END ELSE NULL END");
    values.push(fields.status, at, fields.status, user.email);
  }
  if ('contactEmail' in fields && fields.contactEmail !== current.contactEmail) {
    sets.push('candidate_id = (' + CRM_TASK_CUSTOMER + ')');
    values.push(fields.contactEmail);
  }
  const reassigned = 'assignee' in fields && fields.assignee !== current.assignee;
  if (reassigned) { sets.push('given_by = ?'); values.push(fields.assignee ? user.email : null); }
  const next = { ...current, ...fields };
  const [changed] = await batch(env.DB, [
    stmt(env.DB, `UPDATE staff_tasks SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND updated_at = ? RETURNING id`, ...values, at, id, current.updatedAt),
    auditStaff(env.DB, user, 'status' in fields && fields.status !== current.status ? 'Task moved to ' + CRM_TASK_STATUS.get(fields.status) : 'Updated task', id, at, true, crmTaskChange(current, fields)),
    ...(reassigned ? await crmTaskMailJob(env, next, user, at) : []),
  ]);
  if (!changed.results?.length) fail(409, 'Someone else changed this task. Reload tasks and try again.');
  return json(await crmTaskById(env, id, scope));
}

async function crmTaskComments(env, user, id) {
  const scope = await crmTaskScope(env, user);
  const task = await crmVisibleTask(env, user, scope, id);
  const comments = await all(stmt(env.DB, `SELECT id, author_email AS author, body, created_at AS createdAt FROM staff_task_comments
    WHERE task_id = ? ORDER BY created_at, id LIMIT 200`, id));
  return json({ task, comments });
}

async function crmAddComment(request, env, user, id) {
  const scope = await crmTaskScope(env, user);
  await crmVisibleTask(env, user, scope, id);
  const { body } = await readJson(request, 8192);
  const text = field(body, 'Comment', 2000, true);
  const at = now();
  const commentId = crypto.randomUUID();
  await batch(env.DB, [
    stmt(env.DB, 'INSERT INTO staff_task_comments (id, task_id, author_email, body, created_at) VALUES (?, ?, ?, ?, ?)', commentId, id, user.email, text, at),
    stmt(env.DB, 'UPDATE staff_tasks SET updated_at = ? WHERE id = ?', at, id),
    auditStaff(env.DB, user, 'Commented on task', id, at),
  ]);
  return json({ id: commentId, author: user.email, body: text, createdAt: at }, 201);
}

function crmProjectInput(input, team) {
  const out = {};
  if ('name' in input) out.name = field(input.name, 'Project name', 80, true);
  if ('description' in input) out.description = field(input.description, 'Description', 2000) || null;
  if ('status' in input) {
    if (!['active', 'paused', 'done'].includes(input.status)) fail(422, 'Choose Active, Paused or Done.');
    out.status = input.status;
  }
  if ('dueOn' in input) out.dueOn = crmDay(input.dueOn, 'Project due date');
  if ('owner' in input) {
    const email = input.owner ? cleanEmail(input.owner) : null;
    if (input.owner && (!email || !team.some((person) => person.email === email))) fail(422, 'Choose a lead from the team.');
    out.owner = email;
  }
  return out;
}

async function crmSaveProject(request, env, user, id = null) {
  const input = await readJson(request, 8192);
  const fields = crmProjectInput(input, await crmTeam(env));
  const at = now();
  const db = env.DB;
  if (!id) {
    if (!fields.name) fail(422, 'Project name is required.');
    const projectId = crypto.randomUUID();
    await batch(db, [
      stmt(db, `INSERT INTO staff_projects (id, name, description, owner_email, status, due_on, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, projectId, fields.name, fields.description ?? null, fields.owner ?? null, fields.status || 'active',
      fields.dueOn ?? null, user.email, at, at),
      auditStaff(db, user, 'Created project', projectId, at),
    ]);
    return json({ id: projectId, ...fields }, 201);
  }
  const columns = { name: 'name', description: 'description', status: 'status', dueOn: 'due_on', owner: 'owner_email' };
  const keys = Object.keys(fields);
  if (!keys.length) fail(422, 'Nothing to change.');
  // The version the editor saw, as for tasks: an old copy never replaces a newer one (QA 23 Dec 2026, G7). Left out, it saves.
  const seen = input.updatedAt;
  if (seen !== undefined && typeof seen !== 'string') fail(422, 'Send the version you last saw.');
  const [changed] = await batch(db, [
    stmt(db, `UPDATE staff_projects SET ${keys.map((key) => columns[key] + ' = ?').join(', ')}, updated_at = ? WHERE id = ?${seen === undefined ? '' : ' AND updated_at = ?'} RETURNING id`,
      ...keys.map((key) => fields[key]), at, id, ...(seen === undefined ? [] : [seen])),
    auditStaff(db, user, 'Updated project', id, at, true),
  ]);
  if (!changed.results?.length) {
    if (seen !== undefined && await stmt(db, 'SELECT 1 FROM staff_projects WHERE id = ?', id).first()) {
      fail(409, 'Someone else changed this project. Reload tasks and try again.');
    }
    fail(404, 'This project was not found.');
  }
  return json({ id, ...fields });
}

async function crmTasksRoute(request, env, url, user) {
  const { pathname, searchParams } = url;
  const method = request.method;
  const db = env.DB;
  if (pathname === '/api/staff/tasks') {
    if (method === 'GET') return crmListTasks(env, user, searchParams);
    if (method === 'POST') return crmCreateTask(request, env, user);
    fail(405, 'Use GET or POST for tasks.');
  }
  const task = pathname.match(/^\/api\/staff\/tasks\/([^/]+)$/);
  if (task) {
    const id = decodePath(task[1]);
    if (method === 'GET') return crmTaskComments(env, user, id);
    if (method === 'PATCH') return crmUpdateTask(request, env, user, id);
    if (method === 'DELETE') {
      // Only owners reach this (staffNeed: 'delete'). Comments go first, so this works with or without foreign keys.
      if (!await crmTaskById(env, id)) fail(404, 'This task was not found.');
      await batch(db, [
        stmt(db, 'DELETE FROM staff_task_comments WHERE task_id = ?', id),
        stmt(db, 'DELETE FROM staff_tasks WHERE id = ?', id),
        auditStaff(db, user, 'Deleted task', id, now(), true),
      ]);
      return new Response(null, { status: 204 });
    }
  }
  const comments = pathname.match(/^\/api\/staff\/tasks\/([^/]+)\/comments$/);
  if (comments && method === 'POST') return crmAddComment(request, env, user, decodePath(comments[1]));
  if (pathname === '/api/staff/projects' && method === 'POST') return crmSaveProject(request, env, user);
  const project = pathname.match(/^\/api\/staff\/projects\/([^/]+)$/);
  if (project && method === 'PATCH') return crmSaveProject(request, env, user, decodePath(project[1]));
  if (project && method === 'DELETE') {
    const id = decodePath(project[1]);
    if (!await stmt(db, 'SELECT 1 FROM staff_projects WHERE id = ?', id).first()) fail(404, 'This project was not found.');
    // The project's tasks stay, without a project.
    await batch(db, [
      stmt(db, 'UPDATE staff_tasks SET project_id = NULL WHERE project_id = ?', id),
      stmt(db, 'DELETE FROM staff_projects WHERE id = ?', id),
      auditStaff(db, user, 'Deleted project', id, now(), true),
    ]);
    return new Response(null, { status: 204 });
  }
  fail(404, 'This page was not found.');
}

async function crmRenderTaskMail(env, job, site) {
  const task = await crmTaskById(env, job.refId);
  if (!task) return { skip: 'the task was removed' };
  if (task.assignee !== job.recipient) return { skip: 'the task was given to someone else' };
  if (task.status === 'done') return { skip: 'the task is done' };
  const lines = ['You have a new task in GradHarbour Operations.', '', 'Task: ' + task.title];
  if (task.projectName) lines.push('Project: ' + task.projectName);
  lines.push('Priority: ' + CRM_TASK_PRIORITY.get(task.priority));
  if (task.dueOn) lines.push('Due: ' + formDate(task.dueOn));
  if (task.contactEmail && roleCan((await crmTeam(env)).find(({ email }) => email === job.recipient)?.role).includes('bookings')) lines.push('Person: ' + task.contactEmail);
  if (task.notes) lines.push('', task.notes.slice(0, 1500));
  lines.push('', 'Open your tasks: ' + site.origin + '/staff#tasks', '', 'Task emails can be turned off in Operations > Settings.');
  return { payload: { to: [job.recipient], replyTo: site.email, subject: ('New task: ' + task.title).slice(0, 180), text: lines.join('\n') } };
}
