'use strict';

import Gio from 'gi://Gio';

import {ApiKeyStore} from '../lib/keyring.js';

class FakeKeyStore extends ApiKeyStore {
    constructor(failStore = false) {
        super();
        this.value = '';
        this.failStore = failStore;
    }

    async set(value) {
        if (this.failStore)
            throw new Error('Keyring unavailable');
        this.value = value;
    }

    async get() {
        return this.value;
    }
}

const settings = new Gio.Settings({
    schema_id: 'org.gnome.shell.extensions.wallhaven-wallpapers',
});
settings.set_string('api-key', 'legacy-key');

const keyStore = new FakeKeyStore();
await keyStore.migrateLegacy(settings);
if (await keyStore.get() !== 'legacy-key' || settings.get_string('api-key') !== '')
    throw new Error('Legacy API key was not moved out of GSettings.');

settings.set_string('api-key', 'key-to-clear');
const failingKeyStore = new FakeKeyStore(true);
let migrationFailed = false;
try {
    await failingKeyStore.migrateLegacy(settings);
} catch {
    migrationFailed = true;
}
if (!migrationFailed || settings.get_string('api-key') !== '')
    throw new Error('Failed migration did not clear the plaintext GSettings value.');

settings.reset('api-key');
print('All keyring migration tests passed');
