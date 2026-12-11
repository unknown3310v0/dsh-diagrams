// Host 半：为浏览器提供 PlantUML 渲染代理。
// 浏览器只访问同源的 /nebula-plantuml/render，跨域与内网地址都收敛在 Host 侧；
// 因此 Client 半不含任何后端地址，可独立分发。
//
// 本包**也**负责注入共享外壳。早先只有 mermaid 注入，后果是「只装 plantuml 就完全没外壳」。
// 现在两个包各带一份 shell.js、各自注入，互不依赖：
//   - 路由两边都注册，先注册的赢；后注册的若被拒也不会影响另一个。
//   - 页面脚本自带幂等判断，两份都加载也只会初始化一次。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import zlib from 'node:zlib'

export const name = 'dsh-diagram-plantuml'
export const inject = ['webServer']

// 与 mermaid 包保持同一字符串，页面只会请求一次。
const SCRIPT_PATH = '/nebula-ui/nebula-ui.js'

// 共享外壳取自本包内的 lib/shell.js（与 mermaid 包里那份逐字节一致，由 check 校验）。
function loadUiSource() {
  try {
    return readFileSync(fileURLToPath(new URL('./shell.js', import.meta.url)), 'utf8')
  } catch {
    return null
  }
}

// Cordis 要求 Config 是 Standard Schema（Schemastery），普通 JSON Schema 对象会在激活时抛错。
// 此处不引入运行时 schema 依赖，改为在 apply 内部做边界校验，Config 只作类型声明。
export const Config = undefined

const ROUTE_PATH = '/nebula-plantuml/render'
const DEFAULT_TIMEOUT_MS = 20000
const MAX_BODY_BYTES = 1024 * 1024

// 渲染接口的固定路径。项目内 /previewUml 前缀被 rewrite 掉后正是这个路径，
// 因此配置项只填 host:port，避免两处对同一后端出现两种写法。
export const RENDER_PATH = '/uml_to_image'

// ---- 两种后端协议 -------------------------------------------------------
//
// 1) 自有服务（custom）：POST {"encoded": base64} → JSON {code, data}
//    路径固定 /uml_to_image，是公司内部封装的接口。
//
// 2) 官方 PlantUML（official）：GET /png/<6-bit 编码> → 直接回 image/png
//    任意公共 PlantUML 服务器（如 https://www.plantuml.com/plantuml）都是这个协议。
//
// 如何判定：配置地址里显式写了 /uml_to_image 或指向自建服务就算 custom；
// 否则（例如只填 https://www.plantuml.com/plantuml）按 official 处理。
// 用户**不需要**配置协议名——这是刻意的设计：外部用户填一个公共地址就该能用。
export const OFFICIAL_DEFAULT = 'https://www.plantuml.com/plantuml'

// PlantUML 官方的 6-bit 编码：raw deflate 后按自定义字母表编码。
// 不能用普通 base64——官方服务器只认这个。
const PUML_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'

export function encodePuml(text) {
  const compressed = zlib.deflateRawSync(Buffer.from(text, 'utf8'), { level: 9 })
  const out = []
  for (let i = 0; i < compressed.length; i += 3) {
    const b1 = compressed[i]
    const b2 = i + 1 < compressed.length ? compressed[i + 1] : 0
    const b3 = i + 2 < compressed.length ? compressed[i + 2] : 0
    out.push(PUML_ALPHABET[(b1 >> 2) & 0x3f])
    out.push(PUML_ALPHABET[(((b1 & 0x3) << 4) | (b2 >> 4)) & 0x3f])
    if (i + 1 < compressed.length) out.push(PUML_ALPHABET[(((b2 & 0xf) << 2) | (b3 >> 6)) & 0x3f])
    if (i + 2 < compressed.length) out.push(PUML_ALPHABET[b3 & 0x3f])
  }
  return out.join('')
}

