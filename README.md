# Wallhaven Wallpapers

A GNOME Shell extension that changes the desktop wallpaper using images from [Wallhaven](https://wallhaven.cc). It supports filtered searches, automatic rotation, local caching, and an optional Wallhaven API key.

## Project status

This extension was not built by Wallhaven.cc, is not part of its organization, and is independently maintained.

## License

Copyright © 2026 Peter Njoroge Chege. Licensed under [GPL-2.0-or-later](LICENSE).

## Features

- Choose general, anime, and people categories, plus SFW, sketchy, and NSFW purity levels. The NSFW setting appears only when an API key is saved.
- Search by query, sorting mode, toplist range, minimum resolution, and aspect ratio.
- Match the primary monitor resolution, set a custom minimum, or allow any resolution.
- Change wallpapers on demand or on a timer. Pause and resume automatic rotation from the panel menu.
- Open the current wallpaper on Wallhaven or copy it to Pictures to keep it.
- Retry transient failures with exponential backoff and honor Wallhaven's `Retry-After` response.
- Cache downloaded images, avoid recent repeats, and prune older extension downloads.
- Skip automatic changes on metered connections and resume after network recovery.

## Requirements

- GNOME Shell 45 or later
- GJS, GTK 4, and libadwaita
- libsoup 3
- libsecret and a working Secret Service keyring, such as GNOME Keyring
- `glib-compile-schemas` and `gnome-extensions` for building and installing
- `xgettext` to regenerate the translation template

## Install

Build a local extension bundle:

```sh
make pack
```

The bundle is written to:

```text
build/wallhaven-wallpapers@peter-njoro.github.io.shell-extension.zip
```

Install it with:

```sh
make install
```

You can also install the ZIP using GNOME Extension Manager. Enable **Wallhaven Wallpapers** and open its Preferences. If GNOME Shell does not notice a newly installed extension, restart the GNOME session and enable it again.

## Use

Open Preferences to choose categories, purity, sorting, search, resolution, and aspect ratio. Set the rotation interval to `0` to turn automatic changes off. Use the panel menu to fetch the next wallpaper, pause or resume rotation, open the current Wallhaven page, save the current image to Pictures, or reopen Preferences.

An API key is optional for SFW and sketchy searches. Enter it under **Authentication** to enable the NSFW purity option. The running Shell extension stores the key in the desktop keyring. Preferences may run inside a Flatpak that cannot access Secret Service directly, so it hands the key briefly to the running extension through a temporary setting; the extension clears that value after the keyring confirms storage. Keep the extension enabled while saving or removing a key.

The search API is accessed at `https://wallhaven.cc`. Full-size images are accepted only from `https://w.wallhaven.cc`. Requests use HTTPS, and API-key requests do not follow redirects.

## Wallpaper storage

By default, downloaded images are stored in:

```text
~/.cache/wallhaven-wallpapers/
```

If a parent folder is selected in Preferences, the extension creates a `wallhaven-wallpapers` subfolder inside it. Cleanup only considers files with Wallhaven-style IDs in that extension folder. The current light and dark wallpaper files are kept.

The **Keep this one** menu item copies the current image to the user’s Pictures folder.

## Build and checks

```sh
make check   # compile the schema and check GJS modules
make test    # run API, cache, and keyring migration tests
make pot     # regenerate po/wallhaven-wallpapers.pot
make pack    # build the extension ZIP
make install # build and install the extension ZIP
make clean   # remove build output and the compiled schema
```

The automated tests use GJS and an in-memory GSettings backend. The keyring tests cover migration behavior; they do not perform an interactive Secret Service round trip. A GNOME session is needed to check the panel menu, preferences window, wallpaper changes, and keyring UI end to end.

## Project layout

```text
extension.js       Shell lifecycle, panel menu, timer, and keyring handoff
prefs.js           Adwaita preferences window
lib/api.js         Wallhaven search client, retry policy, and wallpaper queue
lib/cache.js       Local storage, seen history, and cleanup
lib/keyring.js     Secret Service API-key storage and legacy migration
lib/wallpaper.js   Image download, wallpaper application, and save-to-Pictures
schemas/           GSettings schema
tests/             GJS checks and unit tests
po/                gettext translation template
```

