'use strict';

import Soup from 'gi://Soup?version=3.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const BASE_URL = 'https://wallhaven.cc/api/v1';
const WALLHAVEN_ID = /^[a-z0-9]{6}$/i;

export function isSafeImageUrl(value) {
    try {
        const url = GLib.Uri.parse(value, GLib.UriFlags.NONE);
        return url.get_scheme() === 'https' && url.get_host() === 'w.wallhaven.cc' &&
            url.get_port() === -1 && !url.get_userinfo();
    } catch {
        return false;
    }
}

export const SORTING_MODES = [
    'date_added', 'relevance', 'random', 'views', 'favorites', 'toplist',
];

export const TOP_RANGES = ['1d', '3d', '1w', '1M', '3M', '6M', '1y'];

export const ErrorKind = {
    AUTH: 'auth',
    CONFIG: 'config',
    EMPTY: 'empty',
    HTTP: 'http',
    INVALID: 'invalid',
    NETWORK: 'network',
    NOT_FOUND: 'not_found',
    RATE_LIMIT: 'rate_limit',
    SERVER: 'server',
};

export class WallhavenError extends Error {
    constructor(kind, message, {status = 0, retryAfter = 0} = {}) {
        super(message);
        this.name = 'WallhavenError';
        this.kind = kind;
        this.status = status;
        this.retryAfter = retryAfter;
    }

    get retryable() {
        return this.kind === ErrorKind.NETWORK ||
            this.kind === ErrorKind.RATE_LIMIT ||
            this.kind === ErrorKind.SERVER;
    }
}

export function cancellationError() {
    return new GLib.Error(
        Gio.io_error_quark(), Gio.IOErrorEnum.CANCELLED, 'Operation cancelled');
}

export function isCancellation(error) {
    return error instanceof GLib.Error &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export function parseRetryAfter(headers) {
    const value = headers?.get_one('Retry-After');
    if (!value)
        return 0;

    const seconds = Number.parseInt(value, 10);
    if (Number.isFinite(seconds) && seconds >= 0)
        return seconds;

    const date = new Date(value);
    if (!Number.isNaN(date.getTime()))
        return Math.max(0, Math.round((date.getTime() - Date.now()) / 1000));

    return 0;
}

export function sleep(seconds, cancellable = null) {
    return new Promise((resolve, reject) => {
        let sourceId = 0;
        let cancelId = 0;

        const cleanup = () => {
            if (sourceId) {
                GLib.source_remove(sourceId);
                sourceId = 0;
            }
            if (cancelId) {
                cancellable.disconnect(cancelId);
                cancelId = 0;
            }
        };

        sourceId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(seconds * 1000)), () => {
                sourceId = 0;
                cleanup();
                resolve();
                return GLib.SOURCE_REMOVE;
            });

        if (cancellable) {
            cancelId = cancellable.connect(() => {
                cleanup();
                reject(cancellationError());
            });
        }
    });
}

export class WallhavenApi {
    constructor(settings, keyStore = null) {
        this._settings = settings;
        this._keyStore = keyStore;
        this._session = new Soup.Session({
            timeout: 30,
            user_agent: 'wallhaven-wallpapers/1 (GNOME Shell extension)',
        });
    }

    get sortingMode() {
        return this._settings.get_string('sorting');
    }

    buildQuery({page = 1, screenSize = null, apiKey = ''} = {}) {
        const categories = [
            this._settings.get_boolean('categories-general'),
            this._settings.get_boolean('categories-anime'),
            this._settings.get_boolean('categories-people'),
        ].map(enabled => enabled ? '1' : '0').join('');

        if (!categories.includes('1'))
            throw new WallhavenError(ErrorKind.CONFIG,
                'Select at least one category in Preferences.');

        const purity = [
            this._settings.get_boolean('purity-sfw'),
            this._settings.get_boolean('purity-sketchy'),
            Boolean(apiKey.trim()) &&
                this._settings.get_boolean('purity-nsfw'),
        ].map(enabled => enabled ? '1' : '0').join('');

        if (!purity.includes('1'))
            throw new WallhavenError(ErrorKind.CONFIG,
                'Select at least one purity option in Preferences.');

        const sorting = this.sortingMode;
        if (!SORTING_MODES.includes(sorting))
            throw new WallhavenError(ErrorKind.CONFIG, `Unknown sorting mode: ${sorting}`);

        const params = {
            categories,
            purity,
            sorting,
            page: String(Math.max(1, Math.floor(page))),
        };

        if (sorting === 'toplist') {
            const topRange = this._settings.get_string('top-range');
            if (TOP_RANGES.includes(topRange))
                params.topRange = topRange;
        }

        const query = this._settings.get_string('query').trim();
        if (query)
            params.q = query;

        const resolution = this._resolutionParameter(screenSize);
        if (resolution)
            params.atleast = resolution;

        const ratios = this._settings.get_string('ratios')
            .split(',').map(value => value.trim()).filter(value => value.length > 0);
        if (ratios.length > 0) {
            const invalid = ratios.find(value => !/^\d{1,3}x\d{1,3}$/.test(value));
            if (invalid)
                throw new WallhavenError(ErrorKind.CONFIG,
                    `Invalid aspect ratio "${invalid}". Use the form 16x9.`);
            params.ratios = ratios.join(',');
        }

        return params;
    }

    _resolutionParameter(screenSize) {
        const mode = this._settings.get_string('resolution-mode');

        if (mode === 'any')
            return null;

        if (mode === 'auto') {
            if (!screenSize || !screenSize.width || !screenSize.height)
                return null;
            return `${Math.round(screenSize.width)}x${Math.round(screenSize.height)}`;
        }

        const resolution = this._settings.get_string('min-resolution').trim();
        if (!/^\d{3,5}x\d{3,5}$/.test(resolution)) {
            throw new WallhavenError(ErrorKind.CONFIG,
                'Minimum resolution must look like 1920x1080.');
        }

        return resolution;
    }