// 判定协议。规则（按优先级）：
//   1. 路径含 uml_to_image           → custom（自建服务几乎都带这个路径）
//   2. 路径是 /plantuml 或以其结尾   → official（官方 jetty 镜像与公网站都是这个形态）
//   3. 用了非默认端口                 → custom（自建服务不走 80/443 最典型）
//   4. 其余                          → official
//
// 为什么不用显式配置：用户明确要求"不要让用户显式配置协议"。外部用户填一个
// 公共地址就该能用；内部用户填内网地址就该走自有服务——两边都靠地址自动区分。
function detectProtocol(url) {
  const path = url.pathname.replace(/\/+$/, '')
  if (path.includes('uml_to_image')) return 'custom'
  if (path === '/plantuml' || path.endsWith('/plantuml')) return 'official'
  const defaultPort = url.protocol === 'https:' ? '443' : '80'
  if (url.port && url.port !== defaultPort) return 'custom'
  return 'official'
}

// 环境变量优先于配置：同一份 profile 部署到不同网络时无需改动配置。
// 兼容两种写法：'http://host:port' 与 'http://host:port/uml_to_image'。
// 完全不配置时回落到官方公共服务——这样"装上就能用"，外部用户零配置。
function resolveEndpoint(config) {
  const candidates = [process.env.NEBULA_PLANTUML_URL, config && config.endpoint]
  for (const raw of candidates) {
    if (typeof raw !== 'string' || raw.length === 0) continue
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
      // 只填了来源（或根路径）时补上固定路径；已显式写路径的原样保留。
      if (url.pathname === '/' || url.pathname === '') {
        url.pathname = RENDER_PATH
      }
      return url
    } catch {
      continue
    }
  }
  // 什么都没配：用官方公共服务。挂载在 https，走官方协议。
  return new URL(OFFICIAL_DEFAULT)
}

// 读请求体。超限时**不掐连接**，而是把已读部分丢弃、让调用方回一个正常的 413。
// 早先是 reject + req.destroy()，浏览器侧只会得到一次 socket 中断，
// 前端显示成笼统的 "Failed to fetch"，用户完全看不出是"图太大"。
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let overflowed = false
    req.on('data', (chunk) => {
      if (overflowed) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        overflowed = true
        chunks.length = 0
        // 立刻给结论，不等剩下的字节——但保持连接可写，好让上层回 413。
        reject(Object.assign(new Error('request body too large'), { code: 'BODY_TOO_LARGE' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!overflowed) resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload, extraHeaders) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  })
  res.end(body)
}

function forward(endpoint, body, signal) {
  const transport = endpoint.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = transport({
      protocol: endpoint.protocol,
      hostname: endpoint.hostname,
      port: endpoint.port,
      path: endpoint.pathname + endpoint.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      signal,
    }, (upstream) => {
      const chunks = []
      upstream.on('data', (chunk) => chunks.push(chunk))
      upstream.on('end', () => resolve({
        status: upstream.statusCode ?? 502,
        text: Buffer.concat(chunks).toString('utf8'),
      }))
      upstream.on('error', reject)
    })
    req.on('error', reject)
    req.end(body)
  })
}

