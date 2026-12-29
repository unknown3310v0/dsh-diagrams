// Host 半：Mermaid 全部在浏览器渲染，Host 侧只需声明插件身份。
//
// 这里同时承担一个部署职责：把共享渲染外壳（本包内的 lib/shell.js）注入页面。
// plantuml 包**也**会做同样的事，两边的注入都是幂等的：
//   - 路由只有一个能注册成功，先注册的赢，后者撞到已存在的路径会被忽略/覆盖后行为一致；
//   - 页面里 shell.js 自带幂等判断（window.__nebulaUi 已存在就直接返回），
//     所以两个 <script> 标签不会互相踩，也不会出现双 React。
// 早先只有 mermaid 注入，导致「只装 plantuml 就完全没外壳」。现在各带各的，谁都不依赖谁。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'


export const name = 'dsh-diagram-mermaid'
export const inject = ['webServer']

// 与 plantuml 包保持同一个字符串：两边都要提供同一个地址，页面只会请求一次。
const SCRIPT_PATH = '/nebula-ui/nebula-ui.js'

// Mermaid 引擎是 UMD 包，浏览器侧插 <script> 加载，必须由 Host 提供一个同源地址。
// 路径刻意**不带 /api 前缀**：宿主把整个 /api 注册成 RPC 前缀路由，未携带客户端
// 凭证的请求会被它先截住并回 401 unauthorized，插件再注册同前缀只会被抢答。
const VENDOR_PATH = '/nebula-mermaid/vendor/mermaid.js'

// 共享外壳现在是本包内的一份拷贝（lib/shell.js），不再依赖独立的共享库包。
// 好处：只装 plantuml 的用户也能拿到外壳；坏处：两份拷贝必须保持一致，
// scripts/check.mjs 会逐字节比对。
function loadUiSource() {
  try {
    return readFileSync(fileURLToPath(new URL('./shell.js', import.meta.url)), 'utf8')
  } catch {
    return null
  }
}

// Mermaid 引擎。客户端用 <script> 加载后取 window.mermaid，因此这里必须先拿到
// "执行完即挂全局"的经典脚本形态。两个来源：
//   1. mermaid 官方 UMD（dist/mermaid.min.js）——装了就直接用，最省事；
//   2. profile 里 dsh-mermaid 的 mermaid-runtime.js——它是 ESM，但内部打包了
//      完整引擎，只是结尾一条 `export{...,wCr as default,...}` 收尾。
//      把这条 export 改写成挂 window.mermaid 即可，正则只做一次替换，
//      匹配不到就认为形态变了、直接放弃（宁可回 503，也不吐半个坏脚本）。
function loadVendorFile() {
  const roots = []
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    // here 是 <插件>/lib。第二个根必须是插件所在包的根目录：
    //   - 独立安装：<profile>/node_modules/dsh-diagram-mermaid → <profile>
    //   - 聚合包安装：<plugins>/dsh-diagrams/node_modules/dsh-diagram-mermaid
    //                 → <plugins>/dsh-diagrams
    // 这样 join(root, 'node_modules', 'mermaid') 才能命中提升到上层的 mermaid。
    roots.push(resolve(here, '..'), resolve(here, '..', '..', '..'))
    // link 安装时 import.meta.url 指向工作区真实路径，模块解析会完全绕开
    // profile；把 profile 的 node_modules 也显式试一遍，否则永远找不到引擎。
    const home = homedir()
    if (home) roots.push(join(home, '.dsh', 'profiles', 'web'), join(home, '.dsh', 'profiles'))
    // HOME 与 DSH_HOME 可能指向不同位置（例如容器里 HOME=/workspace、
    // DSH_HOME=/home/node/.dsh）。两处都试，避免只认 HOME 导致找不到引擎。
    const dshHome = process.env.DSH_HOME
    if (dshHome) roots.push(join(dshHome, 'profiles', 'web'), join(dshHome, 'profiles'))
  } catch {
    // 解析失败就只试工作区内的位置。
  }

  for (const root of roots) {
    const file = join(root, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js')
    try {
      return readFileSync(file)
    } catch {
      continue
    }
  }

  for (const root of roots) {
    const file = join(root, 'node_modules', 'dsh-mermaid', 'lib', 'mermaid-runtime.js')
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const wrapped = asClassicScript(text)
    if (wrapped) return Buffer.from(wrapped, 'utf8')
  }
  return null
}

// 把 mermaid-runtime.js 的 ESM 尾巴改写成浏览器可用的经典脚本。
// 只处理结尾那条 export；其它 export 形态一律返回 null（不猜）。
function asClassicScript(text) {
  const match = /export\{([^}]*)\};?\s*$/.exec(text)
  if (!match) return null
  let def = null
  for (const part of match[1].split(',')) {
    const [local, exported] = part.trim().split(/\s+as\s+/)
    if (exported === 'default' && local) def = local
  }
  if (!def) return null
  const head = text.slice(0, match.index)
  return head + '\n;(typeof window!=="undefined"?window:globalThis).mermaid=' + def + ';\n'
}

