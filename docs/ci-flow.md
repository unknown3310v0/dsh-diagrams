# 发布流水线（CI）流程图

依据：仓库里只有一个工作流 —— `.github/workflows/publish.yml`（tag `v*` 或手动触发）。
下面两张图与它逐步对应，**没有加仓库里不存在的步骤**（例如没有 `parity.mjs`，CI 里也不跑它）。

## 一、Mermaid

```mermaid
flowchart TD
    subgraph TRIGGER["触发"]
        T1["push tag v*"] --> J
        T2["workflow_dispatch<br/>dry_run 默认 true"] --> J
    end

    J["job: publish<br/>ubuntu-latest · Node 22 · pnpm 11<br/>permissions: contents: read"]

    J --> S1["① checkout@v4"]
    S1 --> S2["② setup-node@v4<br/>Node 22 · 刻意不传 registry-url"]
    S2 --> S3["③ pnpm/action-setup@v4<br/>version 11（需 Node ≥ 22.13）"]
    S3 --> S4{"④ 写 .npmrc 认证<br/>NPM_TOKEN 为空?"}
    S4 -- 是 --> F1["::error:: 失败退出"]
    S4 -- 否 --> S5["删仓库根 .npmrc<br/>写 NPM_CONFIG_USERCONFIG 指向的文件<br/>+ packages 三个子目录各写一份<br/>case 子串校验 token 落盘"]
    S5 -- 未写入预期 token --> F1
    S5 --> S6{"⑤ 验证认证<br/>_authToken 非空? 根目录无 .npmrc?"}
    S6 -- 否 --> F2["::error:: 失败退出"]
    S6 -- 是 --> S7["npm whoami --registry=npmjs.org"]
    S7 --> S8["⑥ pnpm install --no-frozen-lockfile<br/>失败自动重试一次"]
    S8 --> S9["⑦ 自检<br/>node scripts/check.mjs<br/>node test/host.mjs<br/>node scripts/pack-all.mjs"]
    S9 -- 任一非 0 --> F3["job 失败，不发布"]
    S9 -- 全绿 --> S10{"⑧ 是否 tag 触发?"}

    S10 -- 是 --> S11{"tag 版本 == 三个包 version?"}
    S11 -- 否 --> F4["::error:: 版本不一致，失败退出"]
    S11 -- 是 --> S12["打印三个包版本 ✓"]
    S10 -- 否（手动） --> S13["仅打印三个包版本"]

    S12 --> P1
    S13 --> P1

    subgraph PUB["发布（严格串行，顺序不可换）"]
        P1["pnpm publish --access public<br/>packages/mermaid"] --> P2["pnpm publish<br/>packages/plantuml"]
        P2 --> P3["pnpm publish<br/>packages/bundle（聚合包）"]
    end

    P1 -- "dry_run=true" --> D1["追加 --dry-run"]:::dry
    P2 -- "dry_run=true" --> D1
    P3 -- "dry_run=true" --> D1

    P3 --> V{"⑨ 校验 registry<br/>非 dry_run 才执行<br/>continue-on-error: true"}
    V --> VR["scripts/verify-registry.mjs<br/>按版本号轮询 registry（最多 180s）<br/>integrity 比对 · 解包逐文件比对<br/>校验远端无残留 workspace:"]
    VR -- 通过 --> OK["⑩ 汇总写 GITHUB_STEP_SUMMARY<br/>if: always()"]
    VR -- 失败 --> WARN["该步标红但不阻断 job<br/>（包可能已发成功）"]
    WARN --> OK
    D1 --> OK

    classDef dry stroke-dasharray: 5 5
```

**读图要点（都来自 workflow 里的注释，不是推断）**

- 顺序 `mermaid → plantuml → bundle` 是硬要求：聚合包 `dsh-diagrams` 的依赖是 `workspace:*`，
  发布时会被替换成具体版本号，子包必须先存在，否则用户装聚合包 404。
- ⑨ 的 `continue-on-error: true` 是刻意的：校验脚本失败 ≠ 发布失败，避免有人去重发一个
  已经存在的版本。
