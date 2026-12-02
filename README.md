# Lock Animation Lagless

GNOME Shell 扩展：让锁屏/解锁动画优先于扩展重载，避免动画期间掉帧。

原生时序为「触发锁屏 → 扩展重载 → 锁屏动画开始 → 锁屏动画结束 → 通知系统锁定」。
重载夹在触发与动画之间，`sessionMode` 的 `updated` 信号一到，监听它的扩展
（如 dash-to-dock 整拆重建 dock）会把重活压进动画窗口。本扩展在动画期间暂扣
该信号与 `extensionManager._updateStates()`，按配置的时机再放行。

## 安装

```bash
gnome-extensions install --force lock-animation-lagless@tongwei-tv.github.com.zip
# 注销重新登录（Wayland 下无法仅重启 Shell）
gnome-extensions enable lock-animation-lagless@tongwei-tv.github.com
```

## 升级到新 uuid

uuid 从 `lock-animation-priority@workbuddy` 改为 `lock-animation-lagless@tongwei-tv.github.com`，
schema id 同步改名，因此 dconf 路径也变了。先把旧设置搬过来，再卸载旧版本：

```bash
OLD=org.gnome.shell.extensions.lock-animation-priority
NEW=org.gnome.shell.extensions.lock-animation-lagless
export GSETTINGS_SCHEMA_DIR=~/.local/share/gnome-shell/extensions/lock-animation-lagless@tongwei-tv.github.com/schemas
gsettings set $NEW allow-reload      "$(gsettings get $OLD allow-reload)"
gsettings set $NEW release-mode      "$(gsettings get $OLD release-mode)"
gsettings set $NEW release-delay     "$(gsettings get $OLD release-delay)"
gsettings set $NEW show-panel-on-lock "$(gsettings get $OLD show-panel-on-lock)"

gnome-extensions disable lock-animation-priority@workbuddy
rm -rf ~/.local/share/gnome-shell/extensions/lock-animation-priority@workbuddy
dconf reset -f /org/gnome/shell/extensions/lock-animation-priority/
```

## 设置项

| key | 作用 |
| --- | --- |
| `allow-reload` | 是否放行扩展重载；关闭则全程吞掉 |
| `release-mode` | 放行时机：`delay` / `on-complete` / `active-changed` |
| `release-delay` | `delay` 模式的延迟毫秒数（0–2000） |
| `show-panel-on-lock` | 锁屏时是否把状态栏提到锁屏层之上 |

## 打包

提交到 extensions.gnome.org 的包用 `ego.sh` 裁（它会剔除 `.git`、`gschemas.compiled`、
测试脚本，并校验 schema id / 文件名）：

```bash
bash ~/.dsh/skills/gnome-ego-release/scripts/ego.sh all .
```

**`gschemas.compiled` 不进包** —— GNOME 45+ 由站点在服务端编译。本地安装才需要它：

```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/lock-animation-lagless@tongwei-tv.github.com/schemas
```

## 许可证

GPL-2.0-or-later，见 [COPYING](./COPYING)。每个 js 文件头部都带 SPDX 标识。
