import { z } from "zod";
import { MAX_SCENARIOS, MAX_SCRIPT, type FailureReport, type Scenario, type ScenarioResult, type StepResult } from "../../contracts/src/index.ts";
import type { RunEvent } from "./store.ts";

/** The exit status by which a scenario's script says that its failure happened. */
export const HAPPENED = 10;
/**
 * US dollars at which the forecaster's turn is stopped. A report of 30,000 tokens read and 6,000 written costs about 0.25
 * on Claude Opus 5.6; a turn stopped at its budget leaves no report, so the stop sits at twice that.
 */
export const REPORT_BUDGET = 0.5;
/** The part of a diff the prompt carries, about 13,000 tokens; the working directory holds the rest. */
const PROMPT_DIFF = 40000;
/** Postgres refuses a NUL or half a surrogate pair in JSON, which would fail the run over its report's wording. */
export const storable = (text: string, max: number) => text.replaceAll("\0", "").slice(0, max).toWellFormed();
const text = (max: number) => z.string().trim().min(1).transform((v) => storable(v, max));
const Draft = z.object({
  scenarios: z.array(
    // A script that is missing or too long leaves its scenario untested; it never costs the whole report.
    z.object({ failure: text(300), trigger: text(500), signal: text(300), script: z.string().trim().min(1).max(MAX_SCRIPT).refine((v) => storable(v, MAX_SCRIPT) === v).nullable().catch(null) }),
  ),
});
export function reportDate(from: Date) {
  const date = new Date(from);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}
/** What the forecaster reads after its role's work. The work area has no Git folder, so the diff has to come along. */
export function reportRequest(date: string, diff: Buffer) {
  const whole = diff.toString("utf8");
  return `Report date: ${date}\nDiff:\n${whole.slice(0, PROMPT_DIFF)}${whole.length > PROMPT_DIFF ? "\n[The diff goes on; read the rest in the working directory.]" : ""}\n`;
}
/** The scenarios in an agent's reply, or undefined when it is not a report. */
export function parseReport(reply: string): Scenario[] | undefined {
  try {
    return Draft.parse(JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1))).scenarios.slice(0, MAX_SCENARIOS);
  } catch {
    return undefined;
  }
}
type Ran = NonNullable<StepResult["scripts"]>[number];
/**
 * How one scenario fared, read from exit statuses alone, so an agent's words never block a change. control is the same
 * script on the project without the change: a failure that happens there too is not the change's doing.
 */
export function judge(script: string | null, ran: Ran | undefined, control: Ran | undefined): ScenarioResult {
  const untested = (note: string): ScenarioResult => ({ state: "untested", note, output: ran?.output ?? "" });
  if (!script) return untested("The sandbox cannot reproduce this one.");
  if (!ran) return untested("The sandbox could not run its script.");
  if (ran.status === 0) return { state: "held", note: null, output: ran.output };
  // A shell's own statuses for a command it could not find or start.
  if (ran.status !== null && ran.status >= 125 && ran.status <= 127) return untested("The sandbox could not run its script.");
  if (ran.status !== HAPPENED)
    return untested(
      ran.status === null || ran.status === 137 ? "Its script was stopped before it finished."
      : ran.status === 3 ? "Its script could not set the state up."
      : `Its script ended with status ${ran.status}, which says neither way.`,
    );
  if (!control) return untested("The failure happened, but the project without the change could not be tried for comparison.");
  if (control.status === HAPPENED) return untested("Its script reports the failure without the change too, so it says nothing about the change.");
  return { state: "happened", note: null, output: ran.output };
}
/** What the builder is told about one failure that happened. */
export function evidence(scenario: Scenario, result: ScenarioResult) {
  return `Failure: ${scenario.failure}\nState that triggers it: ${scenario.trigger}\nScript that showed it, by exiting with ${HAPPENED}:\n${scenario.script}\nIts output:\n${result.output}`;
}
/** A run's report as its events tell it: the one the forecaster wrote, with each scenario's newest result. */
export function failureReport(events: Pick<RunEvent, "type" | "data">[]): FailureReport | undefined {
  const report = events.find((e) => e.type === "report.written" || e.type === "report.missing");
  if (!report) return undefined;
  if (report.type === "report.missing") return { date: null, missing: String(report.data.reason), scenarios: [] };
  const rounds = events.filter((e) => e.type === "report.run").map((e) => e.data.results as ScenarioResult[]);
  return {
    date: String(report.data.date),
    missing: null,
    scenarios: (report.data.scenarios as Scenario[]).map(({ failure, trigger, signal, script }, i) => {
      const result = rounds.at(-1)?.[i] ?? judge(script, undefined, undefined);
      return { failure, trigger, signal, ...result, repaired: result.state !== "happened" && rounds.some((r) => r[i]?.state === "happened") };
    }),
  };
}
