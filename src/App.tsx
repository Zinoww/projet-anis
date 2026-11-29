import {useEffect,useState} from 'react'
import {NavLink,Route,Routes,Navigate,Link,useLocation,useNavigate,useParams} from 'react-router-dom'
import {useLiveQuery} from 'dexie-react-hooks'
import {supabase} from './lib/supabase'
import {db,openDb,type Intervention} from './lib/db'
import {noteLegacyOwner} from './lib/legacy'
import {logout,resolveUser,storedUser,type AppUser} from './lib/session'
import {sync} from './lib/sync'
import {PvForm} from './PvForm'
import {Scanner,Activity,PVs} from './Extra'
import Main from './AppMain'

const day=(s:string)=>new Date(s).toLocaleDateString('sv')
const label:Record<string,string>={planifiee:'Planifiée',en_cours:'En cours',terminee:'Terminée',a_replanifier:'À replanifier'}
export const Chip=({s}:{s:string})=><span className={`chip ${s}`}>{label[s]}</span>

function Login(){
  const[email,setE]=useState(''),[pw,setP]=useState(''),[err,setErr]=useState('')
  const go=async(up:boolean)=>{setErr('');const f=up?supabase.auth.signUp:supabase.auth.signInWithPassword
    const{error}=await f.call(supabase.auth,{email,password:pw});if(error)setErr(error.message)}
  return <main><h1>Terrain</h1>
    <label>E-mail<input type="email" value={email} onChange={e=>setE(e.target.value)} autoComplete="email"/></label>
    <label>Mot de passe<input type="password" value={pw} onChange={e=>setP(e.target.value)} autoComplete="current-password"/></label>
    {err&&<p className="err">{err}</p>}
    <button onClick={()=>go(false)}>Se connecter</button><p/>
    <button className="ghost" onClick={()=>go(true)}>Créer un compte</button></main>
}

export function Item({i}:{i:Intervention}){
  const at=new Date(i.scheduled_at),today=day(i.scheduled_at)===day(new Date().toISOString())
  return <Link className="card" to={`/i/${i.id}`}><div className="row"><b>{i.client}</b><Chip s={i.status}/></div>
    <div className="mute">{today?'':`${at.toLocaleDateString('fr',{day:'numeric',month:'short'})} · `}{at.toLocaleTimeString('fr',{hour:'2-digit',minute:'2-digit'})} · {[i.address,i.city].filter(Boolean).join(', ')}</div></Link>
}

function List(){
  const all=useLiveQuery(()=>db.interventions.orderBy('scheduled_at').toArray(),[])??[]
  const[tab,setTab]=useState<'today'|'late'|'next'|'done'>('today'),[q,setQ]=useState('')
  const t=day(new Date().toISOString())
  const late=all.filter(i=>day(i.scheduled_at)<t&&i.status!=='terminee').length
  const rows=all.filter(i=>{const d=day(i.scheduled_at),done=i.status==='terminee'
    const ok={done,today:d===t&&!done,late:d<t&&!done,next:d>t&&!done}[tab]
    return ok&&`${i.client} ${i.city} ${i.ref}`.toLowerCase().includes(q.toLowerCase())})
  return <main><h1>Mes interventions</h1>
    <input placeholder="Rechercher : client, ville, référence" value={q} onChange={e=>setQ(e.target.value)}/>
    <div className="tabs">{(['today','late','next','done'] as const).map(k=><button key={k} className={tab===k?'on':''} onClick={()=>setTab(k)}>{{today:"Aujourd'hui",late:late?`En retard (${late})`:'En retard',next:'À venir',done:'Terminées'}[k]}</button>)}</div>
    {rows.length?rows.map(i=><Item key={i.id} i={i}/>):<p className="mute">Aucune intervention ici.</p>}</main>
}

