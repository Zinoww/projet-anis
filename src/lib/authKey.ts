function projectRef(url:string|undefined):string{
  try{return new URL(url??'').hostname.split('.')[0]}catch{return 'local'}
}
/** Emplacement de la session dans localStorage. Identique à la valeur par défaut de Supabase :
 *  la changer déconnecterait tous les utilisateurs. */
export const AUTH_KEY=`sb-${projectRef(import.meta.env.VITE_SUPABASE_URL)}-auth-token`
