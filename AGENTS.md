# 本工作区的 agent 指引

这个仓库是 DSH 图表渲染插件（PlantUML + Mermaid）的独立开发工作区。

**开工前必读 [AGENT-HANDOFF.md](AGENT-HANDOFF.md)** —— 当前任务与优先级、上一轮重构的结论、
以及会把你改崩的硬约束，都在里面。它是为"不继承上一轮会话上下文"的 agent 写的。

## 最短路径

```sh
node scripts/check.mjs        # 静态自检：语法 / package.json 自洽 / 契约 / 硬约束
node test/parity.mjs          # 行为对照：与重构前逐节点比对
node test/host.mjs            # Host 半：503 / 405 / 地址归一 / 注入幂等
node scripts/pack-all.mjs     # 发布预演
npm run dev                   # 以上全部 + 监视，改文件即重跑
```

四项全绿才可以说"没坏"。

## 三条最容易踩的

1. `lib/client.js` 里**不能有静态 import**，浏览器 bundle 没有模块解析器；跨包共享只走 `window.__nebulaUi`。
2. 共享外壳由 **mermaid 的 Host 半**注入 `<head>`，别把注入职责挪给 plantuml（它没配地址时也要能降级显示源码）。
3. 颜色一律用 `--dsw-alias-*` 令牌，且按钮文字必须显式给色，否则"按钮没有字"。

完整坑位见 [KNOWN-ISSUES.md](KNOWN-ISSUES.md)。

## 协作约定

用中文回复。给判断先给依据，报告用可验证的证据（实跑输出、行号），不确定就直说，不要圆场。
