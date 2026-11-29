import {isAuthRetryableFetchError} from '@supabase/supabase-js'
import {AUTH_KEY} from './authKey'
import {countUnsent,db,purgeCache} from './db'
import {supabase} from './supabase'

export interface AppUser{id:string;email?:string}

/** Utilisateur de la session enregistrée sur ce téléphone, même si son jeton a expiré.
 *  Sert uniquement à afficher ses données locales : le serveur vérifie toujours le vrai jeton. */
export function storedUser():AppUser|null{
  try{
    const user=JSON.parse(localStorage.getItem(AUTH_KEY)??'null')?.user
    return typeof user?.id==='string'&&user.id?{id:user.id,email:typeof user.email==='string'?user.email:undefined}:null
  }catch{return null}
}

/** Utilisateur courant. Sans réseau, un jeton expiré ne déconnecte pas : la session enregistrée fait foi. */
export async function resolveUser():Promise<AppUser|null>{
  const{data,error}=await supabase.auth.getSession()
  if(data.session)return{id:data.session.user.id,email:data.session.user.email}
  return error&&isAuthRetryableFetchError(error)?storedUser():null
}

/** Déconnecte ce téléphone, même hors ligne, et efface les données consultées.
 *  Retourne un message d'erreur, ou '' si tout va bien (ou si l'utilisateur annule). */
export async function logout():Promise<string>{
  const d=db,n=await countUnsent(d)
  if(n&&!confirm(`${n} élément(s) non envoyé(s). Ils resteront sur ce téléphone et partiront quand vous vous reconnecterez avec ce compte. Se déconnecter ?`))return ''
  const{error}=await supabase.auth.signOut({scope:'local'})
  // Hors ligne, Supabase renvoie une erreur réseau alors que la session locale est bien retirée.
  if(storedUser())return error?.message??'La déconnexion a échoué. Réessayez.'
  await purgeCache(d)
  return ''
}
