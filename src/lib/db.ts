import Dexie,{type Table} from 'dexie'
export type Status='planifiee'|'en_cours'|'terminee'|'a_replanifier'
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
export interface PV{id:string;intervention_id:string;tech_id:string;outcome:'ok'|'ko';work_done:string;started_at:string;ended_at:string;signature:string|null;photos:Blob[]}
/** PV en cours de saisie : conservé jusqu'à la validation, même si la page se recharge. */
export type Draft=Pick<PV,'intervention_id'|'outcome'|'work_done'|'started_at'|'signature'|'photos'>
export interface Stock{id:string;barcode:string;name:string;qty:number}
export interface Activity{day:string;hours:number;km:number;fees:number;synced:0|1}
export interface StockOp{id?:number;item_id:string;n:number}
export interface PVRow{id:string;intervention_id:string;outcome:'ok'|'ko';ended_at:string;photo_paths:string[]}
export interface StatusOp{id?:number;intervention_id:string;status:Status}

export class TerrainDB extends Dexie{
  interventions!:Table<Intervention,string>;outbox!:Table<PV,string>;stock!:Table<Stock,string>;activity!:Table<Activity,string>
  stockops!:Table<StockOp,number>;pvs!:Table<PVRow,string>;statusops!:Table<StatusOp,number>;drafts!:Table<Draft,string>
  constructor(name:string,readonly owner:string|null){
    super(name)
    this.version(1).stores({interventions:'id,scheduled_at,status',outbox:'id'})
    this.version(2).stores({stock:'id,barcode',activity:'day,synced',stockops:'++id'})
    this.version(3).stores({pvs:'id,intervention_id,ended_at'})
    this.version(4).stores({statusops:'++id'})
    this.version(5).stores({drafts:'intervention_id'})
  }
}

/** Base du compte connecté (une base par compte). Remplacée par openUserDb : ne pas la copier dans une constante globale. */
export let db=new TerrainDB('terrain-deconnecte',null)
let opening:Promise<void>=Promise.resolve()

/** Ouvre la base de ce compte. Les saisies en attente des autres comptes restent dans la leur.
 *  `restored` : la session existait déjà au démarrage de l'app (ce n'est pas une nouvelle connexion). */
export function openUserDb(uid:string,restored:boolean):Promise<void>{
  opening=opening.catch(()=>undefined).then(async()=>{ // l'échec précédent a déjà été signalé à son appelant
    if(db.owner===uid)return
    const next=new TerrainDB(`terrain-${uid}`,uid)
    const adopt=():Promise<void>=>adoptLegacy(next,uid,restored)
    // un seul onglet à la fois, pour ne pas reprendre deux fois la même saisie
    try{await(globalThis.navigator?.locks?navigator.locks.request('terrain-reprise',adopt):adopt())}catch(e:unknown){next.close();throw e}
    db=next // l'ancienne base reste ouverte : une synchro peut encore y terminer une écriture
  })
  return opening
}

// --- Reprise de l'ancienne base « terrain », commune à tous les comptes ---
const LEGACY_DB='terrain',LEGACY_OWNER_KEY='terrain.legacyOwner',UNKNOWN_OWNER='inconnu'

/** Les saisies sans auteur ne reviennent qu'à la session déjà active lors de la mise à jour. Décision définitive. */
function legacyOwner(uid:string,restored:boolean):string{
  try{
    const known=localStorage.getItem(LEGACY_OWNER_KEY)
    if(known)return known
    const owner=restored?uid:UNKNOWN_OWNER
    localStorage.setItem(LEGACY_OWNER_KEY,owner)
    return owner
  }catch{return UNKNOWN_OWNER} // sans mémoire de la décision, mieux vaut n'attribuer ces saisies à personne
}

/** Copie d'abord, supprime ensuite : en cas d'interruption, l'opération est simplement rejouée. */
async function adoptLegacy(target:TerrainDB,uid:string,restored:boolean):Promise<void>{
  if(!await Dexie.exists(LEGACY_DB))return
  const legacy=new TerrainDB(LEGACY_DB,null)
  try{
    const pvs=await legacy.outbox.filter(p=>p.tech_id===uid).toArray()
    await target.outbox.bulkPut(pvs);await legacy.outbox.bulkDelete(pvs.map(p=>p.id))
    if(legacyOwner(uid,restored)===uid){
      await target.interventions.bulkPut((await legacy.interventions.toArray()).map(i=>({...i,assigned_to:i.assigned_to??uid})))
      await target.stock.bulkPut(await legacy.stock.toArray())
      // PV et activité déjà envoyés : rechargés du serveur, car ceux d'un admin peuvent être mêlés à ceux de l'équipe
      await target.activity.bulkPut(await legacy.activity.where('synced').equals(0).toArray())
      await target.statusops.bulkPut(await legacy.statusops.toArray())
      await target.stockops.bulkPut(await legacy.stockops.toArray())
      await Promise.all([legacy.activity.clear(),legacy.statusops.clear(),legacy.stockops.clear()])
    }
    // simples copies du serveur : inutile de les garder lisibles par les autres comptes
    await Promise.all([legacy.interventions.clear(),legacy.stock.clear(),legacy.pvs.clear(),legacy.activity.where('synced').equals(1).delete()])
  }finally{legacy.close()}
}
