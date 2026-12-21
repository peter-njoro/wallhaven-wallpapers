'use strict';

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {WallpaperCache} from '../lib/cache.js';

const settings = new Gio.Settings({
    schema_id: 'org.gnome.shell.extensions.wallhaven-wallpapers',
});
const parentPath = GLib.build_filenamev([
    GLib.get_tmp_dir(), `wallhaven-cache-test-${GLib.uuid_string_random()}`,
]);
const directoryPath = GLib.build_filenamev([parentPath, 'wallhaven-wallpapers']);
settings.set_string('download-dir', parentPath);

Gio.File.new_for_path(parentPath).make_directory(null);
const directory = Gio.File.new_for_path(directoryPath);
directory.make_directory(null);

function createFile(name) {
    GLib.file_set_contents(GLib.build_filenamev([directoryPath, name]), 'test');
}

function exists(name) {
    return directory.get_child(name).query_exists(null);
}

createFile('aaaaaa.jpg');
createFile('bbbbbb.png');
createFile('family-photo.jpg');
createFile('notes.part');
createFile('cccccc.webp.part');

const cache = new WallpaperCache(settings);
await cache.cleanup({keepLast: 1});

if (!exists('family-photo.jpg') || !exists('notes.part'))
    throw new Error('Cache cleanup removed a file that does not belong to Wallhaven Wallpapers.');
if (exists('cccccc.webp.part'))
    throw new Error('Cache cleanup did not remove a stale owned partial download.');
if (exists('aaaaaa.jpg') === exists('bbbbbb.png'))
    throw new Error('Cache cleanup should retain exactly one owned wallpaper.');

let rejectedInvalidName = false;
try {
    cache.filePathFor({id: '../../outside'}, 'jpg');
} catch {
    rejectedInvalidName = true;
}
if (!rejectedInvalidName)
    throw new Error('Cache accepted a wallpaper ID that could escape its directory.');

for (const name of [
    'aaaaaa.jpg', 'bbbbbb.png', 'family-photo.jpg', 'notes.part', 'cccccc.webp.part',
]) {
    try {
        directory.get_child(name).delete(null);
    } catch {
        // A file removed by the cleanup is already gone.
    }
}
directory.delete(null);
Gio.File.new_for_path(parentPath).delete(null);

print('All cache tests passed');
