'use strict';

import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    ErrorKind,
    WallhavenApi,
    WallhavenError,
    WallpaperQueue,
} from './lib/api.js';
import {WallpaperCache} from './lib/cache.js';
import {ApiKeyStore} from './lib/keyring.js';
import {WallpaperController} from './lib/wallpaper.js';

const FILTER_KEYS = [
    'categories-general',
    'categories-anime',
    'categories-people',
    'purity-sfw',
    'purity-sketchy',
    'purity-nsfw',
    'sorting',
    'top-range',
    'query',
    'resolution-mode',
    'min-resolution',
    'ratios',
    'api-key-configured',
];

const MAX_SKIPPED_ITEMS = 3;

export default class WallhavenWallpapersExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._cache = new WallpaperCache(this._settings);
        this._keyStore = new ApiKeyStore();
        this._api = new WallhavenApi(this._settings, this._keyStore);
        this._wallpapers = new WallpaperController(this._settings, this._cache);
        this._queue = new WallpaperQueue(this._api, this._cache);

        this._cancellable = null;
        this._busy = false;
        this._paused = false;
        this._timerId = 0;
        this._waitingForNetwork = false;
        this._keyringBusy = false;
        this._keyringRetryId = 0;
        this._currentItem = null;
        this._currentPath = null;
        this._settingsHandlers = [];

        this._buildIndicator();

        for (const key of FILTER_KEYS) {
            this._settingsHandlers.push(this._settings.connect(`changed::${key}`, () => {
                this._queue.reset();
            }));
        }

        for (const key of ['api-key-pending', 'api-key-clear-pending']) {
            this._settingsHandlers.push(this._settings.connect(`changed::${key}`, () => {
                this._processKeyringSettings();
            }));
        }

        this._settingsHandlers.push(
            this._settings.connect('changed::interval-minutes', () => {
                if (this._settings.get_int('interval-minutes') <= 0)
                    this._paused = false;
                this._scheduleNext();
            }));

        this._networkMonitor = Gio.NetworkMonitor.get_default();
        this._networkChangedId = this._networkMonitor.connect(
            'network-changed', (_monitor, available) => this._onNetworkChanged(available));

        this._processKeyringSettings();

        this._scheduleNext();
    }

    disable() {
        this._stopTimer();

        if (this._keyringRetryId) {
            GLib.source_remove(this._keyringRetryId);
            this._keyringRetryId = 0;
        }

        this._cancellable?.cancel();
        this._cancellable = null;

        if (this._networkChangedId) {
            this._networkMonitor.disconnect(this._networkChangedId);
            this._networkChangedId = 0;
        }
        this._networkMonitor = null;

        for (const handler of this._settingsHandlers ?? [])
            this._settings.disconnect(handler);
        this._settingsHandlers = [];

        this._indicator?.destroy();
        this._indicator = null;
        this._nextItem = null;
        this._pauseItem = null;
        this._openItem = null;
        this._keepItem = null;
        this._preferencesItem = null;

        this._api?.destroy();
        this._api = null;
        this._keyStore = null;

        this._wallpapers?.destroy();
        this._wallpapers = null;

        this._cache?.destroy();
        this._cache = null;
        this._queue = null;
        this._settings = null;
    }

    async _processKeyringSettings() {
        if (!this._settings || this._keyringBusy)
            return;

        const settings = this._settings;
        const keyStore = this._keyStore;
        this._keyringBusy = true;
        try {
            await keyStore.migrateLegacy(settings);

            if (settings.get_boolean('api-key-clear-pending')) {
                try {
                    await keyStore.clear();
                    settings.set_boolean('api-key-configured', false);
                    settings.set_string('api-key-status', 'removed');
                    settings.set_string('api-key-error', '');
                } finally {
                    settings.set_boolean('api-key-clear-pending', false);
                }
            }

            const pendingKey = settings.get_string('api-key-pending');
            if (pendingKey) {
                try {
                    await keyStore.set(pendingKey);
                    settings.set_boolean('api-key-configured', true);
                    settings.set_string('api-key-status', 'saved');
                    settings.set_string('api-key-error', '');
                } finally {
                    settings.set_string('api-key-pending', '');
                }
            }

            const configured = Boolean(await keyStore.get());
            settings.set_boolean('api-key-configured', configured);
            if (settings.get_string('api-key-status') === 'none' && configured)
                settings.set_string('api-key-status', 'saved');
        } catch (error) {
            if (settings.get_boolean('api-key-clear-pending'))
                settings.set_boolean('api-key-clear-pending', false);
            if (settings.get_string('api-key-pending'))
                settings.set_string('api-key-pending', '');
            settings.set_string('api-key-status', 'failed');
            settings.set_string('api-key-error', error.message ?? String(error));
            logError(error, 'Wallhaven Wallpapers: keyring operation failed');
            this._notifyFailure(this.gettext('Could not complete the API key operation in the desktop keyring.'));
        } finally {
            this._keyringBusy = false;
            if (this._settings === settings && (settings.get_boolean('api-key-clear-pending') ||
                settings.get_string('api-key-pending'))) {
                this._keyringRetryId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._keyringRetryId = 0;
                    this._processKeyringSettings();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
    }

    _buildIndicator() {
        this._indicator = new PanelMenu.Button(0.0, this.metadata.name, false);

        const icon = new St.Icon({
            icon_name: 'preferences-desktop-wallpaper-symbolic',
            style_class: 'system-status-icon',
        });
        this._indicator.add_child(icon);

        this._nextItem = new PopupMenu.PopupMenuItem(this.gettext('Next wallpaper'));
        this._nextItem.connect('activate', () => this._changeWallpaper({manual: true}));
        this._indicator.menu.addMenuItem(this._nextItem);

        this._pauseItem = new PopupMenu.PopupMenuItem(this.gettext('Pause timer'));
        this._pauseItem.connect('activate', () => this._togglePause());
        this._indicator.menu.addMenuItem(this._pauseItem);

        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._openItem = new PopupMenu.PopupMenuItem(
            this.gettext('Open current wallpaper'));
        this._openItem.connect('activate', () => this._openCurrent());
        this._indicator.menu.addMenuItem(this._openItem);

        this._keepItem = new PopupMenu.PopupMenuItem(this.gettext('Keep this one'));
        this._keepItem.connect('activate', () => this._keepCurrent());
        this._indicator.menu.addMenuItem(this._keepItem);

        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._preferencesItem = new PopupMenu.PopupMenuItem(this.gettext('Preferences'));
        this._preferencesItem.connect('activate', () => this.openPreferences());
        this._indicator.menu.addMenuItem(this._preferencesItem);

        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._updateMenuState();
    }

    _togglePause() {
        if (this._settings.get_int('interval-minutes') <= 0)
            return;

        this._paused = !this._paused;
        this._scheduleNext();
    }

    _scheduleNext() {
        this._stopTimer();

        if (!this._settings)
            return;

        const minutes = this._settings.get_int('interval-minutes');
        if (this._paused || minutes <= 0) {
            this._updateMenuState();
            return;
        }

        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, minutes * 60, () => {
                this._timerId = 0;
                this._changeWallpaper()
                    .finally(() => this._scheduleNext());
                return GLib.SOURCE_REMOVE;
            });

        this._updateMenuState();
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    _onNetworkChanged(available) {
        if (!available || !this._waitingForNetwork || this._paused)
            return;

        this._waitingForNetwork = false;
        this._stopTimer();
        this._changeWallpaper()
            .finally(() => this._scheduleNext());
    }

    _canFetch(manual) {
        if (!this._networkMonitor.network_available) {
            this._waitingForNetwork = true;
            if (manual)
                this._notifyFailure(this.gettext('No network connection.'));
            return false;
        }

        if (!manual &&
            this._settings.get_boolean('skip-on-metered') &&
            this._networkMonitor.network_metered)
            return false;

        return true;
    }

    async _changeWallpaper({manual = false} = {}) {
        if (this._busy || !this._settings)
            return;

        if (!this._canFetch(manual))
            return;

        this._busy = true;
        this._updateMenuState();
        this._cancellable = new Gio.Cancellable();

        try {
            // Load before selecting a queue item so startup cannot repeat a
            // wallpaper just because the history file was still being read.
            await this._cache.loadSeen(this._cancellable);
            const path = await this._fetchAndDownload(this._cancellable);
            if (!this._settings)
                return;

            this._wallpapers.apply(path);
            this._cache.addSeen(this._currentItem.id);
            this._waitingForNetwork = false;

            await this._cache.cleanup({
                keepLast: this._settings.get_int('keep-last'),
                keepPath: path,
                keepPaths: this._wallpapers.inUsePaths,
                cancellable: this._cancellable,
            });
        } catch (error) {
            if (!this._settings || this._isCancelled(error))
                return;

            logError(error, 'Wallhaven Wallpapers: failed to change wallpaper');

            if (error instanceof WallhavenError && error.kind === ErrorKind.NETWORK)
                this._waitingForNetwork = true;

            this._notifyFailure(this._describeError(error));
        } finally {
            this._cancellable = null;
            this._busy = false;
            this._updateMenuState();
        }
    }

    async _fetchAndDownload(cancellable) {
        for (let skipped = 0; skipped < MAX_SKIPPED_ITEMS; skipped++) {
            const item = await this._queue.next({
                screenSize: this._getScreenSize(),
                cancellable,
            });

            try {
                const path = await this._wallpapers.download(item, cancellable);
                this._currentItem = item;
                this._currentPath = path;
                return path;
            } catch (error) {
                if (error instanceof WallhavenError &&
                    error.kind === ErrorKind.NOT_FOUND)
                    continue;
                throw error;
            }
        }

        throw new WallhavenError(ErrorKind.EMPTY,
            'Several wallpapers were unavailable. Try again later.');
    }

    async _keepCurrent() {
        if (!this._currentPath || !this._currentItem || !this._settings)
            return;

        this._keepItem?.setSensitive(false);

        try {
            const path = await this._wallpapers.keep(this._currentPath, this._currentItem);
            if (!this._settings)
                return;

            Main.notify(this.metadata.name,
                this.gettext('Saved to %s').replace('%s', path));
        } catch (error) {
            logError(error, 'Wallhaven Wallpapers: could not copy wallpaper');
            if (this._settings)
                this._notifyFailure(this.gettext('Could not copy the wallpaper.'));
        } finally {
            this._updateMenuState();
        }
    }

    _openCurrent() {
        const id = this._currentItem?.id;
        if (!/^[a-z0-9]{6}$/i.test(id ?? ''))
            return;

        try {
            Gio.AppInfo.launch_default_for_uri(`https://wallhaven.cc/w/${id}`, null);
        } catch (error) {
            logError(error, 'Wallhaven Wallpapers: could not open wallpaper page');
        }
    }

    _getScreenSize() {
        const monitor = global.display.get_primary_monitor();
        const geometry = global.display.get_monitor_geometry(monitor);
        if (!geometry)
            return null;
        return {width: geometry.width, height: geometry.height};
    }

    _updateMenuState() {
        const minutes = this._settings?.get_int('interval-minutes') ?? 0;

        if (this._pauseItem) {
            if (minutes <= 0) {
                this._pauseItem.label.text = this.gettext('Auto-change off');
                this._pauseItem.setSensitive(false);
            } else {
                this._pauseItem.label.text = this._paused
                    ? this.gettext('Resume timer')
                    : this.gettext('Pause timer');
                this._pauseItem.setSensitive(true);
            }
        }

        this._nextItem?.setSensitive(!this._busy);
        this._openItem?.setSensitive(Boolean(this._currentItem?.url));
        this._keepItem?.setSensitive(Boolean(this._currentPath) && !this._busy);
        this._indicator?.set_opacity(this._busy ? 160 : 255);
    }

    _notifyFailure(message) {
        if (this._settings?.get_boolean('notify-on-failure'))
            Main.notifyError(this.metadata.name, message);
    }

    _describeError(error) {
        if (!(error instanceof WallhavenError))
            return error.message ?? String(error);

        switch (error.kind) {
        case ErrorKind.AUTH:
            return this.gettext('Wallhaven rejected the API key. Check it in Preferences.');
        case ErrorKind.CONFIG:
            return error.message;
        case ErrorKind.EMPTY:
            return error.message;
        case ErrorKind.NETWORK:
            return this.gettext('Could not reach wallhaven.cc. Check your connection.');
        case ErrorKind.NOT_FOUND:
            return this.gettext('The wallpaper is no longer available.');
        case ErrorKind.RATE_LIMIT:
            return this.gettext('Wallhaven rate limit reached. Try again in a minute.');
        case ErrorKind.SERVER:
            return this.gettext('Wallhaven is having server problems. Try again later.');
        case ErrorKind.INVALID:
            return this.gettext('Wallhaven returned an invalid response.');
        default:
            return error.message;
        }
    }

    _isCancelled(error) {
        return error instanceof GLib.Error &&
            error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
    }
}