    async search({page = 1, screenSize = null, cancellable = null} = {}) {
        await this._keyStore?.migrateLegacy(this._settings);
        const apiKey = await this._keyStore?.get() ?? '';
        const params = this.buildQuery({page, screenSize, apiKey});
        const query = Object.entries(params)
            .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
            .join('&');

        const retryCount = this._settings.get_int('retry-count');
        const baseDelay = this._settings.get_int('retry-base-delay');

        for (let attempt = 0; ; attempt++) {
            try {
                return await this._request(`${BASE_URL}/search?${query}`, cancellable, apiKey);
            } catch (error) {
                if (cancellable?.is_cancelled() || isCancellation(error))
                    throw cancellationError();

                const failure = error instanceof WallhavenError
                    ? error
                    : new WallhavenError(ErrorKind.NETWORK,
                        error.message ?? 'Network request failed.');

                if (!failure.retryable || attempt >= retryCount)
                    throw failure;

                const delay = failure.retryAfter > 0
                    ? failure.retryAfter
                    : baseDelay * Math.pow(2, attempt) * (1 + Math.random() * 0.25);

                await sleep(delay, cancellable);
            }
        }
    }

    async _request(url, cancellable, apiKey = '') {
        const message = Soup.Message.new('GET', url);
        message.set_flags(Soup.MessageFlags.NO_REDIRECT);
        if (apiKey.trim())
            message.request_headers.append('X-API-Key', apiKey.trim());

        let bytes;
        try {
            bytes = await this._session.send_and_read_async(
                message, GLib.PRIORITY_DEFAULT, cancellable);
        } catch (error) {
            if (isCancellation(error))
                throw error;
            throw new WallhavenError(ErrorKind.NETWORK,
                error.message ?? 'Could not reach wallhaven.cc.');
        }

        const status = message.get_status();
        const headers = message.get_response_headers();
        const retryAfter = parseRetryAfter(headers);

        if (status === Soup.Status.UNAUTHORIZED) {
            throw new WallhavenError(ErrorKind.AUTH,
                'Wallhaven rejected the API key.', {status});
        }
        if (status === Soup.Status.NOT_FOUND) {
            throw new WallhavenError(ErrorKind.NOT_FOUND,
                'Wallhaven returned no results.', {status});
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
                `Wallhaven request failed (${status} ${message.get_reason_phrase()}).`,
                {status});
        }

        let payload;
        try {
            payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch {
            throw new WallhavenError(ErrorKind.INVALID,
                'Wallhaven returned an unreadable response.', {status});
        }

        if (!Array.isArray(payload.data) || !payload.meta) {
            throw new WallhavenError(ErrorKind.INVALID,
                'Wallhaven returned an unexpected response.', {status});
        }

        return {
            items: payload.data.filter(item => WALLHAVEN_ID.test(item?.id ?? '') &&
                isSafeImageUrl(item?.path)).map(item => ({
                id: item.id,
                url: `https://wallhaven.cc/w/${item.id}`,
                path: item.path,
                resolution: item.resolution,
                category: item.category,
                purity: item.purity,
                fileSize: item.file_size,
            })),
            meta: {
                currentPage: payload.meta.current_page,
                lastPage: payload.meta.last_page,
                perPage: payload.meta.per_page,
                total: payload.meta.total,
            },
        };
    }

    destroy() {
        this._session.abort();
    }
}

export class WallpaperQueue {
    constructor(api, cache) {
        this._api = api;
        this._cache = cache;
        this._items = [];
        this._lastPage = null;
        this._lastPageUsed = null;
    }

    get length() {
        return this._items.length;
    }

    reset() {
        this._items = [];
        this._lastPage = null;
        this._lastPageUsed = null;
    }

    async next({screenSize = null, cancellable = null} = {}) {
        while (this._items.length === 0)
            await this._refill({screenSize, cancellable});

        return this._items.shift();
    }

    async _refill({screenSize, cancellable}) {
        let fallbackItems = [];

        for (let attempt = 0; attempt < 3; attempt++) {
            const page = this._choosePage();
            let result = await this._api.search({page, screenSize, cancellable});
            let items = result.items;

            if (items.length === 0 && page !== 1) {
                result = await this._api.search({page: 1, screenSize, cancellable});
                items = result.items;
            }

            this._lastPage = result.meta.lastPage;

            if (items.length > 0)
                fallbackItems = items;

            const unseen = items.filter(item => !this._cache.isSeen(item.id));
            if (unseen.length > 0) {
                this._enqueue(unseen);
                return;
            }
        }

        if (fallbackItems.length > 0) {
            this._enqueue(fallbackItems);
            return;
        }

        throw new WallhavenError(ErrorKind.EMPTY,
            'No wallpapers matched your filters. Try relaxing them.');
    }

    _enqueue(items) {
        const shuffled = [...items];
        for (let index = shuffled.length - 1; index > 0; index--) {
            const swap = Math.floor(Math.random() * (index + 1));
            [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
        }
        this._items.push(...shuffled);
    }

    _choosePage() {
        if (this._api.sortingMode === 'random')
            return 1;

        if (!this._lastPage || this._lastPage <= 1)
            return 1;

        let page = 1 + Math.floor(Math.random() * this._lastPage);
        if (this._lastPage > 1 && page === this._lastPageUsed)
            page = (page % this._lastPage) + 1;

        this._lastPageUsed = page;
        return page;
    }
}
