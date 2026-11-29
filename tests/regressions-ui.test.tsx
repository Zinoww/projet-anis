// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest'
import {render,screen,cleanup,waitFor,fireEvent} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'

const fx=vi.hoisted(()=>({data:{} as Record<string,any[]>,inserts:[] as any[],uid:'u1',onAuth:null as any,gate:Promise.resolve() as Promise<void>}))
vi.mock('qrcode',()=>({default:{toDataURL:async()=>''}}))
vi.mock('../src/lib/supabase',()=>{
  const from=(t:string)=>{const eqs:[string,unknown][]=[];let write=false
    const rows=()=>(fx.data[t]??[]).filter(r=>eqs.every(([k,v])=>r[k]===v))
    const q:any={select:()=>q,order:()=>q,limit:()=>q,eq:(k:string,v:unknown)=>{eqs.push([k,v]);return q},
      update:()=>{write=true;return q},upsert:()=>{write=true;return q},insert:(v:any)=>{write=true;fx.inserts.push(v);return q},
      single:async()=>({data:rows()[0]??null,error:null}),maybeSingle:async()=>({data:rows()[0]??null,error:null}),
      then:(a:any,b:any)=>Promise.resolve({data:write?null:rows(),error:null}).then(a,b)}
    return q}
  const session=()=>({user:{id:fx.uid,email:`${fx.uid}@x.fr`}})
  return{supabase:{from,rpc:async()=>({error:null}),auth:{getSession:async()=>{await fx.gate;return{data:{session:session()}}},
    onAuthStateChange:(cb:any)=>{fx.onAuth=(uid:string)=>{fx.uid=uid;cb('SIGNED_IN',session())};return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})}}}})
import {db,openUserDb,TerrainDB} from '../src/lib/db'
import App from '../src/App'

const iv=(id:string,client:string,assigned_to:string)=>({id,ref:null,client,address:null,city:null,scheduled_at:new Date().toISOString(),status:'planifiee' as const,notes:null,assigned_to})
const show=(path:string)=>render(<MemoryRouter initialEntries={[path]}><App/></MemoryRouter>)
beforeEach(async()=>{
  localStorage.clear();fx.inserts=[];fx.uid='u1';fx.gate=Promise.resolve()
  fx.data={profiles:[{id:'u1',role:'admin',full_name:'Admin'}],interventions:[iv('i1','Mme Martin','u1'),iv('i2','M. Durand','u2')],
    invoices:[{id:'a',tech_id:'u1',number:'F-2026-0004',client:'Mon client',amount:10,created_at:''},{id:'b',tech_id:'u2',number:'F-2026-0009',client:'Client collègue',amount:20,created_at:''}],
    documents:[{id:'d1',tech_id:'u1',title:'Mon Kbis',type:'Autre'},{id:'d2',tech_id:'u2',title:'Kbis collègue',type:'Autre'}]}
  for(const u of['u2','u1']){await openUserDb(u,false);await Promise.all(db.tables.map(t=>t.clear()))}
  await db.interventions.bulkPut(fx.data.interventions)})
afterEach(()=>{cleanup();vi.restoreAllMocks()})

describe('montants',()=>{
  const bill=async(amount:string)=>{show('/m/factures');fireEvent.click(await screen.findByText('+ Nouvelle facture'))
    fireEvent.change(screen.getByLabelText('Client'),{target:{value:'X'}});fireEvent.change(screen.getByLabelText('Montant (€)'),{target:{value:amount}});fireEvent.click(screen.getByText('Créer la facture'))}
  it('facture à virgule : montant exact et numéro suivant du titulaire',async()=>{
    await bill('1250,50');await waitFor(()=>expect(fx.inserts).toEqual([expect.objectContaining({amount:1250.5,tech_id:'u1',number:expect.stringMatching(/-0005$/)})]))})
  it('montant invalide : aucune facture créée',async()=>{await bill('abc');expect(await screen.findByText(/Montant invalide/)).toBeTruthy();expect(fx.inserts).toEqual([])})
  it('activité à virgule enregistrée ; valeur invalide refusée',async()=>{
    show('/act');const h=await screen.findByLabelText('Heures travaillées')
    fireEvent.change(h,{target:{value:'abc'}});fireEvent.click(screen.getByText('Enregistrer'));expect(await screen.findByText(/Valeur invalide/)).toBeTruthy();expect(await db.activity.count()).toBe(0)
    fireEvent.change(h,{target:{value:'7,5'}});fireEvent.click(screen.getByText('Enregistrer'));await waitFor(async()=>expect((await db.activity.toArray())[0]?.hours).toBe(7.5))})
})

