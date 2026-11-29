import {useRegisterSW} from 'virtual:pwa-register/react'

/** La nouvelle version ne s'installe que sur demande : jamais de rechargement pendant une saisie. */
export function UpdateBanner(){
  const{needRefresh:[available],updateServiceWorker}=useRegisterSW({immediate:true})
  if(!available)return null
  return <div className="banner" role="status">Nouvelle version disponible <button className="ghost" onClick={()=>{void updateServiceWorker()}}>Mettre à jour</button></div>
}
