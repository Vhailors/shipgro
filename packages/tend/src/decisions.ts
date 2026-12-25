import {createHash,randomUUID} from 'node:crypto';
import type {Source} from '../../integrations/src/github.ts';
export const templates = {signup:'Signup is ready.\n', maintenance:'Signup is temporarily unavailable.\n'} as const;
export type Template=keyof typeof templates;
export const digest=(template:Template)=>'sha256:'+createHash('sha256').update(templates[template]).digest('hex');
export type Release={change:string;projectChange?:string;sha:string;template:Template;digest:string};
// target is the owner's live release URL; only a live promotion carries it, so approving binds the exact URL.
export type Action={kind:'promote'|'retry'|'rollback';release:Release;target?:string};
// A preview observation has no environment and stays sample; status 0 means the live URL gave no answer.
export type Observation={status:number;digest:string;at:string;environment?:'live';sha?:string|null;url?:string};
export type Probe={status:number;sha:string|null;error?:string;at:string};
export type Recommendation={action:Action;alternatives:string[];evidence:string[]};
type Approval={id:string;version:number;expires:number;actor:string;action:Action};
export type Tend={version:number;sources:Source[];active?:Release;good?:Release;observation?:Observation;incident:boolean;incidentId?:string;acknowledged:boolean;approval?:Approval;target?:{url:string;at:string};observing?:{id:string;url:string;until:string;last?:Probe};timeline:{at:string;actor:string;message:string;release?:string}[]};
export function initial():Tend{return {version:0,sources:[],incident:false,acknowledged:false,timeline:[]};}
export function audit(s:Tend,actor:string,message:string){s.version++; delete s.approval;s.timeline.push({at:new Date().toISOString(),actor,message});}
export function observe(s:Tend,source:Source){s.sources=s.sources.filter(x=>x.key!==source.key);s.sources.push(source);audit(s,'github',`${source.kind}: ${source.key} ${source.sha??source.title}`);}
export function advise(s:Tend,kind:Action['kind'],change?:string,template?:Template,live=false):Recommendation{
 if(live && (kind!=='promote' || !s.target))throw Error('live promotion needs a release URL');
 let release=kind==='rollback'?s.good:s.active;
 if(kind==='promote'){
 const pr=s.sources.find(x=>x.kind==='change' && x.key===change);
 if(!pr?.sha || !template || !Object.hasOwn(templates,template)) throw Error('missing release');
 release={change:pr.key,sha:pr.sha,template,digest:digest(template)};
 }else if(!s.incident)throw Error('no incident');
 if(!release)throw Error('no target');
 const gates=s.sources.filter(x=>x.kind==='gate' && x.sha===release.sha);
 if(kind!=='rollback' && (!gates.length || !gates.every(x=>x.passed))) throw Error('check blocked');
 return {action:{kind,release,...(live?{target:s.target!.url}:{})},alternatives:['hold',...(s.good && kind!=='rollback'?['request rollback']:[])],evidence:[release.change,release.sha,release.digest,...gates.map(x=>x.key)]};
}
export function approve(s:Tend,role:string,actor:string,version:number,r:Recommendation){
 if(!['owner','operator'].includes(role)||version!==s.version)throw Error('approval denied');
 const policy=advise(s,r.action.kind,r.action.release.change,r.action.release.template,r.action.target!==undefined);
 if(JSON.stringify(policy.action)!==JSON.stringify(r.action))throw Error('action mismatch');
 audit(s,actor,'Approved '+policy.action.kind+' '+policy.action.release.digest);s.approval={id:randomUUID(),actor,version:s.version,expires:Date.now()+60000,action:policy.action};
}
export async function execute(s:Tend,id:string,actor:string,probe:(r:Release)=>Promise<number>,windowMs=600000){
 const a=s.approval;if(!a || a.id!==id || a.actor!==actor || a.version!==s.version || a.expires<=Date.now())throw Error('approval stale');
 const {kind,release,target}=a.action;advise(s,kind,release.change,release.template,target!==undefined);
 if(target!==undefined){
  if(target!==s.target?.url)throw Error('approval stale');
  // Tend never deploys and never probes a live URL inside the request: the worker observes it until the window ends.
  s.active=release;delete s.observation;s.incident=false;s.acknowledged=false;opened(s);
  s.observing={id:randomUUID(),url:target,until:new Date(Date.now()+windowMs).toISOString()};
  audit(s,actor,`${kind} ${release.change} ${release.sha} ${release.digest}: observing ${target} for X-Release-Sha`);s.timeline[s.timeline.length-1].release=release.digest+' / '+release.sha;
  return;
 }
 delete s.observing;
 const status=await probe(release).catch(()=>503);s.active=release;s.observation={status,digest:release.digest,at:new Date().toISOString()};s.incident=status!==200;s.acknowledged=false;opened(s);
 if(!s.incident)s.good=release;audit(s,actor,`${kind} ${release.change} ${release.sha} ${release.digest}: HTTP ${status}${s.incident?' incident opened':' healthy'}`);s.timeline[s.timeline.length-1].release=release.digest+' / '+release.sha;
}

