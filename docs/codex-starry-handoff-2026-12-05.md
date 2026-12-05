# Codex Starry — 开发交接文档

> 日期：2026-12-05
> 项目：`/Users/chenglintao/Project/personal-project/Codex-Skin`
> 用途：给下一个接手「Codex 透明星空皮肤注入器」开发的 agent / 未来的自己
> 本次会话范围：只做只读诊断，**没有改代码**。下面「待修」两条是已验证的结论。

---

## 1. 一句话现状

皮肤主体（星空壁纸 + 主区/左右面板半透明）已经能用，运行稳定；剩两个局部黑底没盖到：
**左栏收起后的悬浮层** 和 **项目页主区**。二者都已定位到具体 DOM 节点，修法明确。

---

## 2. 运行环境 / 事实

| 项 | 值 |
|---|---|
| 宿主 App | `/Applications/ChatGPT.app`（就是 Codex 桌面端） |
| Codex 版本 | `26.1123.101703` |
| Node | 系统 `v26.14.0`（`/opt/homebrew/bin/node`），fallback 用 App 内置 `cua_node` v24 |
| CDP 端口 | `127.0.0.1:9341` |
| 注入器 | `node injector.mjs --watch --port 9341 --motion off` |
| 背景图 | `assets/background.png`（1920×1080，约 2.3 MB，用户自选黑洞图，**不要删**） |
| 面板透明度 | `DEFAULT_PANEL_ALPHA = 0.3` |
| 启动器 | `Codex Starry.app`（自建包装，Dock 名称/图标可与原版不同，用户接受） |

**当前进程状态需要注意**：本次诊断时运行中的注入器 PID 31836 是 00:15 启动的，而 `injector.mjs` / `selectors.json` 在 00:19 被改过 ——
**磁盘代码 ≠ 运行代码**。任何"改了没生效"先怀疑这一点。

---

## 3. 架构（不要改 App 安装文件）

核心思路：不碰 `.app` / `app.asar`，用 Chromium 调试协议注入样式和背景层。

1. `launch.command` 用 `--remote-debugging-address=127.0.0.1 --remote-debugging-port=9341` 启动官方 App。
   - 若 Codex 已带端口在跑 → 只拉起注入器，不重启 App。
   - 若 App 未带端口在跑 → 先 `osascript quit`，再用带参启动（**这一步会重启 Codex，必须先征得用户同意**）。
   - 注入器已在运行时直接返回，所以**换代码要 `./stop.command && ./launch.command`**。
2. `injector.mjs`：
   - 自研零依赖 CDP 客户端（原生 `fetch` + `WebSocket`）。
   - 连上 `app://` 页面，`Page.addScriptToEvaluateOnNewDocument` 做首帧注入，`Runtime.evaluate` 做即时注入。
   - 断线/页面重载自动重连；`--watch` 常驻。
   - 注入内容：`#codex-starry-bg`（fixed, `z-index:-1`, `pointer-events:none`）+ `.starry-poster`（base64 PNG, `background-size:cover`），并把 `.macos-window-backdrop` 置透明。
3. `selectors.json`：所有易变 DOM 锚点集中在这里，Codex 升级优先改这个文件。
4. `applyPanels()`（`injector.mjs:311`）：运行时的"兜底"逻辑，处理 CSS 选择器表达不了的场景（祖先链、内联清理、右侧面板 CSS 变量）。
   触发点：`install()` + `MutationObserver`（documentElement, subtree, 约 600ms 节流）+ 5 秒 `setInterval`（`injector.mjs:539`）。
5. `stop.command`：杀注入器 + `--restore` 移除皮肤。
6. `cleanupLegacy()`：移除 Dream Skin 残留（`adoptedStyleSheets` 里含 `data-ds-part` / `--ds-theme` / `dreamskin` 的规则、`data-dream-skin` 属性等）。Dream Skin 已卸载，不再使用。

---

## 4. 已经验证通过的透明点位

| 目标 | 锚点 | 做法 |
|---|---|---|
| 主区 | `[data-app-shell-main-surface]` | 内联 `rgba(8,13,24,0.3) !important` |
| 主区祖先链 | 向上到 `html` | 非透明背景统一置 `transparent`（清掉 app shell 的 `oklab(... / 0.8)` 层） |
| 左侧栏（展开态） | `aside[data-app-shell-left-panel-appearance]` | `rgba(17,24,39,0.3)` |
| 右侧聊天面板 | `aside[data-app-shell-focus-area="right-panel"]` | 设变量 `--app-shell-panel-background: rgba(17,24,39,0.3)` |
| 右栏新标签/列表 | `[data-new-tab-scroll-root="true"]` | 透明 |
| 终端 | `[data-codex-terminal="true"]` | 透明（父面板 0.3 透出） |
| 文件树 | `[data-file-tree-virtualized="true"]` | 透明 |
| 文件预览外层 | `[data-app-shell-pane-content-viewport="true"]` | 从该节点向上找最近的不透明祖先并清透明（`injector.mjs:336` 附近） |
| 装饰层 | `div.bg-surface.absolute` | 透明 |

