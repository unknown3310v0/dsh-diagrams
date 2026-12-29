#!/usr/bin/env node
// Host 半行为验证：不启动 dsh，用假的 webServer 与 fetch 后端驱动真实插件代码。
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)

let failures = 0
function ok(m) { console.log('  \x1b[32m✓\x1b[0m ' + m) }
function bad(m) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + m) }
function eq(actual, expected, label) {
  if (actual === expected) ok(`${label} = ${JSON.stringify(expected)}`)
  else bad(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

// ---- 最小 webServer 桩 ---------------------------------------------------
function makeWebServer() {
  const routes = []
  const taps = []
  // 必须模拟真实宿主：相同 (kind, path) 的 exact 路由**抛错**，而不是静默接受。
  // dsh-host-webserver 就是这么做的（`webserver: duplicate ${kind} route "${path}"`）。
  // 早先这里用纯数组当桩，导致"两个图表插件注册同一路径"的 bug 完全测不出来——
  // 那正是装上聚合包后 plantuml 报 duplicate route 的原因。
  const exactPaths = new Set()
  return {
    routes,
    taps,
    register(route) {
      if (route.kind === 'exact') {
        if (exactPaths.has(route.path)) {
          throw new Error(`webserver: duplicate ${route.kind} route "${route.path}"`)
        }
        exactPaths.add(route.path)
      }
      routes.push(route)
      return () => {
        exactPaths.delete(route.path)
        const i = routes.indexOf(route)
        if (i >= 0) routes.splice(i, 1)
      }
    },
    tapIndex(fn) { taps.push(fn); return () => {} },
    getOrigin() { return 'http://127.0.0.1:3080' },
  }
}

function makeCtx(webServer) {
  return { webServer, effect(fn) { return fn() } }
}

// 造一对假 req/res，跑一次路由处理，收集响应。
function callHandler(route, { method = 'POST', body = '' } = {}) {
  return new Promise((resolve) => {
    const listeners = {}
    const req = {
      method,
      on(event, fn) { (listeners[event] ||= []).push(fn); return req },
      destroy() {},
    }
    const headers = {}
    const res = {
      statusCode: 0,
      headers,
      writeHead(status, h) { res.statusCode = status; Object.assign(headers, h || {}) },
      end(chunk) {
        resolve({ status: res.statusCode, headers, text: chunk ? String(chunk) : '' })
      },
    }
    const result = route.handler(req, res)
    // 精确路由（exact）不走 handler，而是走 handler(req,res)；这里两者一致。
    if (result && typeof result.then === 'function') {
      result.catch(() => {})
    }
    // 触发 body 事件。
    setImmediate(() => {
      if (method === 'POST' && body) (listeners.data || []).forEach((fn) => fn(Buffer.from(body)))
      ;(listeners.end || []).forEach((fn) => fn())
    })
  })
}

console.log('\n[用例 1] 未配置地址：应回落到官方公共服务，而不是报错')
{
  // 契约在 0.2.2 变了：早先"没配地址就回 503"，现在**默认用官方公共服务**。
  // 这样外部用户装上就能用，不必自己搭渲染服务。
  delete process.env.NEBULA_PLANTUML_URL
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer), {})
  // plantuml 也负责注入共享外壳（不再只靠 mermaid），所以会有两条路由。
  const renderRoute = webServer.routes.find((r) => r.path === '/nebula-plantuml/render')
  const shellRoute = webServer.routes.find((r) => r.path === '/nebula-ui/nebula-ui.js')
  if (renderRoute) ok('渲染代理路由已注册')
  else bad('渲染代理路由未注册')
  if (shellRoute) ok('plantuml 也注册了共享外壳路由（只装 plantuml 也能出图）')
  else bad('plantuml 未注册共享外壳路由：只装 plantuml 时将拿不到外壳')

  // 这里不断言响应内容——测试环境可能没有外网。
  // 只断言"不再因为没配置而回 not-configured"，那是旧契约。
  const res = await callHandler(renderRoute, { body: JSON.stringify({ encoded: 'eA==' }) })
  if (res.status === 503) {
    const payload = JSON.parse(res.text)
    if (payload.reason === 'not-configured') {
      bad('未配置时仍在报 not-configured：应回落到官方公共服务')
    } else {
      ok('未配置时回落到官方服务（503 来自上游不可达，不是配置缺失）')
    }
  } else {
    ok(`未配置时不再报配置缺失（状态 ${res.status}）`)
  }
}

