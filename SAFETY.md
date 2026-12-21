# Safety boundary

EQLWiki - Eye of Zomm is intentionally designed around a narrow, auditable boundary.

## It may read

- `eqlog_*.txt` files under the EverQuest folder explicitly selected by the user;
- the most recently modified log automatically, or a specific log explicitly chosen in Settings;
- local EverQuest zone/archive/map files under that selected folder;
- Eye of Zomm's own preferences/cache files;
- the public GitHub `dataset` branch manifest and compressed EQLWiki dataset.
- a fresh character inventory export while Character import is explicitly active,
  or a bounded inventory file chosen with the native file picker; parsing never
  writes back to the game folder.
- release metadata and the exact matching Windows/Linux package from the public Eye of Zomm GitHub repository, when checking/downloading an app update.
- a window or display image only after the player clicks Screenshot on a wiki-discovery notice; the image goes to the local clipboard.
- a selected window/display while optional Screen reading is enabled for contributions or a Character session, or a PNG explicitly imported for review. OCR runs locally with bundled language data; capture is off by default.
- the current public wiki blueprints and potential page matches when using the Contribute to Wiki workflow. Authenticated edits/uploads require an explicit review and publish/upload action.
- the wiki's versioned public icon catalog/fingerprint index and bounded
  first-party thumbnails when Icon Finder is explicitly used. Cropped icon
  pixels are processed locally and are not uploaded for matching.
- installed font family names after Refresh installed fonts is clicked. Font bytes are not read, uploaded or downloaded.

## It does not

- open or inspect the EverQuest process;
- read process memory;
- inject a DLL or code;
- install a game hook;
- synthesize keyboard/mouse input;
- send `/location` or any other game command;
- write to, patch, replace, or modify EverQuest files;
- upload EverQuest archives or logs;
- turn normal log-based play into continuous MediaWiki page/API polling;
- use screen reading for the existing map tracking, combat parser or triggers.

The desktop service binds only to `127.0.0.1`. Renderer polling therefore stays on the user's own PC.

**Companion Connect** is a separate, opt-in listener for a manually selected
private IPv4 interface. It accepts only same-subnet TLS peers with an in-memory
pairing key and serves a read-only snapshot: zone, last logged coordinates and
session totals. It does not expose the desktop service, game or wiki controls,
character names, logs or file paths. Sharing is off at startup and can be
stopped or revoked from the desktop. The mobile app stores neither credentials
nor session snapshots on disk and only connects while active.

The iOS Files importer reads one explicitly selected text log and releases the
file after parsing. Its bounded summary stays in memory. Neither the log nor
its results are sent to the desktop or wiki.

The native Map's archive bridge admits client maps, supported archives and only
the root text sidecars required by the decoder (`mp3index.txt`, `*_assets.txt`).
It excludes arbitrary root text, logs, settings and mutation endpoints. An
asset-list reference does not grant permission to read another file type.

Native overlays are separate transparent app windows, never injected into the
game. One main renderer owns log parsing and timers; sandboxed panels receive
bounded local snapshots without raw lines, paths or installer access. The host
persists layout preferences only. Local timer preferences/deadlines/replay guards
are stored in EoZ's profile, and the checked recovery shortcut affects only EoZ
windows. Log-driven features never use screen reading, game input or process hooks.
Wiki-discovery screenshots are optional, explicit captures. EoZ selects the sole
EverQuest window when identifiable; otherwise the player chooses a window or
display. It copies the image locally without saving or uploading it. Pasting
into Discord is a separate player action. Screenshot IPC accepts only the main
app or the authenticated native Timers panel and a current discovery ID.

Optional contribution/Character capture uses one shared coordinator. A Character
session pauses contribution capture; Stop, source loss and quit release the
source/worker. Only bounded structured observations are retained in a private
local journal with retention limits. Frames and full-screen video are not
recorded. OCR names/stat fields are editable proposals, with unknown or
unreliable values preserved for review rather than invented. Explicit offline
PNG imports do not enable live capture.

