// 浏览器半：Mermaid fence 渲染层。图形全部在本地生成，无网络依赖。
//
// 呈现外壳（工具栏、放大视图、源码兜底）来自共享包 dsh-diagrams，
// 本文件只负责"图从哪来"：加载 Mermaid 引擎、渲染出 SVG、失败原因。
window.__ModuleLoader__.load({
  id: "dsh-diagram-mermaid",
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    var React = require("react")
    var h = React.createElement
    var useEffect = React.useEffect
    var useState = React.useState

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

    // ---- Mermaid 加载 -----------------------------------------------------
    // 浏览器 bundle 内没有裸模块解析器，import("mermaid") 无法工作。
    // 优先复用宿主页面已加载的 Mermaid UMD（侧栏图表插件提供），没有就按需插一个脚本。
    //
    // 只有一条候选：由本插件 Host 半注册（见 lib/index.js 的 VENDOR_PATH）。
    // 曾经还有一条 /api/dsh-diagrams/vendor/mermaid.js，已删除——/api 是宿主的
    // RPC 专用前缀，未带凭证的请求会被宿主截走并回 401 unauthorized，那条路必然失败。
    // 留着只会让排查的人误以为"换个地址就能救"。
    var VENDOR_CANDIDATES = [
      "/nebula-mermaid/vendor/mermaid.js",
    ]
    var mermaidPromise = null
    var seq = 0

    function pickMermaid() {
      return (typeof window !== "undefined" && (window.mermaid || window.__mermaid)) || null
    }

    function injectScript(src) {
      return new Promise(function (resolve, reject) {
        var tag = document.createElement("script")
        tag.src = src
        tag.async = true
        tag.onload = function () { resolve() }
        tag.onerror = function () { reject(new Error("无法加载 " + src)) }
        document.head.appendChild(tag)
      })
    }

    function loadMermaid() {
      var existing = pickMermaid()
      if (existing) return Promise.resolve(existing)
      if (mermaidPromise) return mermaidPromise
      var failures = []
      mermaidPromise = VENDOR_CANDIDATES
        .reduce(function (chain, src) {
          return chain.catch(function () {
            return injectScript(src).then(function () {
              var loaded = pickMermaid()
              if (!loaded) throw new Error(src + " 已加载但没有导出 mermaid")
              return loaded
            }).catch(function (error) {
              // 逐条记下，否则只看得到最后一个候选的失败原因，排查方向会被带偏。
              failures.push(String((error && error.message) || error))
              throw error
            })
          })
        }, Promise.reject(new Error("no vendor")))
        .catch(function () {
          mermaidPromise = null
          throw new Error("Mermaid 引擎不可用：" + (failures.join("；") || "没有可用的候选地址"))
        })
      return mermaidPromise
    }

    function Mermaid(props) {
      var state = useState({ status: "loading" })
      var setState = state[1]
      var current = state[0]

      useEffect(function () {
        var alive = true
        var id = "nebula-mermaid-" + ++seq
        setState({ status: "loading" })
        loadMermaid()
          .then(function (mermaid) {
            return mermaid.render(id, props.code).then(function (out) {
              if (alive) setState({ status: "ok", svg: out.svg })
            })
          })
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
      // Mermaid 产出的是内联 SVG，没有可供下载的位图，因此不给下载按钮。
      return h(ui.Frame, {
        lang: props.lang,
        code: props.code,
        figure: figures.SvgFigure({ svg: current.svg }),
      })
    }

    // ---- 层注册 -----------------------------------------------------------
    var LANGS = ["mermaid"]

    exports.name = "dsh-diagram-mermaid/client"
    exports.inject = ["slots"]

    exports.apply = function apply(ctx) {
      for (var i = 0; i < LANGS.length; i++) {
        (function (lang) {
          ctx.slots.inject("conversation.chat.markdown.fence", function () {
            return ctx.slots.register({
              name: "conversation.chat.markdown.fence",
              key: lang,
              id: "dsh-diagram-mermaid/fence/" + lang,
            }, function NebulaMermaidLayer(props) {
              // 流式期间源码还在增长，渲染会抖动且易报语法错，保留内层代码块。
              if (props.streaming) return props.children
              return h(Mermaid, { code: String(props.code || ""), lang: lang })
            })
          })
        })(LANGS[i])
      }
      console.log("[dsh-diagram-mermaid] registered fence layers:", LANGS.join(", "))
    }

    return module.exports
  },
})
