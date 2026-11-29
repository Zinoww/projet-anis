// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {describe,it,expect,vi,beforeEach} from 'vitest'

/** Faux serveur qui applique réellement les filtres .eq() et retient quel compte envoie quoi. */
const srv=vi.hoisted(()=>({uid:'u1' as string|undefined,data:{} as Record<string,any[]>,writes:[] as {uid?:string;op:string;table:string;value:any}[],onSelect:null as null|((t:string)=>void)}))
vi.mock('../src/lib/supabase',()=>{
  const from=(table:string)=>{let op='select',value:any;const eqs:[string,unknown][]=[]
    const q:any={select:()=>q,order:()=>q,limit:()=>q,eq:(k:string,v:unknown)=>{eqs.push([k,v]);return q},
      update:(v:any)=>{op='update';value=v;return q},upsert:(v:any)=>{op='upsert';value=v;return q},
      then:(res:any,rej:any)=>Promise.resolve().then(()=>{
        if(op!=='select'){srv.writes.push({uid:srv.uid,op,table,value});return{data:null,error:null}}
        srv.onSelect?.(table)
        return{data:(srv.data[table]??[]).filter(r=>eqs.every(([k,v])=>r[k]===v)),error:null}}).then(res,rej)}
    return q}
  return{supabase:{from,rpc:async(_:string,value:any)=>{srv.writes.push({uid:srv.uid,op:'rpc',table:'use_stock',value});return{error:null}},
    storage:{from:()=>({upload:async()=>({error:null})})},
    auth:{getSession:async()=>({data:{session:srv.uid?{user:{id:srv.uid}}:null}})}}}})
import Dexie from 'dexie'
import {db,openUserDb,TerrainDB} from '../src/lib/db'
import {sync} from '../src/lib/sync'
import {parseDecimal} from '../src/lib/number'
import {nextInvoiceNumber} from '../src/lib/invoices'

const activity=(hours:number,synced:0|1=0)=>({day:'2026-11-14',hours,km:1,fees:1,synced})
const pv=(id:string,tech_id:string)=>({id,intervention_id:'i1',tech_id,outcome:'ok' as const,work_done:'',started_at:'',ended_at:'2026-11-14T10:00:00Z',signature:'sig',photos:[]})
const login=async(uid:string,restored=false)=>{srv.uid=uid;await openUserDb(uid,restored)}
beforeEach(async()=>{
  localStorage.clear();srv.data={};srv.writes=[];srv.onSelect=null
  await Dexie.delete('terrain')
  for(const u of['u2','u1']){await login(u);await Promise.all(db.tables.map(t=>t.clear()))}
  localStorage.clear()})

describe('montants saisis à la française',()=>{
  it.each([['7,5',7.5],['1250,50',1250.5],['1 250,50',1250.5],['1 250,50',1250.5],['12.5',12.5],['0',0]])('%s → %d',(s,n)=>expect(parseDecimal(s)).toBe(n))
  it.each(['','abc','-5','1.250,50','12,5,0','1e3','Infinity','9'.repeat(400)])('« %s » est refusé au lieu de devenir 0',s=>expect(parseDecimal(s)).toBeNull())
})

describe('numérotation des factures',()=>{
  it('prend le plus grand numéro, pas le nombre de factures',()=>expect(nextInvoiceNumber(['F-2026-0004','F-2026-0002'],2026)).toBe('F-2026-0005'))
  it('première facture',()=>expect(nextInvoiceNumber([],2026)).toBe('F-2026-0001'))
})

describe('isolation des comptes',()=>{
  it('la saisie de u1 reste invisible pour u2 et ne part que sous u1',async()=>{
    await db.activity.put(activity(7));await db.statusops.add({intervention_id:'i1',status:'en_cours'});await db.stockops.add({item_id:'s1',n:1});await db.outbox.put(pv('p1','u1'))
    await login('u2');expect(await db.outbox.count()).toBe(0);await sync();expect(srv.writes).toEqual([])
    await login('u1');expect(await sync()).toBeNull()
    expect(srv.writes.every(w=>w.uid==='u1')).toBe(true);expect(srv.writes.map(w=>w.table)).toEqual(expect.arrayContaining(['activity','pv','use_stock']))})
  it("n'envoie rien si la session ne correspond pas à la base ouverte",async()=>{
    await db.activity.put(activity(7));srv.uid='u2'
    expect(await sync()).not.toBeNull();expect(srv.writes).toEqual([]);expect(await db.activity.where('synced').equals(0).count()).toBe(1)})
  it("une réponse reçue après un changement de compte n'est pas enregistrée",async()=>{
    srv.data.interventions=[{id:'i9',assigned_to:'u2',status:'planifiee'}];srv.onSelect=()=>{srv.uid='u2'}
    expect(await sync()).not.toBeNull();expect(await db.interventions.count()).toBe(0)})
  it('une synchro demandée par u2 pendant celle de u1 est rejouée pour u2',async()=>{
    srv.data.stock_items=[{id:'s2',assigned_to:'u2',qty:3}]
    let release=()=>{};const gate=new Promise<void>(r=>{release=r})
    const spy=vi.spyOn(db.statusops,'toArray').mockImplementationOnce((async()=>{await gate;return[]}) as any)
    const first=sync();await vi.waitFor(()=>expect(spy).toHaveBeenCalled())
    await login('u2');await sync();release();await first
    expect(db.owner).toBe('u2');expect(await db.stock.count()).toBe(1)})
})

