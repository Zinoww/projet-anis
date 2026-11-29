import 'fake-indexeddb/auto'
import {describe,it,expect,vi,beforeEach} from 'vitest'
const log:string[]=[];const fail:Record<string,string>={}
const data:Record<string,unknown[]>={};const gate={p:Promise.resolve() as Promise<unknown>}
const me={id:'u1' as string|null};const failOnce={status:''},refused={pv:''};const PAGE=1000   // plafond par défaut de Supabase
vi.mock('../src/lib/supabase',()=>{
  const chain=(t:string)=>{let op='select',after='',st='',pvId='';const q:any={select:()=>q,eq:(k:string,v:string)=>{if(op==='select')log.push(`filtre ${t} ${k}=${v}`);return q},order:()=>q,limit:()=>q,gt:(_:string,v:string)=>{after=v;return q},
    update:(v:any)=>{op='update';st=v.status;log.push(`update ${t} ${v.status??''}`.trim());return q},
    upsert:(v:any)=>{op='upsert';pvId=v.id;log.push(`upsert ${t}${v.outcome?' '+v.outcome:''}`);return q},
    then:(res:any,rej:any)=>Promise.resolve(op==='select'&&t==='interventions'?gate.p:null).then(()=>{if(op==='update'&&failOnce.status&&failOnce.status===st){failOnce.status='';return{data:null,error:{message:'coupure'}}}
      if(t==='pv'&&refused.pv&&refused.pv===pvId)return{data:null,error:{message:'intervention supprimée'}}
      return op==='select'?{data:((data[t]??[]) as any[]).filter(r=>!after||r.id>after).slice(0,PAGE),error:null}:{data:null,error:fail[t]?{message:fail[t]}:null}}).then(res,rej)};return q}
  return{supabase:{from:chain,rpc:async(n:string,a:any)=>{log.push(`rpc ${n} ${a.n}`);return{error:fail.rpc?{message:fail.rpc}:null}},
    storage:{from:()=>({upload:async(p:string)=>{log.push('upload '+p);return{error:null}}})},
    auth:{getSession:async()=>({data:{session:me.id?{user:{id:me.id}}:null}})}}}})
import {db,openDb} from '../src/lib/db'
import {sync} from '../src/lib/sync'
const iv=(id:string,status='planifiee')=>({id,ref:null,client:'C'+id,address:null,city:null,scheduled_at:'2026-11-14T08:00:00Z',status:status as 'planifiee',notes:null})
const pv=(id:string,outcome:'ok'|'ko'='ok')=>({id,intervention_id:'i1',tech_id:'u1',outcome,work_done:'',started_at:'',ended_at:'2026-11-14T10:00:00Z',signature:'sig',photos:[new Blob(['a']),new Blob(['b'])]})
beforeEach(async()=>{await openDb('u1');me.id='u1';failOnce.status='';refused.pv='';log.length=0;for(const k of Object.keys(fail))delete fail[k];data.interventions=[iv('i1','terminee')];data.stock_items=[{id:'s1',barcode:'1',name:'V',qty:4}];data.activity=[];data.pv=[]
  gate.p=Promise.resolve();vi.stubGlobal('navigator',{onLine:true});await Promise.all(db.tables.map(t=>t.clear()))})

