# Project Instructions

This guide outlines the steps to create, run, and package the Firefox extension that will live in this repository. Treat it as the project’s living handbook—update the steps as the codebase evolves.

## 1. Prerequisites
- Node.js 20.x (includes npm) for tooling such as `web-ext`.
- Firefox (Developer Edition recommended) for testing unsigned builds.
- Python 3.11+ if you plan to use automation scripts; add libraries to `requirements.txt`.

## 2. Repository Setup
1. Create or clone this repository: `git clone <repo-url> firefoxextension`.
2. `cd firefoxextension`.
3. (Optional) Initialize npm metadata: `npm init -y`.
4. Install Mozilla’s CLI helper: `npm install --save-dev web-ext`.
5. Record any Python tooling requirements in `requirements.txt`.

## 3. Project Structure
Recommended layout—adapt as needed:
```
firefoxextension/
├── PROJECT_INSTRUCTIONS.md   # This document
├── requirements.txt          # Python tooling dependencies
├── package.json              # Created if you ran npm init
├── src/
│   ├── manifest.json         # Extension manifest (required)
│   ├── background.js         # Background script entry point
│   ├── content/              # Content scripts
│   ├── popup/                # Browser action HTML/CSS/JS
│   └── assets/               # Icons and other static files
└── scripts/                  # Optional build/test automation
```

## 4. Creating the Manifest
1. Inside `src/`, add `manifest.json`.
2. Use Manifest V3 unless you have a specific reason not to. Example scaffolding:
   ```json
   {
     "manifest_version": 3,
     "name": "Firefox Extension Starter",
     "version": "0.1.0",
     "description": "Boilerplate extension setup.",
     "permissions": ["storage"],
     "background": {
       "service_worker": "background.js"
     },
     "action": {
       "default_popup": "popup/index.html",
       "default_icon": {
         "48": "assets/icon-48.png",
         "96": "assets/icon-96.png"
       }
     }
   }
   ```
3. Update the fields to match the extension’s behavior and required permissions.

## 5. Development Workflow
1. Start a live-reload session:
   ```
   npx web-ext run --source-dir src
   ```
   - Uses the local Firefox installation to launch the extension.
   - Add `--firefox=path/to/firefox` if multiple versions are installed.
2. As you edit files, `web-ext` reloads the extension automatically.
3. Use Firefox DevTools (`about:debugging#/runtime/this-firefox`) to inspect background or content scripts.

## 6. Testing
- Unit tests (if any): choose a harness such as Jest (for JS) or pytest (for Python utilities).
- Manual smoke test checklist:
  - Extension installs without errors.
  - Browser action UI renders.
  - Permissions are limited to what is required.
  - Key user interactions function as expected.

## 7. Packaging for Distribution
1. Build a signed-ready bundle:
   ```
   npx web-ext build --source-dir src --artifacts-dir dist
   ```
2. The `.zip` file in `dist/` can be uploaded to addons.mozilla.org (AMO).
3. For self-hosted builds, sign via AMO or use `web-ext sign` with API credentials.

## 8. Continuous Improvement
- Keep this document in sync with the actual workflow.
- Document new scripts (`npm run build`, etc.) as you add them.
- Record any environment variables or secrets management approach (e.g., `.env` usage).

By following these steps you can bootstrap the project from an empty repository to a runnable Firefox extension. Update the instructions whenever you add tooling, dependencies, or deployment steps.
