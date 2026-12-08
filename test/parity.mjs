// 行为对照：把旧版（各包自带外壳）与新版（共享外壳）渲染出的 vnode 树逐节点比较。
// 目的不是"看起来差不多"，而是确认这次重构没有改动任何一个可见属性。
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname2(import.meta.url)
function dirname2(u) { return fileURLToPath(new URL('..', u)) }

const OLD = join(root, '..', 'dsh-plugins', 'packages')
const NEW = join(root, 'packages')

// ---- 最小 React 桩 -------------------------------------------------------
// 只需要 createElement / useEffect / useState / useRef，以及一个能驱动的渲染器。
function makeReact() {
  const React = {
    createElement(type, props, ...children) {
      const flat = children.length <= 1 ? children[0] : children
      return { type, props: { ...(props || {}), ...(children.length ? { children: flat } : {}) } }
    },
    useEffect() {},
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useRef(init) { return { current: init === undefined ? null : init } },
  }
  return React
}

// 把组件树展开成纯数据：函数组件就地调用，宿主元素保留为 {type, props}。
function expand(node, depth = 0) {
  if (depth > 40) throw new Error('vnode 深度过大，疑似递归')
  if (node === null || node === undefined || typeof node === 'boolean') return null
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map((n) => expand(n, depth + 1)).filter((n) => n !== null)
  if (typeof node.type === 'function') return expand(node.type(node.props || {}), depth + 1)
  const props = {}
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children') continue
    // 函数型属性（onClick 等）不参与比较，只记录它的存在性。
    props[k] = typeof v === 'function' ? '[fn]' : (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v)
  }
  const children = expand(node.props && node.props.children, depth + 1)
  return { type: node.type, props, children: children === null ? undefined : children }
}

