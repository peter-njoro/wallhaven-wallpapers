'use strict';

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');
Gio._promisify(Gio.File.prototype, 'delete_async', 'delete_finish');

export class WallpaperCache {
    constructor(settings) {
        this._settings = settings;
    }

    get directoryPath() {
        const configured = this._settings.get_string('download-dir').trim();
        if (configured)
            return configured;

        return GLib.build_filenamev([GLib.get_user_cache_dir(), 'wallhaven-wallpapers']);
    }

    get directory() {
        return Gio.File.new_for_path(this.directoryPath);
    }

    async ensureDirectory(cancellable = null) {
        try {
            await this.directory.make_directory_async(GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            if (!(error instanceof GLib.Error) ||
                !error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw error;
        }
    }

    filePathFor(item) {
        return GLib.build_filenamev([this.directoryPath, `${item.id}.jpg`]);
    }
}
