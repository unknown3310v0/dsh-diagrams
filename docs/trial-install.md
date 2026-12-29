# 插件试用安装指南

> 给同事与领导的试用说明。**读完第 1、2 节就能决定装不装，第 4 节照着做就能装上。**
> 文档状态：2026-12-11 核对。文中每个数字都来自实跑输出，来源标在括号里。

---

## 1. 一句话说清这是什么

在 DSH 对话里写 ` ```mermaid ` 或 ` ```plantuml ` 代码块，**发出去就是一张图**，不是一堆文本。
图可以放大、缩放、拖动、复制源码，PlantUML 还能下载 PNG。

| 项目 | 内容 |
|---|---|
| 类型 | DSH 插件（聊天区图表渲染器） |
| 包（npm） | `dsh-diagrams`（聚合包，一次装齐）／`dsh-diagram-mermaid`／`dsh-diagram-plantuml` |
| 当前版本 | npm 上：mermaid **0.2.4**、聚合包 **0.2.4**、plantuml **0.2.3** |
| 依赖 | 无需任何服务端即可用（Mermaid 纯前端；PlantUML 默认走公网） |
| 许可证 | MIT |
| 上手成本 | 一条安装命令 + 重启，约 2 分钟 |

**试用建议**：先让 1–2 位同事按第 4 节方式 A（只装 Mermaid）跑通，确认插件机制没问题，
再按方式 B 加 PlantUML。一周后收集问题，再决定是否推广给全组。

---

## 2. 装好之后长什么样（效果预览）

下面是**插件真实渲染出来的画面**，不是设计稿：代码块自动变成图，上方一排按钮是「源码 / 放大 / 下载 / 复制」。

### Mermaid

![Mermaid 渲染效果：流程图卡片与工具栏](img/trial-mermaid.png)

- 工具栏：**源码**（切回代码）、**放大**（弹层缩放拖动）、**复制**
- Mermaid 产物是内联 SVG，所以**没有下载按钮**——这是设计如此，不是坏了

### PlantUML

![PlantUML 渲染效果：时序图卡片，工具栏多一个下载按钮](img/trial-plantuml.png)

- 工具栏比 Mermaid 多一个 **下载**：PlantUML 拿到的是 PNG，可以存成本地图片
- 图是渲染服务画好再传回来的，所以能否出图取决于渲染服务是否可达（见第 6 节）

> 两张图的生成方式：在无头浏览器里加载插件真实的 `shell.js` 与 `client.js`，
> 用 DSH 自己的设计令牌 CSS 配色；Mermaid 用 Host 半吐出的真实引擎文件，
> PlantUML 走本机配置的内网服务（示例地址 `192.0.2.1:40310`）实际渲染。
> 换句话说，截图走的就是用户的那条代码路径，**没有手工画界面**。

### 怎么确认"我装成功了"（30 秒目视版）

| 你看到的 | 结论 |
|---|---|
| 代码块变成图，图上方有「源码 / 放大 / 复制」按钮 | ✅ 装好了 |
| 代码块变成图，按钮里还有「下载」 | ✅ PlantUML 也通了 |
| 还是纯文本代码块 | ❌ 没装上，或没重启、没启用（回第 4 节） |
| 有卡片和按钮，但显示红字「渲染失败，已显示源码」 | ⚠️ 插件在，是渲染服务的问题（第 7 节第一条） |

---

## 3. 先说清楚三件事（决策依据）

### 3.1 装了能得到什么

| 功能 | 说明 |
|---|---|
| 自动渲染 | `mermaid` / `plantuml` / `puml` 代码块自动变图，不用点 |
| 放大查看 | 弹层里滚轮缩放、拖拽平移、Esc 关闭；背后的页面不会跟着滚 |
| 源码对照 | 一键在「图」和「源码」之间切换 |
| 复制源码 | 一键复制，方便贴到别处 |
| 下载图片 | PlantUML 可下 PNG；Mermaid 产物是内联 SVG，**不提供下载按钮** |
| 失败不白屏 | 渲染失败时红字写明原因并保留源码，不会只转圈 |
| 流式安全 | AI 还在输出源码时不抢渲染，输完才画，不闪烁报错 |

