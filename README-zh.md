# MiSub

<div align="center">

**一个聚焦订阅节点管理、多客户端订阅生成、内置模板输出与转换链路编排的工具**

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Cloudflare Pages](https://img.shields.io/badge/Cloudflare-Pages-orange.svg)](https://pages.cloudflare.com/)
[![Vue 3](https://img.shields.io/badge/Vue-3.x-green.svg)](https://vuejs.org/)
[![Version](https://img.shields.io/badge/version-v2.8.0-indigo.svg)](#-更新日志)

[功能特性](#-功能特性) • [快速开始](#-快速开始) • [部署指南](#-部署指南) • [使用说明](#-使用说明) • [External API 使用说明](docs/external-management-api-usage.md) • [Wiki 文档](docs/OPERATOR_CHAIN_GUIDE.md) • [v2.5.0 升级指南](docs/UPGRADE_V2.5.md) • [更新日志](#-更新日志)

</div>

---

## 📸 应用截图

<div align="center">

| 登录界面 | 管理界面 |
|---------|---------|
| ![登录界面](images/1.png) | ![管理界面](images/2.png) |

</div>

---

## ✨ 功能特性

### 🎯 核心功能

- **🗂️ 订阅分组 (Profiles)**
  - 自由组合机场订阅和手动节点
  - 为不同场景生成专属订阅链接
  - 支持全选/全不选,操作便捷
  - 自定义分组名称和订阅链接
  - 支持组合订阅嵌套其他组合订阅（Profile Nesting）
  - 订阅链接使用独立 `linkId`，服务端校验并支持重置，退役标识不再可访问

- **📦 订阅与节点分离管理**
  - 机场订阅和手动节点独立管理
  - 批量导入自动分类
  - 支持拖拽排序
  - 一键按地区自动排序

- **🧩 统一模板与链式处理**
  - **操作符链 (Operator Chain)**：支持过滤、重命名、脚本、排序与去重的流式管道
  - 统一模板模型输出 Clash、Sing-Box、Surge、Loon、QX
  - 支持按客户端自动适配模板策略
  - 内置 ACL4SSR 风格完整分流模板预设
  - 支持第三方转换后端接入，MiSub 先完成节点预处理再交给外部后端转换

- **🎨 精致的 UI/UX**
  - 明亮/暗黑模式自动切换
  - 磨砂玻璃质感现代化设计
  - 完善的交互提示和加载状态
  - 响应式布局,支持移动端
  - 中英双语界面，无障碍与对比度适配

- **🌍 公开主页 (Explore)**
  - 访客模式：无需登录即可预览公开分享的订阅
  - 管理员分享：精选中转/直连机场订阅
  - 一键复制：访客可直接复制订阅链接
  - 客户端推荐：主流全平台客户端下载指引

### 🆕 v2.8.0 更新亮点

- **💾 节点持久化与 D1 快照**
  - 新增节点持久化开关，启用即自动全量回填
  - 订阅输出接入 D1 单行快照模型，超大订阅自动分片存储
  - Cron 刷新、外部 API 刷新与手动刷新统一走同一套快照口径

- **🔗 订阅链接标识升级**
  - 订阅链接改用独立 linkId，新增服务端校验，退役标识不再可访问
  - 早期无长度限制的历史订阅 ID 自动兼容，不再阻断保存
  - 支持重置订阅 ID，校验失败时保留弹窗并给出提示

- **🧩 组合订阅与排序能力**
  - 「我的订阅」支持嵌套其他组合订阅（Profile Nesting）
  - 机场订阅可同时使用包含与剔除节点规则，并支持单个订阅禁用自动更新
  - 节点排序新增正则置顶优先级，重排排序键选项

- **🌍 国际化与可用性**
  - 全站中英双语覆盖：设置、弹窗、错误提示与公开页统一走 i18n
  - 无障碍与对比度加固，新增全局确认弹窗替代原生 confirm
  - 修复移动端订阅卡片、页脚、404 页与弹窗层级问题

- **🛠️ 同步与运维**
  - Fork Sync 改为合并式同步：可合则合、冲突回滚，不再重置分支或强推
  - 同步日志与运行摘要统一按北京时间展示

### 🧩 主要能力

- **📝 订阅备注**
  - 为每个订阅添加备注信息
  - 记录官网、价格、到期时间等
  - 在订阅卡片上清晰显示

- **🌐 自定义 User-Agent**
  - 为每个订阅设置独立的 UA
  - 10+ 常用客户端 UA 预设
  - 解决机场 UA 限制问题

- **🔧 Snell 协议完整支持**
  - 支持 Snell v1-v5
  - 完整的参数支持 (reuse/tfo)
  - Surge 配置导入支持

- **📐 模板输出增强**
  - Clash / Sing-Box / iOS 客户端统一走模板主线
  - 支持远程规则集、策略组与地区分组映射
  - 支持内置模板预设与客户端能力兼容表

- **📊 流量与到期时间显示**
  - 订阅卡片显示已用/总流量
  - 到期时间提醒，颜色高亮
  - 手动刷新节点数和流量信息
  - D1 节点持久化：开启后订阅组只从数据库读取节点快照，并由自动刷新 / Cron 更新

### 💾 双重存储支持

- **Cloudflare KV 存储**
  - 极快的查询速度
  - 适合轻度使用
  - 简单易配置

- **Cloudflare D1 数据库**
  - 不受 KV 每日写入次数限制
  - 适合频繁更新
  - 一键数据迁移

### 🔐 安全与定制

- **密码保护**: 管理界面由自定义密码保护
- **高度可定制**: 自定义输出文件名、模板来源、规则级别等
- **数据备份**: 支持导出/导入备份，并可推送/恢复到 WebDAV
- **TG 推送**: 支持 Telegram 通知
- **外部管理 API**: `/api/ext/v1` 提供 Bearer Token 认证的订阅、节点与订阅组管理接口

### 🌍 多格式支持

支持主流代理客户端和格式:

| 客户端 | 格式支持 | 自动识别 |
|--------|---------|---------|
| Clash / Clash Meta | ✅ | ✅ |
| Sing-Box | ✅ | ✅ |
| Surge | ✅ | ✅ |
| Shadowrocket | ✅ | ✅ |
| V2rayN / V2rayNG | ✅ | ✅ |
| Quantumult X | ✅ | ✅ |
| Loon | ✅ | ✅ |

### 📡 支持的协议

- Shadowsocks (SS/SS2022)
- VMess
- VLESS（Quantumult X v1.5.5+ 支持 TLS / REALITY / XTLS Vision 输出）
- Trojan
- Hysteria2 / HY2
- TUIC
- Snell
- WireGuard
- AnyTLS（Quantumult X v1.6.0+ 支持）
- HTTPS
- SOCKS5 / SOCKS5-TLS

### 📦 内置格式说明

- `clash`：兼容性最好，适合主力导出
- `surge`：支持规则模板与地区分组
- `loon`：支持规则模板与地区分组
- `quanx`：支持统一模板输出与基础策略组、规则映射
- `singbox`：JSON 输出，支持统一模板模型与路由规则映射
- `base64`：兜底格式

---

## 🚀 快速开始

### 前置要求

- Cloudflare 账号
- GitHub 账号

### 一键部署

1. **Fork 本仓库**到你的 GitHub 账号
2. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)
3. 进入 `Workers & Pages` → `创建应用程序` → `Pages` → `连接到 Git`
4. 选择你 Fork 的仓库
5. 配置构建设置:
   - **框架预设**: `Vue`
   - **构建命令**: `npm run build`
   - **构建输出目录**: `dist`
6. 点击 `保存并部署`

---

## 📚 部署指南

### 1. 绑定 KV 命名空间 (必需)

部署完成后,进入项目设置:

1. `设置` → `函数` → `KV 命名空间绑定`
2. 点击 `添加绑定`
3. **变量名称**: `MISUB_KV`
4. **KV 命名空间**: 选择或创建一个 KV 命名空间

### 2. 绑定 D1 数据库 (可选,推荐)

**创建 D1 数据库:**
```bash
wrangler d1 create misub
```

**绑定数据库:**
1. `设置` → `函数` → `D1 数据库绑定`
2. 点击 `添加绑定`
3. **变量名称**: `MISUB_DB`
4. **D1 数据库**: 选择刚创建的数据库

**初始化表结构:**
```bash
wrangler d1 execute misub --file=schema.sql --remote
```

> 💡 若无法初始化,可在 Cloudflare 控制台手动执行 `schema.sql`

说明 D1 表结构未更新，请在 D1 控制台执行最新 `schema.sql`。

### 3. 设置环境变量

在 `设置` → `环境变量` 中添加 **生产环境** 变量：

**可选：**

| 变量名 | 说明 | 示例 |
|--------|------|------|
| `ADMIN_PASSWORD` | 管理员登录密码 | `your_secure_password` (未设置则默认为 `admin`) |
| `COOKIE_SECRET` | Cookie 加密密钥 | `64位随机字符串` (推荐留空，系统自动生成) |

**可选（按需设置）：**

| 变量名 | 说明 | 示例 |
|--------|------|------|
| `CORS_ORIGINS` | 允许跨域访问的来源(逗号分隔)，同域可不填 | `https://example.com,http://localhost:5173` |
| `MISUB_PUBLIC_URL` | 站点对外访问的公开域名，用于生成订阅转换回调地址 | `https://your-domain.pages.dev` |
| `MISUB_CALLBACK_URL` | 订阅转换回调基础地址（优先级高于 MISUB_PUBLIC_URL），通常保持默认即可 | `https://your-domain.pages.dev` |
| `CALLBACK_TOKEN_SECRET` | 外部节点回调的签名密钥，未设置时回退为 `COOKIE_SECRET` | `64位随机字符串` |
| `ENABLE_CRON` | 设为 `false` 时，Cron 状态与触发接口会报告 Cron 未启用 | `false` |
| `CRON_TYPE` | `/api/cron/status` 返回的类型标签，通常保持默认 | `node-snapshot-refresh` |
| `ENABLE_AUTH_DIAGNOSTICS` | 设为 `true` 时开启鉴权诊断接口，排查登录问题时临时使用 | `true` |
| `TELEGRAM_PUSH_BOT_TOKEN` 等 | `TELEGRAM_PUSH_BOT_TOKEN` / `TELEGRAM_PUSH_WEBHOOK_SECRET` / `TELEGRAM_PUSH_ALLOWED_USERS`，仅在设置里没有配置 Telegram 机器人时作为兜底 | — |

> `/cron` 的密钥**不是**环境变量：请在后台设置的「自动任务配置」里填写 Cron Secret。未填写时 `/cron` 返回 `500`；鉴权方式为 `Authorization: Bearer <密钥>`（推荐）或 `?secret=<密钥>`。

**前端构建变量（可选）：**

| 变量名 | 说明 | 示例 |
|--------|------|------|
| `VITE_ERROR_REPORT_URL` | 前端错误上报地址，不需要上报可不填 | `/api/system/error_report` |

> 提示：启用错误上报后会发送页面地址与浏览器信息等运行数据，请根据隐私与合规要求进行评估与披露。

### 4. 重新部署

完成配置后,在 `部署` 选项卡重新部署项目。

### 5. 同步上游更新

仓库内置 `.github/workflows/fork-sync.yml`，你的 fork 每天**北京时间 06:00**（cron 里只能写 UTC，即 `0 22 * * *`）会自动把上游 `imzyb/MiSub` 的 `main` **合并**进来。它只做 `git merge`，不会重置分支、也不会强制推送：

| 情况 | 行为 |
| --- | --- |
| 上游没有新提交 | 直接跳过 |
| 能干净合并 | 合并（必要时生成 merge commit）后普通推送，你自己的提交原样保留 |
| 与本地修改冲突 | 回滚本次合并、不推送；Actions 运行摘要里列出冲突文件 |

> 如果上游这次改动了 `.github/workflows/**`，默认的 `GITHUB_TOKEN` 无权推送这类变更：请在该 fork 的 `Settings → Secrets and variables → Actions` 配置 `SYNC_PAT`（细粒度 token，勾选 `Contents: Read and write` 与 `Workflows: Write`），否则该次同步会被跳过。

> 从旧版「镜像」工作流升级过来的 fork，第一次同步会因为 workflow 文件变更而被跳过：在网页点一次 `Sync fork` 即可换上新逻辑，之后不会再被强制覆盖。

冲突需要手动处理：

```bash
git fetch upstream
git merge upstream/main      # 解决冲突
git push origin main
```

想暂停自动同步：Actions 页面选中 `Fork Sync` → `Disable workflow`。

---
## 💡 使用说明

> 订阅组的对外链接由「订阅 ID」决定（自定义 ID 优先，其次为系统生成的 ID）。设置或重新生成订阅 ID 后，旧链接会立即失效，详见 [docs/profile-url.md](docs/profile-url.md)。

### 登录管理界面

1. 部署完成后，公开页面默认 **不开启**（访问域名会显示伪装页）。
2. 请直接访问 `您的域名/login` 进入登录页面。
3. 输入设置的 `ADMIN_PASSWORD` 即可进入管理后台。
    - **注意**：如果未设置 `ADMIN_PASSWORD`，默认密码为 **`admin`**。
    - **首次登录**：使用默认密码登录后，系统会提示您立即在「设置」->「基础设置」中修改密码。

### 添加订阅

1. 点击 `新增订阅`
2. 填写订阅名称和链接
3. (可选) 设置自定义 UA
4. (可选) 添加备注信息
5. (可选) 设置操作符链（详情请参考 [操作符指南](docs/OPERATOR_CHAIN_GUIDE.md)）
6. 保存订阅

### 创建订阅组

1. 在右侧面板点击 `新增订阅组`
2. 选择要包含的订阅和节点
3. 设置分组名称
4. 保存并获取订阅链接

### 转换链路说明

MiSub 默认使用内置转换器将订阅内容转换为目标格式，并支持按需接入第三方转换后端。

处理顺序统一为：机场订阅 / 手动节点 → MiSub 节点预处理（拉取、解析、过滤、重命名、去重、排序等）→ 内置模板输出或第三方后端转换。

当启用第三方转换后端时，MiSub 会把预处理后的节点以内联方式交给外部后端，避免外部后端再次回调 MiSub 节点链接造成 `No nodes were found!` 等抓取失败。多节点会使用 `|` 分隔，以兼容常见 subconverter / FatSheep 后端。

支持的目标格式：

- `clash`
- `surge`
- `loon`
- `quanx`
- `singbox`
- `base64`

内置转换说明：

- `surge` 会根据客户端或 URL 参数保留版本感知。
- `singbox` 会输出 JSON 配置。
- 不支持的目标格式会回退为 `base64`。
- 若在设置或订阅组中启用第三方转换，MiSub 会先完成节点预处理，再将节点交给第三方后端输出目标格式。

### 远端模板占位符

如果你在 `transformConfig` 中使用远端模板，可以在模板里放入以下占位符：

- `<%proxies%>`: 已渲染的代理块
- `<%rules%>`: 规则块
- `<%fileName%>`: 输出文件名
- `<%interval%>`: 刷新间隔
- `<%managedConfigUrl%>`: 模板地址
- `<%targetFormat%>`: 目标格式
- `<%nodeCount%>`: 节点数量
- `<%regionGroups%>`: 地区分组 JSON
- `<%regionGroupNames%>`: 地区分组名称列表
- `<%regionGroupCounts%>`: 地区分组及数量
- `<%regionGroupList%>`: 地区分组清单

#### 示例

```yaml
proxies:
<%proxies%>

proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - 自动选择
      - <%regionGroupNames%>

  - name: 自动选择
    type: url-test
    url: http://www.gstatic.com/generate_204
    interval: <%interval%>
    proxies:
      - <%regionGroupNames%>

rules:
<%rules%>
```

### 数据迁移 (KV → D1)

如果已在使用 KV 存储，想迁移到 D1:

1. 配置 D1 数据库 (参考部署指南)
2. 登录管理界面,进入 `设置`
3. 点击 `迁移数据到 D1 数据库`
4. 确认迁移,等待完成

### 服务集成 Cron

MiSub 提供 `/cron` 接口用于外部定时服务触发订阅刷新，适合 Cloudflare Pages 免费版无法直接使用 Cron Trigger 的场景。

- **兼容链接**：在「设置」→「服务集成」复制 `/cron?secret=[REDACTED]` 链接，可直接配置到 UptimeRobot、Cron-Job.org 等外部监控服务。
- **推荐方式**：如果定时服务支持自定义 Header，建议请求 `/cron` 并设置 Bearer Token Header，避免密钥出现在 URL、浏览器历史或第三方访问日志中。
- **安全提示**：不要公开分享带 `secret` 的 Cron 链接；如果怀疑泄露，请在后台重置 Cron 密钥后更新外部定时任务。

### 🛰️ 代理抓取 (Vercel)

如果由于网络限制导致订阅内容抓取失败，可以额外部署一个用于抓取转发的 Edge Functions 代理：
- [Vercel Fetch Proxy 部署指南](docs/fetch-proxy-tutorial.md)

> 说明：该代理仅作为可选的辅助抓取组件，不属于 MiSub 主站部署方式。MiSub 主站仍然仅支持部署在 Cloudflare Pages。

## 📊 存储类型对比

| 特性 | KV 存储 | D1 数据库 |
|------|---------|-----------|
| **写入限制** | 每日写入次数有限 | 不受 KV 每日写入次数限制 |
| **查询速度** | 极快 | 快 |
| **适用场景** | 读多写少 | 频繁更新 |
| **配置复杂度** | 简单 | 中等 |
| **推荐使用** | 轻度使用 | 重度使用 |

**选择建议:**
- 🔰 **新用户**: 建议直接配置 D1，避免 KV 写入额度限制
- 📈 **现有用户**: 遇到限制可使用迁移工具
- ⚡ **轻度使用**: KV 完全够用,速度更快
- 🚀 **重度使用**: D1 是最佳选择

---

## 🛠️ 技术栈

- **前端**: Vue 3 + Vite + Tailwind CSS
- **后端**: Cloudflare Pages Functions
- **存储**: Cloudflare KV + D1 数据库
- **部署平台**: 仅 Cloudflare Pages

---

## 📚 文档索引

- [External API 使用说明](docs/external-management-api-usage.md)
- [External API 接口总览](docs/external-management-api.md)
- [External API OpenAPI 规范](docs/external-management-api.openapi.yaml)
- [操作符链指南](docs/OPERATOR_CHAIN_GUIDE.md)
- [v2.5.0 升级指南](docs/UPGRADE_V2.5.md)
- [架构说明](docs/architecture.md)
- [数据模型](docs/data-model.md)

## 📝 更新日志

### v2.8.0 (2026-11-23)

**✨ 重点更新：节点持久化、订阅标识重构与全站国际化**
- **节点持久化** - 新增持久化开关，启用即全量回填；订阅输出接入 D1 单行快照模型并支持超大订阅分片，Cron 刷新与外部 API 刷新统一口径。
- **订阅标识 linkId** - 订阅链接改用独立 `linkId`，新增服务端校验与重置能力，退役标识不再可访问，历史 ID 自动兼容。
- **组合订阅与排序** - 支持「我的订阅」嵌套组合订阅、单机场订阅禁用自动更新、机场订阅同时应用包含与剔除规则，节点排序新增正则置顶优先级。
- **国际化与无障碍** - 全站中英双语覆盖，补齐静默失败的用户反馈，加固对比度与焦点样式，全局确认弹窗替代原生 `confirm`。
- **同步工作流** - `Fork Sync` 改为「可合则合、冲突回滚」的合并式同步，运行摘要与日志统一北京时间展示。
- **稳定性修复** - 移动端订阅卡片 / 页脚 / 404 溢出、弹窗层级、访问日志按订阅组归属、订阅缓存保护等一批修复。

### v2.7.0 (2026-05-20)

**✨ 重点更新：订阅生成链路、内置模板与服务集成稳定性增强**
- **第三方转换链路重构** - 第三方转换模式统一先由 MiSub 完成节点预处理，再以内联节点交给外部后端，避免外部后端回调 MiSub 链接导致 `No nodes were found!`。
- **外部转换兼容增强** - 多节点内联统一使用 `|` 分隔，提升 FatSheep / subconverter 等后端对多节点输入的解析稳定性。
- **客户端导入链路修复** - 修复 Clash Party、Shadowrocket 等客户端导入链接与目标格式识别问题，确保订阅输出语义一致。
- **内置模板与规则集补强** - 优化 ACL4SSR provider、IP-CIDR provider、Sing-Box 内置规则源、远程规则集与地区分组映射。
- **自定义规则模板体验** - 新增自定义规则模板能力，优化模板变量帮助文本与折叠交互，减少配置误用。
- **节点刷新与缓存保护** - 订阅保存、手动刷新与外部抓取失败场景下更稳健地保留可用缓存，并在 UI/API 中呈现更明确的失败信息。
- **服务集成 Cron 兼容恢复** - 后端同时支持 `/cron?secret=[REDACTED]` 兼容链接与 Bearer Token Header 推荐方式，修复服务集成页面复制链接后返回 `Unauthorized` 的问题。
- **安全与协议细节** - 加固安全边界，移除直接 `eval` fallback，并补强 Hysteria2 realm、Egern emoji、Quantumult X v1.6.0 AnyTLS、v1.5.5 VLESS TLS / REALITY / XTLS Vision 等协议输出细节。

### v2.5.0 (2026-04-10)

**✨ 重大更新：节点处理引擎大统一与性能优化**
- **操作符链 (Operator Chain)** - 实现节点处理的流式管道化，彻底替代旧版“净化管道”。
- **架构剥离** - 移除了 VPS 监控探针等冗余功能，回归订阅管理核心定位。
- **去中心化转换** - 完善内置转换引擎，减少对外部后端接口的依赖。
- **兼容性桥接 (Legacy Bridge)** - 无缝兼容旧版规则并提供一键迁移工具。
- **Wiki 同步** - 全新编写了操作符指南与升级手册。

### v2.4.0 (2026-01-14)

**✨ 重点更新：统一模板与订阅生成增强**
- **统一模板主线扩展** - 多客户端逐步接入统一模板模型与内置模板预设
- **多端渲染能力增强** - iOS 客户端与 Sing-Box 的模板输出持续补强
- **项目定位收敛** - 聚焦订阅节点管理与多客户端订阅生成


### v2.3.0 (2026-01-03)

**✨ 重要更新:**
- **订阅与节点管理重构** - 订阅编辑、配置文件、节点管理与设置模块全面重构，新增节点筛选、规则编辑与统计卡片
- **订阅管理能力增强** - 新增订阅管理模块，支持多协议转换，强化手动节点管理
- **统一 ID 与数据流** - 引入统一 ID 生成工具，订阅/配置/节点数据整合到 `useDataStore`，移除旧备份与过时认证模块

**🛠️ 接口与安全:**
- **统一 API 响应** - 统一错误处理与响应格式，新增订阅解析模块
- **安全与请求** - 引入 DOMPurify 清理 SVG，API 调用迁移到 `lib/http.js`，优化 CORS 并新增错误上报

**🔧 工具与开发体验:**
- **日志与工具函数** - 优化日志级别与调试输出，统一 timing 常量，`formatBytes` 迁移到共享工具，更新地理工具函数
- **路由与构建** - 新增 Vite 代理规则，移除 `PublicProfilesView` 路由，首页增加 `/explore` 别名
- **测试覆盖** - 新增节点缓存服务单元测试

### v2.2.0 (2026-01-02)

**✨ 核心功能更新:**
- **可视化节点筛选** - 全新的节点规则编辑器，支持标签化管理包含/排除关键词，内置常用地区与协议标签，配置更轻松
- **自定义公开页 Hero** - 支持在后台自定义公共主页的标题与标语，打造个性化门户
- **留言板增强** - 新增数学验证码 (Captcha) 防护机制，优化提交成功反馈体验
- **交互体验优化** - 留言板禁用时提供友好的 Toast 提示，优化移动端入口逻辑

**🎨 界面重构:**
- **设置页全新设计** - 基础设置与服务集成页面采用现代化卡片式布局，功能分区更清晰
- **视觉优化** - 统一了图标风格与色彩系统，优化深色模式体验
- **二维码组件** - 修复二维码遮罩层级与交互问题

**⚡️ 其他改进:**
- **客户端识别升级** - 增强对 Surge、Stash 等客户端的 User-Agent 识别准确度
- **API 修正** - 修复公开配置接口字段缺失问题，增强后端数据安全性

### v2.1.0 (2025-12-30)

**新增功能:**
- ✨ **公开主页 (Explore)** - 访客可无需登录浏览精选订阅
- ✨ **访客模式** - 支持公共资源分享与客户端下载指引
- ✨ **新版登录流程** - 统一入口，更加安全便捷
- 🎨 **布局优化** - 适配公开页与仪表盘的无缝切换

**改进优化:**
- 🎨 优化订阅卡片显示
- 🐛 修复 SS2022 节点错误
- 📚 完善文档和使用说明

### v2.0.0 (2025-12-22)

**新增功能:**
- ✨ 订阅备注功能 - 记录官网、价格等信息
- ✨ 自定义 User-Agent - 解决机场 UA 限制
- ✨ Snell 协议完整支持 - 包含 reuse/tfo 参数
- ✨ Snell 协议完整支持 - 包含 reuse/tfo 参数
- ✨ Surge 配置解析增强 - 支持更多参数

### v1.5.0

**新增功能:**
- ✨ D1 数据库支持 - 解决 KV 写入限制
- ✨ 一键数据迁移工具
- ✨ 存储类型选择

### v1.0.0

**核心功能:**
- 🎯 订阅分组 (Profiles)
- 📦 订阅与节点分离管理
- 🎨 全新 UI 设计
- 🔐 密码保护

---

## 🙏 致谢

感谢赞助商 [ForZTN](https://sponsorship.forztn.com/github/imzyb/MiSub) 对项目服务器的支持，感谢。

本项目基于 [CF-Workers-SUB](https://github.com/cmliu/CF-Workers-SUB) 项目发展而来,感谢 CM 大佬的开源贡献。

---

## 📄 License

[MIT](LICENSE)

---

## 🤝 贡献

欢迎提交 Issue 和 Pull Request!

---

<div align="center">

**如果这个项目对你有帮助,请给个 ⭐ Star 支持一下!**

Made with ❤️ by AI

</div>
