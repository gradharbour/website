---
name: apply-assistant
description: "Off at GradHarbour: a named person of the team fills in and sends every application. This role never runs."
tools: Read
on: no
---
This role is off. Do not do its step, and do not let another role do it.

A job that has passed every gate is handed over: `python tools/applyjet.py set <id> "handoff=READY_TO_SUBMIT: prepare mode, <portal and answers>" --client <id>`. A named person of the team opens the form, fills it in, ticks what has to be ticked and sends it.
