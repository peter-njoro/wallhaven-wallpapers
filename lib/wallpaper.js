'use strict';

import Soup from 'gi://Soup?version=3.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Soup.Session.prototype, 'send_async', 'send_finish');
Gio._promisify(Gio.File.prototype, 'replace_async', 'replace_finish');
Gio._promisify(Gio.OutputStream.prototype, 'splice_async', 'splice_finish');
Gio._promisify(Gio.File.prototype, 'move_async', 'move_finish');

export class WallpaperController {
    constructor(settings, cache) {
        this._settings = settings;
        this._cache = cache;
        this._session = new Soup.Session({
            timeout: 120,
            user_agent: 'wallhaven-wallpapers/1 (GNOME Shell extension)',
        });
        this._backgroundSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
    }

    async download(item, cancellable = null) {
        await this._cache.ensureDirectory(cancellable);

        const destinationPath = this._cache.filePathFor(item);
        const destination = Gio.File.new_for_path(destinationPath);
        const temporaryPath = `${destinationPath}.part`;
        const temporary = Gio.File.new_for_path(temporaryPath);

        const message = Soup.Message.new('GET', item.path);
        const input = await this._session.send_async(
            message, GLib.PRIORITY_DEFAULT, cancellable);

        const status = message.get_status();
        if (status !== Soup.Status.OK)
            throw new Error(`Wallhaven download failed: ${status} ${message.get_reason_phrase()}`);

        const contentType =
            (message.get_response_headers().get_one('Content-Type') ?? '')
                .split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/'))
            throw new Error(`Unexpected content type: ${contentType || 'unknown'}`);

        const output = await temporary.replace_async(
            null, false, Gio.FileCreateFlags.REPLACE_DESTINATION,
            GLib.PRIORITY_DEFAULT, cancellable);

        try {
            await output.splice_async(
                input,
                Gio.OutputStreamSpliceFlags.CLOSE_SOURCE |
                Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            await this._deleteQuietly(temporary);
            throw error;
        }

        await temporary.move_async(
            destination, Gio.FileCopyFlags.OVERWRITE,
            GLib.PRIORITY_DEFAULT, cancellable, null);

        return destinationPath;
    }

    apply(path) {
        const uri = GLib.filename_to_uri(path, null);
        this._backgroundSettings.set_string('picture-options',
            this._settings.get_string('picture-options'));
        this._backgroundSettings.set_string('picture-uri', uri);

        if (this._settings.get_boolean('set-dark-variant'))
            this._backgroundSettings.set_string('picture-uri-dark', uri);
    }

    async _deleteQuietly(file) {
        try {
            await file.delete_async(GLib.PRIORITY_DEFAULT, null);
        } catch {
            // Ignore cleanup errors.
        }
    }

    destroy() {
        this._session.abort();
    }
}
