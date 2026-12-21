'use strict';

const electron = require('electron');
const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = electron;
const { configureLinuxRuntime } = require('./linux-runtime.cjs');
configureLinuxRuntime(app, { platform:process.platform, env:process.env });
// Keep the heavy cross-site map frame in its own Chromium renderer process.
app.commandLine?.appendSwitch('site-per-process');
const path = require('node:path');
const { createAppLog } = require('./app-log.cjs');
const APP_VERSION = app.getVersion();
const appLog = createAppLog({directory:path.join(app.getPath('userData'),'logs'),version:APP_VERSION,sourceRoot:path.join(__dirname,'..')});
let startupStage = 'profile';
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { atomicWriteJson:writeJsonAtomically } = require('./atomic-write-json.cjs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { URL } = require('node:url');
const { AppUpdater, isReleaseNotesUrl, launchSilentNsisInstaller } = require('./app-updater.cjs');
const { OverlayHost } = require('./overlay-host.cjs');
const { CompanionHost, CHANNEL:COMPANION_CHANNEL } = require('./companion-host.cjs');
const companionHost = new CompanionHost();
const {FeatureControls,CHANNEL:FEATURE_CHANNEL}=require('./feature-controls.cjs');
const { safeMapFile } = require('./overlay-map-policy.cjs');
const {viewerOrigin,viewerHost,allowViewerRequest,viewerHeaders}=require('./viewer-origin-policy.cjs');
const { DiscoveryHost } = require('./discovery-host.cjs');
const { DiscoveryCatalog } = require('./wiki-item-existence.cjs');
const { CaptureHost } = require('./capture-host.cjs');
const { AutomaticLogReader } = require('./automatic-log-reader.cjs');
const { readLogBytes } = require('./log-read-window.cjs');
const {LogContextHistory}=require('./log-context-history.cjs');
const { AutomaticLootSources } = require('./automatic-loot-sources.cjs');
const { ContributionIgnores, ContributionIgnoresHost, CHANGED:CONTRIBUTION_IGNORES_CHANGED } = require('./contribution-ignores.cjs');
const { WikiHost } = require('./wiki-host.cjs');
const { DropObservationHost } = require('./drop-observation-host.cjs');
const { createObservationStartup } = require('./drop-observation-startup.cjs');
const { IconFinderHost } = require('./icon-finder-host.cjs');
const { RendererDrain } = require('./renderer-drain.cjs');
const { ShareHost } = require('./share-host.cjs');
const { CharacterStorage } = require('./character-storage.cjs');
const { ProfilePreferences, PREFERENCE_KEYS } = require('./profile-preferences.cjs');
const { readLegacyPreferences } = require('./legacy-preferences.cjs');
const { CharacterRepository } = require('./character-repository.cjs');
const { InventoryFileHost } = require('./inventory-file-host.cjs');
const { AchievementFileHost } = require('./achievement-file-host.cjs');
const { installLocalFontPermissions } = require('./font-permissions.cjs');
const { normalizeWindowPlacement, WindowPlacement } = require('./window-placement.cjs');
const {
    inferEqRootPath,
    isEqLogName,
    isPathInside,
    resolveConfiguredLog
} = require('./log-selection.cjs');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 53147;
const INITIAL_TAIL_BYTES = 512 * 1024;
const MAX_READ_BYTES = 2 * 1024 * 1024;
const PACK_MANIFEST_URL = 'https://raw.githubusercontent.com/Maergoth/EQL-EOZ/dataset/manifest.json';
const PACK_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const MAX_PACK_MANIFEST_BYTES = 64 * 1024;
const MAX_PACK_DOWNLOAD_BYTES = 128 * 1024 * 1024;
const MAX_PACK_JSON_BYTES = 512 * 1024 * 1024;
const MAX_API_REQUEST_BYTES = 64 * 1024;
const MAX_EQ_FILE_BYTES = 128 * 1024 * 1024;
const MAX_EQ_FILE_COUNT = 50000;
const SUPPORTED_EQ_EXTENSIONS = new Set(['.s3d', '.eqg', '.txt', '.eff', '.xmi', '.emt', '.zon']);

let server = null;
let windowRef = null, mapMemoryTimer = null;
let port = DEFAULT_PORT;
let appUpdater = null;
let overlayHost = null;
let featureControls=null,featureRegistry=null;
const featureEnabled=id=>featureControls?featureControls.enabled(id):false;
const featureLease=id=>featureControls?featureControls.lease(id):()=>false;
let discoveryHost = null;
let captureHost = null;
let automaticLogReader = null;
const logContextHistory=new LogContextHistory();
let servedLogPath='';
let automaticLootSources = null;
let contributionIgnores = null;
let contributionIgnoresHost = null;
let automaticCatalog = null;
let wikiHost = null;
let observationHost = null;
let iconFinderHost = null;
let rendererDrain = null;
let reloading = false;
let shareHost = null;
let characterStorage = null;
let profilePreferences = null;
let firstPreferenceRead = null;
let preferencesDialog = null;
let characterRepository = null;
let inventoryFileHost = null;
let achievementFileHost = null;
let quitting = false;
let sessionNeedsReload = false;
let windowPlacement = null;
let pendingInitialMaximize = false;
let desktopSettings = { minimizeToTray:false, startMinimized:false };
let configWriteQueue = Promise.resolve();
let quitFlush = null;
let quitReady = false;
let dataPackSyncPromise = null;
let dataPackRefreshTimer = null;
let dataPackRefreshEnabled = false;
let dataPackCheckStartedUtc = '';
let nextDataPackCheckUtc = '';
let rendererStartupTimer = null;
let windowRecoveryPrompt = null;
let watchedViewerProcess = null;
let lastLogAvailability;

function recordStartupStage(stage) {
    startupStage=stage;
    appLog.record('app.startup.stage',{stage});
}

function recordLogAvailability(available) {
    if(lastLogAvailability===available)return;
    lastLogAvailability=available;
    appLog.record(available?'log.ready':'log.missing',{stage:'game-log'});
}

function syncMapDiagnostics() {
    clearInterval(mapMemoryTimer);
    mapMemoryTimer=null;
    if(!featureEnabled('map')||!windowRef)return;
    mapMemoryTimer=setInterval(()=>recordRendererMemory(windowRef,'map-viewer'),5000);
    mapMemoryTimer.unref();
}
function recordRendererMemory(window, stage = 'renderer') {
    try {
        if (window.isDestroyed() || window.webContents.isCrashed()) return;
        const owner = window.webContents.mainFrame;
        const frame = stage === 'map-viewer' ? owner.frames.find(frame =>
            frame.url === `${viewerOrigin(port)}/zoneviewer/viewer.html?isolated=1` && frame.osProcessId !== owner.osProcessId
        ) : owner;
        const pid = frame?.osProcessId;
        if (!pid) return;
        const memory = app.getAppMetrics().find(metric => metric.pid === pid)?.memory;
        if (!memory) return;
        appLog.record('renderer.memory', {
            stage,
            workingSetKiB: memory.workingSetSize,
            peakWorkingSetKiB: memory.peakWorkingSetSize,
            privateKiB: memory.privateBytes
        });
    } catch { /* Renderer diagnostics must remain optional during process exit. */ }
}

async function openAppLogs() {
    if(!appLog.filePath)return {ok:false};
    const error=await shell.openPath(path.dirname(appLog.filePath)).catch(()=>true);
    return {ok:!error};
}

function dismissWindowRecovery() {
    const prompt = windowRecoveryPrompt;
    windowRecoveryPrompt = null;
    prompt?.abort();
}

async function offerWindowRecovery(window, message) {
    if (windowRecoveryPrompt || quitting || window !== windowRef || window.isDestroyed() || !window.isVisible() || window.isMinimized()) return;
    const prompt = new AbortController();
    windowRecoveryPrompt = prompt;
    let choice;
    try {
        choice = await dialog.showMessageBox(window, {
            type: 'warning',
            title: 'Eye of Zomm needs attention',
            message,
            detail: 'Reload the window to try again. If the problem returns, open the app logs and share eye-of-zomm.log with support.',
            buttons: ['Reload window', 'Open app logs', 'Dismiss'],
            defaultId: 0,
            cancelId: 2,
            signal: prompt.signal
        });
    } catch {
        return;
    } finally {
        if (windowRecoveryPrompt === prompt) windowRecoveryPrompt = null;
    }
    if (prompt.signal.aborted || quitting || window !== windowRef || window.isDestroyed()) return;
    if (choice.response === 0) {
        if (sessionNeedsReload) showMainWindow();
        else await reloadMainWindow();
    } else if (choice.response === 1) {
        await openAppLogs();
    }
}

function rendererLogSource(value) {
    if(typeof value!=='string'||value.length>512)return undefined;
    try {
        const url=new URL(value);
        if(url.origin===`http://${HOST}:${port}`)return url.pathname==='/'?'app/index.html':`app${url.pathname}`;
    } catch {}
    return undefined;
}

function watchViewerProcess(){
    try{
        const contents=windowRef?.webContents,mainPid=contents?.getOSProcessId();
        const frame=contents?.mainFrame.framesInSubtree.find(frame=>frame.url===`${viewerOrigin(port)}/zoneviewer/viewer.html?isolated=1`);
        const pid=frame?.osProcessId;
        if(!pid||pid===mainPid)return false;
        const metric=app.getAppMetrics().find(metric=>metric.pid===pid&&metric.type==='Tab');
        if(!metric||!Number.isFinite(metric.creationTime))return false;
        watchedViewerProcess={pid,creationTime:metric.creationTime};return true;
    }catch{return false;}
}

async function stopViewerProcess(){
    if(!watchedViewerProcess)watchViewerProcess();
    const watched=watchedViewerProcess;watchedViewerProcess=null;
    if(!watched)return false;
    try{
        // Never accept a renderer-supplied PID. Creation time also prevents a
        // stale, detached frame from targeting a recycled operating-system PID.
        if(watched.pid===windowRef?.webContents.getOSProcessId())return false;
        const stillOwned=()=>app.getAppMetrics().some(metric=>metric.pid===watched.pid&&metric.type==='Tab'&&metric.creationTime===watched.creationTime);
        if(!stillOwned())return false;
        process.kill(watched.pid);
        // Windows can acknowledge the signal while Chromium still owns the old Tab.
        const deadline=Date.now()+2000;
        do {
            await new Promise(resolve=>setTimeout(resolve,25));
            if(!stillOwned())return true;
        } while(Date.now()<deadline);
        // A later watchdog Retry can still target this detached process.
        if(!watchedViewerProcess)watchedViewerProcess=watched;
        return false;
    }catch{return false;}
}

function getAppUpdater() {
    if (!appUpdater) appUpdater = new AppUpdater({
        version:APP_VERSION,
        cacheDirectory:path.join(userDataDir(), 'app-updates'),
        isPackaged:app.isPackaged,
        linuxPackage:process.env.APPIMAGE ? 'AppImage' : 'deb',
        onDiagnostic:(event, details) => appLog.record(event, details),
        launchInstaller:target => process.platform === 'linux' ? shell.openPath(path.dirname(target))
            : launchSilentNsisInstaller(target, { installDirectory:path.dirname(process.execPath) }),
        onInstallerLaunched:() => app.quit()
    });
    return appUpdater;
}

function rootDir() {
    return path.join(__dirname, '..');
}

function appRoot() {
    return path.join(rootDir(), 'app');
}

function userDataDir() {
    return app.getPath('userData');
}

function configPath() {
    return path.join(userDataDir(), 'eye-of-zomm-config.json');
}

function packStatePath() {
    return path.join(userDataDir(), 'eye-of-zomm-pack-state.json');
}

function overlayPreferencesPath() {
    return path.join(userDataDir(), 'eye-of-zomm-overlays.json');
}

function windowPlacementPath() { return path.join(userDataDir(),'eye-of-zomm-window.json'); }

function windowSettings(config = desktopSettings) {
    return { minimizeToTray:config.minimizeToTray === true, startMinimized:config.startMinimized === true,
        trayAvailable:Boolean(overlayHost?.tray) };
}

function showMainWindow(focus = true) {
    if (!windowRef || windowRef.isDestroyed()) return;
    if (sessionNeedsReload) {
        sessionNeedsReload = false;
        overlayHost?.noteSessionRestart();
        // Recovery is explicit through Open Eye of Zomm, the tray, or the
        // recovery shortcut. Reload only the app-owned root, never a frame URL.
        // Active timers restore from their saved deadlines; parse history is
        // reconstructed from the available log tail by the new session owner.
        void windowRef.loadURL(`http://${HOST}:${port}/`).catch(error => {
            appLog.record('window.load-failed',{stage:'renderer',error});
            sessionNeedsReload = true;
            overlayHost?.markSessionUnavailable();
        });
    }
    if (windowRef.isMinimized()) windowRef.restore();
    windowPlacement?.restoreBounds();
    if (pendingInitialMaximize) { pendingInitialMaximize=false;windowRef.maximize(); }
    windowRef.show();
    if (focus) windowRef.focus();
}

async function reloadMainWindow(url=`http://${HOST}:${port}/`) {
    if(reloading||quitting||!windowRef||windowRef.isDestroyed())return;
    reloading=true;
    try{
        if(rendererDrain && !await rendererDrain.drain()){rendererDrain.resume();dialog.showErrorBox('Eye of Zomm could not save pending changes','The current page has been kept open. Check available disk space, then try again.');return;}
        await windowRef.loadURL(url);
    }catch(error){appLog.record('window.load-failed',{stage:'renderer',error});sessionNeedsReload=true;overlayHost?.markSessionUnavailable();}
    finally{reloading=false;}
}

function productionPackPath() {
    return path.join(userDataDir(), 'data', 'eye-of-zomm-pack.json');
}

function bundledBootstrapPath() {
    return path.join(appRoot(), 'data', 'eye-of-zomm-pack.bootstrap.json');
}

async function ensureUserDirs() {
    await fsp.mkdir(path.dirname(productionPackPath()), { recursive: true });
}

async function readJson(filePath, fallback) {
    try {
        return JSON.parse(await fsp.readFile(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

async function atomicWriteJson(filePath, value) {
    await writeJsonAtomically(filePath, value);
}

async function readConfig() {
    const raw=await readJson(configPath(),{});
    const saved=raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const { alwaysOnTop:_retiredPin, ...current }=saved;
    return {
        eqRootPath: '',
        logPath: '',
        logSelection: 'automatic',
        ...current,
        screenReadingEnabled:saved.screenReadingEnabled === true,
        minimizeToTray:saved.minimizeToTray === true,
        startMinimized:saved.startMinimized === true
    };
}

function updateConfig(values) {
    const operation=configWriteQueue.catch(()=>{}).then(async()=>{
        const config=await readConfig(), next={...config,...values};
        if(['eqRootPath','logPath','logSelection'].some(key=>Object.hasOwn(values,key)&&config[key]!==next[key])){automaticLogReader?.reset();logContextHistory.reset();servedLogPath='';}
        delete next.alwaysOnTop;
        await atomicWriteJson(configPath(),next);
        desktopSettings=windowSettings(next);
        return next;
    });
    configWriteQueue=operation;
    return operation;
}

async function resolveLogPath(config) {
    const started=Date.now();
    const warning=setTimeout(()=>appLog.record('log.lookup-slow',{stage:'log-discovery',durationMs:Date.now()-started}),2000);
    warning.unref?.();
    try{return await resolveConfiguredLog(config||await readConfig(),fsp,error=>appLog.record('log.info-failed',{stage:'log-discovery',error}));}
    finally{clearTimeout(warning);}
}

async function selectEqRoot() {
    const config = await readConfig();
    const knownRoot = String(config.eqRootPath || inferEqRootPath(config.logPath));
    const standardLegendsRoot = process.platform === 'win32' && fs.existsSync('C:\\EverQuest Legends')
        ? 'C:\\EverQuest Legends'
        : '';
    appLog.record('log.choose',{stage:'game-folder'});
    const result = await dialog.showOpenDialog(windowRef || undefined, {
        title: knownRoot ? 'Change EverQuest Legends folder' : 'Choose your EverQuest Legends folder',
        message: 'Choose the folder that contains Logs, Maps, and the EverQuest game files.',
        buttonLabel: 'Use this folder',
        defaultPath: knownRoot || standardLegendsRoot || undefined,
        properties: ['openDirectory', 'dontAddToRecent']
    });
    if (result.canceled || !result.filePaths[0]) {
        appLog.record('log.choose',{stage:'game-folder',reason:'cancelled'});
        return { canceled: true, config };
    }
    const eqRootPath = path.resolve(inferEqRootPath(result.filePaths[0]));
    const next = await updateConfig({ eqRootPath, logPath: '', logSelection: 'automatic' });
    appLog.record('log.choose',{stage:'game-folder',reason:'selected'});
    return { canceled: false, config: next, logPath: await resolveLogPath(next) };
}

async function selectLogFile() {
    appLog.record('log.choose',{stage:'log-discovery'});
    const config = await readConfig();
    const current = await resolveLogPath(config);
    appLog.record('log.choose',{stage:'log-picker'});
    const result = await dialog.showOpenDialog(windowRef || undefined, {
        title: 'Choose a specific EverQuest log',
        buttonLabel: 'Use this log',
        defaultPath: current ? path.dirname(current) : (config.eqRootPath || undefined),
        properties: ['openFile', 'dontAddToRecent'],
        filters: [{ name: 'EverQuest logs', extensions: ['txt'] }]
    });
    if (result.canceled || !result.filePaths[0]) {
        appLog.record('log.choose',{stage:'log-picker',reason:'cancelled'});
        return '';
    }
    const logPath = path.resolve(result.filePaths[0]);
    if (!isEqLogName(path.basename(logPath))) {
        await dialog.showMessageBox(windowRef || undefined, {
            type: 'warning',
            title: 'Not an EverQuest log',
            message: 'Choose a file named eqlog_*.txt.'
        });
        return '';
    }
    await updateConfig({
        eqRootPath: inferEqRootPath(logPath),
        logPath,
        logSelection: 'manual'
    });
    appLog.record('log.choose',{stage:'log-picker',reason:'selected'});
    return logPath;
}

async function useAutomaticLogSelection() {
    const config = await updateConfig({ logPath: '', logSelection: 'automatic' });
    appLog.record('log.choose',{stage:'log-discovery',reason:'automatic'});
    return resolveLogPath(config);
}

async function readPackState() {
    return readJson(packStatePath(), {
        lastCheckUtc: '',
        lastSuccessUtc: '',
        lastUpdatedUtc: '',
        generatedAtUtc: '',
        version: '',
        lastStatus: 'never',
        lastError: ''
    });
}

async function savePackState(state) {
    await atomicWriteJson(packStatePath(), state);
}

async function fetchWithTimeout(url, timeoutMs, readResponse) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            cache: 'no-store',
            headers: {
                'User-Agent': `EQLWiki-EyeOfZomm/${APP_VERSION}`,
                'Cache-Control': 'no-cache'
            }
        });
        // fetch resolves when headers arrive; keep the deadline active until
        // the caller has consumed the response body as well.
        return await readResponse(response);
    } finally {
        clearTimeout(timer);
    }
}

async function readResponseBytes(response, maxBytes) {
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxBytes) {
        void response.body?.cancel().catch(() => {});
        throw new Error('Eye of Zomm data download is unexpectedly large.');
    }
    if (!response.body) return Buffer.alloc(0);

    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                void reader.cancel().catch(() => {});
                throw new Error('Eye of Zomm data download exceeded the size limit.');
            }
            chunks.push(Buffer.from(value));
        }
        return Buffer.concat(chunks, size);
    } finally {
        reader.releaseLock();
    }
}