describe("reprise de l'ancienne base commune",()=>{
  const seed=async()=>{const old=new TerrainDB('terrain',null)
    await old.outbox.bulkPut([pv('p1','u1'),pv('p2','u2')]);await old.activity.put(activity(7));await old.statusops.add({intervention_id:'i1',status:'en_cours'})
    await old.interventions.put({id:'i1',client:'Martin',scheduled_at:'2026-11-14',status:'planifiee'} as any);old.close()}
  beforeEach(async()=>{await login('u2');localStorage.clear();await seed()})
  it('session restaurée : tout est repris, sauf le PV du collègue, qui le retrouve ensuite',async()=>{
    await login('u1',true)
    expect((await db.outbox.toArray()).map(p=>p.id)).toEqual(['p1']);expect(await db.activity.count()).toBe(1);expect(await db.statusops.count()).toBe(1)
    expect((await db.interventions.get('i1'))!.assigned_to).toBe('u1')
    await login('u2',true);expect((await db.outbox.toArray()).map(p=>p.id)).toEqual(['p2']);expect(await db.activity.count()).toBe(0)})
  it("nouvelle connexion : une saisie sans auteur n'est attribuée à personne, même plus tard",async()=>{
    await login('u1',false);expect(await db.outbox.count()).toBe(1);expect(await db.activity.count()).toBe(0)
    await login('u2',true);await login('u1',true);expect(await db.activity.count()).toBe(0)
    const old=new TerrainDB('terrain',null);expect(await old.activity.count()).toBe(1);old.close()})
})

describe("reprise d'une base d'admin déjà mélangée",()=>{
  it("ne reprend que la saisie en attente, pas l'historique mélangé",async()=>{
    await login('u2');localStorage.clear()
    const old=new TerrainDB('terrain',null);await old.activity.bulkPut([{...activity(3,1),day:'2026-11-01'},activity(9)]);await old.pvs.put({id:'b',intervention_id:'i',outcome:'ok',ended_at:'',photo_paths:[]});old.close()
    await login('u1',true);expect((await db.activity.toArray()).map(x=>x.hours)).toEqual([9]);expect(await db.pvs.count()).toBe(0)})
})

describe('compte administrateur',()=>{
  it("activité, PV et stock personnels : uniquement ceux de l'utilisateur ; interventions : toute l'équipe",async()=>{
    srv.data={activity:[{...activity(8),tech_id:'u1'},{...activity(3),tech_id:'u2'}],
      pv:[{id:'a',tech_id:'u1',ended_at:'1'},{id:'b',tech_id:'u2',ended_at:'2'}],
      stock_items:[{id:'s1',assigned_to:'u1',qty:1},{id:'s2',assigned_to:'u2',qty:1}],
      interventions:[{id:'i1',assigned_to:'u1',status:'planifiee'},{id:'i2',assigned_to:'u2',status:'planifiee'}]}
    expect(await sync()).toBeNull()
    expect((await db.activity.toArray()).map(a=>a.hours)).toEqual([8]);expect((await db.pvs.toArray()).map(p=>p.id)).toEqual(['a'])
    expect((await db.stock.toArray()).map(s=>s.id)).toEqual(['s1']);expect(await db.interventions.count()).toBe(2)})
})

describe('ordre des statuts',()=>{
  it('un « en cours » en échec ne repasse jamais après un PV envoyé',async()=>{
    await db.statusops.add({intervention_id:'i1',status:'en_cours'});await db.statusops.add({intervention_id:'autre',status:'en_cours'});await db.outbox.put(pv('p1','u1'))
    const spy=vi.spyOn(db.statusops,'toArray').mockRejectedValueOnce(new Error('coupure'))
    expect(await sync()).toBe('coupure');spy.mockRestore()
    expect((await db.statusops.toArray()).map(o=>o.intervention_id)).toEqual(['autre'])
    await sync();const st=srv.writes.filter(w=>w.table==='interventions').map(w=>w.value.status);expect(st).toEqual(['terminee','en_cours'])})
})
