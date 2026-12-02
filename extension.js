// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Lock Animation Lagless
 *
 * 锁屏动画优先，策略可配置：
 *   - 是否放行扩展重载（关闭则全程吞掉）
 *   - 放行时机：动画开始后延迟 / onComplete 后 / active-changed 后
 *   - 锁屏时是否显示状态栏
 *
 * GNOME Shell 48 时序（源码已核实）：
 *   activate() -> pushMode('unlock-dialog') -> emit('updated') -> ease() 动画
 *   -> lock-screen-shown (onComplete) -> fade -> active-changed
 *   deactivate() -> popMode() -> emit('updated') -> ease() -> active-changed
 *
 * 'updated' 一发出，dash-to-dock 就整拆重建 dock，extensionManager 把几十个
 * 扩展 disable/enable。这坨重活压在动画窗口里必然掉帧。
 *
 * 层级：screenShieldGroup 提到 uiGroup 最顶盖住 dock；可选把 panelBox
 * 再提到 shield 之上露出状态栏。
 */

import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// 兜底：防止 active-changed 未到时把系统永久冻在守护状态
const FALLBACK_TIMEOUT_MS = 2500;

export default class LockAnimationLaglessExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this._animating = false;
        this._unlocking = false;
        this._swallow = false;
        this._releaseMode = 'active-changed';
        this._releaseDelay = 100;
        this._pendingModeUpdate = false;
        this._pendingStateUpdate = false;
        this._releaseId = 0;
        this._fallbackId = 0;
        this._shownId = 0;
        this._activeChangedId = 0;
        this._panelSettingId = 0;

        const shield = Main.screenShield;
        const mode = Main.sessionMode;
        const manager = Main.extensionManager;
        const uiGroup = Main.layoutManager.uiGroup;
        const shieldGroup = Main.layoutManager.screenShieldGroup;
        const panelBox = Main.layoutManager.panelBox;

        // ---- 1. 层级：锁屏层盖住 dock，状态栏按设置决定是否露出 ----
        this._origShieldNextSibling = shieldGroup.get_next_sibling();
        this._origPanelNextSibling = panelBox ? panelBox.get_next_sibling() : null;
        uiGroup.set_child_above_sibling(shieldGroup, null);
        this._applyPanelLayer(this._settings.get_boolean('show-panel-on-lock'));

        this._panelSettingId = this._settings.connect(
            'changed::show-panel-on-lock',
            () => this._applyPanelLayer(this._settings.get_boolean('show-panel-on-lock'))
        );

        // ---- 2. 拦截扩展管理器状态机 ----
        this._origUpdateStates = manager._updateStates;
        manager._updateStates = (...args) => {
            if (this._animating) {
                if (!this._swallow)
                    this._pendingStateUpdate = true;
                return;
            }
            return this._origUpdateStates.apply(manager, args);
        };

        // ---- 3. 拦截 sessionMode.updated ----
        this._origModeEmit = mode.emit;
        mode.emit = (signal, ...args) => {
            if (this._animating && signal === 'updated') {
                if (!this._swallow)
                    this._pendingModeUpdate = true;
                return true;
            }
            return this._origModeEmit.call(mode, signal, ...args);
        };

        // ---- 4. 锁屏 / 解锁入口 ----
        this._origLock = shield.lock;
        shield.lock = (...args) => {
            this._beginGuard(false);
            const result = this._origLock.apply(shield, args);
            this._scheduleRelease();
            return result;
        };

        this._origActivate = shield.activate;
        shield.activate = (...args) => {
            this._beginGuard(false);
            const result = this._origActivate.apply(shield, args);
            this._scheduleRelease();
            return result;
        };

        this._origDeactivate = shield.deactivate;
        shield.deactivate = (...args) => {
            this._beginGuard(true);
            const result = this._origDeactivate.apply(shield, args);
            this._scheduleRelease();
            return result;
        };

        // ---- 5. 放行信号 ----
        // onComplete：锁屏有 lock-screen-shown；解锁没有独立信号，
        // 其 active-changed 本就在最终 ease 的 onComplete 上。
        this._shownId = shield.connect('lock-screen-shown', () => {
            if (this._animating && !this._unlocking &&
                !this._swallow && this._releaseMode === 'on-complete')
                this._finishGuard(true);
        });

        this._activeChangedId = shield.connect('active-changed', () => {
            if (!this._animating)
                return;
            // 锁屏期望 active=true，解锁期望 active=false
            if (shield.active === this._unlocking)
                return;
            if (this._swallow || this._releaseMode === 'active-changed' ||
                (this._unlocking && this._releaseMode === 'on-complete'))
                this._finishGuard(!this._swallow);
        });
    }

    // 状态栏层级：先还原到原始位置，再按设置决定是否提到 shield 之上
    _applyPanelLayer(show) {
        const uiGroup = Main.layoutManager.uiGroup;
        const panelBox = Main.layoutManager.panelBox;
        const shieldGroup = Main.layoutManager.screenShieldGroup;
        if (!panelBox || !this._origPanelNextSibling)
            return;
        if (this._origPanelNextSibling.get_parent() === uiGroup)
            uiGroup.set_child_below_sibling(panelBox, this._origPanelNextSibling);
        if (show)
            uiGroup.set_child_above_sibling(panelBox, shieldGroup);
    }

    _beginGuard(unlocking) {
        if (this._fallbackId)
            return; // 防止 lock() -> activate() 重入
        this._animating = true;
        this._unlocking = unlocking;
        this._pendingModeUpdate = false;
        this._pendingStateUpdate = false;

        // 每次锁屏读一次设置，改设置后无需重启扩展
        this._swallow = !this._settings.get_boolean('allow-reload');
        this._releaseMode = this._settings.get_string('release-mode');
        this._releaseDelay = this._settings.get_int('release-delay');

        this._fallbackId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            FALLBACK_TIMEOUT_MS,
            () => {
                this._fallbackId = 0;
                if (this._animating)
                    this._finishGuard(!this._swallow);
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    // delay 模式：函数返回后延迟指定毫秒放行
    _scheduleRelease() {
        if (this._swallow || this._releaseMode !== 'delay' || this._releaseId)
            return;
        this._releaseId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            this._releaseDelay,
            () => {
                this._releaseId = 0;
                if (this._animating)
                    this._finishGuard(true);
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    _finishGuard(flush) {
        if (this._releaseId) {
            GLib.source_remove(this._releaseId);
            this._releaseId = 0;
        }
        if (this._fallbackId) {
            GLib.source_remove(this._fallbackId);
            this._fallbackId = 0;
        }
        this._animating = false;
        this._unlocking = false;

        if (flush) {
            // 先让扩展响应新 mode（currentMode 已切换），再走状态机
            if (this._pendingModeUpdate) {
                this._pendingModeUpdate = false;
                Main.sessionMode.emit('updated');
            }
            if (this._pendingStateUpdate) {
                this._pendingStateUpdate = false;
                Main.extensionManager._updateStates();
            }
        }
        this._pendingModeUpdate = false;
        this._pendingStateUpdate = false;
    }

    disable() {
        if (this._releaseId) {
            GLib.source_remove(this._releaseId);
            this._releaseId = 0;
        }
        if (this._fallbackId) {
            GLib.source_remove(this._fallbackId);
            this._fallbackId = 0;
        }
        if (this._shownId) {
            Main.screenShield.disconnect(this._shownId);
            this._shownId = 0;
        }
        if (this._activeChangedId) {
            Main.screenShield.disconnect(this._activeChangedId);
            this._activeChangedId = 0;
        }
        if (this._panelSettingId) {
            this._settings.disconnect(this._panelSettingId);
            this._panelSettingId = 0;
        }

        // 还原层级：先把状态栏放回原始位置，再把锁屏层放回状态栏下方
        const uiGroup = Main.layoutManager.uiGroup;
        const shieldGroup = Main.layoutManager.screenShieldGroup;
        const panelBox = Main.layoutManager.panelBox;
        if (panelBox && this._origPanelNextSibling &&
            this._origPanelNextSibling.get_parent() === uiGroup) {
            uiGroup.set_child_below_sibling(panelBox, this._origPanelNextSibling);
        }
        if (this._origShieldNextSibling &&
            this._origShieldNextSibling.get_parent() === uiGroup) {
            uiGroup.set_child_below_sibling(shieldGroup, this._origShieldNextSibling);
        } else if (Main.layoutManager.overviewGroup) {
            uiGroup.set_child_above_sibling(shieldGroup, Main.layoutManager.overviewGroup);
        }

        const shield = Main.screenShield;
        const mode = Main.sessionMode;
        const manager = Main.extensionManager;
        if (shield) {
            if (this._origLock) shield.lock = this._origLock;
            if (this._origActivate) shield.activate = this._origActivate;
            if (this._origDeactivate) shield.deactivate = this._origDeactivate;
        }
        if (mode && this._origModeEmit)
            mode.emit = this._origModeEmit;
        if (manager && this._origUpdateStates)
            manager._updateStates = this._origUpdateStates;

        // 跨界 disable 时补上挂起更新，别把系统卡在旧 mode
        if (this._animating && !this._swallow) {
            if (this._pendingModeUpdate)
                this._origModeEmit.call(mode, 'updated');
            if (this._pendingStateUpdate)
                this._origUpdateStates.call(manager);
        }

        this._animating = false;
        this._unlocking = false;
        this._pendingModeUpdate = false;
        this._pendingStateUpdate = false;
        this._origShieldNextSibling = null;
        this._origPanelNextSibling = null;
        this._origLock = null;
        this._origActivate = null;
        this._origDeactivate = null;
        this._origModeEmit = null;
        this._origUpdateStates = null;
        this._settings = null;
    }
}
