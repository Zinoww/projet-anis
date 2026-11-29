import {createRoot} from 'react-dom/client'
import {HashRouter} from 'react-router-dom'
import App from './App'
import {ErrorBoundary} from './ErrorBoundary'
import {UpdateBanner} from './UpdateBanner'
import './styles.css'
import {apply,getPrefs} from './prefs'
apply(getPrefs())
createRoot(document.getElementById('root')!).render(<ErrorBoundary><UpdateBanner/><HashRouter><App/></HashRouter></ErrorBoundary>)
