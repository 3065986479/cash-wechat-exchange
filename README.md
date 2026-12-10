# 现金换微信钱包登记系统

静态前端（GitHub Pages）+ **Cloudflare Worker + D1 数据库**。完全免费、国内可访问、无需实名认证、无需构建步骤。

## 一、创建 D1 数据库

1. 登录 https://dash.cloudflare.com → **Workers & Pages → D1** → **Create database**，名字随意
2. 进入数据库 → **Query** → 把 `d1-schema.sql` 全文粘贴执行

## 二、部署后端 Worker

1. **Workers & Pages → Create → Create Worker**，名字如 `cash-api`，Deploy
2. 进入 Worker → **编辑代码**，删掉默认内容，把项目里的 `worker.js` 全文粘贴 → 保存并部署
3. Worker → **Settings → Variables & Secrets** 添加：
   - **D1 Database Bindings**：变量名 `DB`，选第一步创建的数据库（必须叫 `DB`）
   - **ADMIN_PASSWORD**：管理员初始密码（至少 6 位）
   - `ADMIN_USERNAME`（可选，默认 `admin`）
   - `SITE_URL`（可选，网站地址，用于推送里的快速审批链接）
4. 浏览器打开一次：`https://cash-api.你的账号.workers.dev/api/init`
   看到 `{"ok":true}` 就表示管理员账号创建成功（再打开会提示已存在，属正常）

## 三、前端配置

编辑 `config.js`，把 `API_BASE` 改成你的 Worker 地址（不要带末尾 `/`）：

```js
export const API_BASE = 'https://cash-api.你的账号.workers.dev';
```

提交推送后，网站地址：https://3065986479.github.io/cash-wechat-exchange/

首次登录：用户名 `admin`（或你设置的 `ADMIN_USERNAME`），密码 `ADMIN_PASSWORD`。

## 四、功能说明

- **用户 → 转账申请**：目标金额必须是 10 的倍数，单次上限由管理员配置（默认 500，超出需勾选加急/特批）；金额 ≥ 当前最低起始额度显示 FREE，低于则收 1% 手续费，可填 FOOD 内容代替；单月 1 次、每月 1 号自动重置；可上传/命名多张收款码；可查看审批状态与历史；到账后最低起始额度自动 +50（封顶 500）并推送提醒；可改密码、换头像。
- **管理员**：审批列表（批准/打回必填原因/特批二次确认/标记到账/已读/复制审批链接）、账号增删与改密、全局配置、月度统计、审计日志、按月 CSV 导出。
- **PushPlus**：提交、审批、到账自动推送；消息里带 `/s/:短码?t=<token>` 快速审批链接，7 天有效、一次性、重复点击提示“该申请已处理”。在「管理后台 → 全局配置」里填 PushPlus token。
- 到账时效：提交收款码后一般 24 小时内到账；补充收款码造成延误的按 y 分钟 + 24 小时顺延，最长 3 个工作日。
- 提交申请即视为同意全部条款，最终解释权归平台所有。

## 五、安全说明

- 密码用 PBKDF2 加盐哈希后存入 D1，不保存明文；登录令牌 7 天有效，可随时登出作废。
- 快速审批链接带一次性 token，7 天过期，审批后立即失效。
- PushPlus token 存在 D1，不出现在前端代码里。
- 登录连续输错 5 次锁定 15 分钟（记录保存在浏览器本地，懂技术者可清缓存绕过；重要场景请自行加限制）。
