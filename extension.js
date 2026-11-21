'use strict';

import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {WallhavenApi} from './lib/api.js';
import {WallpaperCache} from './lib/cache.js';
import {WallpaperController} from './lib/wallpaper.js';

export default class WallhavenWallpapersExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._cache = new WallpaperCache(this._settings);
        this._api = new WallhavenApi(this._settings);
        this._wallpapers = new WallpaperController(this._settings, this._cache);

        this._cancellable = null;
        this._busy = false;
        this._currentItem = null;
        this._currentPath = null;

        this._buildIndicator();
    }

    disable() {
        this._cancellable?.cancel();
        this._cancellable = null;

        this._indicator?.destroy();
        this._indicator = null;
        this._nextItem = null;

        this._api?.destroy();
        this._api = null;

        this._wallpapers?.destroy();
        this._wallpapers = null;

        this._cache = null;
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
            const item = await this._api.fetchRandomWallpaper(this._cancellable);
            const path = await this._wallpapers.download(item, this._cancellable);
            this._wallpapers.apply(path);

            this._currentItem = item;
            this._currentPath = path;
        } catch (error) {
            if (!this._isCancelled(error)) {
                logError(error, 'Wallhaven Wallpapers: failed to change wallpaper');
                Main.notifyError(this.metadata.name,
                    error.message ?? String(error));
            }
        } finally {
            this._cancellable = null;
            this._busy = false;
            this._nextItem?.setSensitive(true);
        }
    }

    _isCancelled(error) {
        return error instanceof GLib.Error &&
            error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
    }
}
