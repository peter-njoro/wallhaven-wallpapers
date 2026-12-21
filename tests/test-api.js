'use strict';

import Gio from 'gi://Gio';

import {ErrorKind, isSafeImageUrl, WallhavenApi, WallhavenError} from '../lib/api.js';

const settings = new Gio.Settings({
    schema_id: 'org.gnome.shell.extensions.wallhaven-wallpapers',
});

const api = new WallhavenApi(settings);

let failures = 0;

function assertEqual(actual, expected, label) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        failures++;
        printerr(`FAIL ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
    }
}

function assertThrows(kind, callback, label) {
    try {
        callback();
        failures++;
        printerr(`FAIL ${label}: expected ${kind}, nothing was thrown`);
    } catch (error) {
        if (!(error instanceof WallhavenError) || error.kind !== kind) {
            failures++;
            printerr(`FAIL ${label}: expected ${kind}, got ${error}`);
        }
    }
}

function reset() {
    settings.reset('categories-general');
    settings.reset('categories-anime');
    settings.reset('categories-people');
    settings.reset('purity-sfw');
    settings.reset('purity-sketchy');
    settings.reset('purity-nsfw');
    settings.reset('api-key');
    settings.reset('sorting');
    settings.reset('top-range');
    settings.reset('query');
    settings.reset('resolution-mode');
    settings.reset('min-resolution');
    settings.reset('ratios');
}

reset();

assertEqual(api.buildQuery({screenSize: {width: 2560, height: 1440}}), {
    categories: '110',
    purity: '100',
    sorting: 'toplist',
    page: '1',
    topRange: '1M',
    atleast: '2560x1440',
}, 'defaults with auto resolution');

settings.set_boolean('purity-nsfw', true);
assertEqual(api.buildQuery().purity, '100',
    'NSFW is omitted when no API key is configured');
assertEqual(api.buildQuery({apiKey: 'test-key'}).purity, '101',
    'NSFW is included when an API key is configured');
assertEqual(api.buildQuery().purity, '100',
    'NSFW is omitted when no key is supplied');
settings.set_boolean('purity-nsfw', false);

assertEqual(isSafeImageUrl('https://w.wallhaven.cc/full/94/wallhaven-94x38z.jpg'), true,
    'accept the Wallhaven image host');
assertEqual(isSafeImageUrl('https://w.wallhaven.cc.example.com/image.jpg'), false,
    'reject a lookalike image host');
assertEqual(isSafeImageUrl('http://w.wallhaven.cc/image.jpg'), false,
    'reject an insecure image URL');

settings.set_string('sorting', 'relevance');
settings.set_string('query', '  mountains  ');
assertEqual(api.buildQuery({page: 3, screenSize: {width: 1920, height: 1080}}), {
    categories: '110',
    purity: '100',
    sorting: 'relevance',
    page: '3',
    q: 'mountains',
    atleast: '1920x1080',
}, 'query and non-toplist sorting');

settings.set_string('resolution-mode', 'custom');
settings.set_string('min-resolution', '3840x2160');
settings.set_string('ratios', '16x9, 16x10');
assertEqual(api.buildQuery({screenSize: {width: 1920, height: 1080}}), {
    categories: '110',
    purity: '100',
    sorting: 'relevance',
    page: '1',
    q: 'mountains',
    atleast: '3840x2160',
    ratios: '16x9,16x10',
}, 'custom resolution and ratios');

settings.set_string('resolution-mode', 'any');
assertEqual(api.buildQuery({screenSize: null}), {
    categories: '110',
    purity: '100',
    sorting: 'relevance',
    page: '1',
    q: 'mountains',
    ratios: '16x9,16x10',
}, 'any resolution');

settings.set_boolean('categories-general', false);
settings.set_boolean('categories-anime', false);
settings.set_boolean('categories-people', false);
assertThrows(ErrorKind.CONFIG, () => api.buildQuery(), 'no categories');

reset();
settings.set_boolean('purity-sfw', false);
settings.set_boolean('purity-sketchy', false);
assertThrows(ErrorKind.CONFIG, () => api.buildQuery(), 'no purity');

reset();
settings.set_string('resolution-mode', 'custom');
settings.set_string('min-resolution', 'full hd');
assertThrows(ErrorKind.CONFIG, () => api.buildQuery(), 'invalid resolution');

reset();
settings.set_string('ratios', '16x9,wide');
assertThrows(ErrorKind.CONFIG, () => api.buildQuery(), 'invalid ratio');

api.destroy();

if (failures > 0) {
    printerr(`${failures} test(s) failed`);
    imports.system.exit(1);
}

print('All API tests passed');