export function Calendar({status}:{status?:string}={}){
  const all=(useLiveQuery(()=>db.interventions.toArray(),[])??[]).filter(i=>!status||i.status===status)
  const[m,setM]=useState(()=>{const d=new Date();d.setDate(1);return d}),[sel,setSel]=useState(day(new Date().toISOString()))
  const first=(m.getDay()+6)%7,n=new Date(m.getFullYear(),m.getMonth()+1,0).getDate()
  const key=(d:number)=>day(new Date(m.getFullYear(),m.getMonth(),d,12).toISOString())
  const by=new Map<string,Set<string>>();all.forEach(i=>{const d=day(i.scheduled_at);by.set(d,(by.get(d)??new Set()).add(i.status))})
  const act=new Set((useLiveQuery(()=>db.activity.toArray(),[])??[]).map(a=>a.day))
  const mv=(k:number)=>setM(new Date(m.getFullYear(),m.getMonth()+k,1))
  return <main><h1>Calendrier</h1><div className="row"><button className="ghost" onClick={()=>mv(-1)}>‹</button>
    <b>{m.toLocaleDateString('fr',{month:'long',year:'numeric'})}</b><button className="ghost" onClick={()=>mv(1)}>›</button></div><p/>
    <div className="cal">{['L','M','M','J','V','S','D'].map((d,i)=><b key={i}>{d}</b>)}
      {Array.from({length:first}).map((_,i)=><span key={'e'+i}/>)}
      {Array.from({length:n},(_,i)=>i+1).map(d=><button key={d} className={`day ${key(d)===sel?'sel':''}`} onClick={()=>setSel(key(d))}>{d}<span className="dots">{[...(by.get(key(d))??[])].map(s=><i key={s} className={s}/>)}</span>{act.has(key(d))&&<u/>}</button>)}</div>
    <div className="legend">{[['planifiee','Planifiée'],['en_cours','En cours'],['terminee','Terminée'],['a_replanifier','À replanifier']].map(([k,l])=><span key={k}><i className={k}/>{l}</span>)}<span><u/>Activité déclarée</span></div>
    <h2>{new Date(sel+'T12:00').toLocaleDateString('fr',{weekday:'long',day:'numeric',month:'long'})}</h2>
    {all.filter(i=>day(i.scheduled_at)===sel).map(i=><Item key={i.id} i={i}/>)}
    {!all.some(i=>day(i.scheduled_at)===sel)&&<p className="mute">Rien de prévu ce jour-là.</p>}</main>
}