### 3.2 装了要付出什么（风险，请领导重点看这条）

**PlantUML 默认把图源码发到公网 `https://www.plantuml.com/plantuml`。**

插件从 0.2.2 起"开箱即用"，不配置任何东西也能画图——代价就是图的源码离开本机。

| 图的内容 | 能不能用默认配置 |
|---|---|
| 公开的示例图、示意图、流程图 | ✅ 可以 |
| 含业务架构、客户信息、内部系统细节、未发布方案 | ❌ 不行，必须指向自建服务（见第 6 节） |

> Mermaid 不存在这个问题——它在浏览器里算，**图不出本机**。

### 3.3 已知的版本情况（截至 2026-12-11 实测）

| 包 | npm 上有 | 说明 |
|---|---|---|
| `dsh-diagram-mermaid` | 0.2.1 / 0.2.2 / 0.2.3 / 0.2.4 | 正常 |
| `dsh-diagrams` | 0.2.1 / 0.2.2 / 0.2.3 / 0.2.4 | 正常 |
| `dsh-diagram-plantuml` | 0.2.1 / 0.2.2 / 0.2.3 | **0.2.4 未发布** |

聚合包 `dsh-diagrams@0.2.4` 的依赖写死为 `dsh-diagram-plantuml: "0.2.4"`，
而该版本在 npm 上不存在，因此：

> ⚠️ **在 plantuml 0.2.4 补发之前，装 `dsh-diagrams`（聚合包，不带版本号）会失败。**
> 试用期请用下面的**方式 B**（锁 0.2.3），或只装 Mermaid。

实测证据（2026-12-11 查 registry）：

```
npm view dsh-diagrams@0.2.4 dependencies
  → { dsh-diagram-mermaid: '0.2.4', dsh-diagram-plantuml: '0.2.4' }
npm view dsh-diagram-plantuml@0.2.4 version
  → npm error 404（该 tarball 不存在）
npm view dsh-diagram-plantuml@0.2.3 version → 0.2.3   ✅ 可装
```

维护者补发 plantuml 0.2.4 后，本节即可删除。
（对应改动：0.2.4 修的是"装聚合包时两个插件注册同一路由导致 PlantUML 报错"，见 `CHANGELOG.md`）

---

## 4. 安装（三种装法，按现状选一种）

> 前置：Node ≥ 20（`node -v` 确认）；`dsh` 命令可用（`dsh --version` 有输出）。

### 方式 A：只要 Mermaid（最安全，推荐做第一步）

零配置、零外发、不依赖网络服务，适合先验证"插件机制本身能不能跑通"。

```sh
dsh plugin --profile web add dsh-diagram-mermaid
```

### 方式 B：两个都要，且今天就能装（推荐做第二步）

锁到已发布的两个版本，绕开 3.3 节的缺版本问题：

```sh
dsh plugin --profile web add dsh-diagram-mermaid@0.2.3 dsh-diagram-plantuml@0.2.3
```

> 先别装聚合包 `dsh-diagrams`，原因见 3.3。

### 方式 C：（plantuml 0.2.4 补发后）一步装齐

```sh
dsh plugin --profile web add dsh-diagrams
```

只想用其中一个，不想卸载重装？在插件设置里把另一个禁用即可。

### 装完必须做的一步

```sh
# 先停掉当前正在跑的 dsh web（Ctrl+C 或关掉终端里的进程）
dsh web
```

**改了配置必须重启**，刷新页面不够——Host 半的代码只在启动时加载。

---

## 5. 验证装上了（照着敲，看输出）

### 5.1 一条命令判断"插件在不在"

```sh
curl -i -X POST http://127.0.0.1:3080/nebula-plantuml/render -d '{"encoded":"eA=="}'
```