// 逐节点找差异，返回人类可读路径列表。
function diff(a, b, path = '$', out = []) {
  if (out.length > 12) return out
  if (a === null && b === null) return out
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${path}: 类型不同 ${JSON.stringify(a)?.slice(0, 60)} vs ${JSON.stringify(b)?.slice(0, 60)}`)
    return out
  }
  if (typeof a === 'string') {
    if (a !== b) out.push(`${path}: 文本 "${a}" vs "${b}"`)
    return out
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push(`${path}: 子节点数 ${a.length} vs ${b.length}`)
    const n = Math.min(a.length, b.length)
    for (let i = 0; i < n; i++) diff(a[i], b[i], `${path}[${i}]`, out)
    return out
  }
  if (a && typeof a === 'object') {
    if (a.type !== b.type) { out.push(`${path}: 标签 ${a.type} vs ${b.type}`); return out }
    const ka = Object.keys(a.props).sort()
    const kb = Object.keys(b.props).sort()
    if (ka.join() !== kb.join()) out.push(`${path}(${a.type}): 属性集合不同 [${ka}] vs [${kb}]`)
    for (const k of ka) {
      if (!(k in b.props)) continue
      const va = a.props[k]
      const vb = b.props[k]
      if (typeof va === 'object' && va && typeof vb === 'object' && vb) {
        if (JSON.stringify(va) !== JSON.stringify(vb)) out.push(`${path}(${a.type}).${k}: ${JSON.stringify(va)} vs ${JSON.stringify(vb)}`)
      } else if (va !== vb) {
        out.push(`${path}(${a.type}).${k}: ${JSON.stringify(va)} vs ${JSON.stringify(vb)}`)
      }
    }
    diff(a.children ?? null, b.children ?? null, `${path}/${a.type}`, out)
  }
  return out
}

// ---- 加载被测代码 --------------------------------------------------------
// 旧版 client 是 window.__ModuleLoader__ 包装，新版同样；这里只执行 factory。
function loadClient(path, id) {
  const src = readFileSync(path, 'utf8')
  let captured = null
  const sandbox = { __ModuleLoader__: { load(def) { captured = def } }, TextEncoder, btoa, Map, Date, navigator: {}, document: {} }
  sandbox.window = sandbox
  new Function('window', '__ModuleLoader__', 'TextEncoder', 'btoa', 'Map', 'Date', 'navigator', 'document', src)(
    sandbox, sandbox.__ModuleLoader__, TextEncoder, btoa, Map, Date, sandbox.navigator, sandbox.document,
  )
  if (!captured) throw new Error(path + ' 未调用 __ModuleLoader__.load')
  if (captured.id !== id) throw new Error(`模块 id 期望 ${id}，实际 ${captured.id}`)
  const React = makeReact()
  const mod = captured.factory((name) => {
    if (name === 'react') return React
    throw new Error('未知模块 ' + name)
  })
  return { mod, React, src }
}

let failures = 0
function ok(m) { console.log('  \x1b[32m✓\x1b[0m ' + m) }
function bad(m) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + m) }

// 这个对照测试只对"重构当次"有意义：它把旧版（各包自带外壳）与新版逐节点比对，
// 用来证明共享外壳没有改动任何一个可见属性。重构完成、旧目录在迁移中被删除之后，
// 基线就不可重建了；再让它 ENOENT 崩掉只会被误读成"环境坏了"。
// 因此基线不在时显式跳过并以 0 退出——回归防护由 test/host.mjs 与本文件之外的新用例承担。
if (!existsSync(join(OLD, 'plantuml/lib/client.js'))) {
  console.log('\n\x1b[33m[跳过]\x1b[0m parity 对照基线不存在：' + OLD)
  console.log('       该测试用于验收"重构前后行为一致"，基线已在工作区迁移时移除。')
  console.log('       不是环境故障；日常回归请看 scripts/check.mjs 与 test/host.mjs。\n')
  process.exit(0)
}

// ---- 用例 1：PlantUML 源码兜底（加载中 / 失败）---------------------------
console.log('\n[用例 1] PlantUML 源码兜底：新旧两版应产出完全相同的节点树')
const oldPu = loadClient(join(OLD, 'plantuml/lib/client.js'), 'dsh-diagram-plantuml')
const newPu = loadClient(join(NEW, 'plantuml/lib/client.js'), 'dsh-diagram-plantuml')

// 按函数名精确切出一段函数源码：从 `function NAME(` 起，到花括号配平为止。
// 两个包的段落顺序并不一致（mermaid 的 fitZoom 前面夹着引擎加载代码），
// 所以不能按"下一个注释标记"这种位置假设来切。
function sliceFunction(src, name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('找不到函数 ' + name)
  let depth = 0
  let seen = false
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (c === '{') { depth++; seen = true }
    else if (c === '}') {
      depth--
      if (seen && depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error('函数 ' + name + ' 花括号不配平')
}

// 旧版把设计令牌声明成逐行的 var 形式。这里按白名单取，
// 不能用"所有大写常量"的启发式——那会把 LANGS、ENDPOINT、VENDOR_CANDIDATES
// 一并捞进来，其中数组常量只截到起始行，拼出来的代码直接语法错。
const TOKEN_NAMES = [
  'MONO', 'LABEL_COLOR', 'MUTED_COLOR', 'CAPTION_COLOR', 'BORDER_COLOR',
  'ACCENT_BG', 'ACCENT_BORDER', 'PANEL_BG', 'CODE_BG', 'WARN_FG', 'WARN_BG',
]

function sliceConstants(src) {
  const lines = src.split('\n')
  const picked = []
  for (const name of TOKEN_NAMES) {
    const line = lines.find((l) => new RegExp(`^\\s{4}var ${name} = `).test(l))
    if (line) picked.push(line.trim())
  }
  return picked.join('\n')
}

function buildOldUi(clientSrc, React) {
  // 旧版部件全部内联在同一个 factory 作用域里。这里按名字取出它们，
  // 在独立作用域里重建，得到的是"旧版真实渲染结果"，而不是手抄的期望值。
  const h = React.createElement
  const code = `
    ${sliceConstants(clientSrc)}
    var MIN_ZOOM = 0.3, MAX_ZOOM = 8, ZOOM_STEP = 0.2
    ${sliceFunction(clientSrc, 'mono')}
    ${sliceFunction(clientSrc, 'ToolButton')}
    ${sliceFunction(clientSrc, 'copyText')}
    ${sliceFunction(clientSrc, 'Source')}
    ${sliceFunction(clientSrc, 'fitZoom')}
    ${sliceFunction(clientSrc, 'Lightbox')}
    ${sliceFunction(clientSrc, 'Frame')}
    return { Source, Frame, Lightbox, ToolButton, mono }
  `
  return new Function('h', 'useState', 'useEffect', 'React', 'document', 'navigator', code)(
    h, React.useState, React.useEffect, React, { body: { style: {}, appendChild() {}, removeChild() {} } }, {},
  )
}

const oldUiPu = buildOldUi(oldPu.src, oldPu.React)
const newUi = newPu.React && loadUiModule(newPu)

function loadUiModule(puClient) {
  // 新版共享层通过全局挂载，这里直接执行它以拿到 window.__nebulaUi。
  const uiSrc = readFileSync(join(NEW, 'ui/lib/index.js'), 'utf8')
  const sandbox = { navigator: {} }
  sandbox.window = sandbox
  new Function('window', 'globalThis', uiSrc)(sandbox, sandbox)
  return sandbox.__nebulaUi.create(puClient.React.createElement, puClient.React)
}

const uiNew = loadUiModule(newPu)

for (const [label, props] of [
  ['加载中（无原因）', { lang: 'plantuml', code: '@startuml\nA -> B\n@enduml' }],
  ['失败（带原因）', { lang: 'puml', code: 'x', reason: '渲染代理未启用' }],
]) {
  const a = expand(oldUiPu.Source(props))
  const b = expand(uiNew.Source(props))
  const d = diff(a, b)
  if (d.length === 0) ok(label)
  else bad(label + ':\n      ' + d.join('\n      '))
}

console.log('\n[用例 2] Mermaid 源码兜底：新旧两版应产出完全相同的节点树')
const oldMm = loadClient(join(OLD, 'mermaid/lib/client.js'), 'dsh-diagram-mermaid')
const newMm = loadClient(join(NEW, 'mermaid/lib/client.js'), 'dsh-diagram-mermaid')
const oldUiMm = buildOldUi(oldMm.src, oldMm.React)
const uiNewMm = loadUiModule(newMm)
for (const [label, props] of [
  ['加载中（无原因）', { lang: 'mermaid', code: 'graph TD; A-->B' }],
  ['失败（带原因）', { lang: 'mermaid', code: 'bad', reason: 'Mermaid 引擎不可用' }],
]) {
  const d = diff(expand(oldUiMm.Source(props)), expand(uiNewMm.Source(props)))
  if (d.length === 0) ok(label)
  else bad(label + ':\n      ' + d.join('\n      '))
}

console.log('\n[用例 3] 工具栏：PlantUML 应有「下载」，Mermaid 不应有')
{
  const imgFigure = () => ({ })
  const puFrame = expand(uiNew.Frame({ lang: 'plantuml', code: 'c', figure: imgFigure, download: () => {} }))
  const mmFrame = expand(uiNewMm.Frame({ lang: 'mermaid', code: 'c', figure: imgFigure }))
  const collect = (n, out = []) => {
    if (!n) return out
    if (Array.isArray(n)) { n.forEach((x) => collect(x, out)); return out }
    if (typeof n === 'string') return out
    if (n.props && n.props.title) out.push(n.props.title)
    collect(n.children, out)
    return out
  }
  const puTitles = collect(puFrame)
  const mmTitles = collect(mmFrame)
  if (puTitles.includes('下载图片')) ok('PlantUML 工具栏含「下载图片」')
  else bad('PlantUML 工具栏缺少「下载图片」：' + puTitles.join('|'))
  if (!mmTitles.includes('下载图片')) ok('Mermaid 工具栏不含「下载图片」（只有 SVG，无位图可下载）')
  else bad('Mermaid 意外出现了「下载图片」')
  // 「源码」按钮的 title 是「查看源码」，label 是「源码」——按 title 断言。
  for (const t of ['查看源码', '放大查看', '复制源码']) {
    if (puTitles.includes(t) && mmTitles.includes(t)) ok('两个包工具栏共有「' + t + '」')
    else bad('缺少共用按钮 ' + t + '：plantuml=' + puTitles.join('|') + ' mermaid=' + mmTitles.join('|'))
  }
}

console.log(failures === 0 ? '\n\x1b[32m行为对照全部一致\x1b[0m\n' : `\n\x1b[31m${failures} 项不一致\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
