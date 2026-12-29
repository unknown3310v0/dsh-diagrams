# dsh-diagram-plantuml

在 DSH 对话里把 **PlantUML** 代码块渲染成可缩放、可下载的图。

装完之后，写出：

````
```plantuml
@startuml
Alice -> Bob : Hello
Bob --> Alice : Hi
@enduml
```
````

在对话里就会直接显示成一张 PNG 图。

---

## 安装

```sh
dsh plugin --profile web add dsh-diagram-plantuml
```

装完重启 `dsh web`。

**默认无需配置** —— 插件默认使用公网服务 `https://www.plantuml.com/plantuml`，装上就能画。

> ⚠️ **图源码会发送到 plantuml.com。**
> 画公开示例没问题；如果图里有业务架构、客户信息、内部系统细节，
> 请按下面「改用自建服务」配置，让源码不出你的网络。
>
> 插件一次只使用一个渲染服务，**不会在公网与自建服务之间自动切换**。
> 配置 `NEBULA_PLANTUML_URL` 后，源码只会发往你配置的地址。

两个图表都想用？装聚合包 `dsh-diagrams` 一次搞定。

---

## 改用自建渲染服务

```sh
unset NODE_USE_ENV_PROXY                 # 内网地址务必先 unset
export NEBULA_PLANTUML_URL="http://你的服务地址:端口"
dsh web
```

重启后日志会告诉你走的是哪个后端：

```
[dsh-diagram-plantuml] 渲染代理已就绪：... （协议 custom，超时 20000ms）
```

### 自己起一个服务

```sh
docker run -d -p 8080:8080 plantuml/plantuml-server:jetty
export NEBULA_PLANTUML_URL="http://127.0.0.1:8080/plantuml"
```

末尾的 `/plantuml` 不要省 —— 插件靠路径判断该用哪种协议。

### 地址怎么填

插件会自动识别协议，不需要额外配置：

| 地址 | 走哪种协议 |
|---|---|
| 不填 | 公网 `plantuml.com` |
| `http://host:8080/uml_to_image` | 自建服务（POST + JSON） |
| `http://127.0.0.1:8080/plantuml` | 官方协议（GET `/png/<encoded>`） |

---

## 功能

- **自动渲染** —— `plantuml` / `puml` 代码块自动变成 PNG
- **放大查看** —— 点开放大，滚轮缩放、拖拽平移、Esc 关闭
- **下载图片** —— 一键下载 PNG
- **源码切换 / 复制** —— 方便对照修改
- **失败不白屏** —— 显示具体原因并保留源码
- **流式安全** —— AI 正在输出时不抢渲染

---

## 相关包

| 包 | 说明 |
|---|---|
| [`dsh-diagrams`](https://www.npmjs.com/package/dsh-diagrams) | 聚合包：Mermaid + PlantUML 一次装齐 |
| [`dsh-diagram-mermaid`](https://www.npmjs.com/package/dsh-diagram-mermaid) | Mermaid 渲染（纯浏览器，无需服务） |

---

## 常见问题

**连不上渲染服务？**

如果服务在内网，务必先 `unset NODE_USE_ENV_PROXY`。
`curl` 认 `no_proxy` 里 `10.*.*.*` 这种 glob，**Node 不认**，内网请求会被错误地交给
`http_proxy` 从而超时——这是最常见的坑。

**中文变方块？**

服务端需要中文字体。插件会自动注入 `Microsoft YaHei` 等字体配置，
但渲染服务本身没装中文字体的话仍会丢字。

**图太大显示不全？**

卡片内会滚动；点「放大」看完整图。源码超长会返回 413 并提示拆分。

---

## 许可证

MIT · [源码仓库](https://github.com/unknown3310v0/dsh-diagrams)