console.log('\n[用例 1b] 协议判定：/uml_to_image 走 custom，其余走 official')
{
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  for (const [url, expected] of [
    ['http://192.0.2.1:40310', 'custom'],
    ['http://host:8080/uml_to_image', 'custom'],
    ['http://192.0.2.1:40310/custom/path', 'custom'],
    ['http://127.0.0.1:8080', 'custom'],
    // 官方 jetty 镜像跑在非默认端口，靠 /plantuml 路径判定为 official。
    ['http://127.0.0.1:8080/plantuml', 'official'],
    ['https://www.plantuml.com/plantuml', 'official'],
  ]) {
    process.env.NEBULA_PLANTUML_URL = url
    const ws = makeWebServer()
    const logs = []
    const origLog = console.log
    console.log = (...a) => logs.push(a.join(' '))
    mod.apply(makeCtx(ws), {})
    console.log = origLog
    const line = logs.find((l) => l.includes('渲染代理已就绪')) || ''
    if (line.includes('协议 ' + expected)) ok(`${url} → ${expected}`)
    else bad(`${url} 协议判定错误，期望 ${expected}：${line}`)
  }
  delete process.env.NEBULA_PLANTUML_URL
}

console.log('\n[用例 1c] PlantUML 官方 6-bit 编码')
{
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  // 用已知向量校验编码器：这段源码编码后应能在官方服务取到图。
  const enc = mod.encodePuml('@startuml\nAlice -> Bob : hello\n@enduml')
  if (/^[0-9A-Za-z_-]+$/.test(enc)) ok('编码只含 PlantUML 字母表字符')
  else bad('编码含非法字符：' + enc)
  if (enc.length > 0 && !/[+/=]/.test(enc)) ok('不是 base64（无 + / = 字符）')
  else bad('编码看起来像 base64，官方服务不认')
}

console.log('\n[用例 2] 405 必须带 Allow: POST（前端靠它区分插件与宿主兜底）')
{
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer), {})
  const res = await callHandler(webServer.routes.find((r) => r.path === '/nebula-plantuml/render'), { method: 'GET' })
  eq(res.status, 405, 'GET 状态码')
  eq(res.headers.Allow, 'POST', 'GET 的 Allow 头')
}

console.log('\n[用例 3] 地址写法归一：host:port 与完整 URL 都应补/保留 /uml_to_image')
{
  // 注意：配了地址后 handler 会真的发网络请求。这里不交给它去连，
  // 而是用 timeoutMs=1 让上游立刻超时——超时回 504 而非 503，
  // 恰好证明"地址被认了、路径归一正确"，同时不依赖任何网络可达性。
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  for (const raw of [
    'http://192.0.2.1:40310',
    'http://192.0.2.1:40310/',
    'http://192.0.2.1:40310/uml_to_image',
    'http://192.0.2.1:40310/custom/path',
  ]) {
    process.env.NEBULA_PLANTUML_URL = raw
    const webServer = makeWebServer()
    mod.apply(makeCtx(webServer), { timeoutMs: 1 })
    const res = await callHandler(webServer.routes.find((r) => r.path === '/nebula-plantuml/render'), { body: JSON.stringify({ encoded: 'eA==' }) })
    if (res.status === 504) ok(`${raw} → 地址被接受（超时路径生效）`)
    else bad(`${raw} → 期望 504（已配置但超时），实际 ${res.status}`)
  }
  delete process.env.NEBULA_PLANTUML_URL
}

console.log('\n[用例 4] 环境变量优先于 profile 配置')
{
  // 环境变量指向一个必然连不上的地址，配置项指向合法地址。
  // 若环境变量优先，请求会因连不上主机而很快失败（502）；
  // 若配置项优先，则会去连 127.0.0.1 上一个不存在端口——同样是 502，无法区分。
  // 因此改用一个会立刻超时的 timeoutMs，并检查错误文案里出现的地址主机名。
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  process.env.NEBULA_PLANTUML_URL = 'http://env-host.example:1111'
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer), { endpoint: 'http://config-host.example:2222', timeoutMs: 1 })
  const res = await callHandler(webServer.routes.find((r) => r.path === '/nebula-plantuml/render'), { body: JSON.stringify({ encoded: 'eA==' }) })
  const payload = JSON.parse(res.text)
  if (payload.message && payload.message.includes('env-host.example')) ok('错误文案指向环境变量地址 → 环境变量优先')
  else if (payload.message && payload.message.includes('config-host.example')) bad('错误文案指向配置地址 → 优先级错误')
  else bad('无法从错误文案判断优先级：' + res.text.slice(0, 160))
  delete process.env.NEBULA_PLANTUML_URL
}

