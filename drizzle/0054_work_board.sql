-- The board of the assigned work, and the bell. Only empty columns, indexes and one new table, so the live Worker works before and after it.
-- Who gave a piece of work to the person who has it. Empty: nobody did (it is with the lead of its customer), or it was given before this.
ALTER TABLE applydesk_queue ADD given_by TEXT;
--> statement-breakpoint
ALTER TABLE support_messages ADD given_by TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD given_by TEXT;
--> statement-breakpoint
ALTER TABLE intro_calls ADD given_by TEXT;
--> statement-breakpoint
ALTER TABLE wa_chats ADD given_by TEXT;
--> statement-breakpoint
ALTER TABLE staff_tasks ADD given_by TEXT;
--> statement-breakpoint
-- Who finished it. Empty for the software and for what was finished before this.
ALTER TABLE staff_tasks ADD done_by TEXT;
--> statement-breakpoint
ALTER TABLE intro_calls ADD done_by TEXT;
--> statement-breakpoint
ALTER TABLE intro_calls ADD done_at TEXT;
--> statement-breakpoint
-- The last follow-up of an application that somebody ticked. follow_up_on already holds the next one.
ALTER TABLE applications ADD followed_up_at TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD followed_up_by TEXT;
--> statement-breakpoint
CREATE INDEX applications_followed_up ON applications (followed_up_at) WHERE followed_up_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX intro_calls_done ON intro_calls (done_at) WHERE done_at IS NOT NULL;
--> statement-breakpoint
-- The lines of the log about one task, message, call or chat, for its own history (WORK_STORY_LINES in server/team-work.mjs has the same words).
CREATE INDEX staff_activity_work ON staff_activity (subject_id, id) WHERE action IN ('Updated task', 'Task moved to To do', 'Task moved to In progress', 'Task moved to Waiting', 'Task moved to Done', 'Task given to a teammate', 'Customer message given to a teammate', 'Website message given to a teammate', 'Call given to a teammate', 'WhatsApp chat given to a teammate', 'Took a WhatsApp chat', 'Handed a WhatsApp chat back to the assistant', 'Closed a WhatsApp chat', 'Reopened website message', 'Marked website message replied', 'Closed website message', 'Call outcome: Showed up', 'Call outcome: No-show', 'Call outcome: Cancelled');
--> statement-breakpoint
-- The lines of the bell: what somebody else did that this teammate wants to know. Only numbers of records stand here; the words are made when
-- the list is read (server/notices.mjs). email: whose line it is. ref_kind, ref_id: which record; many: how many, and then ref_id is empty.
-- candidate_id: the customer, empty when it is about several. by_email is empty for a customer and the software. For an interview ref_kind says
-- what happened with it. News has one row without an address, which holds the text, and one line for each reader, whose ref_id is the id of that row.
CREATE TABLE staff_notices (
  id INTEGER PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('given', 'taken', 'day', 'comment', 'done', 'message', 'interview', 'news')),
  ref_kind TEXT NOT NULL DEFAULT '',
  ref_id TEXT,
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE,
  many INTEGER NOT NULL DEFAULT 1,
  due_on TEXT,
  by_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  read_at TEXT,
  title TEXT CHECK (title IS NULL OR length(title) <= 80),
  body TEXT CHECK (body IS NULL OR length(body) <= 500)
);
--> statement-breakpoint
CREATE INDEX staff_notices_person ON staff_notices (email, id);
--> statement-breakpoint
CREATE INDEX staff_notices_new ON staff_notices (email, id) WHERE read_at IS NULL;
--> statement-breakpoint
CREATE INDEX staff_notices_customer ON staff_notices (candidate_id) WHERE candidate_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX staff_notices_day ON staff_notices (created_at);
--> statement-breakpoint
-- One giving of many pieces is one line: the triggers below add to it.
CREATE UNIQUE INDEX staff_notices_once ON staff_notices (email, kind, ref_kind, by_email, created_at) WHERE kind IN ('given', 'taken', 'day', 'done');
--> statement-breakpoint
-- The lines are written by triggers, so each of them stands or falls with the change it tells, whichever code makes that change.
-- Work given, taken away or with a new day: out of the line of the activity log, which says from whom, to whom and which day.
CREATE TRIGGER notice_given AFTER INSERT ON staff_activity
WHEN NEW.actor_kind = 'staff' AND NEW.details IS NOT NULL AND NEW.action IN ('Roles given to a teammate', 'Customer message given to a teammate', 'Website message given to a teammate', 'Call given to a teammate',
    'WhatsApp chat given to a teammate', 'Task given to a teammate', 'Responsible teammate changed', 'Created task', 'Updated task', 'Task moved to To do', 'Task moved to In progress', 'Task moved to Waiting', 'Task moved to Done')
  AND json_valid(NEW.details)
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, many, due_on, by_email, created_at)
    SELECT w.email, w.kind, CASE substr(NEW.action, 1, 5) WHEN 'Roles' THEN 'role' WHEN 'Custo' THEN 'support' WHEN 'Websi' THEN 'website' WHEN 'Call ' THEN 'call' WHEN 'Whats' THEN 'chat' WHEN 'Respo' THEN 'customer' ELSE 'task' END,
      CASE WHEN substr(NEW.action, 1, 5) = 'Roles' THEN CASE WHEN json_extract(NEW.details, '$.roles') = 1 THEN json_extract(NEW.details, '$.ids[0]') END ELSE NEW.subject_id END, (SELECT c.id FROM candidates c WHERE c.id = NEW.candidate_id),
      COALESCE(json_extract(NEW.details, '$.roles'), 1), CASE WHEN w.kind <> 'taken' THEN json_extract(NEW.details, '$.due') END, NEW.actor_email, NEW.occurred_at
    FROM (SELECT t.value AS email, 'given' AS kind FROM json_each(NEW.details, '$.to') t WHERE t.value IS NOT NULL AND t.value NOT IN (SELECT value FROM json_each(NEW.details, '$.from') WHERE value IS NOT NULL)
      UNION ALL SELECT f.value, 'taken' FROM json_each(NEW.details, '$.from') f WHERE f.value IS NOT NULL AND f.value NOT IN (SELECT value FROM json_each(NEW.details, '$.to') WHERE value IS NOT NULL)
      UNION ALL SELECT t.value, 'day' FROM json_each(NEW.details, '$.to') t WHERE json_extract(NEW.details, '$.day') = 1 AND t.value IN (SELECT value FROM json_each(NEW.details, '$.from') WHERE value IS NOT NULL)) w
    WHERE w.email <> NEW.actor_email
    ON CONFLICT (email, kind, ref_kind, by_email, created_at) WHERE kind IN ('given', 'taken', 'day', 'done') DO UPDATE SET many = many + excluded.many, ref_id = NULL,
      candidate_id = CASE WHEN candidate_id = excluded.candidate_id THEN candidate_id END, due_on = CASE WHEN due_on = excluded.due_on THEN due_on END;
