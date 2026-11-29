import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {describe,it,expect,vi,beforeEach} from 'vitest'
import {AuthRetryableFetchError} from '@supabase/supabase-js'

const auth=vi.hoisted(()=>({result:{data:{session:null},error:null} as any,signOut:vi.fn()}))
vi.mock('../src/lib/supabase',()=>({supabase:{auth:{getSession:async()=>auth.result,signOut:auth.signOut}}}))
import {db,openDb} from '../src/lib/db'
import {noteLegacyOwner} from '../src/lib/legacy'
import {AUTH_KEY} from '../src/lib/authKey'
import {logout,resolveUser,storedUser} from '../src/lib/session'

let store:Record<string,string>={},n=0
const login=(id:string)=>{store[AUTH_KEY]=JSON.stringify({access_token:'x',refresh_token:'r',user:{id,email:`${id}@x.fr`}})}
const iv=(id:string,assigned_to:string)=>({id,ref:null,client:'C'+id,address:null,city:null,postal_code:null,scheduled_at:'2026-11-14T08:00:00Z',status:'planifiee' as const,notes:null,assigned_to,details:null})
const pv=(id:string,tech_id:string)=>({id,intervention_id:'i1',tech_id,outcome:'ok' as const,work_done:'',started_at:'',ended_at:'',signature:'s',photos:[new Blob(['a'])]})
/** Base unique de l'ancienne version de l'app (schéma v4). */
async function legacy(fill:(d:any)=>Promise<unknown>){
  const d=new Dexie('terrain')
  d.version(4).stores({interventions:'id,scheduled_at,status',outbox:'id',stock:'id,barcode',activity:'day,synced',stockops:'++id',pvs:'id,intervention_id,ended_at',statusops:'++id'})
  await fill(d);d.close()}
let A='',B=''
beforeEach(async()=>{
  store={};n++;A=`a${n}`;B=`b${n}`;auth.signOut.mockReset()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>store[k]??null,setItem:(k:string,v:string)=>{store[k]=v},removeItem:(k:string)=>{delete store[k]}})
  vi.stubGlobal('confirm',vi.fn(()=>true))
  await Dexie.delete('terrain')})

describe('un téléphone, plusieurs comptes',()=>{
  it('chaque compte a ses propres données, et retrouve les siennes',async()=>{
    await openDb(A);await db.outbox.put(pv('p1',A));await db.activity.put({day:'2026-11-14',hours:7,km:1,fees:1,synced:0})
    await openDb(B);expect(await db.outbox.count()).toBe(0);expect(await db.activity.count()).toBe(0)
    await openDb(A);expect(await db.outbox.count()).toBe(1);expect((await db.activity.get('2026-11-14'))!.hours).toBe(7)})
  it('changement rapide de compte : le dernier demandé gagne',async()=>{await Promise.all([openDb(A),openDb(B)]);expect(db.owner).toBe(B)})
})

