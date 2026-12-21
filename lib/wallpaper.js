'use strict';

import Soup from 'gi://Soup?version=3.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {
    ErrorKind,
    WallhavenError,
    cancellationError,
    isCancellation,
    isSafeImageUrl,
    parseRetryAfter,
    sleep,
} from './api.js';

Gio._promisify(Soup.Session.prototype, 'send_async', 'send_finish');
Gio._promisify(Gio.InputStream.prototype, 'close_async', 'close_finish');
Gio._promisify(Gio.File.prototype, 'replace_async', 'replace_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.File.prototype, 'make_directory_async', 'make_directory_finish');
Gio._promisify(Gio.File.prototype, 'move_async', 'move_finish');
Gio._promisify(Gio.File.prototype, 'copy_async', 'copy_finish');
Gio._promisify(Gio.OutputStream.prototype, 'splice_async', 'splice_finish');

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
        const retryCount = this._settings.get_int('retry-count');
        const baseDelay = this._settings.get_int('retry-base-delay');

        for (let attempt = 0; ; attempt++) {
            try {
                return await this._downloadOnce(item, cancellable);
            } catch (error) {
                if (cancellable?.is_cancelled() || isCancellation(error))
                    throw cancellationError();

                const failure = error instanceof WallhavenError
                    ? error
                    : new WallhavenError(ErrorKind.NETWORK,
                        error.message ?? 'Could not download the wallpaper.');

                if (!failure.retryable || attempt >= retryCount)
                    throw failure;

                const delay = failure.retryAfter > 0
                    ? failure.retryAfter
                    : baseDelay * Math.pow(2, attempt) * (1 + Math.random() * 0.25);

                await sleep(delay, cancellable);
            }
        }
    }

    async _downloadOnce(item, cancellable) {
        if (!/^[a-z0-9]{6}$/i.test(item?.id ?? '') || !isSafeImageUrl(item?.path))
            throw new WallhavenError(ErrorKind.INVALID,
                'Wallhaven did not provide a safe wallpaper ID and image URL.');

        await this._cache.ensureDirectory(cancellable);

        const extension = (item.path.match(/\.([a-z0-9]+)(?:[?#]|$)/i)?.[1] ?? 'jpg')
            .toLowerCase();
        const destinationPath = this._cache.filePathFor(item, extension);
        const destination = Gio.File.new_for_path(destinationPath);

        if (await this._existingSize(destination, cancellable) > 0)
            return destinationPath;

        const temporaryPath = `${destinationPath}.part`;
        const temporary = Gio.File.new_for_path(temporaryPath);

        const message = Soup.Message.new('GET', item.path);
        message.set_flags(Soup.MessageFlags.NO_REDIRECT);
        let input;
        try {
            input = await this._session.send_async(
                message, GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            if (isCancellation(error))
                throw error;
            throw new WallhavenError(ErrorKind.NETWORK,
                error.message ?? 'Could not download the wallpaper.');
        }

        let output;
        try {
            this._throwForStatus(message);

            const contentType =
                (message.get_response_headers().get_one('Content-Type') ?? '')
                    .split(';')[0].trim().toLowerCase();
            if (!contentType.startsWith('image/'))
                throw new WallhavenError(ErrorKind.INVALID,
                    'Wallhaven returned something that is not an image.');

            output = await temporary.replace_async(
                null, false, Gio.FileCreateFlags.REPLACE_DESTINATION,
                GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            try {
                await input.close_async(GLib.PRIORITY_DEFAULT, null);
            } catch {
                // The stream may already have closed after a failed response.
            }
            throw error;
        }

        try {
            await output.splice_async(
                input,
                Gio.OutputStreamSpliceFlags.CLOSE_SOURCE |
                Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            await this._deleteQuietly(temporary);
            if (isCancellation(error))
                throw cancellationError();
            throw new WallhavenError(ErrorKind.NETWORK,
                error.message ?? 'Download was interrupted.');
        }

        const size = await this._existingSize(temporary, cancellable);
        if (size <= 0) {
            await this._deleteQuietly(temporary);
            throw new WallhavenError(ErrorKind.INVALID,
                'Wallhaven returned an empty image.');
        }

        const expectedSize = Number.parseInt(
            message.get_response_headers().get_one('Content-Length') ?? '', 10);
        if (Number.isFinite(expectedSize) && expectedSize > 0 && size !== expectedSize) {
            await this._deleteQuietly(temporary);
            throw new WallhavenError(ErrorKind.INVALID,
                'The wallpaper download was incomplete.');
        }

        try {
            await temporary.move_async(
                destination, Gio.FileCopyFlags.OVERWRITE,
                GLib.PRIORITY_DEFAULT, cancellable, null);
        } catch (error) {
            await this._deleteQuietly(temporary);
            throw error;
        }

        return destinationPath;
    }

    _throwForStatus(message) {
        const status = message.get_status();
        const retryAfter = parseRetryAfter(message.get_response_headers());

        if (status === Soup.Status.UNAUTHORIZED) {
            throw new WallhavenError(ErrorKind.AUTH,
                'Wallhaven rejected the API key.', {status});
        }
        if (status === Soup.Status.NOT_FOUND) {
            throw new WallhavenError(ErrorKind.NOT_FOUND,
                'The wallpaper is no longer available.', {status});
        }
        if (status === Soup.Status.TOO_MANY_REQUESTS) {
            throw new WallhavenError(ErrorKind.RATE_LIMIT,
                'Wallhaven rate limit reached.', {status, retryAfter});
        }
        if (status >= 500) {
            throw new WallhavenError(ErrorKind.SERVER,
                `Wallhaven server error (${status}).`, {status});
        }
        if (status !== Soup.Status.OK) {
            throw new WallhavenError(ErrorKind.HTTP,
                `Wallhaven download failed (${status} ${message.get_reason_phrase()}).`,
                {status});
        }
    }

    async _existingSize(file, cancellable) {
        try {
            const info = await file.query_info_async(
                'standard::size', Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT, cancellable);
            return info.get_size();
        } catch (error) {
            if (error instanceof GLib.Error &&
                error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return 0;
            throw error;
        }
    }

    async _deleteQuietly(file) {
        try {
            await file.delete_async(GLib.PRIORITY_DEFAULT, null);
        } catch {
            // Ignore cleanup errors.
        }
    }

    apply(path) {
        const uri = GLib.filename_to_uri(path, null);
        this._backgroundSettings.set_string('picture-options',
            this._settings.get_string('picture-options'));
        this._backgroundSettings.set_string('picture-uri', uri);

        if (this._settings.get_boolean('set-dark-variant'))
            this._backgroundSettings.set_string('picture-uri-dark', uri);
    }

    get inUsePaths() {
        const paths = [];
        for (const key of ['picture-uri', 'picture-uri-dark']) {
            const uri = this._backgroundSettings.get_string(key);
            if (!uri)
                continue;
            try {
                const file = Gio.File.new_for_uri(uri);
                if (file.is_native())
                    paths.push(file.get_path());
            } catch {
                // Ignore malformed or non-file wallpaper URIs.
            }
        }
        return paths.filter(Boolean);
    }

    async keep(path, item) {
        if (!/^[a-z0-9]{6}$/i.test(item?.id ?? ''))
            throw new WallhavenError(ErrorKind.INVALID,
                'Cannot save a wallpaper with an invalid Wallhaven ID.');

        const pictures = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ??
            GLib.build_filenamev([GLib.get_home_dir(), 'Pictures']);
        const picturesDirectory = Gio.File.new_for_path(pictures);
        try {
            await picturesDirectory.make_directory_async(GLib.PRIORITY_DEFAULT, null);
        } catch (error) {
            if (!(error instanceof GLib.Error) ||
                !error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw error;
        }

        const extension = GLib.path_get_basename(path).split('.').pop();
        const destination = Gio.File.new_for_path(
            GLib.build_filenamev([pictures, `wallhaven-${item.id}.${extension}`]));

        await Gio.File.new_for_path(path).copy_async(
            destination, Gio.FileCopyFlags.OVERWRITE,
            GLib.PRIORITY_DEFAULT, null, null);

        return destination.get_path();
    }

    destroy() {
        this._session.abort();
    }
}
