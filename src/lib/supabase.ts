import {createClient} from '@supabase/supabase-js'
import {AUTH_KEY} from './authKey'
export const supabase=createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY,{auth:{storageKey:AUTH_KEY}})