function validatePack(pack) {
    return Boolean(
        pack &&
        Number(pack.meta?.schemaVersion) >= 3 &&
        Array.isArray(pack.zones) &&
        Array.isArray(pack.npcs) &&
        pack.npcs.every(npc => {
            const names = npc?.spellLoot;
            return names === undefined || (Array.isArray(names) && names.length <= 512 &&
                names.every(name => typeof name === 'string' && name.length <= 240 &&
                    /^Spell: (?!\s)(?!.*\s$)[^\x00-\x1f<>\[\]{}|]+$/.test(name)) &&
                new Set(names).size === names.length);
        }) &&
        Array.isArray(pack.items)
    );
}

function dataPackRefreshState(state = {}) {
    return { ...state, lastCheckUtc:dataPackCheckStartedUtc || state.lastCheckUtc || '',
        checking:Boolean(dataPackSyncPromise), nextCheckUtc:nextDataPackCheckUtc,
        refreshIntervalMs:PACK_REFRESH_INTERVAL_MS };
}

function scheduleDataPackRefresh() {
    clearTimeout(dataPackRefreshTimer);
    dataPackRefreshTimer = null;
    nextDataPackCheckUtc = '';
    if (!dataPackRefreshEnabled || quitting) return;
    nextDataPackCheckUtc = new Date(Date.now() + PACK_REFRESH_INTERVAL_MS).toISOString();
    dataPackRefreshTimer = setTimeout(() => {
        dataPackRefreshTimer = null;
        nextDataPackCheckUtc = '';
        void updateStaticDataPack(false).catch(error => console.warn('[Eye of Zomm] data sync:', error));
    }, PACK_REFRESH_INTERVAL_MS);
    dataPackRefreshTimer.unref?.();
}

