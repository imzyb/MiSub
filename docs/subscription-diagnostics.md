# 订阅请求性能诊断

`handleMisubRequest` 为每次调用尝试输出一条 `[MiSub Performance]` 摘要。正常响应、提前返回以及抛出异常都经过同一个结束边界。重复结束不会重复记录。日志器抛错不会替换业务响应或原异常，响应正文、状态和响应头保持原有行为。

## 时间范围

时间单位均为毫秒，优先读取单调时钟 `performance.now()`，不可用时回退到 `Date.now()`。时钟读取异常不会中断业务。无有效起止读数或起止时钟来源不同的指标会省略，避免把缺失数据伪装为零。有效同源时钟倒退时将差值限制为零。

- `totalMs` 从 handler wrapper 进入到其返回 `Response` 或抛错为止。
- `storageMs` 从存储类型探测前开始，包含适配器创建以及 `Promise.all` 中配置、订阅集合、订阅组集合读取，成功时在全部读取完成后结束。
- `nodesMs` 仅覆盖 `resolveNodeListWithCache` 调用，包含缓存读取和需要等待的同步节点生成。认证、路由与进入该调用前的处理不计入此阶段。调用失败时在异常处理和访问日志之前结束。
- `renderMs` 从节点 resolve 成功后开始，在 wrapper 结束时关闭。它覆盖后续响应准备与所有输出分支，包括 nodes、Base64、内置渲染、外部转换、重定向和节点解析后的错误返回。它是实际经过的墙钟时间，包含 transform、模板或转换所等待的网络操作，不能当作纯 CPU 时间。

只输出已经开始且具备有效读数的阶段。异常时，仍在执行的阶段记录截至结束边界的时间。认证早退不会出现 `nodesMs` 或 `renderMs`，存储前抛错不会出现存储阶段，节点 resolve 抛错不会出现渲染阶段。阶段之间可能有未单独归类的工作，各阶段之和无需等于 `totalMs`。

这些指标描述前台等待路径。通过 `waitUntil` 安排的任务可能在前台期间启动，摘要不会等待它们全部完成，也不代表后台任务总耗时。handler 返回以后，网络发送和流式响应 body 的后续读取不在计时范围内，因此 `totalMs` 不能用来推断客户端完整下载耗时。

## 摘要字段

摘要仅从固定字段白名单取值。

- 有可用响应时记录 HTTP `status`，未获得响应时记录 `outcome`，值为 `success` 或 `error`。
- `cache` 表示本次节点解析决策。`HIT` 使用新鲜聚合缓存，`REFRESHING` 返回可用旧缓存并进入后台刷新分支，`MISS` 同步生成节点，`BYPASS` 由强制刷新或持久化模式绕过聚合缓存。尚未决策或无法识别的值记为 `unknown`。`REFRESHING` 不保证本次实际启动刷新，防抖和运行上下文仍可能阻止刷新。
- `nodeCount` 来自 `generationStats.totalNodes`。
- `sourceCount` 来自 `generationStats.sourceCount`。生成路径通常是 HTTP 订阅源数量，聚合缓存路径由缓存模块填写目标订阅项数量，可能包含手动节点项。跨缓存路径比较时需要考虑这一口径差异。
- `successCount`、`failCount` 来自本次前台生成统计。成功计数表示生成流程获得可用内容的源，可能包含单源缓存回退，不能直接解释为远程 HTTP 请求成功数。聚合缓存命中时没有本次前台上游成功或失败观测，这两个字段省略，避免把缓存统计里的占位零误读为上游结果。

计数必须为有限且非负的 number。`null`、布尔值、字符串、无穷和 `NaN` 均省略。没有生成统计时省略计数，真实观测的数值零保留。

## 隐私边界

新增性能摘要不记录原始 URL、token、订阅 ID 或名称、节点 URI、User-Agent、错误对象、错误消息或堆栈。未知缓存值也不会原样输出。

此脱敏保证仅适用于新增的 `[MiSub Performance]` 摘要。现有请求、UA、访问、缓存和异常日志保持原样，本次改动不构成对现有日志的脱敏审计或承诺。

## 定向验证

```sh
npx vitest run tests/unit/subscription-performance-diagnostics.test.js tests/unit/misub-performance-handler.test.js
npx eslint functions/modules/subscription/main-handler.js functions/modules/subscription/performance-diagnostics.js
npx prettier --check functions/modules/subscription/main-handler.js functions/modules/subscription/performance-diagnostics.js tests/unit/subscription-performance-diagnostics.test.js tests/unit/misub-performance-handler.test.js docs/subscription-diagnostics.md
```

helper 测试使用确定性时钟验证阶段算术、缺失指标、非法数值、时钟降级与日志器异常。真实 handler 测试覆盖缓存 HIT 的 nodes 与 Base64 输出、提前返回、原异常透传、摘要脱敏和 logger 抛错后的响应一致性。
