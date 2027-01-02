# Voice control of the ApplyJet app

Whoever sits at the app, or holds it on a phone, can speak instead of pressing and typing: pages, customers, CVs, goals, runs, every button by its name, and every text.
Press the microphone or the key V to switch it on and off, or hold V while you speak. "Help" shows what can be said, "numbers" puts a number on every button.

## What it does

| Said | What happens |
| --- | --- |
| "Rooms", "Open Maria", "Maria's LinkedIn" | Goes there, before the sentence is over |
| "Approve", "Not this one, wrong level", "Goal 8 for Maria", "Run now", "Pause" | Does it once the sentence is over, for the customer that was named or stands on the screen |
| "Put Stripe first", "Move Stripe up", "Move Stripe to the end" | Moves the card of that company within its room, as dragging does |
| "Format two", "Next format", "Approve it in format three" | Flips a CV that is open through the formats of its customer. What is shown is what Approve takes |
| "Press goals and rules", "Numbers", "Five" | Any button, by its name or its number. Also in a part that is folded away |
| "Set the pay to 45,000", "The subject is …", "Tick with the CV" | A field, by its name: words, a choice, a day, a number, a tick |
| "Replace cold calls with outbound calls", "Delete the last sentence", "The second sentence should say …", "Add SQL to the skills", "Add a comma after Dublin", "Move the last paragraph up", "Start with …" | Changes the text of the open window. What was changed is marked |
| "Dictate" … "Stop dictating" | Writes down what is said, with "comma", "full stop", "new line", "new paragraph" |
| "Make the first bullet stronger", "Delete the second bullet of Corner Books", "Move it up", "A line below this one" | One line of a CV. Bullets are counted from the top, or within the job that is named |
| "Undo", "Redo" | Step by step, up to 100 of them, as long as the window is open |
| "Make it shorter", "Mention my driving licence", "Translate it into German" | A wish in free words: an AI on a computer of the team writes it ([APPLYJET-APP.md](APPLYJET-APP.md#wishes)). The page shows what went and what came, and only a yes keeps it |
| "Save" | Presses the Save of the window. Nothing is saved before |
| "Gmail accounts", "What runs by itself", "Open the Gmail of Sean" | The windows of that name; a Gmail opens on the computer it is signed in on |
| "Computer, open Word", "Hey computer, …" | Goes to Freefall, the voice program for all windows of that computer, and its answer comes back. Only in the app on a computer, never from the website or a phone |
| "No" / "Cancel", "Never mind" | "No" answers a question. "Cancel" closes a window |

The words of a CV open with "Change the CV": line by line, with titles, employers and dates as the facts have them. A computer builds the new version and runs every check again.

## What wants a yes

- **What changes something for many**, and any button that is not only for looking: "Say yes."
- **What goes out or is gone for good** wants more than a yes, for a room says yes often: "yes, send it", "yes, delete it".
- **Switches that let the software do more by itself** (real forms, ChatGPT for a customer) go through their own question, and only for owners.
- **By hand, always:** Submit on the page of an employer, human checks, passwords and log-ins.

## Where the words are found

- **On the device**, once the language is loaded ("Load the language" in the window of the microphone). Then nothing that is said leaves it. The names of customers and employers are given to the browser beforehand, so it hears them better.
- **At the maker of the browser** only after somebody pressed "Go on without it". The window says that names of customers are part of it.
- The microphone goes off by itself: after a minute of silence with that service, after ten minutes on the device, and when nobody sees the page any more. Only `/staff/app` may use it (`server/security.mjs`).

## How a sentence is understood

No AI and no server: short patterns, far below a millisecond. The browser gives several ways in which a sentence may have been meant, and the first one that fits the page counts.

- `dist/staff-app-words.js`: orders and names. Names are found by likeness, also as they sound ("Shawn" for Seán). Two that fit are both named, and somebody chooses.
- `dist/staff-app-text.js`: `meant(said, world)` says what a sentence wants, `plan(order, fields, at, last)` what the text is afterwards. The very same words come first; what is only alike is asked ("Do you mean …?"), and so are two places. In a letter the greeting and the closing words are not counted as sentences.
- `dist/staff-app-voice.js`: the microphone, the line at the bottom, the numbers, and what each act does on the page. A field is written as if by hand, so the page keeps it as it keeps what is typed.
- `dist/staff-app-edit.js`: the words of a CV. A text field says by `data-kind` what it is for the AI, by `data-match` which role it belongs to, by `data-list="lines"` that every line is a thing of its own.

## The whole computer

`applyjet/gradharbour/whole.py` is the bridge to Freefall. At every start Freefall writes its address on this computer and a new key into `%USERPROFILE%\.config\freefall\say.json`; only an address at 127.0.0.1 is taken.
The page itself never sees either of them. What Freefall asks ("Delete report.txt?") is asked in the app, and "yes" or "no" goes back. Without Freefall the app says so.

The window has the same address at every start (`desk.py`, `same_door`), because a browser remembers for an address that somebody allowed the microphone.

## What nobody understands

A sentence that nothing here understands is not guessed: the page asks whether the AI shall work it out. The AI may only name acts of the page's own list (`ACTS`), and they wait for a yes.

## Checks

`server/check-app-voice.mjs` (orders) and `server/check-app-voice-texts.mjs` (texts) read the sentences without a browser and then speak into the app in a real Chrome, through a made-up ear (`scripts/app-ear.mjs`). No sound is recorded or sent.
`server/check-app-cv-words.mjs` changes a CV by hand, on a computer and a phone. `server/check-window-voice.mjs` speaks into the packed program of a computer, with a stand-in for Freefall and for the AI. `applyjet/tests/test_voice_program.py` tries the bridge and the address.
