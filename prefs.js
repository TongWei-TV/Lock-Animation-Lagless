// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Lock Animation Lagless — 设置界面
 */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class LockAnimationLaglessPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: _('锁屏动画优先'),
            icon_name: 'preferences-system-symbolic',
        });

        // ---- 重载策略 ----
        const reloadGroup = new Adw.PreferencesGroup({
            title: _('扩展重载'),
            description: _('原生时序：触发锁屏 → 扩展重载 → 锁屏动画开始 → 锁屏动画结束 → 通知系统锁定。重载夹在触发与动画之间，由此拖慢动画。以下选项控制是否放行扩展重载，以及放行时机。'),
        });
        page.add(reloadGroup);

        const allowReload = new Adw.SwitchRow({
            title: _('放行扩展重载'),
            subtitle: _('关闭则不放行扩展重载，扩展不收到锁屏/解锁的触发信号通知'),
        });
        settings.bind('allow-reload', allowReload, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        reloadGroup.add(allowReload);

        const mode = new Adw.ComboRow({
            title: _('放行时机'),
            subtitle: _('动画流程中何时放行扩展重载'),
            model: new Gtk.StringList(),
        });
        const model = mode.model;
        model.append(_('动画开始后延迟'));
        model.append(_('动画结束'));
        model.append(_('系统收到锁定信号'));
        const modeValues = ['delay', 'on-complete', 'active-changed'];
        const setModeFromValue = value => {
            const idx = modeValues.indexOf(value);
            if (idx >= 0)
                mode.selected = idx;
        };
        setModeFromValue(settings.get_string('release-mode'));
        mode.connect('notify::selected', () => {
            settings.set_string('release-mode', modeValues[mode.selected] ?? 'active-changed');
            updateDelaySensitivity();
        });
        reloadGroup.add(mode);

        const delay = new Adw.SpinRow({
            title: _('放行延迟（毫秒）'),
            subtitle: _('仅"动画开始后延迟"模式生效'),
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 2000,
                step_increment: 10,
                page_increment: 100,
                value: settings.get_int('release-delay'),
            }),
        });
        settings.bind('release-delay', delay, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        reloadGroup.add(delay);

        const updateDelaySensitivity = () => {
            const isDelay = settings.get_string('release-mode') === 'delay';
            delay.sensitive = isDelay && settings.get_boolean('allow-reload');
            mode.sensitive = settings.get_boolean('allow-reload');
        };
        settings.connect('changed::release-mode', updateDelaySensitivity);
        settings.connect('changed::allow-reload', updateDelaySensitivity);
        updateDelaySensitivity();

        // ---- 显示 ----
        const displayGroup = new Adw.PreferencesGroup({
            title: _('显示'),
        });
        page.add(displayGroup);

        const showPanel = new Adw.SwitchRow({
            title: _('锁屏时显示状态栏'),
            subtitle: _('关闭则在放行扩展重载前状态栏会被锁屏盖住'),
        });
        settings.bind('show-panel-on-lock', showPanel, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        displayGroup.add(showPanel);

        window.add(page);
    }
}
