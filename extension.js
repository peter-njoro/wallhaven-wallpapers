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
import {WallpaperController} from './lib/wallpaper.js';

const FILTER_KEYS = [
    'categories-general',
    'categories-anime',
    'categories-people',
    'purity-sfw',
    'purity-sketchy',
    'sorting',
    'top-range',
    'query',
    'resolution-mode',
    'min-resolution',
    'ratios',
    'api-key',
];

const MAX_SKIPPED_ITEMS = 3;

export default class WallhavenWallpapersExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._cache = new WallpaperCache(this._settings);
        this._api = new WallhavenApi(this._settings);
        this._wallpapers = new WallpaperController(this._settings, this._cache);
        this._queue = new WallpaperQueue(this._api, this._cache);

        this._cancellable = null;
        this._busy = false;
        this._currentItem = null;
        this._currentPath = null;
        this._settingsHandlers = [];

        this._cache.loadSeen().catch(error => {
            logError(error, 'Wallhaven Wallpapers: could not load history');
        });

        for (const key of FILTER_KEYS) {
            this._settingsHandlers.push(this._settings.connect(`changed::${key}`, () => {
                this._queue.reset();
            }));
        }

        this._buildIndicator();
    }

    disable() {
        this._cancellable?.cancel();
        this._cancellable = null;

        for (const handler of this._settingsHandlers ?? [])
            this._settings.disconnect(handler);
        this._settingsHandlers = [];

        this._indicator?.destroy();
        this._indicator = null;
        this._nextItem = null;

        this._api?.destroy();
        this._api = null;

        this._wallpapers?.destroy();
        this._wallpapers = null;

        this._cache?.destroy();
        this._cache = null;
        this._queue = null;
        this._settings = null;
    }

    _buildIndicator() {
        this._indicator = new PanelMenu.Button(0.0, this.metadata.name, false);

        const icon = new St.Icon({
            icon_name: 'preferences-desktop-wallpaper-symbolic',
            style_class: 'system-status-icon',
        });
        this._indicator.add_child(icon);

        this._nextItem = new PopupMenu.PopupMenuItem(this.gettext('Next wallpaper'));
        this._nextItem.connect('activate', () => this._changeWallpaper());
        this._indicator.menu.addMenuItem(this._nextItem);

        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    async _changeWallpaper() {
        if (this._busy)
            return;

        this._busy = true;
        this._nextItem?.setSensitive(false);
        this._cancellable = new Gio.Cancellable();

        try {
            const path = await this._fetchAndDownload(this._cancellable);
            this._wallpapers.apply(path);
            this._cache.addSeen(this._currentItem.id);

            await this._cache.cleanup({
                keepLast: this._settings.get_int('keep-last'),
                keepPath: path,
                cancellable: this._cancellable,
            });
        } catch (error) {
            if (!this._isCancelled(error)) {
                logError(error, 'Wallhaven Wallpapers: failed to change wallpaper');
                if (this._settings.get_boolean('notify-on-failure'))
                    Main.notifyError(this.metadata.name, this._describeError(error));
            }
        } finally {
            this._cancellable = null;
            this._busy = false;
            this._nextItem?.setSensitive(true);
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

    _getScreenSize() {
        const monitor = global.display.get_primary_monitor();
        const geometry = global.display.get_monitor_geometry(monitor);
        if (!geometry)
            return null;
        return {width: geometry.width, height: geometry.height};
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
