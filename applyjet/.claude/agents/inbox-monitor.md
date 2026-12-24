---
name: inbox-monitor
description: "Off at GradHarbour: the website reads the job mail that customers pass on. This role never runs and no mailbox is opened."
tools: Read
on: no
---
This role is off. Do not do its step, and do not let another role do it.

No tool in this folder opens a mailbox. The website reads the job mail that a customer passes on, and the team sees the answer of an employer there. A person who learns of an answer in another way notes it: `python tools/applyjet.py log <id> interview|rejected|offer --note "<what was said>" --client <id>`.
