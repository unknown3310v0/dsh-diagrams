# 变更记录

## 0.2.6

### 版本兼容

- 三个包的 `engines.dsh` 改为顶层声明 `>=0.2.2-rc.2 <0.5.0-0`，覆盖 DSH 0.2.2-rc.2 之后的 0.2.x / 0.3.x / 0.4.x，并移除不会被读取的嵌套 `dsh.engines` 字段。
- `conversation.chat.markdown.fence` 槽位自 DSH 0.2.2-rc.2 引入，因此下界设为该版本；已在 0.4.0-rc.1 上验证两个围栏渲染器。

### Mermaid：渲染引擎随包安装

- `dsh-diagram-mermaid` 声明 `mermaid` 依赖，安装时自动带入引擎，不再依赖页面里
  恰好存在的 `dsh-mermaid`。
- 扩宽 Host 查找引擎的路径：覆盖 npm 提升安装、pnpm 嵌套安装以及 `DSH_HOME`
  与 `HOME` 不一致的部署。

### PlantUML：失败原因直接展示

- 代理返回 502/504 时，浏览器侧读取并展示代理给出的具体 `message`（例如连不上
  哪个地址、超时多久），不再只显示状态码。
- 文档明确：默认使用公网 `plantuml.com`，一次只用一个渲染后端，**不会**在公网与
  自建服务之间自动切换；配置 `NEBULA_PLANTUML_URL` 后源码只发往配置地址。

### 发布安全

- `scripts/check.mjs` 新增检查：发布物源文件与锁文件不得含内网域名 / 内网 IP，
  不得存在 `package-lock.json`，三个包与根 `package.json` 版本必须一致。
- `scripts/pack-all.mjs` 额外拦截锁文件、`.npmrc`、`.tgz` 进入发布包。
- 仓库文档与测试中的内网地址改成文档示例地址（`192.0.2.1` / `10.x.x.x`）。

## 0.2.5

### 修复：点「放大」后覆盖层不是全屏

**症状**：点击放大后，遮罩层只有卡片那么大、或位置错乱，而不是铺满整个窗口。

**原因**：覆盖层用的是 `position: fixed; inset: 0`，看上去就该是全屏。
但 **CSS 规范里，只要祖先元素带 `transform` / `filter` / `perspective` /
`contain` / `will-change`，`fixed` 就不再相对视口定位，而是相对那个祖先**。
DSH 的消息列表为了滚动与进入动画很可能带这类属性，我们不能假设宿主 DOM 是干净的。

组件原先就地渲染在卡片内部的 `<div>` 里，所以被祖先生效的包含块困住了。

**修法**：用 `React.createPortal` 把覆盖层挂到 `document.body`。
挂上去之后上面只剩 `<body>`，`fixed` 必然相对视口。
`createPortal` 不可用时（极老 React 或 SSR）退回就地渲染，不会白屏。

### 升级提示

升级后重启 `dsh web` 生效。

## 0.2.4

### 修复：装聚合包时 PlantUML 子插件报 `duplicate exact route`

**症状**：装了 `dsh-diagrams`（聚合包）之后，PlantUML 子插件状态是「异常」：

```
原因: webserver: duplicate exact route "/nebula-ui/nebula-ui.js"
```

**原因**：从 0.2.1 起，外壳改成「两个包各自内联、各自注入」，于是 mermaid 和
plantuml 都会注册 `/nebula-ui/nebula-ui.js`。而宿主对相同 `(kind, path)` 的
exact 路由**直接抛错**而不是覆盖：

```js
// dsh-host-webserver/lib/index.js:377
if (table.has(route.path)) throw new Error(`webserver: duplicate ${route.kind} route "${route.path}"`);
```

单独装某一个包时不会触发，只有**同时装两个**（也就是装聚合包）才会——所以在
分开发布的测试里没被发现。

**修法**：两个包的 Host 半都改用 `registerSharedRoute()`，
撞到「重复路由」时**静默跳过**（两份 `shell.js` 内容相同，谁提供都一样），
只吞这一种错误，其它错误照常抛出。

**测试**：`test/host.mjs` 的 webServer 桩原先是个纯数组，不会拒绝重复注册，
这正是这个 bug 能溜过去的原因。现在桩会像真实宿主一样对重复 exact 路由抛错，
并新增用例 8，两种激活顺序都覆盖。

### 升级提示

升级到 0.2.4 后重启 `dsh web` 即恢复，无需重装。

## 0.2.3

### 插件列表里的名字改成与包名一致

