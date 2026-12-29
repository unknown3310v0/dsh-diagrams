# dsh-diagram-mermaid

在 DSH 对话里把 **Mermaid** 代码块渲染成可缩放的图。

装完之后，写出：

````
```mermaid
flowchart LR
    A[开始] --> B{判断}
    B -->|是| C[继续]
    B -->|否| D[结束]
```
````

在对话里就会直接显示成一张图，而不是一堆代码。

---

## 安装

```sh
dsh plugin --profile web add dsh-diagram-mermaid
```

装完重启 `dsh web`。

**不需要任何配置** —— 纯浏览器渲染，图不会离开你的机器，也不依赖任何后端服务。

渲染引擎随插件一起安装，不依赖外部 CDN，也不需要额外安装 `dsh-mermaid`。

> 两个图表都想用？装聚合包 `dsh-diagrams` 一次搞定。

---

## 功能

- **自动渲染** —— `mermaid` 代码块自动变成图
- **放大查看** —— 点开放大，滚轮缩放、拖拽平移、Esc 关闭
- **源码切换** —— 一键在「图」和「源码」之间切换
- **复制源码** —— 一键复制
- **失败不白屏** —— 渲染出错时显示具体原因并保留源码
- **流式安全** —— AI 正在输出时不抢渲染，输完才画

支持任意 Mermaid 图表类型：流程图、时序图、类图、状态图、甘特图、饼图等。

---

## 相关包

| 包 | 说明 |
|---|---|
| [`dsh-diagrams`](https://www.npmjs.com/package/dsh-diagrams) | 聚合包：Mermaid + PlantUML 一次装齐 |
| [`dsh-diagram-plantuml`](https://www.npmjs.com/package/dsh-diagram-plantuml) | PlantUML 渲染（需要渲染服务） |

---

## 常见问题

**图没出来？**

界面上会给出红字原因。Mermaid 是纯前端的，最常见的原因是图源码语法有误。

**中文显示成方块？**

Mermaid 在浏览器里渲染，用的是系统字体，一般不会丢字。如果出现，检查浏览器字体设置。

---

## 许可证

MIT · [源码仓库](https://github.com/unknown3310v0/dsh-diagrams)
