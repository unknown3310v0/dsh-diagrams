#!/usr/bin/env bash
# 把 profile 里的旧包名同步到新包名。
#
# 背景：工作区已把包改名（dsh-nebula-* → dsh-diagrams / dsh-diagram-*）。
# profile 里的 link: 依赖和 bundles 条目还指向旧名，不同步的话重启 dsh 后
# 插件会加载不到（依赖解析失败），表现是图表全部退回源码显示。
#
# ~/.dsh 对本会话的沙箱是只读的，所以这一步必须由你在终端执行。
# 脚本是幂等的：重复运行不会产生重复条目。
set -euo pipefail

PROFILE="$HOME/.dsh/profiles/web"
PKG="$PROFILE/package.json"

[ -f "$PKG" ] || { echo "找不到 $PKG"; exit 1; }

STAMP=$(date +%Y%m%d-%H%M%S)
cp -p "$PKG" "$PKG.bak-rename-$STAMP"
echo "已备份：$PKG.bak-rename-$STAMP"

python3 - "$PKG" <<'PY'
import json, sys, collections

path = sys.argv[1]
with open(path, encoding='utf-8') as f:
    data = json.load(f, object_pairs_hook=collections.OrderedDict)

# 包名映射。
# 注意 dsh-nebula-ui 这一条：那个包**已经不存在了**（外壳内联进了两个功能包），
# 所以它是直接**删除**，不是改名。若把它改名成聚合包的 link，会指向 packages/bundle，
# 而聚合包只有 patch、没有 ui 代码，装上去等于什么都没加。
renames = {
    'dsh-nebula-mermaid':  'dsh-diagram-mermaid',
    'dsh-nebula-plantuml': 'dsh-diagram-plantuml',
}
removals = {'dsh-nebula-ui'}

deps = data.get('dependencies', {})
for old, new in renames.items():
    if old in deps:
        deps[new] = deps.pop(old)
        print(f'  dependencies: {old} -> {new}')
for old in removals:
    if old in deps:
        deps.pop(old)
        print(f'  dependencies: {old} 已移除（外壳已内联，该包不再存在）')
    # 新结构里也不应残留一个指向它的 dsh-diagrams 链接
    if old == 'dsh-nebula-ui' and 'dsh-diagrams' in deps:
        print('  dependencies: 发现 dsh-diagrams，保留（若这是聚合包链接则正确）')

bundles = data.get('dsh', {}).get('profile', {}).get('bundles')
if isinstance(bundles, list):
    changed = False
    for i, name in enumerate(bundles):
        if name in renames:
            bundles[i] = renames[name]
            print(f'  bundles: {name} -> {renames[name]}')
            changed = True
        elif name in removals:
            bundles[i] = None
            print(f'  bundles: {name} 已移除（外壳已内联）')
            changed = True
    if changed:
        bundles[:] = [b for b in bundles if b is not None]
    else:
        print('  bundles: 已是新状态，无改动')

with open(path, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
    f.write('\n')
PY

echo
echo "=== 校验：不应再有旧包名 ==="
# 只查"包名"形态（dsh-nebula-ui / -mermaid / -plantuml）。
# 注意不能裸查 dsh-nebula：link: 的**路径**里含工作区目录名 dsh-nebula-diagrams，
# 那是目录不是包名，裸查会误报。
if grep -nE 'dsh-nebula-(ui|mermaid|plantuml)' "$PKG"; then
  echo "!! 仍有旧包名残留，请检查" >&2
  exit 1
fi
echo "  无旧包名残留 ✓"

echo
echo "=== 新条目 ==="
grep -n 'dsh-diagram' "$PKG" || true

echo
echo "接下来在终端执行（注意 unset 代理，否则内网请求会走 http_proxy 超时）："
echo "  unset NODE_USE_ENV_PROXY"
echo "  export NEBULA_PLANTUML_URL=\"http://10.57.230.74:40310\""
echo "  dsh web"