function startDataPackRefresh() {
    if (dataPackRefreshEnabled) return dataPackSyncPromise || Promise.resolve();
    dataPackRefreshEnabled = true;
    return updateStaticDataPack(false);
}

function stopDataPackRefresh() {
    dataPackRefreshEnabled = false;
    clearTimeout(dataPackRefreshTimer);
    dataPackRefreshTimer = null;
    nextDataPackCheckUtc = '';
}

function updateStaticDataPack(force = false) {
    // Startup, hourly and manual requests share the same transfer and atomic
    // commit. A click during a running check joins it rather than queueing a
    // second download or overwriting its state with an older result.
    if (dataPackSyncPromise) return dataPackSyncPromise;
    clearTimeout(dataPackRefreshTimer);
    dataPackRefreshTimer = null;
    nextDataPackCheckUtc = '';
    dataPackCheckStartedUtc = new Date().toISOString();
    dataPackSyncPromise = performStaticDataPackUpdate(force).then(result => {
        dataPackSyncPromise = null;
        scheduleDataPackRefresh();
        return { ...result, dataPack:dataPackRefreshState(result.dataPack) };
    }, error => {
        dataPackSyncPromise = null;
        scheduleDataPackRefresh();
        throw error;
    });
    return dataPackSyncPromise;
}

async function performStaticDataPackUpdate(force = false) {
    const started = Date.now();
    let outcome = 'unavailable', failure;
    appLog.record('dataset.refresh-start',{stage:'pack-refresh',status:'started'});
    const phase = async (stage, task) => {
        const at = Date.now();
        appLog.record('dataset.refresh-stage',{stage,status:'started'});
        try {
            const result = await task();
            appLog.record('dataset.refresh-stage',{stage,status:'complete',durationMs:Math.max(0,Date.now()-at)});
            return result;
        } catch(error) {
            appLog.record('dataset.refresh-stage',{stage,status:'failed',durationMs:Math.max(0,Date.now()-at),error});
            throw error;
        }
    };
    try {
        const state = await phase('pack-prepare',async()=>{await ensureUserDirs();return readPackState();});
        const now = new Date();

        state.lastCheckUtc = now.toISOString();

        try {
            const manifest = await phase('pack-manifest',()=>fetchWithTimeout(PACK_MANIFEST_URL, 8000, async response => {
                if (!response.ok) throw new Error(`Manifest HTTP ${response.status}`);
                const bytes = await readResponseBytes(response, MAX_PACK_MANIFEST_BYTES);
                return JSON.parse(bytes.toString('utf8'));
            }));

            if (!manifest?.version || !manifest?.pack) {
                throw new Error('Eye of Zomm dataset manifest is missing version or pack.');
            }
            const packName = String(manifest.pack);
            if (!/^[A-Za-z0-9._-]+\.json\.gz$/.test(packName)) {
                throw new Error('Eye of Zomm dataset manifest contains an invalid pack filename.');
            }
            if (!/^[a-f0-9]{64}$/i.test(String(manifest.sha256 || ''))) {
                throw new Error('Eye of Zomm dataset manifest is missing a valid SHA-256 checksum.');
            }

            if (!fs.existsSync(productionPackPath()) && fs.existsSync(bundledBootstrapPath())) {
                const bundled = await phase('pack-cache',()=>readJson(bundledBootstrapPath(), null));
                if (validatePack(bundled) && String(bundled.meta?.manifestVersion || '') === String(manifest.version)) {
                    state.version = String(manifest.version);
                    state.lastStatus = 'bundled-current';
                    state.lastError = '';
                    state.lastSuccessUtc = new Date().toISOString();
                    state.generatedAtUtc = String(bundled.meta?.generatedAt || '');
                    await savePackState(state);
                    outcome = 'bundled-current';
                    return { ok: true, skipped: true, status: 'bundled-current', version: state.version, productionPack: false, bundledPack: true, dataPack:state };
                }
            }

            if (
                String(state.version || '') === String(manifest.version) &&
                fs.existsSync(productionPackPath())
            ) {
                const cached = await phase('pack-cache',()=>readJson(productionPackPath(), null));
                if (validatePack(cached) && String(cached.meta?.manifestVersion || '') === String(manifest.version)) {
                    state.lastStatus = 'current';
                    state.lastError = '';
                    state.lastSuccessUtc = new Date().toISOString();
                    state.generatedAtUtc = String(cached.meta?.generatedAt || '');
                    await savePackState(state);
                    outcome = 'current';
                    return { ok: true, skipped: true, status: 'current', version: state.version, productionPack: true, dataPack:state };
                }
            }

            const packUrl = new URL(packName, PACK_MANIFEST_URL).toString();
            const compressed = await phase('pack-download',()=>fetchWithTimeout(packUrl, 45000, async response => {
                if (!response.ok) throw new Error(`Pack HTTP ${response.status}`);
                return readResponseBytes(response, MAX_PACK_DOWNLOAD_BYTES);
            }));

            await phase('pack-checksum',()=>{
                const actual = crypto.createHash('sha256').update(compressed).digest('hex');
                if (actual.toLowerCase() !== String(manifest.sha256).toLowerCase()) {
                    throw new Error('Downloaded Eye of Zomm data pack failed SHA-256 verification.');
                }
            });

            const jsonBuffer = await phase('pack-decompress',()=>zlib.gunzipSync(compressed, { maxOutputLength:MAX_PACK_JSON_BYTES }));
            const decoded = await phase('pack-parse',()=>{
                const value = JSON.parse(jsonBuffer.toString('utf8'));
                if (!validatePack(value)) throw new Error('Downloaded Eye of Zomm data pack has an invalid schema.');
                return value;
            });
            decoded.meta = { ...(decoded.meta || {}), manifestVersion: String(manifest.version), cachedByDesktop: true };

            const target = productionPackPath();
            const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
            await phase('pack-write',async()=>{
                await fsp.writeFile(tmp, JSON.stringify(decoded), 'utf8');
                await fsp.rename(tmp, target);
            });

            state.version = String(manifest.version);
            state.lastStatus = 'updated';
            state.lastError = '';
            state.lastSuccessUtc = new Date().toISOString();
            state.lastUpdatedUtc = state.lastSuccessUtc;
            state.generatedAtUtc = String(decoded.meta?.generatedAt || '');
            await savePackState(state);
            outcome = 'updated';

            return { ok: true, skipped: false, status: 'updated', version: state.version, productionPack: true, dataPack:state };
        } catch (error) {
            failure = error;
            appLog.record('dataset.refresh-failed',{stage:'pack-refresh',error});
            state.lastStatus = 'unavailable';
            state.lastError = String(error?.message || error);
            await savePackState(state);
            return {
                ok: false,
                skipped: false,
                status: 'unavailable',
                version: String(state.version || ''),
                productionPack: fs.existsSync(productionPackPath()),
                dataPack:state,
                error: state.lastError
            };
        }
    } catch(error) {
        failure = error;
        throw error;
    } finally {
        appLog.record('dataset.refresh-finished',{stage:'pack-refresh',status:outcome,durationMs:Math.max(0,Date.now()-started),error:failure});
    }
}

