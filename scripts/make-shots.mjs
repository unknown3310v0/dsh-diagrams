// 生成 docs/trial-install.md 里那两张效果截图。
//
// 为什么要这么绕：截图必须证明「插件真的能渲染」，不能是画的示意图。
// 所以这里加载的是**插件自己的** shell.js 与 client.js，走的是用户浏览器里的那条路径：
//   shell.js → 挂 window.__nebulaUi
//   client.js → 走 window.__ModuleLoader__.load，apply(ctx) 注册 fence 层
//   用真实 React 18 渲染注册进来的组件
// 图表数据也是真的：Mermaid 用 Host 半吐出的 vendor 文件，PlantUML 真实请求渲染服务。
//
// 用法（必须先 unset NODE_USE_ENV_PROXY，否则内网地址会被交给 http_proxy）：
//   env -u NODE_USE_ENV_PROXY node scripts/make-shots.mjs
//
// 前置：
//   1. npx 之外的方式装好 react@18 / react-dom@18 的 UMD 到 .shots/deps/node_modules
//      （只用于 harness，不进包依赖）
//   2. .shots/vendor-mermaid.js —— 从运行中的 Host 取：
//      curl -s -o .shots/vendor-mermaid.js http://127.0.0.1:3080/nebula-mermaid/vendor/mermaid.js
//   3. .shots/tokens.css —— DSH 设计令牌，从 dsh-client-ui-theme/lib/client.js 里抽出
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const work = path.join(root, '.shots')
const out = path.join(root, 'docs/img')

const PLANTUML_HOST = process.env.NEBULA_PLANTUML_URL || 'http://127.0.0.1:40310'

const need = (p) => {
  if (!existsSync(p)) {
    throw new Error(`缺少 ${path.relative(root, p)}。\n` +
      '先准备 harness 前置物，见本文件顶部注释。')
  }
  return readFileSync(p, 'utf8')
}

const tokens = need(path.join(work, 'tokens.css'))
const shell = readFileSync(path.join(root, 'packages/mermaid/lib/shell.js'), 'utf8')
const mermaidClient = readFileSync(path.join(root, 'packages/mermaid/lib/client.js'), 'utf8')
const plantumlClient = readFileSync(path.join(root, 'packages/plantuml/lib/client.js'), 'utf8')
const reactUmd = need(path.join(work, 'deps/node_modules/react/umd/react.production.min.js'))
const reactDomUmd = need(path.join(work, 'deps/node_modules/react-dom/umd/react-dom.production.min.js'))
const mermaidVendor = need(path.join(work, 'vendor-mermaid.js'))

const MERMAID_SRC = `flowchart LR
    A["用户发消息"] --> B["AI 输出代码块"]
    B --> C{"fence 语言"}
    C -->|mermaid| D["Mermaid 渲染"]
    C -->|plantuml| E["PlantUML 代理"]
    D --> F["可缩放图表卡片"]
    E --> F
    F --> G["放大 / 复制 / 下载"]`

const PLANTUML_SRC = `@startuml
skinparam backgroundColor #FFFFFF
skinparam defaultFontName "Microsoft YaHei,SimHei,Arial Unicode MS"
actor 用户 as U
participant "DSH 对话" as C
participant "渲染代理" as P
participant "PlantUML 服务" as S
U -> C: 发送 plantuml 代码块
C -> P: POST /nebula-plantuml/render
P -> S: 转发（源码不出内网）
S --> P: PNG 图片
P --> C: 图片
C --> U: 直接看到图
@enduml`

// 与插件 Host 半同一协议（POST {encoded} → JSON），地址取 NEBULA_PLANTUML_URL。
function renderPlantuml(source) {
  const url = new URL(PLANTUML_HOST)
  const body = JSON.stringify({ encoded: Buffer.from(source, 'utf8').toString('base64') })
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port || 80,
      path: '/uml_to_image',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 30000,
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (j.code !== 200 || !j.data) return reject(new Error('plantuml: ' + j.message))
          const d = String(j.data)
          resolve(d.startsWith('data:image') ? d : 'data:image/png;base64,' + d)
        } catch (e) { reject(e) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('plantuml: timeout')))
    req.on('error', reject)
    req.end(body)
  })
}

