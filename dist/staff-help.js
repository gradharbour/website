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
  'jobs-found': ['Jobs found', 'Open jobs that Scrape Studio found. Choose a customer to see which ones fit and why. Add puts a job into the Apply queue, where a person decides on it. Skip takes it off for this customer only.'],
  'apply-queue': ['Apply queue', 'Take a role before you work on it, then it is yours for 2 hours. Look at the CV, apply on the employer’s page, then press Mark applied. If something is missing, say what, and the role waits for it. Questions of a form stand at the top: tap the answers, and the form goes on.'],
  'hr-emails': ['HR emails', 'Emails to people who hire, from the customer’s own mailbox. Press Start outreach: choose customers and people, look at every email, then start it. Nothing goes out until an owner allows sending in Control. Under By role, write one yourself.'],
  messages: ['Messages', 'What people write to us, in one place. Press a message to read and answer it. Needs a reply shows only what still waits for us. If somebody else should answer, give it to them.'],
  'employer-emails': ['Employer emails', 'A clear answer moves its role by itself. The ones here are not clear, so read the email and press what it says. The role and the customer’s page follow. Was it wrong? Press This was wrong.'],
  tasks: ['Tasks', 'Work that has no other place. Give a task a person and a day, and it shows in their My work. Open it to change it or to write a comment. A project holds tasks that belong together.'],
  workflow: ['Workflow', 'The way from the first message to the interview, and how many people wait at each step. Choose a customer to see where that person is now. Press a step for its details.'],
  whatsapp: ['WhatsApp', 'Chats on our WhatsApp number. The assistant answers simple questions and hands the rest to us. Press Take this chat to answer yourself. A day after their last message we have to wait until they write again.'],
  growth: ['Calls and follow-ups', 'People who may become customers. Say after each call how it went. Further down, move a person to the next stage and write what comes next. The last part shows where they heard of us.'],
  access: ['Team access', 'Bookings is for messages and calls, Applications for sending applications, Admin for work with every customer. Choose one and press Save: it counts from the next click of that person. Taking access away asks first who gets the open work.'],
  'team-email': ['Email the team', 'Write one update for the people on the team. The right side shows how it will look. Send yourself a test first, then press Send. It never goes to customers, only to people in Team access.'],
  computers: ['Computers', 'A computer of the team finds roles and writes CVs while it is on. It never sends an application, a person does. Needs you means that something stops it, and the line says what. An owner allows new ones.'],
  settings: ['Settings', 'What counts for the whole firm, such as company details, booking hours and emails. Each row says what is set now. Only owners see this page, and most changes count at once for everybody.'],
  control: ['Control', 'Here ApplyJet is started and paused, for one customer or for many. Runs shows what it did. Defaults holds the values for every customer without their own. A pause stops all new work, until a day if you choose one.'],
  'job-mailbox': ['Job mailbox', 'Employers answer to the email address on the CV. Connect that mailbox once, and their answers come to us by themselves. Until then we do not see them. We never need the password of the mailbox.'],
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