// 官方协议：GET <base>/png/<6-bit 编码>，服务器直接回 image/png。
// 返回的 data 是 base64（与自有服务的 code:200+data 形态对齐，客户端无需区分）。
function forwardOfficial(endpoint, source, signal) {
  const base = endpoint.origin + endpoint.pathname.replace(/\/+$/, '')
  const target = new URL(base + '/png/' + encodePuml(source))
  const transport = target.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = transport({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method: 'GET',
      headers: { Accept: 'image/png' },
      signal,
    }, (upstream) => {
      const chunks = []
      upstream.on('data', (chunk) => chunks.push(chunk))
      upstream.on('end', () => {
        const body = Buffer.concat(chunks)
        const status = upstream.statusCode ?? 502
        const type = String(upstream.headers['content-type'] || '')
        // 判定成败**只看 Content-Type，不看状态码**。
        // 实测：源码有语法错误时官方服务回 HTTP 400，但 Content-Type 仍是
        // image/png——它给的是一张写着错误原因的图。这张图正是用户需要看到的，
        // 若按状态码拒绝，用户只会看到一句"上游返回 400"，反而丢了真正的原因。
        if (type.startsWith('image/')) {
          resolve({ status: 200, base64: body.toString('base64') })
          return
        }
        // 不是图片 = 真的失败（网关错误页、限流、404 等）。
        reject(Object.assign(
          new Error('上游返回 ' + status + '（Content-Type: ' + (type || '无') + '）'),
          { code: 'UPSTREAM_STATUS' },
        ))
      })
      upstream.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

function normalizeConfig(config) {
  if (!config || typeof config !== 'object') return {}
  const out = {}
  if (typeof config.endpoint === 'string') out.endpoint = config.endpoint
  if (typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0) {
    out.timeoutMs = config.timeoutMs
  }
  return out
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
        '[dsh-diagram-plantuml] ' + path + ' 已由其它图表插件提供，跳过重复注册（内容相同）',
      )
      return null
    }
    throw error
  }
}

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const endpoint = resolveEndpoint(config)
  const protocol = detectProtocol(endpoint)
  const timeoutMs = config.timeoutMs || DEFAULT_TIMEOUT_MS

  // 每个失败分支都带一个可执行的下一步，前端原样展示给用户。
  // 注意：现在 endpoint **永远不会为空**（未配置会回落到官方公共服务），
  // 所以 sendNotConfigured 只在 service 层面理论上不可达时保留，不再用于"没配地址"。
  function sendNotConfigured(res) {
    sendJson(res, 503, {
      code: 503,
      reason: 'not-configured',
      message:
        '没有可用的 PlantUML 渲染服务。请设置 NEBULA_PLANTUML_URL=' + OFFICIAL_DEFAULT + '，' +
        '或指向自建服务（路径为 ' + RENDER_PATH + '），然后重启 dsh web。',
    }, { 'X-Nebula-Reason': 'not-configured' })
  }

  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        // 405 必须带 Allow: POST —— 宿主静态兜底回的是 Allow: GET, HEAD，
        // 前端靠这个头区分"插件在但方法错"和"插件根本没挂上"。
        res.writeHead(405, { Allow: 'POST' })
        res.end()
        return
      }
      // 路由照常注册。resolveEndpoint 在什么都没配时会回落到官方公共服务，
      // 所以 endpoint 基本不会为空；这里保留兜底，避免将来改动后静默 404。
      if (!endpoint) {
        sendNotConfigured(res)
        return
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const raw = await readBody(req)
        let payload
        try {
          payload = JSON.parse(raw.toString('utf8'))
        } catch {
          sendJson(res, 400, { code: 400, message: '请求体不是合法 JSON' })
          return
        }
        if (typeof payload?.encoded !== 'string' || payload.encoded.length === 0) {
          sendJson(res, 400, { code: 400, message: 'encoded is required' })
          return
        }
        if (protocol === 'official') {
          // 官方服务要的是源码，客户端发的是 base64，这里解回来。
          let source
          try {
            source = Buffer.from(payload.encoded, 'base64').toString('utf8')
          } catch {
            sendJson(res, 400, { code: 400, message: 'encoded 不是合法的 base64' })
            return
          }
          const out = await forwardOfficial(endpoint, source, controller.signal)
          // 与自有服务统一成 {code:200, data} 形态，客户端不必感知两种后端。
          sendJson(res, 200, { code: 200, data: out.base64 })
          return
        }
        const upstream = await forward(endpoint, JSON.stringify({ encoded: payload.encoded }), controller.signal)
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(upstream.text)
      } catch (error) {
        // 请求体超限要单独成档：它是"用户输入问题"，不是"上游故障"，
        // 回 502/504 会把人引去查渲染服务。
        if (error?.code === 'BODY_TOO_LARGE') {
          sendJson(res, 413, {
            code: 413,
            reason: 'body-too-large',
            message: '图表源码过大（上限 ' + Math.round(MAX_BODY_BYTES / 1024) + 'KB 的请求体）。' +
              '请拆分成多个图，或精简注释。',
          })
          return
        }
        const aborted = error?.name === 'AbortError'
        // 官方公共服务走公网，报错要提示网络/代理；自建服务多半在内网，
        // 报错要提示 NODE_USE_ENV_PROXY 那个坑。两者混在一起会误导排查方向。
        const hint = protocol === 'official'
          ? '（公网地址；若网络需要代理，请确认 http_proxy 配置可用）'
          : '（若 NODE_USE_ENV_PROXY=1，内网地址会被交给 http_proxy，请先 unset）'
        const upstreamStatus = error?.code === 'UPSTREAM_STATUS' || error?.code === 'UPSTREAM_NOT_IMAGE'
          ? '，' + String(error.message)
          : ''
        sendJson(res, aborted ? 504 : 502, {
          code: aborted ? 504 : 502,
          reason: aborted ? 'timeout' : 'unreachable',
          message: aborted
            ? 'PlantUML 渲染服务超时（' + timeoutMs + 'ms）：' + endpoint.origin + endpoint.pathname
            : '无法连接 PlantUML 渲染服务：' + endpoint.origin + upstreamStatus + hint,
        })
      } finally {
        clearTimeout(timer)
      }
    },
  })

  ctx.effect(() => dispose)

  // ---- 共享外壳注入 ------------------------------------------------------
  // 与 mermaid 包同样的逻辑，两边独立且幂等。找不到外壳不阻断启动：
  // 客户端会给出"外壳未加载"的明确提示，比整个插件不挂载更容易排查。
  const uiSource = loadUiSource()
  if (!uiSource) {
    console.error(
      '[dsh-diagram-plantuml] 找不到共享渲染外壳 lib/shell.js，图表将回退到源码显示。',
    )
  } else {
    // 容忍"已被另一个图表插件注册过"——宿主对重复 exact 路由直接抛错
    // （webserver: duplicate exact route），装聚合包时两个包都会 activate，
    // 后到的那个会炸。先注册的赢，后到的静默跳过即可（两份内容相同）。
    const disposeUi = registerSharedRoute(ctx, SCRIPT_PATH, (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': Buffer.byteLength(uiSource),
        'Cache-Control': 'no-cache',
      })
      res.end(uiSource)
    })
    if (disposeUi) ctx.effect(() => disposeUi)

    if (typeof ctx.webServer.tapIndex === 'function') {
      const disposeTap = ctx.webServer.tapIndex((html) => {
        // 幂等由页面脚本自己保证；这里只避免同一份 HTML 里出现两个标签。
        if (html.includes(SCRIPT_PATH)) return html
        const tag = '<script src="' + SCRIPT_PATH + '"></script>'
        return html.includes('</head>')
          ? html.replace('</head>', tag + '</head>')
          : html + tag
      })
      ctx.effect(() => disposeTap)
    }
  }

  // 启动自检：把最终地址和协议打印出来，配置写错时可立即发现，不必等渲染失败。
  // 协议名要打出来——用户最常问的就是"我这配的到底走哪条路"。
  console.log(
    '[dsh-diagram-plantuml] 渲染代理已就绪：' + ROUTE_PATH +
    ' → ' + endpoint.origin + endpoint.pathname +
    '（协议 ' + protocol + '，超时 ' + timeoutMs + 'ms）',
  )
  if (protocol === 'official') {
    console.warn(
      '[dsh-diagram-plantuml] 正在使用公网 PlantUML 服务：图源码会发送到 ' + endpoint.origin +
      '。若涉及敏感内容，请改用自建服务（NEBULA_PLANTUML_URL 指向带 ' + RENDER_PATH + ' 的地址）。',
    )
  }
}
