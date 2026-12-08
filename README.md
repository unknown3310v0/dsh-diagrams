# dsh-diagrams

DSH 的图表 fence 渲染插件：Mermaid 与 PlantUML 代码块渲染成可缩放图形。

> **接手本仓库？先读 [AGENT-HANDOFF.md](AGENT-HANDOFF.md)** —— 当前待办、上一轮结论、硬约束都在里面。

## 三种装法

| 装什么 | 得到什么 |
|---|---|
| `dsh-diagrams` | **聚合包**：Mermaid + PlantUML 都可用，两个可各自启用/禁用 |
| `dsh-diagrams-mermaid` | 只要 Mermaid |
| `dsh-diagrams-plantuml` | 只要 PlantUML |

装聚合包后想只留一个，在用户层把另一个设为 `disabled: true` 即可，不必卸载重装。

| 包 | 作用 | 依赖后端 | 浏览器半 |
|---|---|---|---|
| `packages/bundle` | 聚合包，**只有 patch**，不含功能代码 | — | 无 |
| `packages/mermaid` | ```mermaid 代码块 → 可缩放 SVG | 否，纯浏览器 | `lib/client.js` + `lib/shell.js` |
| `packages/plantuml` | ```plantuml / ```puml 代码块 → 可缩放 PNG | 是，走 Host 代理 | `lib/client.js` + `lib/shell.js` |

## 共享外壳是内联的两份拷贝

工具栏、放大视图、源码兜底这些"怎么显示"的部分在 `lib/shell.js`，**两个功能包里各存一份完全相同的拷贝**。

早先它是独立包 `dsh-nebula-ui`，问题有两个：用户会看到一个自己不该装的包；更糟的是外壳只由 mermaid 注入，**只装 plantuml 的人完全拿不到外壳**。现在两个包各自带、各自注入、互不依赖。

代价是改一处要同步改两处。`scripts/check.mjs` 会**逐字节比对**两份文件，并检查幂等挂载保护，所以漏改会直接让自检变红。

## 挂载是幂等的

两个包都会注册 `/nebula-ui/nebula-ui.js` 并往 `<head>` 注入脚本。因此：

- `shell.js` 顶部有守卫：`if (global.__nebulaUi && global.__nebulaUi.version >= 1) return`
- 两份都被加载时只初始化一次，**不会覆盖**已有实例

覆盖会导致已经取过工厂的组件拿到另一份 React 绑定，表现为 hooks 报错或按钮点了没反应。

### 地址前缀：不要用 `/api`

宿主把整个 `/api` 注册成 RPC 前缀路由，未携带客户端凭证的请求会被先截走并回
`401 unauthorized`，插件在同前缀下注册也抢不到。所以引擎与渲染代理一律走自己的前缀：
`/nebula-mermaid/*`、`/nebula-plantuml/*`。

引擎路由在找不到引擎文件时**照常注册**并回 `503 + reason: vendor-missing`，
让「没装好」和「路由不存在」在浏览器侧可区分。

引擎来源按顺序尝试：`mermaid` 官方 UMD（`dist/mermaid.min.js`）→ `dsh-mermaid` 的
`mermaid-runtime.js`（ESM，Host 侧改写成挂 `window.mermaid` 后再吐出）。
形态不匹配时宁可回 503，也不吐半个坏脚本。

## 一个 React 实例

`window.__nebulaUi.create(h, React)` 每次调用都传入调用方自己的 `h` 与 `React`，**不缓存到模块作用域**。这样两个插件各自用页面里的同一份 React，不会出现双 React 导致的 hooks 报错。

外壳内联成两份拷贝后，这一条更关键：如果两份 shell 都覆盖 `window.__nebulaUi`，先加载的插件已经取过工厂，后加载的换掉实例就会让前者拿到另一份 React 绑定。所以挂载必须幂等（见上），`check.mjs` 会守着这个前提。

## 快速开始

```sh
node scripts/check.mjs        # 静态自检：语法、package.json 自洽、契约、硬约束
node test/host.mjs            # Host 半行为：503 降级、405 头、地址归一、注入幂等、413、/api 前缀
node scripts/pack-all.mjs     # 打包预演：npm pack 出来的东西装上能跑吗
node test/parity.mjs          # 仅重构期用：与旧版逐节点比对（基线已移除，现在会跳过）
npm run dev                   # 以上全部 + 监视，改文件即重跑
```

## 配置

**Mermaid 不需要任何配置**，纯浏览器渲染。

**PlantUML 默认开箱即用**：不设置任何环境变量时，插件会自动使用公网服务
`https://www.plantuml.com/plantuml`。

> ⚠️ 这意味着**图源码会发送到公网**。图里如果有业务信息、内部架构、客户数据，
> 请改用自建服务。启动日志会明确提示当前用的是哪一种。

### 改用自建服务

```sh
unset NODE_USE_ENV_PROXY                       # 不 unset，内网地址会被交给 http_proxy
export NEBULA_PLANTUML_URL="http://10.57.230.74:40310"
dsh web
```

地址只填 `host:port` 即可，路径会自动补成 `/uml_to_image`；也可以写完整 URL。

### 插件会自动识别两种后端，你不需要配置协议

| 你填的地址 | 判定 | 实际行为 |
|---|---|---|
| 不填 | official | 用公网 `plantuml.com` |
| `https://www.plantuml.com/plantuml` | official | 走官方 `GET /png/<6bit>` 协议 |
| `http://10.57.230.74:40310` | custom | 走 `POST /uml_to_image` + JSON |
| `http://host:8080/uml_to_image` | custom | 同上 |
| `http://127.0.0.1:8080/plantuml` | official | 官方 jetty 镜像 |

判定顺序：路径含 `uml_to_image` → custom；路径以 `/plantuml` 结尾 → official；
非默认端口 → custom；其余 → official。

### 启动日志会告诉你走了哪条路

```
[dsh-diagram-plantuml] 渲染代理已就绪：/nebula-plantuml/render → http://10.57.230.74:40310/uml_to_image（协议 custom，超时 20000ms）
```

用公网服务时会多打一行警告，提醒图源码的去向。

### 自建一个 PlantUML 服务

官方有 Docker 镜像，它用的是与公网站相同的官方协议（`GET /png/<encoded>`）：

```sh
docker run -d -p 8080:8080 plantuml/plantuml-server:jetty
export NEBULA_PLANTUML_URL="http://127.0.0.1:8080/plantuml"
```

**末尾的 `/plantuml` 不能省**——插件靠路径判定协议：路径以 `/plantuml` 结尾走官方协议，
只有端口没有路径则按自建服务（`uml_to_image` + JSON）处理，对官方镜像会请求错接口。

> 这条组合（本地 jetty + `/plantuml` 路径）**尚未实测**，验证需要本机有 Docker。

## 文档

- [DEV.md](DEV.md) —— 热更、验收清单、发版流程
- [KNOWN-ISSUES.md](KNOWN-ISSUES.md) —— 踩过的坑与规避方式

## License

MIT
