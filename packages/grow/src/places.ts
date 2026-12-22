import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { escape } from "./receipts.ts";

const placeDays = 30;
// Anyone who can load the site can press Hold my place, so one step cannot fill the database.
const maxPlaces = 1000;

export type Step = { key: string; title: string; url: string; fix: string | null };
export type Place = { title: string; url: string; heldAt: Date; until: Date; openedAt: Date | null };

export async function placeSchema(db: postgres.Sql) {
  await db.begin(async (sql) => {
    await sql`select pg_advisory_xact_lock(67504129)`;
    // Applying it again raises an "already exists, skipping" notice per statement, which the client would print.
    await sql`set local client_min_messages = warning`;
    await sql`create table if not exists held_steps(key text primary key,tenant uuid not null,project uuid not null,title text not null,url text not null,fix uuid,unique(tenant,project,url),foreign key(tenant,project) references projects(tenant_id,id) on delete cascade,foreign key(tenant,project,fix) references changes(tenant_id,project_id,id))`;
    await sql`create table if not exists held_places(token text primary key,step text not null references held_steps on delete cascade,held_at timestamptz not null default now(),until timestamptz not null,opened_at timestamptz)`;
    await sql`create index if not exists held_places_step on held_places(step)`;
  });
}

/** Adds the step at this address, or renames the one already there; its key stays, because the site's page holds it. */
export async function saveStep(sql: postgres.Sql, scope: { tenant: string; project: string }, title: string, url: string) {
  const key = randomBytes(24).toString("base64url");
  const [step] = await sql<Step[]>`insert into held_steps values(${key},${scope.tenant},${scope.project},${title},${url})
    on conflict(tenant,project,url) do update set title=excluded.title returning key,title,url,fix`;
  return step!;
}
export async function listSteps(sql: postgres.Sql, scope: { tenant: string; project: string }) {
  return [...(await sql<Step[]>`select key,title,url,fix from held_steps where tenant=${scope.tenant} and project=${scope.project} order by title,url`)];
}
/** Names the change that fixes a step. Undefined when the project has no such step. */
export async function nameFix(sql: postgres.TransactionSql, scope: { tenant: string; project: string }, key: string, change: string) {
  const [step] = await sql<Step[]>`update held_steps set fix=${change} where key=${key} and tenant=${scope.tenant} and project=${scope.project} returning key,title,url,fix`;
  return step;
}
/**
 * Opens the places waiting for this change, which Tend saw live at the given time. A place held after that was stopped
 * by the fixed page itself, so it stays held until another change is named as the fix.
 */
export async function openPlaces(sql: postgres.TransactionSql, scope: { tenant: string; project: string }, change: string, seenAt: string) {
  await sql`update held_places p set opened_at=now() from held_steps s where s.key=p.step and s.tenant=${scope.tenant} and s.project=${scope.project}
    and s.fix=${change} and p.opened_at is null and p.held_at<=${seenAt}`;
}

/** The address of the page a step is on, for a hold request; undefined when no step has this key. */
export async function stepUrl(db: postgres.Sql, key: string): Promise<string | undefined> {
  const [step] = await db`select url from held_steps where key=${key}`;
  return step?.url;
}
/** Holds one place and answers its private token, or undefined when the step holds as many as it may. */
export async function holdPlace(db: postgres.Sql, step: string) {
  const token = randomBytes(24).toString("base64url");
  return db.begin(async (sql) => {
    // The lock on the step makes the count and the insert one decision.
    await sql`select 1 from held_steps where key=${step} for update`;
    const [{ held }] = await sql`select count(*)::int as held from held_places where step=${step} and until>now()`;
    if (held >= maxPlaces) return undefined;
    await sql`insert into held_places(token,step,until) values(${token},${step},now()+${placeDays}*interval '1 day')`;
    return token;
  });
}
export async function findPlace(db: postgres.Sql, token: string): Promise<Place | undefined> {
  const [place] = await db<Place[]>`select s.title,s.url,p.held_at as "heldAt",p.until,p.opened_at as "openedAt" from held_places p join held_steps s on s.key=p.step where p.token=${token} and p.until>now()`;
  return place;
}
export async function letGo(db: postgres.Sql, token: string) {
  await db`delete from held_places where token=${token}`;
}
export async function expirePlaces(db: postgres.Sql) {
  await db`delete from held_places where until<=now()`;
}
/** The step's page, told why the visitor is back, so it can restore or delete what it kept in their browser. */
export function returnUrl(url: string, place: "open" | "gone") {
  const back = new URL(url);
  back.searchParams.set("place", place);
  return back.href;
}