The optional **Check open item** shortcut is off initially. Each check
requests a single frame for local recognition and sends only the selected
item title in an anonymous wiki query. It never journals the frame, attaches
an image, infers a loot source or schedules a repeat query. Copying differences
and opening a local draft are separate player actions. Preview and publication
use the regular authenticated contribution checks.

Wiki login uses a separate hardened native session with the wiki's own normal
login page. Cookies/CSRF tokens remain in the desktop service. Page writes check
the current account, reviewed blueprint and revisions/create-only guards; partial
results are saved for safe retry. Interactive Character sheets target only the
logged-in user's own User page after preview/confirmation. They replace one
managed Character (Server) block, preserving unrelated content and other sheets.
Old talk-page sheets are not moved or deleted, and destination changes need a
fresh review. Local PNG copy/save does not upload an image. Ordinary gameplay,
queueing and screenshots never publish an article edit automatically.

Version 0.9.8 adds a separate minimal kill/loot observation outbox. Its
clearly labeled Settings option defaults on and controls collection and upload.
While enabled, fresh structured events are retained in a private SQLite outbox
without a lifetime count cap. A dedicated worker reads bounded batches without
loading the backlog into the UI process. While the app runs and the user is
logged in through EoZ, pending records upload automatically after startup/login,
with paced continuations, account-bound receipts and persisted retry/backoff.
Opting out stops collection/upload and retains pending records. Raw logs, chat,
account/actor identifiers, filesystem paths, coordinates and screenshots are not
accepted as event fields. A separate default-off **Include character name
publicly with drop observations** option can attach the registered active
Character Select name when it matches the detected character and the wiki
advertises support. It applies only to new events and does not rewrite queued
records or recover historical names. Turning the option off does not erase names
already queued. The native service retains immutable named batches when a server
cannot accept them. The former JSON outbox is preserved with a private backup
before transactional migration. This archive is separate from reviewed attributed
article edits and cannot establish drop probabilities or unseen zero drops.
Wiki API/schema activation remains a separate release gate.

The embedded Zone Viewer receives bounded, read-only access to supported zone/map files under the selected folder. Its parsed/cached data is maintained by the viewer runtime and is never written back into the EverQuest installation.

The native Map can lazily embed that viewer for Top/First modes. Its isolated
session permits only packaged viewer resources and bounded read-only zone/map
files, denying log/configuration endpoints and mutations. This camera preview
does not set the logged player position or send game input. Other panels keep
their no-frame/no-file bridge. Hiding Map or returning to its line map releases
the extra scene.

Remote structured knowledge arrives from GitHub as a static gzip data pack originally generated on EQLWiki. The app verifies the published SHA-256 before replacing the previous local pack.

Application updates use a separate bounded release check and SHA-256-verified
installer staged only in Eye of Zomm's own user-data directory. Automatic
downloads are opt-in. A newly completed verified Windows download starts a
cancellable five-second restart countdown. Cancelling preserves the staged
package for the explicit **Restart to install update** action; merely reopening
a previously staged package does not start another countdown. Either accepted
handoff revalidates the package, runs NSIS in silent upgrade mode and closes EoZ
only after Windows accepts the launch. NSIS relaunches the installed app afterward.
Windows security/elevation prompts remain under OS control.
The installer upgrades Eye of Zomm, preserving the existing profile and game files.

Linux uses the same bounded metadata, package-size and checksum verification.
Its explicit action opens only the verified package's download directory and
explains the manual AppImage/deb installation steps. It does not execute a
package manager, run NSIS, request root privileges or quit the app automatically.
The user's chosen native game/client directory remains read only.

Font preferences select a preset stack or a safely quoted installed family name
and a bounded base size. Only the trusted main window can enumerate installed
families. They are local presentation settings and do not fetch web fonts or
change game files.
