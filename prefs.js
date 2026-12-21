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
        let apiKeyConfigured = settings.get_boolean('api-key-configured');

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
        });
        addSwitch(purityGroup, 'purity-sfw', this.gettext('Safe for work'));
        addSwitch(purityGroup, 'purity-sketchy', this.gettext('Sketchy'));
        const nsfwRow = addSwitch(purityGroup, 'purity-nsfw', this.gettext('NSFW'));
        const updateNsfwVisibility = () => {
            nsfwRow.visible = apiKeyConfigured === true;
            if (apiKeyConfigured === false && settings.get_boolean('purity-nsfw'))
                settings.set_boolean('purity-nsfw', false);
        };
        updateNsfwVisibility();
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
            description: this.gettext('The running extension stores the key in your desktop keyring and sends it to wallhaven.cc in the X-API-Key header. During saving, the key is briefly handed to the extension through settings and cleared after storage. A saved key makes NSFW purity available.'),
        });
        const apiKeyEntry = new Adw.PasswordEntryRow({
            title: this.gettext('Wallhaven API key'),
        });
        const apiKeyStatus = new Adw.ActionRow({
            title: this.gettext('Key status'),
            subtitle: this.gettext('Checking keyring…'),
        });
        const saveKeyButton = new Gtk.Button({
            label: this.gettext('Save key'),
            valign: Gtk.Align.CENTER,
        });
        const clearKeyButton = new Gtk.Button({
            label: this.gettext('Remove key'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        clearKeyButton.set_sensitive(false);
        apiKeyEntry.add_suffix(saveKeyButton);
        apiKeyStatus.add_suffix(clearKeyButton);
        apiKeyGroup.add(apiKeyEntry);
        apiKeyGroup.add(apiKeyStatus);

        const updateApiKeyStatus = () => {
            apiKeyConfigured = settings.get_boolean('api-key-configured');
            const status = settings.get_string('api-key-status');
            if (status === 'saving')
                apiKeyStatus.subtitle = this.gettext('Waiting for the extension to save the key…');
            else if (status === 'removing')
                apiKeyStatus.subtitle = this.gettext('Removing the key from the desktop keyring…');
            else if (status === 'saved' && apiKeyConfigured)
                apiKeyStatus.subtitle = this.gettext('A key is saved in the desktop keyring.');
            else if (status === 'failed')
                apiKeyStatus.subtitle = `${this.gettext('The keyring operation failed.')}: ${settings.get_string('api-key-error')}`;
            else
                apiKeyStatus.subtitle = this.gettext('No key is saved.');

            updateNsfwVisibility();
            clearKeyButton.set_sensitive(apiKeyConfigured && status !== 'removing');
            saveKeyButton.set_sensitive(status !== 'saving');
        };

        const extensionIsEnabled = () => {
            const shellSettings = new Gio.Settings({schema_id: 'org.gnome.shell'});
            return shellSettings.get_strv('enabled-extensions').includes(this.metadata.uuid);
        };

        onSettingsChanged('api-key-configured', updateApiKeyStatus);
        onSettingsChanged('api-key-status', updateApiKeyStatus);
        onSettingsChanged('api-key-error', updateApiKeyStatus);

        saveKeyButton.connect('clicked', () => {
            const value = apiKeyEntry.text.trim();
            if (!value) {
                apiKeyStatus.subtitle = this.gettext('Enter an API key first.');
                return;
            }
            if (!extensionIsEnabled()) {
                apiKeyStatus.subtitle = this.gettext('Enable the extension before saving a key.');
                return;
            }

            settings.set_string('api-key-error', '');
            settings.set_string('api-key-status', 'saving');
            settings.set_string('api-key-pending', value);
            apiKeyEntry.text = '';
        });

        clearKeyButton.connect('clicked', () => {
            if (!extensionIsEnabled()) {
                apiKeyStatus.subtitle = this.gettext('Enable the extension before removing its key.');
                return;
            }

            clearKeyButton.set_sensitive(false);
            settings.set_string('api-key-error', '');
            settings.set_string('api-key-status', 'removing');
            settings.set_boolean('api-key-clear-pending', true);
        });
        updateApiKeyStatus();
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

        const aboutPage = new Adw.PreferencesPage({
            title: this.gettext('About'),
            icon_name: 'help-about-symbolic',
        });
        const aboutGroup = new Adw.PreferencesGroup({
            title: this.gettext('Wallhaven Wallpapers'),
        });
        aboutGroup.add(new Adw.ActionRow({
            title: this.gettext('Independent project'),
            subtitle: this.gettext('This extension was not built by Wallhaven.cc and is not part of its organization. It is independently maintained.'),
        }));
        aboutPage.add(aboutGroup);
        window.add(aboutPage);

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
            description: this.gettext('Leave the folder empty to use the user cache. A Wallhaven Wallpapers subfolder is created inside a selected folder, so cleanup only touches extension downloads. The wallpaper currently in use is never deleted.'),
        });
        const downloadRow = addEntry(storageGroup, 'download-dir',
            this.gettext('Parent folder for downloads'));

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
