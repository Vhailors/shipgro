import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sample as t } from "../../sample";
import { cookies } from "next/headers";
import {
  Command,
  EngineRun,
  Id,
  ProjectChange,
  RoomAction,
  RoomSnapshot,
  Stage,
  TerminalOp,
  TerminalView,
  Role, RunnerRoster, ShipPull, TendMonitor, type FailureReport } from "@loop/contracts";
import { stripVTControlCharacters } from "node:util";
import { randomUUID } from "node:crypto";
import { BriefGuidance, ReleaseEvidence } from "./ReleaseEvidence";
import type { Tend } from "../../../../../packages/tend/src/decisions";
import type { Campaign } from "../../../../../packages/grow/src/campaigns";
import { reviewHead } from "../../../../../packages/integrations/src/github";
import type { CSSProperties, ReactNode } from "react";
import Split, { WorldName } from "../../worlds/Split";
import { Reveal } from "../../worlds/Reveal";
import { Brand, displayName } from "../../worlds/Brand";
import { Facts, publisher } from "../../facts";
import { pageMetadata } from "../../site";
import { SiteNav } from "../../worlds/SiteHeader";
import { SiteFooter } from "../../worlds/SiteFooter";

export const dynamic = "force-dynamic";
const samplePath = `/projects/${t.projectId}` as const;
const samplePage = {
  title: `Example task 015 · ${displayName()}`,
  description: "An example of the next task ShipGro proposes after a release: the healthy release behind it, the visitors who stopped, and why it is worth a look.",
};
// Rooms are private and the sample task repeats the home page, so neither is ever listed.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return {
    ...(id === t.projectId ? pageMetadata(samplePath, samplePage.title, samplePage.description) : {}),
    robots: { index: false, follow: false },
  };
}

function releaseAnchor(release: string) {
  return 'release-' + release.replaceAll(/[^a-zA-Z0-9-]/g, '-');
}

