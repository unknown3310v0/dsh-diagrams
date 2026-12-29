# dsh-diagrams

[![CI](https://github.com/unknown3310v0/dsh-diagrams/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/unknown3310v0/dsh-diagrams/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/dsh-diagrams.svg)](https://www.npmjs.com/package/dsh-diagrams)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/unknown3310v0/dsh-diagrams/blob/main/LICENSE)

在 DSH 对话里直接渲染 **Mermaid** 和 **PlantUML** 图表 —— 代码块变成可缩放、可下载的图，而不是一堆文本。

写完 ` ```mermaid ` 代码块发出去，图就出来了。点一下能放大、缩放、拖动，也能切回源码看。

```mermaid
flowchart LR
    A[🌊 Mermaid] --> C{可缩放图形}
    B[☕ PlantUML] --> C
    C --> D[放大 / 下载 / 复制]
```

---

## 安装

三种装法，按需选一个：

```sh
# ① 两个都要（推荐）
dsh plugin --profile web add dsh-diagrams

# ② 只要 Mermaid
dsh plugin --profile web add dsh-diagram-mermaid

# ③ 只要 PlantUML
dsh plugin --profile web add dsh-diagram-plantuml
```

装完重启 `dsh web`。

| npm 包 | 说明 |
|---|---|
| [`dsh-diagrams`](https://www.npmjs.com/package/dsh-diagrams) | 聚合包，一次装齐两个 |
| [`dsh-diagram-mermaid`](https://www.npmjs.com/package/dsh-diagram-mermaid) | 只要 Mermaid |
| [`dsh-diagram-plantuml`](https://www.npmjs.com/package/dsh-diagram-plantuml) | 只要 PlantUML |

> 装了聚合包但只想用一个？在插件设置里把另一个禁用即可，不用卸载重装。

---

## 版本兼容

需要 DSH Web `0.2.2-rc.2` 及以上。三个包的 `engines.dsh` 均为 `>=0.2.2-rc.2 <0.5.0-0`，覆盖 0.2.2-rc.2 之后的 0.2.x / 0.3.x / 0.4.x，不包含 0.5 的预发布版本；下界来自 `conversation.chat.markdown.fence` 槽位的引入版本。已在 DSH 0.4.0-rc.1 上验证 Mermaid 与 PlantUML 围栏渲染、源码切换与放大控件。

---

## 能做什么

| 功能 | 说明 |
|---|---|
| **自动渲染** | 对话里的 `mermaid` / `plantuml` / `puml` 代码块自动变成图 |
| **放大查看** | 小图看不清时点开放大，滚轮缩放、拖拽平移、Esc 关闭 |
| **源码切换** | 一键在「图」和「源码」之间切换，方便对照修改 |
| **复制源码** | 一键复制，方便拿去别处用 |
| **下载** | PlantUML 可下载 PNG |
| **失败不白屏** | 渲染失败时显示具体原因并保留源码，不会给你一个转不完的圈 |
| **流式安全** | AI 正在输出源码时不抢渲染，输完才画，不会闪烁报错 |

支持的语言：
- ` ```mermaid ` —— 任意 Mermaid 图表（流程图、时序图、类图、状态图、甘特图…）
- ` ```plantuml ` / ` ```puml ` —— 任意 PlantUML 图表

---

## 配置

### Mermaid：不需要配置

纯浏览器渲染，装完即用，图不会离开你的机器。

### PlantUML：默认就能用

**不做任何配置也能画图** —— 插件默认使用公网服务 `https://www.plantuml.com/plantuml`。

> ⚠️ **这意味着图源码会发送到 plantuml.com。**
> 画公开的示例图没问题；如果图里有业务架构、客户信息、内部系统细节，
> 请按下面「改用自建服务」配置，让源码不出你的网络。
>
> 插件一次只使用一个渲染服务，**不会在公网与自建服务之间自动切换**。
> 配置 `NEBULA_PLANTUML_URL` 后，源码只会发往你配置的地址。

#### 改用自建服务

```sh
unset NODE_USE_ENV_PROXY                 # 内网地址务必先 unset，否则会被交给 http_proxy
export NEBULA_PLANTUML_URL="http://你的服务地址:端口"
dsh web
```

重启后启动日志会告诉你走的是哪个后端：

```
[dsh-diagram-plantuml] 渲染代理已就绪：/nebula-plantuml/render → http://你的服务地址:40310/uml_to_image（协议 custom，超时 20000ms）
```

#### 自己起一个 PlantUML 服务

有 Docker 的话一条命令：

```sh
docker run -d -p 8080:8080 plantuml/plantuml-server:jetty
export NEBULA_PLANTUML_URL="http://127.0.0.1:8080/plantuml"
```

末尾的 `/plantuml` 不要省 —— 插件靠路径判断该用哪种协议。

#### 地址怎么填（插件会自动识别，不用配协议）

| 你填的地址 | 走哪种协议 |
|---|---|
| 不填 | 公网 `plantuml.com` |
| `http://host:8080/uml_to_image` | 自建服务（POST + JSON） |
| `http://127.0.0.1:8080/plantuml` | 官方协议（GET `/png/<encoded>`） |

---

## 常见问题

**图没出来，显示「渲染失败，已显示源码」？**

原因会直接写在红字里，按提示处理。PlantUML 最常见的是默认公网服务被网络拦截，
或你配置的自建服务连不上。
自建服务在内网时，记得 `unset NODE_USE_ENV_PROXY`（curl 认 `no_proxy` 里的 `10.*.*.*`
这种 glob，Node 不认，内网请求会被错误地交给 `http_proxy`）。

**只装了 PlantUML，界面功能正常吗？**

正常。两个包各自带完整的界面组件，不依赖对方。这是 0.2.1 修掉的问题——早先只装
PlantUML 会连界面都没有。

**图太大了显示不全？**

卡片内会滚动；点「放大」能看到完整图。

**中文变方块？**

PlantUML 服务端需要中文字体。插件会自动注入 `Microsoft YaHei` 等字体配置，
但服务端本身没有中文字体的话仍会丢字，需要给渲染服务装字体。

---

## 开发

```sh
pnpm install
pnpm test                    # 静态自检 + Host 半行为
node scripts/pack-all.mjs    # 打包预演
npm run dev                  # 以上全部 + 监视
```

发布：打 tag 自动发到 npm。

```sh
git tag v0.2.3
git push origin v0.2.3
```

详见 [DEV.md](DEV.md)。

---

## 贡献与维护

- [CONTRIBUTING.md](CONTRIBUTING.md) —— 开发、提交、CI 与发布规范
- [DEV.md](DEV.md) —— 开发细节与多包工作区说明
- [docs/market/README.md](docs/market/README.md) —— 插件市场上架材料
- [SECURITY.md](SECURITY.md) —— 安全问题报告

---

## License

MIT
