// 定时访问 Supabase，避免免费版项目因 7 天无活动被暂停
// 由 .github/workflows/keep-alive.yml 每 2 天执行一次
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const url = `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/profiles?select=id&limit=1`;

try {
  const res = await fetch(url, {
    headers: { apikey: SUPABASE_ANON_KEY, Accept: 'application/json' }
  });
  console.log(`keep-alive ${new Date().toISOString()} -> HTTP ${res.status}`);
  if (!res.ok) process.exitCode = 1;
} catch (err) {
  console.error('keep-alive failed:', err.message);
  process.exitCode = 1;
}
