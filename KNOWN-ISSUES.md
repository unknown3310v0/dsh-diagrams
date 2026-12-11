# 踩过的坑

按"症状 → 原因 → 规避"记。每条都是真出现过的，不是预想。

---

## 1. 接口一直超时，但 curl 同一个地址是通的

**症状**：`NEBULA_PLANTUML_URL` 配好了，渲染还是超时；用 `curl http://10.x.x.x:port/uml_to_image` 却能通。

**原因**：`NODE_USE_ENV_PROXY=1` 且 `no_proxy` 里写的是 glob 形式（`10.*.*.*`）。**curl 认这种 glob，Node 不认**。于是发往 `10.x.x.x` 的请求被交给 `http_proxy`，内网地址走公网代理，必然超时。

**规避**：启动 dsh 前 `unset NODE_USE_ENV_PROXY`。错误文案里已把这条写进去。

---

## 2. 405 有两种，含义完全不同

**症状**：`curl -X POST /nebula-plantuml/render` 返回 405，分不清是插件在还是不在。

**原因**：宿主静态兜底对所有不匹配的资源路径都回 `405 Allow: GET, HEAD`；而扫描路由对 handler 只回 `Allow: POST`。

**规避**：看 `Allow` 头。

| `Allow` | 含义 |
|---|---|
| `POST` | 插件已挂载，方法用错了 |
| `GET, HEAD` | 插件根本没挂上，是静态兜底在应答 |

这个差异同时被 `test/host.mjs` 断言保护，别随手改掉。

---

## 3. 插件"没配地址就静默 return"，外部看不出来

**症状**：Cordis Inspector 里 `include:nebula-plantuml` 的 Config 是 `absent`，浏览器收到 404，日志里只有一行 warn。花很久才确认是"没配地址"而不是"插件坏了"。

**原因**：早先 `apply` 在拿不到地址时直接 `return`，路由不注册，也不提供任何可查询状态。

**规避**：现在**即使没配地址也照常注册路由**，请求回 `503 + reason: not-configured`，文案里直接给配置命令。缺配置和上游故障（502/504）从此可区分。

---

## 4. 覆盖层上的按钮"没有文字"

**症状**：深色遮罩上的按钮只有一个框，文字像是透明的。

**原因**：覆盖层背景是自绘的（`rgba(12,14,20,0.88)`），而按钮如果依赖 `color: inherit`，会继承到与背景同色的前景色。反过来在浅色主题下，自造颜色又会和背景撞色。

**规避**：所有颜色取宿主设计令牌（`--dsw-alias-*`），按钮文字显式给 `color: var(--dsw-alias-label-primary)`。**不要自造颜色**，令牌会随明暗主题切换。

---

## 5. 中文丢字

**症状**：图里中文变成方块或直接消失。

**原因**：渲染服务端缺中文字体。

**规避**：`withFont()` 自动注入 `skinparam defaultFontName "Microsoft YaHei,SimHei,Arial Unicode MS"`。作者自己写了 `skinparam defaultFontName` 就不覆盖。

---

## 6. 共享外壳的注入职责（已重构，保留以免走回头路）

**曾经的症状**：两个图表插件同时装上时，其中一个报"共享渲染外壳未加载"；
更严重的是**只装 plantuml 的人一张图都渲染不出来**——因为 `window.__nebulaUi`
只由 mermaid 的 Host 半注入，没装 mermaid 就永远没有外壳。

**当时的规避是错的**：早先这里写着"不要让 plantuml 反过来当注入方"。这条建议正是
上面的缺陷来源——它把外壳的可用性与 mermaid 是否安装绑死了。

**现在的做法**：
- 外壳 `lib/shell.js` **内联进两个包各一份**，两个 Host 半都注册
  `/nebula-ui/nebula-ui.js` 并注入 `<script>`，谁都不依赖谁。
- `shell.js` 顶部有幂等守卫：`if (global.__nebulaUi && global.__nebulaUi.version >= 1) return`。
  两份都被加载时只初始化一次，**不会覆盖**已有实例。