`selectors.json` 里已有 `sidebarFlyout`（`[data-slate-sidebar-content="true"]`）和 `surfaceBacking`（`[data-app-shell-surface-backing="true"]`）两组配置，
对应 CSS 在 `injector.mjs:200` / `:203`。**但下面的诊断说明 `sidebarFlyout` 的现有写法需要收紧作用域。**

---

## 5. 待修 #1：左栏收起后的悬浮层（peeking flyout）

**现象**：侧栏收起成 52px 图标条后，鼠标悬停图标 → 弹出的浮动面板是实心黑，不透星空；展开态侧栏却正常。

**证据（CDP 实测）**：
- 收起+悬浮时：`[data-slate-sidebar-content="true"]`，rect ≈ `[56,50,234,746]`，
  computed `background-color: color(srgb 0.180392 0.184314 0.25098)` → 即 `rgb(46,47,64)`，**不透明**。
- 展开态：同一个节点（rect `[52,46,238,754]`）computed 是 `rgba(0,0,0,0)`。

**结论**：不能无条件给它加 0.3 —— 展开态会变成 0.3 叠在 aside 的 0.3 上（≈0.51，比主区更暗）。

**建议**：用 Codex 自己的 peek 状态限定作用域：
```css
[data-slate-sidebar-peeking="true"] [data-slate-sidebar-content="true"] {
  background-color: rgba(17, 24, 39, 0.3) !important;
}
```
属性名来自节点上的 class `in-data-[slate-sidebar-peeking=true]:[contain:layout_paint]`；当前 docked 状态下 DOM 里查不到该属性，只在 hover 弹出时挂上。
（落地时把 `sidebarFlyout` 的 selector 从裸 `[data-slate-sidebar-content="true"]` 改成带 peeking 前缀的版本，或新增一组 `sidebarFlyoutPeek`。）

---

## 6. 待修 #2：项目页主区

**现象**：聊天页透明正常；点进「项目」列表页，整个主区变实心黑。

**证据（CDP 实测）**：
- 主区 `[data-app-shell-main-surface]` 本身已经是 `rgba(8,13,24,0.3)`（正常）。
- 但它内部有一层 `div`：
  - class：`flex h-full min-h-0 flex-col bg-surface text-default`
  - rect：`[52,46,1225,754]`（正好铺满主区）
  - computed `background-color: rgb(30,30,46)` —— **不透明，把 0.3 层完全盖住**
  - 没有 `data-*` 属性，只有 Tailwind 工具类。
- 聊天页不会渲染这一层，所以只有项目页黑。

**结论**：不要写死 `div.bg-surface`（Tailwind 类会被复用到卡片/弹层，容易误伤）。
**建议**：复用现成的「向上找最近不透明祖先」模式（`injector.mjs:336` 那段逻辑），锚点用项目页自己的 `data-*`：

```js
for (const node0 of document.querySelectorAll("[data-new-slate-layout=\"true\"]")) {
  let node = node0;
  while (node && node !== document.body) {
    if (isOpaqueColor(getComputedStyle(node).backgroundColor)) {
      node.style.setProperty("background-color", "transparent", "important");
      break;
    }
    node = node.parentElement;
  }
}
```
放在 `applyPanels()` 里、`paneViewport` 那段旁边。`[data-new-slate-layout="true"]` 在项目页存在（同时带 `data-app-shell-inline-page-header="true"`），
聊天页若也存在也不会误伤（向上找不到不透明层，会一直走到 main surface，而它是 0.3，不算 opaque）。

---

## 7. 可选观察 #3：0.65 渐变蒙版（先不动）

`[data-app-shell-page-surface="true"]`（0,0 全窗口）上有一层**纯背景图**渐变：

```
background-color: rgba(0,0,0,0)          ← 已被 applyPanels 清掉
background-image: linear-gradient(oklab(0.242864 0.007309 -0.0294613 / 0.65), 同样颜色)
```

它在海报层之上，相当于给整张壁纸压了 65% 深色（实际只透 35%）。
清掉 `background-image` 会明显更亮更通透，但会降低文字对比度。**用户当前表示"现在就很好"，所以别擅自动**，只在被要求"星星不够亮"时再提。

---

## 8. 硬约束（违反会惹用户）

