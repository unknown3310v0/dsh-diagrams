// 浏览器半共享外壳：图表 fence 卡片的通用部件。
//
// 只负责"怎么显示"，不碰"图从哪来"——图片源、请求、失败文案都由调用方注入。
//
// 本文件在 dsh-diagrams-mermaid 与 dsh-diagrams-plantuml 里**各存一份完全相同的拷贝**
// （内联，不再有独立的共享库包：那样用户会多面对一个自己不该装的包，
// 而且只装 plantuml 的人拿不到外壳）。改这里时**两个包必须同步改**，
// scripts/check.mjs 会校验两份内容一致。
//
// 形状说明：本文件是 DSH 客户端插件 bundle 的一部分，不能 import 裸模块。
// 它通过 window.__nebulaUi 暴露给同源的兄弟插件；React 与 h 由调用方传入，
// 保证整个页面只有一份 React 实例（双 React 会导致 hooks 报错）。

;(function attach(global) {
  'use strict'

  // ---- 设计令牌 -----------------------------------------------------------
  // 按钮文字必须显式给色：宿主主题通过 CSS 变量提供前景色，而覆盖层背景是自绘的，
  // 依赖 color: inherit 会在深色遮罩上继承到与背景同色的值，表现为"按钮没有文字"。
  // 全部取宿主设计令牌而非自造颜色：令牌随明暗主题切换，
  // 自造色会让浅色主题下的文字与背景同色（在浅色主题下就是"按钮没有字"）。
  var TOKENS = {
    MONO: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    LABEL_COLOR: 'var(--dsw-alias-label-primary)',
    MUTED_COLOR: 'var(--dsw-alias-label-secondary)',
    CAPTION_COLOR: 'var(--dsw-alias-label-tertiary)',
    BORDER_COLOR: 'var(--dsw-alias-border-l2)',
    ACCENT_BG: 'var(--dsw-alias-interactive-bg-hover)',
    ACCENT_BORDER: 'var(--dsw-alias-border-l3)',
    PANEL_BG: 'var(--dsw-alias-bg-layer-1)',
    CODE_BG: 'var(--dsw-alias-markdown-code-block)',
    WARN_FG: 'var(--dsw-alias-state-warn-primary)',
    WARN_BG: 'var(--dsw-alias-bg-base)',
  }

  var MIN_ZOOM = 0.3
  var MAX_ZOOM = 8
  var ZOOM_STEP = 0.2

  // 卡片内图表区的最大高度：超过就画布内滚动，避免一张大图撑满整屏对话。
  var PREVIEW_MAX_HEIGHT = 420

  // ---- 纯函数 -------------------------------------------------------------

  function clampZoom(value) {
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value))
  }

  // 小图在 100% 下依然看不清，按"填满视口"反推放大视图的初始倍率。
  function fitZoom(width, height) {
    if (!width || !height) return 1
    var vw = window.innerWidth * 0.8
    var vh = window.innerHeight * 0.72
    var ratio = Math.min(vw / width, vh / height)
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, +ratio.toFixed(2)))
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {})
      return
    }
    var area = document.createElement('textarea')
    area.value = text
    document.body.appendChild(area)
    area.select()
    try { document.execCommand('copy'); done() } catch (e) {}
    document.body.removeChild(area)
  }

  function downloadHref(href, filename) {
    var link = document.createElement('a')
    link.href = href
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  // ---- 部件工厂 -----------------------------------------------------------
  // 部件需要 h（createElement），而 h 来自调用方的 React。
  // 用一个工厂把 h 绑进闭包，调用方按需取用；不缓存到全局，
  // 避免有人先加载了错误的 React 副本。
  function create(h, React) {
    var useEffect = React.useEffect
    var useState = React.useState
    var useRef = React.useRef

    // 把放大视图挂到 document.body 上。
    //
    // 为什么不能就地渲染：覆盖层用的是 position: fixed + inset: 0，
    // 但**只要有任何一个祖先元素带 transform / filter / perspective / contain /
    // will-change，fixed 就会相对那个祖先定位，而不是视口**——表现就是
    // "弹窗只有卡片那么大"或"位置错乱"，不再全屏。
    // DSH 的会话消息列表为了做滚动与进入动画，很可能带这类属性，
    // 我们不能假设宿主的 DOM 一定是干净的。
    //
    // Portal 到 body 之后，覆盖层上方只剩 <body>，fixed 一定相对视口。
    // createPortal 不在时（极老版本 React）退回就地渲染，至少不会白屏。
    function Portal(props) {
      var createPortal = React.createPortal
      if (typeof createPortal !== 'function' || typeof document === 'undefined') {
        return props.children
      }
      return createPortal(props.children, document.body)
    }

    function mono(extra) {
      var style = { fontFamily: TOKENS.MONO, fontSize: 12, lineHeight: 1.5, color: TOKENS.LABEL_COLOR }
      if (extra) for (var k in extra) style[k] = extra[k]
      return style
    }

    function ToolButton(props) {
      var style = {
        border: '1px solid ' + TOKENS.BORDER_COLOR,
        background: 'transparent',
        borderRadius: 4,
        cursor: 'pointer',
        fontFamily: TOKENS.MONO,
        fontSize: 11,
        lineHeight: 1,
        padding: '4px 7px',
        color: TOKENS.LABEL_COLOR,
        opacity: 1,
      }
      if (props.active) {
        style.background = TOKENS.ACCENT_BG
        style.borderColor = TOKENS.ACCENT_BORDER
      }
      return h('button', {
        type: 'button',
        title: props.title,
        'aria-label': props.title,
        onClick: props.onClick,
        style: style,
      }, props.children)
    }

    // 源码兜底：加载中与渲染失败都走这里。
    // 失败时把原因显式写出来——用户看到的是"为什么没图"，而不是一个转不完的圈。
    function Source(props) {
      return h('div', { 'data-nebula-fence': props.lang, style: { margin: '8px 0' } },
        h('div', { style: mono({ color: TOKENS.MUTED_COLOR, marginBottom: 4 }) }, props.lang),
        props.reason
          ? h('div', {
              style: mono({
                color: TOKENS.WARN_FG, marginBottom: 4, background: TOKENS.WARN_BG,
                borderRadius: 4, padding: '4px 8px',
              }),
            }, '渲染失败，已显示源码：' + props.reason)
          : null,
        h('pre', {
          style: mono({
            margin: 0, padding: '8px 10px', overflow: 'auto',
            background: TOKENS.CODE_BG, borderRadius: 6,
          }),
        }, props.code),
      )
    }

    // 放大视图。
    // 用 fixed 覆盖层而非 Fullscreen API：后者在嵌入场景会被拒绝，
    // 且用户通常希望看着会话上下文放大，而不是把整个产品切走。
    //
    // props.figure：由调用方渲染的图形节点函数（() => vnode），
    //   两个插件的差异全在这里（img 还是 svg），外壳不再关心。
    // props.download / props.canDownload：可选的下载能力。
    function Lightbox(props) {
      var zoomState = useState(1)
      var zoom = zoomState[0]
      var setZoom = zoomState[1]
      var offsetState = useState({ x: 0, y: 0 })
      var offset = offsetState[0]
      var setOffset = offsetState[1]
      var dragState = useState(null)
      var drag = dragState[0]
      var setDrag = dragState[1]

      useEffect(function () {
        var host = props.measureRef && props.measureRef.current
        if (host) {
          var box = host.getBoundingClientRect()
          var fitted = fitZoom(box.width, box.height)
          if (fitted > 1) setZoom(fitted)
        }
      }, [])

      useEffect(function () {
        function onKey(event) {
          if (event.key === 'Escape') props.onClose()
        }
        document.addEventListener('keydown', onKey)
        var previous = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return function () {
          document.removeEventListener('keydown', onKey)
          document.body.style.overflow = previous
        }
      }, [props.onClose])

      // 滚轮缩放必须用原生非 passive 监听。
      // React 的 onWheel 是以 passive 方式挂到根容器的，事件里的 preventDefault()
      // 会被浏览器忽略——表现为"缩放的同时整个会话页面跟着滚"，而在放大视图里
      // 这是最刺眼的交互 bug。所以这里改用 ref + addEventListener(..., { passive: false })。
      var wheelRef = useRef(null)

      useEffect(function () {
        var node = wheelRef.current
        if (!node) return undefined
        function onWheel(event) {
          // 在放大视图里滚轮只用于缩放，不允许它再滚动背后的页面。
          event.preventDefault()
          var delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP
          setZoom(function (c) { return clampZoom(+(c + delta).toFixed(2)) })
        }
        node.addEventListener('wheel', onWheel, { passive: false })
        return function () { node.removeEventListener('wheel', onWheel) }
      }, [])

      function onMouseDown(event) {
        if (event.button !== 0) return
        event.preventDefault()
        setDrag({ x: event.clientX - offset.x, y: event.clientY - offset.y })
      }

      function onMouseMove(event) {
        if (!drag) return
        setOffset({ x: event.clientX - drag.x, y: event.clientY - drag.y })
      }

      function reset() {
        setZoom(1)
        setOffset({ x: 0, y: 0 })
      }

      var bar = h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
          padding: '8px 12px', borderBottom: '1px solid ' + TOKENS.BORDER_COLOR,
          background: TOKENS.PANEL_BG, color: TOKENS.LABEL_COLOR,
        },
      },
        h('span', { style: mono({ color: TOKENS.MUTED_COLOR, marginRight: 6 }) }, props.lang),
        h(ToolButton, {
          title: '缩小',
          onClick: function () { setZoom(function (c) { return clampZoom(+(c - ZOOM_STEP).toFixed(2)) }) },
        }, '−'),
        h('span', { style: mono({ minWidth: 44, textAlign: 'center', color: TOKENS.MUTED_COLOR }) }, Math.round(zoom * 100) + '%'),
        h(ToolButton, {
          title: '放大',
          onClick: function () { setZoom(function (c) { return clampZoom(+(c + ZOOM_STEP).toFixed(2)) }) },
        }, '+'),
        h(ToolButton, { title: '重置视图', onClick: reset }, '重置'),
        h(ToolButton, {
          title: '复制源码',
          onClick: function () { copyText(String(props.code || ''), function () {}) },
        }, '复制源码'),
        props.download
          ? h(ToolButton, { title: '下载图片', onClick: props.download }, '下载')
          : null,
        h('span', { style: { flex: 1 } }),
        h('span', { style: mono({ color: TOKENS.CAPTION_COLOR, marginRight: 6 }) }, '滚轮缩放 · 拖拽平移 · Esc 关闭'),
        h(ToolButton, { title: '关闭', onClick: props.onClose }, '✕'),
      )

      return h('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': props.lang + ' 图表放大视图',
        style: {
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(12,14,20,0.88)',
          display: 'flex', flexDirection: 'column',
          color: TOKENS.LABEL_COLOR,
        },
        onMouseMove: onMouseMove,
        onMouseUp: function () { setDrag(null) },
        onMouseLeave: function () { setDrag(null) },
      },
        bar,
        h('div', {
          ref: wheelRef,
          style: {
            flex: 1, overflow: 'hidden', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            cursor: drag ? 'grabbing' : 'grab',
          },
          onMouseDown: onMouseDown,
        },
          h('div', { style: { transform: 'translate(' + offset.x + 'px,' + offset.y + 'px)' } },
            h('div', {
              style: {
                transform: 'scale(' + zoom + ')',
                transformOrigin: 'center center',
              },
            }, props.figure({ inLightbox: true })),
          ),
        ),
      )
    }

    // 卡片：工具栏（源码/图表切换、放大、下载、复制）+ 图表区或源码区。
    function Frame(props) {
      var measureRef = useRef(null)
      var viewState = useState('preview')
      var view = viewState[0]
      var setView = viewState[1]
      var openState = useState(false)
      var open = openState[0]
      var setOpen = openState[1]
      var copiedState = useState(false)
      var copied = copiedState[0]
      var setCopied = copiedState[1]

      var bar = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' },
      },
        h('span', { style: mono({ color: TOKENS.MUTED_COLOR, marginRight: 4 }) }, props.lang),
        h(ToolButton, {
          title: view === 'preview' ? '查看源码' : '查看图表',
          active: view === 'code',
          onClick: function () { setView(view === 'preview' ? 'code' : 'preview') },
        }, view === 'preview' ? '源码' : '图表'),
        h(ToolButton, { title: '放大查看', onClick: function () { setOpen(true) } }, '放大'),
        props.download
          ? h(ToolButton, { title: '下载图片', onClick: props.download }, '下载')
          : null,
        h(ToolButton, {
          title: '复制源码',
          onClick: function () {
            copyText(String(props.code || ''), function () {
              setCopied(true)
              setTimeout(function () { setCopied(false) }, 1500)
            })
          },
        }, copied ? '已复制' : '复制'),
      )

      var body = view === 'code'
        ? h('pre', {
            style: mono({
              margin: 0, padding: '8px 10px', overflow: 'auto', textAlign: 'left',
              background: TOKENS.CODE_BG, borderRadius: 6,
            }),
          }, String(props.code || ''))
        : h('div', {
            style: {
              overflow: 'auto', maxHeight: PREVIEW_MAX_HEIGHT, cursor: 'zoom-in',
              // 图表本体是白底，外层套一层同底色，滚动到边缘时不留深色缺口。
              background: '#fff', borderRadius: 4,
              display: 'inline-block', maxWidth: '100%', textAlign: 'left',
            },
            // 图表区可点开放大，就得让键盘也能开：role+tabIndex 补齐可聚焦，
            // Enter/Space 与点击等价。否则只用键盘的人永远打不开放大视图。
            role: 'button',
            tabIndex: 0,
            'aria-label': '放大查看 ' + props.lang + ' 图表',
            onClick: function () { setOpen(true) },
            onKeyDown: function (event) {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                setOpen(true)
              }
            },
          },
            h('div', { ref: measureRef, style: { display: 'inline-block', maxWidth: '100%' } },
              props.figure({ inLightbox: false }),
            ),
          )

      return h('div', { 'data-nebula-fence': props.lang, style: { margin: '8px 0' } },
        bar,
        body,
        open
          ? h(Portal, null, h(Lightbox, {
              lang: props.lang, code: props.code,
              figure: props.figure, download: props.download,
              measureRef: measureRef,
              onClose: function () { setOpen(false) },
            }))
          : null,
      )
    }

    return {
      mono: mono,
      ToolButton: ToolButton,
      Source: Source,
      Lightbox: Lightbox,
      Frame: Frame,
    }
  }

  // ---- 图形节点工厂 -------------------------------------------------------
  // 两种渲染结果的外形不同，各自带自己的白底与内边距：
  //   img：plantuml 的 PNG，不透明位图，直接铺白底
  //   svg：mermaid 的内联 SVG，本身透明，需要在容器上加白底与内边距
  // 放在共享层是因为"图长什么样"属于呈现，不属于取图逻辑。
  function createFigures(h) {
    function ImgFigure(props) {
      function figure(env) {
        return h('img', {
          src: props.src,
          alt: props.alt,
          draggable: false,
          style: env.inLightbox
            ? { display: 'block', background: '#fff', borderRadius: 4 }
            : { maxWidth: '100%', height: 'auto', display: 'block', background: '#fff', borderRadius: 4 },
        })
      }
      return figure
    }

    function SvgFigure(props) {
      function figure() {
        return h('div', {
          style: { background: '#fff', borderRadius: 4, padding: 8 },
          dangerouslySetInnerHTML: { __html: props.svg },
        })
      }
      return figure
    }

    return { ImgFigure: ImgFigure, SvgFigure: SvgFigure }
  }

  // 两个图表包各自内联一份本文件（不再有独立的共享库包），所以挂载必须幂等：
  // 页面里只保留第一份，后来的直接返回。
  // 不能简单覆盖——覆盖会让已经取过工厂的组件拿到另一份 React 绑定，
  // 表现为 hooks 报错或按钮点了没反应。
  if (global.__nebulaUi && global.__nebulaUi.version >= 1) return

  global.__nebulaUi = {
    version: 1,
    TOKENS: TOKENS,
    MIN_ZOOM: MIN_ZOOM,
    MAX_ZOOM: MAX_ZOOM,
    ZOOM_STEP: ZOOM_STEP,
    PREVIEW_MAX_HEIGHT: PREVIEW_MAX_HEIGHT,
    clampZoom: clampZoom,
    fitZoom: fitZoom,
    copyText: copyText,
    downloadHref: downloadHref,
    create: create,
    createFigures: createFigures,
  }
})(typeof window !== 'undefined' ? window : globalThis)