function Detail(){
  const{id}=useParams(),nav=useNavigate()
  const it=useLiveQuery(()=>db.interventions.get(id!),[id])
  const pending=useLiveQuery(()=>db.outbox.filter(p=>p.intervention_id===id).count(),[id])
  if(!it)return <main><p className="mute">Chargement…</p></main>
  const start=async()=>{
    await db.transaction('rw',db.interventions,db.statusops,async()=>{
      await db.interventions.update(it.id,{status:'en_cours'});await db.statusops.add({intervention_id:it.id,status:'en_cours'})})
    sync()}
  const detailRows=Object.entries(it.details??{}).filter(([,value])=>value!==null&&value!==''&&value!==undefined)
  return <main><button className="ghost" onClick={()=>nav(-1)}>‹ Retour</button><h1>{it.client}</h1>
    <p className="mute">{[it.address,it.city,it.postal_code].filter(Boolean).join(', ')}</p>
    <Chip s={it.status}/>
    {it.ref&&<p><b>Référence dossier :</b> {it.ref}</p>}
    {it.notes&&<p><b>Notes administratives :</b> {it.notes}</p>}
    {detailRows.length>0&&<div className="card"><h2>Détails de l'intervention</h2>
      {detailRows.map(([label,value])=><p key={label}><b>{label.replace(/_/g,' ').replace(/^\w/, (c:string)=>c.toUpperCase())} :</b> {String(value)}</p>)}
    </div>}
    {pending?<p className="mute">PV enregistré, en attente de réseau.</p>:it.status==='terminee'?<p className="mute">Intervention terminée.</p>:<>
      {it.status==='planifiee'&&<><p/><button onClick={start}>Démarrer l'intervention</button></>}
      <PvForm key={it.id} id={it.id}/></>}</main>
}

function Profile({s}:{s:{user:AppUser}}){
  const n=useLiveQuery(()=>db.outbox.count(),[])??0,[msg,setMsg]=useState('')
  return <main><h1>Profil</h1><div className="card"><b>{s.user.email}</b><div className="mute">{n} PV à envoyer</div></div>
    <button onClick={async()=>setMsg((await sync())??'Synchronisé.')}>Synchroniser maintenant</button><p className="mute">{msg}</p><Link className="btn" to="/m">Ouvrir l'application principale</Link><p/>
    <button className="ghost" onClick={async()=>setMsg(await logout())}>Se déconnecter</button></main>
}

/** Utilisateur courant. undefined = pas encore connu ; null = déconnecté.
 *  On part de la session enregistrée pour démarrer tout de suite, même sans réseau. */
function useUser():AppUser|null|undefined{
  const[user,setUser]=useState<AppUser|null|undefined>(()=>storedUser()??undefined)
  useEffect(()=>{
    noteLegacyOwner(storedUser()?.id??null)
    let alive=true,known=false
    const set=(x:AppUser|null)=>{if(alive)setUser(p=>p&&x&&p.id===x.id&&p.email===x.email?p:x)}
    const{data}=supabase.auth.onAuthStateChange((event,session)=>{
      // INITIAL_SESSION vide peut simplement vouloir dire « pas de réseau » : resolveUser() tranche.
      if(session){known=true;set({id:session.user.id,email:session.user.email})}
      else if(event==='SIGNED_OUT'){known=true;set(null)}})
    resolveUser().then(x=>{if(!known)set(x)},()=>{if(!known)set(storedUser())})
    return()=>{alive=false;data.subscription.unsubscribe()}
  },[])
  return user
}

function Shell({user,warning}:{user:AppUser;warning:string}){
  const[online,setOn]=useState(navigator.onLine),inMain=useLocation().pathname.startsWith('/m'),s={user}
  useEffect(()=>{sync();const f=()=>{setOn(navigator.onLine);sync()}
    addEventListener('online',f);addEventListener('offline',f);const t=setInterval(sync,60000)
    return()=>{removeEventListener('online',f);removeEventListener('offline',f);clearInterval(t)}},[])
  return <>{!online&&<div className="banner">Hors ligne : vos PV seront envoyés au retour du réseau</div>}
    {warning&&<div className="banner">{warning}</div>}
    <Routes><Route path="/" element={<List/>}/><Route path="/pv" element={<PVs/>}/><Route path="/cal" element={<Calendar/>}/><Route path="/m/*" element={<Main s={s}/>}/><Route path="/i/:id" element={<Detail/>}/><Route path="/scan" element={<Scanner/>}/><Route path="/act" element={<Activity/>}/><Route path="/me" element={<Profile s={s}/>}/><Route path="*" element={<Navigate to="/"/>}/></Routes>
    {!inMain&&<nav className="nav"><NavLink to="/" end>Interventions</NavLink><NavLink to="/pv">PV</NavLink><NavLink to="/cal">Calendrier</NavLink><NavLink to="/scan">Scanner</NavLink><NavLink to="/act">Activité</NavLink><NavLink to="/me">Profil</NavLink></nav>}</>
}

export default function App(){
  const user=useUser(),uid=user?.id
  const[opened,setOpened]=useState<{uid:string;warning:string}|null>(null),[err,setErr]=useState('')
  useEffect(()=>{if(!uid)return
    let alive=true;setErr('')
    openDb(uid).then(warning=>{if(alive)setOpened({uid,warning})},e=>{if(alive)setErr(e instanceof Error?e.message:String(e))})
    return()=>{alive=false}},[uid])
  if(user===null)return <Login/>
  if(err)return <main><h1>Terrain</h1><p className="err">Stockage du téléphone inaccessible : {err}</p></main>
  // Rien ne s'affiche tant que la base de CE compte n'est pas ouverte ; key = écrans remis à zéro d'un compte à l'autre.
  if(!user||opened?.uid!==user.id)return <main><p className="mute">Chargement…</p></main>
  return <Shell key={user.id} user={user} warning={opened.warning}/>
}
