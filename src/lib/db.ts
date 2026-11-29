import Dexie,{type Table} from 'dexie'
import {migrateLegacy} from './legacy'
export type Status='planifiee'|'en_cours'|'terminee'|'a_replanifier'
export type Outcome='ok'|'ko'
export interface Intervention{
  id:string
  ref:string|null
  client:string
  address:string|null
  city:string|null
  postal_code:string|null
  scheduled_at:string
  status:Status
  notes:string|null
  assigned_to:string|null
  details:Record<string,string|number|null>|null
}
/** `error` est local : raison du dernier refus du serveur. */
export interface PV{id:string;intervention_id:string;tech_id:string;outcome:Outcome;work_done:string;started_at:string;ended_at:string;signature:string|null;photos:Blob[];error?:string}
export interface Stock{id:string;barcode:string;name:string;qty:number}
export interface Activity{day:string;hours:number;km:number;fees:number;synced:0|1}
export interface StockOp{id?:number;item_id:string;n:number}
export interface PVRow{id:string;intervention_id:string;outcome:Outcome;ended_at:string;photo_paths:string[]}
export interface StatusOp{id?:number;intervention_id:string;status:Status}
/** PV en cours de saisie. `pv_id` devient l'identifiant du PV : une double validation ne crée pas de doublon. */
export interface Draft{intervention_id:string;pv_id:string;outcome:Outcome;work_done:string;signature:string|null;started_at:string}
/** Journal de reprise : lignes déjà copiées, qui restent à supprimer de l'ancienne base. */
export interface LegacyMove{key:'legacy-move';copied:Record<string,(string|number)[]>}
export interface DraftPhoto{id?:number;intervention_id:string;blob:Blob}

/** Une base locale par compte : sur un téléphone partagé, les données ne se mélangent jamais. */
export class TerrainDB extends Dexie{
  interventions!:Table<Intervention,string>
  outbox!:Table<PV,string>
  stock!:Table<Stock,string>
  activity!:Table<Activity,string>
  stockops!:Table<StockOp,number>
  pvs!:Table<PVRow,string>
  statusops!:Table<StatusOp,number>
  drafts!:Table<Draft,string>
  draftphotos!:Table<DraftPhoto,number>
  meta!:Table<LegacyMove,string>
  constructor(readonly owner:string){
    super(`terrain-${owner}`)
    this.version(1).stores({interventions:'id,scheduled_at,status',outbox:'id',stock:'id,barcode',activity:'day,synced',stockops:'++id',
      pvs:'id,intervention_id,ended_at',statusops:'++id',drafts:'intervention_id',draftphotos:'++id,intervention_id',meta:'key'})
  }
}

/** Base du compte ouvert. Non définie tant que openDb() n'a pas abouti. */
export let db:TerrainDB
let requested=''

/** Ouvre la base du compte. Retourne un avertissement si l'ancienne base n'a pas pu être reprise ('' sinon). */
export async function openDb(owner:string):Promise<string>{
  requested=owner
  if(db?.owner===owner)return ''
  const next=new TerrainDB(owner)
  await next.open()
  let warning=''
  try{await migrateLegacy(next)}
  catch(e:unknown){warning=`Anciennes données locales non reprises (nouvel essai au prochain démarrage) : ${e instanceof Error?e.message:String(e)}`}
  if(requested===owner)db=next
  return warning
}

/** Nombre d'éléments saisis sur ce téléphone et pas encore reçus par le serveur. */
export async function countUnsent(d:TerrainDB):Promise<number>{
  const n=await Promise.all([d.outbox.count(),d.statusops.count(),d.stockops.count(),d.activity.where('synced').equals(0).count()])
  return n.reduce((a,b)=>a+b,0)
}

/** Efface les données venues du serveur. Les envois en attente et les brouillons sont conservés. */
export async function purgeCache(d:TerrainDB):Promise<void>{
  await d.transaction('rw',d.interventions,d.stock,d.pvs,d.activity,async()=>{
    await Promise.all([d.interventions.clear(),d.stock.clear(),d.pvs.clear(),d.activity.where('synced').equals(1).delete()])})
}