async function readLogWindow(offsetValue) {
    const logPath = await resolveLogPath();
    if (!logPath || !fs.existsSync(logPath)) {
        recordLogAvailability(false);
        automaticLogReader?.reset();
        logContextHistory.reset();servedLogPath='';
        return { logPath, logExists: false, startOffset: 0, newOffset: 0, reset: true, text: '' };
    }

    const handle = await fsp.open(logPath, 'r').catch(error=>{automaticLogReader?.reset();throw error;});
    recordLogAvailability(true);
    try {
        const stat = await handle.stat();
        const length = stat.size;
        let offset = servedLogPath===logPath?Number(offsetValue)||0:0;
        let reset = false;

        if (offset <= 0 || offset > length) {
            offset = Math.max(0, length - INITIAL_TAIL_BYTES);
            reset = true;
        }

        const startOffset = offset;
        const { bytesRead, text } = await readLogBytes(handle, { startOffset, length, maxBytes:MAX_READ_BYTES });

        const result = {
            logPath,
            logExists: true,
            startOffset,
            newOffset: startOffset + bytesRead,
            length,
            reset,
            text
        };
        if(reset){
            const catalog=featureRegistry.needsCatalog(featureControls.features)?await automaticWikiCatalog():{};
            const prefix=logContextHistory.prefix({logPath,startOffset,zones:catalog.zones||[]}),generation=logContextHistory.generation;
            result.logContext=await prefix;
            if(generation!==logContextHistory.generation)return{logPath,logExists:true,stale:true};
            const current=await fsp.stat(logPath).catch(()=>null);
            if(!current||current.ino!==stat.ino||current.dev!==stat.dev||current.birthtimeMs!==stat.birthtimeMs||current.size<length||await resolveLogPath()!==logPath){servedLogPath='';return{logPath,logExists:true,startOffset:0,newOffset:0,reset:true,text:'',logContext:null};}
        }
        servedLogPath=logPath;
        // Only actual configured-file bytes authorize automatic source edits.
        // Renderer-proposed log observations continue to populate local drafts.
        if(featureEnabled('contributions'))await automaticLogReader?.ingest(result).catch(()=>{});
        return result;
    } finally {
        await handle.close();
    }
}

async function automaticWikiCatalog(){
    const installed=productionPackPath(),file=fs.existsSync(installed)?installed:bundledBootstrapPath();
    const stat=await fsp.stat(file).catch(()=>null);
    if(!stat)return {};
    const key=`${file}:${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    if(automaticCatalog?.key===key)return automaticCatalog.promise;
    const promise=readJson(file,null).then(value=>{
        if(!value&&automaticCatalog?.promise===promise)automaticCatalog=null;
        return value||{};
    });
    automaticCatalog={key,promise};
    return promise;
}

function getContributionIgnores(){
    if(!contributionIgnores)contributionIgnores=new ContributionIgnores({stateDir:userDataDir(),getCatalog:automaticWikiCatalog});
    return contributionIgnores;
}

async function eqFileManifest() {
    featureControls.assert('map');const current=featureLease('map');
    const config = await readConfig();
    const root = String(config.eqRootPath || '');
    if (!root) return { rootName: '', files: [] };

    const rootReal = await fsp.realpath(root).catch(() => '');
    if (!rootReal) return { rootName: path.basename(root), files: [] };
    const files = [];

    async function walk(directory, relativeDirectory = '', depth = 0, insideMaps = false) {
        if (files.length >= MAX_EQ_FILE_COUNT) return;
        let entries;
        try {
            entries = await fsp.readdir(directory, { withFileTypes: true });
        } catch {
            return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name));

        for (const entry of entries) {
            if (files.length >= MAX_EQ_FILE_COUNT) break;
            const fullPath = path.join(directory, entry.name);
            const relativePath = relativeDirectory ? path.join(relativeDirectory, entry.name) : entry.name;
            if (entry.isSymbolicLink()) continue;
            if (entry.isDirectory()) {
                const nextInsideMaps = insideMaps || /^maps$/i.test(entry.name);
                const allowedTopDirectory = depth === 0 && /^(resources|assets|maps)$/i.test(entry.name);
                if ((nextInsideMaps && depth < 7) || allowedTopDirectory) {
                    await walk(fullPath, relativePath, depth + 1, nextInsideMaps);
                }
                continue;
            }
            if (!entry.isFile() || !SUPPORTED_EQ_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
            let stat;
            try { stat = await fsp.stat(fullPath); } catch { continue; }
            if (stat.size > MAX_EQ_FILE_BYTES) continue;
            files.push({
                path: relativePath.split(path.sep).join('/'),
                size: stat.size,
                lastModified: Math.floor(stat.mtimeMs)
            });
        }
    }

    await walk(rootReal);
    if(!current())throw Error('Map was disabled while files were being read.');
    return { rootName: path.basename(rootReal), files, truncated: files.length >= MAX_EQ_FILE_COUNT };
}

async function readEqFile(relativeValue, {mapOnly=false} = {}) {
    featureControls.assert('map');const current=featureLease('map');
    const config = await readConfig();
    const root = String(config.eqRootPath || '');
    const relative = String(relativeValue || '').replace(/\\/g, '/');
    if (!root || !relative || path.posix.isAbsolute(relative) || relative.split('/').includes('..')) return null;
    if (!SUPPORTED_EQ_EXTENSIONS.has(path.extname(relative).toLowerCase())) return null;

    const candidate = path.resolve(root, ...relative.split('/'));
    if (!isPathInside(root, candidate)) return null;
    const [rootReal, candidateReal] = await Promise.all([
        fsp.realpath(root).catch(() => ''),
        fsp.realpath(candidate).catch(() => '')
    ]);
    if (!rootReal || !candidateReal || !isPathInside(rootReal, candidateReal)) return null;
    // Map's optional 3D frame has no log-reading capability, including through
    // a guessed Maps junction/symlink that resolves elsewhere in the game root.
    if (mapOnly && !safeMapFile(path.relative(rootReal, candidateReal).split(path.sep).join('/'))) return null;
    const stat = await fsp.stat(candidateReal).catch(() => null);
    if (!stat?.isFile() || stat.size > MAX_EQ_FILE_BYTES) return null;
    const bytes=await fsp.readFile(candidateReal);if(!current())throw Error('Map was disabled while the file was being read.');return bytes;
}

function mimeType(filePath) {
    switch (path.extname(filePath).toLowerCase()) {
        case '.html': return 'text/html; charset=utf-8';
        case '.js': return 'text/javascript; charset=utf-8';
        case '.css': return 'text/css; charset=utf-8';
        case '.json': return 'application/json; charset=utf-8';
        case '.svg': return 'image/svg+xml';
        case '.png': return 'image/png';
        case '.jpg': case '.jpeg': return 'image/jpeg';
        case '.woff2': return 'font/woff2';
        default: return 'application/octet-stream';
    }
}

function sendJson(res, status, value) {
    const body = Buffer.from(JSON.stringify(value));
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'no-referrer'
    });
    res.end(body);
}

function sendBuffer(req, res, status, contentType, body, cacheControl = 'no-store', extraHeaders = {}) {
    const headers={
        'Content-Type': contentType,
        'Content-Length': body.length,
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; frame-src 'self' ${viewerOrigin(port)}; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`,
        ...extraHeaders
    };
    for(const key of Object.keys(headers))if(headers[key]===null)delete headers[key];
    res.writeHead(status,headers);
    if (req.method === 'HEAD') res.end();
    else res.end(body);
}

