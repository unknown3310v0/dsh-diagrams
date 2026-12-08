# AGENT-HANDOFF.md

> 给接手这个工作区的 agent 的上下文交接。**先读完这一份再动手**，它省掉你重新考古的时间。
> 最后更新：2026-12-07，对应上一轮会话的收尾状态。

---

## 0. 一句话背景

这是 DSH 的两个图表 fence 渲染插件（PlantUML + Mermaid）。上一轮刚从"塞在业务前端仓库里、两个包各抄一份 UI"重构成**独立工作区 + 共享外壳**。重构本身已完成且自检全绿，**但迁移到最终位置这一步还没做，这是你的第一件事**。

---

## 1. 你的任务，按优先级

### 任务 1（阻塞后续）：完成迁移 —— 用户在终端执行，你负责指引和验证

当前工作区还在临时位置。`~/projects` 与 `~/.dsh/profiles/web` 对沙箱**只读**，所以 `mv` 和改 profile 必须用户在终端里跑。

```sh
./scripts/migrate.sh --dry-run   # 让用户先看
./scripts/migrate.sh             # 真正执行
```

它会：备份 profile 的两个文件 → `mv` 到 `~/projects/dsh-nebula-diagrams` → 改写三个 `link:` 指向。
跑完之后依赖需要重新解析，按脚本输出的提示让用户执行 `dsh plugin --profile web add ...` 或重启 `dsh web`。

> ⚠️ 迁移后**当前会话的工作目录会失效**（目录被搬走了）。这是预期行为，不要试图"修复"它。

**验证迁移成功**：`curl -i -X POST http://127.0.0.1:3080/nebula-plantuml/render -d '{"encoded":"eA=="}'`

| 返回 | 含义 |
|---|---|
| `405` + `Allow: POST` | 插件已挂载 ✅ |
| `503` + `reason: not-configured` | 已挂载但没配地址（下一步解决）|
| `405` + `Allow: GET, HEAD` | 没挂上，是宿主静态兜底 ❌ |

### 任务 2：让 PlantUML 真正出图

上一轮实测：**渲染后端 `http://10.57.230.74:40310/uml_to_image` 是通的**（200 / 0.63s），问题只在前端进程的环境变量。启动 dsh 前需要：

```sh
unset NODE_USE_ENV_PROXY          # 不 unset 则内网地址会被交给 http_proxy，必然超时
export NEBULA_PLANTUML_URL="http://10.57.230.74:40310"
dsh web
```

成功标志：启动日志出现
`[dsh-nebula-plantuml] 渲染代理已就绪：/nebula-plantuml/render → http://10.57.230.74:40310/uml_to_image`

然后按 `DEV.md` 的 5 条验收清单点一遍。**第 3、4 条是上一轮真正修好的部分**，必须验：
- 第 3 条：故意把 URL 写错重启 → 应显示红字原因，不是白屏
- 第 4 条：`unset NEBULA_PLANTUML_URL` 重启 → 应显示"渲染服务未配置"及配置命令

### 任务 3（待用户决策）：确认 `dsh-sidebar-plantuml` 是否功能重叠

profile 里还装着一个第三方包 `dsh-sidebar-plantuml@0.1.0`，它是 **TeaVM 编译的纯浏览器 PlantUML 引擎，不需要任何服务端**。和本项目的 PlantUML 插件定位冲突。

**我没有动它，也不知道冲突是否真实存在**——如果它只作用于侧边栏预览、不管聊天区，那两者不冲突。**先问用户**，再决定这是"应该删掉的冗余"还是"各管一块的互补"。不要自作主张卸载。

### 任务 4（可选）：清理旧包

`frontend/dsh-plugins/packages/{plantuml,mermaid}` 还在，已被本工作区取代。上一轮刻意保留，等新版验证通过后再删。**删之前先 `readlink -f` 确认 profile 已不指向它**。

---

## 2. 这个工作区的结构

```
dsh-nebula-diagrams/          （目录名是历史遗留，包名现在是 dsh-diagram*）
├── packages/bundle/        聚合包 dsh-diagrams：只有 cordis.patch.yml，无功能代码
├── packages/mermaid/       dsh-diagram-mermaid：引擎加载 + lib/shell.js（外壳副本）
├── packages/plantuml/      dsh-diagram-plantuml：Host 代理 + lib/shell.js（外壳副本）
├── test/parity.mjs         行为对照：与重构前逐节点比对（基线已移除，会跳过）
├── test/host.mjs           Host 半行为：503/405/地址归一/注入幂等/413/外壳路由
└── scripts/{check,watch,pack-all,migrate,sync-profile-rename}
```

