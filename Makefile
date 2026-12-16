UUID := wallhaven-wallpapers@peter-njoro.github.io
SCHEMA := schemas/org.gnome.shell.extensions.wallhaven-wallpapers.gschema.xml

.PHONY: all schemas check test pot pack install clean

all: schemas

schemas:
	glib-compile-schemas --strict schemas

check: schemas
	GSETTINGS_SCHEMA_DIR=$(CURDIR)/schemas gjs -m tests/check-imports.js
	@for file in extension.js prefs.js lib/*.js; do \
		if [ -f "$$file" ]; then \
			cp "$$file" "/tmp/$$(basename $$file .js)-syntax.mjs"; \
			node --check "/tmp/$$(basename $$file .js)-syntax.mjs" || exit 1; \
		fi; \
	done
	@echo "Syntax checks passed"

test: check
	GSETTINGS_BACKEND=memory GSETTINGS_SCHEMA_DIR=$(CURDIR)/schemas gjs -m tests/test-api.js

pot:
	xgettext --from-code=UTF-8 --output=po/wallhaven-wallpapers.pot \
		--package-name='Wallhaven Wallpapers' --package-version='1' \
		--copyright-holder='Peter Njoroge' \
		--add-comments=TRANSLATORS: \
		--keyword=gettext --keyword=ngettext:1,2 \
		--files-from=po/POTFILES.in

pack: schemas
	mkdir -p build
	gnome-extensions pack --force --out-dir=build \
		--schema=$(SCHEMA) \
		--extra-source=lib \
		.

install: pack
	gnome-extensions install --force build/$(UUID).shell-extension.zip

clean:
	rm -rf build schemas/gschemas.compiled
