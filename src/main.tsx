import {createRoot} from 'react-dom/client'
import {HashRouter} from 'react-router-dom'
import {useRegisterSW} from 'virtual:pwa-register/react'
import App from './App'
import {ErrorBoundary} from './ErrorBoundary'
import './styles.css'
import {apply,getPrefs} from './prefs'
apply(getPrefs())
/** Une mise à jour attend l'accord de l'utilisateur : elle ne recharge jamais la page en pleine saisie. */
function UpdateBanner(){
  const{needRefresh:[ready],updateServiceWorker}=useRegisterSW({immediate:true})
  return ready?<div className="banner">Nouvelle version disponible. <button onClick={()=>updateServiceWorker(true)}>Mettre à jour</button></div>:null
}
createRoot(document.getElementById('root')!).render(<ErrorBoundary><UpdateBanner/><HashRouter><App/></HashRouter></ErrorBoundary>)
