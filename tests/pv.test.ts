import 'fake-indexeddb/auto'
import {describe,it,expect,beforeEach} from 'vitest'
import {db,openDb,type Draft} from '../src/lib/db'
import {saveDraft,submitPv} from '../src/lib/pv'
const draft:Draft={intervention_id:'i1',pv_id:'pv-1',outcome:'ko',work_done:'Absent',signature:'sig',started_at:'2026-11-29T08:00:00Z'}
beforeEach(async()=>{
  await openDb('u1');await Promise.all(db.tables.map(t=>t.clear()));await db.drafts.put(draft)
  await db.interventions.put({id:'i1',ref:null,client:'C',address:null,city:null,postal_code:null,scheduled_at:'2026-11-29T08:00:00Z',status:'en_cours',notes:null,assigned_to:'u1',details:null})
  await db.draftphotos.bulkAdd([{intervention_id:'i1',blob:new Blob(['a'])},{intervention_id:'autre',blob:new Blob(['x'])},{intervention_id:'i1',blob:new Blob(['bb'])}])})

describe('validation du PV',()=>{
  it('reprend les photos de CETTE intervention dans l\'ordre, change le statut, efface le brouillon',async()=>{
    await submitPv(db,draft)
    const pv=(await db.outbox.get('pv-1'))!;expect(pv.photos.map(p=>p.size)).toEqual([1,2]);expect(pv.tech_id).toBe('u1')
    expect((await db.interventions.get('i1'))!.status).toBe('a_replanifier');expect(await db.drafts.count()).toBe(0)
    expect((await db.draftphotos.toArray()).map(p=>p.intervention_id)).toEqual(['autre'])})
  it('deux validations en même temps → un seul PV, photos intactes',async()=>{
    const r=await Promise.allSettled([submitPv(db,draft),submitPv(db,draft)])
    expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect((await db.outbox.toArray()).map(p=>p.photos.length)).toEqual([2])})
  it('onglet périmé : modifier après validation ailleurs ne recrée pas le brouillon',async()=>{
    await submitPv(db,draft);await expect(saveDraft(db,{...draft,work_done:'périmé'},false)).rejects.toThrow(/autre onglet/)
    expect(await db.drafts.count()).toBe(0)})
  it('deux onglets neufs : le second n\'écrase pas le brouillon du premier',async()=>{
    await expect(saveDraft(db,{...draft,pv_id:'pv-2'},true)).rejects.toThrow(/autre onglet/);expect((await db.drafts.get('i1'))!.pv_id).toBe('pv-1')})
  it('enregistrement normal : création puis modification',async()=>{
    await db.drafts.clear();await saveDraft(db,draft,true);await saveDraft(db,{...draft,work_done:'b'},false);expect((await db.drafts.get('i1'))!.work_done).toBe('b')})
  it('validé ailleurs puis déjà envoyé : un ancien écran ne peut pas écraser le PV',async()=>{
    await submitPv(db,draft);await db.outbox.clear();await expect(submitPv(db,draft)).rejects.toThrow(/déjà été validé/);expect(await db.outbox.count()).toBe(0)})
})