| 看到的返回 | 含义 | 怎么办 |
|---|---|---|
| `200` + `{"code":500,...语法错误...}` | ✅ **链路全通**。这是故意喂的坏输入，上游报语法错正说明请求真的送到了渲染服务 | 正常，继续 5.2 |
| `405` + `Allow: POST` | ✅ 插件已挂载，只是请求方法不对 | 正常，继续 5.2 |
| `405` + `Allow: GET, HEAD` | ❌ 插件**没挂上**，是宿主的静态兜底在应答 | 回第 4 节检查安装命令与重启 |
| `503` + `reason: not-configured` | ⚠️ 挂上了但没配地址（0.2.2 以前的行为） | 升级到 0.2.3 及以上 |

> 注意：**同样是 405，`Allow` 头不一样含义完全相反**。这是最容易误判的地方。

### 5.2 Mermaid 的自检

```sh
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:3080/nebula-mermaid/vendor/mermaid.js
```

期望 `200 application/javascript`（本机实测文件约 3.46 MB，首次加载稍慢属正常）。

### 5.3 手工验收（3 条，2 分钟）

在任意会话里依次发这三段：

1. **Mermaid 出图**：
   ````
   ```mermaid
   flowchart LR
       A[输入] --> B{判断} --> C[输出]
   ```
   ````

2. **放大视图**：点图上的「放大」→ 弹层打开 → 滚轮能缩放、能拖动、Esc 能关，
   **且背后的会话页面不跟着滚**。

3. **PlantUML 出图**：
   ````
   ```plantuml
   @startuml
   Alice -> Bob: 你好
   @enduml
   ```
   ````
   出现图 = 通了。若显示红字，**红字本身就是原因**，按它处理。

---

## 6. 内网使用 PlantUML：改用自建服务（涉及业务图必做）

### 6.1 启动前设两个东西

```sh
unset NODE_USE_ENV_PROXY                      # ← 关键，见下方说明
export NEBULA_PLANTUML_URL="http://你的服务地址:端口"
dsh web
```

**为什么必须 `unset NODE_USE_ENV_PROXY`**：当 `NODE_USE_ENV_PROXY=1` 且 `no_proxy` 里写的是
`10.*.*.*` 这类 glob 时，**curl 认这种写法、Node 不认**，内网地址会被塞给 `http_proxy` 走公网，
表现为"curl 明明通，插件一直超时"。

### 6.2 成功标志

启动日志里出现这一行（地址应是你配的那个，不是 plantuml.com）：

```
[dsh-diagram-plantuml] 渲染代理已就绪：/nebula-plantuml/render → http://x.x.x.x:40310/uml_to_image（协议 custom，超时 20000ms）
```

如果看到下面这行，说明**你还在走公网**，涉及业务图时不要继续：

```
[dsh-diagram-plantuml] 正在使用公网 PlantUML 服务：图源码会发送到 https://www.plantuml.com
```

### 6.3 地址怎么填（不用配协议名，插件自动识别）

| 你填的地址 | 走的协议 |
|---|---|
| 不填 | 公网 `plantuml.com` |
| `http://host:port/uml_to_image` | 自建服务（POST + JSON） |
| `http://127.0.0.1:8080/plantuml` | 官方协议（GET `/png/<encoded>`） |

> 末尾的 `/plantuml` 不要省——插件靠路径判断该用哪种协议。

---

## 7. 常见问题

**图没出来，显示红字？**
红字就是原因，按提示做。PlantUML 最常见两种：没配/配错服务地址；内网服务没 `unset NODE_USE_ENV_PROXY`。

**中文变成方块或丢字？**
渲染服务端缺中文字体。插件已自动注入 `Microsoft YaHei / SimHei / Arial Unicode MS` 字体配置，
但仍需**给渲染服务本身装中文字体**。Mermaid 不受影响。

**只装了 PlantUML，界面功能正常吗？**
正常。两个包各自带完整界面，互不依赖（这是 0.2.1 修掉的问题）。

