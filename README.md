# Codex Starry Skin

给 Codex 桌面端换一张透明背景的最小注入器。不改 `.app`、不改 `app.asar`、不碰 API Key 和模型配置，模型请求走的仍是官方客户端。

https://github.com/user-attachments/assets/e254f855-b78e-4da3-b450-a0cf96d8e49d

<p align="center"><sub>10 秒效果演示：Codex 主页 + Black Hole 5 动态背景</sub></p>

## 用法

日常直接双击 `Codex Starry.app` 即可：

- 点击会确保皮肤处于开启状态：Codex 没带调试端口时自动重启并注入；已经开着皮肤时只提示，不会重复启动。
- app 不提供“移除皮肤”动作。想回到无皮肤状态，退出 Codex 后用原版方式重新打开即可；也可以手动执行 `./stop.command` 清理注入器和皮肤。

结果会弹出系统通知。app 读取 `Contents/Resources/project-path.txt` 指向本目录，并调用 `launch.command`；检测到残留注入器时才会用 `stop.command` 清理。

也可以手动使用命令行：

```sh
./launch.command    # 需要时带调试端口重启 Codex，然后启动注入器守护进程
./stop.command      # 停止注入并移除皮肤（Codex 本身不退出）
```

首次运行如提示没有执行权限：

```sh
chmod +x launch.command stop.command bench.command
```

## 动态背景

`assets/motion.mp4`：10 秒无缝循环、2560×1440、24fps、H.264（实测硬解，`powerEfficient: true`）。

视频以 data URL（约 3.8 MB base64）随注入脚本一起送进页面，因为 Codex 的 CSP `media-src` 不允许 `http://127.0.0.1`。代价是每次注入多几百毫秒到几秒。

## 主题包

主题目录直接沿用 Wallpaper Engine 的约定：

```
themes/blossom/
  project.json    # {"type": "video", "file": "video.mp4", "preview": "preview.webp"}
  preview.webp    # 静态底图，兼作视频海报
  video.mp4       # 循环视频，也支持 .webm
```

也可以不写 `project.json`，用简化的 `background.*` + `motion.mp4`。引擎查找顺序：`project.json` 的 `preview`/`file` → `background.*`/`motion.*` → `assets/` 默认素材。

`type` 为 `video` 时按视频壁纸播放；为 `scene`/`web` 等非视频类型时只用 `preview` 静态图（Scene 的 `.pkg` 需要 Wallpaper Engine 自己的渲染器，无法通用）。

```sh
./stop.command && ./launch.command                        # 默认 themes/blossom + auto
CODEX_STARRY_THEME="$PWD/assets" ./launch.command         # 临时切回黑洞静态
CODEX_STARRY_MOTION=off ./launch.command                  # 强制静态
```

内置示例 `themes/blossom/`：来自 Wallpaper Engine 创意工坊“穿过屋顶的花树”的官网预览片（1920×1080、30fps、10.2 秒、H.264，2.2 MB）。原壁纸是 **Scene 类型**，这里的 `project.json` 标成 `video` 是为了让引擎直接播它的预览片，原始类型记在 `originalType` 里。

`--motion` 取值：

- `auto`（默认）：**插电时**窗口可见且有焦点就播视频；**电池供电时只显示静态图**；切到后台立即暂停；失焦超过 `--idle-pause` 暂停；系统开启“减弱动态效果”时保持静态。
- `video`：强制播放，解码失败自动退回 CSS 漂移。
- `drift`：不加载视频，用 60 秒缓慢缩放平移的静态图。
- `off`：只保留静态背景，最省电。

## 实测功耗

MacBook 电池供电（未插电），每组 40 秒，`--bench` 同时采集进程 CPU 和 `ioreg` 系统放电功率：

| 模式 | 进程 CPU 合计 | 系统放电功率 | 相对静态 |
| --- | --- | --- | --- |
| 无皮肤 | 74.5% | 5.07 W | — |
| 静态背景 | 70.8% | 4.66 W | 基线 |
| CSS 漂移（60fps） | 81.0% | 6.78 W | +2.1 W |
| 视频（1440p24） | 81.3% | 6.83 W | +2.2 W |

结论：

- 全屏动态背景本身约多耗 2 W，这台机器 idle 约 4.7 W，等于续航少三成左右；静态皮肤的开销可以忽略。
- 60fps CSS 漂移和 24fps 视频几乎一样贵；所以电池时 `auto` 直接省掉动效，插电时用观感更好的视频。
- 在意续航就 `--motion off`；或者让窗口保持失焦/最小化，守护逻辑会暂停视频。

CPU 绝对值偏高是因为测量时本对话正在运行；看模式之间的差值即可。

## 其他检查

```sh
node injector.mjs --probe              # 打印 DOM 锚点命中情况和视频状态
node injector.mjs --verify --shot /tmp/codex-starry.png
./bench.command 40                     # 复测四组功耗，约 4 分钟
```

`--probe` 不修改界面，Codex 升级后先用它确认选择器是否还命中。

## 文件

- `injector.mjs`：CDP 客户端、注入逻辑、动态背景运行时、功耗测量
- `selectors.json`：易变的 DOM 锚点，升级后优先改这里
- `assets/background.png`：静态底图
- `assets/motion.mp4`：10 秒动态循环
- `themes/blossom/`：示例主题包（静态图 + 循环视频）
- `launch.command` / `stop.command` / `bench.command`：启动、恢复、测量
- `logs/injector.log`：守护进程日志
- `logs/bench.log`：历次功耗数据

## 原理

带 `--remote-debugging-port=9341` 启动官方 Codex，通过 loopback CDP：

1. `Page.addScriptToEvaluateOnNewDocument` 注册首帧注入脚本
2. 在 `body` 末尾插入一个 `z-index:-1`、`pointer-events:none` 的固定背景层
3. 把 Codex 的 `.macos-window-backdrop` 及 `main` 的所有祖先设为透明，让背景层透出来
4. 面板默认保持 0.3 不透明度，可用 `--panel-alpha` 调整
5. 设置页不套皮肤：检测到设置页时，顶部条、左栏和背景层恢复原始不透明底色；回到主页/聊天页自动恢复透明

CDP 只绑定 `127.0.0.1`，但该端口没有鉴权；Codex 运行期间本机其他进程理论上可以连接，这是本方案的取舍。
