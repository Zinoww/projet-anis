import {useEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {db,type Draft} from './lib/db'
import {sync,compress} from './lib/sync'

interface SignProps{
  initial:string|null
  onChange:(signature:string|null)=>void
}

function Sign({initial,onChange}:SignProps){
  const ref=useRef<HTMLCanvasElement>(null),on=useRef(false),touched=useRef(false)
  const ctx=()=>ref.current!.getContext('2d')!
  const pos=(e:PointerEvent)=>{const c=ref.current!,r=c.getBoundingClientRect();return[(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]}
  useEffect(()=>{ // réaffiche la signature du brouillon
    if(!initial)return
    let active=true
    const img=new Image()
    img.onload=()=>{if(active&&!touched.current)ctx().drawImage(img,0,0)}
    img.src=initial
    return()=>{active=false}
  },[])
  return <div><canvas ref={ref} width={600} height={300} className="sign" style={{touchAction:'none'}}
    onPointerDown={e=>{touched.current=true;on.current=true;const[x,y]=pos(e);ctx().beginPath();ctx().moveTo(x,y);ref.current!.setPointerCapture(e.pointerId)}}
    onPointerMove={e=>{if(!on.current)return;const[x,y]=pos(e),c=ctx();c.lineWidth=4;c.lineCap='round';c.strokeStyle='#14232b';c.lineTo(x,y);c.stroke()}}
    onPointerUp={()=>{on.current=false;onChange(ref.current!.toDataURL('image/png'))}}/>
    <button type="button" className="ghost" onClick={()=>{touched.current=true;ctx().clearRect(0,0,600,300);onChange(null)}}>Effacer la signature</button></div>
}

function Photos({photos}:{photos:Blob[]}){
  const urls=useMemo(()=>photos.map(b=>URL.createObjectURL(b)),[photos])
  useEffect(()=>()=>urls.forEach(u=>URL.revokeObjectURL(u)),[urls])
  return <div className="photos">{urls.map((u,i)=><img key={u} src={u} alt={`Photo ${i+1}`}/>)}</div>
}

const emptyDraft=(intervention_id:string):Draft=>({intervention_id,outcome:'ok',work_done:'',started_at:new Date().toISOString(),signature:null,photos:[]})
const TEXT_SAVE_DELAY_MS=400 // évite de réécrire les photos à chaque lettre tapée
const message=(e:unknown):string=>e instanceof Error?e.message:'erreur inconnue'

interface PVFormProps{
  interventionId:string
  uid:string
  onSaved:()=>void
}

/** Saisie du PV. Chaque modification est enregistrée sur l'appareil, puis le brouillon disparaît à la validation. */
export function PVForm({interventionId,uid,onSaved}:PVFormProps){
  const[store]=useState(()=>db) // la base du compte qui a ouvert ce formulaire
  const[draft,setDraft]=useState<Draft|null>(null),[err,setErr]=useState(''),[adding,setAdding]=useState(false),[saving,setSaving]=useState(false)
  const submitted=useRef(false),pending=useRef<Draft|null>(null),current=useRef<Draft|null>(null),saveDelay=useRef(0)
  const flush=useRef(()=>{
    const latest=pending.current
    if(!latest||submitted.current)return
    pending.current=null
    store.drafts.put(latest).catch((e:unknown)=>setErr(`Brouillon non sauvegardé sur cet appareil : ${message(e)}`))
  }).current

  useEffect(()=>{
    let active=true
    store.drafts.get(interventionId).then(
      d=>{if(active)setDraft(d??emptyDraft(interventionId))},
      (e:unknown)=>{if(active)setErr(`Brouillon illisible : ${message(e)}`)})
    return()=>{active=false}
  },[store,interventionId])

  useEffect(()=>{
    if(!pending.current)return
    if(!saveDelay.current)return flush()
    const timer=setTimeout(flush,saveDelay.current)
    return()=>clearTimeout(timer)
  },[draft,flush])

  useEffect(()=>{ // écran quitté, app mise en arrière-plan ou page rechargée : ne pas attendre le délai
    addEventListener('pagehide',flush);document.addEventListener('visibilitychange',flush)
    return()=>{removeEventListener('pagehide',flush);document.removeEventListener('visibilitychange',flush);flush()}
  },[flush])

  if(!draft)return err?<p className="err">{err}</p>:<p className="mute">Chargement…</p>

  const change=(update:(d:Draft)=>Partial<Draft>,delay=0)=>{
    const base=current.current??draft,next={...base,...update(base)}
    current.current=next;pending.current=next;saveDelay.current=delay;setDraft(next)
  }
  const addPhotos=async(files:FileList|null)=>{
    if(!files?.length)return
    setErr('');setAdding(true)
    try{const added=await Promise.all([...files].map(f=>compress(f)));change(d=>({photos:[...d.photos,...added]}))}
    catch(e:unknown){setErr(`Photo non ajoutée : ${message(e)}`)}
    finally{setAdding(false)}
  }
  const save=async()=>{
    if(!draft.signature)return setErr('La signature du client est obligatoire.')
    if(submitted.current)return // double clic
    submitted.current=true;setSaving(true);setErr('')
    try{
      await store.transaction('rw',store.outbox,store.interventions,store.drafts,async()=>{
        await store.outbox.put({...draft,id:crypto.randomUUID(),tech_id:uid,ended_at:new Date().toISOString()})
        await store.interventions.update(interventionId,{status:draft.outcome==='ok'?'terminee':'a_replanifier'})
        await store.drafts.delete(interventionId)
      })
    }catch(e:unknown){
      submitted.current=false;setSaving(false)
      pending.current=draft;flush()
      return setErr(`PV non enregistré : ${message(e)}`)
    }
    void sync();onSaved()
  }

  return <fieldset disabled={saving} style={{border:0,padding:0,margin:0,minWidth:0}}>
    <h2>Procès-verbal</h2>
    <select value={draft.outcome} onChange={e=>{const outcome=e.target.value as Draft['outcome'];change(()=>({outcome}))}}><option value="ok">Intervention réussie</option><option value="ko">Impossible, à replanifier</option></select>
    <textarea rows={4} placeholder="Travaux réalisés, remarques…" value={draft.work_done} onChange={e=>{const work_done=e.target.value;change(()=>({work_done}),TEXT_SAVE_DELAY_MS)}}/>
    <input type="file" accept="image/*" capture="environment" multiple onChange={e=>{void addPhotos(e.target.files)}}/>
    <Photos photos={draft.photos}/>
    <h2>Signature du client</h2><Sign initial={draft.signature} onChange={signature=>change(()=>({signature}))}/>
    {err&&<p className="err">{err}</p>}<p/><button onClick={()=>{void save()}} disabled={adding}>{adding?'Ajout des photos…':'Valider le PV'}</button></fieldset>
}
