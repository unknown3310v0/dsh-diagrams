#!/usr/bin/env node
// 发布后校验：确认 registry 上真的有这一版，且与本地打包的那份逐字节相同。
//
// 为什么需要它（两条都是真踩过的坑）：
//
// 1) publish 命令返回 0 不代表发布成功。npm 的 staged publishing 会先把版本收进
//    暂存队列，registry 上一时看不到；也可能有索引延迟。所以必须**轮询 registry**，
//    而不是相信命令的退出码。
//
// 2) 必须**按版本号**校验，不能看 dist-tags.latest。新版本生效前 latest 还指向旧版，
//    按 latest 去下载再比对，必然拿错包、误报失败（dsh-share-html 踩过这个）。
//
// 用法：node scripts/verify-registry.mjs [--registry=URL] [package-dir...]
//   不给 package-dir 时校验全部三个包。

import { readFileSync, readdirSync, mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

const args = process.argv.slice(2)
const registryArg = args.find((a) => a.startsWith('--registry='))
const REGISTRY = registryArg ? registryArg.split('=')[1] : 'https://registry.npmjs.org'
const only = args.filter((a) => !a.startsWith('--'))

const dirs = only.length
  ? only
  : ['packages/mermaid', 'packages/plantuml', 'packages/bundle']

const MAX_TRIES = 36      // 36 × 5s = 3 分钟
const INTERVAL_MS = 5000

let failures = 0
function ok(m) { console.log('  \x1b[32m✓\x1b[0m ' + m) }
function bad(m) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + m) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchMeta(name) {
  const res = await fetch(`${REGISTRY}/${name}`, {
    headers: { Accept: 'application/json' },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`registry 返回 ${res.status}`)
  return res.json()
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

// 递归列出目录下所有文件的相对路径（排除常见噪音）。
function walk(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    const st = statSync(abs)
    if (st.isDirectory()) walk(abs, base, out)
    else out.push(relative(base, abs))
  }
  return out.sort()
}

// 比较两个解开的包目录，返回差异描述（空数组 = 内容一致）。
//
// 两处刻意放宽，都是为了不误报：
//   · 不看 mtime —— tarball 里的时间戳每次打包都不同。
//   · package.json 按**解析后的 JSON** 比，不按字节比 —— pnpm publish 会把
//     package.json 重写一遍（实测唯一差别是结尾少了换行符），逐字节比必然报差异。
//     实测确认过：内容完全相等，只是末尾换行有无。
function diffTree(a, b) {
  const fa = walk(a), fb = walk(b)
  const diffs = []
  const setB = new Set(fb)
  for (const f of fa) {
    if (!setB.has(f)) diffs.push(`只有本地有：${f}`)
    else if (f === 'package.json') {
      // 包根的 package.json 按 JSON 内容比，忽略结尾换行之类的格式差异。
      //
      // 但**dependencies 必须归一化后再比**：发布时 pnpm 会把 workspace:*
      // 替换成具体版本号，本地源码里仍然是 workspace:*，两边天然不同。
      // 这个替换是必需的（也正是下面单独断言的东西），不算"内容不一致"。
      try {
        const norm = (p) => {
          const j = JSON.parse(readFileSync(p, 'utf8'))
          const deps = {}
          // 两边的依赖值都要抹平：
          //   本地源码是 "workspace:*"，远端是 "0.2.2"（发布时被替换）。
          //   只处理一边的话两边仍然不等，照样误报。
          for (const [k, v] of Object.entries(j.dependencies || {})) {
            deps[k] = '<resolved>'
          }
          if (j.dependencies) j.dependencies = deps
          return JSON.stringify(j)
        }
        const ja = norm(join(a, f))
        const jb = norm(join(b, f))
        if (ja !== jb) diffs.push('package.json 字段不同（已排除 workspace 版本替换）')
      } catch (e) {
        diffs.push(`package.json 解析失败：${e.message}`)
      }
    } else {
      const ha = sha256(readFileSync(join(a, f)))
      const hb = sha256(readFileSync(join(b, f)))
      if (ha !== hb) diffs.push(`内容不同：${f}`)
    }
  }
  const setA = new Set(fa)
  for (const f of fb) if (!setA.has(f)) diffs.push(`只有远端有：${f}`)
  return diffs
}

for (const dir of dirs) {
  const abs = join(root, dir)
  const pkg = JSON.parse(readFileSync(join(abs, 'package.json'), 'utf8'))
  const { name, version } = pkg
  console.log(`\n[${name}@${version}]`)

  // 1) 轮询到版本出现在 registry 上
  let meta = null
  let visible = false
  for (let i = 0; i < MAX_TRIES; i++) {
    try {
      meta = await fetchMeta(name)
    } catch (e) {
      if (i === MAX_TRIES - 1) bad(`查询 registry 失败：${e.message}`)
      await sleep(INTERVAL_MS)
      continue
    }
    if (meta && meta.versions && meta.versions[version]) { visible = true; break }
    if (i === 0) console.log(`    等待 ${version} 出现在 registry（最多 ${MAX_TRIES * INTERVAL_MS / 1000}s）`)
    await sleep(INTERVAL_MS)
  }

  if (!visible) {
    bad(`registry 上查不到 ${version}——不要当发布成功`)
    console.log('       若 npm 提示「Cannot publish over previously staged version」，')
    console.log('       说明该版本进了暂存队列，需到 npmjs 的 Staged Packages 页批准（要 2FA）。')
    console.log('       被暂存的版本不能重新发，只能批准或拒绝。')
    continue
  }
  ok(`registry 上有 ${version}`)

  const entry = meta.versions[version]
  console.log(`    dist-tags.latest = ${meta['dist-tags']?.latest}`)
  console.log(`    tarball          = ${entry.dist.tarball}`)

  // latest 是否指向本版（不致命，新版本生效前会有短暂滞后；但要让人看见）
  if (meta['dist-tags']?.latest === version) ok('dist-tags.latest 指向本版')
  else console.log(`    \x1b[33m!\\x1b[0m dist-tags.latest 仍是 ${meta['dist-tags']?.latest}`)

  // 2) 本地打包，下载远端 tarball，比对内容
  const work = mkdtempSync(join(tmpdir(), 'nebula-verify-'))
  try {
    // 缓存目录必须**先建好**：CI 是干净环境，.packcheck/cache 不存在，
    // 直接把它指给 npm 会导致 npm pack 写缓存失败——本地有该目录所以测不出来，
    // 表现为"本地全绿、CI 红"。用临时目录更稳，也不污染仓库。
    const packCache = join(work, 'npm-cache')
    mkdirSync(packCache, { recursive: true })
    execFileSync('npm', ['pack', '--pack-destination', work], {
      cwd: abs,
      stdio: 'pipe',
      env: { ...process.env, npm_config_cache: packCache },
    })
    const localTgz = readdirSync(work).find((f) => f.endsWith('.tgz'))
    if (!localTgz) { bad('本地 npm pack 没有产出 tarball'); continue }

    const localBuf = readFileSync(join(work, localTgz))
    const remoteRes = await fetch(entry.dist.tarball)
    if (!remoteRes.ok) { bad(`下载远端 tarball 失败：${remoteRes.status}`); continue }
    const remoteBuf = Buffer.from(await remoteRes.arrayBuffer())

    // 注意：**不比对 tarball 的 sha256**。
    // `npm pack` 每次都会重新生成 gzip 头与文件时间戳，即使内容完全相同，
    // 两次打包的 sha256 也不会一样（实测差过一次，白查半天）。
    // 真正要比的是 registry 自己记录的完整性哈希——那是发布时算的，能反映上传真伪。
    const remoteSha = createHash('sha512').update(remoteBuf).digest('base64')
    if (remoteSha === entry.dist.integrity.replace(/^sha512-/, '')) {
      ok('下载的 tarball 与 registry 记录的 integrity 一致')
    } else {
      bad('下载的 tarball 与 registry 记录的 integrity 不符（可能被篡改或传输损坏）')
    }

    // 本地与远端的**内容**比对：解开各自 tarball，逐个文件比 sha256。
    const localDir = join(work, 'local'), remoteDir = join(work, 'remote')
    mkdirSync(localDir, { recursive: true }); mkdirSync(remoteDir, { recursive: true })
    execFileSync('tar', ['-xzf', join(work, localTgz), '-C', localDir])
    writeFileSync(join(work, 'remote.tgz'), remoteBuf)
    execFileSync('tar', ['-xzf', join(work, 'remote.tgz'), '-C', remoteDir])

    const diff = diffTree(join(localDir, 'package'), join(remoteDir, 'package'))
    if (diff.length === 0) ok('发布内容与本地源码打包结果一致（逐文件）')
    else {
      bad('发布内容与本地不一致：')
      for (const d of diff.slice(0, 5)) console.log('       ' + d)
    }

    // 3) 聚合包的关键校验：**看远端产物**里的依赖，而不是本地源码。
    // 本地源码里本来就写着 workspace:*（开发和 link 要用），问它有没有替换毫无意义。
    const remotePkg = JSON.parse(readFileSync(join(remoteDir, 'package', 'package.json'), 'utf8'))
    const leftover = Object.entries(remotePkg.dependencies || {})
      .filter(([, v]) => String(v).startsWith('workspace:'))
    if (leftover.length === 0) ok('发布产物里没有残留 workspace: 协议')
    else bad(`发布产物仍含 workspace: 协议：${leftover.map(([k]) => k).join(', ')}`)
  } catch (e) {
    bad(`校验过程出错：${String(e.stderr || e.message).split('\n')[0]}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

console.log(failures === 0
  ? '\n\x1b[32mregistry 校验通过\x1b[0m\n'
  : `\n\x1b[31m${failures} 项失败\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
