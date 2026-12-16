'use strict';

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SORTING_OPTIONS = [
    {value: 'date_added', label: 'Date added'},
    {value: 'relevance', label: 'Relevance'},
    {value: 'random', label: 'Random'},
    {value: 'views', label: 'Views'},
    {value: 'favorites', label: 'Favorites'},
    {value: 'toplist', label: 'Top rated'},
];

const TOP_RANGE_OPTIONS = [
    {value: '1d', label: 'Last day'},
    {value: '3d', label: 'Last 3 days'},
    {value: '1w', label: 'Last week'},
    {value: '1M', label: 'Last month'},
    {value: '3M', label: 'Last 3 months'},
    {value: '6M', label: 'Last 6 months'},
    {value: '1y', label: 'Last year'},
];

const RESOLUTION_OPTIONS = [
    {value: 'auto', label: 'Match screen'},
    {value: 'custom', label: 'Custom minimum'},
    {value: 'any', label: 'Any resolution'},
];

const PICTURE_OPTIONS = [
    {value: 'zoom', label: 'Zoom'},
    {value: 'scaled', label: 'Scaled'},
    {value: 'stretched', label: 'Stretched'},
    {value: 'centered', label: 'Centered'},
    {value: 'spanned', label: 'Spanned'},
    {value: 'wallpaper', label: 'Tiled'},
    {value: 'none', label: 'None'},
];

