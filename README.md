# VPS 流量状态

基于平台通用配置与受控外联代理能力的独立发布型子应用，用于查看搬瓦工（KiwiVM）VPS 当月流量用量、重置倒计时与主机基础信息。

## 开发与测试

需要 Node.js 22.12+ 与 Python 3.9+：

```sh
npm ci
npm test
npm run dev
```

`npm run dev` 启动本机回环开发服务，模拟平台同源端点 `/_platform/config`、`_platform/proxy/service-info` 与 `/_platform/open-config`，可通过 `?mock=normal|high|critical|suspended|unbound|error` 预览各状态（完整页 `/index.html`，卡片预览 `/preview.html`）。

## 打包与契约校验

```sh
npm run package
npm run verify
```

构建与打包生成 `release/<version>/manifest.json` 与 `release/<version>/vps-status-<version>.zip`，由桌面客户端在沙箱来源 `liudemo-subapp://<session>/` 中运行；明文 API 地址与密钥由平台服务端加密保存，永不进入子应用沙箱。
