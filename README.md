# EQLWiki — Eye of Zomm

New profiles default to Kunark. New EOZ page submissions use **Kunark Era**;
if you are confident the content predates the expansion, correct its era on the
wiki after publishing. Existing article eras and saved browsing selections stay
unchanged. Please proofread automatic submissions and coordinate in the wiki Discord.

**Eye of Zomm** is a Windows and Linux app for **EverQuest Legends**.
Follow your game log, explore maps and wiki loot, compare combatants, make
reminders, and build a Character sheet to share on EQLWiki.

[Download Windows / Linux](https://github.com/Maergoth/EQL-EOZ/releases/latest) ·
[EQLWiki](https://eqlwiki.com) ·
[Wiki Discord](https://discord.com/channels/1435786469968183456/1521564179587268649) ·
[Report an issue](https://github.com/Maergoth/EQL-EOZ/issues) ·
[Changelog](CHANGELOG.md) · [Developer guide](DEVELOPMENT.md)

The experimental [iPhone and iPad app](ios/README.md) browses the EQLWiki
catalog offline, summarizes logs chosen in Files, and shows live location and
session totals over your private network without exposing the desktop app's
game files or control APIs.

Eye of Zomm uses its installed wiki dataset to spot possible discoveries as you
play. In **Contribute**, select **Local observation · Check live wiki** to check
whether the current article still needs your observation. If the wiki is busy,
your saved observation remains available for another review.

**For AI agents and contributors:** start with the [developer guide](DEVELOPMENT.md)
for component ownership, technical contracts and implementation style, then read
[CONTRIBUTING.md](CONTRIBUTING.md) before editing. Use the [changelog](CHANGELOG.md)
for release history; this README covers using the app.

## Get started

1. Download the Windows `Setup-<version>-x64.exe`, Linux
   `<version>-x64.AppImage`, or Debian/Ubuntu `<version>-x64.deb` from
   [Releases](https://github.com/Maergoth/EQL-EOZ/releases/latest).
2. On first run, select **Take a tour** to explore, **Set up later** to
   browse on your own, or **Choose EverQuest folder** to connect. Enable logging in the game with
   `/log on`. EoZ follows the newest `eqlog_*.txt` in `Logs`. Use
   **Settings → Game setup → Choose log** to follow a particular character.
3. Type `/who` to establish your character, zone, level and classes, then
   `/loc` to place your last logged position on the map. EoZ reads these
   messages; it does not type commands for you.
4. On **Overview**, select a nearby NPC to inspect its drops, or choose
   **Take a tour**. **Next Page** advances, **Skip Section** jumps to the
   next topic and **Skip tutorial** exits. The full tour has 13 sections
   with two pages each. You can also replay the tour
   from **Settings → Help and support → Replay tour**.
5. Arrange floating panels with the header's **Overlays** control, or
   [choose the features you want](#features-and-settings) in Settings.

On the last page of each optional section, check **Disable** and select
**Next Page** to turn that feature off. Leave it unchecked to keep the
feature. Skipping or pressing Escape discards the choice on the current page. Your earlier
choices stay saved. Restore a tool in **Settings → Features** to include
it in your next tour.

For example, disabling **Live Map** turns off the 3D map, minimap, routes
and map file reading together. You can still copy a `/waypoint` for a known
location and paste it in EverQuest.

![The Live Map section offers an unchecked option to disable the map on Next Page. The preview uses a sample character.](docs/screenshots/player-tour.png)

On Linux, make the AppImage executable or install the deb with your package
manager. Choose the actual game directory inside your Wine/Proton prefix if
applicable. X11/XWayland is preferred for independently positioned overlays;
compositor restrictions can affect placement and mouse passthrough.
See the [Linux guide](docs/FONTS_LINUX.md) and [Windows signing status](SIGNING.md).

## Find a feature

| Feature | Use it for |
| --- | --- |
| [Workspace and overlays](#workspace-and-overlays) | Keep Parse, Map, Zone & loot and Triggers beside the game. |
| [Live Map and Crawl](#live-map-and-crawl) | Follow logged locations, inspect destinations and clear visited targets. |
| [NPCs, Items and Zone & loot](#npcs-items-and-zone--loot) | Find equipment, inspect effects and compare normal/raid sources. |
| [Drops](#drops) | See the loot your selected log actually recorded. |
| [Combat and Parse](#combat-and-parse) | Compare encounters, damage, healing, taken damage and AA gains. |
| [Triggers](#triggers) | Set countdowns, log matches, sound and speech reminders. |
| [Character](#character) | Import inventory/achievements, review stats and share an inspect. |
| [Contribute to Wiki](#contribute-to-wiki) | Review missing facts, add sources and follow saved submissions. |
| [Screen Reading](#optional-screen-reading) | Read supported visible stat/examine panels locally. |
| [Features and Settings](#features-and-settings) | Choose components, appearance, log sources and update preferences. |

Screenshots are **actual EoZ interfaces with synthetic demonstration data**.
Captions identify their release versions; older images illustrate the named
feature, while the text describes current use. They are not live-player
screenshots or proof of public wiki submissions. More captures are available
in **Settings → About Eye of Zomm → What's new**.

## Workspace and overlays

The main window contains all editors and browsers. Floating **Parse**, **Map**,
**Zone & loot** and **Triggers** windows share its selected log and session.

- **Overlays** cycles **Unlocked → Locked → Hidden**. Unlock to move/resize;
  locking keeps tabs and menus usable. **Ignore mouse** passes clicks through.
- Drag a panel away to detach it; release beside another to dock their edges.
  **Settings → Native overlays** controls visibility, layout locks, mouse
  passthrough and **Reset positions**. Individual panels have opacity/text controls.
- Recover mouse input through Settings, the tray, or **Ctrl+Shift+O** when
  registered. **Minimize to tray** and **Start minimized** are optional.
- Closing the main window can leave visible overlays running. Use **Quit Eye
  of Zomm** from the tray to exit completely.

![Overlay and font settings with synthetic data, EoZ 0.8.8](app/assets/whats-new/0.8.8/workspace.png)

*Overlay settings, 0.8.8. Newer sections and sidebar entries are not shown.*

## Live Map and Crawl

Open **Live Map**, then choose **Map**, **Top down** or **First person**.
Supported map files come from your chosen game folder. Readiness indicators
show whether the folder, log, zone and `/loc` are available. Use **Center on
last /loc** to return to your last recorded position.

Select **Live Map** to open the 3D viewer. If you close the app on Live Map,
it starts in **Overview** the next time. Leaving Live Map releases the scene
and keeps your destination for when you return. The **Map** overlay starts in
2D and can still show your location if a zone exceeds the 3D memory limit.
If the 3D viewer stops responding, use **Retry 3D map** or **Open Settings**.

The cyan marker follows logged coordinates. Its arrow estimates movement,
not character facing. The native Map offers **Follow**, zoom and **Auto Z**;
change Z to inspect another floor, then restore Auto Z to follow logged height.
In top 3D, left drag pans and right drag rotates.

Choose a named mob or map label under **Navigate to**, then **Find path**.
A path request to a known location copies `/waypoint Y, X` (with Z when
known) and confirms the copy. Paste it into game chat to draw the game path.
An open 3D map also draws a validated route and follows fresh `/loc` messages
without copying again. With 3D closed, the Intel overlay saves the destination
for **Live Map**. With Live Map disabled, only the clipboard action runs.
If a route cannot be validated, the destination stays marked. Static maps
cannot account for changing doors or actors.

![Logged marker and direction arrow on a synthetic map, EoZ 0.9.15](app/assets/whats-new/0.9.15/map-player-arrow.png)

**Crawl** is shared between Map and Zone & loot. Fresh logged kills dim matching
targets and collapse their Intel drops until the next zone visit. Turn it off
to restore normal previews.

![Crawl control and cleared targets with synthetic records, EoZ 1.0.0](app/assets/whats-new/1.0.0/crawl-intel.png)

Read more: [Crawl](docs/CRAWL_MODE.md) · [map controls](docs/WINDOW_MAP_POLISH.md) ·
[routing limits](docs/ROUTE_REJECTION_AUDIT.md).

## NPCs, Items and Zone & loot

**NPCs** searches the cached wiki catalog. Keep **Current zone only** checked
for nearby sources, or clear it to browse other zones. **Items** adds class,
slot, era and tier filters. **Any** shows every class; **Auto** follows your
detected/profile classes. This filter does not change your Character.

In **NPCs**, map loot or Intel, select **Level 54-60 Spells** to open a
monster's scroll list. The numbers reflect the levels at which classes
learn those spells. Select a spell for details. **Observed** means the
scroll is listed from loot reports alone. A missing level leaves the scroll
in the list. When every level is unknown, the heading reads **Spells**.

**Items** compares drops with the matching character and server. Open a
name to compare slots, check ownership and see individual sources. A star
saves the drop across Items, Zone & loot and map loot. **Keep** protects a
particular copy in your plan. Save the worn set in **Character**. All of
these choices stay local. Refresh your inventory after moving gear.

For Kunark, choose **Kunark** in **Items → Filters → Through era** to include the available
Kunark catalog entries. Updates preserve your saved era choice.

Hover or keyboard-focus an item for its wiki-style card and linked effects.
Move the tier slider to compare previews. Changed values are green and base
comparisons are muted. Previews never change recorded Character totals.

At **+11**, check **Amplified** if the Amplification Exaltation slot is filled.
Other slots can also make the item say **Augmented**. The preview assumes the
same item supplied the Exaltation. Amplified Haste is still unverified.
The comparison shows a question mark for that estimate and excludes it
from recommendations. Expand the tier budget to adjust quantities or XP.

Some items, including [Bracer of the Feeble](https://eqlwiki.com/Bracer_of_the_Feeble),
gain stronger penalties with motes. For these items the wiki uses `Neg=yes`.
When contributing, enter base stats and mark stronger penalties only after
confirming the effect. An omitted flag defaults to reducing penalties.

![Shared item card with synthetic NPC and loot data, EoZ 0.9.10](app/assets/whats-new/0.9.10/shared-wiki-itembox-main.png)

The **Zone & loot** overlay separates Normal and Raid Zone sources. Use
**Show More** for all matching drops; hover or focus a mob for **Details**,
**Route**, **Copy /waypoint**, **Wiki** and **Map**. Its Map action centers on the
source in the selected map mode. A logged consider or named kill
can reveal the matching row. Copied waypoints are for you to paste.

![Normal and raid loot sources with synthetic records, EoZ 0.8.8](app/assets/whats-new/0.8.8/intel.png)

*Zone & loot, 0.8.8. Current versions also offer Crawl as shown above.*

Track a known ingredient in the item details or enter a manual value under
**Prices**. A missing list of uses gives no assurance that an item is safe
to sell. **NPCs → Raid targets** holds local boss notes and lockouts.
**Live Map → Zone travel** shows the next connection. Select only travel
spells you have learned. [See what the planner covers](docs/PLAYER_PLANNING.md).

Read more: [item previews](docs/SHARED_ITEM_SCALING.md) ·
[loot classification](docs/CONTRIBUTION_LOOT_CLASSIFICATION.md).

## Drops

Open **Drops** for this session's observed loot, source labels and counts.
Each line shows the rank you looted. The observed rate combines every rank of
the item from the same source in the same zone. If you loot a ring and a +3
copy over four recorded kills, both entries show 2 drops / 4 kills (50%).
A stack counts once for the rate and in full for **Items looted**. Use NPCs
or Zone & loot for the wiki's known loot list.
**New session** in Combat clears parse and loot totals while continuing at the
current log position; it preserves your characters and triggers.

![Drop log with synthetic session loot](docs/screenshots/drop-log.png)

*Documentation capture of the actual Drops view with synthetic log events.*

## Combat and Parse

**Combat** shows session totals and recent encounters. The floating **Parse**
panel adds **Overview**, **Damage**, **Healing**, **Taken** and **Session** tabs.
Choose a session or encounter and select a column heading to sort it.
Select a name or number to see abilities, hits, averages and incoming
attackers. **Live** retains a completed fight until another begins.
**Session** includes explicitly logged AA gains.

Open a death in **Combat** to review recent damage and healing. Parse options
can show active DPS or combine a pet with its confirmed owner. The default
uses the full encounter and keeps pets separate.

Results depend on the messages your game log contains. Pets keep their names;
unknown attackers remain unknown. Rune capacity is separate from measured
healing or absorption. Damage and taken damage describe the same hits, so
adding those columns would count them twice.

![Per-combatant overview with synthetic damage and healing, EoZ 1.0.0](app/assets/whats-new/1.0.0/combatants.png)

Read more: [combat scopes and log limitations](docs/COMBATANT_OVERVIEW.md).

## Triggers

Create a reminder or a literal/regular-expression log match in **Triggers**.
Use **Test match**, set a cooldown and choose sound, speech or a countdown.
Named captures can supply labels. Save a definition before **Fire now**.
**Running countdowns** manages manual/repeating timers; the floating Triggers
panel displays them. After repeated sightings, **NPCs** can offer a local
respawn estimate with a sample count. Choose **Start timer** to use it.

The optional **Swing → Show swing estimate** uses logged hits and misses;
log timestamp precision limits its accuracy.

![Log-trigger editor with a synthetic match expression, EoZ 0.8.8](app/assets/whats-new/0.8.8/timers.png)

Read more: [triggers, countdowns and swing estimates](docs/TIMERS.md).

## Character

### Import inventory and achievements

1. Enter your character name, server, race, level and AA count. Check **two or
   three classes**. Characters are saved separately as **Character (Server)**.
2. Keep all gear equipped and run both commands in EverQuest:

   ```text
   /outputfile inventory
   /outputfile achievements
   ```

3. Click **Import files** once. EoZ reads the matching files from your chosen
   game folder or opens a native chooser. Both must validate before saving;
   cancellation or a failed import keeps the previous saved character.
4. Search and page through carried items, bank and personal depot. Keyring and
   unmatched exports have read-only source pages. Physical copies, locations,
   counts, manual work and sockets retain their meaning; bag contents do not
   become worn gear or attached Exaltations.

![Two- or three-class picker with synthetic metadata, EoZ 1.0.7](app/assets/whats-new/1.0.7/character-class-checkboxes.png)

![Paged inventory with synthetic cards, EoZ 1.0.6](app/assets/whats-new/1.0.6/large-inventory-import.png)

Desktop inventory grows in private on-disk storage rather than one large
browser value. Existing saves migrate with a recovery backup. Wait for pending
edits to save before switching characters or sharing.

### Review equipped, unbuffed stats

Keep gear on, open Inventory, show the full stat panel and click off buffs.
For **Default**, select **Stats** with both columns visible. For **Default
Modern**, scroll down to include the stat panel and Additional Modifiers.
The visible layout is recognized automatically.

Choose your game window and **Read character stats**, or enter values manually.
Correct uncertain numbers before **Use these stats and review**. Totals use
only your reviewed reading: gear, Exaltations, catalog tiers and old baselines
are not added. Reimporting gear requires a new current-stat review.

After a reader update, read and review the stats again, then **Share** to update
an older wiki snapshot. Previously saved readings are not silently reinterpreted.

![Equipped-stat preparation with synthetic data, EoZ 1.0.7](app/assets/whats-new/1.0.7/character-stat-guidance.png)

### Inspect, export and share

Hover or focus known equipped gear for its tier and Exaltations. Exaltation
summaries show names and effects. Unknown wiki items stay private and leave
public slots/sockets empty; contribute missing facts, sync accepted wiki data
and import a fresh export when ready.

**Copy PNG** and **Save PNG** create local equipment/stat images. **Share on my
User page** requires a wiki login and a final review. It updates the matching
Character (Server) sheet while preserving other characters and page content.
Equipped gear, reviewed totals and achievements can be public; carried/banked
inventory, raw exports and paths stay private.

![Achievement progress in a synthetic Character review, EoZ 1.0.4](app/assets/whats-new/1.0.4/character-achievements.png)

Optionally select or paste a picture in Share review. Check the whole image
before sharing. Selection is local until Share; skipping it keeps the current
wiki picture or **Add an image** placeholder. **Remove selected image** does
not delete a public file. Image selection works with Screen Reading off.

![Optional picture in the actual synthetic Share review, EoZ 1.0.8](app/assets/whats-new/1.0.8/character-screenshot.png)

Read more: [walkthrough](docs/CHARACTER_WALKTHROUGH.md) ·
[private storage/recovery](docs/CHARACTER_STORAGE.md) ·
[achievements](docs/CHARACTER_ACHIEVEMENTS.md) ·
[Character screenshots](docs/CHARACTER_SCREENSHOTS.md).

## Contribute to Wiki

Review discoveries or manually add missing facts in **Contribute to Wiki**.
EoZ compares fresh log events with your installed wiki dataset. Entering a
zone can suggest a missing zone page. A kill can suggest a new monster or a
missing zone population entry. Loot can suggest a missing item or drop source.
Most kills need no article edit. You can check **pending** and **delivered**
report counts separately in **Settings → Updates and wiki → Drop observations**.

Step through the discovery queue with **Previous** and **Next**, or search
by name or zone and press **Enter** for the first match. Choose **New pages**,
**Updates**, or **All**. **More filters** offers individual gap types.
Navigating the queue stays local. Choose a live check to verify an observation.

Choose **Check live wiki** for a discovery. When the log leaves the instance
unclear, choose **Normal zone** or **Raid instance** to check the listed facts
for the instance you visited. The editor opens for confirmed gaps. An existing
fact can disappear from the list. An inconclusive check keeps your draft for
another attempt. If EoZ cannot interpret the source lists, choose **View
monster** to inspect the loot on the wiki. **Preview** checks the current
destination before publishing.

The queue saves drafts locally. As space runs low, it clears obsolete suggestions
and replaces the oldest untouched discoveries from logs. Edited drafts and
unfinished submissions are kept. If the queue needs your help to make more room,
its status explains when to use **Process queue** or **Clear completed local
drafts**. Clearing completed local copies keeps your wiki pages and submission
history. Optional drop observations have their own automatic upload and retry path.

For a gift or quest reward with no loot message, choose **Add a page manually
→ Item**, enter its name, and choose **Add for review** to enter details
yourself. Alternatively, a game log that preserves an actual item link in
chat can trigger a missing-item prompt. For that prompt or a loot discovery,
enable **Screen Reading** and open the complete examine window. A fresh match
can fill unedited fields and stage a screenshot. Opening an examine or lore
window alone never creates a draft.
Unknown-monster prompts can request your next `/loc`; stand at the spawn
before typing it. Chat item mentions do not establish a drop source.

![Discovery queue with synthetic candidates, EoZ 1.0.1](app/assets/whats-new/1.0.1/discovery-stability.png)

Use structured stats, class/slot choices, source rows and optional screenshots.
Unknown values stay blank. The local **Icon Finder** can match an icon crop
without uploading it. **Preview** shows the page plan; confirm review before
**Publish**. Signed-in automatic paths can also create an eligible freshly read
item or append verified live loot sources to an unambiguous ordinary loot list.
When collecting drop observations, only fresh loot after a **Normal** choice
can trigger that ordinary source update. Earlier drops remain available for
review when a draft exists.
Use manual review for raid loot and for pages with ambiguous loot sections.
**Review drop source** opens the captured draft when an instance choice is needed.
Reopening historical logs does not publish their old observations.

![Structured item fields with synthetic readings, EoZ 1.0.0](app/assets/whats-new/1.0.0/item-fields.png)

**×** dismisses a task without sending it or canceling a drop report.
**∞×** ignores its entity until restored in
**Contribution History**. History lists this device's submissions for the
current wiki account, including partial/unconfirmed results and saved-page
links. It does not retry publication. EoZ-created/edited pages carry the
[EoZ category](https://eqlwiki.com/Category:EoZ).

![Submission history with synthetic receipts, EoZ 0.9.14](app/assets/whats-new/0.9.14/contribution-history.png)

Read more: [item form](docs/ITEM_CONTRIBUTION_FORM.md) ·
[History](docs/CONTRIBUTION_HISTORY.md) · [chat discoveries](docs/CHAT_ITEM_BOUNDARIES.md) ·
[page tracking](docs/WIKI_PAGE_TRACKING.md).

## Optional Screen Reading

**Settings → Screen reading** is the master permission for local OCR/capture
and starts disabled. Choose the source to read; Default and Default Modern
stat panes are supported, while other skins remain unverified. Calibration
selects a complete pane; **Full frame** resets it. Review uncertain numbers.

### Check one open item

1. In **Settings → Screen reading**, enable screen reading. Choose the game
   window if several sources are available. Under **Check an open item**,
   choose a key combination and **Save shortcut**. It starts off.
2. Open a full examine window from inventory or a chat link, keep it visible
   and press the key. You can also use **Check open item**. If EoZ reads
   several items, choose one. This works without a loot message.
3. Review **Wiki** and **In game** side by side. Expand matches or the
   original text, or use **Copy differences**. EoZ checks supported stats
   and labels such as `LORE ITEM` → `Lore Equipped` and `NO DROP` →
   `No Trade`. Existing Placeable flags are preserved.
4. With Wiki contributions enabled, select corrections, verify an unmodified
   base item with its original Exaltations and preview the full edit. Check
   the account and confirm before publishing. Ranked or visibly modified
   items are comparison-only. Unread values, effects and custom markup need
   manual review. If no exact page exists, **Open a local item draft** starts
   the normal review and duplicate checks.

One check reads one frame locally. Only the item title goes to the public
wiki lookup. Recent results show their time and are reused for one minute.
Holding the key cannot repeat a check while the review is open.

Opening Contribute can start its reader while permission is enabled.
**Pause automatic reading** keeps it paused until you resume. Character and
Contribute coordinate ownership. Turning the master permission off stops
readers and pending OCR, including screenshot-file/clipboard OCR; logs,
manual text and inventory imports continue working.

![Source controls with a synthetic preview, EoZ 0.9.0](app/assets/whats-new/0.9.0/screen-reading.png)

*Historical source controls, 0.9.0; the master permission was added later.*

Read more: [capture and review guide](docs/CAPTURE_CONTRIBUTIONS.md).

## Features and Settings

Use Settings to choose the components you want available. Feature controls
preserve saved characters, triggers and drafts. Availability is separate from
permission to read a screen or upload optional observations. See
[feature controls](docs/FEATURE_CONTROLS.md) for switches and dependencies.
Disabled features disappear from menus, Settings cards, Overview and related
shortcuts. Their switches stay in **Settings → Features** so you can restore them.

![Feature controls in the actual app with a synthetic profile](docs/screenshots/feature-controls.png)

| Topic | What to change |
| --- | --- |
| Fonts | Font family, installed font selection and 10–20 px base text size; overlays also have their own adjustment. |
| EverQuest folder / log | Game folder, a chosen log, or automatic newest-log selection. |
| Native overlays | Visibility, layout lock, mouse passthrough and position recovery; opacity/text controls stay on individual panels. |
| Screen reading | Explicit capture permission, source and local reading controls. |
| Application updates | Check/download the next version and choose startup-download behavior. |
| Wiki data | See dataset/check status and use **Sync with Wiki**. |
| About Eye of Zomm | Open the illustrated What's new archive or report an issue. |

The desktop app keeps custom timers and triggers, UI preferences, OCR areas,
discovery ignores, contribution filters and viewed release markers in your
app profile. They follow you when the app starts on a different local port.
On upgrade the app copies settings from the usual port and checks the current
port for missing settings. For settings saved on another port by an older
version, see [recovering earlier preferences](docs/RECOVER_LEGACY_PREFERENCES.md).

### App updates and wiki data are separate

An **application update** changes installed code and interface. A newly
verified Windows update offers a five-second restart countdown that you can
cancel. Linux reveals the verified AppImage/deb for manual installation.

If the Windows app freezes before you can use Settings, quit it from the tray
and run the [latest Windows installer](https://github.com/Maergoth/EQL-EOZ/releases/latest)
over the existing installation. The upgrade refreshes the cached interface
and keeps your settings and saved drafts.

**Sync with Wiki** updates cached items, NPCs, icons and source records.
Official packages include a production snapshot. Startup/hourly checks while
EoZ is open use a small manifest and download changed data; failed checks keep
the last valid cache. Item formulas update with the application, without
background formula polling.

[Public game-data download](https://raw.githubusercontent.com/Maergoth/EQL-EOZ/dataset/eqlwiki-eye-of-zomm-data.json.gz) ·
[Version/checksum manifest](https://raw.githubusercontent.com/Maergoth/EQL-EOZ/dataset/manifest.json).
This export is game/wiki entity data, not a private wiki account or SQL backup.

### Optional drop observations

**Collect and sync drop observations** saves kills and loot on your computer
as you play. While signed in, EoZ sends at most one batch of up to 100
observations per minute. Saved reports follow the same schedule.
Use **Settings → Updates and wiki → Drop observations → Log in to wiki**
inside EoZ; logging into a separate browser does not sign the app in. Startup
does not open a login popup. Network failures retain records and retry later.

New reports are grouped by **zone visit**. EoZ recognizes explicit entry
labels such as `(Raid)`. For an unmarked visit, the first eligible kill or
loot report brings up **Was this a raid instance?** Use the time to identify
the visit. **Normal** and **Raid** label all its reports, including later
kills and loot. **Unsure** lets EoZ send them with the instance marked unknown.
Leaving the question unanswered keeps them on your computer, even after a
restart. **Next visit** lets you answer another question first. Once you
answer, uploads resume automatically when signed in. A new visit to the
same zone gets its own choice. Large visits may take several batches.

New reports use base item and zone names. Drops groups The Ruins of Sebilis under Old Sebilis.
When the log includes Solo or Group, new reports preserve that label.
Mana Robe and Manna Robe keep their logged spellings.
The wiki combines all ranks in each NPC's loot pool across
difficulty and instance labels. Wiki percentages use the share of reported
loot events. The local Drops view uses your session's matching kill count.

Pending observations have no lifetime count limit. Newest observations upload
first in small paced batches; an already prepared retry batch keeps its original
contents. The wiki's hourly allowance controls pacing, and the app continues
automatically until all eligible records are acknowledged. Disabling collection
or its feature retains pending records and stops sending them. The app must be
running and signed in to upload.

Names are omitted by default. **Include character name publicly with drop
observations** is a separate opt-in that shows the registered Character Select
name it will use. The selection must match the current detected character.
This applies to new observations only; names already queued can still publish
after the option is turned off. Historical records are never given a name.
Raw chat/logs, paths, coordinates and screenshots remain excluded. Observations
are separate from article edits and do not calculate drop probabilities.

## Help and contributing

EoZ reads supported files from your chosen folder and optional selected screen
sources. It does not inspect game-process memory, inject code, patch game files
or synthesize gameplay input. See [SAFETY.md](SAFETY.md).

When [reporting an issue](https://github.com/Maergoth/EQL-EOZ/issues), include
the app version and relevant visible status. Keep game logs/exports, chat
screenshots and account information out of public reports. Settings offers a
sanitized diagnostic export.

In **1.0.16** and later, reproduce the problem and then go to **Settings → Help
and support → Open app logs**. Share `eye-of-zomm.log` with support. The file
records EoZ startup and app errors separately from EverQuest game activity. It
excludes game log contents, chat, account credentials and private paths.

If the app window is blank, **Open app logs** is also available from the EoZ tray
menu. On Windows, press **Win+R** and enter
`%APPDATA%\EQLWiki - Eye of Zomm\logs`. The usual Linux folder is
`~/.config/EQLWiki - Eye of Zomm/logs`. `eye-of-zomm.previous.log` retains the
previous rotated log. An older build cannot reconstruct errors from before
app logging was installed.

In **1.0.17** and later, the log also records how much memory the app window
uses. If the window crashes or takes too long to start, the recovery prompt
offers **Reload window** and **Open app logs**. If the problem returns, share
the app log and the approximate time of the freeze with support.

Starting in **1.0.19**, the logs also record the stage and duration of saved
discovery recovery, app update checks, and wiki data refreshes. If the log has
rotated, share `eye-of-zomm.previous.log` along with the current file.

Use [DEVELOPMENT.md](DEVELOPMENT.md) for setup, architecture, component/style
contracts and validation; [CONTRIBUTING.md](CONTRIBUTING.md) describes contribution
boundaries. [CHANGELOG.md](CHANGELOG.md) retains the complete release history.
Eye of Zomm is [MIT licensed](LICENSE); bundled notices remain in `THIRD_PARTY/`.
