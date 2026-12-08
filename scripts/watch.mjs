#!/usr/bin/env node
// 开发监视：改文件即跑自检，把"改完没坏"变成被动发生的事。
//
// 它不负责把代码推进浏览器——那是 dsh-client-hmr 的事。
// 本脚本只做一件事：每次保存后跑 check + 测试，红了立刻在终端喊你。
import { watch } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const noCheck = process.argv.includes('--no-check')

let running = false
let queued = false
let timer = null

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: root, stdio: 'inherit' })
    child.on('close', (code) => resolve(code === 0))
  })
}

async function pipeline() {
  if (running) { queued = true; return }
  running = true
  const started = Date.now()
  const steps = [['node', ['scripts/check.mjs']], ['node', ['test/parity.mjs']], ['node', ['test/host.mjs']]]
  if (noCheck) steps.shift()

  let allOk = true
  for (const [cmd, args] of steps) {
    const ok = await run(cmd, args)
    if (!ok) { allOk = false; break }
  }
  const ms = Date.now() - started
  console.log(allOk
    ? `\n\x1b[32m✓ ${ms}ms 全绿\x1b[0m  监听中，改代码即重跑…\n`
    : `\n\x1b[31m✗ ${ms}ms 有失败项，修好再保存\x1b[0m\n`)
  running = false
  if (queued) { queued = false; pipeline() }
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(pipeline, 150)
}

const targets = ['packages']
for (const dir of targets) {
  watch(join(root, dir), { recursive: true }, (_event, filename) => {
    if (!filename || !/\.(js|mjs|json|yml)$/.test(filename)) return
    if (/node_modules/.test(filename)) return
    schedule()
  })
}

console.log('\x1b[36mdsh-diagram-workspace\x1b[0m 监听 packages/ 下的 js / json / yml')
console.log('改动会立即触发自检；浏览器半的更新由 dsh-client-hmr 负责，')
console.log('前提是 dsh web 开着且 profile 里本插件用 link: 安装。\n')
pipeline()
