import {supabase} from './supabase'
const PAGE=1000

/** Lit TOUTES les lignes visibles d'une table (Supabase plafonne chaque réponse, 1000 par défaut).
 *  On avance par identifiant jusqu'à une page vide : fiable même si le plafond du projet est plus bas. */
export async function allRows<T extends{id:string}>(table:string,columns='*'):Promise<T[]>{
  let rows:T[]=[],after=''
  for(;;){
    const first=supabase.from(table).select(columns).order('id').limit(PAGE)
    const{data,error}=await(after?first.gt('id',after):first)
    if(error)throw error
    const page=(data??[]) as unknown as T[]
    if(!page.length)return rows
    rows=[...rows,...page]
    after=page[page.length-1].id
  }
}
