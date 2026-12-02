# Lock Animation Lagless

让 GNOME Shell 的锁屏 / 解锁动画在装了很多扩展时依然流畅。

GNOME 在每次锁屏、解锁的**开头**就发出 session-mode 变化信号，凡是监听它的扩展
（dock 整拆重建、模糊效果重载、面板重排）都在这一个窗口里干活，动画于是掉帧。
本扩展把这段重活扣住，按你选的时机再放行。

## 解决什么问题

原生时序：

```
触发锁屏 → 扩展重载 → 锁屏动画开始 → 锁屏动画结束 → 通知系统锁定
```

重载夹在「触发」和「动画」之间。扩展越多，这一坨越重，滑动锁屏时的卡顿越明显。
把重载挪到动画之后，动画就能拿到完整的合成器帧预算。

## 工作原理

**拦截点。** `enable()` 期间接管三个入口，`disable()` 时逐一还原：

| 对象 | 处理 |
| --- | --- |
| `screenShield.lock / activate / deactivate` | 记录动画开始，启动放行计时 |
| `sessionMode.emit` | 拦下动画期间的 `updated` 信号 |
| `extensionManager._updateStates` | 拦下动画期间的状态机更新 |

被拦下的更新不会丢，会记成 pending，放行时按「先 mode 再状态机」的顺序补发，
保证扩展拿到的是新 mode。

**放行时机。** 三选一，见下方设置项。另有 2.5 秒兜底定时器，即使期望的信号
始终不来，也会强制放行，不会把系统永久冻在拦截状态。

**层级。** 锁屏层（`screenShieldGroup`）默认位于部分晚加载扩展的 actor 之下，
盖不住 dock。本扩展把它提到 `uiGroup` 最顶层，于是锁屏真能遮住 dock；
可选再把 `panelBox` 提到锁屏层之上，锁屏时保留状态栏。

## 安装

待审核通过后可从 extensions.gnome.org 一键安装。也可以直接从仓库安装当前版本：

```bash
git clone https://github.com/TongWei-TV/Lock-Animation-Lagless.git
cd Lock-Animation-Lagless
gnome-extensions pack --force
gnome-extensions install --force lock-animation-lagless@tongwei-tv.github.com.shell-extension.zip
# 注销重新登录（Wayland 下无法只重启 Shell）
gnome-extensions enable lock-animation-lagless@tongwei-tv.github.com
```

## 设置项

| key | 默认 | 作用 |
| --- | --- | --- |
| `allow-reload` | `true` | 是否放行扩展重载；关闭则整个动画期间都不放行 |
| `release-mode` | `delay` | 放行时机：`delay` / `on-complete` / `active-changed` |
| `release-delay` | `100` | `delay` 模式的延迟毫秒数，范围 0–2000 |
| `show-panel-on-lock` | `true` | 锁屏时是否把状态栏提到锁屏层之上 |

三种放行时机：

- `delay` —— 锁屏滑动动画开始后延迟指定毫秒放行，覆盖动画主体
- `on-complete` —— 锁屏面板滑动动画 `onComplete` 之后放行（锁屏用 `lock-screen-shown`，
  解锁没有独立信号，其 `active-changed` 本就在最终 ease 的 `onComplete` 上）
- `active-changed` —— 锁屏完全显示、系统收到锁定信号之后放行

设置改动即时生效，不必重启扩展。

## 兼容性与已知限制

- 目标 GNOME Shell 45–48；日常在 48.7 / Wayland 上验证，X11 未单独测试
- 与 dock 类扩展（dash-to-dock）、模糊类扩展（Blur my Shell）共存正常
- 把锁屏层提到最顶层后，锁屏状态下 `modalDialogGroup`（polkit 授权、关机确认）
  会被压在下面，可能出现「看不见对话框」的情况
- 走的是 `screenShield` / `sessionMode` / `extensionManager` 的内部接口，属于
  Shell 私有 API，升级 Shell 版本后需要复测

## 打包与发布

`gnome-extensions pack` 会带上 `metadata.json`、`extension.js`、`prefs.js` 和
`schemas/`，并自动跳过 `gschemas.compiled` —— 这正是 extensions.gnome.org 要的包：

```bash
gnome-extensions pack --force
```

本地安装需要编译好的 schema，提交包不需要（GNOME 45+ 由站点在服务端编译）：

```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/lock-animation-lagless@tongwei-tv.github.com/schemas
```

## English Description

以下英文同时用作 `metadata.json` 的 `description` 与 extensions.gnome.org 上传页的描述，两处保持一致：

Keeps the lock-screen and unlock animation smooth when many extensions are installed.

GNOME signalises the session-mode change at the very start of every lock and unlock transition, so anything that listens for it — docks being torn down and rebuilt, blur effects reloading, panels rearranging — does that work inside the animation window. That is where the stutter comes from: the more extensions you run, the more weight lands on the frames of the slide animation.

This extension holds that work back for the length of the transition and releases it at the moment you choose: a fixed delay after the animation starts, when the sliding animation completes, or once the system has actually reported itself locked. Held-back updates are never dropped — they are replayed in order, mode first and then the extension state machine, so every extension still sees the new session mode.

It also raises the lock screen above third-party actors, which is what makes it genuinely cover a dock placed there by a late-loading extension, and can optionally keep the top bar visible while locked.

Features:
- Smooth lock and unlock animations on systems with many extensions
- Three release strategies, adjustable without restarting the shell
- Configurable release delay in milliseconds
- Lock screen stays on top of docks and other third-party actors
- Optional top bar visibility while locked
- 2.5 second failsafe so the system can never stay in a held state

## 许可证

GPL-2.0-or-later，见 [COPYING](./COPYING)。每个 js 文件头部都带 SPDX 标识。