console.log('\n[用例 5] Mermaid Host 半：应提供共享外壳脚本与 index 注入')
{
  const mod = await import(join(root, 'packages/mermaid/lib/index.js'))
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer))
  const route = webServer.routes.find((r) => r.path === '/nebula-ui/nebula-ui.js')
  if (route) ok('注册了 /nebula-ui/nebula-ui.js')
  else { bad('未注册共享外壳脚本路由') }
  if (webServer.taps.length > 0) ok('注册了 index 注入 tap')
  else bad('未注册 index 注入 tap')
  if (route) {
    const res = await callHandler(route, { method: 'GET' })
    eq(res.status, 200, '外壳脚本状态码')
    if (JSON.parse(JSON.stringify(res.headers))['Content-Type'].includes('javascript')) ok('Content-Type 为 javascript')
    else bad('Content-Type 错误：' + res.headers['Content-Type'])
    if (res.text.includes('__nebulaUi')) ok('脚本内容确实挂载了 window.__nebulaUi')
    else bad('脚本内容未挂载 __nebulaUi')
  }
  if (webServer.taps.length > 0) {
    const out = webServer.taps[0]('<html><head><title>x</title></head><body></body></html>')
    if (out.includes('/nebula-ui/nebula-ui.js')) ok('tap 把脚本注入进了 head')
    else bad('tap 未注入脚本：' + out)
    const again = webServer.taps[0](out)
    if ((again.match(/nebula-ui\.js/g) || []).length === 1) ok('重复注入具备幂等性')
    else bad('重复注入产生了两个 script 标签')
  }
}

console.log('\n[用例 6] Mermaid 引擎路由：不得落在宿主 /api 前缀下')
{
  const mod = await import(join(root, 'packages/mermaid/lib/index.js'))
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer))
  const route = webServer.routes.find((r) => r.path === '/nebula-mermaid/vendor/mermaid.js')
  if (route) ok('注册了 /nebula-mermaid/vendor/mermaid.js')
  else bad('未注册 Mermaid 引擎路由')

  // 回归保护：宿主把整个 /api 注册成 RPC 前缀路由，未带凭证的请求会被它先截住
  // 并回 401 unauthorized，插件注册同前缀的路由永远抢不到。地址改回 /api 时必须红。
  if (route && route.path.startsWith('/api')) bad('引擎路由以 /api 开头（会被宿主 RPC 前缀截走回 401）')
  else ok('引擎路由未落在 /api 前缀下')

  // 即使找不到引擎文件也必须照常注册，返回 503 且带原因——同 KNOWN-ISSUES 第 3 条。
  if (route) {
    const res = await callHandler(route, { method: 'GET' })
    if (res.status === 200 || res.status === 503) ok(`GET 返回 ${res.status}（200 有引擎 / 503 缺引擎）`)
    else bad('GET 状态码异常：' + res.status)
    if (res.status === 503) {
      let reason = null
      try { reason = JSON.parse(res.text).reason } catch {}
      eq(reason, 'vendor-missing', '503 的 reason')
    }
  }
}

