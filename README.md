# 现金换微信钱包登记系统

纯静态前端（GitHub Pages）+ Supabase 免费后端（登录、数据库、行级权限），不需要自己买服务器，也不需要构建步骤。

## 一、配置 Supabase（只需一次）

1. 在 https://supabase.com 注册并 **New project**（区域建议选新加坡/东京）。
2. 进入 **Project Settings → API**，复制 **Project URL** 和 **anon public** key。
3. 进入 **SQL Editor → New query**，先执行 `supabase/schema.sql`，再执行 `supabase/schema-transfer.sql`（两份都要成功）。
4. 进入 **Authentication → Sign In / Providers → Email**，关闭 **Confirm email**（否则用户无法直接登录）。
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

- **用户 → 转账申请**：目标金额必须是 10 的倍数，单次上限由管理员配置（默认 500，超出需勾选“加急/特批”）；金额 ≥ 当前最低起始额度显示 FREE，低于则收 1% 手续费，可填写 FOOD 内容代替；单月 1 次、每月 1 号重置；可上传/命名多张收款码，提交时选择；可查看每条申请的审批状态与历史；到账后最低起始额度自动 +50（封顶 500），并推送提醒；“账号设置”可改密码、换头像。
- **管理员**：审批列表可批准/打回（打回必填原因，特批需二次确认）、标记已读、标记到账、复制快速审批链接；账号管理可新建/删除账号、重置密码、改角色、额度 +2 微调；全局配置可改最高单次额度、新用户起始额度、费率、PushPlus token；月度统计与按月份 CSV 导出；审计日志记录所有资金相关操作。
- **快速审批**：PushPlus 推送里附带 `/s/:短码?t=<token>` 链接，打开即显示申请详情并可直接批准/打回；链接 7 天有效、审批一次即失效、重复点击提示“该申请已处理”。
- 到账时效：提交收款码后一般 24 小时内到账；补充收款码造成延误的按 y 分钟 + 24 小时顺延，最长 3 个工作日。
- 提交申请即视为同意全部条款，最终解释权归平台所有。

## 五、安全说明

- `anon key` 本身就是公开的，数据安全由 Supabase 的 RLS 策略保证；**千万不要把 service_role key 写进前端**。
- 不开放注册：账号只能由管理员在「管理后台 → 账号管理」创建/删除/重置密码（创建走 Supabase 的 signup 接口，删除和重置密码走数据库函数；若你的 Supabase 权限配置不允许，仍可在控制台操作）。
- 登录连续输错 5 次会锁定 15 分钟。该锁定记录保存在浏览器本地（纯静态前端的限制），懂技术的人可清缓存绕过，重要场景请配合 Supabase 的 Rate Limits。
- 如需调整字段、界面或流程，告诉我具体需求即可。

## 六、防止免费项目被暂停（重要）

Supabase 免费版项目连续 **7 天没有任何请求**会被暂停，暂停后网站会无法登录，必须到 Supabase 控制台手动点 **Restore / Resume** 才能恢复（免费版不会自动恢复）。

本项目已附带自动保活：`.github/workflows/keep-alive.yml` 每 2 天调用一次 `keep-alive.mjs`，只要 `config.js` 填好了，上传到 GitHub 后就会自动运行，无需你管。

注意两点：

- GitHub 对**长期无提交**的仓库会暂停定时任务（连续 60 天没有仓库活动）。所以尽量每隔一两个月往仓库随便提交一次，或者改用 cron-job.org 之类的外部定时服务每 2 天访问一次：
  `https://你的项目.supabase.co/rest/v1/profiles?select=id&limit=1`，并在请求头里加 `apikey: 你的anon key`。
- 如果升级到 Supabase Pro（付费），就没有这个 7 天暂停限制。
