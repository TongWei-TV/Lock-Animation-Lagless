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

在 [extensions.gnome.org](https://extensions.gnome.org/) 搜索 Lock Animation Lagless，
点开关即可。也可以从发布页下载 zip 手动安装（EGO 下载包名带版本号，按实际文件名替换）：

```bash
gnome-extensions install --force ./*.shell-extension.zip
# 注销重新登录（Wayland 下无法只重启 Shell）
gnome-extensions enable lock-animation-lagless@tongwei-tv.github.com
```

装完的目录里应当有 `schemas/gschemas.compiled`：包里不含这个文件，它由
`gnome-extensions install` 解包时由 xml 就地编译生成，扩展和设置界面都靠它读设置。
若设置界面打不开或设置不生效，检查这个文件是否存在、是否比 xml 新：

```bash
ls -l ~/.local/share/gnome-shell/extensions/lock-animation-lagless@tongwei-tv.github.com/schemas/
```

## 设置项

![设置界面](screenshots/preferences.png)

| key | 默认 | 作用 |
| --- | --- | --- |
| `allow-reload` | `true` | 是否放行扩展重载；关闭则整个动画期间都不放行 |
| `release-mode` | `active-changed` | 放行时机：`delay` / `on-complete` / `active-changed` |
| `release-delay` | `100` | `delay` 模式的延迟毫秒数，范围 0–2000 |
| `show-panel-on-lock` | `true` | 锁屏时是否把状态栏提到锁屏层之上 |

三种放行时机：

- `delay` —— 锁屏滑动动画开始后延迟指定毫秒放行，覆盖动画主体
- `on-complete` —— 锁屏面板滑动动画 `onComplete` 之后放行（锁屏用 `lock-screen-shown`，
  解锁没有独立信号，其 `active-changed` 本就在最终 ease 的 `onComplete` 上）
- `active-changed` —— 锁屏完全显示、系统收到锁定信号之后放行

设置改动即时生效，不必重启扩展。

## 调优建议

**追求最高流畅度：把设置项全部关闭。** `allow-reload` 关闭后，锁屏 / 解锁期间
所有扩展重载都被吞掉，动画能拿到最完整的帧预算，这是流畅度最高的配置。

代价是其他扩展收不到锁屏 / 解锁的重载通知，会停留在锁屏前的状态。多数扩展对此
无感，但依赖该通知切换自身状态的扩展可能出现显示或行为异常——需要自行权衡。

**使用默认设置：对其他扩展影响最小。** 默认 `allow-reload` 开启、`release-mode`
为 `active-changed`：重载照常发生，只是被推迟到锁屏完全显示、系统确认锁定之后，
每个扩展最终都能拿到新的会话状态，差别仅仅是晚了一点。

`show-panel-on-lock` 只决定状态栏是否被锁屏盖住，与流畅度和其他扩展的行为无关，
可以纯粹按视觉偏好设置。

## 兼容性与已知限制

- 目标 GNOME Shell 45–48；日常在 48.7 / Wayland 上验证，X11 未单独测试
- 与 dock 类扩展（dash-to-dock）、模糊类扩展（Blur my Shell）共存正常
- 把锁屏层提到最顶层后，锁屏状态下 `modalDialogGroup`（polkit 授权、关机确认）
  会被压在下面，可能出现「看不见对话框」的情况
- 走的是 `screenShield` / `sessionMode` / `extensionManager` 的内部接口，属于
  Shell 私有 API，升级 Shell 版本后需要复测

## 许可证

GPL-2.0-or-later，见 [COPYING](./COPYING)。每个 js 文件头部都带 SPDX 标识。
