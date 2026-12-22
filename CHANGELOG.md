# Changelog

## 1.0.1

### Fixed

- Explicitly disconnect settings signals and destroy panel menu items when the extension is disabled.

## Unreleased

### Added

- GNOME Shell panel actions for fetching, pausing or resuming rotation, opening the current wallpaper, saving it to Pictures, and opening Preferences.
- Adwaita preferences for categories, purity, sorting, search, resolution, aspect ratio, API key, retries, network behavior, rotation, and storage.
- Optional NSFW filtering when a Wallhaven API key is configured.
- Local result queue, seen-history, cache cleanup, metered-connection handling, and network recovery.
- Retry handling for network failures, server errors, and rate limits, including `Retry-After` support.
- Desktop keyring storage for API keys, including migration and clearing of the legacy GSettings value.
- API response validation for wallpaper IDs and image hosts, plus redirect blocking on authenticated API calls.
- Cache cleanup restricted to Wallhaven-style filenames inside the extension's storage folder.
- API, cache cleanup, and keyring migration tests.

### Changed

- Custom download locations now contain a dedicated `wallhaven-wallpapers` subfolder so cleanup does not sweep unrelated images from a selected parent folder.
- Preferences passes API-key save and removal requests to the running Shell extension, allowing the extension to access Secret Service even when Preferences is launched from a Flatpak.
- Translation template refreshed from the current source strings.

