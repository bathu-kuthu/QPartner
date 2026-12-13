require('dotenv').config();
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in environment.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

async function testUpload() {
  const testCredential =
    process.env.QPARTNER_TEST_PASSWORD ||
    `${crypto.randomBytes(16).toString('hex')}!Aa1`;

  const { data: authData, error: authErr } = await supabase.auth.signUp({
    email: 'test_driver_' + Date.now() + '@qpartner.com',
    password: testCredential
  });
  
  if (authErr) {
    console.error('Signup error:', authErr);
    return;
  }
  const uid = authData.user.id;
  console.log('Signup UID:', uid);

  const { error: uploadErr } = await supabase.storage
    .from('driver-documents')
    .upload(`${uid}/test.txt`, 'Hello World!', { upsert: true });

  if (uploadErr) {
    console.error('Upload error with UID folder:', uploadErr.message);
  } else {
    console.log('Upload SUCCESS with UID folder!');
  }
}

testUpload();