describe('synchronisation hors-ligne',()=>{
  it('envoie PV + photos, vide la file, puis recharge les données',async()=>{
    await db.outbox.put(pv('p1'));expect(await sync()).toBeNull()
    expect(log).toContain('upload u1/p1/0.jpg');expect(log).toContain('upload u1/p1/1.jpg');expect(log).toContain('upsert pv ok');expect(log).toContain('update interventions terminee')
    expect(await db.outbox.count()).toBe(0);expect((await db.interventions.toArray()).map(i=>i.id)).toEqual(['i1']);expect((await db.stock.toArray())[0].qty).toBe(4)})
  it('"en cours" est envoyé AVANT le PV terminé (le PV gagne)',async()=>{
    await db.statusops.add({intervention_id:'i1',status:'en_cours'});await db.outbox.put(pv('p1'));await sync()
    expect(log.indexOf('update interventions en_cours')).toBeLessThan(log.indexOf('update interventions terminee'))})
  it('PV KO → à replanifier',async()=>{await db.outbox.put(pv('p2','ko'));await sync();expect(log).toContain('update interventions a_replanifier')})
  it('en cas d’erreur serveur, le PV reste dans la file (rien n’est perdu)',async()=>{
    fail.pv='boom';await db.outbox.put(pv('p1'));const e=await sync();expect(e).toBe('boom');expect(await db.outbox.count()).toBe(1)
    delete fail.pv;expect(await sync()).toBeNull();expect(await db.outbox.count()).toBe(0)})
  it('hors ligne : ne fait rien',async()=>{vi.stubGlobal('navigator',{onLine:false});await db.outbox.put(pv('p1'));expect(await sync()).toBeNull();expect(log).toEqual([]);expect(await db.outbox.count()).toBe(1)})
  it('rejoue les utilisations de stock et l’activité',async()=>{
    await db.stockops.add({item_id:'s1',n:1});await db.activity.put({day:'2026-11-14',hours:7,km:30,fees:5,synced:0});await sync()
    expect(log).toContain('rpc use_stock 1');expect(log).toContain('upsert activity');expect(await db.stockops.count()).toBe(0)
    expect((await db.activity.get('2026-11-14'))!.synced).toBe(1)})
  it('pas de double envoi si deux synchronisations se chevauchent',async()=>{
    await db.outbox.put(pv('p1'));await Promise.all([sync(),sync()]);expect(log.filter(l=>l==='upsert pv ok')).toHaveLength(1)})

  it('une action en attente n\'est JAMAIS écrasée par le rechargement du serveur (statut)',async()=>{
    data.interventions=[iv('i1','planifiee')];await db.interventions.put(iv('i1','en_cours'));await db.statusops.add({intervention_id:'i1',status:'en_cours'})
    fail.interventions='réseau coupé';const e=await sync();expect(e).toBe('réseau coupé')
    expect((await db.interventions.get('i1'))!.status).toBe('en_cours');expect(await db.statusops.count()).toBe(1)})
  it('PV en attente : l\'intervention reste « terminée » localement même si le serveur n\'est pas à jour',async()=>{
    data.interventions=[iv('i1','planifiee')];fail.pv='boom';await db.outbox.put(pv('p1'));await sync()
    expect((await db.interventions.get('i1'))!.status).toBe('terminee');expect(await db.outbox.count()).toBe(1)})
  it('stock : une utilisation en attente reste décomptée après rechargement',async()=>{
    data.stock_items=[{id:'s1',barcode:'1',name:'V',qty:4}];fail.rpc='coupé';await db.stockops.add({item_id:'s1',n:1});const e=await sync()
    expect(e).toBe('coupé');expect((await db.stock.get('s1'))!.qty).toBe(3);expect(await db.stockops.count()).toBe(1)})
  it('activité non envoyée : la valeur locale n\'est pas écrasée par le serveur',async()=>{
    data.activity=[{day:'2026-11-14',hours:5,km:1,fees:1}];fail.activity='x';await db.activity.put({day:'2026-11-14',hours:9,km:40,fees:7,synced:0});await sync()
    const a=(await db.activity.get('2026-11-14'))!;expect(a.hours).toBe(9);expect(a.synced).toBe(0)})
  it('une erreur sur une étape n\'empêche pas le rechargement des interventions',async()=>{
    data.interventions=[iv('i9')];fail.activity='x';await db.activity.put({day:'2026-11-14',hours:1,km:1,fees:1,synced:0});await sync()
    expect((await db.interventions.toArray()).map(i=>i.id)).toEqual(['i9'])})
  it('un PV refusé ne bloque pas les suivants, et sa raison est gardée',async()=>{
    refused.pv='a';await db.outbox.bulkPut([pv('a'),pv('b')]);expect(await sync()).toBe('intervention supprimée')
    const left=await db.outbox.toArray();expect(left.map(p=>p.id)).toEqual(['a']);expect(left[0].error).toBe('intervention supprimée')})
  it('un « en cours » en échec ne rouvre jamais une intervention dont le PV est parti',async()=>{
    failOnce.status='en_cours';await db.statusops.add({intervention_id:'i1',status:'en_cours'});await db.outbox.put(pv('p1'));await sync();await sync()
    expect(log.filter(l=>l.startsWith('update interventions')).at(-1)).toBe('update interventions terminee');expect(await db.statusops.count()).toBe(0)})
  it('sans session valide : rien n\'est envoyé et les données locales ne sont PAS effacées',async()=>{
    me.id=null;data.interventions=[];await db.interventions.put(iv('i1') as any);await db.outbox.put(pv('p1'))
    expect(await sync()).toMatch(/Session/);expect(log).toEqual([]);expect(await db.interventions.count()).toBe(1);expect(await db.outbox.count()).toBe(1)})
  it('session d\'un autre compte : l\'activité n\'est pas envoyée à son nom',async()=>{
    me.id='u2';await db.activity.put({day:'2026-11-14',hours:7,km:1,fees:1,synced:0});await sync();expect(log).toEqual([])})
  it('le compte change pendant le téléchargement : rien n\'est écrit',async()=>{
    let release=()=>{};gate.p=new Promise<void>(r=>{release=r});await db.interventions.put(iv('local') as any)
    const run=sync();await new Promise(r=>setTimeout(r,20));me.id='u2';release();await run
    expect((await db.interventions.toArray()).map(i=>i.id)).toEqual(['local'])})
  it('plus de 1000 interventions : tout est téléchargé',async()=>{
    data.interventions=Array.from({length:2500},(_,i)=>iv('i'+String(i).padStart(5,'0')));await sync();expect(await db.interventions.count()).toBe(2500)})
  it('un admin ne récupère que SA propre activité',async()=>{await sync();expect(log).toContain('filtre activity tech_id=u1')})
  it('une synchro demandée PENDANT une autre est rejouée juste après (rien n\'est ignoré)',async()=>{
    let release=()=>{};gate.p=new Promise<void>(r=>{release=r})
    const first=sync();await new Promise(r=>setTimeout(r,20))      // la 1re passe attend le serveur
    await db.statusops.add({intervention_id:'i1',status:'en_cours'});await sync()  // demandée pendant la 1re
    gate.p=Promise.resolve();release();await first
    expect(log).toContain('update interventions en_cours');expect(await db.statusops.count()).toBe(0)})
})