END;
--> statement-breakpoint
-- All the work of somebody who left or changed their role: ref_id is the address of that person.
CREATE TRIGGER notice_given_on AFTER INSERT ON staff_activity
WHEN NEW.action = 'Work of a teammate given on' AND json_valid(NEW.details)
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, many, by_email, created_at)
    SELECT json_extract(NEW.details, '$.to'), 'given', 'work', NEW.subject_id, (SELECT SUM(value) FROM json_each(NEW.details) WHERE key NOT IN ('to', 'customers')), NEW.actor_email, NEW.occurred_at
    WHERE json_extract(NEW.details, '$.to') <> NEW.actor_email
    ON CONFLICT DO NOTHING;
END;
--> statement-breakpoint
-- What somebody gave is done.
CREATE TRIGGER notice_done AFTER INSERT ON staff_activity
WHEN NEW.action IN ('Task moved to Done', 'Marked website message replied', 'Call outcome: Showed up', 'Call outcome: No-show')
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, by_email, created_at)
    SELECT g.email, 'done', g.kind, NEW.subject_id, g.customer, CASE WHEN NEW.actor_kind = 'staff' THEN NEW.actor_email ELSE '' END, NEW.occurred_at
    FROM (SELECT t.given_by AS email, 'task' AS kind, t.candidate_id AS customer FROM staff_tasks t WHERE NEW.action = 'Task moved to Done' AND t.id = NEW.subject_id
      UNION ALL SELECT e.given_by, 'website', NULL FROM public_enquiries e WHERE NEW.action = 'Marked website message replied' AND e.id = NEW.subject_id
      UNION ALL SELECT k.given_by, 'call', k.candidate_id FROM intro_calls k WHERE NEW.action LIKE 'Call outcome:%' AND k.id = NEW.subject_id) g
    WHERE g.email <> NEW.actor_email
    ON CONFLICT (email, kind, ref_kind, by_email, created_at) WHERE kind IN ('given', 'taken', 'day', 'done') DO UPDATE SET many = many + 1, ref_id = NULL,
      candidate_id = CASE WHEN candidate_id = excluded.candidate_id THEN candidate_id END;