export function setTarget(s:Tend,actor:string,url:string|null){
 if(url===null){if(!s.target)throw Error('no release URL');delete s.target;audit(s,actor,'Live release URL removed');return;}
 s.target={url,at:new Date().toISOString()};audit(s,actor,'Live release URL set to '+url);
}
// The commits a live page may serve for a release: the approved one and, once GitHub merged the pull request at exactly
// that head, the commit the merge made. A pull request merged at another head adds none.
export function releaseCommits(s:Pick<Tend,'sources'>,r:Pick<Release,'change'|'sha'>){
 const merged=s.sources.find(x=>x.kind==='change' && x.key===r.change && x.sha===r.sha)?.merged;
 return merged?[r.sha,merged]:[r.sha];
}
const serves=(s:Tend,r:Release,sha:string|null|undefined)=>!!sha && releaseCommits(s,r).includes(sha);
// Applies one worker probe of the release under observation. Only an answer inside the window can count: a miss is
// kept as the last answer without changing the version, so a pending approval or acknowledgement survives each attempt,
// and an answer after the deadline closes the observation on that last in-window answer instead.
export function recordProbe(s:Tend,id:string,p:Probe){
 const o=s.observing;if(!o || o.id!==id || !s.active)return false;
 if(Date.parse(p.at)>=Date.parse(o.until))return expireObservation(s,id,p.at);
 if(p.status===200 && serves(s,s.active,p.sha)){settle(s,o,p,true);return true;}
 o.last=p;return true;
}
// Closes an observation whose window ended with no matching answer; the worker calls it without probing again.
export function expireObservation(s:Tend,id:string,at:string){
 const o=s.observing;if(!o || o.id!==id || !s.active || Date.parse(at)<Date.parse(o.until))return false;
 settle(s,o,o.last??{status:0,sha:null,error:'no answer within the window',at},false);return true;
}
// Live health is never written to good. Recovery stays preview-only: retry probes the active release on the local
// preview, and rollback returns to good, the last release that was healthy on the preview.
function settle(s:Tend,o:NonNullable<Tend['observing']>,p:Probe,healthy:boolean){
 const release=s.active!;
 delete s.observing;s.observation={status:p.status,digest:release.digest,at:p.at,environment:'live',sha:p.sha,url:o.url};s.incident=!healthy;s.acknowledged=false;opened(s);
 audit(s,'tend',`live ${o.url}: ${p.status?'HTTP '+p.status:'no answer'}${p.error?' ('+p.error+')':''}, X-Release-Sha ${p.sha??'missing'}${healthy && p.sha!==release.sha?' (merge of '+release.sha+')':''}${healthy?' healthy':' incident opened'}`);s.timeline[s.timeline.length-1].release=release.digest+' / '+release.sha;
}
// The release Tend has confirmed on the owner's live URL, by its commit or the commit its merge made. A preview observation never counts, because
// visitors do not use the preview.
export function liveRelease(s:Tend){
 const r=s.active,o=s.observation;
 return r && o?.environment==='live' && o.status===200 && serves(s,r,o.sha) && !s.incident && !s.observing?r:undefined;
}
export const liveChange=(s:Tend)=>liveRelease(s)?.projectChange;
// Each opened incident gets its own id, which a fix proposal names so that pressing it again finds the same change;
// acknowledging keeps the id, and a release that is healthy or under observation again clears it.
function opened(s:Tend){if(s.incident)s.incidentId=randomUUID();else delete s.incidentId;}
// The evidence a fix proposal carries into Build: what Tend last observed for the active release, the failing check
// runs on its commit, and the probe text that opened the incident.
export function incidentBrief(s:Tend){
 const r=s.active,o=s.observation;
 if(!s.incident || !s.incidentId || !r || !o)throw Error('no incident');
 const release=r.digest+' / '+r.sha, merged=releaseCommits(s,r)[1];
 const failing=s.sources.filter(x=>x.kind==='gate' && x.sha===r.sha && !x.passed).map(x=>`${x.key} ${x.title}`);
 const probe=s.timeline.findLast(e=>e.release===release && e.message.includes('incident opened'));
 return [
  `Tend incident ${s.incidentId} on release ${r.change} ${release}.`,
  `Last observation: ${o.environment==='live'?'live '+o.url:'local preview'} at ${o.at}, status ${o.status?'HTTP '+o.status:'no answer'}, X-Release-Sha ${o.environment==='live'?o.sha??'missing':'not read on the local preview'}, approved commit ${r.sha}${merged?', merged as '+merged:''}.`,
  `Failing check runs: ${failing.length?failing.join('; '):'none on this commit'}.`,
  `Probe: ${probe?.message??'no probe text recorded'}`,
 ].join('\n');
}
// Records a fix proposal on the incident timeline. It changes no release decision, so it keeps the version a pending
// approval or acknowledgement names.
export function recordProposal(s:Tend,actor:string,change:string,title:string){
 s.timeline.push({at:new Date().toISOString(),actor,message:`Fix proposed for incident ${s.incidentId}: change ${change} "${title}"`});
}
// Records on the timeline that a person saw a release's stop signal. As with a proposal, no release decision changes, so
// the version stays.
export function recordSignal(s:Tend,actor:string,release:string,signal:string,failure:string){
 s.timeline.push({at:new Date().toISOString(),actor,message:`Stop signal seen on ${release.slice(0,12)}: ${signal} (predicted failure: ${failure})`});
}
