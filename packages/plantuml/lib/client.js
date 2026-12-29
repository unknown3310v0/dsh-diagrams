// 浏览器半：PlantUML fence 渲染层。
// 图片由 Host 代理（/nebula-plantuml/render）产出，本文件不含任何后端地址。
//
// 呈现外壳（工具栏、放大视图、源码兜底）来自共享包 dsh-diagrams，
// 本文件只负责"图从哪来"：编码、请求、缓存、失败原因。
window.__ModuleLoader__.load({
  id: "dsh-diagram-plantuml",
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    var React = require("react")
    var h = React.createElement
    var useEffect = React.useEffect
    var useState = React.useState

    var ENDPOINT = "/nebula-plantuml/render"

    // ---- 共享外壳 ---------------------------------------------------------
    // 同一页面里两个图表插件都要用，由先加载的一方把工厂挂到 window.__nebulaUi。
    // 不缓存到模块作用域：那样后加载的插件会拿到第一份 React 副本，导致 hooks 报错。
    function getUi() {
      var shared = typeof window !== "undefined" ? window.__nebulaUi : null
      if (!shared) {
        throw new Error("共享渲染外壳 dsh-diagrams 未加载：请确认它排在图表插件之前")
      }
      return shared.create(h, React)
    }

    function getFigures() {
      return window.__nebulaUi.createFigures(h)
    }

    // ---- 请求 -------------------------------------------------------------

    // 渲染服务收的是 base64 文本，后端按 UTF-8 解。先编码成字节再转 base64，
    // 直接 btoa(中文) 会抛 InvalidCharacterError。
    function b64utf8(text) {
      var bytes = new TextEncoder().encode(text)
      var binary = ""
      for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
      return btoa(binary)
    }

    // 渲染服务缺少中文字体时中文会丢字，与原前端保持同一处理。
    // 作者自己写了 skinparam defaultFontName 就不覆盖，尊重其选择。
    function withFont(code) {
      if (/skinparam\s+defaultFontName/i.test(code)) return code
      var font = '\nskinparam defaultFontName "Microsoft YaHei,SimHei,Arial Unicode MS"\n'
      return code.replace(/(@startuml[^\n]*)/i, "$1" + font)
    }

    // 缓存按整段源码建键：同一会话里重复出现的图不重复请求。
    // 失败时立即删键，避免一次网络抖动把错误永久记住。
    var cache = new Map()

    function loadImage(code) {
      var key = "uml:" + code
      if (cache.has(key)) return cache.get(key)
      var pending = fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encoded: b64utf8(withFont(code)) }),
      })
        .then(function (res) {
          // 代理没注册路由时，宿主静态兜底会回 404 或带 Allow: GET, HEAD 的 405。
          // 这个 405 不是插件的 405（插件只允许 POST），必须单独识别。
          if (res.status === 404 || res.status === 405) {
            throw new Error("渲染代理未启用：请设置 NEBULA_PLANTUML_URL 后重启 DSH")
          }
          // 413 是"源码太大"，先把响应体读出来，代理会给一句能照着做的文案。
          if (res.status === 413) {
            return res.text().then(function (text) {
              var message = ""
              try { message = JSON.parse(text).message || "" } catch (e) { /* 保底走下面的默认文案 */ }
              throw new Error(message || "图表源码过大，请拆分成多个图")
            })
          }
          // 代理在上游不可达/超时时会回 JSON { message }，把这条可执行的原因
          // 原样展示给用户，而不是只丢一个状态码。非 JSON 响应再退回状态码。
          if (!res.ok) {
            return res.text().then(function (text) {
              var message = ""
              try { message = JSON.parse(text).message || "" } catch (e) { /* 非 JSON，退回状态码 */ }
              throw new Error(message || ("渲染代理返回 " + res.status))
            })
          }
          // 代理缺失时宿主回退页会给出非 JSON 响应，先取文本再解析，
          // 否则 res.json() 只抛出无信息量的 "Unexpected end of JSON input"。
          return res.text().then(function (text) {
            if (!text) throw new Error("渲染代理返回空响应")
            try { return JSON.parse(text) } catch (e) { throw new Error("渲染代理返回了非 JSON 内容") }
          })
        })
        .then(function (body) {
          if (!body || body.code !== 200 || !body.data) {
            throw new Error((body && body.message) || "渲染服务未返回图片")
          }
          // 服务端可能回完整 data URL，也可能回裸 base64，两种都要吃。
          var data = String(body.data)
          return data.indexOf("data:image") === 0 ? data : "data:image/png;base64," + data
        })
      cache.set(key, pending)
      pending.catch(function () { cache.delete(key) })
      return pending
    }

    function Plantuml(props) {
      var state = useState({ status: "loading" })
      var setState = state[1]
      var current = state[0]

      useEffect(function () {
        var alive = true
        setState({ status: "loading" })
        loadImage(props.code)
          .then(function (src) { if (alive) setState({ status: "ok", src: src }) })
          .catch(function (error) {
            if (alive) setState({ status: "fail", reason: String((error && error.message) || error) })
          })
        return function () { alive = false }
      }, [props.code])

      var ui = getUi()
      if (current.status === "fail") {
        return h(ui.Source, { lang: props.lang, code: props.code, reason: current.reason })
      }
      if (current.status === "loading") {
        return h(ui.Source, { lang: props.lang, code: props.code })
      }
      var figures = getFigures()
      return h(ui.Frame, {
        lang: props.lang,
        code: props.code,
        figure: figures.ImgFigure({
          src: current.src,
          alt: props.lang + " 图表",
        }),
        download: function () {
          window.__nebulaUi.downloadHref(current.src, "plantuml-" + Date.now() + ".png")
        },
      })
    }

    // ---- 层注册 -----------------------------------------------------------
    var LANGS = ["plantuml", "puml"]

    exports.name = "dsh-diagram-plantuml/client"
    exports.inject = ["slots"]

    exports.apply = function apply(ctx) {
      for (var i = 0; i < LANGS.length; i++) {
        (function (lang) {
          ctx.slots.inject("conversation.chat.markdown.fence", function () {
            return ctx.slots.register({
              name: "conversation.chat.markdown.fence",
              key: lang,
              id: "dsh-diagram-plantuml/fence/" + lang,
            }, function NebulaPlantumlLayer(props) {
              // 流式期间源码还在增长，渲染会抖动且易报语法错，保留内层代码块。
              if (props.streaming) return props.children
              return h(Plantuml, { code: String(props.code || ""), lang: lang })
            })
          })
        })(LANGS[i])
      }
      console.log("[dsh-diagram-plantuml] registered fence layers:", LANGS.join(", "))
    }

    return module.exports
  },
})
