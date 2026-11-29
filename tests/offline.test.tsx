// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest'
import {render,screen,cleanup,waitFor,fireEvent,act} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {AuthRetryableFetchError} from '@supabase/supabase-js'

const auth=vi.hoisted(()=>({session:(async()=>({data:{session:null},error:null})) as()=>Promise<any>,emit:(_e:string,_s:any)=>{}}))
vi.mock('../src/lib/supabase',()=>({supabase:{auth:{getSession:()=>auth.session(),signOut:async()=>({error:null}),
  onAuthStateChange:(f:any)=>{auth.emit=f;return{data:{subscription:{unsubscribe(){}}}}}}}}))
import {db,openDb} from '../src/lib/db'
import {AUTH_KEY} from '../src/lib/authKey'
import App from '../src/App'

const iv=(id:string,client:string,days:number,status='planifiee')=>{const d=new Date();d.setDate(d.getDate()+days);d.setHours(9,0,0,0)
  return{id,ref:null,client,address:null,city:'Rouen',postal_code:null,scheduled_at:d.toISOString(),status:status as 'planifiee',notes:null,assigned_to:'u1',details:null}}
const show=(path:string)=>render(<MemoryRouter initialEntries={[path]}><App/></MemoryRouter>)
const draft=(x={})=>({intervention_id:'i1',pv_id:'pv-1',outcome:'ok' as const,work_done:'Vanne remplacée',signature:'data:image/png;base64,AAAA',started_at:'2026-11-29T08:00:00Z',...x})
beforeEach(async()=>{
  vi.spyOn(navigator,'onLine','get').mockReturnValue(false);localStorage.clear()
  localStorage.setItem(AUTH_KEY,JSON.stringify({user:{id:'u1',email:'tech@x.fr'}}))
  auth.session=async()=>({data:{session:null},error:new AuthRetryableFetchError('Failed to fetch',0)})
  await openDb('u1');await Promise.all(db.tables.map(t=>t.clear()))
  await db.interventions.bulkPut([iv('i1','Mme Lefèvre',0),iv('i2','M. Retard',-3),iv('i3','Mme Replanif',-2,'a_replanifier'),iv('i4','M. Fini',-1,'terminee')])})
afterEach(()=>{cleanup();vi.restoreAllMocks()})

describe('démarrage hors ligne',()=>{
  it('affiche les interventions sans attendre le réseau',async()=>{
    auth.session=()=>new Promise(()=>{});show('/');expect(await screen.findByText('Mme Lefèvre')).toBeTruthy()})
  it('jeton expiré : pas d\'écran de connexion, même après l\'événement INITIAL_SESSION vide',async()=>{
    show('/');await screen.findByText('Mme Lefèvre');await act(async()=>{auth.emit('INITIAL_SESSION',null)})
    expect(screen.queryByText('Se connecter')).toBeNull()})
  it('vraie déconnexion → écran de connexion',async()=>{
    show('/');await screen.findByText('Mme Lefèvre');await act(async()=>{auth.emit('SIGNED_OUT',null)})
    expect(await screen.findByText('Se connecter')).toBeTruthy()})
  it('changement de compte : les données du premier ne s\'affichent plus',async()=>{
    show('/');await screen.findByText('Mme Lefèvre');await act(async()=>{auth.emit('SIGNED_IN',{user:{id:'u2',email:'b@x.fr'}})})
    expect(await screen.findByText('Aucune intervention ici.')).toBeTruthy();expect(screen.queryByText('Mme Lefèvre')).toBeNull()})
})

describe('interventions en retard',()=>{
  it('onglet dédié : passées et non terminées',async()=>{
    show('/');fireEvent.click(await screen.findByText(/En retard/));expect(await screen.findByText('M. Retard')).toBeTruthy()
    expect(screen.getByText('Mme Replanif')).toBeTruthy();expect(screen.queryByText('M. Fini')).toBeNull();expect(screen.queryByText('Mme Lefèvre')).toBeNull()})
})

describe('procès-verbal',()=>{
  const field=()=>screen.findByPlaceholderText(/Travaux réalisés/) as Promise<HTMLTextAreaElement>
  it('le brouillon survit à la fermeture de l\'écran',async()=>{
    show('/i/i1');fireEvent.change(await field(),{target:{value:'Chaudière purgée'}})
    await waitFor(async()=>expect((await db.drafts.get('i1'))?.work_done).toBe('Chaudière purgée'));cleanup()
    show('/i/i1');expect((await field()).value).toBe('Chaudière purgée')})
  it('ouvrir une intervention sans rien saisir ne crée pas de brouillon',async()=>{show('/i/i1');await field();expect(await db.drafts.count()).toBe(0)})
  it('double appui sur Valider → un seul PV, brouillon effacé',async()=>{
    await db.drafts.put(draft());show('/i/i1');await waitFor(async()=>expect((await field()).value).toBe('Vanne remplacée'))
    const b=screen.getByText('Valider le PV');fireEvent.click(b);fireEvent.click(b)
    await waitFor(async()=>expect(await db.drafts.count()).toBe(0))
    const out=await db.outbox.toArray();expect(out).toHaveLength(1);expect(out[0]).toMatchObject({id:'pv-1',work_done:'Vanne remplacée',tech_id:'u1',started_at:'2026-11-29T08:00:00Z'})
    expect((await db.interventions.get('i1'))!.status).toBe('terminee')})
  it('un PV refusé par le serveur affiche sa raison',async()=>{
    await db.outbox.put({id:'p1',intervention_id:'i1',tech_id:'u1',outcome:'ok',work_done:'',started_at:'',ended_at:new Date().toISOString(),signature:'x',photos:[],error:'intervention supprimée'})
    show('/pv');expect(await screen.findByText(/intervention supprimée/)).toBeTruthy()})
})