`cordis.patch.yml` 里的 `id` 之前是 `diagram-mermaid` / `diagram-plantuml`，
而包名是 `dsh-diagram-mermaid` / `dsh-diagram-plantuml`。DSH 插件列表展示的是
`id`（见 `dsh-app-boot` 的 `id: entry.id`），于是列表里显示的名字和用户装的包对不上，
难以确认自己装的是哪个。

现在 `id` 与包名完全相同：

| 之前 | 现在 |
|---|---|
| `diagram-mermaid` | `dsh-diagram-mermaid` |
| `diagram-plantuml` | `dsh-diagram-plantuml` |

聚合包里的 id 与子包自身保持一致，所以**同时装聚合包和子包不会重复挂载**。

> 已装过旧版的人：`id` 变了，旧条目会留在 `cordis.patch.yml` 里成为孤儿行。
> 升级后建议检查一下，把旧的 `diagram-mermaid` / `diagram-plantuml` 行删掉。

### 正式的用户文档

三个包各补了一份面向使用者的 README（npm 页面会直接显示它）：

- 根 `README.md` 重写 —— 原来的内容全是给维护者看的（shell.js 内联、幂等挂载、
  React 实例），使用者看不懂。现在从"装完能做什么"讲起。
  技术细节移到 `KNOWN-ISSUES.md` 第 6 条。
- `packages/mermaid/README.md` —— 强调纯浏览器、零配置、图不出本机
- `packages/plantuml/README.md` —— 讲清默认走公网的隐私提示、自建服务配置
- `packages/bundle/README.md` —— 讲清聚合包与单个包的关系、怎么只要一个

修掉了旧 README 里的一处错误：写的是 `dsh-diagrams-mermaid`，实际包名是
`dsh-diagram-mermaid`（单数）。

### 工程

- `scripts/pack-all.mjs`：本机 pnpm 不可用（corepack 缓存损坏、离线等）时
  **跳过** workspace 替换验证并提示，不再判失败——那是环境问题不是包的错。
  CI 里 pnpm 一定可用，会真正执行这项检查。

## 0.2.2

### PlantUML 插件开箱即用：不再需要自己配渲染服务

以前不配 `NEBULA_PLANTUML_URL` 就回 503，外部用户拿到包也画不出图。
现在**不配置任何东西，默认使用公网 `https://www.plantuml.com/plantuml`**。

同时支持两种后端协议，**由地址自动判定，用户不需要配置协议名**：

| 地址特征 | 协议 | 请求方式 |
|---|---|---|
| 路径含 `uml_to_image` | custom | `POST {"encoded": base64}` → JSON |
| 路径以 `/plantuml` 结尾 | official | `GET /png/<6bit 编码>` → image/png |
| 非默认端口 | custom | 同上 |
| 其余（含完全不配） | official | 同上 |

自建服务（公司内网那套）的行为**完全没变**，原有配置继续有效。

判定顺序：`uml_to_image` → `/plantuml` → 非默认端口 → 默认 official。

### 注意：图源码会发往公网

使用默认配置时，图的源码会被发送到 `plantuml.com`。启动日志会明确警告这一点。
涉及业务信息的图请改用自建服务。

### 修复

- **官方服务语法错误时返回 HTTP 400 但 Content-Type 是 image/png**（图里画的是错误原因）。
  早先按状态码判定会把它当失败，用户只看得到"上游返回 400"而看不到真正的语法错误。
  现在**只按 Content-Type 判定成败**，那张错误图会正常显示出来。

### 工程

- `test/host.mjs` 重写用例 1（未配置不再报错，改为回落官方服务），
  新增用例 1b（协议判定矩阵）与 1c（6-bit 编码形状校验）。

## 0.2.1

### 新结构：三个包，三种装法

首次发布到 npm。包结构从「两个功能包 + 一个共享库包」改为：

| 包 | 是什么 |
|---|---|
| `dsh-diagrams` | **聚合包**，只有 `cordis.patch.yml`，不含功能代码 |
| `dsh-diagram-mermaid` | Mermaid 渲染，自带内联的 UI 外壳 |
| `dsh-diagram-plantuml` | PlantUML 渲染，自带内联的 UI 外壳 |

三种装法都成立：

1. 装 `dsh-diagrams` → 两个渲染器都可用，可用 `disabled: true` 单独关掉任一个
2. 装 `dsh-diagram-mermaid` → 只有 Mermaid
3. 装 `dsh-diagram-plantuml` → 只有 PlantUML

原来单独的 `dsh-nebula-ui` 包**不再发布**，它被内联成两份拷贝分别放进两个功能包。

