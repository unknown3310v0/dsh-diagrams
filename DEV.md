# 本地开发与热更新

> 这套流程解决一个问题：**改一行代码就想看到效果，而不是每次发版重装。**

---

## 现状

| 项 | 值 |
|---|---|
| 目标位置 | `~/projects/dsh-nebula-diagrams` |
| 装法 | 两个包各自 `link:` 进 profile（改源码即生效） |
| 热更 | `dsh-client-hmr` 轮询 `lib/client.js`；`dsh-hmr` 监听 profile 配置 |
| 主 GUI | `http://127.0.0.1:3080` |

---

## 日常开发：一个终端

```sh
cd ~/projects/dsh-nebula-diagrams
npm run dev          # 自检 + 监视；想只监视不跑检查用 dev:fast
```

然后正常改代码、正常保存。自检在 150ms 去抖后自动重跑，红了立刻提示。

浏览器半的更新由 DSH 自己的 `dsh-client-hmr` 负责（约 500ms 内热替换），**不需要重启 dsh**。React 状态会重置，属于预期行为。

### 改动怎么生效

```
packages/{mermaid,plantuml}/lib/shell.js
  → 两份拷贝，必须同步改（check.mjs 逐字节比对）
  → 由各自包的 Host 半读取并吐出，Cache-Control: no-cache
  → 刷新页面即拿到新版（强刷一次更稳）

packages/*/lib/client.js
  → dsh-client-hmr 轮询 mtime/size，推送 SSE
  → 页面原地重建该插件（0.5 秒内）

packages/*/lib/index.js
  → Host 半，改动需重启 dsh web（dsh-hmr 不一定覆盖）

packages/bundle/cordis.patch.yml
  → 聚合包的挂载清单，改动需重启 dsh web
```

---

## 验收清单（6 条）

1. 任意会话发一段 ```mermaid，出现卡片且图能正常显示
2. 点「放大」→ 覆盖层打开，滚轮能缩放、能拖动、Esc 能关，**且背后的会话页面不跟着滚**
3. 发一段 ```plantuml，**配置正确时出图**；把 `NEBULA_PLANTUML_URL` 故意写错重启，应显示红字原因而不是白屏
4. 只配一半：`unset NEBULA_PLANTUML_URL` 后重启，图区应显示"渲染服务未配置"及配置命令
5. `curl -i -X GET http://127.0.0.1:3080/nebula-plantuml/render` 返回 `405` 且 `Allow: POST`
   （若返回 `Allow: GET, HEAD`，说明插件没挂上，是宿主静态兜底在应答）
6. **只装 plantuml 也能出图**：把 mermaid 插件禁用或卸载后重启，
   `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3080/nebula-ui/nebula-ui.js` 应为 `200`。
   这条守的是"外壳已内联"——早先外壳只由 mermaid 注入，只装 plantuml 会完全没外壳。

全过 → 可以发版。有一条没过 → 继续修。

---

## 发版

版本号要四处一致（三个包 + 根 package.json）：

```sh
# ① packages/{bundle,mermaid,plantuml}/package.json 与根 package.json 的 version
# ② node scripts/check.mjs && node test/host.mjs && node scripts/pack-all.mjs   全绿是硬门槛
# ③ 按依赖顺序发：mermaid → plantuml → bundle
```

**依赖顺序不能反。** 聚合包 `dsh-diagrams` 的 `package.json` 里写了两条 `workspace:*`
指向两个功能包，发布时会替换成具体版本号，所以两个功能包必须先存在。
两个功能包彼此独立、也**不再依赖任何共享库包**（外壳已内联）。

### 必须用 `pnpm publish`，不能用 `npm publish`

`workspace:*` 的替换只在 pnpm 认出这是工作区包时发生，而认工作区靠根目录的
`pnpm-workspace.yaml`（这个文件不能删）。直接 `npm publish` 会把 `workspace:*`
原样发上 registry，用户 `npm install` 直接报 `Unsupported URL Type workspace:`。

```sh
cd packages/mermaid   && pnpm publish --access public
cd ../plantuml        && pnpm publish --access public
cd ../bundle          && pnpm publish --access public
```

发布前想亲眼确认替换生效，用 `pnpm pack` 而不是 `npm pack`：

```sh
cd packages/bundle && pnpm pack --pack-destination /tmp/x
tar -xzOf /tmp/x/dsh-diagrams-*.tgz package/package.json | grep diagram
# 期望看到 "0.2.1" 这样的具体版本号，而不是 "workspace:*"
```

> `scripts/pack-all.mjs` 现在会**真的跑一次 `pnpm pack`** 并解开 tarball 检查替换结果，
> 不再只看配置文件在不在。

> 本机 pnpm 的全局 store 是只读的，跑 `pnpm pack` / `pnpm install` 前需要把
> store 指到可写目录：
> `export npm_config_store_dir=$PWD/.packcheck/store`，
> 否则报 `unable to open database file`。

| 改动性质 | 版本 |
|---|---|
| 改内部结构、注释、补测试 | 不发版，只 commit |
| 修 bug、小改 | patch |
| 新功能、行为变化 | minor |
| 外壳形态重做（用户可感知） | 可一步到 1.0.0 |

---

## 回滚

想回到 npm 正式版：

```sh
dsh plugin --profile web add dsh-diagram-plantuml@<已发布版本>
dsh plugin --profile web add dsh-diagram-mermaid@<已发布版本>
```

注意 `ui` 是两者的依赖，会在安装时自动被拉进来，不必单独装。
