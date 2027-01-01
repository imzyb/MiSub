# 协议兼容性回归

## 覆盖范围

13 个独立合成样本覆盖 VLESS、VMess、Trojan、Shadowsocks、Hysteria2、TUIC，包含 TCP、WebSocket、gRPC、TLS、SIP003 插件和 salamander 混淆。节点使用保留地址 `192.0.2.1`，凭据均为测试数据。

`tests/unit/protocol-compatibility.test.js` 从 URI 经 `extractValidNodes` 到内置 Clash、sing-box 生成器，断言独立声明的凭据、加密方式、SNI、ALPN、路径、Host、证书验证开关及混淆参数。另覆盖 YAML、Base64 包装、混合节点顺序和不支持的协议过滤。

真实内核检查将全部 13 个节点生成四档完整 `base`、`std`、`full`、`relay` 配置，分别调用 Mihomo `-t` 和 sing-box `check`。检查前核对节点数量，保留生成器输出中的 DNS、规则和策略组，不裁剪节点或配置字段。

## 本地运行

```sh
npm ci
npm run install:clients
npm run test:clients
```

安装器支持 Linux x64 和 arm64，固定 Mihomo `v1.19.36`、sing-box `v1.14.13`，下载官方 release 资产并同时核对固定 SHA-256 与 GitHub API digest。解压使用 Node.js zlib 和系统 tar，不需要 sudo。

地理数据库固定到 `MetaCubeX/meta-rules-dat` 提交 `7bd0550c88c70afdc5111539c65d9ae71398691c` 并验证 SHA-256。安装目录为 `node_modules/.cache/misub-clients`。下载需要网络，版本或摘要不匹配将失败。

可使用 `MIHOMO_BIN`、`SINGBOX_BIN`、`MIHOMO_DATA_DIR` 指定已有内核和数据目录，或将 `--bin-dir` 传给 `scripts/check-client-configs.mjs`。

检查产物与日志保存在 `test-results/clients/`。GitHub Actions 的独立 clients job 执行安装与检查，失败上传该目录。

## 验证边界

检查覆盖固定版本内核对完整配置的解析和字段接受情况，命令不会启动代理服务。通过检查不代表远程规则提供方内容已经下载或验证，也不代表节点连通性、证书有效性或机场服务可用。

Surge、Loon、Quantumult X 继续使用既有结构与规则单测，本轮没有真实客户端加载验收。样本未覆盖全部协议选项、Reality 或所有模板转换链路。