// 注册"多个插件可能都要用"的共享路由。
//
// 宿主对相同 (kind, path) 的 exact 路由直接抛错，而不是覆盖。两个图表包都要
// 提供 /nebula-ui/nebula-ui.js，装聚合包时必然撞车——这条辅助函数把
// "已存在就跳过"变成正常路径，而不是让第二个插件挂掉。
//
// 返回 disposer；若路径已被占用则返回 null（调用方据此决定是否注册 effect）。
function registerSharedRoute(ctx, path, handler) {
  try {
    return ctx.webServer.register({ kind: 'exact', path, handler })
  } catch (error) {
    // 只吞"重复路由"这一种，其它错误照常抛——别把真问题藏起来。
    if (/duplicate\s+\w*\s*route/i.test(String(error && error.message))) {
      console.log(
        '[dsh-diagram-mermaid] ' + path + ' 已由其它图表插件提供，跳过重复注册（内容相同）',
      )
      return null
    }
    throw error
  }
}

export function apply(ctx) {
  const source = loadUiSource()

  // 找不到外壳时**不能直接 return**：那样连引擎路由都不会注册，浏览器侧
  // 只会看到一个 404，和"插件没装"无从区分（KNOWN-ISSUES 第 3 条）。
  // 现在改为只跳过外壳路由，引擎照常提供，客户端会给出"外壳未加载"的明确提示。
  if (!source) {
    console.error(
      '[dsh-diagram-mermaid] 找不到共享渲染外壳 lib/shell.js。' +
      '图表将回退到源码显示，但引擎路由仍然提供。',
    )
  }

  if (source) {
    // 路由必须容忍"已被另一个图表插件注册过"。
    //
    // 宿主对相同 (kind, path) 的 exact 路由**直接抛错**
    // （dsh-host-webserver: `webserver: duplicate exact route`），
    // 而不是让后者覆盖前者。两个图表包各自注册同一个外壳路径，
    // 装聚合包时两个都会 activate，第二个就会炸。
    //
    // 正确语义：先注册的赢，后到的静默跳过——反正两份 shell.js 内容相同，
    // 谁提供都一样。
    const dispose = registerSharedRoute(ctx, SCRIPT_PATH, (req, res) => {
      // 只要 GET/HEAD：同源静态资源，避免被当作可写端点探测。
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': Buffer.byteLength(source),
        // 外壳随插件版本变，用短缓存即可：刷新页面能拿到新版，不必强刷。
        'Cache-Control': 'no-cache',
      })
      res.end(source)
    })

    if (dispose) ctx.effect(() => dispose)
  }

  // 引擎路由：无论找不找得到都注册，理由同 KNOWN-ISSUES 第 3 条——
  // "没配好"必须在浏览器侧可区分于"路由根本不存在"。
  const vendor = loadVendorFile()
  const disposeVendor = ctx.webServer.register({
    kind: 'exact',
    path: VENDOR_PATH,
    handler: (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      if (!vendor) {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          reason: 'vendor-missing',
          message: '找不到 Mermaid 引擎文件。请在插件目录执行 npm install，' +
            '或安装 dsh-mermaid 提供 mermaid-runtime.js。',
        }))
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': vendor.length,
        // 引擎版本随插件变，文件名不带 hash，因此不能 immutable 长缓存。
        'Cache-Control': 'no-cache',
      })
      res.end(req.method === 'HEAD' ? undefined : vendor)
    },
  })
  ctx.effect(() => disposeVendor)

  // 注入到页面 head 末尾：保证先于客户端插件 bundle 执行。
  // 走 webServer 的 index tap，而不是自己拼 <script>，因为 tap 是宿主保证的注入点。
  // 没有外壳时注入一个返回空脚本的地址毫无意义，所以放在 source 判断里。
  if (source && typeof ctx.webServer.tapIndex === 'function') {
    const disposeTap = ctx.webServer.tapIndex((html) => {
      if (html.includes(SCRIPT_PATH)) return html
      const tag = '<script src="' + SCRIPT_PATH + '"></script>'
      return html.includes('</head>')
        ? html.replace('</head>', tag + '</head>')
        : html + tag
    })
    ctx.effect(() => disposeTap)
  }

  console.log('[dsh-diagram-mermaid] host half loaded; shared UI served at ' + SCRIPT_PATH)
  console.log(
    vendor
      ? '[dsh-diagram-mermaid] Mermaid 引擎已就绪：' + VENDOR_PATH + '（' + vendor.length + ' 字节）'
      : '[dsh-diagram-mermaid] 警告：找不到 Mermaid 引擎，' + VENDOR_PATH + ' 将回 503。',
  )
}
