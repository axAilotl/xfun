# XFun for Chrome

Remove followers from a CSV, review unfollows beside X, customize your timeline and mute words from posts. **A fresh install hides nothing.** The extension runs on its own, with no userscript manager or external service.

## Install a test build

1. Extract the XFun ZIP to a folder you plan to keep. If you built the project locally, use `dist/xfun` directly.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and choose the folder containing `manifest.json`.
3. Pin XFun in the Chrome toolbar and reload any open X tabs. Disable any copy of the old userscript so it can’t change your feed independently.

## Remove followers in a batch

Open **XFun → CSV cleanup → Remove followers in a batch**. Choose a CSV with a Handle, Username, ID or Profile URL column, enter your signed-in X handle, and confirm the batch once. Use a CSV of people you want removed from your followers. XFun checks each profile and skips accounts that do not follow you or are protected by the CSV or your XFun whitelist.

Keep the panel open while XFun processes the list. It uses X’s profile controls and reloads each changed profile to verify the removal. **Stop batch** pauses the queue. Reopen the panel and choose **Review batch** without selecting a new file to resume. If X changes the UI, switches accounts or refuses a change, XFun pauses at that row. The outgoing follow is untouched. X prohibits scripting its website and can restrict accounts for using it. [X automation rules](https://help.x.com/en/rules-and-policies/x-automation)

## Review unfollows from a CSV

Open **XFun → CSV cleanup** in the Chrome toolbar. The side panel stays open while you work on X.

1. Drop a CSV into the panel or select **Choose CSV**. Prefer a recent X Tools `review.csv`. The original `handle, id, name, profile_url, bio` format works too. The importer reads handles or IDs as text, merges duplicates and ignores the content of bios. The panel flags missing relationship data.
2. Check the protected count. When the file identifies mutuals, private accounts, whitelisted accounts or people you do not follow, XFun leaves them out of the queue. It also protects XFun **Always show** handles. For a separate X Tools `whitelist.csv`, expand **XFun whitelist → Import a whitelist CSV**. This protects every account in that file after you confirm.
3. Choose **Open profile on X**. Check your signed-in account, the profile and the **Follows you** label. To keep the account, use **Skip** for this queue or **Whitelist** for future queues too. If you choose to unfollow, use **Following → Unfollow** yourself on X.
4. After the profile shows **Follow**, choose **I unfollowed** to record the change locally. The panel checks the visible profile and button before accepting a record. Changed layouts, a different handle, a follow-back or a stale button can block the record. If uncertain, skip the account. By default, a decision opens the next profile in the same review tab. Uncheck **Open next profile after each decision** to pause between profiles.
5. Close and reopen the panel to resume. **Export** downloads a results CSV. Reloading that file offers only pending rows. **Undo record** edits the local log only. A replacement CSV clears queue progress after confirmation. XFun keeps its separate whitelist and recent launch times across imports.

Manual unfollow review does not send follow or unfollow requests, submit X controls, read session credentials or call a paid API. Opening a profile visits X in the browser. The local queue pauses after 50 profile launches in 15 minutes or 200 in 24 hours, with rolling windows and manual resumption. Those are limits on opening profiles in XFun. The [X API rate table](https://docs.x.com/x-api/fundamentals/rate-limits) applies to API calls. [X’s automation rules](https://help.x.com/en/rules-and-policies/x-automation) prohibit scripting the site and bulk unfollowing.

The queue and whitelist belong to the local Chrome profile. Changing the signed-in X account does not switch queues. X Tools and XFun do not sync decisions automatically.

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

Chrome storage holds local preferences, queue identities, protections, decisions and recent launch times. The side panel permission keeps CSV review beside the active tab. The context menu permission enables quick mute on selected text. Content scripts are limited to X and Twitter web pages. The extension doesn’t read cookies or authentication headers, send analytics, or load remote code.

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

The build produces an unpacked extension and a versioned ZIP under `dist/`. Browser tests load it in Chromium using local fixtures for X, including simulated mute saves, CSV protection checks and manual cleanup records. To check an update, click **Reload** for XFun in Chrome and refresh X. Confirm a test mute appears in your signed-in account’s list and remove it when finished.

The original [XFun userscript](https://github.com/vega-holdings/xfun) and screenshot are preserved in `reference/` for context. The build packages only extension assets and code from `src/`.
