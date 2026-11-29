import Dexie from 'dexie'
import type {Activity,Intervention,PV,PVRow,Stock,StatusOp,StockOp,TerrainDB} from './db'

/** Ancienne base unique, partagée par tous les comptes du téléphone. */
const LEGACY_DB='terrain'
const OWNER_KEY='terrain-legacy-owner'

/** À appeler au démarrage, avant toute connexion. Seul le tout premier appel compte :
 *  il retient qui utilisait l'app au moment de la mise à jour ('' = personne). */
export function noteLegacyOwner(uid:string|null):void{
  try{if(localStorage.getItem(OWNER_KEY)===null)localStorage.setItem(OWNER_KEY,uid??'')}
  catch{/* stockage bloqué : le propriétaire sera déduit des données */}
}
function notedOwner():string{
  try{return localStorage.getItem(OWNER_KEY)??''}catch{return''}
}
/** Plusieurs onglets peuvent redémarrer ensemble : un seul à la fois fait la reprise. */
async function exclusive(f:()=>Promise<void>):Promise<void>{
  if(typeof navigator!=='undefined'&&navigator.locks)await navigator.locks.request('terrain-legacy',f)
  else await f()
}

/** Déplace vers la base du compte ce qui lui appartient dans l'ancienne base.
 *  Les PV suivent leur auteur ; le reste n'a pas d'auteur et va au propriétaire connu ou déduit. */
export async function migrateLegacy(target:TerrainDB):Promise<void>{
  if(!(await Dexie.exists(LEGACY_DB)))return
  await exclusive(async()=>{
    if(!(await Dexie.exists(LEGACY_DB)))return
    const old=new Dexie(LEGACY_DB) // sans version : ouvre le schéma existant tel quel
    await old.open()
    try{if(await move(old,target))await old.delete()}
    finally{old.close()}
  })
}

/** Supprime de l'ancienne base les lignes notées comme copiées, puis efface la note. Peut être rejoué sans risque. */
async function finishMove(old:Dexie,target:TerrainDB):Promise<void>{
  const pending=await target.meta.get('legacy-move');if(!pending)return
  await old.transaction('rw',old.tables,async()=>{
    for(const t of old.tables)await t.bulkDelete(pending.copied[t.name]??[])})
  await target.meta.delete('legacy-move')
}

/** Retourne true quand l'ancienne base ne contient plus rien à reprendre. */
async function move(old:Dexie,target:TerrainDB):Promise<boolean>{
  await finishMove(old,target) // reprise précédente interrompue : ne jamais recopier les mêmes lignes
  const names=new Set(old.tables.map(t=>t.name))
  const read=async<T>(name:string):Promise<T[]>=>names.has(name)?old.table(name).toArray():[]
  const[outbox,interventions,statusops,stockops,activity,stock,pvs]=await Promise.all([read<PV>('outbox'),read<Intervention>('interventions'),
    read<StatusOp>('statusops'),read<StockOp>('stockops'),read<Activity>('activity'),read<Stock>('stock'),read<PVRow>('pvs')])
  const uid=target.owner,noted=notedOwner()
  const mentioned=new Set([...outbox.map(p=>p.tech_id),...interventions.map(i=>i.assigned_to)].filter(Boolean))
  const claims=noted?noted===uid:[...mentioned].every(x=>x===uid)
  const mine=outbox.filter(p=>p.tech_id===uid)
  const copied:Record<string,(string|number)[]>={outbox:mine.map(p=>p.id),...(claims?{
    interventions:interventions.map(i=>i.id),statusops:statusops.map(o=>o.id!),stockops:stockops.map(o=>o.id!),
    activity:activity.map(a=>a.day),stock:stock.map(s=>s.id),pvs:pvs.map(p=>p.id)}:{})}

  await target.transaction('rw',target.tables,async()=>{
    await target.meta.put({key:'legacy-move',copied}) // dans la même transaction que la copie : les deux ou aucune
    await target.outbox.bulkPut(mine)
    if(!claims)return
    await target.statusops.bulkAdd(statusops.map(({id:_,...o})=>o))
    await target.stockops.bulkAdd(stockops.map(({id:_,...o})=>o))
    // L'activité déjà envoyée n'est pas reprise : chez un admin, elle pouvait mélanger plusieurs techniciens.
    const days=new Set((await target.activity.toArray()).map(a=>a.day))
    await target.activity.bulkAdd(activity.filter(a=>a.synced===0&&!days.has(a.day)))
    if(!(await target.interventions.count()))await target.interventions.bulkPut(interventions)
    if(!(await target.stock.count()))await target.stock.bulkPut(stock)
    if(!(await target.pvs.count()))await target.pvs.bulkPut(pvs)
  })
  await finishMove(old,target)
  const unclaimed=claims?0:statusops.length+stockops.length+activity.filter(a=>a.synced===0).length
  return outbox.length===mine.length&&unclaimed===0
}
