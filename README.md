# 现金换微信钱包登记系统

纯静态前端（GitHub Pages）+ Supabase 免费后端（登录、数据库、行级权限），不需要自己买服务器，也不需要构建步骤。

## 一、配置 Supabase（只需一次）

1. 在 https://supabase.com 注册并 **New project**（区域建议选新加坡/东京）。
2. 进入 **Project Settings → API**，复制 **Project URL** 和 **anon public** key。
3. 进入 **SQL Editor → New query**，把 `supabase/schema.sql` 的全部内容粘贴进去点 **Run**。
4. 进入 **Authentication → Providers → Email**，关闭 **Confirm email**（否则用户无法直接登录）。
5. 进入 **Authentication → Users → Add user** 创建账号：
   - 邮箱填 `用户名@ln.local`（例如 `zhangsan@ln.local`）
   - 密码由你设置，然后告诉对应的人
   - 前端登录时只需输入 `zhangsan`，系统会自动补上后缀
6. 把第一个账号设为管理员：在 **SQL Editor** 执行（把 `admin` 换成实际用户名）：

   ```sql
   update public.profiles set role = 'admin', display_name = '管理员' where username = 'admin';
   ```

   以后可以在网页的「管理后台 → 用户管理」里改角色。

## 二、填写前端配置

编辑 `config.js`，把两项替换成第一步拿到的值：

```js
export const SUPABASE_URL = 'https://xxxx.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOi...';
```

如果不想用 `@ln.local` 后缀，改 `USERNAME_EMAIL_DOMAIN` 即可（注意要和创建账号时的邮箱后缀一致）。

## 三、部署到 GitHub Pages

1. 新建 GitHub 仓库，把本目录所有文件上传到仓库根目录（包含 `.nojekyll`）。
2. 仓库 **Settings → Pages → Build and deployment**：
   - Source 选 **Deploy from a branch**
   - Branch 选 **main / root**，点 Save
3. 访问 `https://你的用户名.github.io/仓库名/`（若仓库名就是 `用户名.github.io`，则访问 `https://用户名.github.io/`）。

## 四、功能说明

- **用户**：登录后登记每一笔兑换（时间、单次金额、备注）；首页自动显示本月剩余额度、剩余次数、已登记笔数和已用金额；可编辑/删除记录；「账号设置」可修改登录密码（需输入当前密码验证）。
- **管理员**：「管理后台 → 用户管理」可设置每人的显示名称、本月额度、本月次数、角色；「全部记录」可查看所有人的登记。
- 额度或次数设为 **0** 表示不限制。
- 登记超出剩余额度/次数时会弹窗提醒，可选择继续或取消。

## 五、安全说明

- `anon key` 本身就是公开的，数据安全由 Supabase 的 RLS 策略保证；**千万不要把 service_role key 写进前端**。
- 新用户需要在 Supabase 后台创建，这是故意的设计：避免开放注册。
- 如需调整字段、界面或流程，告诉我具体需求即可。

## 六、防止免费项目被暂停（重要）

Supabase 免费版项目连续 **7 天没有任何请求**会被暂停，暂停后网站会无法登录，必须到 Supabase 控制台手动点 **Restore / Resume** 才能恢复（免费版不会自动恢复）。

本项目已附带自动保活：`.github/workflows/keep-alive.yml` 每 2 天调用一次 `keep-alive.mjs`，只要 `config.js` 填好了，上传到 GitHub 后就会自动运行，无需你管。

注意两点：

- GitHub 对**长期无提交**的仓库会暂停定时任务（连续 60 天没有仓库活动）。所以尽量每隔一两个月往仓库随便提交一次，或者改用 cron-job.org 之类的外部定时服务每 2 天访问一次：
  `https://你的项目.supabase.co/rest/v1/profiles?select=id&limit=1`，并在请求头里加 `apikey: 你的anon key`。
- 如果升级到 Supabase Pro（付费），就没有这个 7 天暂停限制。
