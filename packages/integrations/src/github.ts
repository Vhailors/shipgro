import { createHmac, createPrivateKey, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT } from 'jose';
import { z } from 'zod';

const numeric = z.number().int().positive().safe();
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const base = z.object({repository:z.object({id:numeric}), installation:z.object({id:numeric})});
/** A change's sha is its pull request's head; merged is the commit GitHub landed that head as, known only once it merged. */
export type Source = {key:string; kind:'task'|'gate'|'change'; updated:string; title:string; sha?:string; merged?:string; passed?:boolean; closed?:boolean};
export function verifyDelivery(raw:Buffer,signature:unknown,secret:string){
  if(secret.length<32 || typeof signature!=='string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(createHmac('sha256',secret).update(raw).digest(),Buffer.from(signature.slice(7),'hex'));
}
export function sourceEvent(event:string,raw:Buffer, installation:number,repository:number){
  const data=JSON.parse(raw.toString()); const bound=base.parse(data);
  if(bound.installation.id!==installation || bound.repository.id!==repository) throw Error('unselected repository');
  const entity=event==='issues'?data.issue:event==='pull_request'?data.pull_request:event==='check_run'?data.check_run:null;
  if(!entity) throw Error('unsupported event');
  const id=numeric.parse(event==='check_run'?entity.id:entity.number);
  const resource=event==='issues'?'issues':event==='pull_request'?'pulls':'check-runs';
  return {path:`/repositories/${repository}/${resource}/${id}`,normalize:(item:unknown):Source=>{
    const common={key:`${resource}/${id}`,kind:event==='issues'?'task' as const:event==='pull_request'?'change' as const:'gate' as const};
    if(event==='check_run'){
      const c=z.object({id:numeric,name:z.string(),app:z.object({id:numeric}),head_sha:sha,status:z.string(),conclusion:z.string().nullable(),started_at:z.string().datetime(),completed_at:z.string().datetime().nullable()}).parse(item);
      if(c.id!==id || c.app.id!==Number(process.env.TEND_CHECK_APP) || c.name!==process.env.TEND_CHECK_NAME) throw Error('unselected check');
      return {...common,title:c.name,updated:c.completed_at??c.started_at,sha:c.head_sha,passed:c.status==='completed' && c.conclusion==='success'};
    }
    const c=z.object({number:numeric,title:z.string().max(512),state:z.enum(['open','closed']),updated_at:z.string().datetime(),head:z.object({sha}).optional()}).parse(item);
    if(c.number!==id || (event==='pull_request' && !c.head)) throw Error('wrong resource');
    // Before a merge GitHub names a test merge in merge_commit_sha, so pullProgress reads it only with merged_at set.
    const merged=event==='pull_request'?pullProgress(item).merged:null;
    return {...common,title:c.title,updated:c.updated_at,sha:c.head?.sha,...(merged?{merged}:{}),closed:c.state==='closed'};
  },entity};
}
export async function canonicalSource(path:string,token:string){
  if(!/^\/repositories\/\d+\/(issues|pulls|check-runs)\/\d+$/.test(path) || !token) throw Error('canonical read unavailable');
  const res=await fetch('https://api.github.com'+path,{headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!res.ok) throw Error('canonical read unavailable'); return res.json();
}
export function reviewHead(pr: Source, sources: Source[]): string {
  if (pr.kind !== 'change' || !pr.sha || pr.closed) return 'No open head to review';
  const checks = sources.filter(s => s.kind === 'gate' && s.sha === pr.sha);
  if (!checks.length) return 'Hold: no observed checks for this head';
  if (checks.some(c => c.passed !== true)) return 'Hold: a check has not passed';
  return 'Observed checks passed. Request human review of branch protection and merge.';
}

/** A draft pull request ShipGro opened, as GitHub reports it. */
export type Pull = {number:number; url:string; state:'draft'|'open'|'closed'|'merged'; head:string; branch:string};
/** Where a ship writes: one GitHub App installation and the one repository it may write to. */
export type ShipTarget = {app:string; key:string; installation:number; repository:number; api:string; git:string};
/** The branch a change ships on: one per change, never a repository's default branch. */
export const shipBranch = (change:string) => 'shipgro/' + z.uuid().parse(change);
const progressItem=z.object({number:numeric, state:z.enum(['open','closed']), draft:z.boolean().optional(), merged_at:z.string().nullable().optional(), merge_commit_sha:sha.nullable().optional(), head:z.object({sha})});
// A pull request's page is HTTPS, except on a Git server on this machine, such as the demo's (apps/demo/src/forge.ts).
const pageUrl=z.string().url().refine(u=>u.startsWith('https://') || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(u));
const pullItem=progressItem.extend({html_url:pageUrl, head:z.object({ref:z.string(), sha}), base:z.object({ref:z.string()})});
/** A pull request's number, state, head and, once merged, the commit it landed as, from a webhook delivery or a read of it. */
export function pullProgress(item:unknown){
  const p=progressItem.parse(item);
  return {number:p.number, head:p.head.sha, merged:p.merged_at?p.merge_commit_sha??null:null, state:(p.merged_at?'merged':p.state==='closed'?'closed':p.draft?'draft':'open') as Pull['state']};
}
export function pullState(item:unknown):Pull{
  const p=pullItem.parse(item);
  return {...pullProgress(item), url:p.html_url, branch:p.head.ref};
}
async function rest(t:Pick<ShipTarget,'api'>, token:string, method:string, path:string, body?:unknown){
  const res=await fetch(t.api+path,{method,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'shipgro',...(body===undefined?{}:{'content-type':'application/json'})}});
  return {status:res.status, data:await res.json().catch(()=>null)};
}
/**
 * A one-hour installation token for exactly one repository with contents and pull requests write. GitHub adds
 * metadata read to every token; any other permission or repository in the answer refuses the token.
 */
export async function installationToken(t:ShipTarget){
  const now=Math.floor(Date.now()/1000);
  // GitHub's App keys are PKCS#1 PEM, which createPrivateKey reads and jose's importers do not.
  // GitHub accepts App JWTs up to ten minutes long and checks iat against its own clock, so iat is set back a minute.
  const jwt=await new SignJWT({}).setProtectedHeader({alg:'RS256'}).setIssuer(t.app).setIssuedAt(now-60).setExpirationTime(now+540).sign(createPrivateKey(t.key));
  const {status,data}=await rest(t,jwt,'POST',`/app/installations/${t.installation}/access_tokens`,{repository_ids:[t.repository],permissions:{contents:'write',pull_requests:'write'}});
  const granted=z.object({token:z.string().min(1),permissions:z.record(z.string(),z.string()),repositories:z.array(z.object({id:numeric}))}).safeParse(data);
  if(status!==201 || !granted.success) throw Error('installation token refused');
  const {token,permissions,repositories}=granted.data;
  const allowed:Record<string,string>={contents:'write',pull_requests:'write',metadata:'read'};
  if(permissions.contents!=='write' || permissions.pull_requests!=='write' || Object.entries(permissions).some(([k,v])=>allowed[k]!==v) || repositories.length!==1 || repositories[0]!.id!==t.repository) throw Error('installation token too broad');
  return token;
}
function git(args:string[], dir:string, env:Record<string,string|undefined>, input?:Buffer){
  return new Promise<string>((resolve,reject)=>{
    const child=spawn('git',['-c','core.hooksPath=/dev/null','-c','core.autocrlf=false',...args],{cwd:dir,env:{NODE_ENV:process.env.NODE_ENV,...env},stdio:['pipe','pipe','ignore'],timeout:60000});
    const out:Buffer[]=[]; child.stdout.on('data',d=>out.push(d)); child.on('error',reject);
    // Git's errors can quote remote addresses and file names, so a failure names only the step.
    child.on('close',code=>code===0?resolve(Buffer.concat(out).toString().trim()):reject(Error('git '+args[0]+' failed')));
    child.stdin.end(input);
  });
}
/**
 * Pushes one commit, the diff applied to the commit its run started from, to the change's branch. The commit's
 * author, committer and dates are fixed by the approval, so a retry rebuilds the same commit and its push is a no-op.
 * It never force-pushes. The token reaches Git as a header in the environment, never on a command line.
 */
export async function pushBranch(o:{remote:string; token:string; branch:string; base:string; diff:Buffer; message:string; at:Date}){
  const dir=await mkdtemp(join(tmpdir(),'ship-'));
  try{
    const date=o.at.toISOString();
    const env={PATH:process.env.PATH, HOME:dir, LANG:'C', GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null', GIT_TERMINAL_PROMPT:'0',
      GIT_CONFIG_COUNT:'1', GIT_CONFIG_KEY_0:`http.${o.remote}.extraHeader`, GIT_CONFIG_VALUE_0:'Authorization: Basic '+Buffer.from('x-access-token:'+o.token).toString('base64'),
      GIT_AUTHOR_NAME:'ShipGro', GIT_AUTHOR_EMAIL:'ship@shipgro.invalid', GIT_COMMITTER_NAME:'ShipGro', GIT_COMMITTER_EMAIL:'ship@shipgro.invalid', GIT_AUTHOR_DATE:date, GIT_COMMITTER_DATE:date};
    await git(['init','-q'],dir,env);
    await git(['fetch','-q','--depth=1','--no-tags',o.remote,sha.parse(o.base)],dir,env);
    if(await git(['rev-parse','FETCH_HEAD'],dir,env)!==o.base) throw Error('base commit not found');
    await git(['checkout','-q','--detach','FETCH_HEAD'],dir,env);
    await git(['apply','--index','--binary','--whitespace=nowarn','-'],dir,env,o.diff);
    await git(['commit','-q','--no-verify','-F','-'],dir,env,Buffer.from(o.message));
    const head=await git(['rev-parse','HEAD'],dir,env);
    await git(['push','-q',o.remote,'HEAD:refs/heads/'+o.branch],dir,env);
    return head;
  }finally{ await rm(dir,{recursive:true,force:true}); }
}
/**
 * Opens, or finds, the draft pull request for one approved diff of one change. It writes only the change's own
 * branch and never merges: merging stays a person's decision on GitHub, under the repository's own rules.
 */
export async function openDraftPull(t:ShipTarget, token:string, o:{change:string; title:string; base:string; diff:Buffer; sha256:string; at:Date}):Promise<Pull>{
  const read=await rest(t,token,'GET',`/repositories/${t.repository}`);
  const repo=z.object({id:numeric,full_name:z.string().regex(/^[\w.-]+\/[\w.-]+$/),default_branch:z.string().min(1),owner:z.object({login:z.string()})}).safeParse(read.data);
  if(read.status!==200 || !repo.success || repo.data.id!==t.repository) throw Error('repository unavailable');
  const {full_name,default_branch,owner}=repo.data, branch=shipBranch(o.change);
  if(branch===default_branch) throw Error('refusing the default branch');
  const find=async()=>{
    const r=await rest(t,token,'GET',`/repos/${full_name}/pulls?head=${encodeURIComponent(owner.login+':'+branch)}&state=all&per_page=1`);
    if(r.status!==200 || !Array.isArray(r.data)) throw Error('pull requests unavailable');
    return r.data[0];
  };
  const checked=(item:unknown)=>{
    const pull=pullState(item);
    if(pull.branch!==branch || pullItem.parse(item).base.ref!==default_branch) throw Error('unexpected pull request');
    if(!pull.url.startsWith('https://') && !t.api.startsWith('http://127.0.0.1:')) throw Error('unexpected pull request');
    return pull;
  };
  // An earlier attempt whose answer was lost may have opened it already; its branch then belongs to the pull request,
  // where people and bots may have pushed since, so it is answered as GitHub reports it and never pushed again.
  const opened=await find();
  if(opened) return checked(opened);
  const head=await pushBranch({remote:`${t.git}/${full_name}.git`,token,branch,base:o.base,diff:o.diff,at:o.at,
    message:`${o.title}\n\nShipGro change ${o.change}, approved diff sha256 ${o.sha256}.\n`});
  const answer=await rest(t,token,'POST',`/repos/${full_name}/pulls`,{title:o.title,head:branch,base:default_branch,draft:true,maintainer_can_modify:false,
    body:`Opened by ShipGro from the approved diff for this change (sha256 \`${o.sha256}\`). ShipGro never merges it; review and merge it here under this repository's rules.`});
  // 422 is GitHub's answer when another attempt opened it first.
  if(answer.status===422){ const other=await find(); if(other) return checked(other); }
  if(answer.status!==201) throw Error('pull request refused');
  const pull=checked(answer.data);
  if(pull.head!==head) throw Error('unexpected pull request head');
  return pull;
}
/** Whether a diff touches GitHub Actions workflows, which GitHub refuses to take from a token without the workflows permission. */
export function touchesWorkflows(diff:Buffer){
  return /^diff --git "?a\/\.github\/workflows\/|^diff --git .* "?b\/\.github\/workflows\//m.test(diff.toString('latin1'));
}
