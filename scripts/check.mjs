#!/usr/bin/env node
// 静态自检：不启动 DSH，只做能在 Node 里确定完成的检查。
// 目标是把"改完没坏"变成一个命令，而不是靠手动点页面。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
// bundle 是聚合包（只有 patch，无 client.js）；外壳不再是独立包，改为内联进两个功能包。
const pkgs = ['bundle', 'mermaid', 'plantuml']

let failures = 0
function ok(msg) { console.log('  \x1b[32m✓\x1b[0m ' + msg) }
function bad(msg) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + msg) }

console.log('\n[1/5] 语法检查')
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

console.log('\n[2/5] package.json 字段自洽（files / exports 指向的文件必须真实存在）')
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

console.log('\n[3/5] 共享外壳契约（两个包内联的 shell.js 必须一致，且都导出客户端用到的 API）')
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

console.log('\n[4/5] 硬约束')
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

console.log('\n[5/5] 发布安全：不含内网信息 / 锁文件，版本与依赖一致')
// 这里守的是发布前最容易犯的错：把内网部署物原样打包发出，
// 或者三个包的版本号不一致导致发布到一半失败/用户装到旧子包。
const lockFiles = [
  join(root, 'package-lock.json'),
  ...pkgs.map((p) => join(root, 'packages', p, 'package-lock.json')),
]
for (const file of lockFiles) {
  if (existsSync(file)) bad(`存在 npm 锁文件 ${file.slice(root.length + 1)}：发布与安装应统一用 pnpm-lock.yaml，且不要带入内网 registry 地址`)
  else ok(`不存在内网 npm 锁文件 ${file.slice(root.length + 1)}`)
}

// 不把具体内网域名写死在公开仓库里；用通用规则拦住内网地址、私有仓库主机
// 以及未在允许清单中的外部主机。
const privateIpRe = /\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/
const internalRegistryRe = /artifactory|nexus|verdaccio/i
const allowedHosts = new Set([
  'github.com',
  'www.npmjs.com',
  'npmjs.com',
  'www.plantuml.com',
  'plantuml.com',
  'www.w3.org',
  '127.0.0.1',
  'localhost',
  'host',
])
function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    // .npmrc 是 CI 发布前写入的临时认证文件，不在发布物的 files 列表里。
    if (name === 'node_modules' || name === '.git' || name === '.npmrc') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}
for (const p of pkgs) {
  const dir = join(root, 'packages', p)
  let leaked = false
  for (const file of walk(dir)) {
    const text = readFileSync(file, 'utf8')
    const relative = file.slice(root.length + 1)
    if (privateIpRe.test(text)) {
      bad(`${relative} 含内网 IP 地址，不能进入发布物`)
      leaked = true
    }
    if (internalRegistryRe.test(text)) {
      bad(`${relative} 含内部 registry 字样，不能进入发布物`)
      leaked = true
    }
    for (const match of text.matchAll(/https?:\/\/([^/\s)"'`<>\]]+)/g)) {
      const rawHost = match[1]
      if (!/^[a-zA-Z0-9.-]+$/.test(rawHost)) continue // 中文占位地址（如 http://你的服务地址）
      const host = rawHost.split(':')[0].toLowerCase()
      if (!allowedHosts.has(host)) {
        bad(`${relative} 含非白名单主机 ${host}，请确认不是内网/临时域名`)
        leaked = true
      }
    }
  }
  if (!leaked) ok(`${p}: 发布物源文件不含内网域名 / 地址`)
}

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const bundlePkg = JSON.parse(readFileSync(join(root, 'packages', 'bundle', 'package.json'), 'utf8'))
const mermaidPkg = JSON.parse(readFileSync(join(root, 'packages', 'mermaid', 'package.json'), 'utf8'))
for (const p of pkgs) {
  const pkg = JSON.parse(readFileSync(join(root, 'packages', p, 'package.json'), 'utf8'))
  if (pkg.version === rootPkg.version) ok(`${p}: 版本 ${pkg.version} 与根 package.json 一致`)
  else bad(`${p}: 版本 ${pkg.version} 与根 package.json ${rootPkg.version} 不一致`)
}
for (const dep of ['dsh-diagram-mermaid', 'dsh-diagram-plantuml']) {
  const spec = bundlePkg.dependencies && bundlePkg.dependencies[dep]
  if (spec === 'workspace:*' || spec === rootPkg.version) ok(`bundle: 依赖 ${dep} 使用 ${spec}`)
  else bad(`bundle: 依赖 ${dep} 是 ${spec}，应为 workspace:* 或 ${rootPkg.version}`)
}
if (mermaidPkg.dependencies && mermaidPkg.dependencies.mermaid) {
  ok(`mermaid: 已声明渲染引擎依赖 mermaid@${mermaidPkg.dependencies.mermaid}`)
} else {
  bad('mermaid: 未声明 mermaid 依赖，安装后可能找不到渲染引擎')
}

const pnpmLockPath = join(root, 'pnpm-lock.yaml')
if (existsSync(pnpmLockPath)) {
  const lockText = readFileSync(pnpmLockPath, 'utf8')
  const problems = []
  if (privateIpRe.test(lockText)) problems.push('内网 IP')
  if (internalRegistryRe.test(lockText)) problems.push('内部 registry 字样')
  if (/https?:\/\//.test(lockText)) problems.push('registry URL')
  if (problems.length > 0) bad(`pnpm-lock.yaml 含 ${problems.join('、')}`)
  else ok('pnpm-lock.yaml 不含内网域名 / 地址 / registry URL')
} else {
  bad('缺少 pnpm-lock.yaml：无法保证可重复安装')
}

console.log(failures === 0 ? '\n\x1b[32m全部通过\x1b[0m\n' : `\n\x1b[31m${failures} 项失败\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
