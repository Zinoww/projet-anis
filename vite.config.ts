import {defineConfig} from 'vitest/config'
import react from '@vitejs/plugin-react'
import {VitePWA} from 'vite-plugin-pwa'
// Node >= 22 fournit son propre localStorage, qui masque celui de jsdom dans les tests
const testArgs=process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')?['--no-experimental-webstorage']:[]
export default defineConfig({test:{poolOptions:{forks:{execArgv:testArgs}}},base:process.env.VITE_BASE??'/',plugins:[react(),VitePWA({registerType:'prompt',manifest:{name:'Terrain',short_name:'Terrain',display:'standalone',background_color:'#eef1f4',theme_color:'#0f4c5c',icons:[{src:'icon-192.png',sizes:'192x192',type:'image/png'},{src:'icon-512.png',sizes:'512x512',type:'image/png'},{src:'icon-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'}]},workbox:{navigateFallback:'index.html'}})]})
