// The small "?" beside a heading of Operations, and all of its texts. A text says in at most 40 words what one does here and what follows from it,
// in the words that stand on the screen. When a screen changes, its text changes with it (server/check-help.mjs reads both).
// In a page: <h2 data-help="tasks">Tasks</h2>. In a screen that is drawn: el('h2', { text: 'Board' }, helpButton('board')).
// It stands inside its heading, so it is shown exactly to those who may open that part.
import { el, hang } from '/staff-customer-kit.js';

// key: [what it is about, the text]
export const HELP = {
  'my-work': ['My work', 'Everything you have to do, the late things first. Press a title to go where the work is done. What nobody has yet stands below, as the shared list. Under the three dots you say when you are away.'],
  board: ['Board', 'The same work in four columns. Drag a task or change its Status. Every other card moves by itself when its work is done. Press a card to see its facts and what happened with it.'],
  'team-work': ['Team', 'Who has which work today. Drag a customer to somebody else, or press Move to. Share out gives many roles at once and shows you first who gets what. A bar of the graph opens the list it counts.'],
  overview: ['Overview', 'How we are doing today. Press a number or a bar to see the list behind it. Below stand the customers who are behind and the calls of the next 7 days. The founder report is at the end.'],
  pipeline: ['Applications', 'Every application that was sent. What to do first stands on top: an interview soon, a follow-up that is due, an answer to read. Your order and filters are in the address, so a link shows a colleague the same.'],
  customers: ['Customers', 'A name opens everything about a customer, and a number opens the list it counts. The lead is the colleague who looks after that customer. To change several at once, choose Table and tick them.'],
  contacts: ['Contacts', 'Everyone we know: customers, leads, employers and partners. Press a name for all that happened with that person. Tick several to change them at once. An import only fills what is empty here.'],
  'jobs-found': ['Jobs found', 'Open jobs from employers’ own job lists. Search, then narrow it with the filters. Choose a customer to see which ones fit and why. Add puts a job into the Apply queue, Skip takes it off for this customer only.'],
  'apply-queue': ['Apply queue', 'Take a role before you work on it, then it is yours for 2 hours. Apply on the employer’s page, then press Mark applied. When a form asks something, tap the answers at the top and it goes on.'],
  'hr-emails': ['HR emails', 'Emails to people who hire, from the customer’s own mailbox. Press Start outreach: choose customers and people, look at every email, then start it. Nothing goes out until an owner allows sending in Control. Under By role, write one yourself.'],
  messages: ['Messages', 'What people write to us, in one place. Press a message to read and answer it. Needs a reply shows only what still waits for us. If somebody else should answer, give it to them.'],
  'employer-emails': ['Job inbox', 'Every email about an application. A clear one moves its role by itself. For one that needs an answer, read it and press what it says: the role and the customer’s page follow. Was it wrong? Press This was wrong.'],
  tasks: ['Tasks', 'Work that has no other place. Give a task a person and a day, and it shows in their My work. Open it to change it or to write a comment, or drag it to another column.'],
  workflow: ['Workflow', 'The way from the first message to the interview, and how many people wait at each step. Choose a customer to see where that person is now. Press a step for its details.'],
  whatsapp: ['WhatsApp', 'Chats on our WhatsApp number. The assistant answers simple questions and hands the rest to us. Press Take this chat to answer yourself. A day after their last message we have to wait until they write again.'],
  growth: ['Calls and follow-ups', 'People who may become customers. Say after each call how it went. Further down, drag a person to the next stage: every open one needs a next step. The last part shows which links and pages they came from.'],
  mailings: ['Email marketing', 'One email with tips or an offer, only to people who agreed. Write it, send yourself a test, then send it. A long list takes some days. Press an email to stop it or to see who got it.'],
  access: ['Team access', 'Bookings is for messages and calls, Applications for sending applications, Admin for work with every customer. Choose one and press Save: it counts from the next click of that person. Taking access away asks first who gets the open work.'],
  'team-email': ['Email the team', 'Write one update for the people on the team. The right side shows how it will look. Send yourself a test first, then press Send. It never goes to customers, only to people in Team access.'],
  computers: ['Computers', 'A computer of the team finds roles and writes CVs while it is on. It never sends an application, a person does. Needs you means that something stops it, and the line says what. An owner allows new ones.'],
  settings: ['Settings', 'What counts for the whole firm, such as company details, booking hours and emails. Each row says what is set now. Only owners see this page, and most changes count at once for everybody.'],
  database: ['Database', 'Everything we keep. Press a line for its records, and a record to read, change, archive or delete it. Deleting can be undone for four weeks. Accounts without a service: Keep, Churn (no automatic emails, the data stays) or Delete.'],
  control: ['Control', 'Here ApplyJet is started and paused, for one customer or for many. Runs shows what it did. Defaults holds the values for every customer without their own. A pause stops all new work, until a day if you choose one.'],
  'job-mailbox': ['Job mailbox', 'Employers answer to the email address on the CV. Connect that mailbox once, and their answers come to us by themselves. The email with the button goes out by itself when applying starts. We never need its password.'],
};

export function helpButton(key) {
  const [name, text] = HELP[key];
  // The words get the focus, so a screen reader says them. Escape or a press beside them closes them, and the button has the focus again.
  const pop = el('div', { class: 'cd-pop hp-pop', popover: 'auto', tabindex: '-1', autofocus: true, role: 'note', 'aria-label': 'Help: ' + name }, el('p', { text }));
  // They hang in the page or the window that is open, not in the heading, which is read out without them.
  const button = el('button', { type: 'button', class: 'hp', 'aria-label': 'Help: ' + name, onclick: () => { if (!pop.isConnected) (button.closest('dialog, .s-view') || document.body).append(pop); } });
  button.popoverTargetElement = pop;
  hang(pop, button);
  pop.addEventListener('toggle', (event) => { if (event.newState === 'closed') pop.remove(); });
  return button;
}
for (const heading of document.querySelectorAll('[data-help]')) heading.append(helpButton(heading.dataset.help));