这么改是为了修两个问题：用户会看到一个自己不该装的包；以及外壳**只由 mermaid 注入**，
导致只装 plantuml 的人完全拿不到外壳、一张图都渲染不出来。
现在两个包各自注入，互不依赖，`shell.js` 里的幂等守卫保证同时装也只会初始化一次。

代价是改外壳要同步改两处——`scripts/check.mjs` 会逐字节比对两份，漏改直接变红。

### 命名

包名从工作区内部的 `dsh-nebula-*` 调整为上面的名字。
原因：`dsh-nebula` 已被 npm 上的第三方 DSH 插件占用（主题/天气类），沿用该前缀会让用户
误以为这些包是它的配套模块。两个功能包用单数 `dsh-diagram-*`，是为了与已存在的
`dsh-diagram`（Excalidraw 插件）区分。

因为这是**首次发布**，旧名从未上过 registry，不存在迁移负担。

客户端模块 id、`cordis.patch.yml` 的插件 id 与日志前缀已同步改名；
HTTP 路由前缀（`/nebula-ui/*`、`/nebula-mermaid/*`、`/nebula-plantuml/*`）保持不变，
它们是本机内部路径，改名无收益。

### 修复

- **Mermaid 无法渲染，报「无法加载 /api/dsh-diagrams/vendor/mermaid.js」**。
  （这个 `/api/dsh-diagrams/` 是当时那条失效代码里的历史路径，与本次的包名 `dsh-diagrams` 无关。）
  该地址从未被任何 Host 半注册过；更麻烦的是 `/api` 是宿主的 RPC 专用前缀，
  未带客户端凭证的请求会先被 `dsh-client-connection` 截走并回 `401 unauthorized`，
  插件在同前缀下注册也抢不到。现在由 Mermaid 的 Host 半提供
  `/nebula-mermaid/vendor/mermaid.js`，路径刻意避开 `/api`。
  客户端候选地址按「新地址 → 旧地址兜底」排列，失败时会逐条列出每个候选的
  失败原因，不再只报最后一个。
- **引擎文件来源**：环境里可能只有 `dsh-mermaid` 的 ESM 版 `mermaid-runtime.js`
  （结尾是 `export{...}`，用 `<script>` 加载会 `SyntaxError`）。Host 侧现在会把它
  的导出改写成 `window.mermaid=<default>` 后再吐出；形态不匹配时宁可回 503，
  也不吐半个坏脚本。找不到引擎时路由照常注册，返回 `503 + reason: vendor-missing`。
- **超大源码导致连接被掐断**。PlantUML 代理原先在请求体超限时 `req.destroy()`，
  浏览器只看到一次 socket 中断（表现为 `Failed to fetch`），用户无从得知是「图太大」。
  现在回 `413 + reason: body-too-large` 并附可执行提示，客户端也能识别 413。
- **放大视图滚轮缩放时背后的会话页面跟着滚**。`Lightbox` 原用 React 的 `onWheel`，
  它是以 passive 方式挂载的，其中的 `preventDefault()` 被浏览器忽略。
  改为 `ref + addEventListener('wheel', ..., { passive: false })`。
- **图表区无法用键盘打开放大视图**。图表区补 `role="button"`、`tabIndex` 与
  Enter/Space 支持。

### 工程

- 新增 `pnpm-workspace.yaml`。发布依赖 `pnpm publish` 把 `workspace:*` 替换成真实
  版本号，而该替换只在 pnpm 认出工作区时发生；缺此文件会把 `workspace:*` 原样发上
  registry，用户 `npm install` 直接失败。根 `package.json` 的 npm `workspaces` 字段保留，
  供本地 link 布局使用。
- `scripts/pack-all.mjs` 现在会**真的跑一次 `pnpm pack`** 并解开 tarball 校验替换结果，
  不再只看配置文件在不在（`npm pack --dry-run` 展示的是源 package.json，看不出替换）。
- `scripts/check.mjs` 增加两份 `shell.js` 的逐字节一致性校验与幂等挂载校验，
  并适配新的三个包（含聚合包）结构。
- `test/host.mjs` 增加三条回归防护：Mermaid 引擎路由不得落在 `/api` 前缀下；
  请求体超限必须回 413；**plantuml 必须能独立提供外壳**。
- `test/parity.mjs` 在对照基线缺失时显式跳过并说明原因（基线在工作区迁移时移除），
  不再以 `ENOENT` 崩溃，避免被误读成环境故障。

## 0.2.0

共享外壳重构：抽出 `dsh-nebula-ui`，两个图插件不再各带一份 330 行的同名部件。