function safeStaticPath(urlPath) {
    const decoded = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
    const relative = decoded.replace(/^\/+/, '');
    const candidate = path.resolve(appRoot(), relative);
    const base = path.resolve(appRoot());
    if (candidate !== base && !candidate.startsWith(`${base}${path.sep}`)) return null;
    return candidate;
}

function cachedPackFileRevision(stat) {
    return stat?.isFile() ? `${stat.mtimeMs}:${stat.size}` : '';
}

async function apiInfo() {
    const logPath = await resolveLogPath();
    const state = await readPackState();
    const config = await readConfig();
    const packFileRevision = cachedPackFileRevision(await fsp.stat(productionPackPath()).catch(() => null));
    const logExists=Boolean(logPath&&fs.existsSync(logPath));
    recordLogAvailability(logExists);
    return {
        version: APP_VERSION,
        server: `${HOST}:${port}`,
        logPath,
        logExists,
        eqRootPath: String(config.eqRootPath || inferEqRootPath(logPath)),
        eqRootExists: Boolean(config.eqRootPath && fs.existsSync(config.eqRootPath)),
        logSelection: config.logSelection === 'manual' ? 'manual' : 'automatic',
        safety: 'log/local-file reads only; optional static wiki data pack',
        dataPack: dataPackRefreshState(state),
        productionPack: Boolean(packFileRevision),
        packFileRevision,
        windowState: windowSettings(config),
        desktop: true
    };
}

function validRequestHost(req) {
    return String(req.headers.host || '').toLowerCase() === `${HOST}:${port}`||viewerHost(req.headers.host,port);
}

async function requestViewer(req,res){
    const url=new URL(req.url,viewerOrigin(port));
    if(!allowViewerRequest(url,req.method))return sendJson(res,403,{error:'Only local map assets are available.'});
    if(!featureEnabled('map'))return sendJson(res,403,{error:'Live Map is disabled in Settings.'});
    if(url.pathname==='/api/eq-files'){
        const manifest=await eqFileManifest();
        return sendJson(res,200,{...manifest,files:manifest.files.filter(file=>safeMapFile(file.path))});
    }
    if(url.pathname==='/api/eq-file'){
        const body=await readEqFile(url.searchParams.get('path'),{mapOnly:true});
        return body?sendBuffer(req,res,200,'application/octet-stream',body):sendJson(res,404,{error:'Local map asset not available.'});
    }
    const target=safeStaticPath(url.pathname),stat=target&&await fsp.stat(target).catch(()=>null);
    if(!stat?.isFile())return sendJson(res,404,{error:'Not found'});
    return sendBuffer(req,res,200,mimeType(target),await fsp.readFile(target),'no-store',viewerHeaders(`http://${HOST}:${port}`));
}

function trustedMutation(req, pathname) {
    if (!pathname.startsWith('/api/')) return false;
    return req.method === 'POST' &&
        req.headers['x-eye-of-zomm-request'] === '1' &&
        (!req.headers.origin || req.headers.origin === `http://${HOST}:${port}`);
}

async function requestHandler(req, res) {
    let pathname;
    try {
        if (!validRequestHost(req)) return sendJson(res, 403, { error: 'Forbidden host' });
        if(viewerHost(req.headers.host,port))return await requestViewer(req,res);
        const contentLength = Number(req.headers['content-length'] || 0);
        if (!Number.isFinite(contentLength) || contentLength > MAX_API_REQUEST_BYTES) {
            return sendJson(res, 413, { error: 'Request too large' });
        }

        const url = new URL(req.url, `http://${HOST}:${port}`);
        pathname = url.pathname;
        const isMutation = [
            '/api/select-eq-root', '/api/select-log', '/api/log/automatic',
            '/api/update-pack'
        ].includes(pathname);
        if (isMutation && !trustedMutation(req, pathname)) {
            return sendJson(res, req.method === 'POST' ? 403 : 405, { error: 'Trusted POST required' });
        }
        if (!isMutation && !['GET', 'HEAD'].includes(req.method)) {
            return sendJson(res, 405, { error: 'Method not allowed' });
        }

        if(['/api/eq-files','/api/eq-file'].includes(pathname)&&!featureEnabled('map'))return sendJson(res,403,{code:'feature-disabled',error:'Live Map is disabled in Settings.'});
        if (pathname === '/api/info') return sendJson(res, 200, await apiInfo());
        if (pathname === '/api/log') return sendJson(res, 200, await readLogWindow(url.searchParams.get('offset')));
        if (pathname === '/api/eq-files') return sendJson(res, 200, await eqFileManifest());
        if (pathname === '/api/eq-file') {
            const body = await readEqFile(url.searchParams.get('path'), {mapOnly:url.searchParams.get('surface') === 'overlay-map'});
            if (!body) return sendJson(res, 404, { error: 'EverQuest file not available' });
            return sendBuffer(req, res, 200, 'application/octet-stream', body, 'no-store');
        }
        if (pathname === '/api/select-eq-root') {
            await selectEqRoot();
            return sendJson(res, 200, await apiInfo());
        }
        if (pathname === '/api/select-log') {
            await selectLogFile();
            return sendJson(res, 200, await apiInfo());
        }
        if (pathname === '/api/log/automatic') {
            await useAutomaticLogSelection();
            return sendJson(res, 200, await apiInfo());
        }
        if (pathname === '/api/update-pack') {
            return sendJson(res, 200, await updateStaticDataPack(url.searchParams.get('force') === '1'));
        }

        // The production data pack lives in Electron's writable userData folder.
        if (pathname === '/data/eye-of-zomm-pack.json') {
            const handle = await fsp.open(productionPackPath(), 'r').catch(error => {
                if (error.code === 'ENOENT') return null;
                throw error;
            });
            if (!handle) return sendJson(res, 404, { error: 'No cached production pack' });
            try {
                // The open file may outlive an atomic replacement at its path.
                // Stamp the response with the revision of the bytes it contains.
                const revision = cachedPackFileRevision(await handle.stat());
                if (!revision) return sendJson(res, 404, { error: 'No cached production pack' });
                const body = await handle.readFile();
                return sendBuffer(req, res, 200, 'application/json; charset=utf-8', body, 'no-store', {
                    'X-Eye-Of-Zomm-Pack-Revision': revision
                });
            } finally {
                await handle.close();
            }
        }

        const target = safeStaticPath(pathname);
        if (!target) return sendJson(res, 400, { error: 'Bad path' });
        let stat;
        try { stat = await fsp.stat(target); } catch { return sendJson(res, 404, { error: 'Not found' }); }
        if (!stat.isFile()) return sendJson(res, 404, { error: 'Not found' });
        const body = await fsp.readFile(target);
        return sendBuffer(req, res, 200, mimeType(target), body, 'no-store');
    } catch (error) {
        if(pathname==='/api/info')appLog.record('log.info-failed',{stage:'log-discovery',error});
        if(pathname==='/api/log')appLog.record('log.read-failed',{stage:'log-read',error});
        if(['/api/select-log','/api/select-eq-root','/api/log/automatic'].includes(pathname))appLog.record('log.choose-failed',{stage:'log-picker',error});
        console.error('[Eye of Zomm] request error', error);
        return sendJson(res, 500, { error: 'Internal error' });
    }
}

async function startServer() {
    server = http.createServer((req, res) => void requestHandler(req, res));
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(DEFAULT_PORT, HOST, () => resolve());
    }).catch(async error => {
        if (error?.code !== 'EADDRINUSE' && error?.code !== 'EACCES') throw error;
        // The preferred port is occupied or denied. Let the OS choose a loopback port.
        await new Promise((resolve, reject) => {
            server.removeAllListeners('error');
            server.once('error', reject);
            server.listen(0, HOST, () => resolve());
        });
    });
    port = server.address().port;
}

