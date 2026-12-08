#!/usr/bin/env node
// 静态自检：不启动 DSH，只做能在 Node 里确定完成的检查。
// 目标是把"改完没坏"变成一个命令，而不是靠手动点页面。
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
// bundle 是聚合包（只有 patch，无 client.js）；外壳不再是独立包，改为内联进两个功能包。
const pkgs = ['bundle', 'mermaid', 'plantuml']

let failures = 0
function ok(msg) { console.log('  \x1b[32m✓\x1b[0m ' + msg) }
function bad(msg) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + msg) }

console.log('\n[1/4] 语法检查')
for (const p of pkgs) {
  const dir = join(root, 'packages', p, 'lib')
  for (const f of ['index.js', 'client.js']) {
    const path = join(dir, f)
    if (!existsSync(path)) continue
    try {
      execFileSync(process.execPath, ['--check', path], { stdio: 'pipe' })
      ok(`${p}/lib/${f}`)
    } catch (e) {
      bad(`${p}/lib/${f}: ${String(e.stderr || e.message).split('\n')[0]}`)
    }
  }
}

console.log('\n[2/4] package.json 字段自洽（files / exports 指向的文件必须真实存在）')
for (const p of pkgs) {
  const dir = join(root, 'packages', p)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  // files 里的每一项若含通配符就跳过，只校验确定存在的路径。
  for (const entry of pkg.files || []) {
    if (entry.includes('*')) continue
    if (existsSync(join(dir, entry))) ok(`${p}: files → ${entry}`)
    else bad(`${p}: files 声明了不存在的 ${entry}`)
  }
  // exports 指向的路径同样必须存在，否则 npm 安装后 import 直接失败。
  for (const [key, val] of Object.entries(pkg.exports || {})) {
    const target = typeof val === 'string' ? val : val.default
    if (!target || target.includes('*')) continue
    if (existsSync(join(dir, target))) ok(`${p}: exports["${key}"] → ${target}`)
    else bad(`${p}: exports["${key}"] 指向不存在的 ${target}`)
  }
}

console.log('\n[3/4] 共享外壳契约（两个包内联的 shell.js 必须一致，且都导出客户端用到的 API）')
// 外壳现在是两份拷贝：mermaid/lib/shell.js 与 plantuml/lib/shell.js。
// 不一致就会出现"同一个按钮在两个包里行为不同"，而这类差异很难在界面上看出来，
// 所以必须靠这里的逐字节比对来守。
const shellPaths = ['mermaid', 'plantuml'].map((p) => join(root, 'packages', p, 'lib', 'shell.js'))
const shellSrc = readFileSync(shellPaths[0], 'utf8')
if (shellSrc === readFileSync(shellPaths[1], 'utf8')) {
  ok('两份 lib/shell.js 逐字节一致')
} else {
  bad('两份 lib/shell.js 不一致：改一处必须同步改另一处')
}

for (const api of ['create', 'createFigures', 'downloadHref', 'fitZoom', 'clampZoom']) {
  if (new RegExp(`${api}\\s*:`).test(shellSrc)) ok(`shell 导出 ${api}`)
  else bad(`shell 缺少导出 ${api}`)
}
// 幂等挂载是内联后的硬前提：两份都被加载时不能让后者覆盖前者。
if (/global\.__nebulaUi\s*&&\s*global\.__nebulaUi\.version/.test(shellSrc)) {
  ok('shell 具备幂等挂载保护')
} else {
  bad('shell 缺少幂等挂载保护：两份拷贝会互相覆盖，导致双 React')
}

// 每个 client 都必须能在 shell 里找到它用到的部件。
for (const p of ['mermaid', 'plantuml']) {
  const src = readFileSync(join(root, 'packages', p, 'lib/client.js'), 'utf8')
  for (const part of ['Source', 'Frame']) {
    if (src.includes(`ui.${part}`) && shellSrc.includes(`${part}:`)) ok(`${p} 使用 ui.${part}，shell 已提供`)
    else if (!src.includes(`ui.${part}`)) bad(`${p} 未使用 ui.${part}`)
    else bad(`${p} 使用 ui.${part}，但 shell 未提供`)
  }
}

console.log('\n[4/4] 硬约束')
// 客户端插件 bundle 不能 import 裸模块：浏览器侧没有模块解析器。
for (const p of pkgs) {
  const path = join(root, 'packages', p, 'lib/client.js')
  if (!existsSync(path)) continue
  const src = readFileSync(path, 'utf8')
  if (/^\s*import\s/m.test(src)) bad(`${p}/lib/client.js 含静态 import（客户端 bundle 不支持）`)
  else ok(`${p}/lib/client.js 无静态 import`)
}
// plantuml 的 client 绝不能出现后端地址：跨域与内网地址只允许存在 Host 侧。
const puClient = readFileSync(join(root, 'packages/plantuml/lib/client.js'), 'utf8')
if (/https?:\/\/(?!127\.0\.0\.1|localhost)/.test(puClient)) bad('plantuml/client.js 出现了绝对后端地址')
else ok('plantuml/client.js 不含绝对后端地址')
// 代理必须带 Allow: POST，前端靠它区分插件的 405 与宿主静态兜底的 405。
const puHost = readFileSync(join(root, 'packages/plantuml/lib/index.js'), 'utf8')
if (puHost.includes("Allow: 'POST'")) ok('plantuml Host 的 405 带 Allow: POST')
else bad('plantuml Host 的 405 缺少 Allow: POST')

console.log(failures === 0 ? '\n\x1b[32m全部通过\x1b[0m\n' : `\n\x1b[31m${failures} 项失败\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
