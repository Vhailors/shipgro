# ADR 0009: Keep a tested removal for a change on loan

- Status: accepted
- Date: 2026-12-21

## Context

A feature that misses its goal usually stays, because taking it out gets harder with every change merged after it. A revert commit is only known to work on the day of the merge. The engine (ADR 0008) can already build, repair and check a diff in a sandbox, so it can also keep the opposite diff working until the owner decides.

## Decision

- A change may be created on loan: one measure, one target number, one due date and what the owner is asked to do when the change misses it, return it or extend it. The loan is part of the change's append-only record, so it cannot be edited later. A due date in the past is refused.
- The engine run of a change on loan has one more step between the verdicts and the approval gate. The tester runs in a sandbox of its own on the project with the change taken out again, and the run reaches its gate only if that passes too. Ship it takes a change on loan only as the exact diff whose removal passed; any other diff is refused before anything reaches GitHub.
- Tend's webhook records the commit a pull request merged as. When the paired runner's repository is at a commit that contains it, the engine tests the removal there, and again at every later commit the runner moves to. If several merges arrive between two tests, the newest commit stands for them all. One removal run is started at a time, so removals leave slots for the runs that build changes.
- The runner fits a removal by merging trees with `git merge-tree`, not by applying a patch. A patch fails once a neighbouring line has moved or a file is already gone; a merge keeps later work and marks only real overlaps. This needs Git 2.45 or later on the runner. The runner only runs Git on its host; the project's checks run in the sandbox.
- When the merged removal has no conflicts and the tester passes it, the run ends. Otherwise the builder gets the files with the conflicts marked, reworks the removal at most twice, and the reviewer and the tester check each rework. A removal that passes becomes the starting point of the next test. When nothing of the change is left at a commit, its testing stops.
- Every test is one row in `change_removals`, append-only like the timeline: the commit, the result, the removal's SHA-256 and how often it was reworked. `GET /projects/<tenant>/<project>/loans` lists each loan with its tests. The removal is stored as an artifact until 30 days after the due date. The first failure after a pass is posted to the room's review thread, at the merge that caused it. Other handoffs of a removal run stay in its own timeline, because the room's thread is bounded.
- Nothing is removed by any of this. A passed test is a diff that someone could approve, and no run applies or ships it.

## Consequences

The owner of a change on loan learns that it can no longer be returned at the merge that broke it, not on the due date. The cost is one tester step for each change on loan at every commit the runner moves to, and up to two reworks when a later change touched the same lines.

A removal is only as well tested as the project's own checks. It takes out code, not data: a change that altered stored data is not undone by it, and nothing marks such a change yet. The runner does not fetch merges itself, so its operator has to keep the clone up to date. The due date is recorded but nothing reads the measure, reminds the owner or returns the change yet.