export default class WallhavenPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const cleanup = [];

        window.set_default_size(720, 760);
        window.search_enabled = true;

        const onSettingsChanged = (key, callback) => {
            const handler = settings.connect(`changed::${key}`, callback);
            cleanup.push(() => settings.disconnect(handler));
        };

        const addSwitch = (group, key, title, subtitle = null) => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };

        const addCombo = (group, key, title, options, subtitle = null) => {
            const values = options.map(option => option.value);
            const model = new Gtk.StringList();
            for (const option of options)
                model.append(option.label);

            const row = new Adw.ComboRow({title, subtitle, model});
            const current = values.indexOf(settings.get_string(key));
            row.selected = current >= 0 ? current : 0;

            row.connect('notify::selected', () => {
                if (row.selected < values.length)
                    settings.set_string(key, values[row.selected]);
            });
            onSettingsChanged(key, () => {
                const index = values.indexOf(settings.get_string(key));
                if (index >= 0 && index !== row.selected)
                    row.selected = index;
            });

            group.add(row);
            return row;
        };

        const addSpin = (group, key, title, {lower, upper, step = 1, subtitle = null}) => {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                adjustment: new Gtk.Adjustment({
                    lower,
                    upper,
                    step_increment: step,
                    page_increment: step * 10,
                }),
            });
            row.value = settings.get_int(key);

            row.connect('notify::value', () => {
                const value = Math.round(row.value);
                if (settings.get_int(key) !== value)
                    settings.set_int(key, value);
            });
            onSettingsChanged(key, () => {
                const value = settings.get_int(key);
                if (Math.round(row.value) !== value)
                    row.value = value;
            });

            group.add(row);
            return row;
        };

        const addEntry = (group, key, title, {password = false} = {}) => {
            const row = password
                ? new Adw.PasswordEntryRow({title})
                : new Adw.EntryRow({title});
            settings.bind(key, row, 'text', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };

        const window_page = new Adw.PreferencesPage({
            title: this.gettext('Filters'),
            icon_name: 'view-list-symbolic',
        });

        const categoriesGroup = new Adw.PreferencesGroup({
            title: this.gettext('Categories'),
        });
        addSwitch(categoriesGroup, 'categories-general', this.gettext('General'));
        addSwitch(categoriesGroup, 'categories-anime', this.gettext('Anime'));
        addSwitch(categoriesGroup, 'categories-people', this.gettext('People'));
        window_page.add(categoriesGroup);

        const purityGroup = new Adw.PreferencesGroup({
            title: this.gettext('Purity'),
            description: this.gettext('NSFW results are not offered by this extension, because Wallhaven requires a valid API key for them.'),
        });
        addSwitch(purityGroup, 'purity-sfw', this.gettext('Safe for work'));
        addSwitch(purityGroup, 'purity-sketchy', this.gettext('Sketchy'));
        window_page.add(purityGroup);

        const sortingGroup = new Adw.PreferencesGroup({
            title: this.gettext('Sorting'),
        });
        const sortingRow = addCombo(sortingGroup, 'sorting',
            this.gettext('Sort by'), SORTING_OPTIONS);
        const topRangeRow = addCombo(sortingGroup, 'top-range',
            this.gettext('Top-rated range'), TOP_RANGE_OPTIONS);

        const updateTopRangeVisibility = () => {
            topRangeRow.visible = settings.get_string('sorting') === 'toplist';
        };
        updateTopRangeVisibility();
        onSettingsChanged('sorting', updateTopRangeVisibility);
        sortingRow.connect('notify::selected', updateTopRangeVisibility);
        window_page.add(sortingGroup);

        const searchGroup = new Adw.PreferencesGroup({
            title: this.gettext('Search'),
            description: this.gettext('Relevance sorting is only meaningful when a search query is set.'),
        });
        addEntry(searchGroup, 'query', this.gettext('Search query'));
        window_page.add(searchGroup);

        const resolutionGroup = new Adw.PreferencesGroup({
            title: this.gettext('Resolution'),
            description: this.gettext('Match screen uses the primary monitor size.'),
        });
        const resolutionRow = addCombo(resolutionGroup, 'resolution-mode',
            this.gettext('Minimum resolution'), RESOLUTION_OPTIONS);
        const minResolutionRow = addEntry(resolutionGroup, 'min-resolution',
            this.gettext('Custom minimum resolution'));

        const updateMinResolutionVisibility = () => {
            minResolutionRow.visible = settings.get_string('resolution-mode') === 'custom';
        };
        updateMinResolutionVisibility();
        onSettingsChanged('resolution-mode', updateMinResolutionVisibility);
        resolutionRow.connect('notify::selected', updateMinResolutionVisibility);
        window_page.add(resolutionGroup);

        const ratiosGroup = new Adw.PreferencesGroup({
            title: this.gettext('Aspect ratio'),
            description: this.gettext('Optional comma-separated filter, for example 16x9,16x10.'),
        });
        addEntry(ratiosGroup, 'ratios', this.gettext('Aspect ratios'));
        window_page.add(ratiosGroup);

        window.add(window_page);

        const authenticationPage = new Adw.PreferencesPage({
            title: this.gettext('Authentication'),
            icon_name: 'dialog-password-symbolic',
        });
        const apiKeyGroup = new Adw.PreferencesGroup({
            title: this.gettext('API key'),
            description: this.gettext('Optional. The key is stored in plain text in dconf, so treat it as low-value. It is sent to wallhaven.cc in the X-API-Key header.'),
        });
        addEntry(apiKeyGroup, 'api-key', this.gettext('Wallhaven API key'), {password: true});
        authenticationPage.add(apiKeyGroup);
        window.add(authenticationPage);

        const reliabilityPage = new Adw.PreferencesPage({
            title: this.gettext('Reliability'),
            icon_name: 'security-high-symbolic',
        });
        const retryGroup = new Adw.PreferencesGroup({
            title: this.gettext('Retries'),
            description: this.gettext('Wallhaven allows 45 requests per minute. Transient failures are retried with exponential backoff.'),
        });
        addSpin(retryGroup, 'retry-count', this.gettext('Retry count'),
            {lower: 0, upper: 10});
        addSpin(retryGroup, 'retry-base-delay', this.gettext('Base retry delay (seconds)'),
            {lower: 1, upper: 60});
        addSwitch(retryGroup, 'notify-on-failure',
            this.gettext('Notify when a change fails'));
        reliabilityPage.add(retryGroup);

        const networkGroup = new Adw.PreferencesGroup({
            title: this.gettext('Network'),
        });
        addSwitch(networkGroup, 'skip-on-metered',
            this.gettext('Skip automatic changes on metered connections'));
        reliabilityPage.add(networkGroup);
        window.add(reliabilityPage);

        const rotationPage = new Adw.PreferencesPage({
            title: this.gettext('Rotation'),
            icon_name: 'media-playlist-repeat-symbolic',
        });
        const rotationGroup = new Adw.PreferencesGroup({
            title: this.gettext('Rotation'),
        });
        addSpin(rotationGroup, 'interval-minutes', this.gettext('Change every (minutes)'),
            {lower: 0, upper: 1440, subtitle: this.gettext('Set to 0 to disable automatic changes.')});
        addSwitch(rotationGroup, 'set-dark-variant',
            this.gettext('Also set the dark wallpaper variant'));
        addCombo(rotationGroup, 'picture-options',
            this.gettext('Display mode'), PICTURE_OPTIONS);
        rotationPage.add(rotationGroup);
        window.add(rotationPage);

        const storagePage = new Adw.PreferencesPage({
            title: this.gettext('Storage'),
            icon_name: 'folder-symbolic',
        });
        const storageGroup = new Adw.PreferencesGroup({
            title: this.gettext('Downloads'),
            description: this.gettext('Leave the download directory empty to use the user cache directory. The wallpaper currently in use is never deleted.'),
        });
        const downloadRow = addEntry(storageGroup, 'download-dir',
            this.gettext('Download directory'));

        const chooseButton = new Gtk.Button({
            icon_name: 'folder-open-symbolic',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        chooseButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({
                title: this.gettext('Choose download directory'),
            });
            dialog.select_folder(window, null, (fileDialog, result) => {
                try {
                    const folder = fileDialog.select_folder_finish(result);
                    if (folder)
                        downloadRow.text = folder.get_path();
                } catch {
                    // The dialog was dismissed.
                }
            });
        });
        downloadRow.add_suffix(chooseButton);

        addSpin(storageGroup, 'keep-last', this.gettext('Wallpapers to keep'),
            {lower: 1, upper: 200, subtitle: this.gettext('Older files are deleted after each change.')});
        storagePage.add(storageGroup);
        window.add(storagePage);

        window.connect('close-request', () => {
            for (const handler of cleanup)
                handler();
            cleanup.length = 0;
            return false;
        });
    }
}
