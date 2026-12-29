# dsh-diagrams

在 DSH 对话里直接渲染 **Mermaid** 和 **PlantUML** 图表 —— 代码块变成可缩放、可下载的图。

这是**聚合包**：装它一次，两个渲染器都装上，可以各自启用或禁用。

---

## 安装

```sh
dsh plugin --profile web add dsh-diagrams
```

装完重启 `dsh web`，就可以用了：

````
```mermaid
flowchart LR
    A[开始] --> B{判断}
    B -->|是| C[继续]
```
````

````
```plantuml
@startuml
Alice -> Bob : Hello
@enduml
```
````

---

## 只要其中一个？

两种方式，任选：

**方式一：装聚合包后禁用另一个**

在插件设置里把不要的那个设为禁用，不用卸载。

**方式二：直接装单个包**

```sh
dsh plugin --profile web add dsh-diagram-mermaid    # 只要 Mermaid
dsh plugin --profile web add dsh-diagram-plantuml   # 只要 PlantUML
```

---

## 两个渲染器的区别

| | Mermaid | PlantUML |
|---|---|---|
| 渲染位置 | 你的浏览器 | 需要渲染服务 |
| 需要配置 | ❌ 不需要 | ⭕ 默认用公网服务，可改自建 |
| 图会不会离开本机 | 不会 | 默认会（可用自建服务避免） |
| 下载格式 | 内联 SVG | PNG |

> ⚠️ PlantUML 默认使用公网 `plantuml.com`，**图源码会发送到那里**。
> 涉及敏感内容请配置自建服务，详见
> [dsh-diagram-plantuml 说明](https://www.npmjs.com/package/dsh-diagram-plantuml)。
>
> 一次只使用一个渲染服务，不会在公网与自建服务之间自动切换。

---

## 功能

- **自动渲染** —— 代码块自动变成图
- **放大查看** —— 滚轮缩放、拖拽平移、Esc 关闭
- **源码切换 / 复制**
- **下载** —— PlantUML 可下载 PNG
- **失败不白屏** —— 显示具体原因并保留源码
- **流式安全** —— AI 正在输出时不抢渲染

---

## 子包

| 包 | 说明 |
|---|---|
| [`dsh-diagram-mermaid`](https://www.npmjs.com/package/dsh-diagram-mermaid) | Mermaid 渲染，纯浏览器 |
| [`dsh-diagram-plantuml`](https://www.npmjs.com/package/dsh-diagram-plantuml) | PlantUML 渲染，需要服务 |

两个子包各自带完整的界面组件，**不依赖对方**，可以单独安装使用。

---

## 许可证

MIT · [源码仓库](https://github.com/unknown3310v0/dsh-diagrams)