- 两份拷贝必须逐字节一致，`scripts/check.mjs` 会比对，漏改直接变红。

**为什么覆盖会坏事**：`window.__nebulaUi.create(h, React)` 每次都传入调用方的
`h` 与 `React`，且**不缓存到模块作用域**——这是刻意的，为了让两个插件各自用页面里
同一份 React。但如果后加载的那份外壳覆盖了 `window.__nebulaUi`，先加载的插件
已经取过工厂，就会拿着另一份 React 绑定继续渲染，表现为 hooks 报错或按钮点了没反应。
所以「幂等守卫」和「不缓存 React」这两条必须同时成立。

**排查**：`curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3080/nebula-ui/nebula-ui.js`
应为 `200`；返回 404 说明两个包都没挂上。

---

## 7. 客户端 bundle 不能 `import`

**症状**：加了 `import { x } from 'y'` 之后整个插件静默失效。

**原因**：`window.__ModuleLoader__` 的 factory 里没有模块解析器，浏览器侧只认 CommonJS 风格的 `require`，且只认宿主注入的那几个。

**规避**：`lib/client.js` 内**不允许出现静态 import**（`scripts/check.mjs` 第 4 项会拦）。跨包共享只能走 `window.__nebulaUi` 这种全局挂载。

---

## 8. 流式期间渲染会抖动

**症状**：AI 正在输出图源码时，卡片不停闪烁，还偶尔报语法错。

**原因**：源码逐字增长，每来一个字就渲染一次，且中间态本来就语法不合法。

**规避**：`props.streaming` 为真时直接 `return props.children`，保留原始代码块。这是必需的，不是优化。

---

## 9. `btoa` 遇到中文直接抛错

**症状**：源码包含中文时渲染失败：`InvalidCharacterError`。

**原因**：`btoa` 只接受 latin1。

**规避**：先 `TextEncoder().encode()` 转字节再逐字节 `String.fromCharCode`，最后才 `btoa`（见 `b64utf8`）。后端按 UTF-8 解码。

---

## 10. `res.json()` 给出无信息量的报错

**症状**：失败时只看到 `Unexpected end of JSON input`。

**原因**：代理缺失时宿主回退页返回 HTML 而不是 JSON。

**规避**：先 `res.text()` 再 `JSON.parse`，并区分"空响应"与"非 JSON"。错误文案要让人能照着做，不是让人去猜。

---

## 11. 插件自己的路由放在 `/api` 下永远注册不上

**症状**：客户端报「无法加载 /api/dsh-diagrams/vendor/mermaid.js」，而代码里明明注册了路由。

**原因**：宿主把整个 `/api` 注册成 **RPC 前缀路由**，未携带客户端凭证的请求会先被它截走，直接回 `401 unauthorized`（响应体就 12 个字节）。插件在同前缀下注册，请求根本到不了它那里。实测：

```sh
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3080/api/dsh-diagrams/vendor/mermaid.js
# → 401
```

**规避**：插件自己的地址一律用自己的前缀（本仓库是 `/nebula-mermaid/*`、`/nebula-plantuml/*`）。
`test/host.mjs` 用例 6 会断言引擎路由不以 `/api` 开头。

---

## 12. 请求体超限时掐连接，用户只看到 `Failed to fetch`

**症状**：超长图表源码渲染失败，界面只显示笼统的网络错误，完全看不出是"图太大"。

**原因**：早先 `readBody` 超限时 `reject()` 之后紧跟着 `req.destroy()`，socket 被直接断掉，
浏览器侧拿不到任何可读响应。

**规避**：超限只 reject、**不销毁请求**，由上层回 `413 + reason: body-too-large` 并给出
可执行文案；客户端也要单独识别 413，否则会落到通用的 `!res.ok` 分支里丢掉原因。

---

## 13. 放大视图滚轮缩放时，背后的会话页面跟着滚