const day = (at: Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(at);
const outline =
  "M104 8C124 8 134 24 132 44C131 56 126 64 119 70C119 77 123 81 132 84C154 90 163 104 166 126L174 186C176 198 166 206 156 200L158 246C158 254 152 258 146 258L152 340C153 352 148 358 138 358L116 358C108 358 106 352 106 344L101 268L90 344C89 354 84 358 76 358L52 358C42 358 40 350 42 340L54 256C46 254 44 248 45 240L46 200C36 204 26 196 28 184L38 124C42 102 54 90 76 84C85 81 89 77 89 70C81 63 76 54 76 42C76 22 86 8 104 8Z";

/** The private page of one place, or of none; it runs no script and loads nothing. */
export function placeHtml(place: Place | undefined) {
  const state = !place ? "none" : place.openedAt ? "open" : "held";
  const title = { held: "Your place is still here.", open: "Your place is open.", none: "No place is held here." }[state];
  const words = !place
    ? `<p>It was let go, its ${placeDays} days ended, or part of the link is missing.</p>`
    : place.openedAt
      ? `<p class="step">${escape(place.title)}</p>
<p>The step that stopped you is fixed. The fix was seen live on ${day(place.openedAt)}.</p>
<p>Carry on in the browser you used before: it kept what you typed.</p>
<a class="button" href="${escape(returnUrl(place.url, "open"))}">Carry on</a>`
      : `<p class="step">${escape(place.title)}</p>
<p>This step stopped you on ${day(place.heldAt)}. When the fix is live, this link opens it again.</p>
<p>Save the link: it is the only way back.</p>`;
  const kept = place
    ? `<footer><p>What you typed stays in your browser. This page keeps only the step and its dates, until ${day(place.until)}.</p>
<form method="post"><button>Let my place go</button></form></footer>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;color:#161616;font:17px/1.5 system-ui,sans-serif;background:radial-gradient(#ff3d8b 22%,transparent 24%) 0 0/26px 26px #ff4f9a}
main{max-width:980px;min-height:100vh;margin:0 auto;padding:clamp(24px,6vw,64px) clamp(16px,4vw,40px) 0;display:grid;grid-template-columns:minmax(0,1fr) minmax(190px,240px);column-gap:clamp(24px,6vw,72px);align-items:end}
.words{padding-bottom:160px}
h1{margin:0 0 24px;font-size:clamp(40px,8vw,76px);font-weight:900;line-height:1.08;letter-spacing:-.04em;text-wrap:balance}
.card{max-width:30rem;padding:22px 24px;background:#ffe14a;border:3px solid;border-radius:18px;box-shadow:7px 7px 0 #161616}
p{margin:0 0 12px}.card>:last-child{margin-bottom:0}
.step{font-weight:800;font-size:20px;line-height:1.25;overflow-wrap:anywhere}
.button,button{display:inline-block;min-height:48px;padding:10px 20px;border:3px solid #161616;border-radius:12px;font:800 17px/1.3 system-ui,sans-serif;cursor:pointer}
.button{margin-top:6px;background:#161616;color:#ffe14a;text-decoration:none}
button{background:#fff6d6;color:#161616}
:focus-visible{outline:4px solid #2b3bff;outline-offset:3px}
footer{max-width:30rem;margin-top:28px;font-size:15px}
svg{display:block;width:100%;overflow:visible}
.tag{font:600 15px ui-monospace,monospace}
@media (max-width:640px){main{grid-template-columns:1fr}.words{align-self:start;padding-bottom:36px}svg{max-width:190px;margin:0 auto}}
@media (prefers-reduced-motion:no-preference){
[data-state=held] .edge{animation:draw .6s ease-out both}[data-state=open] .light{animation:reach .42s .1s ease-out both}[data-state=open] .shut{animation:slide .42s ease-in both}
@keyframes draw{from{opacity:0}}@keyframes reach{from{opacity:0;transform:scaleY(0)}}@keyframes slide{from{transform:none}}}
</style></head><body><main data-state="${state}">
<div class="words"><h1>${title}</h1><div class="card">${words}</div>${kept}</div>
${
  state === "none"
    ? ""
    : `<svg viewBox="0 0 200 460" aria-hidden="true"><defs><clipPath id="o"><path d="${outline}"/></clipPath></defs>
<path fill="#c23566" d="M-2000 358H2000V900H-2000Z"/><path stroke="#161616" stroke-width="4" d="M-2000 358H2000"/>
${
  state === "open"
    ? `<g class="light" style="transform-origin:100px 358px"><path fill="#ffe28a" transform="matrix(1 0 .9 -.4 -322 501)" d="${outline}"/></g><path fill="#ff9a2e" d="${outline}"/><g clip-path="url(#o)"><path fill="#ffe14a" transform="translate(-13)" d="${outline}"/><path class="shut" fill="#5a0f34" style="transform:translateX(210px)" d="M0 0H200V360H0Z"/></g><path fill="none" stroke="#161616" stroke-width="6" d="${outline}"/>`
    : `<path fill="#5a0f34" d="${outline}"/><path class="edge" fill="none" stroke="#ffe14a" stroke-width="7" stroke-dasharray="15 10" d="${outline}"/><rect x="42" y="376" width="116" height="32" rx="16" fill="#161616"/><text class="tag" x="100" y="397" text-anchor="middle" fill="#ffe14a">still held</text>`
}</svg>`
}
</main></body></html>`;
}
