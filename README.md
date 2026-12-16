# XFun for Chrome

Customize which posts you see on X and add words to your X mute list from the timeline. **A fresh install hides nothing.** The extension runs on its own, with no userscript manager or external service.

## Install a test build

1. Extract the XFun ZIP to a folder you plan to keep. If you built the project locally, use `dist/xfun` directly.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and choose the folder containing `manifest.json`.
3. Pin XFun in the Chrome toolbar and reload any open X tabs. Disable any copy of the old userscript so it can’t change your feed independently.

## Mute a word on X

Select text on X, right-click and choose **Mute “…” on X**. You can also type a word, phrase, emoji or hashtag in **Quick mute** and click **Mute on X**. XFun accepts one line of up to 140 characters.

This changes the signed-in X account. XFun opens X’s own settings in a background tab, fills the native form and submits it using the choices X presents. It checks for the entry before reporting success. If the form changes, X needs a sign-in, or a save can’t be verified, inspect the tab before trying again. To change the duration or undo a mute, open [Muted words](https://x.com/settings/muted_keywords) from the popup. See [X’s muting guide](https://help.x.com/en/using-x/advanced-x-mute-options) for where these mutes apply.

## Filter this browser’s timeline

Settings save automatically on this device and update open X tabs. Local rules don’t block accounts or change your X mute list.

- **Accounts** lets you set a minimum account age in days, a minimum follower count and a maximum following-to-follower ratio. Blank or zero disables a rule. Choose **Any rule** or **All rules** to combine enabled account rules. Unknown values don’t match. The ratio uses a denominator of one for accounts with zero followers.
- **Keywords** matches case-insensitive substrings in post text or in the author’s name, handle or bio. Each term works independently of the account rules. Separate terms with commas or new lines.
- **Always show** exempts the handles you enter. XFun also exempts you, accounts you follow and your followers when X provides that information.
- **Show account stats** adds age and follower information. Hover over the stats for more details.

Collapsed posts show a reason and a **Show post** button. Pause **Timeline filters** to restore everything without clearing your settings.

## How it works

XFun reads profile fields from timeline responses the web app already receives. It matches the displayed author of each post and updates the page as you scroll. Profiles stay in a bounded, in-memory cache for that tab. Filtering depends on X’s markup and the account data available in each response.

Chrome storage holds local preferences. The context menu permission enables quick mute on selected text. Content scripts are limited to X and Twitter web pages. The extension doesn’t read cookies or authentication headers, send analytics, or load remote code.

## Develop and test

Use Node.js 22 or newer and npm.

```sh
npm ci
npm run lint
npm test
npm run build
npx --no-install playwright install chromium --no-shell
npm run test:browser
```

The build produces an unpacked extension and a versioned ZIP under `dist/`. Browser tests load it in Chromium using local fixtures for X, including simulated successful and failed saves. To check an update, click **Reload** for XFun in Chrome and refresh X. Confirm a test mute appears in your signed-in account’s list and remove it when finished.

The original [XFun userscript](https://github.com/vega-holdings/xfun) and screenshot are preserved in `reference/` for context. The build packages only extension assets and code from `src/`.