console.log('\n[用例 6b] Mermaid 引擎查找：npm 提升安装时能在上层 node_modules 找到')
{
  // 模拟 npm 把 dsh-diagram-mermaid 与 mermaid 一起装在 <profile>/node_modules：
  //   <tmp>/node_modules/dsh-diagram-mermaid/lib/index.js
  //   <tmp>/node_modules/mermaid/dist/mermaid.min.js
  // 旧代码只查到 <tmp>/node_modules/node_modules/mermaid，会漏掉后者而回 503。
  const tmp = mkdtempSync(join(tmpdir(), 'nebula-mermaid-layout-'))
  try {
    const pkgDir = join(tmp, 'node_modules', 'dsh-diagram-mermaid')
    mkdirSync(join(pkgDir, 'lib'), { recursive: true })
    copyFileSync(join(root, 'packages/mermaid/package.json'), join(pkgDir, 'package.json'))
    copyFileSync(join(root, 'packages/mermaid/lib/index.js'), join(pkgDir, 'lib/index.js'))
    copyFileSync(join(root, 'packages/mermaid/lib/shell.js'), join(pkgDir, 'lib/shell.js'))
    const engine = 'globalThis.__nebulaTestEngine = 1;'
    mkdirSync(join(tmp, 'node_modules', 'mermaid', 'dist'), { recursive: true })
    writeFileSync(join(tmp, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'), engine)

    const mod = await import(pathToFileURL(join(pkgDir, 'lib', 'index.js')).href + '?t=' + Date.now())
    const webServer = makeWebServer()
    mod.apply(makeCtx(webServer))
    const route = webServer.routes.find((r) => r.path === '/nebula-mermaid/vendor/mermaid.js')
    if (!route) bad('未注册 Mermaid 引擎路由')
    else {
      const res = await callHandler(route, { method: 'GET' })
      if (res.status === 200 && res.text === engine) ok('从上层 node_modules/mermaid 读到引擎')
      else bad(`未读到上层引擎：状态 ${res.status}，内容 ${JSON.stringify(res.text.slice(0, 60))}`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

console.log('\n[用例 7] 请求体超限：必须回 413 且不掐断连接')
{
  // 早先是 reject + req.destroy()：浏览器侧只看到一次 socket 中断，
  // 前端显示成 "Failed to fetch"，用户看不出是"图太大"。这里守住 413 这条路。
  process.env.NEBULA_PLANTUML_URL = 'http://127.0.0.1:9'
  const mod = await import(join(root, 'packages/plantuml/lib/index.js'))
  const webServer = makeWebServer()
  mod.apply(makeCtx(webServer), {})
  const huge = JSON.stringify({ encoded: 'x'.repeat(1024 * 1024 + 500) })
  const res = await callHandler(webServer.routes.find((r) => r.path === '/nebula-plantuml/render'), { body: huge })
  eq(res.status, 413, '超限状态码')
  let payload = {}
  try { payload = JSON.parse(res.text) } catch {}
  eq(payload.reason, 'body-too-large', '超限的 reason')
  if (typeof payload.message === 'string' && payload.message.includes('过大')) ok('超限文案说明原因')
  else bad('超限文案不可读：' + JSON.stringify(payload.message))
  delete process.env.NEBULA_PLANTUML_URL
}

console.log('\n[用例 8] 两个图表插件同时激活：共享外壳路由不得抛重复错误')
{
  // 装聚合包 dsh-diagrams 时，mermaid 与 plantuml 两个包都会 activate，
  // 而它们都要注册 /nebula-ui/nebula-ui.js。宿主对重复 exact 路由直接抛错，
  // 后激活的那个插件就会挂掉（真实报错：webserver: duplicate exact route）。
  // 这条守的就是"后到的静默跳过"。
  const mermaid = await import(join(root, 'packages/mermaid/lib/index.js'))
  const plantuml = await import(join(root, 'packages/plantuml/lib/index.js'))
  delete process.env.NEBULA_PLANTUML_URL

  for (const [first, second, label] of [
    [mermaid, plantuml, 'mermaid 先'],
    [plantuml, mermaid, 'plantuml 先'],
  ]) {
    const ws = makeWebServer()
    const ctx = makeCtx(ws)
    let threw = null
    try {
      first.apply(ctx, {})
      second.apply(ctx, {})
    } catch (e) {
      threw = e
    }
    if (!threw) ok(`${label}：两个插件同时激活不抛错`)
    else bad(`${label}：第二个插件激活时抛错 ${threw.message}`)

    const shell = ws.routes.filter((r) => r.path === '/nebula-ui/nebula-ui.js')
    eq(shell.length, 1, `${label}：外壳路由只有一条`)

    // 两条 tap 都要在，且作用到同一份 HTML 上只产生一个 script 标签
    let html = '<html><head></head><body></body></html>'
    for (const t of ws.taps) html = t(html)
    const n = (html.match(/nebula-ui\.js/g) || []).length
    eq(n, 1, `${label}：HTML 里 script 标签数`)
  }
}

console.log(failures === 0 ? '\n\x1b[32mHost 半行为全部符合预期\x1b[0m\n' : `\n\x1b[31m${failures} 项失败\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