// Module-level, so the room's server action can use them: a function it captured from the page would not be sent
// with its form, and the form would post without its action.
function pendingName(held: string[], stage: string, action: string) {
  return held.find((entry) => entry.startsWith(stage + "." + action + "."))?.split(".")[2];
}
/** A pending Done's kept reason, or undefined when the cookie is missing or not one the room wrote. */
function keptReason(value?: string) {
  try {
    const [actor, save, note] = JSON.parse(value ?? "");
    return [actor, save, note].every((v) => typeof v === "string") ? { actor, save, note } : undefined;
  } catch {
    return undefined;
  }
}
function pendingQuery(entries: string[]) {
  return entries.map((entry) => "&pending=" + entry).join("");
}
export default async function Project({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tenant?: string; notice?: string; pane?: string | string[]; dock?: string; pending?: string | string[] }>;
}) {
  const { id } = await params;
  if (id === t.projectId)
    return (
      <>
      <Facts of={(site) => ({ "@type": "WebPage", name: samplePage.title, description: samplePage.description, url: site + samplePath, inLanguage: "en", isPartOf: { "@id": `${site}/#website` }, publisher })} />
      <main className="task-page" id={t.proposedTask.id}>
        <Split label="The next task in Build, with its reasons from Tend and Grow">
          <div className="row3 abar">
            <div className="cell w-build">
              <Brand />
              <SiteNav />
              <span className="sample-label">Example · Sample data</span>
            </div>
            <div className="cell w-tend">
              <span className="crumb">Sample project / {t.change.title}</span>
              <span className="sample-label">Example · Sample data</span>
            </div>
            <div className="cell w-grow">
              <span className="sample-label">Example · Sample data</span>
            </div>
          </div>
          <div className="row3 amain">
            <div className="cell w-build">
              <small className="wl">
                <svg className="cartridge" viewBox="-42 -24 84 52" aria-hidden="true" focusable="false">
                  <path d="M-39-19H31L41-9V19L35 25H-39Z" fill="#ff3fb4" stroke="#10101d" strokeWidth="3" />
                  <path d="M-39-20H29L38-11V18H-39Z" fill="#2ff3ff" stroke="#10101d" strokeWidth="3" />
                  <path d="M-32-12V10M-27-12V10M28-6V10" stroke="#10101d" strokeWidth="2.5" />
                  <text x="0" y="9" textAnchor="middle" fontSize="30" fill="#0b0b16">015</text>
                </svg>
                Build / Task 015
              </small>
              <h1 className="h tx">{t.proposedTask.title}</h1>
              <p className="observation">{t.observation.title} We don’t know why.</p>
              <p className="lead">{t.proposedTask.detail}</p>
              <p className="proposal-status">{t.proposedTask.artifact} / Example</p>
              <a className="btn" href="/">
                Back to the change
              </a>
            </div>
            <div className="cell w-tend">
              <small className="wl">SHIPPED IN / {t.tend.id}</small>
              <h2 className="h h3">{t.tend.title}</h2>
              <p>{t.tend.detail}</p>
              <p className="tag ok">
                <i className="dot" />
                {t.tend.artifact.replace(/\s+/g, " ")}
              </p>
              <dl className="task-facts">
                {["Unit", "Preview", "Signup"].map((check) => (
                  <div key={check}>
                    <dt>{check}</dt>
                    <dd><span aria-hidden="true">✓</span> Passed</dd>
                  </div>
                ))}
              </dl>
            </div>
            <section className="cell w-grow">
              <small className="wl">WHY THIS TASK / {t.observation.id}</small>
              <h2 className="h h3">{t.observation.title}</h2>
              <p>{t.observation.detail}</p>
              <div className="task-sample">
                <p className="wl">Original 7-day sample</p>
                <div className="marks" role="img" aria-label="42 circles for completed signups and 18 squares for stops at verification">
                  {Array.from({ length: 60 }, (_, i) => (
                    <i key={i} aria-hidden="true" className={i < 42 ? "finished" : "stopped"} style={{ "--i": i } as CSSProperties} />
                  ))}
                </div>
                <p className="task-totals"><span><b>42</b> finished signup</span> <span><b>18</b> stopped here</span></p>
              </div>
              <small className="wl">SYNTHETIC EVIDENCE · {t.change.title}</small>
            </section>
          </div>
        </Split>
      </main>
      <SiteFooter />
      </>
    );
  const { tenant, notice, pane, dock, pending: pendingParam } = await searchParams;
  // A Save work or implement Done whose outcome was unknown or still pending stays in the address as
  // stage.action.name until that same action is answered as done, so trying it again settles that save instead of
  // storing the work twice, and other room actions in between keep it.
  const held = [pendingParam ?? []].flat().filter((entry) => {
    const [stage, action, name] = entry.split(".");
    return Stage.safeParse(stage).success && (action === "save" || (action === "done" && stage === "implement")) && Id.safeParse(name).success;
  });
  const pendingSave = (stage: string, action: string) => pendingName(held, stage, action);
  // Names this page's fresh Save work and Done attempts.
  const saveName = randomUUID();
  if (!Id.safeParse(id).success || !tenant || !Id.safeParse(tenant).success)
    notFound();
  const path = `/projects/${id}`,
    bare = `${path}?tenant=${tenant}${dock === 'custom' ? '&dock=custom' + (Array.isArray(pane)?pane:pane?[pane]:[]).filter(v=>Stage.safeParse(v).success).slice(0,4).map(v=>'&pane='+encodeURIComponent(v)).join('') : ''}`,
    back = bare + pendingQuery(held),
    // A pending Done's decision reason stays in a cookie for this project, never in the address, so it is kept out of
    // browser history and request logs. It names the person who wrote it and that Done's save, and is offered only
    // to that person on that Done's own retry.
    reasonCookie = `done_reason_${tenant}`;
  const pendingDone = pendingSave("implement", "done");
  if (!process.env.ROOM_API)
    return (
      <Unavailable>The private project gateway is not configured.</Unavailable>
    );
  const response = await gateway(tenant, id, "room");
  if (response.status === 404) notFound();
  if (!response.ok)
    return (
      <Unavailable>
        {response.status === 401
          ? "Sign in to the project gateway."
          : "The project gateway did not return this room."}
      </Unavailable>
    );
  const data = await response.json(),
    room = RoomSnapshot.parse(data.room),
    role = Role.parse(data.role),
    operator = role === "owner" || role === "operator",
    me = String(data.actor);
  const kept = keptReason((await cookies()).get(reasonCookie)?.value);
  const pendingReason = operator && kept?.actor === me && kept.save === pendingDone ? kept.note : "";
  const [changesResponse, tend, growResponse, shipResponse, monitorsResponse, engineResponse] = await Promise.all([
    gateway(tenant, id, "changes"),
    readTend(tenant, id),
    gateway(tenant, id, "grow"),
    gateway(tenant, id, "ship"),
    gateway(tenant, id, "monitors"),
    gateway(tenant, id, "engine"),
  ]);
  // The engine answers only for the project its runner is paired with.
  const gates = engineResponse.ok
    ? EngineRun.array().parse(await engineResponse.json()).filter((r) => r.status === "waiting" || r.report?.scenarios.some((s) => s.state === "happened"))
    : undefined;
  const monitors = monitorsResponse.ok ? TendMonitor.array().parse(await monitorsResponse.json()) : undefined;
  const pulls = new Map((shipResponse.ok ? ShipPull.array().parse(await shipResponse.json()) : []).map((p) => [p.change, p]));
  const changes = changesResponse.ok ? ProjectChange.array().parse(await changesResponse.json()) : [];
  const changesById = new Map(changes.map(change => [change.id, change]));
  const nextByProposal = new Map<string, ProjectChange>();
  const fixByIncident = new Map<string, ProjectChange>();
  for (const change of changes) {
    if (change.origin && "proposal" in change.origin) nextByProposal.set(change.origin.proposal, change);
    if (change.origin && "incident" in change.origin) fixByIncident.set(change.origin.incident, change);
  }
  const proposedFix = tend?.incident && tend.incidentId ? fixByIncident.get(tend.incidentId) : undefined;
  const commandId = randomUUID();
  async function createChange(form: FormData) {
    "use server";
    const proposal = form.get("proposal"),
      incident = form.get("incident");
    const command = Command.safeParse({
      type: "change.create",
      id: proposal ?? incident ?? commandId,
      title: form.get("title"),
      origin: proposal !== null ? { proposal }
        : incident !== null ? { incident, digest: form.get("digest"), sha: form.get("sha") }
        : undefined,
    });
    const target = Id.safeParse(proposal).success ? `#${proposal}` : incident !== null ? "#release" : "#changes";
    if (!command.success) redirect(back + "&notice=invalid" + target);
    const result = await gateway(tenant!, id, "commands", command.data);
    if (result.ok) revalidatePath(path);
    redirect(back + (result.ok ? "" : "&notice=" + result.status) + target);
  }
  async function releaseAction(form: FormData) {
    "use server";
    const op = String(form.get("op")),
      kind = String(form.get("kind"));
    const command =
      op === "connect"
        ? {
            op,
            installation: Number(form.get("installation")),
            repository: Number(form.get("repository")),
          }
        : op === "execute"
          ? { op, id: form.get("id") }
          : op === "target" || op === "untarget"
            ? { op: "target", url: op === "target" ? String(form.get("url") ?? "") : null }
          : {
              op,
              kind,
              version: Number(form.get("version")),
              change: String(form.get("change") ?? ""),
              template: String(form.get("template") ?? "signup"),
              projectChange: op === "approve" && kind === "promote"
                ? form.get("projectChange") || undefined
                : undefined,
              live: form.get("live") === "on" || undefined,
            };
    const result = await gateway(tenant!, id, "tend", command);
    if (result.ok) revalidatePath(path);
    redirect(back + (result.ok ? "" : "&notice=" + result.status) + "#release");
  }
  async function monitorAction(form: FormData) {
    "use server";
    const op = form.get("op"),
      kind = form.get("kind"),
      every = form.get("every");
    const command = op === "cancel"
      ? { op, id: form.get("id") }
      : op === "seen" || op === "not-seen"
      ? { op: "answer", id: form.get("id"), seen: op === "seen" }
      : {
          op,
          check: kind === "dependency" ? { kind, name: form.get("name"), installed: form.get("installed") } : { kind },
          every: every === "nightly" ? every : Number(every),
        };
    const result = await gateway(tenant!, id, "monitors", command);
    if (result.ok) revalidatePath(path);
    redirect(back + (result.ok ? "" : "&notice=" + (result.status === 409 ? "monitor-no-release" : result.status)) + "#scheduled-checks");
  }
  async function decideAction(form: FormData) {
    "use server";
    const result = await gateway(tenant!, id, "engine/" + Id.parse(form.get("run")), { decision: form.get("decision") });
    if (result.ok) revalidatePath(path);
    redirect(back + (result.ok ? "" : "&notice=" + (result.status === 409 ? "gate-moved" : result.status)) + "#approval");
  }
  async function shipAction(form: FormData) {
    "use server";
    const result = await gateway(tenant!, id, "ship", {
      change: form.get("change"),
      artifact: form.get("artifact"),
      sha256: form.get("sha256"),
    });
    if (result.ok) revalidatePath(path);
    const refusal = result.ok ? undefined : await result.json().then((r) => r.reason, () => undefined);
    const reason = refusal === "workflows" ? "ship-workflows" : refusal === "no-removal" ? "ship-no-removal" : ({ 412: "ship-unconfigured", 409: "ship-differs", 410: "ship-expired", 422: "ship-no-base", 425: "ship-pending", 502: "ship-failed" } as Record<number, string>)[result.status];
    redirect(back + (result.ok ? "" : "&notice=" + (reason ?? result.status)) + "#review");
  }
  const campaigns: Campaign[] = growResponse.ok
    ? await growResponse.json()
    : [];
  async function growthAction(f: FormData) {
    "use server";
    const op = String(f.get("op")),
      base = { op, id: f.get("campaign"), version: Number(f.get("version")) };
    let command: unknown = base;
    if (op === "draft") {
      const medium = f.get('media');
      const raw = String(f.get('search') ?? '').trim();
      let search: unknown;
      if (raw) { try { if (raw.length > 8192) throw Error(); search = JSON.parse(raw); } catch { redirect(back + '&notice=Invalid+search+export#grow'); } }
      command = {
        ...base,
        text: f.get('text'), search, storyboard: f.get('storyboard') || undefined,
        media: medium
          ? [
              {
                id: medium,
                rights: f.get("rights"),
                alt: f.get("alt"),
                caption: f.get("caption"),
              },
            ]
          : [],
      };
    }
    if (op === "approve")
      command = { ...base, when: f.get("when"), zone: f.get("zone"), previousWhen: f.get('previousWhen') ?? undefined };
    if (op === "insight") command = { ...base, note: f.get("note") };
    const result = await gateway(tenant!, id, "grow", command);
    if (result.ok) revalidatePath(path);
    if (op === "brief" && (result.status === 409 || result.status === 422)) {
      const reason = result.status === 409 ? "brief-conflict" : "brief-audit";
      redirect(back + "&notice=" + reason + "#brief-refusal");
    }
    redirect(back + (result.ok ? "" : "&notice=" + result.status) + "#grow");
  }
  const requested = Array.isArray(pane) ? pane : pane ? [pane] : [];
  const visible = new Set(room.tasks.filter(t => dock !== 'custom' || requested.includes(t.id)).slice(0,4).map(t=>t.id));
  const roster = RunnerRoster.nullable().parse(data.roster ?? null);
  const terminals = await Promise.all(
    room.tasks.map(async (task) => {
      if (!data.online || !visible.has(task.id)) return null;
      const res = await gateway(tenant, id, "terminals/" + task.id, {
        op: "attach",
      });
      return res.ok ? TerminalView.parse(await res.json()) : null;
    }),
  );
  const bound = room.change ? changesById.get(room.change) : undefined;
  // The newest three diffs show inline in review; each can be up to 1 MiB, so older ones stay as artifact links.
  const shownDiffs = new Map(
    await Promise.all(
      room.messages
        .filter((m) => m.diff && m.attachment && !m.cancelled)
        .slice(-3)
        .map(async (m) => {
          const res = await gateway(tenant, id, "artifacts/" + m.attachment);
          return [m.id, res.ok ? await res.text() : null] as const;
        }),
    ),
  );
  async function act(form: FormData) {
    "use server";
    const task = Stage.parse(form.get("task")),
      action = String(form.get("action")),
      leaseName = `writer_${tenant}_${task}`,
      jar = await cookies();
    let value: unknown;
    let route = "room";
    if (action === "assign")
      value = { type: action, task, recipient: form.get("recipient") };
    else if (action === "cancel")
      value = { type: action, id: form.get("parent") };
    else if (action === "bind")
      value = { type: action, change: form.get("change") };
    else if (action === "message")
      value = {
        type: action,
        task,
        recipient: form.get("recipient"),
        text: form.get("text"),
        parent: form.get("parent") || undefined,
        attachment: form.get("attachment") || undefined,
        budget: Number(form.get("budget")),
      };
    else if (["working", "paused", "done", "rejected"].includes(action))
      value = {
        type: "transition",
        task,
        state: action,
        note: form.get("note"),
      };
    else {
      route = "terminals/" + task;
      value =
        action === "input"
          ? {
              op: action,
              data: String(form.get("input")) + "\r",
              lease: jar.get(leaseName)?.value,
            }
          : action === "interrupt"
            ? { op: action, lease: jar.get(leaseName)?.value }
            : { op: action };
    }
    const parsed = (route === "room" ? RoomAction : TerminalOp).safeParse(
      value,
    );
    const saving = action === "save" || (action === "done" && task === "implement"),
      name = Id.safeParse(form.get("save")).data,
      note = String(form.get("note") ?? "");
    // Retry done without a reason, as when the browser lost the kept one, asks the room to replay that finish; the
    // room asks for the reason only if it holds no finish under that name.
    const replay = saving && action === "done" && !!name && name === pendingDone && !note.trim();
    if (!parsed.success && !replay) redirect(back + "&notice=invalid");
    // This save's entry is replaced while unsettled and only this attempt's entry is dropped once it is done.
    const after = (settled: boolean) => {
      const entry = task + "." + action + "." + name;
      return settled
        ? pendingQuery(held.filter((e) => e !== entry))
        : pendingQuery([...held.filter((e) => !e.startsWith(task + "." + action + ".")), entry]);
    };
    const keepReason = async (settled: boolean) => {
      if (action !== "done" || !saving || !name) return;
      if (settled) {
        if (keptReason(jar.get(reasonCookie)?.value)?.save === name) jar.delete({ name: reasonCookie, path });
        return;
      }
      // Kept under the person this request signs in as, read from the room now, not the one who opened the form:
      // the browser may have switched accounts since. The read is bounded so the save's own answer is not held up;
      // without its answer, or for a reason too long for a browser's cookie, a reason kept earlier stays as it is.
      const writer = replay
        ? undefined
        : await gateway(tenant!, id, "room", undefined, AbortSignal.timeout(2000))
            .then(async (r) => (r.ok ? String((await r.json()).actor) : undefined))
            .catch(() => undefined);
      const value = JSON.stringify([writer, name, note]);
      if (writer && encodeURIComponent(value).length <= 3800)
        jar.set(reasonCookie, value, {
          httpOnly: true,
          sameSite: "strict",
          secure: process.env.PUBLIC_ORIGIN?.startsWith("https:"),
          maxAge: 86400,
          path,
        });
    };
    // A save is answered within the API's own bounds (15 s to reach the runner, 45 s to store, 10 s for a finish's
    // write), so one still unanswered after SAVE_WAIT_MS has an unknown outcome.
    const res = await gateway(tenant!, id, route + (saving && name ? "?save=" + name : ""), replay ? value : parsed.data, saving && name ? AbortSignal.timeout(SAVE_WAIT_MS) : undefined).catch(async (e: unknown) => {
      // A save sent before the connection failed or the wait ran out may still be stored, so its outcome is unknown
      // and the retry keeps its name, as after a 504.
      if (saving && name) {
        await keepReason(false);
        redirect(bare + after(false) + "&notice=diff-uncertain#" + task);
      }
      throw e;
    });
    if (res.ok && ["lease", "takeover"].includes(action)) {
      const view = TerminalView.parse(await res.json());
      if (view.lease)
        jar.set(leaseName, view.lease, {
          httpOnly: true,
          sameSite: "strict",
          secure: process.env.PUBLIC_ORIGIN?.startsWith("https:"),
          maxAge: 60,
          path,
        });
    }
    // Finishing implement also answers 409 for its own refusals, such as an unfinished stage before it, so only
    // Save work reads 409 as a missing terminal.
    const reason =
      saving &&
      { 409: action === "save" && "diff-not-running", 428: "diff-unbound", 502: "diff-failed", 504: "diff-uncertain", 425: "diff-pending", 507: "diff-unprotected", 413: "diff-too-large", 422: replay ? "done-reason" : "diff-empty", 423: "diff-paused" }[res.status];
    // Any save not answered as done keeps its name, so trying again replays a result the API holds for it or, when
    // it holds none, saves under that same name.
    await keepReason(res.ok);
    redirect((saving && name ? bare + after(res.ok) : back) + (res.ok ? "" : "&notice=" + (reason || res.status)) + (saving ? "#" + task : ""));
  }
  const notices: Record<string, string> = {
    "brief-conflict": "Grow couldn’t create the brief. Refresh Tend and check the active release and campaign setup.",
    "brief-audit": "Grow’s separate page audit failed. Check the configured page and its release evidence. No brief was created.",
    "diff-too-large": "The diff is over 1 MiB, so nothing was stored. Remove large or generated files from the work area and save again.",
    "diff-empty": "The work area has no changes to save.",
    "diff-unbound": "Select a change in the brief stage, then save again.",
    "diff-paused": "Resume the terminal before saving its work.",
    "diff-not-running": "No terminal is running for this stage, so there is no work to save.",
    "diff-failed": "The runner could not save the work. Nothing was stored; try again.",
    "diff-uncertain": "The save did not finish in time, so it may or may not have been stored. Trying the same button again settles that save first, so the work is never stored twice.",
    "diff-unprotected": "The runner host's swap is not memory-backed or encrypted, so the runner does not unpack work there and nothing was stored. Ask the runner operator to configure protected swap.",
    "done-reason": "That done was not recorded, so it needs its decision reason. Enter it and press Retry done again.",
    "diff-pending": "A save of this stage is still being stored. Try again in a moment; a stored diff shows in the review thread.",
    "ship-unconfigured": "Draft pull requests need the project's GitHub App: set SHIP_APP_ID and SHIP_APP_KEY_FILE on the API beside the Tend repository settings.",
    "ship-differs": "Nothing was pushed: this diff's hash differs from the one approved for its change, or from the bytes stored for it.",
    "ship-expired": "The saved diff has expired, so nothing was pushed. Save the work again.",
    "ship-no-base": "This diff was saved without its starting commit, so it cannot ship. Save the work again.",
    "ship-no-removal": "This change is on loan, so it ships only as a diff whose removal passed the same checks. Run the change through the agent engine, then ship the diff that run saved.",
    "ship-workflows": "Nothing was pushed: this diff changes files under .github/workflows/, which GitHub refuses from a token limited to contents and pull requests. Save the work without those files and ship that diff.",
    "gate-moved": "That run no longer waits for approval, so nothing was decided. The gate below shows what waits now.",
    "monitor-no-release": "A scheduled check reads the active release. Promote a release in Tend first.",
    "ship-pending": "This change is being shipped now. Refresh in a moment to see its pull request.",
    "ship-failed": "GitHub did not accept the branch or the pull request. Nothing was merged; Ship it again retries the same branch.",
  };
  const briefRefusal = operator && (notice === "brief-conflict" || notice === "brief-audit")
    ? notices[notice] : undefined;
  return (
    <main className="room-page">
      <Split label="Project room: Build, Tend and Grow side by side" followWorldLinks>
        <Reveal />
        <div className="row3 abar">
          <div className="cell w-build">
            <Brand />
            <span className="crumb status">
              {role} · Runner {data.online ? "paired" : "offline"}
            </span>
            <a className="action" href={back}>
              Refresh and reattach
            </a>
          </div>
          <div className="cell w-tend">
            <nav aria-label="Channels" className="roster-nav">
              <a href="#brief">#build</a> · <a href="#check">#review</a>
            </nav>
          </div>
          <div className="cell w-grow">
            <span className="crumb">Release feedback</span>
          </div>
        </div>
        {notice && !briefRefusal && (
          <p role="alert" className="notice">
            {notices[notice] ??
              `Action not applied (${notice}). Check dependencies, evidence and your writer lease.`}
          </p>
        )}
        <div className="row3 amain">
          <div className="cell w-build">
            <div className="whead">
              <div>
                <small>BUILD / PRIVATE PROJECT</small>
                <h1 className="h">Project room</h1>
              </div>
              <WorldName world="build">
                <span className="wl">Build</span>
              </WorldName>
            </div>
            <section id="changes" className="panel">
              <h2>Changes</h2>
              {!changesResponse.ok ? <p>Changes unavailable.</p> : <>
                {operator && <form action={createChange}>
                  <label>Change title <input name="title" required maxLength={200} /></label>
                  <button>Create change</button>
                </form>}
                {changes.length ? <ul>
                  {changes.map(change => <li key={change.id} id={'change-' + change.id} data-selected={change.id === room.change ? "" : undefined}>
                    {change.title}{!change.delivered && ' · Awaiting delivery'}
                    {pulls.get(change.id)?.url && <> · <a href={pulls.get(change.id)!.url!}>Pull request #{pulls.get(change.id)!.number}</a> · {pulls.get(change.id)!.state}</>}
                    {change.origin && ("proposal" in change.origin
                      ? <> · <a href={'#' + change.origin.proposal}>Source proposal</a></>
                      : <> · <a href="#incident-timeline">Source incident</a> on {change.origin.sha}</>)}
                    {change.brief && <details><summary>Incident evidence</summary><pre>{change.brief}</pre></details>}
                  </li>)}
                </ul> : <p>No changes yet.</p>}
              </>}
            </section>
            {gates && <ApprovalGate runs={gates} changes={changesById} operator={operator} action={decideAction} />}
            <section className="panel"><h2>Terminal roster</h2><form method="get"><input type="hidden" name="tenant" value={tenant}/><input type="hidden" name="dock" value="custom"/>{held.map(entry=><input key={entry} type="hidden" name="pending" value={entry}/>)}<fieldset><legend>Select up to four task panes</legend>{room.tasks.map(t=><label key={t.id}><input type="checkbox" name="pane" value={t.id} defaultChecked={visible.has(t.id)}/>{t.id}</label>)}<button>Apply selection</button></fieldset></form><nav aria-label="Task terminal panes" className="roster-nav">{room.tasks.map(t => <a key={t.id} href={visible.has(t.id)?'#pane-'+t.id:'#'+t.id}>{t.id} </a>)}</nav><details open><summary>Adapter availability</summary>{roster ? <><ul>{Object.entries(roster).map(([name, status]) => <li key={name}>{name}: {status}</li>)}</ul><p>Supported means the runner qualified the agent in its sandbox: Codex for task terminals and engine steps, Claude Code and the scripted demo agent for engine steps. Detected means a host version probe succeeded, not that terminal controls work. HEI needs owner identification.</p></> : <p>No current capability report from this project’s runner.</p>}</details></section>
            <div className="tasks-grid" data-reveal="cards">
      {room.tasks.map((task, i) => {
              const term = terminals[i];
              return (
                <section key={task.id} id={task.id} className="panel">
                  <small>
                    0{i + 1} / #{i < 2 ? "build" : "review"}
                  </small>
                  <h2>{task.id}</h2>
                  <p>
                    {task.state} · Assigned to {task.assignee} · Requires{" "}
                    {task.depends.join(", ") || "no earlier task"}
                  </p>
                  {task.id === "brief" && (
                    <p>
                      {`Selected change: ${bound ? bound.title : room.change ? "a change you cannot list" : "none"}. A terminal keeps the change selected when it started, or when it first saved work.`}
                    </p>
                  )}
                  {task.id === "brief" && operator && changesResponse.ok && changes.length > 0 && (
                    <form action={act}>
                      <input type="hidden" name="task" value="brief" />
                      <label>
                        Change for new runs{" "}
                        <select name="change" required defaultValue={room.change ?? ""}>
                          <option value="" disabled>Choose a change</option>
                          {changes.map((change) => (
                            <option key={change.id} value={change.id}>{change.title}</option>
                          ))}
                        </select>
                      </label>
                      <button name="action" value="bind">Select change</button>
                    </form>
                  )}
                  {role !== "viewer" && (
                    <form action={act}>
                      <input type="hidden" name="task" value={task.id} />
                      {operator && (
                        <label>
                          Assignee{" "}
                          <input name="recipient" defaultValue={task.assignee} />
                          <button name="action" value="assign">
                            Redirect
                          </button>
                        </label>
                      )}
                      <input type="hidden" name="save" value={saveName} />
                      <label>
                        Decision reason <input name="note" />
                      </label>
                      {/* While a Done is pending, only its own Retry done finishes implement, so no second finish starts. */}
                      {["working", "paused", "done", "rejected"].filter((state) => !(state === "done" && task.id === "implement" && pendingDone)).map((state) => (
                        <button key={state} name="action" value={state}>
                          {state}
                        </button>
                      ))}
                    </form>
                  )}
                  {operator && task.id === "implement" && pendingDone && (
                    <form action={act}>
                      <input type="hidden" name="task" value="implement" />
                      <input type="hidden" name="save" value={pendingDone} />
                      <label>
                        Reason for the pending done <input name="note" defaultValue={pendingReason} />
                      </label>
                      <button name="action" value="done">Retry done</button>
                    </form>
                  )}
                  <h3>Task thread</h3>
                  {room.messages
                    .filter((m) => m.task === task.id)
                    .map((m) => (
                      <article key={m.id}>
                        <small>
                          {m.actorKind} {m.actor} to {m.recipient} ·{" "}
                          {m.cancelled ? "cancelled" : `${m.remaining} handoffs left`}
                        </small>
                        <p>{m.text}</p>
                        {m.evidence && (
                          <details>
                            <summary>{m.evidence.name}</summary>
                            <pre>{m.evidence.content}</pre>
                            <small>SHA-256 {m.evidence.sha256}</small>
                          </details>
                        )}
                        {m.diff && shownDiffs.get(m.id) != null && (
                          <details open className="diff" data-selected={m.diff.change === room.change ? "" : undefined}>
                            <summary>
                              {`Diff for ${changesById.get(m.diff.change)?.title ?? "the bound change"} · ${m.diff.bytes} bytes`}
                            </summary>
                            <pre className="term-out diff-out">{shownDiffs.get(m.id)}</pre>
                          </details>
                        )}
                        {m.diff?.sha256 && !m.cancelled && <ShipState diff={m.diff} attachment={m.attachment} pull={pulls.get(m.diff.change)} operator={operator} action={shipAction} />}
                        {m.attachment && !(m.diff && shownDiffs.get(m.id) != null) && (
                          <a
                            href={`/projects/${id}/attachments/${m.attachment}?tenant=${tenant}`}
                          >
                            Review attachment
                          </a>
                        )}
                        <small>
                          {" "}
                          Thread {m.id}
                          {m.parent && ` · Reply to ${m.parent}`}
                        </small>
                      </article>
                    ))}
                  {role !== "viewer" && (
                    <form action={act}>
                      <input type="hidden" name="task" value={task.id} />
                      <label>
                        Message <textarea name="text" />
                      </label>
                      <label>
                        Recipient <input name="recipient" defaultValue="human" />
                      </label>
                      <label>
                        Parent message ID <input name="parent" />
                      </label>
                      <label>
                        Evidence ID <input name="attachment" />
                      </label>
                      <label>
                        Handoff budget{" "}
                        <input
                          name="budget"
                          type="number"
                          min="0"
                          max="8"
                          defaultValue="2"
                        />
                      </label>
                      <button name="action" value="message">
                        Send task message
                      </button>
                      <button name="action" value="cancel">
                        Cancel thread
                      </button>
                    </form>
                  )}
                  {visible.has(task.id) && <><h3 id={'pane-'+task.id}>Terminal · {roster?.Codex === 'supported' ? 'Codex · ' : ''}{term?.state ?? "offline"}</h3>
                  {term?.run && <small>Run {term.run}</small>}
                  <pre
                className="term-out"
                    style={{
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                      maxHeight: "16rem",
                      overflow: "auto",
                    }}
                  >
                    {stripVTControlCharacters(term?.output ?? "").replace(
                      /[\u0000-\u0008\u000b-\u001f]/g,
                      "",
                    )}
                  </pre>
                  {operator && pendingSave(task.id, "save") && !(data.online && term?.run) && (
                    <form action={act}>
                      <input type="hidden" name="task" value={task.id} />
                      <input type="hidden" name="save" value={pendingSave(task.id, "save")} />
                      <button name="action" value="save">Retry save</button>
                    </form>
                  )}
                  {operator && data.online && (
                    <form action={act}>
                      <input type="hidden" name="task" value={task.id} />
                      <input type="hidden" name="save" value={pendingSave(task.id, "save") ?? saveName} />
                      {(term?.run
                        ? [
                            "lease",
                            "takeover",
                            term.state === "paused" ? "resume" : "pause",
                            "interrupt",
                            "save",
                          ]
                        : ["start"]
                      ).map((op) => (
                        <button key={op} name="action" value={op}>
                          {op === "save" ? "Save work" : op}
                        </button>
                      ))}
                      {term?.run && (
                        <label>
                          Terminal input <input name="input" />
                          <button name="action" value="input">
                            Send
                          </button>
                        </label>
                      )}
                    </form>
                  )}
                </>}
                </section>
              );
            })}
            </div>
          </div>
          <div className="cell w-tend">
            <div className="whead">
              <WorldName world="tend">
                <span className="h">Tend</span>
              </WorldName>
              <small>Release health · {role}</small>
            </div>
            <ReleaseEvidence snapshot={tend} changeTitle={tend?.active?.projectChange
              ? changesById.get(tend.active.projectChange)?.title : undefined} />
            {tend === null && role === "owner" && (
              <section className="panel">
                <h2>Repository setup</h2>
                <form action={releaseAction}>
                  <label>
                    Installation ID <input required name="installation" />
                  </label>
                  <label>
                    Repository ID <input required name="repository" />
                  </label>
                  <button name="op" value="connect">
                    Connect selected repository
                  </button>
                </form>
              </section>
            )}
            {tend && (
              <section className="panel">
                <h2>Release actions</h2>
                <details>
                  <summary>Repository sources · all commits</summary>
                  <ul>
                    {tend.sources.map((s) => (
                      <li key={s.key}>
                        {s.kind} · {s.key} · {s.title} {s.kind === 'change' && reviewHead(s, tend.sources)}
                        {s.kind === "gate"
                          ? s.passed
                            ? " · passed"
                            : " · blocked"
                          : ""}
                      </li>
                    ))}
                  </ul>
                </details>
                <div className="release-actions">
                  {operator && (
                    <>
                      {/* Refresh must never pair old selections with a newer approval version. */}
                      <form key={tend.version} action={releaseAction}>
                        <input type="hidden" name="version" value={tend.version} />
                        <label>
                          Action{" "}
                          <select name="kind">
                            <option>promote</option>
                            {tend.incident && <option>retry</option>}
                            {tend.incident && tend.good && <option>rollback</option>}
                          </select>
                        </label>
                        <label>
                          Change{" "}
                          <select name="change">
                            {tend.sources
                              .filter((s) => s.kind === "change")
                              .map((s) => (
                                <option key={s.key}>{s.key}</option>
                              ))}
                          </select>
                        </label>
                        {tend.target && (
                          <label>
                            <input type="checkbox" name="live" /> Observe on {tend.target.url} (promote
                            only)
                          </label>
                        )}
                        <label>
                          Shipgro change (promotion only){" "}
                          <select name="projectChange">
                            <option value="">No linked change</option>
                            {changes.map(change => change.delivered && (
                              <option key={change.id} value={change.id}>{change.title}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Preview template{" "}
                          <select name="template">
                            <option>signup</option>
                            <option>maintenance</option>
                          </select>
                        </label>
                        <button name="op" value="approve">
                          Approve exact release action
                        </button>
                        {tend.incident && !tend.acknowledged && (
                          <button name="op" value="ack">
                            Acknowledge incident
                          </button>
                        )}
                      </form>
                      {tend.incident && tend.incidentId && tend.active && (proposedFix ? (
                        <p>
                          Fix proposed: <a href={"#change-" + proposedFix.id}>{proposedFix.title}</a>. Start its engine
                          run and press Ship it in Build; Tend runs and deploys nothing.
                        </p>
                      ) : (
                        <form action={createChange}>
                          <input type="hidden" name="incident" value={tend.incidentId} />
                          <input type="hidden" name="digest" value={tend.active.digest} />
                          <input type="hidden" name="sha" value={tend.active.sha} />
                          <label>
                            Fix title{" "}
                            <input name="title" required maxLength={200}
                              defaultValue={`Fix incident on ${tend.active.change} at ${tend.active.sha.slice(0, 12)}`} />
                          </label>
                          <button>Propose a fix</button>
                        </form>
                      ))}
                      {tend.approval && (
                        <form key={tend.approval.id} action={releaseAction}>
                          <input type="hidden" name="id" value={tend.approval.id} />
                          <button name="op" value="execute">
                            Execute {tend.approval.action.kind} ·{" "}
                            {tend.approval.action.target
                              ? `observe live on ${tend.approval.action.target}`
                              : "local preview"}{" "}
                            · {tend.approval.action.release.digest}
                          </button>
                        </form>
                      )}
                    </>
                  )}
                  {role === "owner" && (
                    <form action={releaseAction}>
                      <fieldset>
                        <legend>Live release URL</legend>
                        {tend.target ? (
                          <p>
                            {tend.target.url}{" "}
                            <button name="op" value="untarget" formNoValidate>
                              Remove
                            </button>
                          </p>
                        ) : (
                          <p>
                            Tend checks a live promotion here for X-Release-Sha and never deploys.
                            The domain needs the DNS TXT record <code>_shipgro.&lt;domain&gt;</code>{" "}
                            set to <code>project={tenant}/{id}</code>.
                          </p>
                        )}
                        <label>
                          HTTPS URL{" "}
                          <input required type="url" name="url" placeholder="https://example.com/" />
                        </label>
                        <button name="op" value="target">
                          Set live release URL
                        </button>
                      </fieldset>
                    </form>
                  )}
                  {Array.from(new Set(tend.timeline.flatMap(e => e.release ? [e.release] : []))).map(release => <details key={release} id={releaseAnchor(release)}><summary>Release checks · {release}</summary><ul>{tend.timeline.filter(e => e.release === release).map((e,i) => <li key={i}>{e.at} · {e.message}</li>)}</ul></details>)}
                  <ScheduledChecks monitors={monitors} changes={changesById} operator={operator} action={monitorAction} active={tend.active} />
                  <h3 id="incident-timeline" tabIndex={-1}>Incident timeline</h3>
                  <ol>
                    {tend.timeline.map((e, i) => (
                      <li key={i}>
                        <time>{e.at}</time> · {e.actor} · {e.message}
                      </li>
                    ))}
                  </ol>
                </div>
              </section>
            )}
          </div>
          <div className="cell w-grow">
            <div className="whead">
              <WorldName world="grow">
                <span className="h">Grow</span>
              </WorldName>
            </div>
            <section id="grow" tabIndex={-1}>
              <small>GROW / RELEASE FEEDBACK</small>
              <h2>Campaign evidence</h2>
              {campaigns.some(c => c.approval) && <details open><summary>Editorial calendar · UTC</summary><ol>{campaigns.filter(c => c.approval).sort((a,b) => a.approval!.when.localeCompare(b.approval!.when)).map(c => <li key={c.id}><time>{c.approval!.when}</time> · {c.account} @ {c.destination} · <a href={'#campaign-'+c.id}>{c.brief}</a> · {c.state}</li>)}</ol></details>}
              {!growResponse.ok ? (
                <p>Campaign service unavailable.</p>
              ) : (
                !campaigns.length && (
                  <details open>
                    <summary>No live campaign evidence yet</summary>
                    <p>
                      Use a healthy release with its commit SHA in the page’s
                      X-Release-Sha header. Verify the page domain with a TXT record
                      at _shipgro containing project={tenant}/{id}.
                    </p>
                    <p>
                      The operator must bind this project, released page and locked
                      test account before scheduling. Creating a brief never sends a
                      post. The private Mastodon destination uses the{" "}
                      <a href="https://docs.joinmastodon.org/methods/statuses/#create">
                        documented statuses API
                      </a>
                      ; Postiz is a future alternative, not a connected destination.
                    </p>
                  </details>
                )
              )}
              {operator && (
                <form action={growthAction}>
                  {briefRefusal && <p id="brief-refusal" role="alert" tabIndex={-1}>{briefRefusal}</p>}
                  <BriefGuidance snapshot={tend} />
                  <button name="op" value="brief" aria-describedby="brief-guidance">
                    Audit released page and create brief
                  </button>
                </form>
              )}
              {campaigns.map((c) => {
                const d = c.drafts.at(-1)!;
                const next = c.proposal ? nextByProposal.get(c.proposal.id) : undefined;
                const original = changesById.get(c.change);
                const releaseLink = c.source ? '#' + releaseAnchor(c.source.digest + ' / ' + c.source.sha) : '#release';
                return (
                  <article key={c.id} id={'campaign-'+c.id} className="campaign" data-state={c.state}>
                    <h3>{c.audit.title ?? "Released page"}</h3>
                    <p>{c.brief}</p>
                    <details>
                      <summary>Release and audit evidence</summary>
                      <a href={c.audit.url}>{c.audit.url}</a>
                      <pre
                        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                      >
                        {JSON.stringify(c.audit, null, 2)}
                      </pre>
                      {original && <a href={'#change-' + original.id}>Original change: {original.title}</a>}
                      <p><a href={releaseLink}>Release {c.release}</a></p>
                    </details>
                    <p>
                      Draft {d.version} · <span className="campaign-state">{c.state}</span> · {c.destination} / {c.account}
                    </p>
                    <p>{d.text}</p>
                    {d.storyboard && <details><summary>Storyboard and local render</summary><p>{d.storyboard}</p><a download="storyboard.json" href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify({campaign:c.id,version:d.version,brief:c.brief.slice(0,500),scenes:d.storyboard.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,8).map(title=>({title:title.slice(0,80),caption:(d.media[0]?.caption || title).slice(0,160)}))}))}>Download editable storyboard</a><p>Review scene titles and captions, then run <code>node apps/worker/src/jobs.ts render-storyboard storyboard.json</code>. Inspect the resulting review.mp4 before attaching media. Rendering never schedules publication.</p></details>}
                    {d.search && <details><summary>Imported search analytics · weekly comparison</summary><table><thead><tr><th>Week (UTC)</th><th>Clicks</th><th>Impressions</th><th>Click rate</th></tr></thead><tbody>{[...d.search].sort((a,b) => a.week.localeCompare(b.week)).map(r => <tr key={r.week}><td>{r.week}</td><td>{r.clicks}</td><td>{r.impressions}</td><td>{r.impressions ? (100*r.clicks/r.impressions).toFixed(1)+'%' : 'Unavailable'}</td></tr>)}</tbody></table></details>}
                    {c.approval && (
                      <p>
                        Approved by {c.approval.reviewer} for{" "}
                        {new Date(c.approval.when).toLocaleString("en", {
                          timeZone: c.approval.zone,
                        })}{" "}
                        ({c.approval.zone})
                      </p>
                    )}
                    {c.deliveryFailure && <p className="delivery-stopped">Delivery stopped: {c.deliveryFailure}. No automatic retry.</p>}
                    {c.state === "reconciliation" && (
                      <p className="delivery-uncertain">
                        Delivery uncertain. Check the destination before taking
                        action. Automatic retry is disabled.
                      </p>
                    )}
                    {c.receipt && (
                      <a className="receipt" href={c.receipt.url}>Publication receipt · {c.receipt.at}</a>
                    )}
                    <p>
                      {c.visits ?? "No observations"} · consented visits within seven
                      days of publication
                    </p>
                    {/* A concurrent edit or reschedule invalidates the inputs for the version reviewed. */}
                    <form key={`${d.version}:${c.approval?.when ?? ""}`} action={growthAction}>
                      <input type="hidden" name="campaign" value={c.id} />
                      <input type="hidden" name="version" value={d.version} />
                      {operator && c.state === "draft" && (
                        <fieldset>
                          <legend>Edit draft</legend>
                          <label>Weekly search export for this page (JSON, Monday UTC)<textarea name="search" maxLength={8192} placeholder={'[{"week":"2026-01-05","clicks":8,"impressions":40}]'} /></label>
                          <label>Video storyboard<textarea name="storyboard" maxLength={500} defaultValue={d.storyboard} /></label>
                          <p>Render outside this workspace, then attach the existing channel media ID and caption for independent review.</p>
                          <textarea name="text" defaultValue={d.text} />
                          <label>
                            Existing Mastodon media ID{" "}
                            <input name="media" defaultValue={d.media[0]?.id} />
                          </label>
                          {(["rights", "alt", "caption"] as const).map((key) => (
                            <label key={key}>
                              {key}
                              <input name={key} defaultValue={d.media[0]?.[key]} />
                            </label>
                          ))}
                          <button name="op" value="draft">
                            Save new version
                          </button>
                        </fieldset>
                      )}
                      {(role === "owner" || role === "reviewer") &&
                        data.actor !== d.author &&
                        (c.state === 'draft' || c.state === 'scheduled') && (
                          <fieldset>
                            <legend>{c.approval ? 'Reschedule reviewed version' : 'Schedule reviewed version'}</legend>
                            {c.approval && <input type="hidden" name="previousWhen" value={c.approval.when} />}
                            <label>
                              Instant with UTC offset{" "}
                              <input
                                name="when"
                                placeholder="2030-01-15T10:00:00-05:00"
                              />
                            </label>
                            <label>
                              Display timezone{" "}
                              <input name="zone" defaultValue="UTC" />
                            </label>
                            <button name="op" value="approve">
                              Approve and schedule
                            </button>
                          </fieldset>
                        )}
                      {c.receipt && !c.proposal && operator && (
                        <label>
                          Manual insight <input name="note" />
                          {c.share && (
                            <small>
                              {" "}The public ship receipt shows this note as its next
                              task as soon as you save it.
                            </small>
                          )}
                          <button name="op" value="insight">
                            Propose backlog task
                          </button>
                        </label>
                      )}
                    </form>
                    {c.share && (
                      <p>
                        Public ship receipt · <a href={c.share.url}>{c.share.url}</a>
                      </p>
                    )}
                    {operator && c.state === "published" && c.receipt && (
                      <form action={growthAction}>
                        <input type="hidden" name="campaign" value={c.id} />
                        {c.share ? (
                          <button name="op" value="unshare">
                            Revoke ship receipt
                          </button>
                        ) : (
                          <fieldset>
                            <legend>Ship receipt</legend>
                            <p>
                              Publishing creates a page anyone with its link can open
                              without signing in. It shows the change title, commit,
                              check results, release digest, release health, the post
                              link, the visit count and the next task. The visit count
                              and next task keep updating while the page is up. The post
                              link can show the posting account. The page never shows who
                              published it, project IDs or other projects. Revoking takes
                              the page down.
                            </p>
                            <button name="op" value="share">
                              Publish ship receipt
                            </button>
                          </fieldset>
                        )}
                      </form>
                    )}
                    {!!c.shareLog?.length && (
                      <details>
                        <summary>Ship receipt log</summary>
                        <ul>
                          {c.shareLog.map((e, i) => (
                            <li key={i}>
                              {e.at} · {e.actor} · {e.action}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {c.proposal && (
                      <aside id={c.proposal.id}>
                        <h4>Proposed backlog task</h4>
                        <p>{c.proposal.note}</p>
                        <p>
                          <a href={c.proposal.evidence}>Publication evidence</a> ·{" "}
                          <a href={releaseLink}>Release checks</a>
                          {original && <> · <a href={'#change-' + original.id}>Original change: {original.title}</a></>}
                        </p>
                        {next ? <p>Started as change: <a href={'#change-' + next.id}>{next.title}</a></p>
                          : operator && changesResponse.ok && <form action={createChange}>
                            <input type="hidden" name="proposal" value={c.proposal.id} />
                            <label>Next change title <input name="title" required maxLength={200} defaultValue={c.proposal.note.slice(0, 200)} /></label>
                            <button>Start as next change</button>
                          </form>}
                      </aside>
                    )}
                  </article>
                );
              })}
            </section>
          </div>
        </div>
      </Split>
    </main>
  );
}
// ROOM_SAVE_WAIT_MS exists only for the end-to-end test, which holds a save's answer back on purpose.
const SAVE_WAIT_MS = Number(process.env.ROOM_SAVE_WAIT_MS ?? 75000);
// The API returns null for an unconnected repository. Keep failed reads distinct from that setup state.
async function readTend(tenant: string, id: string): Promise<Tend | null | undefined> {
  try {
    const response = await gateway(tenant, id, "tend");
    if (response.ok) return await response.json();
  } catch {
    return undefined;
  }
}

async function gateway(
  tenant: string,
  id: string,
  route: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const session = (await cookies()).get("session")?.value ?? "";
  return fetch(
    new URL(
      `/projects/${Id.parse(tenant)}/${Id.parse(id)}/${route}`,
      process.env.ROOM_API!,
    ),
    {
      method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { authorization: "Bearer " + session },
      cache: "no-store",
      redirect: "error",
      signal,
    },
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return (
    <main className="room-page w-build tex">
      <div className="solo">
        <Brand />
        <h1 className="h tx">Project room unavailable</h1>
        <p>{children}</p>
      </div>
    </main>
  );
}

function ago(at: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  return s < 120 ? `${s} s ago` : s < 7200 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}
function every(seconds: number) {
  return seconds === 86400 ? "nightly" : seconds % 60 ? `every ${seconds} s` : `every ${seconds / 60} min`;
}
function checkName(check: TendMonitor["check"]) {
  if (check.kind === "signal") return "Stop signal";
  return check.kind === "preview" ? `Preview page (${check.template})` : `Dependency ${check.name} ${check.installed}`;
}
function outcome({ result }: TendMonitor["results"][number]) {
  if (result.available === false) return { failed: true, text: "no answer" };
  if (result.kind === "signal") return { failed: !!result.seen, text: `${result.seen ? "stop signal seen" : "stop signal not seen"} · ${result.by}` };
  if (result.kind === "preview") return { failed: !result.healthy, text: `${result.healthy ? "healthy" : "unhealthy"} · HTTP ${result.status}` };
  return { failed: !!result.differs, text: result.differs ? `latest ${result.latest}, installed ${result.installed}` : `up to date · ${result.latest}` };
}
/**
 * Tend's scheduled checks, each with its next run and its last five results. A failed result is shown as evidence;
 * nothing in the room acts on it. A stop signal's check asks a person, so it says since when it has waited for one.
 */
function ScheduledChecks({ monitors, changes, operator, action, active }: { monitors?: TendMonitor[]; changes: Map<string, ProjectChange>; operator: boolean; action: (form: FormData) => Promise<void>; active?: Tend["active"] }) {
  const now = Date.now();
  return (
    <section id="scheduled-checks" tabIndex={-1} aria-labelledby="scheduled-checks-title">
      <h3 id="scheduled-checks-title">Scheduled checks</h3>
      {monitors === undefined ? <p>Scheduled checks are unavailable.</p> : !monitors.length && <p>No scheduled checks.</p>}
      {monitors?.map((m) => {
        const signal = m.check.kind === "signal" ? m.check : undefined,
          seen = m.results[0]?.result.seen,
          due = Date.parse(m.next) <= now;
        return <article key={m.id} className="monitor">
          <h4>{`${checkName(m.check)} · ${every(m.intervalSeconds)}`}</h4>
          {signal && (
            <>
              <p><strong>{signal.signal}</strong></p>
              <p>{`Predicted for ${changes.get(signal.change)?.title ?? "a change you cannot list"}, and not testable before its release: ${signal.failure}`}</p>
              <p>{`When: ${signal.trigger}`}</p>
            </>
          )}
          <p>
            <small>
              {`Release ${m.release.slice(0, 12)} · ${!signal ? "next run " : seen ? "seen, so nobody is asked again" : due ? "waiting for an answer since " : "asks a person next at "}`}
              {!(signal && seen) && <time dateTime={m.next}>{m.next}</time>}
            </small>
          </p>
          {m.results.length ? (
            <ol aria-label="Last results, newest first">
              {m.results.map((r) => {
                const o = outcome(r);
                return (
                  <li key={r.at} data-failed={o.failed || undefined}>
                    {`${o.failed ? "Failed" : "Passed"} · ${o.text} · `}<time dateTime={r.at}>{ago(r.at, now)}</time>
                  </li>
                );
              })}
            </ol>
          ) : <p>{signal ? "Nobody has answered yet." : "No result yet."}</p>}
          {m.results.some((r) => outcome(r).failed) && (
            <p><small>A failed check is evidence only: Tend promotes, rolls back and deploys nothing on its own.</small></p>
          )}
          {operator && (
            <form action={action}>
              <input type="hidden" name="id" value={m.id} />
              {signal && !seen && (
                <>
                  <button name="op" value="not-seen">Not seen</button>{" "}
                  <button name="op" value="seen">Stop signal seen</button>{" "}
                </>
              )}
              <button name="op" value="cancel">Cancel check</button>
            </form>
          )}
        </article>;
      })}
      {operator && monitors !== undefined && active && (
        <form action={action}>
          <fieldset>
            <legend>Schedule a check on {active.change} at {active.sha.slice(0, 12)}</legend>
            <label>
              Check{" "}
              <select name="kind">
                <option value="preview">Preview page</option>
                <option value="dependency">Dependency</option>
              </select>
            </label>
            <label>
              Package (dependency only) <input name="name" placeholder="next" />
            </label>
            <label>
              Installed version (dependency only) <input name="installed" placeholder="16.1.0" />
            </label>
            <label>
              Runs{" "}
              <select name="every">
                <option value="300">Every 5 minutes</option>
                <option value="nightly">Nightly, 02:00 UTC</option>
              </select>
            </label>
            <button name="op" value="schedule">Schedule check</button>
          </fieldset>
        </form>
      )}
    </section>
  );
}

function fared({ state, repaired }: FailureReport["scenarios"][number]) {
  if (state === "happened") return "Came true";
  if (state === "held") return repaired ? "Came true, now repaired" : "Did not come true";
  return repaired ? "Came true earlier, not testable now" : "Could not be tested";
}
/** What a change's incident report predicted and how each failure fared in the sandbox: true first, untested last. */
function IncidentReport({ report }: { report: FailureReport }) {
  if (report.missing !== null) return <p>{`No incident report was written: ${report.missing}`}</p>;
  const rank = (s: FailureReport["scenarios"][number]) => (s.state === "untested" ? 3 : s.state === "happened" ? 0 : s.repaired ? 1 : 2);
  return (
    <>
      <h4>{`Incident report, ${new Date(report.date!).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`}</h4>
      <p>An agent wrote this before approval, as if the change had shipped and failed a year on. A failure counts as true only when its script made it happen in the sandbox.</p>
      {report.scenarios.length ? (
        <ul>
          {report.scenarios.toSorted((a, b) => rank(a) - rank(b)).map((s) => (
            <li key={s.failure + s.trigger} data-state={s.state}>
              <span className="tag">{fared(s)}</span>
              <strong>{s.failure}</strong>
              <p>{`When: ${s.trigger}`}</p>
              {s.state === "untested" && <><p>{s.note}</p><p>{`Stop signal: ${s.signal}`}</p><p><small>Once Tend sees this change live, it asks every night whether anyone saw this.</small></p></>}
              {s.output && <details><summary>What its script printed</summary><pre>{s.output}</pre></details>}
            </li>
          ))}
        </ul>
      ) : <p>It names no failure that this change could cause.</p>}
    </>
  );
}
/** The engine runs that wait for a person, or that a predicted failure stopped, each with its report beside the decision. */
function ApprovalGate({ runs, changes, operator, action }: { runs: EngineRun[]; changes: Map<string, ProjectChange>; operator: boolean; action: (form: FormData) => Promise<void> }) {
  return (
    <section id="approval" tabIndex={-1} className="panel" aria-labelledby="approval-title">
      <h2 id="approval-title">Approval gate</h2>
      {!runs.length && <p>No change is waiting for approval.</p>}
      {runs.map((run) => (
        <article key={run.id} className="gate">
          <h3>{changes.get(run.change)?.title ?? "A change you cannot list"}</h3>
          <p>{run.status === "waiting" ? "The reviewer and tester passed this change. It waits for an owner or operator." : "Stopped before approval: a predicted failure came true and was not repaired."}</p>
          {run.report && <IncidentReport report={run.report} />}
          {operator && run.status === "waiting" && (
            <form action={action}>
              <input type="hidden" name="run" value={run.id} />
              <button name="decision" value="approve">Approve</button>
              <button name="decision" value="reject">Reject</button>
            </form>
          )}
        </article>
      ))}
    </section>
  );
}

/** Ship it beside a saved diff, or the draft pull request its change shipped as. */
function ShipState({ diff, attachment, pull, operator, action }: { diff: { change: string; sha256?: string; base?: string }; attachment?: string; pull?: ShipPull; operator: boolean; action: (form: FormData) => Promise<void> }) {
  if (pull && pull.sha256 !== diff.sha256) return <p><small>{`SHA-256 ${diff.sha256} · its change shipped from another diff`}</small></p>;
  if (pull?.url) return (
    <p className="ship">
      <a href={pull.url}>{`Pull request #${pull.number}`}</a>{` · ${pull.state} · head ${pull.head?.slice(0, 7)}`}{pull.checks && ` · ${pull.checks}`}
      <br /><small>{`SHA-256 ${diff.sha256}`}</small>
    </p>
  );
  return (
    <form action={action} className="ship">
      <small>{`SHA-256 ${diff.sha256}`}</small>
      <input type="hidden" name="change" value={diff.change} />
      <input type="hidden" name="artifact" value={attachment} />
      <input type="hidden" name="sha256" value={diff.sha256} />
      {operator && !diff.base && <small> This diff was saved without its starting commit, so it cannot ship. Save the work again.</small>}
      {operator && diff.base && <><button>{pull ? "Ship it again" : "Ship it"}</button><small> Opens a draft pull request with exactly this diff. ShipGro never merges it.</small></>}
    </form>
  );
}
