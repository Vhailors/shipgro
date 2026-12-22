# ADR 0012: Write a change's failure report before its approval

- Status: accepted
- Date: 2026-12-22
- Amended: 2026-12-22, stop signals in Tend

## Context

A reviewer and a tester judge the change in front of them. Neither asks what will have gone wrong once it has been live for a while, and the person at the gate sees two passes and no list of what nobody tried. An agent asked to imagine failures will find some, and it may invent ones that cannot happen, so its word alone must not stop a change.

## Decision

- A run has a fifth role, the forecaster, between the passed verdicts and the gate, or the removal test of a change on loan. It gets one agent turn: the change applied in the working directory, the first 40,000 characters of its diff, and a date one year ahead. It answers with at most three failures, each with the state that triggers it, what an owner would see after release, and a shell script, or none where the sandbox cannot reproduce the failure. It runs the tester's agent unless the run names another.
- The scripts run in a sandbox of the same limits under ADR 0001, but with no agent mounted, no credential and no reachable host. Each starts on a fresh copy of the project, with the sandbox restarted in between, and is stopped after 60 seconds. The step's containment receipt names no agent.
- A script answers through its exit status: 10 when the failure happened, 0 when it did not, 3 when the state could not be set up. Any other end counts as not tested. A script that reports its failure runs once more on the project without the change. Only a failure that happens with the change and not without it counts as true.
- A failure that came true sends the work back to the builder through a retry edge with a bound of two, as a failed verdict does (ADR 0008). The builder gets the script and its output. The repaired change goes through the reviewer, the tester and the same scripts; the report is not written again. When the repairs are used up the run ends failed and does not reach its gate.
- Everything else leaves the gate open: an agent that failed or answered with something other than a report, a script the runner could not run, a failure the sandbox cannot reproduce. The report says which of these it was.
- The room lists each waiting run with its report and the approval's two buttons. A run that a predicted failure stopped is listed too, without buttons, until the change has a newer run. The timeline keeps the report, each round's results and the SHA-256 of the diff they were read from.
- The turn is meant to cost about 0.25 US dollars, which is 30,000 tokens read and 6,000 written on Claude Opus 5.6. The prompt limits what it reads, and Claude Code is told to stop at 0.50, since a turn stopped at its budget leaves no report. Codex has no such option, so only the prompt and the step's time limit hold it.
- What could not be tested is watched after the release. When Tend confirms a release on the live URL (ADR 0003), the worker schedules one nightly check for each untested failure of the change's report, in the transaction that records the observation. A preview observation schedules none, because its signals come from real use. If the scheduling fails, the error is reported and the observation still stands: a healthy release must not end as an incident over its report.
- The pull request ShipGro opened names the change and the SHA-256 of the diff that shipped, and the report is read from the approved run that saved that diff. A release from another pull request uses the change its owner linked at the promotion, and that change's newest approved run. Without either there is no check.
- The check carries the failure, its trigger and its stop signal: what the report says an owner would see. Such a signal needs real traffic, real data or an outside service, and Tend reads none of them, so the check asks a person instead of claiming a reading. It comes due at 02:00 UTC and waits; an owner or operator answers not seen, and it asks again the next night, or seen, and it asks no more. The room shows since when an unanswered check waits and never counts it as passed.
- A stop signal that was seen goes on Tend's timeline with who saw it. It opens no incident: a rollback returns to the last release that was healthy on the preview, which may be this same release. What to do about it stays the owner's decision.
- One report is watched once. Releasing its change again adds no second check and brings back none that was cancelled.

## Consequences

The person at the gate sees what was predicted and what the sandbox made of it, and a wrong guess costs a turn and never blocks. A script written by the agent can still be a poor test: it can miss a failure it names, or cause one by a state no user reaches, and the comparison without the change catches only failures that were there before. The builder then spends a repair on it, and the script and its output are in the timeline for whoever wants to judge it.

Each change takes one more agent turn and up to two short sandboxes a round. A run that was already waiting at its gate has no report. A runner from before this decision refuses the new job, so its runs reach the gate with a report marked as missing. Ship it still takes any saved diff, approved run or not (ADR 0007).

A stop signal is watched only as well as someone answers, and nobody is notified: the check waits in the Tend lane. It has no end of its own, since its time limit is only in the report's words, so each change with an untested failure adds a check until someone cancels it. A project without a live release URL gets none. A version from before stop signals cannot read a project's scheduled checks while one of them is a stop signal; cancel those checks before going back to it.