- 手动触发且 `dry_run=true` 时，⑨ 整步被 `if` 跳过；版本一致性检查（⑧）也只在 tag 触发时跑。

![Mermaid 渲染结果](img/ci-flow-mermaid.svg)

## 二、PlantUML

```plantuml
@startuml
start

fork
  :push tag v*;
fork again
  :workflow_dispatch\ndry_run 默认 true;
end fork

:① checkout@v4;
:② setup-node@v4\nNode 22 · 刻意不传 registry-url;
:③ pnpm/action-setup@v4\nversion 11（需 Node ≥ 22.13）;
:④ 写 .npmrc 认证\nNPM_TOKEN → NPM_CONFIG_USERCONFIG 指向的文件\n + packages 三个子目录各一份;

if (④ 失败？\nNPM_TOKEN 为空 / 校验未写入) then (是)
  #FFCCCC:✗ 失败退出;
  stop
else (否)
endif

if (⑤ _authToken 非空且根目录无 .npmrc？) then (否)
  #FFCCCC:✗ 失败退出;
  stop
else (是)
  :npm whoami（token 被 registry 认可）;
endif

:⑥ pnpm install --no-frozen-lockfile\n（失败自动重试一次）;
:⑦ 自检\nscripts/check.mjs\ntest/host.mjs\nscripts/pack-all.mjs;

if (⑦ 任一非 0 退出码？) then (是)
  #FFCCCC:✗ job 失败，不发布;
  stop
else (否)
endif

if (⑧ 是否 tag 触发？) then (是)
  if (tag 版本 == 三个包 version？) then (否)
    #FFCCCC:✗ 版本不一致，失败退出;
    stop
  else (是)
    :打印三个包版本 ✓;
  endif
else (否，手动触发)
  :仅打印三个包版本;
endif

#F1F1F1:发布（严格串行，顺序不可换）\ndry_run=true 时每步追加 --dry-run;
:pnpm publish --access public\npackages/mermaid;
:pnpm publish --access public\npackages/plantuml;
:pnpm publish --access public\npackages/bundle（聚合包）;

if (⑨ 非 dry_run？) then (是)
  :scripts/verify-registry.mjs\n按版本号轮询（最多 180s）\nintegrity 比对 · 逐文件比对\n远端无残留 workspace:;
  if (校验通过？) then (是)
    #CCE5FF:registry 校验通过;
  else (否)
    #FFF2CC:该步标红但不阻断 job\n（包可能已发成功）;
  endif
else (否，dry_run)
  #EEEEEE:跳过校验;
endif

:⑩ 汇总写 GITHUB_STEP_SUMMARY\n（if: always()）;
stop

@enduml
```

![PlantUML 渲染结果](img/ci-flow-plantuml.png)

### 这份 PlantUML 源码的语法约束（踩过的坑）

同样的源码在不同 PlantUML 版本上表现不同，本机实测（服务 `10.57.230.74:40310`，gunicorn 自建）：

| 写法 | 本机服务 | 官方公网（1.2026.9beta4） | 结论 |
|---|---|---|---|
| `:文本; <<#FFCCCC>>` | ✗ 语法错误 | ✓ 可渲染，但新版已标记**废弃** | **不要用** |
| `#FFCCCC:文本;`（旧版着色） | ✓ | ✓（仅提示 deprecated，颜色生效） | 本次采用 |
| `:文本 <color:#B00020>✗</color>;` | ✓ | ✓ | 需要局部上色时可用 |
| `partition "x" { }` | ✓ | ✓ | 可用 |

所以上面这份源码**不使用** `<<#色号>>` 标记，统一用 `#色号:文本;`——它在两边都能渲出图画，
只是新版控制台会给一行 deprecated 提示，不影响出图。

## 三、与本地开发流程的关系（不是 CI）

`npm run dev`（`scripts/watch.mjs`）只在本地跑 `check → parity → host`，改 `packages/` 下
`js/mjs/json/yml` 即触发；它**不发布**，也不在 CI 里出现。CI 的自检步骤是 `check + host + pack-all`，
比本地 watch 多了打包预演、少了 `parity.mjs`——这一点在对照两处时容易被记混。