**图太大显示不全？**
卡片内可滚动；点「放大」看完整图。源码过大时会给明确提示，建议拆成多张图。

**装完插件列表里显示「异常」，原因是 `duplicate exact route`？**
这是 0.2.3 及以前同时装两个渲染器时的 bug，0.2.4 已修（两个插件各注册了一份同名 UI 路由）。
按 3.3 节提示等 plantuml 0.2.4 补发，或先只装 Mermaid。

**装错了怎么退？**

```sh
dsh plugin --profile web remove dsh-diagrams            # 或 remove dsh-diagram-mermaid 等
```

然后重启 `dsh web`。插件本身不写业务数据、不改会话内容，卸载后图表代码块回到普通文本块。

> 卸载后 `cordis.patch.yml` 里可能留下 `dsh-diagram-*` 的孤儿行（0.2.3 改过插件 id）。
> 若插件列表里仍显示「异常」，到 `~/.dsh/profiles/web/cordis.patch.yml` 删掉对应的 `- id: dsh-diagram-*` 行再重启。

> 实测过的命令边界：`dsh plugin` 是把参数原样转给 pnpm 的薄壳，
> 所以 `add` / `remove` 等 pnpm 子命令可用；用 `pnpm list` 查已装插件时请从 profile 目录里查。
> 本机当前 pnpm 不可用（见 8.3），这一步需在能跑 pnpm 的环境里执行。

---

## 8. 给维护者的补充

### 8.1 本机已装状态（供对照）

| 项 | 状态 |
|---|---|
| 已装 | `dsh-diagrams@0.2.4`，web profile 已启用 |
| 实际可用 | ✅ PlantUML 路由 `200`、`/nebula-ui/nebula-ui.js` `200`、Mermaid 引擎 `200`（3.46 MB） |
| 三个路由 | 三个包均返回 200，服务正常（2026-12-11 10:15 实测） |

### 8.2 自检证据

```
node scripts/check.mjs     → 全部通过（EXIT=0）
node test/host.mjs         → Host 半行为全部符合预期（EXIT=0）
node scripts/pack-all.mjs  → 打包预演通过（EXIT=0）
```

### 8.3 环境注意

- 本机 `pnpm` 不可用（corepack 下载 `@pnpm/exe` 被源返回 406）。
  `pack-all.mjs` 在这种情况下会跳过 workspace 替换校验并提示，属于环境问题不是包的错。
- 本会话沙箱下 `~/.dsh/profiles/web` 为只读，跑 `dsh web` / `dsh plugin` 需要在终端里手动执行
  （实测：`dsh web` 在本会话直接报 `EROFS ... cordis.yml`）。
- `~/.dsh/profiles/web/node_modules/` 下残留 `dsh-nebula-mermaid` / `dsh-nebula-plantuml` / `dsh-nebula-ui`
  三个软链，其中 `dsh-nebula-ui` 指向的 `packages/ui` **在本仓库已不存在，是断链**。
  三者都不被 `package.json` 引用，不影响使用；清理前请先 `readlink -f` 确认无引用。

### 8.4 文档维护提醒

`DEV.md` 第 126 行仍写着"`ui` 是两者的依赖，会在安装时自动被拉进来"——**该包自 0.2.1 起已不再发布**，
外壳已内联进两个功能包。这条在试用反馈中如被问到，按 `CHANGELOG.md` 为准。

---

## 附：一页速查

```sh
# 装（今天推荐）
dsh plugin --profile web add dsh-diagram-mermaid@0.2.3 dsh-diagram-plantuml@0.2.3
# 重启
dsh web
# 验
curl -i -X POST http://127.0.0.1:3080/nebula-plantuml/render -d '{"encoded":"eA=="}'   # 要 200 或 Allow: POST
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/nebula-mermaid/vendor/mermaid.js   # 要 200
# 内网 PlantUML
unset NODE_USE_ENV_PROXY && export NEBULA_PLANTUML_URL="http://x.x.x.x:40310" && dsh web
# 退
dsh plugin --profile web remove dsh-diagrams
```
