# 插件市场上架材料

市场（dshmarket / awesome-dsh-plugin）**不会自动收录** npm 上的包，必须提 PR。

## 提交流程

1. Fork https://github.com/awesome-dsh-plugin/awesome-dsh-plugin
2. 把 `unknown3310v0__dsh-diagrams.yml` 放到 `data/plugins/` 目录下
3. 提 PR

文件名必须与 `url` 推出的 slug 一致：`owner__repo.yml`。

## 字段说明

| 字段 | 取值 | 说明 |
|---|---|---|
| `url` | `https://github.com/unknown3310v0/dsh-diagrams` | 指向仓库根，不是子目录 |
| `name` | `unknown3310v0/dsh-diagrams` | 列表里的链接文字 |
| `category` | `ui` | 合法值见市场目录的 `categories` |
| `description.en` | 必填，单行，以句号结尾 | |
| `description.zh` | 可选，不写维护者会补 | |
| `icon` | 必须是 GitHub 图床上的**位图**（png/jpg/webp），不收 svg | `assets/icon-180.png` |

## 为什么 url 指向仓库根而不是子目录

仓库是 monorepo（一个仓库出三个包），规范建议 monorepo 指向子目录。
但这里是「一个产品、三种装法」，根 README 才是入口——指向 `packages/bundle`
会让用户以为只能装那一个，也看不到另外两种装法的说明。

## 图标

`assets/icon-180.png`（180×180，深色圆角底 + 分支图）。
来源 SVG 未入库——市场不收矢量图，且 png 已够用。

## 重新生成图标

```sh
convert -background none assets/icon-180.svg -resize 180x180 assets/icon-180.png
```
