#!/usr/bin/env node
// 打包预演：确认每个包发布出去是完整可用的。
// 不做发布，只回答一个问题——"npm pack 出来的东西，装上能跑吗？"
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkgs = ['bundle', 'mermaid', 'plantuml']

let failures = 0
function ok(m) { console.log('  \x1b[32m✓\x1b[0m ' + m) }
function bad(m) { failures++; console.log('  \x1b[31m✗\x1b[0m ' + m) }

const cacheDir = mkdtempSync(join(tmpdir(), 'nebula-pack-'))

for (const p of pkgs) {
  console.log(`\n[${p}]`)
  const dir = join(root, 'packages', p)
  let out
  try {
    out = execFileSync('npm', ['pack', '--dry-run', '--json', '--loglevel=error'], {
      cwd: dir,
      env: { ...process.env, npm_config_cache: cacheDir },
      encoding: 'utf8',
    })
  } catch (e) {
    bad(`npm pack 失败：${String(e.stderr || e.message).split('\n')[0]}`)
    continue
  }
  const meta = JSON.parse(out)[0]
  const paths = meta.files.map((f) => f.path)
  console.log(`  ${meta.files.length} 个文件，${meta.size} 字节（解包 ${meta.unpackedSize}）`)
  for (const f of paths) console.log('    · ' + f)

  // 1. 声明过的入口必须真的在包里，否则装上去 import 直接失败。
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const required = new Set()
  for (const [key, val] of Object.entries(pkg.exports || {})) {
    if (key === './package.json' || key.includes('*')) continue
    const target = (typeof val === 'string' ? val : val.default || val.import || val.require)
    if (target) required.add(target.replace(/^\.\//, ''))
  }
  for (const r of required) {
    if (paths.includes(r)) ok(`入口 ${r} 在包内`)
    else bad(`入口 ${r} 声明了但不在包内`)
  }

  // 2. 不该进包的东西：源码、测试、node_modules、.bak、锁文件、.npmrc。
  //    尤其是 package-lock.json / node_modules：它们会带出内网 registry 地址，
  //    或者让用户拿到一份与 registry 版本不一致的副本。
  for (const p2 of paths) {
    if (
      /(^|\/)(src|test|node_modules)\//.test(p2) ||
      /\.bak/.test(p2) ||
      /(^|\/)\.?package-lock\.json$/.test(p2) ||
      /(^|\/)\.npmrc$/.test(p2) ||
      /\.tgz$/.test(p2)
    ) {
      bad(`不该发布的文件进了包：${p2}`)
    }
  }

  // 3. 插件包必须带 cordis.patch.yml，否则装上去不会挂载。
  // bundle 是聚合包：它**只有** patch，没有 client.js——功能都在两个子包里。
  if (paths.includes('cordis.patch.yml')) ok('含 cordis.patch.yml')
  else bad('缺少 cordis.patch.yml，安装后不会挂载')

  if (p === 'bundle') {
    // 聚合包不该带客户端代码：带了说明功能逻辑漏到了聚合层，
    // 会导致「装聚合包」和「装子包」行为不一致。
    if (!paths.includes('lib/client.js')) ok('聚合包不含 client.js（功能都在子包）')
    else bad('聚合包不应带 lib/client.js')
  } else {
    if (paths.includes('lib/client.js')) ok('含浏览器半 lib/client.js')
    else bad('缺少 lib/client.js')
    // 外壳现在内联在各包内，漏发这个文件会让图显示不出来。
    if (paths.includes('lib/shell.js')) ok('含共享外壳 lib/shell.js')
    else bad('缺少 lib/shell.js，图表将无法渲染（外壳未内联）')
  }

  // 4. 依赖里的 workspace:* 必须能在发布时被替换成真实版本号。
  // 源 package.json 里保留 workspace:* 是正常的（本地开发要靠它做 link），
  // 真正要验的是"发布产物里没有它"。--dry-run 吐的是源文件、看不出替换结果，
  // 所以这里直接跑一次真正的 pnpm pack，解开 tarball 读里面的 package.json。
  // 缺了替换，用户 npm install 会直接报 "Unsupported URL Type workspace:"。
  const depValues = Object.values(pkg.dependencies || {})
  const usesWorkspaceProtocol = depValues.some((v) => typeof v === 'string' && v.startsWith('workspace:'))
  if (!usesWorkspaceProtocol) {
    ok('dependencies 无 workspace: 协议')
  } else if (!existsSync(join(root, 'pnpm-workspace.yaml'))) {
    bad(
      'dependencies 含 workspace: 协议，但缺少 pnpm-workspace.yaml。' +
      'pnpm 不会替换，发上 registry 后用户 npm install 会失败',
    )
  } else {
    // 真跑一遍 pnpm pack 并检查产物。store 与缓存都指到临时目录，
    // 避免写到只读的全局 store 上直接失败。
    //
    // 注意：pnpm 跑不起来（如本机 corepack 缓存损坏、离线）时**跳过这一项**，
    // 不判失败——那是环境问题不是包的错。CI 里 pnpm 一定可用，会真正执行。
    const outDir = mkdtempSync(join(tmpdir(), 'nebula-tgz-'))
    try {
      execFileSync('pnpm', ['pack', '--pack-destination', outDir], {
        cwd: dir,
        stdio: 'pipe',
        env: {
          ...process.env,
          npm_config_cache: cacheDir,
          npm_config_store_dir: join(cacheDir, 'store'),
        },
      })
      const tgz = readdirSync(outDir).find((f) => f.endsWith('.tgz'))
      if (!tgz) {
        bad('pnpm pack 没有产出 tarball')
      } else {
        const packed = JSON.parse(execFileSync('tar', ['-xzOf', join(outDir, tgz), 'package/package.json'], { encoding: 'utf8' }))
        const leftover = Object.entries(packed.dependencies || {}).filter(([, v]) => String(v).startsWith('workspace:'))
        if (leftover.length === 0) ok('发布产物里的 workspace: 已被替换成真实版本号')
        else bad(`发布产物仍含 ${leftover.map(([k]) => k).join(', ')} 的 workspace: 协议`)
      }
    } catch (e) {
      const msg = String(e.stderr || e.message || '')
      // 区分"环境跑不起来"和"包有问题"：
      //   EROFS / corepack / 无法下载 → 本机问题，跳过后由 CI 兜底验证
      //   其它 → 真的是包的问题，要报红
      const envIssue = /EROFS|corepack|Could not download|ENOTFOUND|ECONNREFUSED|spawn pnpm ENOENT/i.test(msg)
      if (envIssue) {
        console.log('  \x1b[33m~\x1b[0m 跳过 workspace 替换验证：本机 pnpm 不可用（CI 会真正执行）')
      } else {
        bad(`pnpm pack 失败，无法验证替换：${msg.split('\n')[0]}`)
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }
}

rmSync(cacheDir, { recursive: true, force: true })
console.log(failures === 0 ? '\n\x1b[32m打包预演通过\x1b[0m\n' : `\n\x1b[31m${failures} 项失败\x1b[0m\n`)
process.exit(failures === 0 ? 0 : 1)
