# 贡献与维护指南

开发细节见 [DEV.md](DEV.md)，协作注意见 [AGENTS.md](AGENTS.md)；本仓库包含三个 npm 包：`dsh-diagrams`、`dsh-diagram-mermaid`、`dsh-diagram-plantuml`。

## 开发环境与验证

- Node.js 24、pnpm 11

```bash
pnpm install
pnpm test                 # 静态自检 + Host 半行为
node scripts/pack-all.mjs # 打包预演
```

## 提交前检查

- [ ] `pnpm test` 通过
- [ ] 两个功能包的 `lib/shell.js` 保持一致（`scripts/check.mjs` 会校验）
- [ ] 发布物不含内网域名 / 内网 IP / `package-lock.json` / `node_modules`（`scripts/check.mjs` 与 `scripts/pack-all.mjs` 会校验）
- [ ] 不提交 `.npmrc`、token 或未脱敏的源码示例
- [ ] 修改市场材料时同步 `docs/market/` 与 README 说明

## 发布

发布由 `.github/workflows/publish.yml` 在推送 `v*` tag 时执行，顺序是 mermaid → plantuml → bundle；需要仓库 Secret `NPM_TOKEN`。

## GitHub 规范

- 使用 `.github/ISSUE_TEMPLATE/` 与 PR 模板；CI 必须通过。
- 提交信息保持清晰；发版使用 tag。