function createWindow(config = {}, savedPlacement = {}) {
    desktopSettings=windowSettings(config);
    const placement=normalizeWindowPlacement(savedPlacement,electron.screen?.getAllDisplays?.() || []);
    pendingInitialMaximize=placement.maximized;
    windowRef = new BrowserWindow({
        ...placement.bounds,
        minWidth: Math.min(1024,placement.bounds.width),
        minHeight: Math.min(700,placement.bounds.height),
        title:`EQLWiki - Eye of Zomm v${APP_VERSION}`,
        icon: path.join(__dirname, '../app/assets/eye-of-zomm.png'),
        backgroundColor: '#08101b',
        frame: true,
        autoHideMenuBar: true,
        skipTaskbar: false,
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            autoplayPolicy: 'no-user-gesture-required',
            // This renderer is the sole log/session owner even when only
            // independent native overlays are visible.
            backgroundThrottling: false
        }
    });
    windowRef.setSkipTaskbar(false);
    installLocalFontPermissions({session:windowRef.webContents.session,origin:`http://${HOST}:${port}`,viewerOrigin:viewerOrigin(port),getMainWindow:()=>windowRef});
    windowPlacement=new WindowPlacement({window:windowRef,screen:electron.screen,initial:placement,
        getMaximized:()=>pendingInitialMaximize || windowRef?.isMaximized(),
        write:value=>atomicWriteJson(windowPlacementPath(),value)});

    const openApprovedExternalUrl = url => {
        try {
            const target = new URL(url);
            if ((target.protocol === 'https:' && ['eqlwiki.com', 'www.eqlwiki.com'].includes(target.hostname.toLowerCase())) ||
                url === 'https://github.com/Maergoth/EQL-EOZ' || url === 'https://github.com/Maergoth/EQL-EOZ/' || isReleaseNotesUrl(url)) {
                void shell.openExternal(target.toString());
            }
        } catch {}
    };

    windowRef.webContents.setWindowOpenHandler(({ url }) => {
        openApprovedExternalUrl(url);
        return { action: 'deny' };
    });
    windowRef.webContents.on('did-frame-navigate',(_event,url,_code,_text,isMainFrame)=>{
        if(!isMainFrame&&url===`${viewerOrigin(port)}/zoneviewer/viewer.html?isolated=1`)watchViewerProcess();
    });

    windowRef.webContents.on('will-navigate', (event, url) => {
        const localPrefix = `http://${HOST}:${port}/`;
        if (!url.startsWith(localPrefix)) {
            event.preventDefault();
            openApprovedExternalUrl(url);
        } else {
            event.preventDefault();void reloadMainWindow(url);
        }
    });
    windowRef.webContents.on('before-input-event',(event,input)=>{
        if(input.type==='keyDown'&&(input.key==='F5'||((input.control||input.meta)&&input.key.toLowerCase()==='r'))){event.preventDefault();void reloadMainWindow();}
    });

    windowRef.once('ready-to-show', () => {
        appLog.record('window.ready',{stage:'renderer'});
        if (desktopSettings.startMinimized) {
            if (desktopSettings.minimizeToTray && overlayHost?.tray) windowRef.hide();
            else windowRef.minimize();
        } else showMainWindow(false);
    });
    windowRef.on('minimize', event => {
        if (desktopSettings.minimizeToTray && overlayHost?.tray) { event?.preventDefault?.();windowRef.hide(); }
    });
    windowRef.on('restore', () => {
        // A taskbar restore can bypass Open main. Consume the saved initial
        // maximization here too, without adding a separate show/focus action.
        if (pendingInitialMaximize) { pendingInitialMaximize=false;windowRef.maximize(); }
    });
    windowRef.on('close', event => {
        void windowPlacement?.flush().catch(error=>console.warn('[Eye of Zomm] window placement:',error?.message));
        if (!quitting && overlayHost?.hasVisiblePanels() && overlayHost.hasRecoveryControl()) {
            event.preventDefault();
            windowRef.hide();
        } else if(!quitting) {
            event.preventDefault();app.quit();
        }
    });
    const mainWindow = windowRef;
    const memoryTimer = setInterval(() => recordRendererMemory(mainWindow), 30_000);
    memoryTimer.unref();
    syncMapDiagnostics();
    const unavailable = () => { sessionNeedsReload = true; overlayHost?.markSessionUnavailable();companionHost.revokeSnapshot(); };
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        clearTimeout(rendererStartupTimer);
        appLog.record('renderer.gone',{stage:'renderer',reason:details?.reason,exitCode:details?.exitCode});
        unavailable();
        const message = details?.reason === 'oom'
            ? 'The Eye of Zomm window ran out of memory.'
            : 'The Eye of Zomm window stopped working.';
        void offerWindowRecovery(mainWindow, message);
    });
    windowRef.webContents.on('render-process-gone',()=>rendererDrain?.reset());
    windowRef.webContents.on('render-process-gone', () => {discoveryHost?.clear();captureHost?.itemCheck?.cancel();void captureHost?.stop().catch(()=>{});});
    windowRef.webContents.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
        if (!(details.isMainFrame??isMainFrame)||(details.isSameDocument??isInPlace))return;
        dismissWindowRecovery();
        companionHost.revokeSnapshot();
        rendererDrain?.reset();discoveryHost?.clear();captureHost?.itemCheck?.cancel();void captureHost?.stop().catch(()=>{});
        appLog.record('window.load',{stage:'renderer'});
        clearTimeout(rendererStartupTimer);
        const started=Date.now();
        rendererStartupTimer=setTimeout(()=>{
            if (preferencesDialog) { rendererStartupTimer.refresh(); return; }
            appLog.record('renderer.startup-stalled',{stage:'renderer',durationMs:Date.now()-started});
            void offerWindowRecovery(mainWindow, 'The Eye of Zomm window is taking too long to load.');
        },15000);
        rendererStartupTimer.unref?.();
    });
    windowRef.webContents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
        // Chromium uses -3 when a navigation is intentionally replaced.
        if(!isMainFrame||errorCode===-3)return;
        clearTimeout(rendererStartupTimer);
        appLog.record('window.load-failed',{stage:'renderer',exitCode:errorCode});
        void offerWindowRecovery(mainWindow, 'The Eye of Zomm window could not load.');
    });
    windowRef.webContents.on('preload-error', (_event, _preloadPath, error) => {
        appLog.record('window.preload-failed',{stage:'renderer',error});
    });
    windowRef.webContents.on('console-message', details => {
        if(details.level!=='error'||details.frame!==windowRef?.webContents.mainFrame)return;
        // Early errors can precede app.js or its listeners. Keep the error
        // family and location, never Chromium's free-form message text.
        const match=String(details.message||'').slice(0,160).match(/^(?:Uncaught(?: \(in promise\))? (?:((?:Type|Reference|Syntax|Range|Eval|URI)Error|Error)\b)?|((?:Type|Reference|Syntax|Range|Eval|URI)Error)\b)/);
        if(!match)return;
        appLog.record('renderer.error',{stage:'renderer',error:{name:match[1]||match[2]||'Error'},source:rendererLogSource(details.sourceId),line:details.lineNumber});
    });
    windowRef.webContents.on('unresponsive', () => {
        appLog.record('window.unresponsive',{stage:'renderer'});
        recordRendererMemory(mainWindow);
        unavailable();
    });
    windowRef.webContents.on('responsive', () => {appLog.record('window.responsive',{stage:'renderer'});sessionNeedsReload=false;});
    windowRef.webContents.on('did-start-loading', () => overlayHost?.markSessionUnavailable());
    // Hidden overlay windows still count as open Electron windows. Once the
    // session window really closes, quit rather than leaving orphaned panels.
    windowRef.on('closed', () => { clearTimeout(rendererStartupTimer);clearInterval(memoryTimer);clearInterval(mapMemoryTimer);dismissWindowRecovery();void windowPlacement?.dispose().catch(error=>console.warn('[Eye of Zomm] window placement:',error?.message));windowRef = null; if (!quitting) app.quit(); });
    void windowRef.loadURL(`http://${HOST}:${port}/`).catch(error=>appLog.record('window.load-failed',{stage:'renderer',error}));
}