// 第三方脚本一律独立文件 + <script src>，不内联。
// 原因：react-dom 与 mermaid vendor 内含 "</head>" "</body>" 等字面量，
// 内联会被 HTML 解析器当成真实标签，提前结束文档（实测踩过）。
function page({ lang, code, dataUrl }) {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>${tokens}</style>
<style>
  body { margin:0; padding:20px 24px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
         font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  #root { width: 740px; }
  /* Mermaid 的 SVG 带 width="100%"，而外壳图表区是 inline-block，百分比宽度失去参照会塌成 300px。
     真机里会话列给了确定宽度，这里同样给一个确定宽度。 */
  [data-nebula-fence] svg { width: 700px !important; height: auto !important; }
  .u { font-size: 13px; color: var(--dsw-alias-label-tertiary); margin-bottom: 10px; }
  .a { font-size: 14px; line-height: 1.7; margin-bottom: 6px; }
</style>
</head><body><div id="root"></div>
<script src="lib-react.js"></script>
<script src="lib-react-dom.js"></script>
<script src="lib-mermaid.js"></script>
<script src="lib-shell.js"></script>
<script>
  window.__fenceLayers = {}
  window.__ModuleLoader__ = { load(spec) {
    const ex = spec.factory(function () { return window.React })
    window.__captured = ex
    return ex
  } }
  // 插件的 apply 走 ctx.slots.inject(槽名, 回调)，回调里才调用 register。
  // 这个桩必须真的执行回调，否则 register 永远不被调用。
  window.__ctx = {
    slots: {
      inject: function (name, callback) { if (typeof callback === 'function') callback() },
      register: function (meta, component) { window.__fenceLayers[(meta && meta.key) || 'default'] = component }
    }
  }
</script>
<script src="lib-client.js"></script>
<script>
  const DATA_URL = ${JSON.stringify(dataUrl || null)}
  if (DATA_URL) {
    // 形状要与真 fetch 的 Response 一致：client 会调用 res.text()，
    // 缺它会在 catch 里冒成 "res.text is not a function"。
    window.fetch = function () {
      const payload = JSON.stringify({ code: 200, data: DATA_URL })
      return Promise.resolve({
        ok: true, status: 200,
        json: function () { return Promise.resolve(JSON.parse(payload)) },
        text: function () { return Promise.resolve(payload) },
      })
    }
  }
  window.__captured.apply(window.__ctx)
  const h = window.React.createElement
  const Layer = window.__fenceLayers[${JSON.stringify(lang)}]
  const code = ${JSON.stringify(code)}
  const TICK = String.fromCharCode(96, 96, 96)
  if (!Layer) {
    document.getElementById('root').textContent = 'NO LAYER'
  } else {
    function App() {
      return h('div', null,
        h('div', { className: 'u' }, '你发送的代码块：' + TICK + TICK + TICK + ${JSON.stringify(lang)} + ' …'),
        h('div', { className: 'a' }, 'AI 回复里的图表如下（这就是装好之后的效果）：'),
        h(Layer, { code: code, lang: ${JSON.stringify(lang)}, streaming: false, children: null })
      )
    }
    window.ReactDOM.createRoot(document.getElementById('root')).render(h(App))
  }
</script>
</body></html>`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runChrome(args) {
  return spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--user-data-dir=${path.join(work, 'chrome-profile')}`, ...args,
  ], { stdio: 'ignore' })
}