END;
--> statement-breakpoint
CREATE TRIGGER notice_role_done AFTER INSERT ON applications
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, by_email, created_at)
    SELECT q.given_by, 'done', 'role', q.match_id, q.candidate_id, COALESCE(NEW.recorded_by, ''), NEW.created_at FROM applydesk_queue q WHERE q.match_id = NEW.match_id AND q.given_by <> COALESCE(NEW.recorded_by, '')
    ON CONFLICT (email, kind, ref_kind, by_email, created_at) WHERE kind IN ('given', 'taken', 'day', 'done') DO UPDATE SET many = many + 1, ref_id = NULL,
      candidate_id = CASE WHEN candidate_id = excluded.candidate_id THEN candidate_id END;
END;
--> statement-breakpoint
CREATE TRIGGER notice_answered AFTER INSERT ON support_replies
WHEN NEW.actor_email IS NOT NULL AND (SELECT COUNT(*) FROM support_replies r WHERE r.message_id = NEW.message_id AND r.actor_email IS NOT NULL) = 1
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, by_email, created_at)
    SELECT s.given_by, 'done', 'support', s.id, s.candidate_id, NEW.actor_email, NEW.created_at FROM support_messages s WHERE s.id = NEW.message_id AND s.given_by <> NEW.actor_email
    ON CONFLICT DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER notice_comment AFTER INSERT ON staff_task_comments
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, by_email, created_at)
    SELECT w.email, 'comment', 'task', t.id, t.candidate_id, NEW.author_email, NEW.created_at
    FROM staff_tasks t JOIN (SELECT assignee_email AS email FROM staff_tasks WHERE id = NEW.task_id UNION SELECT given_by FROM staff_tasks WHERE id = NEW.task_id) w
    WHERE t.id = NEW.task_id AND w.email <> NEW.author_email;
END;
--> statement-breakpoint
-- A message of a customer, and their interviews: for the lead, and for who covers for the lead that day.
CREATE TRIGGER notice_message AFTER INSERT ON support_messages
WHEN NEW.reply IS NULL AND NEW.replied_at IS NULL
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, created_at)
    SELECT w.email, 'message', 'support', NEW.id, NEW.candidate_id, NEW.created_at
    FROM (SELECT c.lead_email AS email FROM candidates c WHERE c.id = NEW.candidate_id AND c.lead_email IS NOT NULL
      UNION SELECT p.cover_email FROM candidates c JOIN staff_people p ON p.email = c.lead_email WHERE c.id = NEW.candidate_id AND p.cover_email IS NOT NULL AND substr(NEW.created_at, 1, 10) BETWEEN p.away_from AND p.away_until) w;
