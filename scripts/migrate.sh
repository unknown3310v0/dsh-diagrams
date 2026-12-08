#!/usr/bin/env bash
# 把本工作区从沙箱内的 staging 位置迁到 ~/projects，并切好 profile 里的 link。
#
# 为什么需要这个脚本而不是我直接做：DSH 的沙箱只允许写会话工作区，
# ~/projects 与 ~/.dsh/profiles/web 都是只读的。所以最后一步必须你在终端里跑。
#
# 用法：
#   ./scripts/migrate.sh --dry-run    只打印将执行的操作
#   ./scripts/migrate.sh              真正执行
set -euo pipefail

# 在【任何函数定义之前】解析源目录。
# 本脚本会被 mv 自己所在的目录搬走：一旦目录移动，$0 的相对解析就失效。
# 所以读一次、存进变量，后面一律用这个值；同理 profile 路径也不写相对形式。
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DST="${NEBULA_DIAGRAMS_DEST:-$HOME/projects/dsh-nebula-diagrams}"
PROFILE="${DSH_PROFILE_DIR:-$HOME/.dsh/profiles/web}"
DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

if [[ ! -d "$SRC/packages" ]]; then
  echo "错误：解析出的源目录不像本仓库：$SRC" >&2
  echo "      请确认在 dsh-nebula-diagrams 目录下执行本脚本。" >&2
  exit 1
fi

run() {
  if [[ $DRY -eq 1 ]]; then
    echo "  [dry-run] $*"
  else
    echo "  $*"
    "$@"
  fi
}

echo "源目录 : $SRC"
echo "目标   : $DST"
echo "profile: $PROFILE"
echo

# ---- 0. 前置检查 ---------------------------------------------------------
if [[ ! -d "$PROFILE" ]]; then
  echo "错误：profile 目录不存在：$PROFILE" >&2
  exit 1
fi
if [[ -e "$DST" && "$SRC" != "$DST" ]]; then
  echo "错误：目标已存在：$DST" >&2
  echo "      先确认它是什么，或设置 NEBULA_DIAGRAMS_DEST 换个位置。" >&2
  exit 1
fi

# ---- 1. 备份 profile 的两个关键文件 --------------------------------------
STAMP="$(date +%Y%m%d-%H%M%S)"
echo "[1/4] 备份 profile 配置"
run cp "$PROFILE/package.json" "$PROFILE/package.json.bak-diagrams-$STAMP"
[[ -f "$PROFILE/cordis.patch.yml" ]] && \
  run cp "$PROFILE/cordis.patch.yml" "$PROFILE/cordis.patch.yml.bak-diagrams-$STAMP"

# ---- 2. 移动工作区 -------------------------------------------------------
echo
echo "[2/4] 迁移工作区"
if [[ "$SRC" == "$DST" ]]; then
  echo "  已在目标位置，跳过"
else
  run mkdir -p "$(dirname "$DST")"
  # 同一文件系统用 mv 是原子的；跨盘时 mv 会自动退化为复制+删除，仍然安全。
  run mv "$SRC" "$DST"
fi

# 旧位置（frontend/dsh-plugins/packages/*）里那两个包已由本工作区取代，
# 这里不删——留给你确认新版跑通后再手动清理，避免一次改动不可逆。
echo "  提示：旧的 frontend/dsh-plugins/packages/{plantuml,mermaid} 仍保留，"
echo "        确认新版正常后可自行删除。"

# 权限归一：沙箱写入的文件常是 600，读没问题但不可分享、也不好协作。
# 目录 755 / 普通文件 644 / 脚本 755，是仓库该有的样子。
# 放在第 2 步之后——此时 $DST 已存在且内容已就位。
if [[ $DRY -eq 0 && -d "$DST" ]]; then
  find "$DST" -type d -exec chmod 755 {} + 2>/dev/null || true
  find "$DST" -type f -name '*.sh' -exec chmod 755 {} + 2>/dev/null || true
  find "$DST" -type f ! -name '*.sh' -exec chmod 644 {} + 2>/dev/null || true
  echo "  已归一权限：目录 755 / 脚本 755 / 其余 644"
fi

# ---- 3. 改写 profile 里的 link 指向 --------------------------------------
echo
echo "[3/4] 更新 profile 的依赖指向"
if [[ $DRY -eq 1 ]]; then
  echo "  [dry-run] 用 node 改写 $PROFILE/package.json 中 dsh-nebula-* 的 link 路径"
else
  node - "$PROFILE/package.json" "$DST" <<'NODE'
const [pkgPath, dst] = process.argv.slice(2)
const fs = require('node:fs')
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
const deps = pkg.dependencies || {}
const want = {
  'dsh-nebula-mermaid': `link:${dst}/packages/mermaid`,
  'dsh-nebula-plantuml': `link:${dst}/packages/plantuml`,
  // ui 是被依赖包，不是独立 bundle：以 link 形式暴露，供两个包在本地解析。
  'dsh-nebula-ui': `link:${dst}/packages/ui`,
}
let changed = 0
for (const [name, spec] of Object.entries(want)) {
  if (deps[name] !== spec) { deps[name] = spec; changed++ }
}
pkg.dependencies = deps
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
console.log(`  更新了 ${changed} 条依赖指向`)
NODE
fi

# ---- 4. 重装依赖 ---------------------------------------------------------
echo
echo "[4/4] 重装 profile 依赖"
echo "  接下来需要重新解析 link。请在 profile 目录执行："
echo
echo "    cd $PROFILE && dsh plugin --profile web add dsh-nebula-mermaid dsh-nebula-plantuml"
echo
echo "  或直接让 dsh 重装：重启 dsh web 时它会检测 package.json 变化。"
echo
echo "完成后按 DEV.md 的 5 条验收清单点一遍。"
[[ $DRY -eq 1 ]] && echo && echo "（这是 dry-run，未做任何改动）"