**外壳是两份拷贝**：`packages/{mermaid,plantuml}/lib/shell.js` 内容必须完全一致，
`check.mjs` 逐字节比对。改一处不改另一处 = 两个包里同一按钮行为不同。

**改完一定要跑**：`npm run dev`（自检 + 监视），或分别跑 `check` / `test/host` / `pack:all`
（`test/parity.mjs` 的基线已在迁移时删除，现在会跳过）。

> 本机 pnpm 的全局 store 只读，跑 `pnpm install` / `pnpm pack` 前先
> `export npm_config_store_dir=$PWD/.packcheck/store`。

---

## 3. 必须知道的硬约束（踩过才知道的）

完整版在 [KNOWN-ISSUES.md](KNOWN-ISSUES.md)，这四条是会让你改崩的：

1. **客户端 bundle 不能 `import`**。`lib/client.js` 里出现静态 import 会让插件**静默失效**。跨包共享只能走 `window.__nebulaUi`。`scripts/check.mjs` 第 4 项会拦。

2. **两个 Host 半都必须注入外壳，且必须幂等**。外壳 `lib/shell.js` 内联在两个包里各一份，
   各自注册 `/nebula-ui/nebula-ui.js` 并注入 `<script>`。
   （旧约束"只让 mermaid 注入"是错的，已废止——它导致只装 plantuml 的人拿不到外壳。）
   两份拷贝必须逐字节一致，`check.mjs` 会拦；`shell.js` 顶部的幂等守卫不许删，
   删了会让后加载的那份覆盖 `window.__nebulaUi`，造成双 React。
   `Frame` 接收 `figure` 函数，是为了让各自的渲染留在各包、公共外壳内联复用。

3. **405 有两种**。`Allow: POST` = 插件在；`Allow: GET, HEAD` = 插件没挂上（宿主静态兜底）。前端就是靠这个区分，别改掉。

4. **不要用自造颜色**。所有颜色取 `--dsw-alias-*` 令牌，且按钮文字必须显式给色。覆盖层背景是自绘的，`color: inherit` 会继承到同色 → "按钮没有字"。

还有一条环境坑：`NODE_USE_ENV_PROXY=1` 加 `no_proxy` 里的 glob（`10.*.*.*`）组合下，**curl 认这种 glob，Node 不认**，内网请求会被塞给 `http_proxy`。

---

## 4. 上一轮做了什么（供你判断风险）

| 项 | 结果 |
|---|---|
| 抽共享外壳 | 330 行重复代码合并；`Lightbox`/`Frame` 仅差渲染节点和下载按钮 |
| 行为对照 | 与重构前**逐节点逐属性相等**（`test/parity.mjs`）|
| Host 半 503 降级 | 未配地址时**照常注册路由**回 503，不再静默 return |
| `package.json` 修悬空 | 删掉不存在的 `src`/`lib/types`，补 LICENSE/keywords |
| 新增强制校验 | `check` / `parity` / `host` / `pack-all` 四项全绿 |

**注意 `test/parity.mjs` 的写法**：它把旧版源码按函数名切出来重建，再比对 vnode 树。这依赖旧包仍在原位置。**一旦任务 4 删掉旧包，这个测试会失效**——那时应该把它转为快照测试（把期望树存成 JSON 基线）。

---

## 5. 与用户的协作方式

- 用户是中文母语，**用中文回复**。
- 偏好**简洁直接、有依据**。上一轮他明确认可"先给判断依据再动手"和"每步可独立验证"。
- 他重视**诚实标注不确定性**：不确定的地方直接说"我不知道"，不要圆场。
- 报告时给**可验证的证据**（实跑的输出、行号、命令结果），不要只说"已完成"。

---

## 6. 快速自检命令

```sh
node scripts/check.mjs        # 语法 / package.json 自洽 / 契约 / 硬约束
node test/parity.mjs          # 与重构前行为逐节点比对
node test/host.mjs            # Host 半：503 / 405 / 地址归一 / 注入幂等
node scripts/pack-all.mjs     # 发布预演：pack 出来的东西装上能跑吗
```

四项全绿才可以说"没坏"。
