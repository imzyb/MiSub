# 质量检查

## 本地命令

使用 Node.js 22，在仓库根目录执行以下命令。

```sh
npm ci
npm run quality
```

`npm run quality` 依次运行 Vitest 单元测试、ESLint 和 Vite 生产构建。

```sh
npm run test:run
npm run lint
npm run build
```

浏览器回归使用 Playwright 和 Chromium，以本地测试数据运行，无需生产账号。

```sh
npx playwright install --with-deps chromium
npm run test:browser
```

`test:browser` 的入口为 `node scripts/browser-regression.mjs`。运行器启动并清理本地 Vite 服务，使用真实组件和产品样式，将结果 JSON 和失败截图写入已忽略的 `test-results/browser/`，以非零退出码报告回归。

固定矩阵覆盖中英文、浅深色以及 320×480、375×667、768×600、1280×800 共 16 组布局。检查 inline 和 Teleport 菜单的视口边界、方向键、Home、End、禁用项跳过、Esc 焦点返回，以及搜索匹配数量、清空搜索、清除分组筛选和文档横向溢出。测试使用本地模拟数据，不验证生产登录、真实保存或客户端网络连通性。订阅 smoke 由全量单测中的 `subscription-smoke.test.js` 等测试运行。

## GitHub Actions

`.github/workflows/quality.yml` 响应所有 pull request、推送至 `main` 和手动触发。工作流仅授予 `contents` 读取权限，两次 checkout 均关闭凭据持久化。同一工作流及 ref 的新运行会取消过时运行。

两个独立 job 均使用 Ubuntu 24.04、Node.js 22、npm 缓存和 `npm ci`，各自最多运行 20 分钟。

- `quality` checkout 获取完整历史，依次执行增量格式检查、单元测试、ESLint 和生产构建。
- `browser` 安装 Chromium 及系统依赖后执行 `npm run test:browser`。失败时上传 `test-results/` 中的截图和日志，产物保留 7 天。没有产物时上传步骤会警告，原始失败保留在 job 日志中。

工作流不部署应用，也不自动修改代码。仓库管理员可以将两个 job 的结果设为必需检查。

## 增量 changed-files 格式门禁

```sh
npm run format:changed -- --base HEAD^
node scripts/check-changed-format.mjs --base <SHA> --head HEAD
```

`--base` 必需，`--head` 默认 `HEAD`。`--cwd <directory>` 指定 Git 仓库目录，供临时仓库测试及本地调用使用。基准接受 SHA 或可解析的提交引用，无法解析时失败。

检查器使用 `execFile` 和参数数组执行 Git，通过 `git diff --name-only -z --diff-filter=ACMR base head` 获取新增、复制、修改和重命名后的文件。路径以 NUL 分隔，支持空格、换行和非 ASCII 字符。删除、当前 checkout 中不存在或非普通文件、`.prettierignore` 忽略的文件、没有 Prettier 解析器的文件均跳过。

每个候选文件使用当前 checkout 的完整内容和对应 Prettier 配置运行 `prettier.check`。格式错误、读取错误和解析错误列出文件路径并以非零退出码结束。没有可检查文件时成功。检查器不写文件，不包含额外的暂存、未暂存或未跟踪文件发现逻辑。显式 `--head` 只改变候选路径范围，内容仍来自当前 checkout，调用方需保持 checkout 与目标提交一致。

CI 通过 `FORMAT_BASE` 环境变量选择基准。

- PR 使用 `github.event.pull_request.base.sha`，目标为当前 checkout 的 `HEAD`，即默认 PR merge commit。
- push 使用 `github.event.before`，目标同样为 checkout 的 `HEAD`。全零 `before` 使用空树，覆盖首次推送的所有文件。
- 手动运行使用 `HEAD^`。没有父提交时按无法解析基准失败。

CI 执行 `node scripts/check-changed-format.mjs --base "$FORMAT_BASE"`，不单独 checkout PR head，也不计算 merge-base。

保留原有 `format` 和 `format:check` 命令。全仓格式检查存在历史问题，因此 CI 只对本次提交范围涉及的完整文件执行格式门禁。历史文件未被批量格式化。`npm run quality` 保持单元测试、lint、构建的本地组合，增量检查通过独立命令显式传入基准。

## 回归测试

```sh
npm run test:run -- tests/unit/changed-format.test.js
npm run test:run -- tests/unit/quality-workflow.test.js
```

增量格式测试创建独立临时 Git 仓库并调用真实 CLI，覆盖新增、修改、重命名、删除、特殊路径、忽略规则、无解析器、空变更、无效引用、显式目标、当前 checkout 内容、全零基准及解析失败。断言检查前后文件内容一致，历史格式问题只在文件进入比较范围时影响结果。

配置测试使用现有 `js-yaml` 解析工作流，验证事件、权限、取消过时任务、Node 版本、干净安装、执行顺序、浏览器失败产物及 npm 命令契约。
