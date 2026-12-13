require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in environment.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

async function testUpload() {
  const { data: authData, error: authErr } = await supabase.auth.signInAnonymously();
  if (authErr) {
    console.error('Auth error:', authErr);
    return;
  }
  const uid = authData.user.id;
  console.log('Anonymous UID:', uid);

  const { error: uploadErr } = await supabase.storage
    .from('driver-documents')
    .upload(`${uid}/test.txt`, 'Hello World!', { upsert: true });

  if (uploadErr) {
    console.error('Upload error with UID folder:', uploadErr.message);
  } else {
    console.log('Upload SUCCESS with UID folder!');
  }
  
  // also test with a random folder
  const { error: uploadErr2 } = await supabase.storage
    .from('driver-documents')
    .upload(`random-driver-123/test.txt`, 'Hello World!', { upsert: true });
    
  if (uploadErr2) {
    console.log('Upload to random folder failed (expected):', uploadErr2.message);
  } else {
    console.log('Upload to random folder SUCCESS (Wait, is the bucket public?)');
  }
}

testUpload();
