// Isolated execution of the exact changed blocks from the source-bound patch.
// This is not the repository test runner or a full Astro build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const patch=readFileSync(new URL('./01-website-bot-route-faq.patch', import.meta.url),'utf8');
function hunk(marker,kind){
  const lines=patch.split('\n');const start=lines.findIndex(x=>x.startsWith(marker));
  assert.notEqual(start,-1);
  const end=lines.findIndex((x,i)=>i>start&&(x.startsWith('@@ ')||x.startsWith('diff --git')));
  return lines.slice(start+1,end===-1?lines.length:end).filter(x=>x.startsWith(kind)).map(x=>x.slice(1)).join('\n');
}
const normalizeRouteSlug=slug=>{if(!slug.startsWith('/')) throw Error('invalid route');return '/'+slug.split('/').filter(Boolean).join('/')};
const normalizeComponentName=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'_');
const faqRenderingRoutes=ctx=>new Set(ctx.visible);
const logger={warn(){}};
class BuildError extends Error { constructor(code,msg){super(msg);this.code=code;} }
const makeSerialize=kind=>new Function('ctx','contentPackage','faqRenderingRoutes','normalizeRouteSlug','logger',hunk('@@ -134,35',kind).replace('const faqs: Array<{ question: string; answer: string }> = [];','const faqs = [];').replace('new Set<string>()','new Set()'));
const oldSerialize=makeSerialize('-'),newSerialize=makeSerialize('+');
// Unchanged continuation copied from SiteAssemblerStage.ts at the reviewed head.
const assemblyTail=`
          ctx.domainSpec.routes.find((route) =>
            normalizeComponentName(route.components.join("_")).includes("faq"),
          ) ?? ctx.domainSpec.routes.find((route) => normalizeRouteSlug(route.slug) === "/faq");
        if (faqRoute) perRoute[normalizeRouteSlug(faqRoute.slug)].push(schema);
        else siteWide.push(schema);
      } else {
        siteWide.push(schema);
      }
    }
    return {perRoute,siteWide};`;
const makeAssemble=kind=>new Function('ctx','normalizeRouteSlug','normalizeComponentName','BuildError',`const perRoute=Object.fromEntries(ctx.domainSpec.routes.map(r=>[normalizeRouteSlug(r.slug),[]]));const siteWide=[];for(const [key,schema] of ctx.generatedSchemas){\n${hunk('@@ -880,2',kind)}${assemblyTail}`);
const oldAssemble=makeAssemble('-'),newAssemble=makeAssemble('+');
const faq=(question,answer)=>({question,answer});
function fixture(){
  const rows=[['/',[faq('What does the company do?','Overview of its offer.')]],['/service',[faq('What does the service include?','A specific service explanation.')]],['/contact',[faq('How do I contact you?','Email.')]]];
  const contentPackage={payload:{routes:rows.map(([route_id,faqs])=>({route_id,faqs,schema_content_inputs:{faq:true}}))}};
  return {ctx:{buildIntent:'REDESIGN_IMPROVE',visible:['/','/service'],domainSpec:{routes:rows.map(([slug])=>({slug,components:slug==='/contact'?['prose']:['faq']}))},generatedSchemas:new Map([['Organization',{'@type':'Organization'}]])},contentPackage};
}
function run(ser,asm,{ctx,contentPackage}){ser(ctx,contentPackage,faqRenderingRoutes,normalizeRouteSlug,logger);return asm(ctx,normalizeRouteSlug,normalizeComponentName,BuildError)}
const questions=nodes=>nodes.flatMap(n=>n.mainEntity??[]).map(n=>n.name);
const assertRouteLocal=out=>{assert.deepEqual(questions(out.perRoute['/']),['What does the company do?']);assert.deepEqual(questions(out.perRoute['/service']),['What does the service include?']);assert.deepEqual(questions(out.perRoute['/contact']),[]);assert.deepEqual(questions(out.siteWide),[]);};
test('known-bad original aggregate fails the route-local assertion',()=>assert.throws(()=>assertRouteLocal(run(oldSerialize,oldAssemble,fixture())),assert.AssertionError));
test('candidate emits only each page own FAQ content',()=>assertRouteLocal(run(newSerialize,newAssemble,fixture())));
test('empty answer and blank question are omitted, matching actual FAQ renderer filter',()=>{const f=fixture();f.contentPackage.payload.routes[1].faqs.push(faq('Missing answer',' '),faq(' ','Answer'));assertRouteLocal(run(newSerialize,newAssemble,f));});
test('stale aggregate and stale scoped entries are cleared on serialization',()=>{const f=fixture();f.ctx.generatedSchemas.set('FAQPage',{'@type':'FAQPage'});f.ctx.generatedSchemas.set('FAQPage:/contact',{'@type':'FAQPage'});assertRouteLocal(run(newSerialize,newAssemble,f));assert.equal(f.ctx.generatedSchemas.has('FAQPage'),false);assert.equal(f.ctx.generatedSchemas.has('FAQPage:/contact'),false);});
test('explicit schema exclusion does not leak to another route',()=>{const f=fixture();f.contentPackage.payload.routes[1].schema_content_inputs.faq=false;const out=run(newSerialize,newAssemble,f);assert.deepEqual(questions(out.perRoute['/service']),[]);assert.deepEqual(questions(out.perRoute['/']),['What does the company do?']);});
test('unscoped redesign schema fails closed',()=>{const {ctx}=fixture();ctx.generatedSchemas.set('FAQPage',{'@type':'FAQPage'});assert.throws(()=>newAssemble(ctx,normalizeRouteSlug,normalizeComponentName,BuildError),/unscoped FAQPage/);});
test('unknown route schema fails closed',()=>{const {ctx}=fixture();ctx.generatedSchemas.set('FAQPage:/missing',{'@type':'FAQPage'});assert.throws(()=>newAssemble(ctx,normalizeRouteSlug,normalizeComponentName,BuildError),/unknown route/);});
test('legacy COPY aggregate placement is unchanged',()=>{const {ctx}=fixture();ctx.buildIntent='COPY';ctx.generatedSchemas.set('FAQPage',{'@type':'FAQPage',mainEntity:[{name:'Legacy question'}]});assert.deepEqual(newAssemble(ctx,normalizeRouteSlug,normalizeComponentName,BuildError),oldAssemble(ctx,normalizeRouteSlug,normalizeComponentName,BuildError));});