1. **重启 Codex 必须先提醒并拿到同意**；只重启注入器不用问。
2. 不修改 Codex 安装文件 / `app.asar`，不做插件方案。
3. 不接受"每次手动跑命令"的日常用法（已用 `Codex Starry.app` 解决）。
4. 用户自选素材（`assets/background.png`）**不要擅自删**；曾误删 `~/Downloads/Codex-Dream-Skin-main`，已从废纸篓恢复。
5. 用户极度在意 macOS 续航 → 静态图优先，动态 WebP/视频解码要谨慎（当前 `--motion off`）。
6. 中文交流。

---

## 9. 调试手法（照抄即可）

### 9.1 CDP 内联求值

```bash
export EXPR='(() => { /* 你的表达式 */ })()'
node --input-type=module -e '
const list=await(await fetch("http://127.0.0.1:9341/json/list")).json();
const t=list.find(x=>x.type==="page"&&x.url.startsWith("app://"));
const ws=new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=1;const send=(m,p={})=>new Promise(res=>{const i=id++;const h=e=>{const x=JSON.parse(e.data);if(x.id===i){ws.removeEventListener("message",h);res(x)}};ws.addEventListener("message",h);ws.send(JSON.stringify({id:i,method:m,params:p}))});
const r=await send("Runtime.evaluate",{expression:process.env.EXPR,returnByValue:true,awaitPromise:true});
console.log(JSON.stringify(r.result?.result?.value??r,null,1));ws.close();'
```

常用表达式套路：
- 遍历 `body *`，按面积过滤，输出 `rect / backgroundColor / backgroundImage / zIndex / position / data-*`，找"不透明大块"。
- `document.elementFromPoint(x,y)` + 向上走祖先链，定位黑底来源。
- `.getBoundingClientRect()` 全 0 的重复节点很多（隐藏的历史栈），**务必按面积过滤**。

### 9.2 原生窗口截图（CDP 截图不可靠）

```bash
swift /tmp/winlist.swift        # 输出窗口号，如 107420
screencapture -x -o -l107420 /tmp/codex_now.png
```
然后用 `view_image` 看。`/tmp/winlist.swift` 可能已过期/不存在，重建时枚举 `CGWindowListCopyWindowInfo`，按 owner name = `ChatGPT` 取 `kCGWindowNumber`。

### 9.3 其它

- `node injector.mjs --probe --port 9341`：打印各锚点命中情况（`hasNode/hasStyle/covers/zIndex/pointerEvents`）。
- 日志：`logs/injector.log`，关键字 `injected into`。
- 改完先 `node --check injector.mjs`。

---

## 10. 已知风险 / 坑

- Codex 的 CSS Modules 类名是哈希（如 `macPane-G9W9ek`），**绝对不能依赖**；只用 `data-*`、语义标签、稳定 Tailwind 组合（兜底）。
- 每次 Codex 升级都可能新增"不透明大面板"，建议后续做一个通用兜底：**自动发现覆盖主区 ≥80% 的不透明、无背景图祖先并清掉**。
- `Codex Starry.app` 的 `AppIcon.icns` 之前 `iconutil` 报 Invalid Iconset，图标可能缺失、签名未完成（用户暂未抱怨）。
- 目录里的 `themes/`、`bench.command`、`.DS_Store` 来自并行的"动态视频背景"实验，**不是主线，别乱动**。
- `injector.mjs` 支持 `--theme` / `--motion`，但默认配置是 `--motion off` + `assets/background.png`。

---

## 11. 下一步 checklist

1. `./stop.command && ./launch.command`（只重启注入器，不重启 Codex）→ 确认新规则加载。
2. 把 `sidebarFlyout` 收紧为 peeking 作用域（见 §5），验证：收起 → 悬停，浮层透出星空且不比展开态更暗。
3. 在 `applyPanels()` 增加 `[data-new-slate-layout="true"]` 向上清透明逻辑（见 §6），验证：项目页、项目内会话页都不黑。
4. `node --check` + 原生截图复核：主区、左栏展开/收起悬浮、右栏聊天/终端/文件树/文件预览、项目页。
5. 视情况补 `AppIcon.icns` 并确认 `.app` 签名。

---

## 12. 建议技能（Suggested skills）

- `diagnosing-bugs` —— 下次出现"某面板又黑了"时，用它跑定位循环（CDP 抓 DOM → 找不透明祖先 → 最小修复）。
- `code-review` —— 改完 `injector.mjs` 后按仓库标准过一遍，重点看选择器稳定性和 `!important` 滥用。
- `codebase-design` —— 如果要把"散落的锚点 + applyPanels 兜底"重构成更深的模块（例如统一 PanelAdjuster），先用它定接口。
