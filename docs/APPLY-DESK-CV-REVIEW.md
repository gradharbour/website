# Review tailored CVs in Operations

The agent computer or scheduled runner needs the approved Apply Desk revision. The Worker already accepts CVs from the agent. Publishing the Worker does not update the Python runner or add dashboard controls for the tailoring checks.

1. In Operations, open **Customers** and select the customer. In **Plan & access**, check that **Application support** is active for that customer. Check that Application Support is on (Operations shows it on the customer's card).
2. On the team computer, run `python tailor.py prep <client-id> <job-id>` from `apply-desk/`. Give the writer the generated `brief.md` and the writing instructions. The brief includes the selected projects and extra items, confirmed facts and a sanitized advert. Keep the raw profile, answers, and record out of the model input.
3. Save the draft as `resume.md` in the job folder and run `python tailor.py build <client-id> <job-id>`. If the guard reports unsupported facts, correct them against the confirmed record and rebuild. Review the rendered PDF and existing scores. A failing draft stays with the agent for correction or human review.
4. After release approval and a successful build, run the usual agent sync for that customer. The first rollout should use a fictional customer in a local or isolated test environment. Keep real submissions disabled.
5. In **Customers → [customer] → Resume & CVs**, open the tailored CV and its score. The project shortlist and failed fact-check details are available on the agent runner. A synced CV follows the existing approval process for that version.

Owners manage agent access under **Operations → Team → Apply Desk agents**. Keep the agent credential on the runner. See [agent link](AGENT-LINK.md) and [the Apply Desk playbook](../apply-desk/CLAUDE.md).

The pilot produced CVs for evaluation, with 0 of 15 builds passing the existing quality gate in both Apply Desk runs. Check a representative fictional case that can pass the existing gate before upgrading the live runner. The fact guard is rule-based and does not replace checking the CV against the customer record.
