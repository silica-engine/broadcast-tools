# Broadcast userscripts

Tampermonkey scripts that add hotkeys and helpers to nxtedition. Once installed, they update themselves automatically.

## Install (takes 2 minutes)

**Step 1: Install Tampermonkey (once)**

- **Chrome:** open the [Chrome Web Store page](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) and click **Add to Chrome**.
- **Edge:** open the [Edge Add-ons page](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd) and click **Get**.
- Chrome and Edge may also need **Allow user scripts** (or **Developer mode**) switched on. Right-click the Tampermonkey icon > **Manage extension**, and turn it on if you see it.

**Step 2: Install the scripts you want**

Click an **Install** link below. A Tampermonkey page opens. Click **Install**.

| Script | What it does | |
|---|---|---|
| nxt Approve Hotkey | Hotkey to approve items | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Approve_Hotkey.user.js) |
| nxt Autologin | Signs you in automatically. Asks for your own login details the first time | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Autologin.user.js) |
| nxt Caption Hotkey | Hotkeys for captions | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Caption_Hotkey.user.js) |
| nxt Notification Highlight | Highlights notifications | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Notification_Highlight.user.js) |
| nxt Publish Hotkey | Hotkey to publish | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Publish_Hotkey.user.js) |
| nxt Storyboard Hotkey | Hotkeys for the storyboard | [Install](https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Storyboard_Hotkey.user.js) |

If clicking a link only shows the code or downloads a file:

1. Click the Tampermonkey icon in the toolbar > **Dashboard**.
2. Open the **Utilities** tab.
3. Paste the link into **Install from URL**, click **Install**, then **Install** again.

**Step 3: Done.** Refresh nxtedition. Updates install themselves.

**Autologin:** your username and password are saved only in your own browser, never in the script. To change them, click the Tampermonkey icon > **nxt Autologin** > **Set login details**.

## Caption corrections list

nxt Caption Hotkey fixes common transcription mistakes (place names, people's names) using the list in [`nxt/corrections.json`](nxt/corrections.json). The list is separate from the script, so changes reach everyone within a few minutes, on their next page load, with no script update needed.

**To add a correction:**

1. Open [`nxt/corrections.json`](nxt/corrections.json) and click the pencil icon (**Edit this file**).
2. Add a line inside `"corrections"`, in the form `"wrong": "right",` for example:
   ```
   "Musselbrook": "Muswellbrook",
   ```
   Matches are whole words and ignore capitals. Phrases work too.
3. Use straight double quotes, and put a comma after every line except the last one in the list. To put a `"` inside a word, write `\"`.
4. Click **Commit changes**.

If the file has a mistake (e.g. a missing comma), GitHub shows a red warning, and users keep the last working list, so nothing breaks. Fix the file and commit again.

When you fix a word by hand in a subtitle, the script offers a ready-to-paste line for this file.

**Advanced:** `"patterns"` takes regular expressions, e.g. `{ "match": "\\bSt\\.? Ives\\b", "flags": "i", "replace": "Saint Ives" }`.

## Updates

Tampermonkey checks for updates once a day. To get one straight away: Tampermonkey icon > **Dashboard** > **Installed userscripts** > **Check for userscript updates**.

## For maintainers: releasing a change

1. Edit the script in this repo.
2. **Increase `@version`** in the header (e.g. `2.14` → `2.15`). Tampermonkey only updates when the version goes up, so if you forget, nobody gets the change.
3. Don't rename or move the file, and keep the `@updateURL` / `@downloadURL` lines, or existing installs stop updating.
4. Commit to `main`. Users get it on their next update check.