END;
--> statement-breakpoint
CREATE TRIGGER notice_interview AFTER INSERT ON application_updates
WHEN NEW.meeting_json IS NOT NULL OR NEW.category = 'interview'
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, due_on, by_email, created_at)
    SELECT w.email, 'interview', COALESCE(json_extract(NEW.meeting_json, '$.state'), 'confirmed'), NEW.application_id, NEW.candidate_id, substr(json_extract(NEW.meeting_json, '$.start'), 1, 10),
      CASE WHEN NEW.added_by LIKE 'agent:%' THEN '' ELSE NEW.added_by END, NEW.created_at
    FROM (SELECT c.lead_email AS email FROM candidates c WHERE c.id = NEW.candidate_id AND c.lead_email IS NOT NULL
      UNION SELECT p.cover_email FROM candidates c JOIN staff_people p ON p.email = c.lead_email WHERE c.id = NEW.candidate_id AND p.cover_email IS NOT NULL AND substr(NEW.created_at, 1, 10) BETWEEN p.away_from AND p.away_until) w WHERE w.email <> NEW.added_by;
END;
--> statement-breakpoint
-- Corrected later (staffInterviewRoute): only another time or a cancellation is news.
CREATE TRIGGER notice_interview_changed AFTER INSERT ON staff_activity
WHEN NEW.action = 'Employer update interview saved' AND json_valid(NEW.details)
  AND (json_extract(NEW.details, '$.state') = 'cancelled' OR json_extract(NEW.details, '$.start') IS NOT json_extract(NEW.details, '$.before'))
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, due_on, by_email, created_at)
    SELECT w.email, 'interview', CASE WHEN json_extract(NEW.details, '$.state') = 'cancelled' THEN 'cancelled' WHEN json_extract(NEW.details, '$.before') IS NULL THEN 'confirmed' ELSE 'moved' END,
      NEW.subject_id, NEW.candidate_id, substr(json_extract(NEW.details, '$.start'), 1, 10), CASE WHEN NEW.actor_kind = 'staff' THEN NEW.actor_email ELSE '' END, NEW.occurred_at
    FROM (SELECT c.lead_email AS email FROM candidates c WHERE c.id = NEW.candidate_id AND c.lead_email IS NOT NULL
      UNION SELECT p.cover_email FROM candidates c JOIN staff_people p ON p.email = c.lead_email WHERE c.id = NEW.candidate_id AND p.cover_email IS NOT NULL AND substr(NEW.occurred_at, 1, 10) BETWEEN p.away_from AND p.away_until) w WHERE w.email <> NEW.actor_email;
END;
--> statement-breakpoint
-- An email of the employer that the older mailbox reader sorted.
CREATE TRIGGER notice_interview_mail AFTER INSERT ON job_mail_events
WHEN NEW.category IN ('interview', 'interview-rescheduled', 'interview-cancelled')
BEGIN
  INSERT INTO staff_notices (email, kind, ref_kind, ref_id, candidate_id, due_on, created_at)
    SELECT w.email, 'interview', CASE NEW.category WHEN 'interview' THEN 'confirmed' WHEN 'interview-rescheduled' THEN 'moved' ELSE 'cancelled' END, a.id, m.candidate_id, substr(json_extract(NEW.meeting_json, '$.start'), 1, 10), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM matches m JOIN applications a ON a.match_id = m.id JOIN (SELECT c.lead_email AS email FROM candidates c WHERE c.id = (SELECT candidate_id FROM matches WHERE id = NEW.work_id) AND c.lead_email IS NOT NULL
      UNION SELECT p.cover_email FROM candidates c JOIN staff_people p ON p.email = c.lead_email WHERE c.id = (SELECT candidate_id FROM matches WHERE id = NEW.work_id) AND p.cover_email IS NOT NULL AND substr(strftime('%Y-%m-%d', 'now'), 1, 10) BETWEEN p.away_from AND p.away_until) w WHERE m.id = NEW.work_id;
END;
