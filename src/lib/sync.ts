import {supabase} from './supabase'
import {db,type Activity,type Intervention,type PV,type PVRow,type Status,type Stock,type TerrainDB} from './db'
import {allRows} from './rows'
let busy=false,again=false

/** La session ne correspond plus à la base ouverte : on arrête toute la passe. */
class SessionError extends Error{}
const message=(e:unknown):string=>{
  const m=(e as{message?:unknown}|null)?.message
  return typeof m==='string'&&m?m:'Erreur de synchronisation'
}
const statusAfter=(pv:PV):Status=>pv.outcome==='ok'?'terminee':'a_replanifier'

/** Sans session, Supabase répond par des listes vides : continuer effacerait les données locales.
 *  Avec la session d'un autre compte, les données partiraient à son nom. */
async function ensureOwner(d:TerrainDB):Promise<void>{
  const{data}=await supabase.auth.getSession()
  if(data.session?.user.id!==d.owner)throw new SessionError('Session indisponible : vos données restent sur ce téléphone. Reconnectez-vous si le problème continue.')
}

async function sendPV(d:TerrainDB,pv:PV):Promise<void>{
  const paths:string[]=[]
  for(const[i,b]of pv.photos.entries()){
    const p=`${pv.tech_id}/${pv.id}/${i}.jpg`
    const{error}=await supabase.storage.from('pv-photos').upload(p,b,{upsert:true,contentType:'image/jpeg'})
    if(error)throw error
    paths.push(p)}
  const{photos:_photos,error:_error,...row}=pv
  const r1=await supabase.from('pv').upsert({...row,photo_paths:paths});if(r1.error)throw r1.error
  const r2=await supabase.from('interventions').update({status:statusAfter(pv)}).eq('id',pv.intervention_id);if(r2.error)throw r2.error
  // Le PV est plus récent que les « en cours » encore en attente : les envoyer après lui rouvrirait l'intervention.
  await d.transaction('rw',d.outbox,d.statusops,async()=>{
    await d.outbox.delete(pv.id)
    await d.statusops.filter(o=>o.intervention_id===pv.intervention_id).delete()})
}

async function sendActivity(d:TerrainDB,a:Activity):Promise<void>{
  const{synced:_synced,...row}=a
  const{error}=await supabase.from('activity').upsert({...row,tech_id:d.owner});if(error)throw error
  // Marquée envoyée seulement si elle n'a pas été modifiée pendant l'envoi.
  await d.activity.where('day').equals(a.day).and(x=>x.hours===a.hours&&x.km===a.km&&x.fees===a.fees).modify({synced:1})
}

async function pullInterventions(d:TerrainDB):Promise<void>{
  const data=await allRows<Intervention>('interventions')
  await ensureOwner(d)
  await d.transaction('rw',d.interventions,d.statusops,d.outbox,async()=>{
    const[ops,pending]=await Promise.all([d.statusops.toArray(),d.outbox.toArray()])
    const local=new Map<string,Status>([...ops.map(o=>[o.intervention_id,o.status] as const),...pending.map(p=>[p.intervention_id,statusAfter(p)] as const)])
    await d.interventions.clear()
    await d.interventions.bulkPut(data.map(r=>({...r,status:local.get(r.id)??r.status})))})
}

async function pullStock(d:TerrainDB):Promise<void>{
  const data=await allRows<Stock>('stock_items','id,barcode,name,qty')
  await ensureOwner(d)
  await d.transaction('rw',d.stock,d.stockops,async()=>{
    const ops=await d.stockops.toArray()
    const used=(id:string)=>ops.filter(o=>o.item_id===id).reduce((a,o)=>a+o.n,0)
    await d.stock.clear()
    await d.stock.bulkPut(data.map(r=>({...r,qty:Math.max(0,r.qty-used(r.id))})))})
}

async function pullActivity(d:TerrainDB):Promise<void>{
  // Filtre explicite : un admin a le droit de lire l'activité de toute l'équipe.
  const{data,error}=await supabase.from('activity').select('day,hours,km,fees').eq('tech_id',d.owner).order('day',{ascending:false}).limit(60)
  if(error)throw error
  await ensureOwner(d)
  await d.transaction('rw',d.activity,async()=>{
    const dirty=new Set((await d.activity.where('synced').equals(0).toArray()).map(a=>a.day))
    await d.activity.bulkPut(data.filter(r=>!dirty.has(r.day)).map(r=>({day:r.day,hours:Number(r.hours),km:Number(r.km),fees:Number(r.fees),synced:1 as const})))})
}

async function pullPVs(d:TerrainDB):Promise<void>{
  const{data,error}=await supabase.from('pv').select('id,intervention_id,outcome,ended_at,photo_paths').order('ended_at',{ascending:false}).limit(100)
  if(error)throw error
  await ensureOwner(d)
  await d.pvs.bulkPut(data as PVRow[])
}

/** Une passe : on envoie d'abord ce qui est en attente, puis on recharge le serveur
 *  en RÉAPPLIQUANT ce qui n'est pas encore parti (pour ne jamais afficher une valeur périmée).
 *  Chaque élément est isolé : une erreur n'empêche pas les autres de partir. */
async function pass(d:TerrainDB):Promise<string|null>{
  const errs:string[]=[]
  const attempt=async(f:()=>Promise<void>,onError?:(m:string)=>Promise<unknown>)=>{
    try{await ensureOwner(d);await f()}
    catch(e:unknown){
      if(e instanceof SessionError)throw e
      errs.push(message(e));await onError?.(message(e))}}
  try{
    // --- envoyer ---
    for(const op of await d.statusops.toArray())await attempt(async()=>{
      const{error}=await supabase.from('interventions').update({status:op.status}).eq('id',op.intervention_id);if(error)throw error
      await d.statusops.delete(op.id!)})
    for(const pv of await d.outbox.toArray())await attempt(()=>sendPV(d,pv),m=>d.outbox.update(pv.id,{error:m}))
    for(const op of await d.stockops.toArray())await attempt(async()=>{
      const{error}=await supabase.rpc('use_stock',{item:op.item_id,n:op.n});if(error)throw error
      await d.stockops.delete(op.id!)})
    for(const a of await d.activity.where('synced').equals(0).toArray())await attempt(()=>sendActivity(d,a))
    // --- recevoir ---
    for(const pull of[pullInterventions,pullStock,pullActivity,pullPVs])await attempt(()=>pull(d))
  }catch(e:unknown){errs.unshift(message(e))}
  return errs[0]??null
}

/** Si une synchro est déjà en cours, la demande est mémorisée et rejouée juste après (rien n'est ignoré),
 *  sur la base du compte alors ouvert. */
export async function sync():Promise<string|null>{
  if(!navigator.onLine||!db)return null
  if(busy){again=true;return null}
  busy=true
  try{let err:string|null;do{again=false;err=await pass(db)}while(again);return err}
  finally{busy=false}
}
export async function compress(file:File,max=1280):Promise<Blob>{
  const bmp=await createImageBitmap(file),s=Math.min(1,max/Math.max(bmp.width,bmp.height))
  const c=document.createElement('canvas');c.width=Math.round(bmp.width*s);c.height=Math.round(bmp.height*s)
  c.getContext('2d')!.drawImage(bmp,0,0,c.width,c.height)
  return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('Photo illisible')),'image/jpeg',0.7))
}
