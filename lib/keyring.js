'use strict';

import Gio from 'gi://Gio';
import Secret from 'gi://Secret?version=1';

Gio._promisify(Secret, 'password_lookup', 'password_lookup_finish');
Gio._promisify(Secret, 'password_store', 'password_store_finish');
Gio._promisify(Secret, 'password_clear', 'password_clear_finish');

const LEGACY_KEY = 'api-key';
const KEY_SCHEMA = Secret.Schema.new(
    'org.gnome.shell.extensions.wallhaven-wallpapers',
    Secret.SchemaFlags.NONE,
    {application: Secret.SchemaAttributeType.STRING});
const KEY_ATTRIBUTES = {application: 'wallhaven-wallpapers'};
const KEY_LABEL = 'Wallhaven Wallpapers API key';

export class ApiKeyStore {
    constructor() {
        this._migration = null;
    }

    async get() {
        return (await Secret.password_lookup(KEY_SCHEMA, KEY_ATTRIBUTES, null))?.trim() ?? '';
    }

    async set(value) {
        const key = value.trim();
        if (!key)
            return this.clear();

        const stored = await Secret.password_store(
            KEY_SCHEMA, KEY_ATTRIBUTES, Secret.COLLECTION_DEFAULT, KEY_LABEL, key, null);
        if (!stored)
            throw new Error('The keyring did not confirm that the API key was stored.');
    }

    async clear() {
        await Secret.password_clear(KEY_SCHEMA, KEY_ATTRIBUTES, null);
    }

    async migrateLegacy(settings) {
        if (this._migration)
            return this._migration;

        this._migration = this._migrateLegacy(settings);
        try {
            await this._migration;
        } finally {
            this._migration = null;
        }
    }

    async _migrateLegacy(settings) {
        const legacyKey = settings.get_string(LEGACY_KEY).trim();
        if (!legacyKey)
            return;

        try {
            await this.set(legacyKey);
        } catch (error) {
            // Remove the dconf copy even if the keyring is unavailable. The
            // user can enter the key again after fixing the keyring service.
            settings.set_string(LEGACY_KEY, '');
            throw new Error(`Could not move the saved API key to the keyring; the old copy was cleared: ${error.message}`);
        }

        settings.set_string(LEGACY_KEY, '');
    }
}
