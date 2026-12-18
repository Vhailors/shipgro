import { ChangeTrace } from "../../../packages/contracts/src/index";

export const sample = ChangeTrace.parse({
  projectId: "00000000-0000-4000-a000-000000000001",
  environment: "sample",
  change: {
    id: "00000000-0000-4000-a000-000000000014",
    title: "Faster signup",
  },
  build: {
    id: "diff-014",
    title: "One less field.",
    detail:
      "Move the team name out of signup. Ask for it after the first visit.",
    artifact: "− require(teamName)\n+ deferUntilWelcome(teamName)",
  },
  tend: {
    id: "release-014",
    title: "A healthy release.",
    detail:
      "Release 014 includes the signup diff. All three sampled health checks passed.",
    artifact: "v0.14   ●  3/3 checks passed",
  },
  grow: {
    id: "clip-014",
    title: "Show the shorter flow.",
    detail:
      "An eight-second launch clip shows the new form and links viewers to signup.",
    artifact: "00:08   /   Launch clip",
  },
  observation: {
    id: "obs-014",
    title: "18 of 60 stopped at verification.",
    detail:
      "In the seven-day sample, 60 clip visitors reached email verification; 42 finished. The drop-off identifies a place to investigate, not its cause.",
    artifact: "30% drop-off",
  },
  proposedTask: {
    id: "task-015",
    title: "Investigate email verification",
    detail:
      "Check delivery time and watch five signup attempts before choosing a fix.",
    artifact: "Proposed · not started",
  },
});
export const taskPath = `/projects/${sample.projectId}#${sample.proposedTask.id}`;
