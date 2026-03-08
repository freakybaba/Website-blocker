# FocusGuard Firefox Extension

FocusGuard helps you curb time spent on distracting websites by combining a block list, daily usage limits, and a deliberate 10-minute cooldown before disabling restrictions.

## Table of Contents
- [Prerequisites](#prerequisites)
- [Project Layout](#project-layout)
- [Setup](#setup)
- [Running Locally](#running-locally)
- [Testing](#testing)
- [Packaging & Signing for Firefox](#packaging--signing-for-firefox)
- [Installation Options](#installation-options)
- [Updating the Extension](#updating-the-extension)
- [Troubleshooting](#troubleshooting)

## Prerequisites
- **Node.js 20.x** (includes npm) for running `web-ext`, tests, and scripts.
- **Firefox** (Developer Edition recommended) for local development and testing.
- **AMO account** (addons.mozilla.org) for signing and publishing.
- Optional: **Python 3.11+** if you add automation scripts listed in `requirements.txt`.

## Project Layout
```
src/
 ├── manifest.json            # WebExtension manifest (MV2)
 ├── background.js            # Core blocking & timing logic
 ├── options/                 # Popup & options UI
 ├── blocked/                 # Block page shown when access denied
 └── assets/                  # Extension icons
tests/
 └── background.test.mjs      # Node test suite for background logic
PROJECT_INSTRUCTIONS.md        # Extended project handbook
README.md                      # This file
```

## Setup
1. Clone the repository:
   ```sh
   git clone <repo-url> firefoxextension
   cd firefoxextension
   ```
2. Install dependencies (adds `web-ext` locally):
   ```sh
   npm install
   ```
   The repository includes `web-ext` and Node test tooling as devDependencies in `package.json`.

## Running Locally
Use Mozilla’s tooling to load an unsigned build in a development profile:
```sh
npx web-ext run --source-dir src
```
This launches Firefox with the extension installed. Any edits under `src/` trigger automatic reloads.

Manual loading without auto-reload:
1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `src/manifest.json`.
3. The extension remains active until the browser closes.

## Testing
The Node test suite stubs WebExtension APIs, verifying blocking, limit enforcement, unblock friction, and resets:
```sh
npm test
# or
node --test tests/background.test.mjs
```
Run tests before signing or packaging to catch regressions.

## Packaging & Signing for Firefox
Mozilla requires signed packages for permanent installs.

1. **Build the unsigned bundle**:
   ```sh
   npx web-ext build --source-dir src --artifacts-dir dist
   ```
   This produces a ZIP under `dist/`.

2. **Sign through AMO**:
   - Option A (Web UI): Log into [Firefox Developer Hub](https://addons.mozilla.org/developers/), create an add-on, upload the ZIP, and wait for signing/approval.
   - Option B (API): Create AMO API credentials, then run:
     ```sh
     npx web-ext sign \
       --source-dir src \
       --artifacts-dir web-ext-artifacts \
       --api-key <AMO_JWT_ISSUER> \
       --api-secret <AMO_JWT_SECRET>
     ```
   Mozilla returns a signed `.xpi`; note the assigned add-on ID inside the signed manifest for future updates.

## Installation Options
### Temporary (Development)
- `npx web-ext run --source-dir src`
- `about:debugging` → Load Temporary Add-on…

### Permanent (Signed XPI)
1. Obtain the signed `.xpi` from AMO (or the `web-ext sign` artifacts directory).
2. In Firefox, open **Add-ons and themes** (`about:addons`), click the gear icon, choose **Install Add-on From File…**, and pick the XPI.
3. Confirm the prompt; the extension persists across restarts.

### Listed Add-on
Submitting as “On This Site” in AMO makes the extension publicly discoverable. Users can install directly from the listing after review.

## Updating the Extension
1. Make code changes under `src/`.
2. Run `npm test`.
3. Bump `version` inside `src/manifest.json`.
4. Rebuild/sign with `web-ext`.
5. Upload the new build to AMO using the existing add-on ID so users receive the update automatically.

## Troubleshooting
- **“InvalidManifest” when building**: Ensure you pass `--source-dir src`; `manifest.json` lives inside `src/`.
- **Duplicate add-on ID**: Remove any hard-coded `browser_specific_settings.gecko.id` before first submission; AMO assigns one automatically.
- **Usage not updating**: Reload the extension, reset usage once via the options page, and confirm Firefox is focused—time accrues only on the active tab.
- **Unblock timer resets**: The UI now prevents double-starts; if you see issues, check stored pending timers in `about:debugging` → Inspect → Storage.

For deeper project notes, see `PROJECT_INSTRUCTIONS.md`.