async function cdpShot({ url, width, file }) {
  const PORT = 9333
  const chrome = runChrome([`--remote-debugging-port=${PORT}`, 'about:blank'])
  try {
    let wsUrl
    for (let i = 0; i < 40 && !wsUrl; i++) {
      try {
        const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
        wsUrl = j.webSocketDebuggerUrl
      } catch { await sleep(250) }
    }
    if (!wsUrl) throw new Error('CDP 未就绪')

    const ws = new WebSocket(wsUrl)
    await new Promise((r) => ws.addEventListener('open', r, { once: true }))
    let seq = 0
    const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq
      const onMsg = (ev) => {
        const m = JSON.parse(ev.data)
        if (m.id !== id) return
        ws.removeEventListener('message', onMsg)
        m.error ? reject(new Error(m.error.message)) : resolve(m.result)
      }
      ws.addEventListener('message', onMsg)
      ws.send(JSON.stringify({ id, method, params, sessionId }))
    })

    const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => call(m, p, sessionId)

    await send('Emulation.setDeviceMetricsOverride', { width, height: 300, deviceScaleFactor: 2, mobile: false })
    await send('Page.enable')
    await send('Page.navigate', { url })
    await sleep(3500)

    const probe = await send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const fig = document.querySelector('[data-nebula-fence] svg, [data-nebula-fence] img')
        const r = fig ? fig.getBoundingClientRect() : null
        return {
          buttons: [...document.querySelectorAll('button')].map(b => b.textContent),
          figTag: fig ? fig.tagName : null,
          figW: r ? Math.round(r.width) : 0,
          figH: r ? Math.round(r.height) : 0,
          bodyH: Math.round(document.body.getBoundingClientRect().height),
          hasFail: document.body.innerText.includes('渲染失败'),
        }
      })()`,
    })
    const info = probe.result.value
    // 校验：必须有图、图有尺寸、没出现失败红字。不合格就报错退出，不产出坏图。
    if (!info.figTag || info.figW < 100 || info.figH < 40 || info.hasFail) {
      throw new Error(`${path.basename(file)} 渲染不合格：${JSON.stringify(info)}`)
    }

    await send('Emulation.setDeviceMetricsOverride', { width, height: info.bodyH + 4, deviceScaleFactor: 2, mobile: false })
    await sleep(600)
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
    writeFileSync(file, Buffer.from(shot.data, 'base64'))
    ws.close()
    return info
  } finally {
    chrome.kill('SIGKILL')
  }
}

mkdirSync(out, { recursive: true })
writeFileSync(path.join(work, 'lib-react.js'), reactUmd)
writeFileSync(path.join(work, 'lib-react-dom.js'), reactDomUmd)
writeFileSync(path.join(work, 'lib-mermaid.js'), mermaidVendor)
writeFileSync(path.join(work, 'lib-shell.js'), shell)

const plantumlDataUrl = await renderPlantuml(PLANTUML_SRC)

const jobs = [
  ['mermaid', { lang: 'mermaid', code: MERMAID_SRC, client: mermaidClient }, 'trial-mermaid.png'],
  ['plantuml', { lang: 'plantuml', code: PLANTUML_SRC, client: plantumlClient, dataUrl: plantumlDataUrl }, 'trial-plantuml.png'],
]

for (const [dirName, spec, file] of jobs) {
  const dir = path.join(work, `page-${dirName}`)
  mkdirSync(dir, { recursive: true })
  for (const lib of ['lib-react.js', 'lib-react-dom.js', 'lib-mermaid.js', 'lib-shell.js']) {
    writeFileSync(path.join(dir, lib), readFileSync(path.join(work, lib)))
  }
  writeFileSync(path.join(dir, 'lib-client.js'), spec.client)
  writeFileSync(path.join(dir, 'index.html'), page(spec))

  const info = await cdpShot({
    url: `file://${path.join(dir, 'index.html')}`,
    width: dirName === 'mermaid' ? 780 : 700,
    file: path.join(out, file),
  })
  console.log(`✓ docs/img/${file}  ${info.figTag} ${info.figW}×${info.figH}  按钮：${info.buttons.join(' / ')}`)
}

console.log('截图完成')