async function bootstrap() {
    appLog.record('app.ready',{stage:'profile'});
    recordStartupStage('profile');
    await ensureUserDirs();
    recordStartupStage('loopback');
    await startServer();
    profilePreferences = new ProfilePreferences({directory:userDataDir(), readLegacy:() =>
        readLegacyPreferences({electron, preferredPort:DEFAULT_PORT, currentPort:port, keys:PREFERENCE_KEYS})});
    // Import old browser settings while native services start. The first page
    // can then initialize its controls without waiting for a second renderer.
    const loadingPreferences = profilePreferences.read().then(result => ({result}), error => ({error}));
    let config = await readConfig();
    featureRegistry=await import('../app/feature-registry.js');
    featureControls=new FeatureControls({registry:featureRegistry,initial:config.features,persist:features=>updateConfig({features}),prepare:prepareFeatureState,apply:applyFeatureState,
        allowed:event=>Boolean(windowRef&&!windowRef.isDestroyed()&&event.sender===windowRef.webContents&&event.senderFrame===windowRef.webContents.mainFrame&&event.senderFrame?.url===`http://${HOST}:${port}/`),
        onChanged:state=>{if(windowRef&&!windowRef.isDestroyed())windowRef.webContents.send('eye-of-zomm:features-changed',state);}});
    // The first-run card lets players take the tour before choosing a folder.
    // Only a player's explicit folder action should open the system picker.

    // Never delay first paint on remote data. The cached/bootstrap pack loads immediately;
    // a tiny GitHub manifest check runs now and hourly while EoZ stays open.
    if(featureRegistry.needsCatalog(featureControls.features))void startDataPackRefresh().catch(error => console.warn('[Eye of Zomm] data sync:', error));
    recordStartupStage('overlay');
    overlayHost = new OverlayHost({
        electron,
        origin:`http://${HOST}:${port}`,
        getMainWindow:() => windowRef,
        showMain:showMainWindow,
        openAppLogs,
        readPreferences:() => readJson(overlayPreferencesPath(), {}),
        isPanelEnabled:id=>featureRegistry.featurePanelEnabled(featureControls.snapshot().features,id),
        getFeatureState:()=>featureControls.snapshot().features,
        writePreferences:preferences => atomicWriteJson(overlayPreferencesPath(), preferences)
    });
    await overlayHost.initialize();
    // Previous releases cached unversioned HTML/JS for an hour. Discard that
    // cache on upgrade so the new executable also displays its new interface.
    recordStartupStage('frontend-cache');
    if (config.frontendCacheVersion !== APP_VERSION) {
        await electron.session.defaultSession.clearCache();
        config=await updateConfig({frontendCacheVersion:APP_VERSION});
    }
    recordStartupStage('contribution-storage');
    characterStorage = new CharacterStorage({directory:userDataDir(),electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,
        warn:message=>{appLog.record('storage.warning',{stage:'contribution-storage'});console.warn('[Eye of Zomm]',message);}});
    await characterStorage.initialize();
    recordStartupStage('character-storage');
    characterRepository=new CharacterRepository({directory:path.join(userDataDir(),'character-repository'),electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,readConfig,getPack:automaticWikiCatalog,featureLease,isFeatureEnabled:()=>featureEnabled('character'),retireLegacy:source=>characterStorage.retireCharacterData({directory:path.join(userDataDir(),'character-repository'),source}),warn:message=>{appLog.record('storage.warning',{stage:'character-storage'});console.warn('[Eye of Zomm]',message);}});
    await characterRepository.initialize();
    inventoryFileHost = new InventoryFileHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,readConfig,featureLease});
    achievementFileHost = new AchievementFileHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,readConfig,featureLease});
    captureHost = new CaptureHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,readingEnabled:config.screenReadingEnabled,featureLease,isFeatureEnabled:()=>featureEnabled('screenReading'),isModeEnabled:mode=>featureEnabled(mode==='character'?'character':'contributions'),
        onReadingDisabled:()=>discoveryHost?.cancelScreenshot(),onReadingEnabledChange:enabled=>updateConfig({screenReadingEnabled:enabled})});
    contributionIgnoresHost=new ContributionIgnoresHost({ipcMain,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,store:getContributionIgnores(),
        onChanged:snapshot=>{automaticLootSources?.cancel();void discoveryHost?.reconcileIgnores().catch(()=>{});if(windowRef&&!windowRef.isDestroyed())windowRef.webContents.send(CONTRIBUTION_IGNORES_CHANGED,snapshot);}});
    wikiHost = new WikiHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,
        stateDir:path.join(userDataDir(),'wiki-contributions'),version:APP_VERSION,featureLease,isFeatureEnabled:featureEnabled,
        onStatus:async status=>{automaticLootSources?.setAccountStatus(status);try{await observationHost?.accountChanged(status);}catch{/* A failed local save cannot break wiki status or first paint. */}if(windowRef&&!windowRef.isDestroyed())windowRef.webContents.send('eye-of-zomm:wiki-state',status);},
        onAttachmentPrepared:({png})=>featureEnabled('screenReading')&&featureEnabled('contributions')&&captureHost.readingEnabled?captureHost.importPng(png,{mode:'contribution'}):{records:[],cancelled:true},
        onCaptureEvidence:proof=>captureHost.getItemEvidence(proof),
        onItemCatalog:automaticWikiCatalog,
        isContributionIgnored:(target,catalog)=>getContributionIgnores().isIgnored(target,catalog),
        onIconRequest:(action,value)=>iconFinderHost.handle(action,value)});
    const {ItemCheck}=require('./item-check.cjs');
    captureHost.itemCheck=new ItemCheck({
        shortcut:electron.globalShortcut,capture:captureHost,client:wikiHost.client,key:config.itemCheckKey,
        enabled:()=>!quitting&&featureEnabled('screenReading')&&captureHost.readingEnabled,
        canEdit:()=>featureEnabled('contributions'),save:itemCheckKey=>updateConfig({itemCheckKey}),
        trigger:()=>{if(windowRef&&!windowRef.isDestroyed()&&!windowRef.webContents.isCrashed())
            windowRef.webContents.send('eye-of-zomm:check-open-item');},
        show:()=>showMainWindow()
    });
    wikiHost.onPageChanged=title=>captureHost?.itemCheck?.invalidate(title);
    const sourceReceipt=result=>{if(windowRef&&!windowRef.isDestroyed())windowRef.webContents.send('eye-of-zomm:automatic-source-result',{
        ...result,itemTitle:result.item||'',npcTitle:result.npc||'',zoneTitle:result.zone||''});};
    automaticLootSources=new AutomaticLootSources({client:wikiHost.client,isIgnored:(target,catalog)=>getContributionIgnores().isIgnored(target,catalog),onResult:sourceReceipt,onDeferred:sourceReceipt,onDecision:sourceReceipt,
        allowAutomaticVisit:async(visitId,user)=>{
            if(!featureEnabled('dropObservations')||!observationHost?.storage.status().enabled)return true;
            return Boolean(user&&visitId&&await observationHost.storage.visitDecision(visitId,user)==='normal');
        }});
    automaticLogReader=new AutomaticLogReader({getPack:automaticWikiCatalog,onReset:()=>automaticLootSources.cancel(),
        onObservation:record=>automaticLootSources.observe(record)});
    iconFinderHost = new IconFinderHost({session:wikiHost.session,stateDir:path.join(userDataDir(),'wiki-icons'),nativeImage:electron.nativeImage});
    const observationStartup=createObservationStartup();
    recordStartupStage('observations');
    observationHost = new DropObservationHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,
        stateDir:path.join(userDataDir(),'drop-observations'),client:wikiHost.client,version:APP_VERSION,isFeatureEnabled:()=>featureEnabled('dropObservations'),startupAccountReady:observationStartup.ready});
    await observationHost.ready;
    rendererDrain = new RendererDrain({ipcMain,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef});
    shareHost = new ShareHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,featureLease});
    discoveryHost = new DiscoveryHost({electron,origin:`http://${HOST}:${port}`,getMainWindow:()=>windowRef,
        featureLease,isScreenReadingEnabled:()=>featureEnabled('screenReading')&&captureHost.readingEnabled,isFeatureEnabled:()=>featureEnabled('contributions'),
        isContributionIgnored:target=>getContributionIgnores().isIgnored(target),
        catalog:new DiscoveryCatalog({getPack:automaticWikiCatalog})});
    recordStartupStage('create-window');
    firstPreferenceRead = await loadingPreferences;
    if (quitting) return;
    createWindow(config,await readJson(windowPlacementPath(),{}));
    // Only native collection waits for this quiet account restore. WikiHost's
    // revision guard prevents a late startup response from overriding a login.
    void observationStartup.start(()=>['character','contributions','dropObservations'].some(featureEnabled)?wikiHost.publishStatus():null);
    // Metadata checks are quiet. Application downloads require an explicit
    // request or the saved opt-in; a staged installer never runs on startup.
    void getAppUpdater().startup().catch(() => console.warn('[Eye of Zomm] application update check unavailable.'));
}

const rendererLogEvents=new Set(['renderer.ready','renderer.error','renderer.rejection','log.info-failed','log.read-failed','log.line-too-long',
    'log.choose-failed','dataset.refresh-failed','map.zone-load-start','map.zone-load-finished','map.viewer-failed',
    'contribution.replay-start','contribution.replay-finished','contribution.replay-failed']);