describe('reprise des données de l\'ancienne version',()=>{
  const fill=(d:any)=>Promise.all([d.table('interventions').add(iv('i1',A)),d.table('outbox').add(pv('p1',A)),d.table('statusops').add({intervention_id:'i1',status:'en_cours'}),
    d.table('stockops').add({item_id:'s1',n:1}),d.table('activity').bulkAdd([{day:'2026-11-14',hours:7,km:1,fees:1,synced:0},{day:'2026-11-13',hours:5,km:1,fees:1,synced:1}])])
  it('le compte connecté récupère tout ce qui n\'est pas envoyé, une seule fois',async()=>{
    await legacy(fill);noteLegacyOwner(A);await openDb(A)
    expect(await db.outbox.count()).toBe(1);expect((await db.outbox.get('p1'))!.photos).toHaveLength(1)
    expect(await db.statusops.count()).toBe(1);expect(await db.stockops.count()).toBe(1);expect(await db.interventions.count()).toBe(1)
    expect((await db.activity.toArray()).map(a=>a.day)).toEqual(['2026-11-14'])   // le reste sera rechargé du serveur
    expect(await Dexie.exists('terrain')).toBe(false)
    await openDb(B);await openDb(A);expect(await db.stockops.count()).toBe(1)})
  it('reprise interrompue après la copie : rien n\'est dupliqué, renvoyé ni écrasé',async()=>{
    await legacy(fill);noteLegacyOwner(A)
    // la suppression dans l'ancienne base échoue une fois, comme lors d'une coupure
    const original=IDBObjectStore.prototype.delete,clear=IDBObjectStore.prototype.clear
    const cut=function(this:IDBObjectStore){throw new Error('coupure '+this.name)}
    IDBObjectStore.prototype.delete=cut as any;IDBObjectStore.prototype.clear=cut as any
    try{expect(await openDb(A)).toMatch(/non reprises/)}finally{IDBObjectStore.prototype.delete=original;IDBObjectStore.prototype.clear=clear}
    expect(await db.stockops.count()).toBe(1)
    await db.stockops.clear();await db.outbox.clear()            // l'envoi a eu lieu
    const mine=await db.stockops.add({item_id:'nouveau',n:2})    // puis une nouvelle opération
    await openDb(B);expect(await openDb(A)).toBe('')             // redémarrage
    expect(await db.stockops.toArray()).toEqual([{id:mine,item_id:'nouveau',n:2}]);expect(await db.outbox.count()).toBe(0)
    expect(await Dexie.exists('terrain')).toBe(false)})
  it('un autre compte ne récupère rien, et le vrai propriétaire ne perd rien',async()=>{
    await legacy(fill);noteLegacyOwner(A);await openDb(B)
    for(const t of db.tables)expect(await t.count(),t.name).toBe(0)
    noteLegacyOwner(B)   // redémarrage : la première note ne change pas
    await openDb(A);expect(await db.outbox.count()).toBe(1);expect(await db.stockops.count()).toBe(1)})
  it('propriétaire inconnu : les données désignent leur compte',async()=>{
    await legacy(fill);noteLegacyOwner(null);await openDb(B);expect(await db.statusops.count()).toBe(0)
    await openDb(A);expect(await db.statusops.count()).toBe(1)})
  it('les PV suivent toujours leur auteur',async()=>{
    await legacy(d=>d.table('outbox').bulkAdd([pv('pa',A),pv('pb',B)]));noteLegacyOwner(A)
    await openDb(A);expect((await db.outbox.toArray()).map(p=>p.id)).toEqual(['pa'])
    await openDb(B);expect((await db.outbox.toArray()).map(p=>p.id)).toEqual(['pb']);expect(await Dexie.exists('terrain')).toBe(false)})
})

describe('session',()=>{
  it('hors ligne avec un jeton expiré : l\'utilisateur reste reconnu',async()=>{
    login(A);auth.result={data:{session:null},error:new AuthRetryableFetchError('Failed to fetch',0)}
    expect(await resolveUser()).toEqual({id:A,email:`${A}@x.fr`})})
  it('session réellement terminée → déconnecté',async()=>{login(A);auth.result={data:{session:null},error:null};expect(await resolveUser()).toBeNull()})
  it('stockage vide ou abîmé → aucun utilisateur',()=>{expect(storedUser()).toBeNull();store[AUTH_KEY]='{oups';expect(storedUser()).toBeNull();store[AUTH_KEY]='{"user":{}}';expect(storedUser()).toBeNull()})
})

describe('déconnexion',()=>{
  beforeEach(async()=>{login(A);await openDb(A);await db.interventions.put(iv('i1',A));await db.pvs.put({id:'x',intervention_id:'i1',outcome:'ok',ended_at:'',photo_paths:[]})
    auth.signOut.mockImplementation(async()=>{delete store[AUTH_KEY];return{error:null}})})
  it('efface les données consultées mais garde ce qui n\'est pas envoyé',async()=>{
    await db.outbox.put(pv('p1',A));await db.activity.bulkPut([{day:'1',hours:1,km:0,fees:0,synced:0},{day:'2',hours:1,km:0,fees:0,synced:1}])
    expect(await logout()).toBe('');expect(auth.signOut).toHaveBeenCalledWith({scope:'local'});expect(confirm).toHaveBeenCalled()
    expect(await db.interventions.count()).toBe(0);expect(await db.pvs.count()).toBe(0);expect(await db.outbox.count()).toBe(1)
    expect((await db.activity.toArray()).map(a=>a.day)).toEqual(['1'])})
  it('rien en attente → pas de question ; refus → on reste connecté',async()=>{
    await logout();expect(confirm).not.toHaveBeenCalled()
    auth.signOut.mockClear();vi.stubGlobal('confirm',vi.fn(()=>false));await db.outbox.put(pv('p1',A));await logout();expect(auth.signOut).not.toHaveBeenCalled()})
  it('hors ligne : fonctionne quand la session locale est bien retirée',async()=>{
    auth.signOut.mockImplementation(async()=>{delete store[AUTH_KEY];return{error:new AuthRetryableFetchError('Failed to fetch',0)}})
    expect(await logout()).toBe('');expect(await db.interventions.count()).toBe(0)})
  it('échec réel → message, données conservées',async()=>{
    auth.signOut.mockImplementation(async()=>({error:{message:'boom'}}));expect(await logout()).toBe('boom');expect(await db.interventions.count()).toBe(1)})
})