**症状**：在放大视图里滚轮缩放，图在缩放，但同时整个聊天页面也在上下滚。

**原因**：`onWheel` 用的是 React 合成事件。React 把它以 **passive** 方式挂到根容器上，
监听器里的 `event.preventDefault()` 会被浏览器忽略。

**规避**：改用 `ref` + 原生 `addEventListener('wheel', handler, { passive: false })`。
判断"某个 preventDefault 没生效"时，先看事件是不是 wheel/touch（这两类默认 passive）。

---

## 14. `npm pack` 看不出 `workspace:*` 有没有被替换

**症状**：发布预演全绿，用户安装却报 `Unsupported URL Type "workspace:"`。

**原因**：`workspace:*` 的替换只在 **pnpm** 认出工作区时发生，而 npm 的 `pack --dry-run`
展示的是**源** `package.json`，不会体现替换结果。本仓库根 `package.json` 用的是 npm 风格的
`workspaces` 字段，没有任何 lockfile，混用了 npm 与 pnpm。

**规避**：
- 发布必须用 `pnpm publish`，且根目录要有 `pnpm-workspace.yaml`（删了就不替换）。
- 想确认替换结果，用 `pnpm pack` 后解开 tarball 读 `package/package.json`，`npm pack` 不行。
- `scripts/pack-all.mjs` 因此只校验 `pnpm-workspace.yaml` 是否存在，不校验产物内容。

---

## 15. 两个插件注册同一条 exact 路由会直接抛错

**症状**：装聚合包 `dsh-diagrams` 后，PlantUML 子插件状态「异常」：

```
原因: webserver: duplicate exact route "/nebula-ui/nebula-ui.js"
```

单独装 mermaid 或单独装 plantuml 都正常，**只有两个一起装才炸**。

**原因**：宿主对相同 `(kind, path)` 的 exact 路由**抛错**而不是覆盖：

```js
// dsh-host-webserver/lib/index.js:377
if (table.has(route.path)) throw new Error(`webserver: duplicate ${route.kind} route "${route.path}"`);
```

而 0.2.1 起外壳改成"两个包各自内联、各自注入"，两边都要注册 `/nebula-ui/nebula-ui.js`，
后激活的那个就挂掉。

**规避**：
- 共享路由一律走 `registerSharedRoute()`（两个包的 `lib/index.js` 里各有一份），
  它只吞 `duplicate ... route` 这一种错误，其它照常抛。
- **测试桩必须模拟这个行为**。`test/host.mjs` 的 `makeWebServer` 早先用纯数组，
  重复注册照样成功——正是这个原因让该 bug 溜过了所有测试。现在桩会像真实宿主一样抛错，
  并由用例 8 覆盖两种激活顺序。
- 通用原则：**桩比被测代码宽容，测试就是假的**。宿主有什么限制（路由重复、路径冲突），
  桩里都要还原。

---

## 16. `position: fixed` 不全屏——祖先带 transform 就会失效

**症状**：放大覆盖层只有卡片那么大，或跑到别的位置，而不是铺满窗口。
样式明明写着 `position: fixed; inset: 0; z-index: 9999`。

**原因**：CSS 规范——祖先元素带 `transform` / `filter` / `perspective` /
`contain` / `will-change` 时，会为后代替**新的包含块**，`fixed` 于是相对那个祖先
定位而不是视口。宿主（DSH 消息列表）为了滚动和进入动画很可能带这些属性。

**规避**：
- 覆盖层用 `React.createPortal(children, document.body)` 挂到 body，
  上面只剩 `<body>`，`fixed` 必然相对视口。
- 别把 `fixed` 覆盖层就地渲染在业务组件内部——只要宿主换了带动画的容器，
  它就会静默失效，而这在本地开发环境往往复现不出来。
- 排查这类问题：看 DOM 树里覆盖层的**祖先链**有没有 transform，
  而不是反复调 `z-index`（z-index 只管遮挡，不管定位基准）。
