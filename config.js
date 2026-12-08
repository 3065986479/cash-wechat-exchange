// ===== 部署前必须修改这里 =====
// Supabase 控制台 → Project Settings → API 里可以拿到这两项
export const SUPABASE_URL = 'https://escnuzckpitapwmvqfwd.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_OjjWVexX6SEqQOwrBSDX2g_8Y4Otz7r';

// 用户名登录时自动补上的邮箱后缀（在 Supabase → Authentication → Users 里
// 创建账号时，邮箱请填：用户名 + 这个后缀，例如 zhangsan@ln.local）
export const USERNAME_EMAIL_DOMAIN = '@ln.local';

// 本地保存登录会话的键名，一般不用改
export const STORAGE_KEY = 'ln_session_v1';
