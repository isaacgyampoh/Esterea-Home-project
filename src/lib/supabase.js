import { createClient } from '@supabase/supabase-js'

// The anon key is public by design (it ships in every browser bundle);
// what it may do is decided by the database's grants, policies and triggers.
const SUPABASE_URL  = 'https://tgdtjfquwbtvfsdnvvgm.supabase.co'
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRnZHRqZnF1d2J0dmZzZG52dmdtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0NTM4MjUsImV4cCI6MjA5NjAyOTgyNX0.uXUkodx29_LQNU8pkpbxNnYGFgBYmoFTJHtxVWWAt8E'

// One client for the whole app. Two clients on one page fight over the
// same auth storage key and log "Multiple GoTrueClient instances".
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON)
