import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  // A friendly hint instead of a hard crash: the login screen will show an
  // error and the console explains what is missing.
  console.error(
    '[El-Elyon] Missing Supabase configuration. Copy .env.example to .env.local ' +
      'and set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
  )
}

// The anon key is safe to ship in the frontend. The service_role key must
// NEVER be placed here. Supabase Auth is NOT used for staff/parent logins -
// we use our own session-token functions. RLS + token checks in SECURITY
// DEFINER functions are the real protection (the anon key is public).
export const supabase = createClient(url ?? 'http://localhost', anonKey ?? 'public-anon-key', {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
})

export const isSupabaseConfigured = Boolean(url && anonKey)
