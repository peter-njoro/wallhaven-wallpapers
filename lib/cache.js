'use strict';

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');
Gio._promisify(Gio.File.prototype, 'delete_async', 'delete_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_async', 'replace_contents_finish');

const SEEN_FILENAME = '.seen.json';
const SEEN_LIMIT = 200;
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const WALLHAVEN_ID = /^[a-z0-9]{6}$/i;

export class WallpaperCache {
    constructor(settings) {
        this._settings = settings;
        this._seen = new Set();
        this._seenLoaded = false;
        this._saveSourceId = 0;
    }

    get directoryPath() {
        const configured = this._settings.get_string('download-dir').trim();
        if (configured)
            return GLib.build_filenamev([configured, 'wallhaven-wallpapers']);

        return GLib.build_filenamev([GLib.get_user_cache_dir(), 'wallhaven-wallpapers']);
    }

    get directory() {
        return Gio.File.new_for_path(this.directoryPath);
    }

    get seenPath() {
        return GLib.build_filenamev([this.directoryPath, SEEN_FILENAME]);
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

    filePathFor(item, extension = 'jpg') {
        if (!WALLHAVEN_ID.test(item?.id ?? '') || !IMAGE_EXTENSIONS.includes(extension))
            throw new Error('Refusing an invalid Wallhaven cache filename.');
        return GLib.build_filenamev([this.directoryPath, `${item.id}.${extension}`]);
    }

    isSeen(id) {
        return this._seen.has(id);
    }

    addSeen(id) {
        if (!id)
            return;

        this._seen.add(id);
        while (this._seen.size > SEEN_LIMIT)
            this._seen.delete(this._seen.values().next().value);

        this._scheduleSeenSave();
    }

    async loadSeen(cancellable = null) {
        if (this._seenLoaded)
            return;
        this._seenLoaded = true;

        try {
            const [contents] = await Gio.File.new_for_path(this.seenPath)
                .load_contents_async(cancellable);
            const ids = JSON.parse(new TextDecoder().decode(contents));
            if (Array.isArray(ids))
                this._seen = new Set(ids.filter(id => typeof id === 'string').slice(-SEEN_LIMIT));
        } catch {
            // A missing or corrupt history file is not an error.
        }
    }

    _scheduleSeenSave() {
        if (this._saveSourceId)
            return;

        this._saveSourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._saveSourceId = 0;
            this._saveSeen().catch(error => {
                if (!(error instanceof GLib.Error))
                    logError(error, 'Wallhaven Wallpapers: could not save history');
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    async _saveSeen() {
        await this.ensureDirectory();
        const contents = new TextEncoder().encode(JSON.stringify([...this._seen]));
        await Gio.File.new_for_path(this.seenPath).replace_contents_async(
            contents, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    }

    async cleanup({keepLast = 20, keepPath = null, keepPaths = [], cancellable = null} = {}) {
        await this.ensureDirectory(cancellable);

        const enumerator = await this.directory.enumerate_children_async(
            'standard::name,standard::type,time::modified',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);

        const files = [];
        const staleParts = [];

        while (true) {
            const batch = await enumerator.next_files_async(
                64, GLib.PRIORITY_DEFAULT, cancellable);
            if (batch.length === 0)
                break;

            for (const info of batch) {
                if (info.get_file_type() !== Gio.FileType.REGULAR)
                    continue;

                const name = info.get_name();
                if (name.endsWith('.part')) {
                    if (/^[a-z0-9]{6}\.(?:jpe?g|png|webp)\.part$/i.test(name))
                        staleParts.push(name);
                    continue;
                }

                if (!/^[a-z0-9]{6}\.(?:jpe?g|png|webp)$/i.test(name))
                    continue;

                files.push({
                    name,
                    modified: info.get_attribute_uint64('time::modified'),
                });
            }
        }

        files.sort((left, right) => right.modified - left.modified);

        const keepNames = new Set(files.slice(0, Math.max(1, keepLast)).map(file => file.name));
        if (keepPath)
            keepNames.add(GLib.path_get_basename(keepPath));
        for (const path of keepPaths)
            keepNames.add(GLib.path_get_basename(path));

        for (const file of files) {
            if (!keepNames.has(file.name))
                await this._deleteQuietly(file.name, cancellable);
        }

        for (const name of staleParts)
            await this._deleteQuietly(name, cancellable);
    }

    async _deleteQuietly(name, cancellable) {
        try {
            await this.directory.get_child(name).delete_async(
                GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            if (!(error instanceof GLib.Error) ||
                !error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                logError(error, `Wallhaven Wallpapers: could not delete ${name}`);
        }
    }

    destroy() {
        if (this._saveSourceId) {
            GLib.source_remove(this._saveSourceId);
            this._saveSourceId = 0;
        }
        this._seen.clear();
    }
}
