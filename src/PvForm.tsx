import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {useNavigate} from 'react-router-dom'
import {useLiveQuery} from 'dexie-react-hooks'
import {db,type Draft,type Outcome} from './lib/db'
import {saveDraft,submitPv} from './lib/pv'
import {compress,sync} from './lib/sync'

const newDraft=(id:string):Draft=>({intervention_id:id,pv_id:crypto.randomUUID(),outcome:'ok',work_done:'',signature:null,started_at:new Date().toISOString()})
const reason=(e:unknown)=>e instanceof Error?e.message:String(e)

function Sign({initial,onChange}:{initial:string|null;onChange:(d:string|null)=>void}){
  const ref=useRef<HTMLCanvasElement>(null),on=useRef(false)
  const ctx=()=>ref.current!.getContext('2d')!
  useEffect(()=>{ // redessine la signature du brouillon
    if(!initial)return
    const img=new Image();img.onload=()=>ref.current?.getContext('2d')?.drawImage(img,0,0);img.src=initial
  },[]) // uniquement à l'ouverture : ensuite, c'est le canevas qui fait foi
  const pos=(e:PointerEvent)=>{const c=ref.current!,r=c.getBoundingClientRect();return[(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]}
  return <div><canvas ref={ref} width={600} height={300} className="sign" style={{touchAction:'none'}}
    onPointerDown={e=>{on.current=true;const[x,y]=pos(e);ctx().beginPath();ctx().moveTo(x,y);ref.current!.setPointerCapture(e.pointerId)}}
    onPointerMove={e=>{if(!on.current)return;const[x,y]=pos(e),c=ctx();c.lineWidth=4;c.lineCap='round';c.strokeStyle='#14232b';c.lineTo(x,y);c.stroke()}}
    onPointerUp={()=>{on.current=false;onChange(ref.current!.toDataURL('image/png'))}}/>
    <button type="button" className="ghost" onClick={()=>{ctx().clearRect(0,0,600,300);onChange(null)}}>Effacer la signature</button></div>
}

function Photo({blob,n,onDelete}:{blob:Blob;n:number;onDelete:()=>void}){
  const[url,setUrl]=useState('')
  useEffect(()=>{const u=URL.createObjectURL(blob);setUrl(u);return()=>URL.revokeObjectURL(u)},[blob])
  return <span className="photo">{url&&<img src={url} alt={`Photo ${n}`}/>}<button type="button" onClick={onDelete} aria-label={`Supprimer la photo ${n}`}>✕</button></span>
}

/** Saisie du PV. Chaque modification est enregistrée sur le téléphone : fermer l'écran ne fait rien perdre. */
export function PvForm({id}:{id:string}){
  const nav=useNavigate()
  const[draft,setDraft]=useState<Draft|null>(null),[err,setErr]=useState(''),[adding,setAdding]=useState(false),[sending,setSending]=useState(false)
  const locked=useRef(false),saving=useRef<Promise<boolean>>(Promise.resolve(true)),isNew=useRef(true)
  const photos=useLiveQuery(()=>db.draftphotos.where('intervention_id').equals(id).sortBy('id'),[id])??[]
  useEffect(()=>{let alive=true
    db.drafts.get(id).then(d=>{if(alive){isNew.current=!d;setDraft(d??newDraft(id))}},e=>{if(alive)setErr(`Brouillon illisible : ${reason(e)}`)})
    return()=>{alive=false}},[id])
  if(!draft)return err?<p className="err">{err}</p>:<p className="mute">Chargement…</p>

  /** Retourne false si l'enregistrement a échoué. */
  const change=(x:Partial<Draft>):Promise<boolean>=>{
    const next={...draft,...x};setDraft(next)
    saving.current=saveDraft(db,next,isNew.current).then(()=>{isNew.current=false;return true},e=>{setErr(`Brouillon non enregistré : ${reason(e)}`);return false})
    return saving.current}
  const add=async(files:File[])=>{
    if(!files.length)return
    const d=db;setErr('');setAdding(true)
    if(!(await change({})))return setAdding(false)
    for(const f of files){
      try{await d.draftphotos.add({intervention_id:id,blob:await compress(f)})}
      catch(e:unknown){setErr(`Photo « ${f.name} » non ajoutée : ${reason(e)}`)}}
    setAdding(false)}
  const remove=(photoId:number)=>db.draftphotos.delete(photoId).catch(e=>setErr(`Photo non supprimée : ${reason(e)}`))
  const save=async()=>{
    if(locked.current)return
    if(!draft.signature)return setErr('La signature du client est obligatoire.')
    locked.current=true;setSending(true);setErr('') // verrou immédiat : un double appui ne passe pas
    try{
      if(!(await saving.current))throw new Error('Le brouillon n\'a pas pu être enregistré : le PV n\'est pas validé.')
      await submitPv(db,draft);sync();nav('/')}
    catch(e:unknown){setErr(reason(e));locked.current=false;setSending(false)}}

  return <><h2>Procès-verbal</h2>
    <select value={draft.outcome} onChange={e=>change({outcome:e.target.value as Outcome})}><option value="ok">Intervention réussie</option><option value="ko">Impossible, à replanifier</option></select>
    <textarea rows={4} placeholder="Travaux réalisés, remarques…" value={draft.work_done} onChange={e=>change({work_done:e.target.value})}/>
    <input type="file" accept="image/*" capture="environment" multiple disabled={adding||sending} aria-label="Ajouter des photos" onChange={e=>{const files=[...(e.target.files??[])];e.target.value='';add(files)}}/>
    {adding&&<p className="mute">Ajout des photos…</p>}
    <div className="photos">{photos.map((p,i)=><Photo key={p.id} blob={p.blob} n={i+1} onDelete={()=>remove(p.id!)}/>)}</div>
    <h2>Signature du client</h2><Sign initial={draft.signature} onChange={signature=>change({signature})}/>
    <p className="mute">Votre saisie est enregistrée automatiquement sur ce téléphone.</p>
    {err&&<p className="err">{err}</p>}<button onClick={save} disabled={adding||sending}>Valider le PV</button></>
}