describe("écrans personnels d'un administrateur",()=>{
  it('« Mes factures » et « Mes documents » ne montrent que les siens',async()=>{
    show('/m/factures');await screen.findByText('Mon client');expect(screen.queryByText('Client collègue')).toBeNull();cleanup()
    show('/m/documents');await screen.findByText('Mon Kbis');expect(screen.queryByText('Kbis collègue')).toBeNull()})
  it("« Mes interventions » : les siennes ; « Suivi des interventions » : toute l'équipe",async()=>{
    show('/');await screen.findByText('Mme Martin');expect(screen.queryByText('M. Durand')).toBeNull();cleanup()
    show('/m/interventions');expect(await screen.findByText('M. Durand')).toBeTruthy()})
})

describe('changement de compte',()=>{
  it("l'écran du nouvel utilisateur n'affiche pas les PV en attente du précédent",async()=>{
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false)
    await db.outbox.put({id:'p1',intervention_id:'i1',tech_id:'u1',outcome:'ok',work_done:'',started_at:'',ended_at:'',signature:'x',photos:[]})
    show('/me');await screen.findByText('1 PV à envoyer')
    fx.onAuth('u2');await screen.findByText('u2@x.fr');await screen.findByText('0 PV à envoyer');expect(screen.queryByText('1 PV à envoyer')).toBeNull()})
})

describe('démarrage après la mise à jour',()=>{
  it("un événement reçu avant getSession compte comme session restaurée : la saisie en attente est reprise",async()=>{
    await openUserDb('u2',false);localStorage.clear()
    const old=new TerrainDB('terrain',null);await old.activity.put({day:'2026-11-14',hours:7,km:0,fees:0,synced:0});old.close()
    let release=()=>{};fx.gate=new Promise<void>(r=>{release=r})
    show('/me');await waitFor(()=>expect(fx.onAuth).toBeTruthy());fx.onAuth('u1');await screen.findByText('u1@x.fr')
    expect(localStorage.getItem('terrain.legacyOwner')).toBe('u1');expect((await db.activity.get('2026-11-14'))?.hours).toBe(7);release()})
})

describe('brouillon de PV',()=>{
  const draft={intervention_id:'i1',outcome:'ko' as const,work_done:'Vanne à commander',started_at:'2026-11-14T08:00:00Z',signature:'data:image/png;base64,AAAA',photos:[]}
  it('le texte saisi survit à un rechargement',async()=>{
    show('/i/i1');fireEvent.change(await screen.findByPlaceholderText(/Travaux réalisés/),{target:{value:'Joint remplacé'}})
    await waitFor(async()=>expect((await db.drafts.get('i1'))?.work_done).toBe('Joint remplacé'))
    cleanup();show('/i/i1');expect(await screen.findByDisplayValue('Joint remplacé')).toBeTruthy()})
  it('quitter l\'écran juste après la frappe ne perd rien',async()=>{
    show('/i/i1');fireEvent.change(await screen.findByPlaceholderText(/Travaux réalisés/),{target:{value:'Dernier mot'}});cleanup()
    show('/i/i1');expect(await screen.findByDisplayValue('Dernier mot')).toBeTruthy()})
  it('ouvrir une intervention sans rien saisir ne crée pas de brouillon',async()=>{show('/i/i1');await screen.findByText('Valider le PV');expect(await db.drafts.count()).toBe(0)})
  it('validation (double clic) : un seul PV, complet, et brouillon supprimé',async()=>{
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false);await db.drafts.put(draft)
    show('/i/i1');await screen.findByDisplayValue('Vanne à commander');const b=screen.getByText('Valider le PV');fireEvent.click(b);fireEvent.click(b)
    await waitFor(async()=>expect(await db.drafts.count()).toBe(0))
    const out=await db.outbox.toArray();expect(out).toHaveLength(1);expect(out[0]).toMatchObject({...draft,tech_id:'u1'});expect((await db.interventions.get('i1'))!.status).toBe('a_replanifier')})
  it("si l'enregistrement échoue, le brouillon est conservé et l'erreur affichée",async()=>{
    await db.drafts.put(draft);show('/i/i1');await screen.findByDisplayValue('Vanne à commander')
    vi.spyOn(db.outbox,'put').mockRejectedValue(new Error('espace plein'));fireEvent.click(screen.getByText('Valider le PV'))
    expect(await screen.findByText(/PV non enregistré/)).toBeTruthy();expect(await db.drafts.count()).toBe(1)})
})
