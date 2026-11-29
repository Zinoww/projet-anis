import type {Draft,TerrainDB} from './db'

/** Enregistre le brouillon. `isNew` : ce formulaire n'a encore rien enregistré.
 *  Refuse de recréer un brouillon déjà validé ou d'écraser celui d'un autre onglet. */
export async function saveDraft(d:TerrainDB,draft:Draft,isNew:boolean):Promise<void>{
  await d.transaction('rw',d.drafts,async()=>{
    const stored=await d.drafts.get(draft.intervention_id)
    if(stored?stored.pv_id!==draft.pv_id:!isNew)throw new Error('Ce PV a été modifié ou validé dans un autre onglet. Rouvrez l\'intervention.')
    await d.drafts.put(draft)
  })
}

/** Transforme le brouillon enregistré en PV à envoyer, en une seule opération : tout réussit ou rien ne change.
 *  Le brouillon doit encore exister : c'est ce qui empêche une double validation d'écraser un PV et ses photos. */
export async function submitPv(d:TerrainDB,draft:Draft):Promise<void>{
  const{intervention_id,pv_id,outcome,work_done,signature,started_at}=draft
  await d.transaction('rw',d.outbox,d.interventions,d.drafts,d.draftphotos,async()=>{
    if((await d.drafts.get(intervention_id))?.pv_id!==pv_id)throw new Error('Ce PV a déjà été validé, ou son brouillon n\'a pas pu être enregistré.')
    const mine=d.draftphotos.where('intervention_id').equals(intervention_id)
    const photos=(await mine.sortBy('id')).map(p=>p.blob)
    await d.outbox.put({id:pv_id,intervention_id,tech_id:d.owner,outcome,work_done,signature,started_at,ended_at:new Date().toISOString(),photos})
    await d.interventions.update(intervention_id,{status:outcome==='ok'?'terminee':'a_replanifier'})
    await d.drafts.delete(intervention_id)
    await d.draftphotos.where('intervention_id').equals(intervention_id).delete()
  })
}
