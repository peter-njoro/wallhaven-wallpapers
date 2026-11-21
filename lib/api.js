'use strict';

import Soup from 'gi://Soup?version=3.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const BASE_URL = 'https://wallhaven.cc/api/v1';

export class WallhavenApi {
    constructor(settings) {
        this._settings = settings;
        this._session = new Soup.Session({
            timeout: 30,
            user_agent: 'wallhaven-wallpapers/1 (GNOME Shell extension)',
        });
    }

    async fetchRandomWallpaper(cancellable = null) {
        const params = {
            categories: '110',
            purity: '100',
            sorting: 'random',
            atleast: '1920x1080',
        };

        const query = Object.entries(params)
            .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
            .join('&');

        const message = Soup.Message.new('GET', `${BASE_URL}/search?${query}`);
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, cancellable);

        const status = message.get_status();
        if (status !== Soup.Status.OK)
            throw new Error(`Wallhaven request failed: ${status} ${message.get_reason_phrase()}`);

        const data = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        if (!Array.isArray(data.data) || data.data.length === 0)
            throw new Error('Wallhaven returned no results');

        const item = data.data[Math.floor(Math.random() * data.data.length)];
        return {
            id: item.id,
            url: item.url,
            path: item.path,
            resolution: item.resolution,
        };
    }

    destroy() {
        this._session.abort();
    }
}