const trustedMainSender=event=>Boolean(windowRef&&!windowRef.isDestroyed()&&event.sender===windowRef.webContents&&event.senderFrame===windowRef.webContents.mainFrame&&event.senderFrame?.url===`http://${HOST}:${port}/`);
ipcMain.handle(COMPANION_CHANNEL, (event, action, value) => {
    if (!trustedMainSender(event) || quitting) throw new Error('Companion control is unavailable.');
    switch (action) {
        case 'status': return companionHost.status();
        case 'start': return companionHost.start(value);
        case 'stop': return companionHost.disable();
        case 'rotate': return companionHost.rotate();
        case 'copy-key': {
            const code = companionHost.pairingCode();
            if (!code) return false;
            clipboard.writeText(code);
            return true;
        }
        case 'publish': return companionHost.publish(value);
        default: throw new Error('Unknown Companion Connect request.');
    }
});
ipcMain.handle('eye-of-zomm:preferences', async (event, action, patch) => {
    if (!trustedMainSender(event)) throw Error('Only the main app can access preferences.');
    if (action === 'update') {
        firstPreferenceRead = null;
        return profilePreferences.update(patch);
    }
    if (action !== 'read' || patch !== undefined) throw Error('Invalid preferences request.');
    while (trustedMainSender(event)) {
        try {
            if (firstPreferenceRead) {
                const initial = firstPreferenceRead;
                firstPreferenceRead = null;
                if (initial.error) throw initial.error;
                return initial.result;
            }
            return await profilePreferences.read();
        } catch (error) {
            appLog.record('storage.warning', {stage:'profile', error});
            if (!trustedMainSender(event)) break;
            dismissWindowRecovery();
            preferencesDialog ??= dialog.showMessageBox(windowRef, {
                type:'warning', message:'Eye of Zomm could not open your saved preferences.',
                detail:'Retry to load your settings and timers. If you continue with temporary settings, changes to them will last only until you close this window.',
                buttons:['Retry', 'Use temporary settings'], defaultId:0, cancelId:1
            }).finally(() => { preferencesDialog = null; });
            if ((await preferencesDialog).response !== 0) throw Error('Temporary preferences selected.');
        }
    }
    throw Error('The main app closed while loading preferences.');
});
ipcMain.handle('eye-of-zomm:viewer-process',(event,action)=>{
    if(!trustedMainSender(event))return false;
    if(action==='stop')return stopViewerProcess();
    return false;
});
ipcMain.handle('eye-of-zomm:app-log:record',(event, name, details)=>{
    if(!trustedMainSender(event)||!rendererLogEvents.has(name)||!details||typeof details!=='object'||Array.isArray(details))return false;
    if(name==='renderer.ready'){
        clearTimeout(rendererStartupTimer);
        sessionNeedsReload=false;
        dismissWindowRecovery();
    }
    const recorded=appLog.record(name,{stage:details.stage,status:details.status,error:details.error,source:rendererLogSource(details.source),line:details.line,column:details.column,durationMs:details.durationMs,
        records:details.records,pages:details.pages,
        reason:name==='map.viewer-failed'?'timed-out':undefined});
    if(name==='renderer.ready')recordRendererMemory(windowRef);
    if(name==='map.zone-load-start'||name==='map.zone-load-finished')recordRendererMemory(windowRef,'map-viewer');
    return recorded;
});
ipcMain.handle('eye-of-zomm:app-log:open',event=>trustedMainSender(event)?openAppLogs():{ok:false});

ipcMain.handle('eye-of-zomm:app-update', async (event, action, value) => {
    // Only the main local application frame can control an installer. The
    // embedded zone viewer and unrelated loopback clients have no update API.
    if (!windowRef || windowRef.isDestroyed() || event.sender !== windowRef.webContents ||
        event.senderFrame !== windowRef.webContents.mainFrame ||
        event.senderFrame?.url !== `http://${HOST}:${port}/`) {
        throw new Error('Application update request is unavailable.');
    }
    const updater = getAppUpdater();
    if (action === 'get-status') return updater.getStatus();
    if (action === 'check') return updater.check();
    if (action === 'download') return updater.download();
    if (action === 'cancel') return updater.cancel();
    if (action === 'startup-download' && typeof value === 'boolean') return updater.setStartupDownload(value);
    if (action === 'install') return updater.install();
    throw new Error('Unknown application update request.');
});

ipcMain.handle('eye-of-zomm:window', async (event, action, value) => {
    if (!windowRef || windowRef.isDestroyed() || event.sender !== windowRef.webContents ||
        event.senderFrame !== windowRef.webContents.mainFrame || event.senderFrame?.url !== `http://${HOST}:${port}/`) {
        throw new Error('Window request is unavailable.');
    }
    if (action === 'get-settings') return windowSettings(await readConfig());
    if (action === 'set-settings') {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>
            !['minimizeToTray','startMinimized'].includes(key) || typeof value[key] !== 'boolean')) throw new Error('Invalid window settings.');
        return windowSettings(await updateConfig(value));
    }
    if (action === 'minimize') windowRef.minimize();
    else if (action === 'toggle-maximize') windowRef.isMaximized() ? windowRef.unmaximize() : windowRef.maximize();
    else if (action === 'close') windowRef.close();
    else if (action === 'is-maximized') return windowRef.isMaximized();
    else return false;
    return true;
});

ipcMain.handle(FEATURE_CHANNEL,(event,action,value)=>{if(!featureControls)throw Error('Feature settings are starting.');return featureControls.handle(event,action,value);});

async function prepareFeatureState(next,before,changed){
    if(!changed.includes('dropObservations')||!before.features.dropObservations||next.features.dropObservations)return;
    if(quitting||reloading)throw Error('Wait for the current window operation before changing features.');
    const drain=rendererDrain;
    const resume=()=>{if(!quitting&&!reloading){try{drain?.resume();}catch{/* The renderer may have closed after the save. */}}};
    try{
        if(drain&&!await drain.drain())throw Error('Pending local observations could not be saved. The feature remains enabled; check available disk space and try again.');
        if(quitting||reloading)throw Error('Wait for the current window operation before changing features.');
        return resume;
    }catch(error){resume();throw error;}
}

async function applyFeatureState(_next,_before,changed){
    if(changed.includes('map'))syncMapDiagnostics();
    if(featureRegistry.needsCatalog(_next.features)!==featureRegistry.needsCatalog(_before.features)){
        if(featureRegistry.needsCatalog(_next.features))void startDataPackRefresh().catch(()=>{});
        else{stopDataPackRefresh();automaticCatalog=null;}
    }
    if(!featureRegistry.needsLog(_next.features)){servedLogPath='';logContextHistory.reset();}
    if(!['character','contributions','dropObservations'].some(id=>_before.features[id])&&['character','contributions','dropObservations'].some(featureEnabled))void wikiHost?.publishStatus().catch(()=>{});
    if(changed.includes('contributions')&&!featureEnabled('contributions')){automaticLogReader?.reset(true);automaticLootSources?.cancel();discoveryHost?.clear();}
    if(changed.some(id=>['contributions','character','dropObservations'].includes(id)))wikiHost?.featuresChanged();
    if(changed.includes('dropObservations'))observationHost?.featuresChanged();
    overlayHost?.featuresChanged();
    if(changed.some(id=>['screenReading','character','contributions'].includes(id))){if(!featureEnabled('screenReading'))discoveryHost?.cancelScreenshot();await captureHost?.featuresChanged();}
    if(changed.includes('character')&&!featureEnabled('character'))await characterRepository?.suspend();
}

ipcMain.handle('eye-of-zomm:clipboard', (_event, text) => {
    const value = String(text || '');
    if (!value || value.length > 512) return { ok:false };
    clipboard.writeText(value);
    return { ok:true };
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
} else {
    appLog.record('app.start',{stage:'main-process'});
    // Observe fatal errors without changing Node's normal exit behavior.
    process.on('uncaughtExceptionMonitor',(error,origin)=>{
        appLog.record(origin==='unhandledRejection'?'app.promise-rejection':'app.fatal',{stage:'main-process',error});
    });
    app.on('child-process-gone',(_event,details)=>{
        if(details?.reason==='clean-exit')return;
        appLog.record('child.gone',{stage:'main-process',reason:details?.reason,exitCode:details?.exitCode,processType:details?.type});
    });
    app.on('quit',()=>appLog.record('app.shutdown',{stage:'shutdown'}));
    app.on('second-instance', () => {
        showMainWindow();
    });

    app.whenReady().then(bootstrap).catch(error => {
        appLog.record('app.startup.failed',{stage:startupStage,error});
        console.error(error);
        void dialog.showMessageBox({
            type:'error',title:'Eye of Zomm could not start',
            message:'Eye of Zomm could not start.',
            detail:'Open app logs and share eye-of-zomm.log with support so they can see where startup stopped.',
            buttons:['Open app logs','Close'],cancelId:1
        }).then(result=>result.response===0?openAppLogs():undefined).catch(()=>{}).finally(()=>app.quit());
    });
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', event => {
    if (quitReady) return;
    event.preventDefault();if (quitFlush) return;quitting = true;
    dismissWindowRecovery();
    quitFlush=(async()=>{
        if(rendererDrain && !await rendererDrain.drain() && windowRef && !windowRef.isDestroyed()){
            quitting=false;rendererDrain.resume();
            dialog.showErrorBox('Eye of Zomm could not save pending changes','The app has been left open. Check available disk space and try closing it again.');return;
        }
        stopDataPackRefresh();logContextHistory.dispose();automaticLogReader?.dispose();automaticLootSources?.dispose();overlayHost?.dispose();discoveryHost?.dispose();wikiHost?.dispose();iconFinderHost?.dispose();shareHost?.dispose();inventoryFileHost?.dispose();achievementFileHost?.dispose();appUpdater?.shutdown();
        try { server?.close(); } catch {}
        await Promise.allSettled([companionHost.disable(),profilePreferences?.idle(),windowPlacement?.dispose(),configWriteQueue,overlayHost?.writeQueue,captureHost?.dispose(),wikiHost?.client.persistChain,characterRepository?.close(),characterStorage?.close(),observationHost?.close()]);
        rendererDrain?.dispose();electron.session.defaultSession.flushStorageData();quitReady=true;app.quit();
    })().finally(()=>{quitFlush=null;});
});
