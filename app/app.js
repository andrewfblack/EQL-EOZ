import { createCampJournal,raidStatus } from './camp-journal.js';
import spellLootLevels from './spell-loot-levels.json' with {type:'json'};
import {groupSpellLoot, intelLootResponse, isSpellScroll, spellLevel, spellRows} from './spell-loot.js';
import {esc as escapeAttr} from './plan-markup.js';
import { mountTravel } from './travel-planner.js';
import { drawRecaps } from './combat-review.js';
import { mountPlanningWorkspace } from './planning-workspace.js';
import { itemKey } from './gear-comparison.js';
import { EQLogParser } from './parser.js';
import { defaultBrowseEra } from './contribution-era.js';
import {frameLogLines} from './log-line-buffer.js';
import {FEATURE_IDS,normalizeFeatures,validateFeaturePatch,featureEnabled as registryEnabled,featureForView,featureForPanel,needsCatalog,needsLog} from './feature-registry.js';
import {mountFeatureControls} from './feature-controls.js';
import {mountFeatureVisibility} from './feature-visibility.js';
import {mountSettingsNavigation} from './settings-navigation.js';
import {viewerFrameUrl,prepareViewerBridge,viewerFrameApi,isViewerFrameMessage,releaseViewerBridge,syncViewerFrameAppearance} from './viewer-frame-rpc.js';
function recordAppLog(event,error=null,details={}){
    try{
        if(error&&typeof error==='object')details={...details,error:{...details.error,name:typeof error.name==='string'?error.name:'Error',...(typeof error.code==='string'?{code:error.code}:{})}};
        const pending=window.eyeOfZommAppLog?.record?.(event,details);pending?.catch?.(()=>{});
    }catch{/* App logging must not stop the UI or its recovery controls. */}
}
window.addEventListener('error',event=>recordAppLog('renderer.error',event.error,{stage:'renderer',source:event.filename,line:event.lineno,column:event.colno}));
window.addEventListener('unhandledrejection',event=>recordAppLog('renderer.rejection',event.reason,{stage:'renderer',...(typeof event.reason?.stack==='string'?{error:{stack:event.reason.stack.slice(0,16000)}}:{})}));
const fallbackFeatureKey='eql-eye-of-zomm-features-v1';
let featureState;
try{featureState=window.eyeOfZommFeatures?await window.eyeOfZommFeatures.getState():{schemaVersion:1,revision:0,features:JSON.parse(localStorage.getItem(fallbackFeatureKey)||'{}')};}
catch{featureState={schemaVersion:1,revision:0,features:window.eyeOfZommFeatures?Object.fromEntries(FEATURE_IDS.map(id=>[id,false])):{}};}
let features=normalizeFeatures(featureState.features);
const featureVisibility=mountFeatureVisibility({root:document,features});
const featureEnabled=id=>registryEnabled(features,id);
const featureApi=window.eyeOfZommFeatures||{async set(patch){validateFeaturePatch(patch);const next={...features,...patch};localStorage.setItem(fallbackFeatureKey,JSON.stringify(next));return {schemaVersion:1,revision:featureState.revision+1,features:next};}};
import { conForLevel } from './con-colors.js';
import { catalogBaseStats, scaledItemStats } from './item-scaling.js';
import { itemHasClassStats, itemHasZoneSource, itemMatchesClasses, scoreItemForBrowse } from './item-browse.js';
import { locationPollDelay } from './movement-tracking.js';
import { buildDiagnosticSnapshot } from './diagnostics.js';
import { routeDistanceLabel } from './route-guidance.js';
import { formatWorldLocationForPlayer, waypointCommandForWorldLocation, wikiLocationToWorld } from './coordinate-system.js';
import { resolveZoneRecord, viewerZoneTarget, loggedZoneName } from './zone-identity.js';
import { mountAppUpdates } from './app-update-ui.js';
import { compactParseSnapshot, createOverlaySession } from './overlay-session.js';
import { bindCompanionSettings } from './companion-settings.js';
import { mountOverlayController } from './overlay-controller.js';
import { mountTimerSettings } from './timer-settings.js';
import { createMapDataLoader } from './map-overlay-data.js';
import { createTimerAlerts } from './timer-alerts.js';
import { createWikiDiscovery } from './wiki-discovery.js';
import { createDiscoveryContributionFlow } from './discovery-contribution-flow.js';
import { mountWhatsNew } from './whats-new.js';
import { mountPlayerTour } from './player-tour.js';
import { FONT_PRESETS, DEFAULT_APPEARANCE, normalizeAppearance, applyAppearance, inheritViewerAppearance } from './appearance.js';
import { mountCaptureWorkspace } from './capture-workspace.js';
import { createCharacterStorage } from './character-storage.js';
import { openProfilePreferences } from './profile-preferences.js';
import { mountSystemFontSettings } from './system-font-settings.js';
import { isItemStatModified } from './item-stat-presentation.js';
import { characterCatalogDetails } from './character-item-card.js';
import { catalogItemboxMarkup } from './catalog-itembox.js';
import { collectDropObservation } from './drop-observations.js';
import { mountDropObservationSettings } from './drop-observation-settings.js';
import { createWikiResolver } from './wiki-identity.js';
import { createTooltipHover } from './tooltip-delay.js';
import { applyLiveWikiOverlay } from './live-wiki-overlay.js';
import { createCrawlMode } from './crawl-mode.js';

const CLASSES = ['WAR','CLR','PAL','RNG','SHD','DRU','MNK','BRD','ROG','SHM','NEC','WIZ','MAG','ENC','BST','BER'];
const ERAS = ['Classic','Kunark','Velious','Luclin','Planes of Power','Legacy of Ykesha','Lost Dungeons of Norrath','Gates of Discord','Omens of War'];

const parser = new EQLogParser({getPack:()=>pack});
let pack = { meta:{}, zones:[], npcs:[], items:[] };
let basePack=pack,liveEntrySnapshot={schemaVersion:1,entries:[]},liveEntriesTimer=null;
let packLoadPromise=null,packLoadRequestedRevision='',handledPackFileRevision='';
let catalogEpoch=0;
const crawlMode=createCrawlMode({getPack:()=>pack});
let observationPack=null,observationResolver=null;
const observationSession=globalThis.crypto.randomUUID();
let observationPreference=true;
let observationIncludeCharacterName=false,observationCharacterNameSupported=false,observationSettingsUi=null;
const observationPending=[];let observationSending=null,observationRetry=null,observationWarning=false,sessionDraining=false;
function queueObservation(observation){
    observationPending.push(observation);void flushObservations();
}
async function flushObservations(){
    if(observationSending)return observationSending;
    if(!observationPending.length)return true;
    if(!window.eyeOfZommObservations)return false;
    clearTimeout(observationRetry);observationRetry=null;
    const task=(async()=>{
        try{
            while(observationPending.length){
                const batch=observationPending.slice(0,100);
                const result=await window.eyeOfZommObservations.collect(batch);
                if(result?.featureDisabled)return false;
                if(result?.disabled){observationPreference=false;observationPending.splice(0);break;}
                observationPending.splice(0,batch.length);
                // Reuse a decision after reopening the same ongoing visit.
                for(const answer of result?.decisions||[])captureWorkspace.classifyVisit?.(answer);
            }
            observationWarning=false;return true;
        }
        catch{if(!observationWarning){observationWarning=true;showNotice('Drop observations could not be saved yet. They will retry while the app stays open.',{tone:'warning'});}if(!observationRetry)observationRetry=setTimeout(()=>{observationRetry=null;void flushObservations();},30000);return false;}
    })();observationSending=task;const saved=await task;if(observationSending===task)observationSending=null;return saved&&observationPending.length?flushObservations():saved;
}
let lootByNpcZone = new Map();
let lootByNpcName = new Map();
let itemByName = new Map();
let normalizedZoneKeys = new Map();
let bridgeInfo = null;
let lastSuccessfulLogPoll = -Infinity;
let setupDeferred = false;
let logOffset = 0;
let partialLine = '';
let discardingOversizedLogLine = false;
let observedLogCursor = 0;
let viewerReady = false;
let pollTimer = null;
let pollInFlight = false, pollPending = false, logCatchupBurst = 0;
let packRefreshTimer = null;
let selectedEncounterId = '';
let fightExpiryTimer = null;
let viewerSyncChain = Promise.resolve();
let latestLocationSync = null;
let pendingViewerLocation = null;
let viewerProcessStopping = null;
let viewerFolderPromise = null,mapFeatureEpoch=0;
let viewerFolderPath = '';
let viewerFolderStatus = 'idle';
let viewerZoneState = { zone:'', status:'idle', message:'' };
let focusedIntelTarget = null;
let intelFocusSequence = 0;
let overlayMapFocus = null;
let overlayMapFocusSequence = 0;
let nativeMapVisible = false;
let nativeMap3D = false;
const discoveryCaptureStates = new Map();
let discoveryContributionFlow = null;
let mapDataRevision = 0;
let activeTooltipItem = null;
let activeTooltipTarget = null;
let activeTooltipMode = '';
const itemTooltipHover = createTooltipHover({show:showItemTooltip,valid:target=>target?.isConnected && Boolean(target.closest('.view.is-active'))});
let lastTooltipPointer = null;
let activeRoute = null;
let mapLootSelection = null;
let mapLootTier = 0;
let routeRefreshTimer = null;
let routeRequestSerial = 0;
let renderedDestinationZone = '';
let renderedDestinationCount = 0;
let renderedRareViewerKey = '';
let rareCatalogCache = new Map();
const renderedItemLists = new WeakMap();
const ROUTE_REFRESH_DISTANCE = 6;
let selectedNpcKey = '';

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const preferences = await openProfilePreferences({api:window.eyeOfZommPreferences, browserStorage:localStorage,
    onWarning:message => showNotice(message, {tone:'warning', duration:0})});
const prefs = {
    get key(){ return 'eql-eye-of-zomm-prefs-v1'; },
    load() {
        try { return JSON.parse(preferences.storage.getItem(this.key) || '{}'); } catch { return {}; }
    },
    save(value) { preferences.storage.setItem(this.key, JSON.stringify(value)); }
};
let settings = Object.assign({
    manualLevel: 0,
    manualClasses: [],
    era: '',
    currentZoneOnly: true,
    itemTier: 0,
    itemAmplified: false,
    itemAnyClass: false,
    encounterGapSeconds: 15,
    intelMyClassOnly: true,
    intelNamedOnly: true,
    itemCurrentZoneOnly: true,
    itemZoneFilterExplicit: false,
    itemSlot: '',
    itemSort: 'recommended',
    mapMode: 'first',
    lastView: 'overview',
    routingEnabled: false
}, prefs.load());
// Preserve deliberate filters from older installs while retiring the mode.
const legacyOverlayPrefs = prefs.load();
settings.intelMyClassOnly = legacyOverlayPrefs.intelMyClassOnly ?? legacyOverlayPrefs.minimalMyClassOnly ?? true;
settings.intelNamedOnly = legacyOverlayPrefs.intelNamedOnly ?? legacyOverlayPrefs.minimalNamedOnly ?? true;
settings.routingEnabled = legacyOverlayPrefs.routingEnabled ?? legacyOverlayPrefs.minimalRoutingVisible ?? false;
for (const key of Object.keys(settings)) if (key.startsWith('minimal') || key === 'considerMyClassOnly') delete settings[key];
if (!['first', 'top', 'map'].includes(settings.mapMode)) settings.mapMode = 'first';
if (!['recommended', 'name'].includes(settings.itemSort)) settings.itemSort = 'recommended';
settings.itemAnyClass = settings.itemAnyClass === true;
if (!['overview', 'npcs', 'items', 'drops', 'combat', 'timers', 'contribute', 'character', 'settings'].includes(settings.lastView)) settings.lastView = 'overview';
let itemZoneFilterExplicit = Boolean(settings.itemZoneFilterExplicit || settings.itemCurrentZoneOnly === false);
settings.appearance = normalizeAppearance(settings.appearance);
applyAppearance(document,settings.appearance);
let appearanceGeneration = 0, appearancePending = 0, appearanceDraft = false;
let systemFontSettings = null;
parser.setEncounterGapSeconds(settings.encounterGapSeconds);

function syncViewerAppearance() {
    void syncViewerFrameAppearance($('#zone-viewer'),document).catch(()=>{});
}

function renderAppearanceSettings() {
    $('#settings-font-family').value = settings.appearance.fontFamily;
    $('#settings-font-size').value = String(settings.appearance.fontSize);
    $('#settings-font-size-value').textContent = `${settings.appearance.fontSize} px`;
    $('#settings-font-size').setAttribute('aria-valuetext',`${settings.appearance.fontSize} pixels`);
    systemFontSettings?.render(settings.appearance);
}
function acceptAppearance(value) {
    const next = normalizeAppearance(value), changed = JSON.stringify(next) !== JSON.stringify(settings.appearance);
    settings.appearance = next; applyAppearance(document,next); renderAppearanceSettings();
    syncViewerAppearance();
    if (changed) prefs.save(settings);
    refreshItemTooltip();
}
async function saveAppearance(value) {
    const generation = ++appearanceGeneration;
    appearanceDraft = false; appearancePending = generation;
    settings.appearance = normalizeAppearance(value); prefs.save(settings);
    applyAppearance(document,settings.appearance); renderAppearanceSettings();
    syncViewerAppearance();
    try {
        const result = await window.eyeOfZommOverlays?.control?.('appearance',null,settings.appearance);
        if (generation !== appearanceGeneration) return;
        if (result?.appearance) acceptAppearance(result.appearance);
        $('#settings-appearance-status').textContent = 'Font settings saved.';
    } catch {
        if (generation === appearanceGeneration) $('#settings-appearance-status').textContent = 'The main window font is saved. Change a font setting again to retry applying it to native overlays.';
    } finally { if (appearancePending === generation) appearancePending = 0; }
}

function esc(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
}

function wikiUrl(title) {
    return `https://eqlwiki.com/${encodeURIComponent(String(title || '').replace(/ /g,'_')).replace(/%2F/g,'/')}`;
}

function wikiSearchUrl(query) {
    return `https://eqlwiki.com/index.php?title=Special:Search&search=${encodeURIComponent(String(query || '').trim())}`;
}

function openExternal(url) {
    if (!url) return;
    window.open(String(url), '_blank', 'noopener');
}

function showNotice(message, options = {}) {
    const host = $('#toast-region');
    if (!host || !message) return;
    const tone = ['success', 'warning', 'error'].includes(options.tone) ? options.tone : 'info';
    const toast = document.createElement('div');
    toast.className = `toast toast-${tone}`;if(options.feature)toast.dataset.featureUi=options.feature;
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    const copy = document.createElement('span');
    copy.textContent = String(message);
    toast.append(copy);
    if (options.actionLabel && typeof options.onAction === 'function') {
        const action = document.createElement('button');
        action.type = 'button';
        action.textContent = options.actionLabel;
        action.addEventListener('click', () => {
            options.onAction();
            toast.remove();
        });
        toast.append(action);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.textContent = '×';
    close.addEventListener('click', () => toast.remove());
    toast.append(close);
    host.prepend(toast);
    while (host.children.length > 4) host.lastElementChild?.remove();
    const duration = Number(options.duration ?? (tone === 'error' ? 9000 : 5000));
    if (duration > 0) setTimeout(() => toast.remove(), duration);
}

async function writeClipboardText(text) {
    const value = String(text || '');
    if (!value) return false;
    if (window.eyeOfZommWindow?.copyText) {
        const result = await window.eyeOfZommWindow.copyText(value);
        if (result?.ok !== false) return true;
    }
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
    }
    const fallback = document.createElement('textarea');
    fallback.value = value;
    fallback.setAttribute('readonly', '');
    fallback.style.position = 'fixed';
    fallback.style.opacity = '0';
    document.body.append(fallback);
    fallback.select();
    const copied = document.execCommand('copy');
    fallback.remove();
    return copied;
}

function waypointNameControl(name, worldLocation) {
    const command = waypointCommandForWorldLocation(worldLocation);
    if (!command) return `<span class="waypoint-npc-label">${esc(name)}</span>`;
    return `<button type="button" class="waypoint-npc" data-waypoint="${esc(command)}" title="Copy ${esc(command)}" aria-label="Copy waypoint for ${esc(name)}"><span>${esc(name)}</span><span class="waypoint-copy-cue" aria-hidden="true">⧉</span></button>`;
}

async function copyWaypoint(command) {
    if (!command) return '';
    let copied = false;
    try { copied = await writeClipboardText(command); } catch { /* Offer a manual command below. */ }
    const message = copied ? `Copied ${command} to clipboard` : `Couldn’t copy. Enter ${command}`;
    showNotice(message, {tone:copied?'success':'error',duration:copied?3800:9000});
    return message;
}

function bindWaypointButtons(host = document) {
    host?.querySelectorAll?.('.waypoint-npc').forEach(button => {
        if (button.dataset.eqlCopyBound) return;
        button.dataset.eqlCopyBound = '1';
        button.addEventListener('click', async () => {
            const command = button.dataset.waypoint || '';
            await copyWaypoint(command);
        });
    });
}

function showSettingsNotice(message, tone = 'warning') {
    showNotice(message, {
        tone,
        actionLabel:'Open Settings',
        onAction:() => setView('settings')
    });
}

function zoneRecord(name) {
    return resolveZoneRecord(pack.zones, name);
}

function zoneKey(name) {
    const cacheKey = String(name || '');
    if (normalizedZoneKeys.has(cacheKey)) return normalizedZoneKeys.get(cacheKey);
    const record = zoneRecord(name);
    const normalized = String(record?.name || name || '')
        .toLowerCase()
        .replace(/\s+\d+\s+\([^)]*\)\s*$/,'')
        .replace(/^the\s+/,'')
        .replace(/\s+/g,' ')
        .trim();
    normalizedZoneKeys.set(cacheKey, normalized);
    return normalized;
}

function npcNameKey(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/['’‘`]/g, '')
        .replace(/[_\s]+/g, ' ')
        .trim();
}

function effectiveProfile(state) {
    const detectedLevel = Number(state.level) || 0;
    const detectedClasses = Array.isArray(state.classes) ? state.classes : [];
    return {
        level: Number(settings.manualLevel) || detectedLevel,
        classes: settings.manualClasses.length ? settings.manualClasses : detectedClasses
    };
}

function conClass(key) { return `con-${key || 'unknown'}`; }

function formatNum(value) {
    return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function formatTime(value) {
    const date = new Date(Number(value) || Date.now());
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

function itemRecord(name) {
    return itemByName.get(String(name || '').trim().toLowerCase()) || null;
}

function itemIconSource(item) {
    const id = String(item?.iconId || '');
    const source = id && pack.icons ? pack.icons[id] : '';
    return typeof source === 'string' && source.startsWith('data:image/') ? source : '';
}

function itemHoverAttrs(itemOrName, extraClass = '') {
    const item = typeof itemOrName === 'string' ? itemRecord(itemOrName) : itemOrName;
    const name = item?.name || itemOrName || '';
    return `class="item-hover${extraClass ? ` ${esc(extraClass)}` : ''}" data-item-title="${esc(name)}" tabindex="0" aria-describedby="item-tooltip"`;
}
function itemIconHtml(item) {
    const icon = itemIconSource(item);
    return `<span ${itemHoverAttrs(item,'item-card-icon')} role="img" aria-label="${esc(`Stats for ${item.name}`)}">${icon ? `<img src="${esc(icon)}" alt="">` : '◇'}</span>`;
}
function itemHoverIdentity(target) {
    if (!target?.dataset?.itemTitle) return '';
    return JSON.stringify([target.dataset.itemTitle,target.closest('[data-item-tooltip-source]')?.dataset.itemTooltipSource || '',target.classList.contains('item-card-icon') ? 'icon' : target.tagName]);
}
function replaceItemList(host,markup) {
    if (renderedItemLists.get(host) === markup) return false;
    itemTooltipHover.cancel();
    const focused = document.activeElement?.closest?.('[data-item-title]');
    const focusKey = focused && host.contains(focused) ? itemHoverIdentity(focused) : '';
    const target=document.activeElement;
    const current=host.contains(target)?target.closest('[data-item-tooltip-source]'):null;
    const source=current?.dataset.itemTooltipSource;
    const disclosure=el=>[el.closest('[data-item-tooltip-source]')?.dataset.itemTooltipSource,el.closest('details')?.className].join('|');
    const identity=el=>[el.tagName,el.dataset.plan,el.dataset.value,el.name,el.dataset.spell,disclosure(el)].join('|');
    const focusAction=current?identity(target):'';
    const expanded=new Set([...host.querySelectorAll('details[open]')].map(disclosure));
    const savedScroll=host.scrollTop;
    const draft=current && target.matches('input')?target.value:null;
    host.innerHTML = markup; renderedItemLists.set(host,markup);
    for(const detail of host.querySelectorAll('details'))if(expanded.has(disclosure(detail)))detail.open=true;
    host.scrollTop=savedScroll;
    if(current && !focusKey) {
        const card=[...host.querySelectorAll('[data-item-tooltip-source]')].find(node=>node.dataset.itemTooltipSource===source);
        const next=[...card?.querySelectorAll('button,input,summary,a[data-spell]')||[]].find(el=>identity(el)===focusAction);
        if(next&&draft!==null)next.value=draft;
        next?.focus({preventScroll:true});
    }
    if (focusKey) {
        const next = [...host.querySelectorAll('[data-item-title]')].find(target => itemHoverIdentity(target) === focusKey);
        if (next) next.focus({preventScroll:true}); else hideItemTooltip();
    }
    return true;
}

function itemMatchesProfile(item, profile) {
    return itemMatchesClasses(item, profile.classes);
}

function itemDropsInZone(item, zone) {
    return itemHasZoneSource(item, zone, zoneKey);
}

function itemBrowsePriority(item, zone) {
    return scoreItemForBrowse(item, { zone, normalizeZone:zoneKey, isNamedSource });
}

function isNamedSource(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    if (/^(?:a|an|some)\s+/i.test(clean)) return false;
    // Lowercase "the ..." names are generic descriptions, while canonical
    // named NPCs such as "The Spiroc Lord" retain their title casing.
    if (/^the\s+[a-z]/.test(clean)) return false;
    return true;
}

async function api(path, options) {
    const nextOptions = Object.assign({ cache:'no-store' }, options || {});
    nextOptions.headers = Object.assign({ 'X-Eye-Of-Zomm-Request':'1' }, nextOptions.headers || {});
    const response = await fetch(path, nextOptions);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const type = response.headers.get('content-type') || '';
    return type.includes('json') ? response.json() : response.text();
}

function mutate(path) {
    return api(path, { method:'POST' });
}

async function loadPack(info=null,{force=false}={}) {
    if(!needsCatalog(features))return;
    const revision=packFileRevision(info);
    if(packLoadPromise){
        // The startup load, timer and explicit refresh share one large parse.
        // A newer file waits for it, then gets its own generation if needed.
        if(!revision||revision===packLoadRequestedRevision)return packLoadPromise;
        try{await packLoadPromise;}catch{/* A newer generation can still succeed. */}
        if(revision===handledPackFileRevision)return;
        return loadPack({packFileRevision:revision},{force});
    }
    if(!force&&revision&&revision===handledPackFileRevision)return;
    packLoadRequestedRevision=revision;
    const task=loadPackSnapshot();packLoadPromise=task;
    try{return await task;}finally{if(packLoadPromise===task){packLoadPromise=null;packLoadRequestedRevision='';}}
}

function packFileRevision(info){
    const value=info?.packFileRevision;
    return typeof value==='string'&&value.length<=128&&!/[\u0000-\u001f\u007f]/.test(value)?value:'';
}

function acceptPackStatus(info){
    bridgeInfo={...(bridgeInfo||{}),dataPack:info.dataPack,productionPack:info.productionPack,packFileRevision:info.packFileRevision};
}

async function loadPackSnapshot() {
    const epoch=catalogEpoch;
    // Prefer a real locally-cached/exported production pack. The bundled
    // sample remains a safe offline fallback and never causes wiki API work.
    const candidates = [
        './data/eye-of-zomm-pack.json',
        './data/eye-of-zomm-pack.bootstrap.json',
        './data/eye-of-zomm-pack.sample.json'
    ];
    let lastError = null;

    for (const url of candidates) {
        let revision='';
        try {
            const res = await fetch(url, { cache:'no-store' });
            if(epoch!==catalogEpoch)return;
            if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
            if(url===candidates[0])revision=packFileRevision({packFileRevision:res.headers?.get?.('X-Eye-Of-Zomm-Pack-Revision')});
            const nextPack = await res.json();
            if(epoch!==catalogEpoch)return;
            if (!nextPack || !(Number(nextPack.meta?.schemaVersion) >= 3) || !Array.isArray(nextPack.zones) || !Array.isArray(nextPack.npcs) || !Array.isArray(nextPack.items)) {
                throw Object.assign(new Error('invalid Eye of Zomm data pack'),{code:'invalid-pack-schema'});
            }
            basePack = nextPack;
            pack = applyLiveWikiOverlay(basePack,liveEntrySnapshot);
            if(revision)handledPackFileRevision=revision;
            break;
        } catch (error) {
            if(epoch!==catalogEpoch)return;
            lastError = error;
            // Only permanent failures for these exact bytes suppress retries.
            // Failed requests and body reads remain eligible on the next poll.
            if(revision&&(error?.name==='SyntaxError'||error?.code==='invalid-pack-schema'))handledPackFileRevision=revision;
        }
    }

    if (!pack.zones.length && !pack.npcs.length && !pack.items.length) {
        recordAppLog('dataset.refresh-failed',lastError,{stage:'pack-refresh'});
        throw lastError || new Error('No Eye of Zomm data pack could be loaded.');
    }

    rebuildPackIndexes();
    parser.zone = loggedZoneName(pack.zones,parser.zone,parser.zoneShortName);
    if (!settings.era) settings.era = defaultBrowseEra(pack.meta.currentEra);
    $('#pack-version').textContent = pack.meta.version || 'unknown';
    $('#pack-mode').textContent = pack.meta.sample ? 'Sample' : 'Production';
    buildEraSelect();
    buildItemSlotSelect();
    renderAll();
}

function acceptLiveWikiEntries(snapshot){
    if(snapshot?.schemaVersion!==1||!Array.isArray(snapshot.entries))return;
    if(Number.isSafeInteger(snapshot.version)&&Number.isSafeInteger(liveEntrySnapshot.version)&&snapshot.version<liveEntrySnapshot.version)return;
    liveEntrySnapshot=snapshot;clearTimeout(liveEntriesTimer);
    liveEntriesTimer=setTimeout(()=>{
        liveEntriesTimer=null;if(!(Number(basePack.meta?.schemaVersion)>=3))return;
        const next=applyLiveWikiOverlay(basePack,liveEntrySnapshot);if(next===pack)return;
        pack=next;rebuildPackIndexes();parser.zone=loggedZoneName(pack.zones,parser.zone,parser.zoneShortName);
        const content=$('.content'),loot=$('#map-loot-pane'),scroll=content?.scrollTop,lootScroll=loot?.scrollTop,s=state(),profile=effectiveProfile(s),view=$('.nav-button.is-active')?.dataset.view||'overview';
        buildItemSlotSelect();renderHeader(s,profile);renderViewPanel(view,s,profile);captureWorkspace.refresh();
        if(content)content.scrollTop=scroll;if(loot)loot.scrollTop=lootScroll;
        if(featureEnabled('map'))syncRareMobsToViewer(false);void overlaySession.publish();
    },100);
}

async function connectBridge() {
    try {
        bridgeInfo = await api('/api/info');
        whatsNew.refresh();
        mapDataLoader.invalidate(); mapDataRevision++;
        parser.setCharacterFromFilename(bridgeInfo.logPath || '');
        $('#app-version').textContent = bridgeInfo.version || 'unknown';
        $('#titlebar-version').textContent = `v${bridgeInfo.version || 'unknown'}`;
        document.title = `EQLWiki - Eye of Zomm v${bridgeInfo.version || 'unknown'}`;
        $('#bridge-status').textContent = !needsLog(features)?'Log paused':bridgeInfo.logExists ? 'Live log' : 'Waiting for log';
        $('#bridge-status').className = bridgeInfo.logExists ? 'status-pill status-ok' : 'status-pill status-warn';
        $('#settings-eq-root').textContent = bridgeInfo.eqRootPath || 'No folder selected';
        $('#settings-log-path').textContent = bridgeInfo.logPath || 'No log selected';
        $('#settings-log-mode').textContent = bridgeInfo.logSelection === 'manual' ? 'Specific file' : 'Newest log automatically';
        $('#automatic-log').hidden = bridgeInfo.logSelection !== 'manual';
        syncGameSetup();
        renderPackSyncStatus(bridgeInfo.dataPack);
        applyWindowSettings(bridgeInfo.windowState || {});
        if (!logOffset) logOffset = 0;
        schedulePoll(50);
        schedulePackRefreshCheck();
        if (bridgeInfo.eqRootExists) queueCurrentViewerSync();
        else updateViewerFolderStatus('missing');
    } catch (error) {
        recordAppLog('log.info-failed',error,{stage:'log-discovery'});
        $('#bridge-status').textContent = 'Bridge offline';
        $('#bridge-status').className = 'status-pill status-bad';
        schedulePoll(2000);
    }
}

function schedulePackRefreshCheck(delay = 15000) {
    clearTimeout(packRefreshTimer);
    if(!needsCatalog(features))return;
    packRefreshTimer = setTimeout(checkForDesktopPackRefresh, delay);
}

function renderPackSyncStatus(sync = bridgeInfo?.dataPack || {}) {
    const dateLabel = value => {
        const at = Date.parse(String(value || ''));
        return Number.isFinite(at) ? new Date(at).toLocaleString() : '—';
    };
    $('#pack-update-status').textContent = sync.checking ? 'checking…' : sync.lastStatus || (bridgeInfo?.productionPack ? 'cached' : 'sample fallback');
    $('#pack-last-check').textContent = dateLabel(sync.lastCheckUtc);
    $('#pack-last-success').textContent = dateLabel(sync.lastSuccessUtc);
    $('#pack-data-generated').textContent = dateLabel(sync.generatedAtUtc || pack.meta?.generatedAt);
    $('#pack-last-download').textContent = dateLabel(sync.lastUpdatedUtc);
    $('#pack-next-check').textContent = sync.checking ? 'After this check completes' : dateLabel(sync.nextCheckUtc);
    const error = $('#pack-sync-error');
    error.textContent = sync.lastStatus === 'unavailable' ? String(sync.lastError || 'The last check could not complete. Using saved wiki data.') : '';
    error.hidden = !error.textContent;
}

async function checkForDesktopPackRefresh() {
    try {
        const info = await api('/api/info');
        acceptPackStatus(info);
        const stateVersion = String(info?.dataPack?.version || '');
        const activeManifestVersion = String(pack?.meta?.manifestVersion || '');
        const revision=packFileRevision(info);
        if (info?.productionPack && (revision?revision!==handledPackFileRevision:stateVersion&&stateVersion!==activeManifestVersion)) {
            await loadPack(info);
        }
        renderPackSyncStatus(bridgeInfo?.dataPack||info.dataPack);
    } catch(error){recordAppLog('dataset.refresh-failed',error,{stage:'pack-refresh'});}
    schedulePackRefreshCheck(30000);
}

function schedulePoll(delay = 700) {
    clearTimeout(pollTimer);
    if(!needsLog(features))return;
    pollTimer = setTimeout(pollLog, delay);
}

function mapSourceContext() {
    return { logPath:String(bridgeInfo?.logPath || ''), root:String(bridgeInfo?.eqRootPath || ''), revision:mapDataRevision };
}

function mapSourceContextMatches(context) {
    return context.logPath === String(bridgeInfo?.logPath || '') && context.root === String(bridgeInfo?.eqRootPath || '') && context.revision === mapDataRevision;
}

function retireViewerLocation() {
    pendingViewerLocation = null;
    mapDataRevision++;
    try { viewerApi()?.clearPlayerLocation?.(); } catch { /* The viewer may be reloading. */ }
}

function clearSourceLocation() {
    lastSuccessfulLogPoll = -Infinity;
    crawlMode.reset();
    cancelDiscoveryChecks();
    void discoveryContributionFlow?.cancelWhere(() => true,{close:true});
    captureWorkspace.cancelSource();
    parser.resetSourceContext();
    clearActiveRoute({clearViewer:false});
    partialLine = '';
    discardingOversizedLogLine = false;
    retireViewerLocation();
    logCatchupBurst = 0;
    overlaySession.requestPublish();
}

async function pollLog() {
    if(!needsLog(features))return;
    if (pollInFlight) { pollPending = true; return; }
    pollInFlight = true;
    const requestSource = mapSourceContext();
    try {
        // Apply backpressure to the reader instead of discarding observations
        // when private durable storage is temporarily unavailable.
        if(featureEnabled('dropObservations')&&observationPreference&&observationPending.length>=1000&&!await flushObservations()){schedulePoll(1000);return;}
        const data = await api(`/api/log?offset=${encodeURIComponent(logOffset)}`);
        if(sessionDraining||!needsLog(features))return;
        if(data.stale||(!data.reset&&Number.isSafeInteger(data.startOffset)&&data.startOffset<logOffset)){
            schedulePoll(0);return;
        }
        if (!mapSourceContextMatches(requestSource)) { schedulePoll(0); return; }
        let changed = false;
        let sourceReplaced = false;
        let requiresFullRender = false;
        const previousLogReady = Boolean(bridgeInfo?.logExists);
        if (data.logPath && (!bridgeInfo || data.logPath !== bridgeInfo.logPath)) {
            const previousLog = bridgeInfo?.logPath || '';
            bridgeInfo = bridgeInfo || {};
            bridgeInfo.logPath = data.logPath;
            clearSourceLocation();
            sourceReplaced = true;
            parser.setCharacterFromFilename(data.logPath);
            $('#settings-log-path').textContent = data.logPath;
            changed = true;
            requiresFullRender = true;
            if (previousLog) showNotice(`Now following ${data.logPath.split(/[\\/]/).pop()}.`, { tone:'success' });
        }
        if (bridgeInfo) bridgeInfo.logExists = Boolean(data.logExists);
        if (previousLogReady !== Boolean(data.logExists)) {
            changed = true;
            requiresFullRender = true;
        }
        if (data.reset) {
            crawlMode.reset();
            // Truncation/rotation at the same path retires awaited coordinates
            // too. An already-cleared/empty source needs no repeated reset.
            if (!sourceReplaced && (logOffset > 0 || parser.zone || parser.location)) clearSourceLocation();
            parser.resetSourceContext();
            logCatchupBurst = 0;
            overlaySession.requestPublish();
            if(data.logPath)parser.setCharacterFromFilename(data.logPath);
            if(data.logContext)parser.seedLogContext(data.logContext);
            logOffset = Number(data.startOffset) || 0;
            partialLine = '';
            discardingOversizedLogLine = false;
        }
        if (typeof data.text === 'string' && data.text.length) {
            let incoming = data.text;
            // The initial tail may begin in the middle of a UTF-8/log line.
            // Drop that one fragment rather than inventing a malformed event.
            if (data.reset && Number(data.startOffset) > 0) {
                const firstNewline = incoming.indexOf('\n');
                if(firstNewline<0)discardingOversizedLogLine=true;
                incoming = firstNewline >= 0 ? incoming.slice(firstNewline + 1) : '';
            }
            if (incoming) {
                // If a consumer fails, the next poll retries these same bytes.
                // Restore framing and event sequence together so completed lines
                // reuse their outbox IDs. Two equal lines still have distinct IDs.
                const checkpoint={partialLine,discardingOversizedLogLine,observedLogCursor};
                try {
                    const outcome = consumeText(incoming, !data.reset);
                    requiresFullRender ||= outcome.requiresFullRender;
                } catch (error) {
                    ({partialLine,discardingOversizedLogLine,observedLogCursor}=checkpoint);
                    throw error;
                }
            }
            changed = Boolean(incoming);
        }
        logOffset = Number(data.newOffset ?? logOffset);
        lastSuccessfulLogPoll = performance.now();
        const status=$('#bridge-status'),label=data.logExists?'Live log':'Waiting for log';
        if(status.textContent!==label){
            status.textContent=label;
            status.className=data.logExists?'status-pill status-ok':'status-pill status-warn';
        }
        if (changed) {
            if (requiresFullRender) renderAll();
            else renderLiveLocation();
        }
        const backlog = Number.isFinite(data.length) && Number.isFinite(data.newOffset) && data.newOffset < data.length && data.newOffset > Number(data.startOffset);
        schedulePoll(locationPollDelay({
            mapVisible:nativeMapVisible || document.body.classList.contains('map-active'),
            routeActive:Boolean(activeRoute && embeddedViewerNeeded()), backlog, catchupBurst:logCatchupBurst
        }));
        logCatchupBurst = backlog ? (logCatchupBurst + 1) % 4 : 0;
    } catch (error) {
        if (!mapSourceContextMatches(requestSource)) { schedulePoll(0); return; }
        recordAppLog('log.read-failed',error,{stage:'log-read'});
        $('#bridge-status').textContent = 'Reconnecting';
        $('#bridge-status').className = 'status-pill status-warn';
        schedulePoll(1800);
    } finally {
        pollInFlight = false;
        if (pollPending) { pollPending = false; if (!sessionDraining) schedulePoll(0); }
    }
}

function consumeText(text, allowTransientUi = true) {
    const previousLocation = parser.location;
    const framed=frameLogLines(text,{partial:partialLine,discarding:discardingOversizedLogLine});
    if(framed.dropped>0)recordAppLog('log.line-too-long',null,{stage:'log-read'});
    partialLine=framed.partial;discardingOversizedLogLine=framed.discarding;
    const lines=framed.lines;
    let zoneChanged = false;
    let latestLocation = null;
    let requiresFullRender = false;
    for (const line of lines) {
        const previousZone = parser.zone;
        const event = parser.parse(line, { recordSession:allowTransientUi || parser.sessionNumber === 1,recordCombat:featureEnabled('combat'),recordDrops:featureEnabled('drops') });
        if (event && event.type !== 'location') requiresFullRender = true;
        if (event?.type === 'zone') {
            const canonicalZone = loggedZoneName(pack.zones,event.zone,event.zoneShortName);
            event.zone = canonicalZone;
            parser.zone = canonicalZone;
            if (event.source !== 'who' || !parser.location) retireViewerLocation();
            if (zoneKey(previousZone) !== zoneKey(canonicalZone)) parser.location = null;
            if (activeRoute && zoneKey(activeRoute.zone) !== zoneKey(event.zone)) clearActiveRoute({ clearViewer:false });
            zoneChanged = true;
            latestLocation = null;
        }
        if (event?.type === 'location') latestLocation = { ...event.location };
        const originalAt = Date.parse(line.match(/^\[([^\]]+)\]/)?.[1] || '');
        const freshTimerEvent = Number.isFinite(originalAt) && Math.abs(Date.now() - originalAt) <= 10000;
        const crawlKill=(featureEnabled('map')||featureEnabled('npcIntel'))&&crawlMode.snapshot().enabled&&['kill','zone','profile'].includes(event?.type)?crawlMode.consume(event,{
            ...crawlContext(),live:allowTransientUi&&freshTimerEvent,at:parser.currentLineAt,
            playerNames:[parser.character,...(parser.knownPlayerNames||[])].filter(Boolean).slice(0,200)},
            event.type==='kill'?rareMobsForZone(state(),effectiveProfile(state()),{includeGeneric:true}).map(crawlCandidate):[]):null;
        let listedTarget = false;
        if(crawlKill)listedTarget=true;
        else if (featureEnabled('npcIntel')&&allowTransientUi && freshTimerEvent && ['consider','kill'].includes(event?.type)) listedTarget = focusIntelForConsider(event.type === 'consider' ? event.target : {name:event.victim});
        if(['profile','zone'].includes(event?.type))cancelDiscoveryChecks();
        if (featureEnabled('contributions')&&!listedTarget && event?.type!=='kill') wikiDiscovery.consume(event,{live:allowTransientUi && freshTimerEvent,logId:bridgeInfo?.logPath || 'current-log',zone:parser.zone,at:parser.currentLineAt,playerNames:[parser.character,...(parser.knownPlayerNames||[])].filter(Boolean).slice(0,200)});
        overlaySession.consume(event, { zone:parser.zone, character:parser.character, live:allowTransientUi && freshTimerEvent,
            text:line, at:parser.currentLineAt, logId:bridgeInfo?.logPath || 'current-log' });
        const observationCursor=++observedLogCursor;
        let visitId;
        if(featureEnabled('dropObservations')&&observationPreference&&window.eyeOfZommObservations&&allowTransientUi&&freshTimerEvent&&['loot','kill'].includes(event?.type)){
            if(observationPack!==pack){observationPack=pack;observationResolver=createWikiResolver(pack);}
            const source=bridgeInfo?.logPath||'current-log',server=String(source).split(/[\\/]/).pop()?.match(/^eqlog_[^_]+_(.+)\.txt$/i)?.[1]||'';
            const observation=collectDropObservation(event,{live:true,at:parser.currentLineAt,cursor:observationCursor,logId:source,sessionId:observationSession,logContext:parser.logContext,server,zone:parser.logContext.reportedZone||parser.zone,playerNames:[parser.character,...(parser.knownPlayerNames||[])].filter(Boolean).slice(0,200),pack,resolver:observationResolver,includeCharacterName:observationIncludeCharacterName,characterNameSupported:observationCharacterNameSupported,configuredCharacter:captureWorkspace.dropObservationIdentity?.(),detectedCharacter:parser.character});
            if(observation){visitId=observation.visitId;queueObservation(observation);}
        }
        if(allowTransientUi&&freshTimerEvent&&['zone','profile'].includes(event?.type))void discoveryContributionFlow?.cancelWhere(request=>request.purpose==='spawn-location',{close:true});
        const captureLogResult=featureEnabled('contributions')?captureWorkspace.consumeLog(event,{zone:parser.zone,instance:parser.logContext?.instance,visitId,live:allowTransientUi&&freshTimerEvent,
            logId:bridgeInfo?.logPath||'current-log',at:parser.currentLineAt,cursor:observationCursor,
            logLine:line.slice(0,2048),playerNames:[parser.character,...(parser.knownPlayerNames||[])].filter(Boolean).slice(0,200)}):null;
        if(captureLogResult?.prompt)void discoveryContributionFlow?.cancelWhere(request=>request.purpose==='spawn-location'&&request.candidateId!==captureLogResult.prompt.candidateId,{close:true});
    }
    overlaySession.flush();
    if (zoneChanged || latestLocation && (!previousLocation || ['x','y','z'].some(key => previousLocation[key] !== latestLocation[key]))) overlaySession.requestPublish();
    if (embeddedViewerNeeded() && zoneChanged) {
        pendingViewerLocation = null;
        const sourceContext = mapSourceContext(), requestedZone = zoneKey(parser.zone), viewerEpoch = mapFeatureEpoch;
        queueViewerSync(async () => {
            const current = () => viewerEpoch === mapFeatureEpoch && mapSourceContextMatches(sourceContext) && zoneKey(state().zone) === requestedZone;
            if (!current()) return false;
            const loaded = await syncZoneToViewer(false);
            if (!current()) return false;
            if (loaded && latestLocation) {
                const synced = await syncLocationToViewer(false, latestLocation);
                if (synced) scheduleRouteRefresh(latestLocation);
                return synced;
            }
            return loaded;
        });
    } else if (latestLocation && embeddedViewerNeeded()) {
        queueLatestLocationSync(latestLocation);
    }
    return { requiresFullRender, locationChanged:Boolean(latestLocation) };
}

function state() {
    return parser.snapshot({includeCombat:featureEnabled('combat'),includeDrops:featureEnabled('drops'),includeNpcIntel:featureEnabled('npcIntel')||featureEnabled('map')});
}

function crawlContext(s=state()) {
    const context=parser.logContextSnapshot();
    return {zone:s.zone,character:s.character,source:bridgeInfo?.logPath||'current-log',session:s.sessionNumber,
        visit:context.visit,instanceId:context.instanceId,instance:context.instance};
}
function crawlCandidate(source) {
    return {name:source.name,zone:source.zone,raidInstance:raidVariant(source),wikiTitle:source.npc?.wikiTitle||source.wikiTitle||source.name,
        aliases:source.npc?.aliases||source.aliases||[],loc:source.loc,dropCount:source.allItems?.length??source.dropCount??0};
}

function startNewSession() {
    // Split at the current consumed cursor. Keep logOffset and partialLine so
    // the next poll completes unread lines without replaying the previous tail.
    parser.startNewSession();
    crawlMode.reset();
    camp.reset();
    selectedEncounterId = '';
    clearTimeout(fightExpiryTimer);
    renderAll();
    void overlaySession.publish();
    showNotice('New session started. Combat and loot totals have been cleared.', { tone:'success' });
}

const raidVariant = npc => npc?.raidInstance === true || npc?.instanceType === 'raid';
const intelIdentity = npc => `${zoneKey(npc?.zone)}|${npcNameKey(npc?.name)}|${raidVariant(npc) ? 'raid' : 'normal'}`;
function focusIntelForConsider(target) {
    if (!target?.name || !state().zone) return;
    const s = state();
    const matches = rareMobsForZone(s, effectiveProfile(s)).filter(source => npcNameKey(source.name) === npcNameKey(target.name));
    const source = matches.find(source => intelIdentity(source) === focusedIntelTarget?.id) || matches.find(source => !raidVariant(source)) || matches[0];
    if (!source) return;
    if(crawlMode.isDefeated(crawlCandidate(source)))return true;
    focusedIntelTarget = { id:intelIdentity(source), name:source.name, zone:s.zone, raidInstance:raidVariant(source) };
    intelFocusSequence++;
    timerAlerts.blip();
    void overlaySession.publish();
    return true;
}

function overlayItemSummary(item, budget,advice) {
    let icon = itemIconSource(item);
    if (icon.length > 12000 || icon.length > budget.remaining) icon = '';
    budget.remaining -= icon.length;
    const weaponKeys=['DMG','BACKSTAB_DMG','DELAY','DMG_BONUS','WT','ACCURACY','SV_CORRUPTION'];
    const boundedStats = stats => Object.fromEntries(Object.entries(stats || {})
        .filter(([,value]) => value === null || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string')
        .sort(([a],[b])=>Number(weaponKeys.includes(b))-Number(weaponKeys.includes(a))).slice(0,24)
        .map(([key,value]) => [key.slice(0,40), typeof value === 'string' ? value.slice(0,80) : value]));
    return { name:String(item.name || '').slice(0,240), icon,
        ...(advice?{advice}:{}),
        slots:(item.slots || []).slice(0,8).map(slot => String(slot).slice(0,60)),
        classes:(Array.isArray(item.classes) ? item.classes : []).slice(0,20).map(value => String(value).slice(0,40)),
        displayLines:(Array.isArray(item.displayLines) ? item.displayLines : []).slice(0,32).map(value => String(value).slice(0,400)),
        details:characterCatalogDetails(item),
        notes:String(item.notes || '').slice(0,1200), baseStats:boundedStats(catalogBaseStats(item)),
        stats:boundedStats(scaledItemStats(item,settings.itemTier,{amplified:settings.itemAmplified===true})), tier:Number(settings.itemTier) || 0 };
}
const mapDataLoader = createMapDataLoader({ getManifest:() => api('/api/eq-files'),
    readText:async path => { const response = await fetch(`/api/eq-file?path=${encodeURIComponent(path)}`); if (!response.ok) throw new Error('The local map could not be read.'); return response.text(); },
    resolveZone:zoneRecord, getRootKey:() => bridgeInfo?.eqRootPath || '' });

function overlaySessionSnapshot() {
    planning.sync();
    const s = state();
    crawlMode.context(crawlContext(s));
    const crawl=crawlMode.snapshot();
    const profile = effectiveProfile(s);
    const budget = { remaining:240 * 1024 };
    const canRoute = featureEnabled('map')&&Boolean(settings.routingEnabled && s.zone);
    const sources = featureEnabled('map')||featureEnabled('npcIntel')?rareMobsForZone(s, profile, { includeGeneric:!settings.intelNamedOnly }):[];
    const stars=new Set(planning.plans.get().stars);
    const wanted=item=>stars.has(itemKey(item.name));
    const important=item=>wanted(item)||planning.needed(item);
    const preview=source=>{
        const shown=settings.intelMyClassOnly?source.items:source.allItems;
        return [...source.allItems.filter(important),...shown.filter(item=>!important(item))];
    };
    const npcs = (featureEnabled('npcIntel')?sources:[]).map(source => {
        const relevant=preview(source);
        const list=source.spellLabel?relevant.filter(item=>!isSpellScroll(item.name)):relevant;
        return {
        id:intelIdentity(source), name:source.name, raidInstance:raidVariant(source), defeated:crawlMode.isDefeated(crawlCandidate(source)), level:source.npc?.avgLevel || 0,
        levelMin:source.npc?.levelMin || 0, levelMax:source.npc?.levelMax || 0,
        con:conForLevel(source.npc?.avgLevel, profile.level), named:isNamedSource(source.name), rare:true,
        distance:Number.isFinite(source.distance) ? source.distance : null,
        waypoint:Boolean(waypointCommandForWorldLocation(source.loc)),
        dropCount:list.length,
        ...(source.spellLabel ? {spellLabel:source.spellLabel} : {}),
        lockout:raidVariant(source)&&planning.plans.id?raidStatus(planning.plans.get().raids.find(row=>row.key===intelIdentity(source))):'',
        saved:relevant.some(wanted),needed:relevant.some(planning.needed),
        drops:list.slice(0, 3).map(item => overlayItemSummary(item,budget,planning.view.summary(item,Number(settings.itemTier)||0)))
    };});
    const selected = focusedIntelTarget && zoneKey(focusedIntelTarget.zone) === zoneKey(s.zone) ? focusedIntelTarget : null;
    const navigation = activeRoute?.status === 'ready' && zoneKey(activeRoute.zone) === zoneKey(s.zone) ? viewerApi()?.overlayNavigation?.() : null;
    return { character:s.character, zone:s.zone, crawl, logStatus:bridgeInfo?.logExists ? 'Following selected log' : 'Waiting for log',
        parse:featureEnabled('combat')?compactParseSnapshot(s):null, intel:{ npcs, revision:planning.plans.revision,zone:s.zone, crawlEnabled:crawl.enabled, myClassOnly:Boolean(settings.intelMyClassOnly), itemTier:Number(settings.itemTier) || 0, itemAmplified:settings.itemAmplified===true, canRoute,
            packVersion:pack.meta?.manifestVersion || pack.meta?.version || '', profileKey:JSON.stringify([profile.classes.slice().sort(),settings.itemTier,settings.itemAmplified,settings.era,planning.plans.scopeRevision]),
            focusedNpcId:selected?.id || '', focusSequence:intelFocusSequence },
        map:{ zone:s.zone, viewerZone:viewerZoneTarget(pack.zones,s.zone,parser.zoneShortName), dataVersion:mapDataRevision, location:s.location, selectedNpcId:selected?.id || '', selectedNpcName:selected?.name || '',
            focus:overlayMapFocus && overlayMapFocus.dataVersion === mapDataRevision && zoneKey(overlayMapFocus.zone) === zoneKey(s.zone) ? overlayMapFocus : null,
            npcs:sources.filter(source => source.loc?.length >= 2).map(source => ({id:intelIdentity(source),name:source.name,loc:source.loc,raidInstance:raidVariant(source),defeated:crawlMode.isDefeated(crawlCandidate(source))})),
            route:{ points:navigation?.points || [], message:activeRoute && zoneKey(activeRoute.zone) === zoneKey(s.zone) ? activeRoute.message : '' } } };
}

async function handleOverlayCommand({ action, panel, payload = {} }) {
    if(!featureEnabled('overlays')||!featureEnabled(featureForPanel(panel))||['session:route','session:map-data','session:map-focus','session:cancel-route'].includes(action)&&!featureEnabled('map'))throw Error('This feature is disabled in Settings.');
    if (action === 'session:new-session') { startNewSession(); return; }
    if(action==='session:crawl-mode'){
        crawlMode.context(crawlContext());crawlMode.setEnabled(payload.enabled);renderAll();return crawlMode.snapshot();
    }
    const requestedZone = state().zone;
    const resolveNpc = () => {
        const currentZone = state().zone;
        if (!currentZone || zoneKey(requestedZone) !== zoneKey(currentZone) ||
            (payload.zone && zoneKey(payload.zone) !== zoneKey(currentZone))) throw new Error('That NPC belongs to a previous zone.');
        const npc = npcRecordForName(payload.npc, currentZone, payload.raidInstance);
        if (!npc || (npc.zone && zoneKey(npc.zone) !== zoneKey(currentZone))) throw new Error('That NPC is no longer available in the current zone.');
        if (payload.id !== undefined && payload.id !== intelIdentity(npc)) throw new Error('That NPC source is no longer available.');
        return npc;
    };
    if (action === 'session:item-tier') {
        if (!Number.isInteger(payload.tier) || payload.tier < 0 || payload.tier > 11) throw new Error('Choose an item level from Base to 11.');
        settings.itemTier = payload.tier;
        if (typeof payload.amplified==='boolean') settings.itemAmplified=payload.amplified;
        prefs.save(settings); renderAll(); refreshItemTooltip(); return;
    }
    if (action === 'session:class-filter') {
        if (payload.panel !== 'intel' || typeof payload.enabled !== 'boolean') return;
        settings.intelMyClassOnly = payload.enabled;
        prefs.save(settings); renderAll(); return;
    }
    if (action === 'session:map-data') {
        if (!payload.zone || zoneKey(payload.zone) !== zoneKey(requestedZone)) throw new Error('That map belongs to a previous zone.');
        const rootKey = bridgeInfo?.eqRootPath, revision = mapDataRevision;
        const data = await mapDataLoader.load(requestedZone,parser.zoneShortName);
        if (zoneKey(state().zone) !== zoneKey(requestedZone) || rootKey !== bridgeInfo?.eqRootPath || revision !== mapDataRevision) throw new Error('The map context changed while it was loading.');
        return data;
    }
    if(action==='session:save-item'){
        planning.sync();
        const npc=resolveNpc(),item=knownDropsForNpc(npc).find(x=>x.name===payload.item);
        if(panel!=='intel'||!item||!planning.plans.id||planning.plans.revision!==payload.revision)throw Error('Refresh the current loot before saving.');
        const key=itemKey(item.name);
        planning.plans.edit(plan=>{plan.stars=plan.stars.includes(key)?plan.stars.filter(k=>k!==key):[...plan.stars,key];});
        return;
    }
    if (action === 'session:intel-drops') {
        const npc = resolveNpc(), profile = effectiveProfile(state());
        if(crawlMode.isDefeated({...npc,zone:requestedZone}))throw new Error('This mob is defeated in Crawl mode until you enter the zone again.');
        const loot = npcLoot(npc,knownDropsForNpc(npc).filter(item=>eraAllowed(item.era)));
        const items = loot.items.filter(item => planning.plans.get().stars.includes(itemKey(item.name)) || planning.needed(item) || !settings.intelMyClassOnly || (itemMatchesProfile(item,profile) && itemHasClassStats(item)));
        const budget = {remaining:1024*1024};
        return intelLootResponse(items, loot.spells, item => overlayItemSummary(item,budget,planning.view.summary(item,Number(settings.itemTier)||0)));
    }
    if (action === 'session:select-npc') {
        const npc = resolveNpc(); focusedIntelTarget = {id:intelIdentity(npc),name:npc.name,zone:requestedZone,raidInstance:raidVariant(npc)}; intelFocusSequence++; return;
    }
    if (action === 'session:map-focus') {
        const npc = resolveNpc(), loc = wikiLocationToWorld(npc.loc);
        if (!loc || loc.length < 2) throw new Error('No map location is known for this NPC.');
        overlayMapFocus = {sequence:++overlayMapFocusSequence,id:intelIdentity(npc),name:npc.name,zone:requestedZone,
            loc,dataVersion:mapDataRevision};
        focusedIntelTarget = {id:intelIdentity(npc),name:npc.name,zone:requestedZone,raidInstance:raidVariant(npc)};
        // Camera preview is independent of the log parser and its route start.
        await window.eyeOfZommOverlays.control('show','map'); return;
    }
    if (action === 'session:cancel-route') { clearActiveRoute(); return; }
    if (action === 'session:copy-waypoint') {
        if(panel!=='intel')throw Error('Copy a waypoint from Zone & loot.');
        const command = waypointCommandForWorldLocation(wikiLocationToWorld(resolveNpc().loc));
        if(!command)throw Error('No waypoint is known for this NPC.');
        return {waypointNotice:await copyWaypoint(command)};
    }
    if (action === 'session:wiki') {
        const npc = resolveNpc();
        if (payload.spell !== undefined) {
            const scroll = npcLoot(npc,[]).spells.find(row=>row.name===payload.spell);
            if (panel !== 'intel' || !scroll) throw new Error('That spell is no longer listed for this NPC.');
            openExternal(spellUrl(scroll));
        } else openExternal(wikiUrl(npc.wikiTitle || npc.name));
        return;
    }
    if (action === 'session:route') {
        if (!settings.routingEnabled) throw new Error('Enable path controls in Settings before requesting a route.');
        const npc = resolveNpc();
        return pathToNpc(npc.name,{openMain:false,raidInstance:raidVariant(npc)});
    }
    if (action === 'session:open') {
        if (!['map', 'items', 'npcs', 'combat', 'timers', 'settings'].includes(payload.view)) return;
        if(!featureEnabled(featureForView(payload.view)))throw Error('This feature is disabled in Settings.');
        const npc = payload.npc ? resolveNpc() : null;
        const item = payload.item ? itemRecord(payload.item) : null;
        if (payload.item && !item) throw new Error('That item is no longer available in the current dataset.');
        await window.eyeOfZommOverlays?.control('show-main');
        if (npc) { const current=resolveNpc(); $('#npc-search').value=current.name; selectedNpcKey=intelIdentity(current); }
        if (item) $('#item-search').value = item.name;
        setView(payload.view); renderAll();
    }
}

function currentEraIndex() {
    const idx = ERAS.indexOf(settings.era);
    return idx < 0 ? ERAS.length - 1 : idx;
}

function eraAllowed(era) {
    if (!era) return true;
    if (String(era).toLowerCase() === 'unknown') return false;
    const idx = ERAS.indexOf(era);
    return idx < 0 || idx <= currentEraIndex();
}

function rebuildPackIndexes() {
    lootByNpcZone = new Map();
    lootByNpcName = new Map();
    itemByName = new Map();
    normalizedZoneKeys = new Map();
    renderedDestinationZone = '';
    renderedDestinationCount = 0;
    renderedRareViewerKey = '';
    rareCatalogCache = new Map();
    for (const item of pack.items || []) {
        for (const key of [item.name, item.wikiTitle]) {
            if (key) itemByName.set(String(key).trim().toLowerCase(), item);
        }
        for (const source of item.dropSources || []) {
            const sourceName = String(source?.name || '').trim();
            if (!sourceName) continue;
            const nameKey = npcNameKey(sourceName);
            const zoneNameKey = `${zoneKey(source?.zone)}|${nameKey}`;
            if (!lootByNpcName.has(nameKey)) lootByNpcName.set(nameKey, []);
            lootByNpcName.get(nameKey).push(item);
            if (source?.zone) {
                if (!lootByNpcZone.has(zoneNameKey)) lootByNpcZone.set(zoneNameKey, []);
                lootByNpcZone.get(zoneNameKey).push(item);
            }
        }
    }
}

function knownDropsForNpc(npc) {
    const nameKey = npcNameKey(npc?.name);
    const exact = lootByNpcZone.get(`${zoneKey(npc?.zone)}|${nameKey}`) || [];
    const fallback = lootByNpcName.get(nameKey) || [];
    const seen = new Set();
    return [...exact, ...fallback].filter(item => {
        // A named NPC in another zone or instance must not leak its loot here.
        if (!(item.dropSources || []).some(source => npcNameKey(source.name) === nameKey &&
            (!source.zone || zoneKey(source.zone) === zoneKey(npc?.zone)) && raidVariant(source) === raidVariant(npc))) return false;
        const key = String(item?.wikiTitle || item?.name || '').toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function npcLoot(npc, drops) {
    return groupSpellLoot(npc, drops, pack.observedDrops, spellLootLevels);
}

function spellUrl(scroll) {
    return scroll.wikiTitle ? wikiUrl(scroll.wikiTitle) : wikiSearchUrl(scroll.name.slice(7));
}

function npcSpellDetails(npc, loot, renderItem) {
    if (!loot.label) return '';
    const rows = spellRows(loot.spells, row=>renderItem(row.item,spellLevel(row) || 'Spell scroll'), (row,label)=>
        `<a data-spell="${escapeAttr(row.name)}" href="${escapeAttr(spellUrl(row))}" target="_blank" rel="noopener">${label}</a>`);
    return `<details class="spell-loot" data-item-tooltip-source="spells:${escapeAttr(intelIdentity(npc))}"><summary>${loot.label}</summary><div class="spell-list">${rows}</div></details>`;
}

function selectMapLoot(name, raidInstance) {
    const npc = npcRecordForName(name, state().zone, raidInstance);
    if (!npc) return;
    mapLootSelection = {name:npc.name,zone:state().zone,raidInstance:raidVariant(npc)};
    viewerApi()?.setActiveRareMob?.(npc.name);
    renderMapLootPane(state(),effectiveProfile(state()));
}

function renderMapLootPane(s,profile) {
    const advice=planning.sync();
    travel??=mountTravel({root:$('#travel-tools'),plans:planning.plans,zoneKey,profile:()=>{
        const current=state();
        return current.classes?.length?current:planning.plans.matched?planning.plans.data.snapshot.metadata:{};
    }});
    travel(s.zone);
    const host = $('#map-loot-pane');
    mapLootTier=Number(settings.itemTier)||0;
    if (!host) return;
    if (!mapLootSelection || zoneKey(mapLootSelection.zone) !== zoneKey(s.zone)) {
        mapLootSelection = null; host.hidden = true; renderedItemLists.delete(host); host.replaceChildren(); return;
    }
    const npc = npcRecordForName(mapLootSelection.name,s.zone,mapLootSelection.raidInstance);
    if (!npc) { mapLootSelection = null; host.hidden = true; renderedItemLists.delete(host); host.replaceChildren(); return; }
    const loot = npcLoot(npc,knownDropsForNpc(npc));
    const drops = loot.items.sort((a,b) =>
        Number(itemMatchesProfile(b,profile))-Number(itemMatchesProfile(a,profile)) || String(a.name).localeCompare(String(b.name)));
    const location = wikiLocationToWorld(npc.loc);
    const renderDrop = (item,level) => {
        const stats = scaledItemStats(item,mapLootTier,{amplified:settings.itemAmplified===true}),baseStats=catalogBaseStats(item);
        return `<article class="data-card map-loot-item" data-item-tooltip-source="map-loot:${esc(item.wikiTitle||item.name)}">${advice.markers(item,mapLootTier)}<div class="item-card-heading">${itemIconHtml(item)}<div><h3 ${itemHoverAttrs(item)}>${esc(item.name)}</h3><div class="sub">${esc(level||(item.slots||[]).join(' · ')||'Unknown slot')}</div></div></div>
            <div class="pill-row">${(item.classes||[]).map(c=>`<span class="pill">${esc(c)}</span>`).join('')}${item.era?`<span class="pill">${esc(item.era)}</span>`:''}</div>
            <div class="stats">${Object.entries(stats).map(([key,value])=>`<div class="stat ${isItemStatModified(baseStats[key],value,mapLootTier)?'is-scaled':''}"><span>${esc(key.replace(/_/g,' '))}</span><strong>${formatNum(value)}</strong></div>`).join('')||'<span class="sub">Stats have not been recorded on the wiki.</span>'}</div>
            ${item.notes?`<p class="sub">${esc(item.notes)}</p>`:''}<a class="mini-button" href="${wikiUrl(item.wikiTitle||item.name)}" target="_blank" rel="noopener">Item wiki</a></article>`;
    };
    const cards = drops.map(item=>renderDrop(item)).join('') + npcSpellDetails(npc,loot,renderDrop);
    const knownCount = drops.length + loot.spells.filter(row=>!row.observed).length;
    const markup = `<div class="map-loot-heading"><div><span class="eyebrow">${raidVariant(npc)?'RAID ZONE':'NORMAL ZONE'}</span><h2>${esc(npc.name)}</h2><p class="sub">${npc.avgLevel?`Level ${esc(npc.avgLevel)} · `:''}${knownCount} known drops</p></div><button type="button" class="text-button" data-close-map-loot aria-label="Close loot pane">✕</button></div>
        <div class="map-loot-controls"><label>Item tier <input type="range" min="0" max="11" step="1" value="${mapLootTier}" data-map-loot-tier><output>${mapLootTier?`Tier ${mapLootTier}`:'Base'}</output></label>
        <label ${mapLootTier===11?'':'hidden'}><input type="checkbox" data-map-amplified ${settings.itemAmplified===true?'checked':''}> Amplified</label>
        <div class="card-actions">${location?`<button type="button" class="mini-button" data-map-loot-route>${s.location?'Route':'Route · /loc'}</button>`:''}${location?`<button type="button" class="mini-button" data-map-loot-waypoint>Copy /waypoint</button>`:''}<a class="mini-button" href="${wikiUrl(npc.wikiTitle||npc.name)}" target="_blank" rel="noopener">Monster wiki</a></div></div>
        <div class="map-loot-items">${cards||'<div class="empty-state">No drops recorded in the current wiki dataset.</div>'}</div>`;
    host.hidden = false;
    if (replaceItemList(host,markup)) {
        host.querySelector('[data-close-map-loot]').onclick = () => {mapLootSelection=null;renderMapLootPane(state(),effectiveProfile(state()));};
        host.querySelector('[data-map-loot-route]')?.addEventListener('click',()=>{void pathToNpc(npc.name,{raidInstance:raidVariant(npc)});});
        host.querySelector('[data-map-loot-waypoint]')?.addEventListener('click',async()=>{
            const command=waypointCommandForWorldLocation(location);
            await copyWaypoint(command);
        });
        host.querySelector('[data-map-amplified]').onchange = event => {
            settings.itemAmplified=event.target.checked; prefs.save(settings);renderMapLootPane(state(),effectiveProfile(state()));
        };
        host.querySelector('[data-map-loot-tier]').oninput = event => {
            host.querySelector('[data-map-amplified]').parentElement.hidden=Number(event.target.value)!==11;
            event.target.nextElementSibling.textContent=Number(event.target.value)?`Tier ${event.target.value}`:'Base';
        };
        host.querySelector('[data-map-loot-tier]').onchange = event => {
            mapLootTier=Number(event.target.value)||0;settings.itemTier=mapLootTier;prefs.save(settings);renderMapLootPane(state(),effectiveProfile(state()));
        };
    }
    refreshItemTooltip();
}

function npcRecordForName(name, zone = state().zone, raidInstance) {
    const wanted = npcNameKey(name);
    if (!wanted) return null;
    const matches = allNpcsForState(state()).filter(npc =>
        npcNameKey(npc.name) === wanted &&
        (!zone || !npc.zone || zoneKey(npc.zone) === zoneKey(zone)) &&
        (typeof raidInstance !== 'boolean' || raidVariant(npc) === raidInstance)
    );
    const direct = matches.find(npc => !raidVariant(npc)) || matches[0];
    if (direct) return direct;
    const source = rareMobsForZone(state(),effectiveProfile(state()),{includeGeneric:true}).find(source =>
        npcNameKey(source.name) === wanted && (!zone || zoneKey(source.zone) === zoneKey(zone)) &&
        (typeof raidInstance !== 'boolean' || raidVariant(source) === raidInstance));
    return source ? {...source.npc,name:source.name,zone:source.zone,raidInstance:raidVariant(source)} : null;
}

function allNpcsForState(s) {
    const observed = s.observed.map(o => ({
        name:o.name, zone:o.zone, avgLevel:o.level || 0, levelMin:o.level || 0, levelMax:o.level || 0,
        era:'Observed', wikiTitle:o.name, observed:true, damageDone:o.damageDone || 0
    }));
    const merged = new Map();
    for (const npc of [...pack.npcs, ...observed]) {
        const key = intelIdentity(npc);
        const old = merged.get(key);
        if (!old || npc.observed) merged.set(key, Object.assign({}, old || {}, npc));
    }
    return Array.from(merged.values());
}

function rareMobsForZone(s, profile, options = {}) {
    if (!s.zone) return [];
    const includeGeneric = Boolean(options.includeGeneric);
    const cacheKey = JSON.stringify([
        zoneKey(s.zone),
        settings.era,
        profile.classes.slice().sort(),
        includeGeneric,
        pack.meta?.manifestVersion || pack.meta?.version || ''
    ]);
    let catalog = rareCatalogCache.get(cacheKey);
    if (!catalog) {
        const sources = new Map();
        const addSource = (name, raidInstance = false) => {
            name = String(name || '').trim();
            if (!name || (!includeGeneric && !isNamedSource(name))) return null;
            const key = `${npcNameKey(name)}|${raidInstance ? 'raid' : 'normal'}`;
            if (!sources.has(key)) sources.set(key, { name, zone:s.zone, raidInstance, npc:null, allItems:[], items:[] });
            return sources.get(key);
        };

        for (const npc of pack.npcs || []) {
            if (zoneKey(npc.zone) !== zoneKey(s.zone)) continue;
            const source = addSource(npc.name,raidVariant(npc));
            if (source) source.npc = npc;
        }
        for (const item of pack.items || []) {
            if (!eraAllowed(item.era)) continue;
            for (const drop of item.dropSources || []) {
                if (zoneKey(drop.zone) !== zoneKey(s.zone)) continue;
                const source = addSource(drop.name,raidVariant(drop));
                if (source) source.allItems.push(item);
            }
        }

        for (const source of sources.values()) {
            const seen = new Set();
            source.allItems = source.allItems.filter(item => {
                const key = String(item.wikiTitle || item.name || '').toLowerCase();
                if (!key || seen.has(key)) return false;
                seen.add(key);
                return true;
            });
            source.items = source.allItems.filter(item => itemMatchesProfile(item, profile) && itemHasClassStats(item));
            source.spellLabel = npcLoot(source.npc || source, source.allItems).label;
            source.loc = wikiLocationToWorld(source.npc?.loc);
        }
        catalog = Array.from(sources.values());
        rareCatalogCache.set(cacheKey, catalog);
    }

    return catalog.map(source => ({
        ...source,
        distance:source.loc?.length >= 2 && s.location
            ? Math.hypot(
                source.loc[0] - s.location.x,
                source.loc[1] - s.location.y,
                ...(source.loc.length >= 3 ? [source.loc[2] - s.location.z] : [])
            )
            : Infinity
    })).sort((left, right) =>
        right.items.length - left.items.length ||
        Number(Boolean(right.loc?.length >= 2)) - Number(Boolean(left.loc?.length >= 2)) ||
        left.distance - right.distance ||
        left.name.localeCompare(right.name)
    );
}

function syncRareMobsToViewer(force = false) {
    const s = state();
    const apiObj = viewerApi();
    if (!apiObj?.setRareMobs || !apiObj.status?.().zone || !s.zone) return false;
    const profile = effectiveProfile(s);
    const sources = rareMobsForZone(s, profile)
        .filter(source => source.loc?.length >= 2)
        .sort((left, right) =>
            right.items.length - left.items.length ||
            right.allItems.length - left.allItems.length ||
            left.name.localeCompare(right.name)
        )
        .slice(0, 180);
    const payload = sources.map(source => ({
        id:intelIdentity(source),
        raidInstance:raidVariant(source),
        name:source.name,
        wikiTitle:source.npc?.wikiTitle || source.name,
        loc:source.loc,
        level:Number(source.npc?.avgLevel) || 0,
        dropCount:source.allItems.length,
        classDropCount:source.items.length,
        defeated:crawlMode.isDefeated(crawlCandidate(source))
    }));
    const key = JSON.stringify([
        zoneKey(s.zone),
        pack.meta?.manifestVersion || pack.meta?.version || '',
        profile.classes.slice().sort(),
        payload.map(entry => [entry.id, entry.name, entry.loc, entry.dropCount, entry.classDropCount,entry.defeated])
    ]);
    if (!force && key === renderedRareViewerKey) return true;
    renderedRareViewerKey = key;
    apiObj.setRareMobs(payload);
    apiObj.setActiveRareMob?.(mapLootSelection?.name || activeRoute?.name || '');
    return true;
}

function renderHeader(s, profile) {
    $('#top-character').textContent = s.character || '—';
    $('#top-classes').textContent = profile.classes.length ? profile.classes.join('/') : '—';
    $('#top-level').textContent = profile.level || '—';
    const tracking = needsLog(features);
    $('#top-zone').textContent = tracking ? s.zone || 'Waiting for log' : 'Log paused';
    $('#hero-zone').textContent = tracking ? s.zone || 'Waiting for EverQuest log…' : 'Log paused';
    const zr = zoneRecord(s.zone);
    const link = $('#zone-wiki-link');
    if (tracking && (zr || s.zone)) {
        link.href = wikiUrl(zr?.wikiTitle || s.zone);
        link.style.display = '';
    } else {
        link.removeAttribute('href');
        link.style.display = 'none';
    }
}

function renderMetrics(s, profile) {
    const fight = featureEnabled('combat')&&s.fight?.active ? s.fight : null;
    $('#metric-fight').textContent = !featureEnabled('combat')?'Disabled':fight ? `${formatNum(fight.dps)} DPS` : '0 DPS';
    $('#metric-fight-detail').textContent = fight ? `${fight.name} · ${formatNum(fight.damage)} damage${fight.active ? ' · active' : ''}` : 'No outgoing damage yet';
    clearTimeout(fightExpiryTimer);
    if (fight) {
        const remaining = (settings.encounterGapSeconds * 1000) - (Date.now() - Number(fight.lastAt || 0));
        fightExpiryTimer = setTimeout(renderAll, Math.max(100, remaining + 50));
    }
}

function renderOverviewNpcs(s, profile) {
    const host = $('#overview-npcs');
    if (!s.zone) {
        host.className = 'list-stack empty-state';
        host.textContent = 'Type /who in EverQuest to show nearby NPCs, or choose View all to browse every zone.';
        return;
    }
    let npcs = allNpcsForState(s).filter(n => zoneKey(n.zone) === zoneKey(s.zone));
    npcs = npcs.filter(n => eraAllowed(n.era) || n.observed);
    npcs.sort((a,b) => {
        const da = a.avgLevel ? Math.abs(a.avgLevel - profile.level) : 999;
        const db = b.avgLevel ? Math.abs(b.avgLevel - profile.level) : 999;
        return da - db || a.name.localeCompare(b.name);
    });
    npcs = npcs.slice(0,6);
    if (!npcs.length) {
        host.className = 'list-stack empty-state';
        host.textContent = 'No NPCs known for the current zone yet. Consider or fight something and it will appear here.';
        return;
    }
    host.className = 'list-stack';
    const markup = npcs.map(n => {
        const con = conForLevel(n.avgLevel, profile.level);
        return `<button type="button" class="list-row overview-npc npc-con-${con.key}" data-npc-key="${esc(intelIdentity(n))}" data-name="${esc(n.name)}">
            <span class="con-dot ${conClass(con.key)}"></span>
            <span class="overview-npc-name"><strong>${esc(n.name)}</strong><small>${n.avgLevel ? `Level ${n.avgLevel}` : 'Level unknown'}${raidVariant(n)?' · Raid':''}${n.observed ? ' · observed' : ''}</small></span>
            <span class="${conClass(con.key)}">${esc(con.label)}</span><span aria-hidden="true">›</span>
        </button>`;
    }).join('');
    if(host._npcMarkup===markup && host.firstElementChild)return;
    const focused=host.contains(document.activeElement)?document.activeElement.dataset.npcKey:null;
    host.innerHTML=markup;host._npcMarkup=markup;
    if(focused)[...host.children].find(row=>row.dataset.npcKey===focused)?.focus({preventScroll:true});
}

function eventText(e, separateTarget=false) {
    if (e.type === 'zone') return `Entered ${e.zone}`;
    if (e.type === 'death') return e.killer ? 'Slain by '+e.killer : 'You died';
    if (e.type === 'profile') return `${e.character || 'Character'} detected at level ${e.level} · ${(e.classes||[]).join('/')}`;
    if (e.type === 'location') return formatWorldLocationForPlayer(e.location, 1);
    if (e.type === 'consider') return `${e.target.name} considered at level ${e.target.level}`;
    if (e.type === 'damage') return separateTarget ? e.source : `${e.source} → ${e.victim}`;
    if (e.type === 'taken' || e.type === 'combatant-damage' || e.type === 'combatant-heal') {
        const actor = e.type === 'taken' ? (e.attackerKnown === false ? 'Unknown attacker' : e.attacker)
            : (e.actorKnown === false ? 'Unknown' : e.actor);
        return separateTarget ? `${actor} · ${e.source}` : `${actor} → ${e.target} · ${e.source}`;
    }
    if (e.type === 'cast-begin' || e.type === 'combatant-cast-begin') return `${e.actor || 'You'} → ${e.spell}`;
    if (e.type === 'cast-interrupt') return 'Casting interrupted';
    if (e.type === 'combatant-cast-failed') return `${e.actor} failed to cast`;
    if (e.type === 'dot-wearoff') return `${e.spell} wore off ${e.target}`;
    if (e.type === 'aa-gain') return 'Ability point gained';
    if (e.type === 'heal') return separateTarget ? e.source : `${e.source}: healed ${e.target}`;
    if (e.type === 'kill') return separateTarget ? 'Slain' : `Slain ${e.victim}`;
    if (e.type === 'rune') return 'Rune capacity granted';
    if (e.type === 'loot') return `${Number(e.quantity) > 1 ? `${e.quantity}× ` : ''}${e.item} · from ${e.source || 'Unknown'}`;
    return e.type;
}

function renderEvents(s) {
    // Repeated /loc lines drive the map but should not flood the Overview.
    const events = s.recentEvents.filter(event => event.type !== 'location' &&
        (featureEnabled('combat') || !['damage','heal','taken','rune','combatant-damage','combatant-heal','aa-gain',
            'kill','death','cast-begin','combatant-cast-begin','combatant-cast-failed','cast-interrupt','dot-wearoff'].includes(event.type)) &&
        (featureEnabled('drops') || event.type !== 'loot')).slice(0,12);
    const html = events.map(e => `<div class="event-row"><span class="event-type">${esc(e.type)}</span><span>${esc(eventText(e))}</span><span class="event-value">${e.amount ? formatNum(e.amount) : ''}</span></div>`).join('');
    $('#recent-events').className = events.length ? 'event-feed' : 'event-feed empty-state';
    $('#recent-events').innerHTML = events.length ? html : 'Waiting for log activity.';
}

function renderCombat(s) {
    $('#combat-damage').textContent = formatNum(s.totalDamage);
    $('#combat-dps').textContent = formatNum(s.sessionDps);
    $('#combat-healing').textContent = formatNum(s.totalHealing);
    $('#combat-rune-capacity').textContent = `${formatNum(s.totalRuneCapacity)} rune capacity granted`;
    $('#combat-observed').textContent = s.observed.length.toLocaleString();
}

function encounterLabel(encounter) {
    return `${encounter.name || 'Encounter'} · ${formatTime(encounter.startAt)}`;
}

function renderEncounters(s) {
    const encounters = s.encounters || [];
    const eventHost=$('#combat-events'),pageSize=200;
    if (!encounters.length) {
        selectedEncounterId = '';
        $('#combat-encounters').className = 'encounter-list empty-state';
        $('#combat-encounters').textContent = 'No encounters yet.';
        $('#encounter-detail-title').textContent = 'Select an encounter';
        drawRecaps($('#death-recap'),null);
        delete eventHost.dataset.encounterId;delete eventHost.dataset.eventPage;
        eventHost.innerHTML = '<div class="empty-state">No parsed combat events yet.</div>';
        return;
    }

    if (!encounters.some(encounter => encounter.id === selectedEncounterId)) {
        selectedEncounterId = encounters[0].id;
    }
    $('#combat-encounters').className = 'encounter-list';
    $('#combat-encounters').innerHTML = encounters.slice(0, 100).map(encounter => `
        <button type="button" class="encounter-row ${encounter.id === selectedEncounterId ? 'is-active' : ''}" data-encounter-id="${esc(encounter.id)}">
            <strong>${esc(encounterLabel(encounter))}</strong>
            <small><span>${encounter.active ? 'Active · ' : ''}${formatNum(encounter.damage)} damage · ${formatNum(encounter.dps)} DPS</span><span>${encounter.duration.toFixed(1)}s</span></small>
        </button>`).join('');
    $('#combat-encounters').querySelectorAll('[data-encounter-id]').forEach(button => {
        button.addEventListener('click', () => {
            selectedEncounterId = button.dataset.encounterId;
            renderEncounters(state());
        });
    });

    const selected = encounters.find(encounter => encounter.id === selectedEncounterId) || encounters[0];
    $('#encounter-detail-title').textContent = encounterLabel(selected);
    drawRecaps($('#death-recap'),selected);
    const events=selected.events||[],pageCount=Math.max(1,Math.ceil(events.length/pageSize));
    const previousPage=eventHost.dataset.encounterId===selected.id?Number(eventHost.dataset.eventPage)||0:0;
    const page=Math.max(0,Math.min(pageCount-1,previousPage)),end=events.length-page*pageSize,start=Math.max(0,end-pageSize);
    eventHost.dataset.encounterId=selected.id;eventHost.dataset.eventPage=String(page);
    const count=page===0?`Showing the latest ${formatNum(end-start)} of ${formatNum(events.length)} events.`:`Showing events ${formatNum(page*pageSize+1)}–${formatNum(page*pageSize+end-start)} of ${formatNum(events.length)}, newest first.`;
    const navigation=pageCount>1?`<div class="capture-actions"><button class="secondary-button" type="button" data-combat-events-newer ${page===0?'disabled':''}>← Newer</button><span class="settings-helper">Page ${page+1} of ${pageCount}</span><button class="secondary-button" type="button" data-combat-events-older ${page===pageCount-1?'disabled':''}>Older →</button></div>`:'';
    eventHost.innerHTML = (events.length?`<p class="settings-helper" role="status">${count} Encounter totals include all events.</p>${navigation}`:'')+events.slice(start,end).reverse().map(e => `
        <div class="combat-line"><span>${esc(e.type)}</span><span>${esc(eventText(e,true))}</span><span>${esc(e.victim || e.target || '')}</span><span>${e.amount ? formatNum(e.amount) : ''}</span></div>`
    ).join('') || '<div class="empty-state">No events recorded for this encounter.</div>';
    eventHost.querySelector('[data-combat-events-newer]')?.addEventListener('click',()=>{eventHost.dataset.eventPage=String(page-1);renderEncounters(state());});
    eventHost.querySelector('[data-combat-events-older]')?.addEventListener('click',()=>{eventHost.dataset.eventPage=String(page+1);renderEncounters(state());});
}

function renderDropLog(s) {
    const entries = s.lootLog || [];
    const itemCount = entries.reduce((sum, entry) => sum + Math.max(1, Number(entry.quantity) || 1), 0);
    $('#drop-count').textContent = itemCount.toLocaleString();
    $('#drop-source-count').textContent = new Set(entries.map(entry => `${entry.zone}|${entry.source}`)).size.toLocaleString();
    $('#drop-current-zone').textContent = s.zone || '—';
    const host = $('#drop-log');
    if (!entries.length) {
        host.className = 'drop-table empty-state';
        host.textContent = 'No loot lines observed yet.';
        return;
    }
    host.className = 'drop-table';
    host.innerHTML = entries.slice(0, 500).map(entry => {
        const rate = entry.estimatedRate === null
            ? 'Collecting kill data'
            : `${entry.estimatedRate.toFixed(entry.estimatedRate < 10 ? 1 : 0)}% observed`;
        const evidence = entry.killsObserved
            ? `${entry.dropsObserved} drop${entry.dropsObserved === 1 ? '' : 's'} / ${entry.killsObserved} kill${entry.killsObserved === 1 ? '' : 's'}`
            : 'No matching kill count yet';
        return `<div class="drop-row">
            <div><strong ${itemHoverAttrs(entry.baseItem)}>${Number(entry.quantity) > 1 ? `${entry.quantity}× ` : ''}${esc(entry.item)}</strong><small>${esc(entry.zone || 'Unknown zone')}</small></div>
            <div>${esc(entry.source || 'Unknown source')}</div>
            <div>${formatTime(entry.at)}</div>
            <div class="drop-rate">${rate}<small>${evidence}</small></div>
        </div>`;
    }).join('');
}

function tooltipHtml(item,target) {
    const tier = target?.closest('#map-loot-pane') ? mapLootTier : Number(settings.itemTier) || 0;
    return catalogItemboxMarkup(item,{stats:scaledItemStats(item,tier,{amplified:settings.itemAmplified===true}),baseStats:catalogBaseStats(item),tier,icon:itemIconSource(item),showSources:true});
}

function positionTooltip(event) {
    const tooltip = $('#item-tooltip');
    if (!tooltip || tooltip.hidden) return;
    const gap = 14;
    const rect = tooltip.getBoundingClientRect();
    let left = event.clientX + gap;
    let top = event.clientY + gap;
    if (left + rect.width > window.innerWidth - 8) left = event.clientX - rect.width - gap;
    if (top + rect.height > window.innerHeight - 8) top = event.clientY - rect.height - gap;
    tooltip.style.left = `${Math.max(8, left)}px`;
    tooltip.style.top = `${Math.max(8, top)}px`;
}

function showItemTooltip(target, event) {
    itemTooltipHover.cancel();
    const item = itemRecord(target?.dataset?.itemTitle);
    const tooltip = $('#item-tooltip');
    if (!item || !tooltip) { hideItemTooltip(); return; }
    activeTooltipItem = item;
    activeTooltipTarget = target;
    activeTooltipMode = Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY) ? 'pointer' : 'focus';
    const rect = target.getBoundingClientRect();
    lastTooltipPointer = Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)
        ? { clientX:event.clientX, clientY:event.clientY }
        : { clientX:Math.min(window.innerWidth - 8, rect.right), clientY:Math.min(window.innerHeight - 8, rect.bottom) };
    tooltip.innerHTML = tooltipHtml(item,target);
    tooltip.hidden = false;
    positionTooltip(lastTooltipPointer);
}

function refreshItemTooltip() {
    const tooltip = $('#item-tooltip');
    if (!activeTooltipItem || !tooltip || tooltip.hidden) return;
    // A changed list may reorder rows or contain duplicate drops. Resolve the
    // actual pointer/focus surface, never another occurrence of the old name.
    const target = activeTooltipMode === 'pointer'
        ? document.elementFromPoint(lastTooltipPointer?.clientX,lastTooltipPointer?.clientY)?.closest?.('[data-item-title]')
        : document.activeElement?.closest?.('[data-item-title]');
    if (!target?.closest('.view.is-active')) { hideItemTooltip(); return; }
    activeTooltipItem = itemRecord(target.dataset.itemTitle); activeTooltipTarget = target;
    if (!activeTooltipItem) { hideItemTooltip(); return; }
    tooltip.innerHTML = tooltipHtml(activeTooltipItem,target);
    if (lastTooltipPointer) positionTooltip(lastTooltipPointer);
}

function hideItemTooltip() {
    itemTooltipHover.cancel();
    const tooltip = $('#item-tooltip');
    if (tooltip) tooltip.hidden = true;
    activeTooltipItem = null;
    activeTooltipTarget = null;
    activeTooltipMode = '';
    lastTooltipPointer = null;
}

function renderNpcList(s, profile) {
    planning.sync();
    camp.draw(s,rareMobsForZone(s,profile));
    const saved=new Set(planning.plans.get().stars);
    const important=item=>saved.has(itemKey(item.name))||planning.needed(item);
    const query = $('#npc-search')?.value.trim().toLowerCase() || '';
    const currentOnly = $('#npc-current-zone')?.checked ?? true;
    let npcs = allNpcsForState(s).filter(n => (eraAllowed(n.era) || n.observed));
    if (currentOnly && s.zone) npcs = npcs.filter(n => zoneKey(n.zone) === zoneKey(s.zone));
    if (query) npcs = npcs.filter(n => `${n.name} ${n.zone}`.toLowerCase().includes(query));
    const relevance = new Map(npcs.map(npc => {
        const allowed=knownDropsForNpc(npc).filter(item=>eraAllowed(item.era));
        const classDrops=allowed.filter(item=>itemMatchesProfile(item,profile)).length;
        const wanted=allowed.some(important);
        const levelDistance = npc.avgLevel && profile.level ? Math.abs(Number(npc.avgLevel) - Number(profile.level)) : 50;
        return [npc, (wanted ? 1000 : 0) + (isNamedSource(npc.name) ? 200 : 0) + Math.min(classDrops, 8) * 25 - levelDistance];
    }));
    npcs.sort((a,b) => (selectedNpcKey?Number(intelIdentity(b)===selectedNpcKey)-Number(intelIdentity(a)===selectedNpcKey):0) || relevance.get(b) - relevance.get(a) || a.name.localeCompare(b.name));
    const total = npcs.length;
    const visible = npcs.slice(0, 300);

    let markup = visible.map(n => {
        const con = conForLevel(n.avgLevel, profile.level);
        const selected=intelIdentity(n)===selectedNpcKey;
        const loot = npcLoot(n,knownDropsForNpc(n).filter(item => eraAllowed(item.era)));
        const drops = loot.items.sort((left, right) =>
            Number(important(right))-Number(important(left)) ||
            Number(itemMatchesProfile(right, profile)) - Number(itemMatchesProfile(left, profile)) ||
            itemBrowsePriority(right, s.zone) - itemBrowsePriority(left, s.zone)
        ).slice(0, selected ? loot.items.length : 4);
        const renderDrop = (item,level) => {
            const icon = itemIconSource(item);
            return `<a href="${wikiUrl(item.wikiTitle || item.name)}" target="_blank" rel="noopener" ${itemHoverAttrs(item)}>${icon ? `<img class="known-drop-icon" src="${esc(icon)}" alt="">` : '<span class="known-drop-icon item-icon-placeholder" aria-hidden="true">◇</span>'}<span class="known-drop-name">${saved.has(itemKey(item.name))?'★ ':''}${esc(item.name)}${planning.needed(item)?' · Needed':''}</span>${level ? `<small class="spell-level">${esc(level)}</small>` : ''}</a>`;
        };
        const worldLocation = wikiLocationToWorld(n.loc);
        return `<article class="data-card npc-card npc-con-${con.key}" ${selected?'data-npc-selected tabindex="-1"':''} data-item-tooltip-source="${esc(intelIdentity(n))}">
            <div class="card-top">
                <div><h3>${waypointNameControl(n.name, worldLocation)}</h3><div class="sub">${esc(n.zone || 'Unknown zone')}${raidVariant(n)?' · Raid':''}</div></div>
                <span class="pill ${conClass(con.key)}">${esc(con.label)}</span>
            </div>
            <div class="pill-row" style="margin-top:9px">
                <span class="pill">${n.avgLevel ? `Level ${n.avgLevel}` : 'Level unknown'}</span>
                ${n.era && n.era !== 'Observed' ? `<span class="pill">${esc(n.era)}</span>` : ''}
                ${n.observed ? '<span class="pill">Observed locally</span>' : ''}
            </div>
            ${drops.length ? `<div class="known-drops"><span class="filter-label">Known drops</span>${drops.map(item=>renderDrop(item)).join('')}</div>` : ''}
            ${npcSpellDetails(n,loot,renderDrop)}
            ${n.damageDone ? `<div class="sub" style="margin-top:9px">${formatNum(n.damageDone)} damage observed this session</div>` : ''}
            <div class="card-actions">
                <a class="mini-button" href="${wikiUrl(n.wikiTitle || n.name)}" target="_blank" rel="noopener">Open on Wiki</a>
                ${worldLocation && s.zone && zoneKey(s.zone)===zoneKey(n.zone)?`<button class="mini-button path-npc" data-npc="${esc(n.name)}" data-raid="${raidVariant(n)}">${!featureEnabled('map')?'Copy /waypoint':s.location?'Path in map':'Route · /loc'}</button>`:''}
            </div>
        </article>`;
    }).join('') || '<div class="empty-state">No NPCs match the current filters.</div>';
    if (total > visible.length) {
        markup += `<div class="result-limit">Showing the first ${visible.length.toLocaleString()} of ${total.toLocaleString()} matches. Narrow the search to see more.</div>`;
    }
    const host = $('#npc-list');
    if (replaceItemList(host,markup)) {
        bindPathButtons(host); bindWaypointButtons(host);
    }
    refreshItemTooltip();
}

function renderItems(s, profile) {
    const view=planning.sync(), {plans,filters}=planning;
    const query = $('#item-search')?.value.trim().toLowerCase() || '';
    const tier = Number(settings.itemTier) || 0;
    const selectedSlot = String($('#item-slot')?.value || settings.itemSlot || '').toUpperCase();
    const sortMode = $('#item-sort')?.value || settings.itemSort || 'recommended';
    const currentZoneOnly = Boolean($('#item-current-zone')?.checked && s.zone);
    const classes=profile.classes.length?profile.classes:plans.classes;
    const classLabel = settings.itemAnyClass ? 'any class' : classes.length ? classes.join('/') : 'all classes';
    const scope= currentZoneOnly ? s.zone : 'All zones';
    const matches=(pack.items||[]).filter(item=>!query||`${item.name} ${(item.classes||[]).join(' ')} ${(item.slots||[]).join(' ')} ${(item.dropSources||[]).map(d=>d.name+' '+(d.zone||'')).join(' ')}`.toLowerCase().includes(query));
    const checks=[
        ['saved','Show unsaved items',item=>!filters.saved || plans.get().stars.includes(itemKey(item.name))],
        ['owned','Show unowned items',item=>!filters.onlyOwned || plans.owned(itemKey(item.name))],
        ['slot','Show all slots',item=>!selectedSlot || item.slots?.some(slot=>String(slot).toUpperCase()===selectedSlot)],
        ['zone','Show all zones',item=>!currentZoneOnly || itemDropsInZone(item,s.zone)],
        ['any','Show all classes',item=>settings.itemAnyClass || !classes.length || itemMatchesProfile(item,{classes})],
        ['era','Show later eras',item=>eraAllowed(item.era)]
    ];
    const items=matches.filter(item=>checks.every(([, ,test])=>test(item)));
    if(sortMode!=='name'){
        const ranks=new Map(items.map(item=>{
            const best=plans.compare(item,tier,settings.itemAmplified===true,selectedSlot)[0];
            const priority=itemBrowsePriority(item,s.zone);
            return [item,{rank:best?.rank||0,ratio:best?.ratio||0,priority}];
        }));
        items.sort((a,b)=>{
            const x=ranks.get(a), y=ranks.get(b);
            return y.rank-x.rank || y.ratio-x.ratio || y.priority-x.priority || a.name.localeCompare(b.name);
        });
    }else items.sort((a,b)=>a.name.localeCompare(b.name));
    const total = items.length;
    const visible = items.slice(0, 250);
    planning.toolbar({zone:s.zone,classes,slot:selectedSlot,sort:sortMode,any:settings.itemAnyClass,era:settings.era,tier,currentZone:currentZoneOnly,
        hasBaseline:plans.matched && plans.data.baseline.size>0});
    $('#item-context').innerHTML=esc(total.toLocaleString()+' '+(total===1?'item':'items'))+'<span class="plan-reader"> · '+esc([classLabel,scope,'Through '+settings.era].join(' · '))+'</span>';
    let markup=visible.map((item,index)=>{
        const scaled=scaledItemStats(item,tier,{amplified:settings.itemAmplified===true}),base=catalogBaseStats(item);
        const stats='<div class="stats">'+Object.entries(scaled).map(([key,val])=>`<div class="stat ${isItemStatModified(base[key],val,tier)?'is-scaled':''}"><span>${esc(key.replace(/_/g,' '))}</span><strong>${val===null?'?':key==='WT'?esc(val):formatNum(val)}</strong></div>`).join('')+'</div>';
        return view.row(item,s,tier,selectedSlot,filters.expanded.has(itemKey(item.name)),index,{stats,onlyOwned:filters.onlyOwned});
    }).join('');
    if(!total){
        const fix=checks.find(([field])=>matches.some(item=>checks.every(([other,,test])=>
            field===other ? field!=='era'||item.era!== 'Unknown'&& ERAS.indexOf(item.era)<=ERAS.indexOf($('#era-select').options[$('#era-select').options.length-1]?.value) : test(item))));
        markup=`<div class="empty-state item-empty-state">No matching items. ${fix?`<button type="button" class="secondary-button" data-plan="clear" data-value="${fix[0]}" ${fix[0]==='zone'?'data-broaden-items':''}>${fix[1]}</button>`:''}</div>`;
    }
    if(total>visible.length)markup+=`<div class="result-limit">Showing ${visible.length} of ${total.toLocaleString()} matches. Narrow the search to see more.</div>`;
    replaceItemList($('#item-list'),markup);
    refreshItemTooltip();
}

function buildClassChips() {
    for (const host of [$('#class-chips'), $('#settings-class-chips')]) {
        const items = host.id === 'class-chips';
        host.innerHTML = `${items ? '<button class="chip" data-class-any="1">Any</button>' : ''}<button class="chip" data-class-auto="1">Auto</button>${CLASSES.map(c => `<button class="chip" data-class="${c}">${c}</button>`).join('')}`;
        host.querySelector('[data-class-any]')?.addEventListener('click', () => {
            settings.itemAnyClass = true;
            prefs.save(settings);
            updateClassChipState();
            renderAll();
        });
        host.querySelector('[data-class-auto]').addEventListener('click', () => {
            if (items) settings.itemAnyClass = false;
            settings.manualClasses = [];
            prefs.save(settings);
            updateClassChipState();
            renderAll();
        });
        host.querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
            const c = btn.dataset.class;
            if (!c) return;
            if (items && settings.itemAnyClass) {settings.itemAnyClass = false;settings.manualClasses = [];}
            settings.manualClasses = settings.manualClasses.includes(c)
                ? settings.manualClasses.filter(x => x !== c)
                : [...settings.manualClasses, c];
            prefs.save(settings);
            updateClassChipState();
            renderAll();
        }));
    }
    updateClassChipState();
}

function updateClassChipState() {
    const detected = new Set((state().classes || []).map(value => String(value).toUpperCase()));
    const automatic = !settings.manualClasses.length;
    $$('[data-class-any]').forEach(button => {
        button.classList.toggle('is-active', settings.itemAnyClass);
        button.setAttribute('aria-pressed', String(settings.itemAnyClass));
        button.title = 'Show items for any class';
    });
    $$('[data-class-auto]').forEach(button => {
        const any = settings.itemAnyClass && Boolean(button.closest('#class-chips'));
        button.classList.toggle('is-active', automatic && !any);
        button.setAttribute('aria-pressed', String(automatic && !any));
        button.title = automatic && !any
            ? (detected.size ? `Using ${Array.from(detected).join('/')}` : 'Classes will be read from the active log')
            : 'Use the classes detected in the active log';
    });
    $$('[data-class]').forEach(button => {
        const any = settings.itemAnyClass && Boolean(button.closest('#class-chips'));
        const selected = !any && (automatic ? detected.has(button.dataset.class) : settings.manualClasses.includes(button.dataset.class));
        button.classList.toggle('is-active', selected);
        button.classList.toggle('is-auto', automatic && selected);
        button.setAttribute('aria-pressed', String(selected));
    });
}

function buildEraSelect() {
    const select = $('#era-select');
    const available = ERAS.filter(era => (pack.items || []).some(item => item.era === era));
    const choices = available.length ? available : ['Classic'];
    // Later expansions with no catalog records appeared to be a broken filter.
    // Keep cumulative progression explicit and offer eras present in this pack.
    if (!choices.includes(settings.era)) {
        settings.era = choices.filter(era => ERAS.indexOf(era) <= currentEraIndex()).at(-1) || choices[0];
        prefs.save(settings);
    }
    select.innerHTML = choices.map(e => `<option value="${esc(e)}" ${e === settings.era ? 'selected' : ''}>${esc(e)}</option>`).join('');
}

function buildItemSlotSelect() {
    const select = $('#item-slot');
    if (!select) return;
    const slots = Array.from(new Set((pack.items || []).flatMap(item => item.slots || [])
        .map(slot => String(slot || '').trim().toUpperCase()).filter(Boolean))).sort();
    if (settings.itemSlot && !slots.includes(String(settings.itemSlot).toUpperCase())) settings.itemSlot = '';
    select.innerHTML = `<option value="">All slots</option>${slots.map(slot => `<option value="${esc(slot)}">${esc(slot)}</option>`).join('')}`;
    select.value = settings.itemSlot || '';
}

function mapDestinationNames(s = state()) {
    if (!s.zone) return [];
    const names = new Map();
    const add = value => {
        const name = String(value || '').trim();
        if (name && isNamedSource(name)) names.set(npcNameKey(name), name);
    };
    for (const npc of pack.npcs || []) {
        if (zoneKey(npc.zone) === zoneKey(s.zone)) add(npc.name);
    }
    for (const item of pack.items || []) {
        for (const source of item.dropSources || []) {
            if (zoneKey(source.zone) === zoneKey(s.zone)) add(source.name);
        }
    }
    return Array.from(names.values()).sort((a, b) => a.localeCompare(b));
}

function routeDestinationInputs() {
    return [$('#map-destination')].filter(Boolean);
}

function preferredRouteDestinationInput() { return $('#map-destination'); }

function setRouteDestinationValue(value, source = null) {
    for (const input of routeDestinationInputs()) {
        if (input !== source) input.value = value;
    }
}

function renderMapRoutePlanner(s = state()) {
    const zoneIdentity = `${zoneKey(s.zone)}:${pack.meta?.version || ''}`;
    const list = $('#map-destinations');
    if (list && renderedDestinationZone !== zoneIdentity) {
        const names = mapDestinationNames(s);
        list.innerHTML = names.map(name => `<option value="${esc(name)}"></option>`).join('');
        renderedDestinationZone = zoneIdentity;
        renderedDestinationCount = names.length;
    }
    for (const destinationInput of routeDestinationInputs()) {
        destinationInput.disabled = !s.zone;
        if (activeRoute && document.activeElement !== destinationInput) destinationInput.value = activeRoute.name;
        destinationInput.placeholder = s.zone ? 'Named mob or map label' : 'Waiting for a zone';
    }
    $('#start-route').disabled = !s.zone;
    $('#clear-route').hidden = !activeRoute;
    const status = $('#route-status');
    if (!status) return;
    if (!activeRoute) {
        const count = renderedDestinationCount;
        status.className = 'route-status';
        status.textContent = s.zone
            ? `${count.toLocaleString()} named destination${count === 1 ? '' : 's'} available · route starts at your latest /loc.`
            : 'Waiting for a detected zone.';
        return;
    }
    status.className = `route-status is-${activeRoute.status || 'working'}`;
    status.textContent = activeRoute.message || `Path to ${activeRoute.name}`;
}

function applyRouteGuidance(guidance) {
    if (!activeRoute || !guidance?.active) return false;
    activeRoute.guidance = {
        active:true,
        cue:String(guidance.cue || ''),
        cueKind:String(guidance.cueKind || ''),
        remainingDistance:Number(guidance.remainingDistance) || 0,
        offRouteDistance:Number(guidance.offRouteDistance) || 0,
        distanceToTurn:Number.isFinite(Number(guidance.distanceToTurn)) ? Number(guidance.distanceToTurn) : null,
        turnDirection:String(guidance.turnDirection || '')
    };
    if (activeRoute.status === 'ready') {
        activeRoute.message = `${activeRoute.name} · ${routeDistanceLabel(activeRoute.guidance.remainingDistance)} units remaining · ${activeRoute.guidance.cue}.`;
    }
    renderMapRoutePlanner(state());
    return true;
}

function renderMapReadiness(s = state()) {
    const states = {
        folder:Boolean(bridgeInfo?.eqRootExists),
        log:Boolean(bridgeInfo?.logExists),
        zone:Boolean(s.zone && viewerZoneState.status === 'ready' && viewerZoneState.zone === zoneKey(s.zone)),
        location:Boolean(s.location)
    };
    let waitingFound = false;
    for (const name of ['folder', 'log', 'zone', 'location']) {
        const node = $(`[data-readiness="${name}"]`);
        if (!node) continue;
        node.className = waitingFound ? 'is-blocked' : states[name] ? 'is-ready' : 'is-waiting';
        if (name === 'folder') node.title = bridgeInfo?.eqRootPath || 'No EverQuest folder selected';
        if (name === 'log') node.title = bridgeInfo?.logPath || 'No active eqlog_*.txt';
        waitingFound ||= !states[name];
    }
    const primary = $('#sync-location');
    if (primary) {
        primary.textContent = !states.folder
            ? 'Choose folder'
            : !states.log
                ? 'Find active log'
                : !states.zone
                    ? s.zone ? 'Load current zone' : 'Waiting for zone'
                    : !states.location
                        ? 'How to place me'
                        : 'Center on last /loc';
    }
    const reload = $('#sync-zone');
    if (reload) reload.disabled = !s.zone;
}

function renderViewPanel(view, s, profile) {
    if(!featureEnabled(featureForView(view)))return;
    if (view === 'map') {
        renderMapLootPane(s,profile);
    } else if (view === 'overview') {
        if(featureEnabled('npcIntel'))renderOverviewNpcs(s, profile);else $('#overview-npcs')?.replaceChildren();
        renderEvents(s);
    } else if (view === 'npcs') {
        renderNpcList(s, profile);
    } else if (view === 'items') {
        renderItems(s, profile);
    } else if (view === 'drops') {
        renderDropLog(s);
    } else if (view === 'combat') {
        renderCombat(s);
        renderEncounters(s);
    }
}

function renderLiveLocation() {
    const s = state();
    const profile = effectiveProfile(s);
    renderHeader(s, profile);
    if(!features.map)return;
    $('#map-subtitle').textContent = mapReadinessMessage(s);
    renderMapReadiness(s);
    renderMapRoutePlanner(s);
}

function renderAll() {
    const s = state();
    const profile = effectiveProfile(s);
    const activeView = $('.nav-button.is-active')?.dataset.view || 'overview';
    const itemQueryActive = Boolean($('#item-search')?.value.trim());
    $('#item-current-zone').checked = itemZoneFilterExplicit
        ? settings.itemCurrentZoneOnly !== false
        : !itemQueryActive;
    updateClassChipState();
    renderAppearanceSettings();
    renderHeader(s, profile);
    renderMetrics(s, profile);
    renderViewPanel(activeView, s, profile);
    $('#map-title').textContent = s.zone ? `${s.zone} · Zone Viewer` : 'Zone Viewer';
    $('#map-subtitle').textContent = mapReadinessMessage(s);
    $('#manual-level').value = settings.manualLevel || '';
    $('#item-tier').value = settings.itemTier || 0;
    $('#item-amplified-label').hidden=Number(settings.itemTier)!==11;
    $('#item-amplified').checked=settings.itemAmplified===true;
    $('#item-tier-value').textContent = settings.itemTier ? `Tier ${settings.itemTier}` : 'Base';
    $('#item-slot').value = settings.itemSlot || '';
    $('#item-sort').value = settings.itemSort || 'recommended';
    $('#encounter-gap').value = settings.encounterGapSeconds || 15;
    $('#settings-routing-enabled').checked = Boolean(settings.routingEnabled);
    if ($('#era-select').value !== settings.era) $('#era-select').value = settings.era;
    setActiveMapMode(settings.mapMode || 'first');
    renderMapReadiness(s);
    renderMapRoutePlanner(s);
    syncRareMobsToViewer(false);
    captureWorkspace.refresh();
}

function applyFeatureAvailability(next){
    const previous=features;featureState=next;features=normalizeFeatures(next.features);
    if(needsLog(previous)!==needsLog(features)){
        clearTimeout(pollTimer);mapDataRevision++;logOffset=0;partialLine='';discardingOversizedLogLine=false;
        if(needsLog(features))schedulePoll(0);
        else $('#bridge-status').textContent='Log paused';
    }
    if(needsCatalog(previous)!==needsCatalog(features)){
        catalogEpoch++;packLoadPromise=null;handledPackFileRevision='';
        if(needsCatalog(features)){startCatalog();schedulePackRefreshCheck();}
        else{
            clearTimeout(packRefreshTimer);clearTimeout(liveEntriesTimer);
            basePack=pack={meta:{},zones:[],npcs:[],items:[]};liveEntrySnapshot={schemaVersion:1,entries:[]};
            observationPack=observationResolver=null;rebuildPackIndexes();
            wikiDiscovery.releaseCatalog();crawlMode.releaseCatalog();
            $('#pack-version').textContent='On demand';$('#pack-mode').textContent='Inactive';
        }
    }
    if(features.overlays!==previous.overlays)overlayController.setEnabled?.(features.overlays);
    for(const button of $$('[data-view]'))button.hidden=!featureEnabled(featureForView(button.dataset.view));
    for(const panel of $$('[data-view-panel]'))panel.hidden=!featureEnabled(featureForView(panel.dataset.viewPanel));
    if(!featureEnabled('combat')&&previous.combat)parser.suspendCombat();
    if(!featureEnabled('triggers')&&previous.triggers)timerAlerts.stop();
    if(previous.contributions&&!features.contributions){cancelDiscoveryChecks();void discoveryContributionFlow?.cancelWhere(()=>true,{close:true});}
    if(previous.map!==features.map)mapFeatureEpoch++;
    if (previous.map && !features.map) {
        clearActiveRoute();
        mapDataLoader.invalidate();
        retireViewerLocation();
        unmountEmbeddedViewer();
    }
    featureVisibility.setFeatures(features);
    overlaySession.setFeatures(features);
    captureWorkspace.setFeatures?.(features);
    const planId = planning.plans.id;
    planning.sync();
    planning.updateCharacter();
    // A gap in NPC or timer tracking invalidates respawn samples. Other
    // switches can change during a camp without interrupting that visit.
    if (planId !== planning.plans.id || (previous.npcIntel && !features.npcIntel) ||
        (previous.triggers && !features.triggers)) camp.reset();
    if(!previous.dropObservations&&features.dropObservations)void flushObservations();
    const view=$('.nav-button.is-active')?.dataset.view||'overview';if(!featureEnabled(featureForView(view)))setView('overview',{remember:false});
    void renderObservationStatus();renderAll();
    playerTour.refresh();
    syncGameSetup();
}

function setView(view, options = {}) {
    observationSettingsUi?.refreshIdentity();
    hideItemTooltip();
    if (!$(`[data-view-panel="${view}"]`)||!featureEnabled(featureForView(view))) view = 'overview';
    $$('.nav-button').forEach(b => b.classList.toggle('is-active', b.dataset.view === view));
    $$('[data-view-panel]').forEach(p => p.classList.toggle('is-active', p.dataset.viewPanel === view));
    document.body.classList.toggle('map-active', view === 'map');
    if (options.remember !== false) {
        settings.lastView = view === 'map' ? 'overview' : view;
        prefs.save(settings);
    }
    if (view !== 'map' && !embeddedViewerNeeded()) unmountEmbeddedViewer();
    const s = state();
    renderViewPanel(view, s, effectiveProfile(s));
    captureWorkspace.refresh();
    renderMapReadiness(s);
    renderMapRoutePlanner(s);
    if (view === 'map') {
        if ($('#zone-viewer').dataset.viewerFailed === '1') clearEmbeddedViewerFailure();
        if (options.sync === false) mountEmbeddedViewer();
        else queueCurrentViewerSync();
    }
}

function applyWindowSettings(windowState = {}) {
    const supported = typeof window.eyeOfZommWindow?.setSettings === 'function';
    $('#settings-minimize-to-tray').checked = Boolean(windowState.minimizeToTray);
    $('#settings-start-minimized').checked = Boolean(windowState.startMinimized);
    $('#settings-minimize-to-tray').disabled = !supported;
    $('#settings-start-minimized').disabled = !supported;
    $('#settings-window-status').textContent = !supported
        ? 'Window settings are available in the desktop app.'
        : windowState.trayAvailable
            ? 'Window size and position are saved. Restore from the taskbar or the tray menu.'
            : 'Window size and position are saved. If the tray is unavailable, minimize uses the taskbar.';
}

async function saveWindowSetting(key, enabled) {
    const controls = [$('#settings-minimize-to-tray'), $('#settings-start-minimized')];
    controls.forEach(control => { control.disabled = true; });
    try {
        const result = await window.eyeOfZommWindow.setSettings({ [key]:enabled });
        bridgeInfo ||= {};
        bridgeInfo.windowState = result;
        applyWindowSettings(result);
    } catch (error) {
        applyWindowSettings(bridgeInfo?.windowState || {});
        showNotice(`Unable to save window settings: ${error.message}`, { tone:'error' });
    }
}

function viewerApi() {
    return viewerFrameApi($('#zone-viewer'));
}

function clearEmbeddedViewerFailure() {
    const frame=$('#zone-viewer');
    if(frame)delete frame.dataset.viewerFailed;
    for(const selector of ['#map-viewer-error','#map-viewer-retry','#map-open-settings']){const element=$(selector);if(element)element.hidden=true;}
}

function embeddedViewerNeeded() {
    // Only the owner validates paths. A visible native 3D map may also need
    // that scene while following a player-requested destination.
    return featureEnabled('map') && (document.body.classList.contains('map-active') || Boolean(nativeMap3D && activeRoute));
}

function mountEmbeddedViewer() {
    if (!embeddedViewerNeeded()) return false;
    const frame = $('#zone-viewer');
    if (!frame || frame.dataset.viewerFailed === '1') return false;
    if (viewerProcessStopping) return true;
    if (!frame.getAttribute('src')) {
        const url = viewerFrameUrl(frame.dataset.featureSrc || './zoneviewer/viewer.html');
        prepareViewerBridge(frame, url);
        frame.src = url;
    }
    return true;
}

function unmountEmbeddedViewer() {
    const frame = $('#zone-viewer');
    if (!frame?.getAttribute('src')) return;
    // Detach the browsing context so its workers and WebGL scene can go away.
    try { viewerApi()?.dispose?.(); } catch { /* Still detach a failed viewer. */ }
    const stopping = releaseViewerBridge(frame);
    if (stopping) {
        viewerProcessStopping = stopping;
        void stopping.then(() => {
            viewerProcessStopping = null;
            // A quick reopen must not navigate into the renderer being stopped.
            mountEmbeddedViewer();
        });
    }
    const emptyFrame = frame.cloneNode(false);
    emptyFrame.removeAttribute('src');
    emptyFrame.addEventListener('load', syncViewerAppearance);
    frame.replaceWith(emptyFrame);
    mapFeatureEpoch++;
    viewerReady = false;
    viewerFolderPath = '';
    viewerFolderPromise = null;
    viewerZoneState = { zone:'', status:'idle', message:'' };
    viewerSyncChain = Promise.resolve();
    pendingViewerLocation = null;
    latestLocationSync = null;
    if (activeRoute) {
        clearTimeout(routeRefreshTimer);
        routeRefreshTimer = null;
        routeRequestSerial++;
        activeRoute.lastRoutedLocation = null;
        activeRoute.busy = false;
        activeRoute.moved = false;
        activeRoute.guidance = null;
        activeRoute.status = 'waiting';
        activeRoute.message = 'Destination saved. Open Live Map to calculate the route.';
        overlaySession.requestPublish();
    }
    updateViewerFolderStatus(bridgeInfo?.eqRootExists ? 'idle' : 'missing');
}

function updateViewerFolderStatus(status, detail = '') {
    viewerFolderStatus = status;
    const labels = {
        missing:'Folder needed',
        connecting:'Connecting files…',
        ready:'Game folder ready',
        error:'Folder unavailable',
        idle:'Checked when Live Map opens'
    };
    const label = detail || labels[status] || labels.idle;
    const badge = $('#map-source-status');
    if (badge) {
        badge.textContent = label;
        badge.title = bridgeInfo?.eqRootPath || 'No EverQuest folder selected';
        badge.className = `map-source-status ${status === 'ready' ? 'is-ready' : status === 'error' || status === 'missing' ? 'is-error' : 'is-waiting'}`;
    }
    const settingsStatus = $('#settings-map-status');
    if (settingsStatus) settingsStatus.textContent = label;
    renderMapReadiness(state());
}

function mapReadinessMessage(s = state()) {
    if (!bridgeInfo?.eqRootExists) return 'Choose your EverQuest folder to load maps and logs.';
    if (viewerFolderStatus === 'idle') return 'Live Map opens the map files in your selected folder.';
    if (viewerFolderStatus === 'connecting') return 'Connecting to the Maps and game files in your selected folder…';
    if (viewerFolderStatus === 'error') return 'The selected folder is saved, but its map files could not be opened.';
    if (!bridgeInfo.logExists) return 'Game folder ready · waiting for an eqlog_*.txt file in Logs.';
    if (!s.zone) return 'Game folder and log ready · waiting for the next zone line.';
    if (viewerZoneState.zone !== zoneKey(s.zone) || viewerZoneState.status !== 'ready') {
        return viewerZoneState.zone === zoneKey(s.zone) && viewerZoneState.message
            ? viewerZoneState.message
            : `${s.zone} detected · waiting for its local map to load.`;
    }
    if (!s.location) return `${s.zone} ready · type /loc in game once to place yourself on the map.`;
    return formatWorldLocationForPlayer(s.location, 1);
}

function queueViewerSync(operation) {
    viewerSyncChain = viewerSyncChain.catch(() => false).then(operation);
    return viewerSyncChain;
}

function queueCurrentViewerSync() {
    if (!mountEmbeddedViewer() || !bridgeInfo?.eqRootExists) return;
    const epoch = mapFeatureEpoch;
    void queueViewerSync(async () => {
        if (epoch !== mapFeatureEpoch || !embeddedViewerNeeded() || !await ensureViewerFolderConnected(false)) return false;
        const s = state();
        if (s.zone && !await syncZoneToViewer(false)) return false;
        if (epoch !== mapFeatureEpoch || !s.location) return epoch === mapFeatureEpoch;
        const synced = await syncLocationToViewer(false);
        if (synced && epoch === mapFeatureEpoch) scheduleRouteRefresh(state().location);
        return synced;
    });
}

function queueLatestLocationSync(location) {
    if (!embeddedViewerNeeded()) return;
    pendingViewerLocation = { ...location };
    if (latestLocationSync) return latestLocationSync;
    const sourceContext = mapSourceContext(), requestedZone = zoneKey(state().zone), epoch = mapFeatureEpoch;
    const operation = queueViewerSync(async () => {
        let result = false;
        while (pendingViewerLocation) {
            if (epoch !== mapFeatureEpoch || !embeddedViewerNeeded() || !mapSourceContextMatches(sourceContext) || zoneKey(state().zone) !== requestedZone) return false;
            const newest = pendingViewerLocation;
            pendingViewerLocation = null;
            result = await syncLocationToViewer(false, newest);
            if (result) scheduleRouteRefresh(newest);
        }
        return result;
    }).finally(() => {
        if (latestLocationSync !== operation) return;
        latestLocationSync = null;
        if (pendingViewerLocation && embeddedViewerNeeded()) queueLatestLocationSync(pendingViewerLocation);
    });
    latestLocationSync = operation;
    return latestLocationSync;
}

async function waitForViewerApi(timeout = 8000) {
    if (!mountEmbeddedViewer()) return null;
    const epoch = mapFeatureEpoch;
    const started = Date.now();
    while (epoch === mapFeatureEpoch && embeddedViewerNeeded() && Date.now() - started < timeout) {
        const apiObj = viewerApi();
        if (apiObj) return apiObj;
        await new Promise(resolve => setTimeout(resolve, 30));
    }
    return null;
}

async function ensureViewerFolderConnected(showFeedback = false, force = false) {
    if (!embeddedViewerNeeded()) return false;
    const epoch=mapFeatureEpoch,current=()=>embeddedViewerNeeded()&&epoch===mapFeatureEpoch;
    if (!bridgeInfo?.eqRootExists) {
        updateViewerFolderStatus('missing');
        if (showFeedback) showSettingsNotice('Choose your EverQuest folder first.');
        return false;
    }

    const targetPath = String(bridgeInfo.eqRootPath || '');
    if (viewerFolderPromise) await viewerFolderPromise.catch(() => false);
    const apiObj = await waitForViewerApi();
    if(!current())return false;
    if (!apiObj) {
        updateViewerFolderStatus('error', 'Viewer unavailable');
        if (showFeedback) showNotice('The Zone Viewer did not finish loading. Reopen Live Map and try again.', { tone:'error' });
        return false;
    }
    if (!force && viewerFolderPath === targetPath && apiObj.status?.().directorySelected) {
        updateViewerFolderStatus('ready');
        return true;
    }

    updateViewerFolderStatus('connecting');
    const openingFolder = (async () => {
        try {
            const result = await apiObj.useConfiguredFolder?.();
            if(!current())return false;
            const ready = result?.ok === true || (result == null && Boolean(apiObj.status?.().directorySelected));
            if (ready) {
                viewerFolderPath = targetPath;
                updateViewerFolderStatus('ready');
                return true;
            }
            const message = result?.reason === 'permission-required'
                ? 'Folder permission needed'
                : result?.reason === 'no-zone-archives'
                    ? 'No zone archives found'
                : 'Folder unavailable';
            updateViewerFolderStatus('error', message);
            if (showFeedback) showSettingsNotice('The folder is saved, but its game/map files could not be opened. Choose it again.', 'error');
            return false;
        } catch (error) {
            updateViewerFolderStatus('error');
            if (showFeedback) showSettingsNotice(`Unable to open the selected EverQuest folder: ${error.message}`, 'error');
            return false;
        }
    })();
    viewerFolderPromise = openingFolder;
    try {
        return await openingFolder;
    } finally {
        if (viewerFolderPromise === openingFolder) viewerFolderPromise = null;
    }
}

async function syncZoneToViewer(showFeedback = true, reload = false) {
    if (!embeddedViewerNeeded()) return false;
    const s = state();
    if (!s.zone) {
        if (showFeedback) showNotice('The folder and log are ready. Eye of Zomm is waiting for the next zone line.', { tone:'warning' });
        return false;
    }
    // Viewer startup, a click and the first /loc can all ask for the same scene.
    // Keep one owner until an explicit reload or a real zone change.
    const zone = zoneKey(s.zone);
    if (!reload && viewerZoneState.zone===zone) {
        if(viewerZoneState.status==='loading' && viewerZoneState.inFlight)return viewerZoneState.inFlight;
        if(viewerZoneState.status==='ready' && viewerApi()?.status()?.zone)return true;
    }
    const request = { zone, status:'loading', message:`Loading ${s.zone} from your local EverQuest files…` };
    viewerZoneState = request;
    request.inFlight=loadViewerZone(request,s,showFeedback);
    return request.inFlight;
}

async function loadViewerZone(request,s,showFeedback) {
    const isCurrent = () => embeddedViewerNeeded() && viewerZoneState === request && zoneKey(state().zone) === request.zone;
    const fail = message => {
        if (!isCurrent()) return false;
        Object.assign(request, { status:'error', message });
        $('#map-subtitle').textContent = message;
        renderMapReadiness();
        if (showFeedback) showNotice(message, { tone:'error' });
        return false;
    };
    renderMapReadiness(s);
    let loadStartedAt;
    try {
        const apiObj = await waitForViewerApi();
        if (!isCurrent()) return false;
        if (!apiObj) return fail('The Zone Viewer did not finish loading. Reopen Live Map and try again.');
        const folderReady = await ensureViewerFolderConnected(showFeedback);
        if (!isCurrent()) return false;
        if (!folderReady) return fail('The current zone could not load because its local map files are unavailable.');
        $('#map-subtitle').textContent = request.message;
        const target = viewerZoneTarget(pack.zones,s.zone,parser.zoneShortName);
        loadStartedAt = Date.now();
        recordAppLog('map.zone-load-start',null,{stage:'map-viewer'});
        let result = await apiObj.loadZone(target);
        if (!isCurrent()) return false;
        if (result?.reason === 'select-eq-folder-first') {
            const reconnected = await ensureViewerFolderConnected(false, true);
            if (!isCurrent()) return false;
            if (reconnected) {
                result = await apiObj.loadZone(target);
                if (!isCurrent()) return false;
            }
        }
        if (!result?.ok) {
            const messages = {
                'select-eq-folder-first': bridgeInfo?.eqRootExists
                    ? 'Your folder is saved, but the Zone Viewer has not finished opening its game files. Check the Map files status in Settings.'
                    : 'Choose your EverQuest folder in Settings first.',
                'zone-not-found': `The Zone Viewer could not match ${s.zone} to a local zone archive.`,
                'load-failed': result.message || `The local files for ${s.zone} could not be loaded.`
            };
            return fail(messages[result?.reason] || 'The current zone could not be synchronized.');
        }
        renderedRareViewerKey = '';
        Object.assign(request, { status:'ready', message:'' });
        renderMapReadiness();
        syncRareMobsToViewer(true);
        $('#map-subtitle').textContent = `${s.zone} loaded · ${result.status || 'ready for location sync'}`;
        return true;
    } catch (error) {
        return fail(`Zone sync failed: ${error.message}`);
    } finally {
        if (loadStartedAt !== undefined) recordAppLog('map.zone-load-finished',null,{stage:'map-viewer',durationMs:Date.now()-loadStartedAt});
    }
}

async function syncLocationToViewer(showFeedback = true, requestedLocation = null) {
    if (!embeddedViewerNeeded()) return false;
    const s = state();
    const sourceContext = mapSourceContext(), requestedZone = zoneKey(s.zone), epoch = mapFeatureEpoch;
    const isCurrent = () => epoch === mapFeatureEpoch && embeddedViewerNeeded() && mapSourceContextMatches(sourceContext) && zoneKey(state().zone) === requestedZone;
    const location = requestedLocation || s.location;
    if (!location) {
        const message = !bridgeInfo?.eqRootExists
            ? 'Choose your EverQuest folder in Settings first.'
            : !bridgeInfo.logExists
                ? 'The game folder is ready, but no eqlog_*.txt file was found in its Logs folder.'
                : 'The folder and log are ready. Type /loc in EverQuest once, then Eye of Zomm will follow later /loc updates automatically.';
        $('#map-subtitle').textContent = message;
        if (showFeedback) showNotice(message, {
            tone:'warning',
            ...(!bridgeInfo?.eqRootExists ? {
                actionLabel:'Choose folder',
                onAction:() => chooseEqFolder().catch(error => showNotice(error.message, { tone:'error' }))
            } : {})
        });
        return false;
    }
    const apiObj = await waitForViewerApi();
    if (!isCurrent()) return false;
    if (!apiObj) {
        if (showFeedback) showNotice('The Zone Viewer did not finish loading.', { tone:'error' });
        return false;
    }
    if (!apiObj.status()?.zone || viewerZoneState.status !== 'ready' || viewerZoneState.zone !== zoneKey(s.zone)) {
        const loaded = await syncZoneToViewer(showFeedback);
        if (!isCurrent() || !loaded) return false;
    }
    if (!isCurrent()) return false;
    let result;
    try { result = await apiObj.syncLocation(location, { mode:settings.mapMode || 'first', timestamp:Date.now() }); }
    catch { return false; }
    if (!isCurrent()) return false;
    if (!result?.ok) {
        const message = result?.message || 'The zone is not ready for location sync yet.';
        $('#map-subtitle').textContent = message;
        if (showFeedback) showNotice(message, { tone:'warning' });
        return false;
    }
    settings.mapMode = result.mode || settings.mapMode || 'first';
    setActiveMapMode(settings.mapMode || 'first');
    applyRouteGuidance(result.guidance);
    $('#map-subtitle').textContent = `Synced to ${formatWorldLocationForPlayer(location, 1)} in ${s.zone}.`;
    return true;
}

function setActiveMapMode(mode) {
    $$('[data-map-mode]').forEach(button => button.classList.toggle('is-active', button.dataset.mapMode === mode));
}

async function setMapMode(mode, showFeedback = true) {
    const epoch=mapFeatureEpoch;
    const apiObj = await waitForViewerApi();
    if (!apiObj) return false;
    if (!apiObj.status?.().zone || viewerZoneState.status !== 'ready' || viewerZoneState.zone !== zoneKey(state().zone)) {
        const loaded = await syncZoneToViewer(showFeedback);
        if (!loaded) return false;
    }
    let result;
    try { result = await apiObj.setView(mode); }
    catch { return false; }
    if(epoch!==mapFeatureEpoch||!embeddedViewerNeeded())return false;
    if (!result?.ok) {
        if (showFeedback) showNotice(result?.message || 'That map view is not available for this zone.', { tone:'warning' });
        return false;
    }
    settings.mapMode = result.mode || mode;
    prefs.save(settings);
    setActiveMapMode(settings.mapMode);
    return true;
}

function bindPathButtons(host = document) {
    host?.querySelectorAll?.('.path-npc').forEach(btn => {
        if (btn.dataset.eqlBound) return;
        btn.dataset.eqlBound = '1';
        btn.addEventListener('click', () => pathToNpc(btn.dataset.npc,btn.dataset.raid===undefined?{}:{raidInstance:btn.dataset.raid==='true'}));
    });
}

function locationDistance(left, right) {
    if (!left || !right) return Infinity;
    return Math.hypot(Number(left.x) - Number(right.x), Number(left.y) - Number(right.y), Number(left.z) - Number(right.z));
}

function clearActiveRoute(options = {}) {
    clearTimeout(routeRefreshTimer);
    routeRefreshTimer = null;
    routeRequestSerial += 1;
    activeRoute = null;
    viewerApi()?.setActiveRareMob?.('');
    if (options.keepInput !== true) setRouteDestinationValue('');
    if (options.clearViewer !== false) viewerApi()?.clearPath?.();
    if (!embeddedViewerNeeded()) unmountEmbeddedViewer();
    renderMapRoutePlanner(state());
}

function scheduleRouteRefresh(location) {
    const route = activeRoute;
    if (!location || !route || !embeddedViewerNeeded() || zoneKey(route.zone)!==zoneKey(state().zone))return;
    // Guidance follows each logged position. Only rebuild when the path no
    // longer fits, or a marker/failed attempt has a materially new start.
    if(route.busy){route.moved=true;return;}
    if(routeRefreshTimer)return;
    if(route.status==='ready' && route.guidance?.active && route.guidance.offRouteDistance<12)return;
    if(locationDistance(location,route.lastRoutedLocation)<ROUTE_REFRESH_DISTANCE)return;
    const remaining=Math.max(0,(route.retryAfter||0)-Date.now());
    routeRefreshTimer=setTimeout(()=>{
        routeRefreshTimer=null;
        if(route!==activeRoute||route.busy)return;
        if(route.status==='ready' && route.guidance?.active && route.guidance.offRouteDistance<12)return;
        void calculateActiveRoute({automatic:true});
    }, Math.max(45,remaining));
}

async function calculateActiveRoute(options = {}) {
    if (!activeRoute || !embeddedViewerNeeded()) return false;
    const route = activeRoute, automatic = Boolean(options.automatic);
    const requestSerial = ++routeRequestSerial;
    const isCurrent = () => requestSerial===routeRequestSerial && activeRoute===route &&
        zoneKey(state().zone)===zoneKey(route.zone) && embeddedViewerNeeded();
    clearTimeout(routeRefreshTimer);
    routeRefreshTimer=null;
    if(zoneKey(route.zone)!==zoneKey(state().zone)){ clearActiveRoute();return false; }
    const retain=automatic && route.status==='ready';
    route.busy=true;route.moved=false;
    function update(status,message){
        route.status=status;route.message=message;
        renderMapRoutePlanner(state());
        overlaySession.requestPublish();
        return false;
    }
    function failed(message){
        if(!isCurrent())return false;
        route.retryAfter=Date.now()+900;
        return update(retain?'ready':'error',message);
    }
    try{
        if(!retain)update('working',`Preparing path to ${route.name}…`);
        const apiObj=await waitForViewerApi();
        if(!isCurrent())return false;
        if(!apiObj)return failed('Map unavailable. Your destination is still saved.');
        const warm=viewerZoneState.status==='ready' && viewerZoneState.zone===zoneKey(route.zone) && apiObj.status?.().zone;
        if(!warm){
            if(!await ensureViewerFolderConnected(!automatic))return failed('Map files are not ready. Your destination is still saved.');
            if(!isCurrent())return false;
            const ready=await syncZoneToViewer(!automatic);
            if(!isCurrent())return false;
            if(!ready)return failed('The zone map is not ready. Your destination is still saved. Retry with /loc.');
        }
        if(!isCurrent())return false;
        if(route.copyLabel){
            // Resolve a typed local label once per deliberate click, never on a
            // movement tick. Unknown or ambiguous labels cannot write a guess.
            route.copyLabel=false;
            const resolved=await apiObj.resolveMapDestination?.(route.name);
            if(!isCurrent())return false;
            if(resolved?.ok){
                route.resolvedName=resolved.label;
                void copyWaypoint(waypointCommandForWorldLocation(resolved.destination));
            }
        }
        const location=state().location;
        if(!location)return update('waiting','Destination saved · type /loc in EverQuest to start the path.');
        if(!automatic || !warm){
            const synced=await syncLocationToViewer(false,location);
            if(!isCurrent())return false;
            if(!synced)return failed('Waiting for a valid /loc in this zone. Your destination is still saved.');
        }
        const start=state().location;
        if(!start||!isCurrent())return false;
        const requestedStart = {...start};
        route.moved=false;
        const npc=route.npc || npcRecordForName(route.name,route.zone,route.raidInstance);
        const world=wikiLocationToWorld(npc?.loc);
        const dest=world?.slice(0, Number(pack.meta?.schemaVersion)>=3?3:2) || null;
        if(route.raidInstance===true && !dest)return failed('No raid location is known for this target.');
        if(!retain)update('working',`Finding path to ${route.name}…`);
        const result=await apiObj.pathTo(route.name,dest,{exact:Boolean(dest)});
        if(!isCurrent())return false;
        // A shared, still-running search began at an earlier /loc. Keep its
        // origin so the ready event can detect a player who has since stopped.
        if(result?.searchPending){
            route.moved=false;
            return retain ? false : update('marked',`Finding path to ${route.name}…`);
        }
        route.lastRoutedLocation=requestedStart;
        if(!result?.ok)return failed(`No usable destination found for ${route.name}.`);
        if(result.label)route.resolvedName=result.label;
        if(result.routed){
            route.source=result.source;
            route.retryAfter=Date.now()+250;
            update('ready',`${result.label || route.name} · ${routeDistanceLabel(result.distance)} units remaining · following /loc.`);
            route.guidance=null;
            applyRouteGuidance(result.guidance);
        }else{
            const source = result.source === 'map-label' ? 'local map label' : 'EQLWiki location';
            route.retryAfter=Date.now()+1100;
            update('marked',`${result.label || route.name} marked from ${source}. No confirmed path yet.`);
        }
        const desiredMode=settings.mapMode||'first';
        if(!automatic && desiredMode!=='first'){
            try{await apiObj.setView(desiredMode);}catch{ /* A view change is optional. */ }
        }
        if(!isCurrent())return false;
        setActiveMapMode(desiredMode);
        return Boolean(result.routed);
    }catch{
        return failed('Path unavailable. Try Find path again or move and use /loc.');
    }finally{
        if(isCurrent()){
            route.busy=false;
            if(route.moved){
                route.moved=false;
                const latest=state().location;
                if(latest && locationDistance(latest,route.lastRoutedLocation)>=ROUTE_REFRESH_DISTANCE){
                    // Reproject against the completed path before deciding to search again.
                    if(route.status==='ready')void queueLatestLocationSync(latest);
                    else scheduleRouteRefresh(latest);
                }
            }
        }
    }
}

async function pathToNpc(name, options = {}) {
    name=String(name||'').trim();
    if(!name){
        showNotice('Choose a named mob or enter a map label first.',{tone:'warning'});
        preferredRouteDestinationInput()?.focus();
        return false;
    }
    const s=state();
    if(!s.zone){showNotice('Waiting for a current zone.',{tone:'warning'});return false;}
    const npc=npcRecordForName(name,s.zone,options.raidInstance);
    const world=wikiLocationToWorld(npc?.loc);
    const command=waypointCommandForWorldLocation(world?.slice(0,Number(pack.meta?.schemaVersion)>=3?3:2));
    const overlay=options.openMain===false;
    if(!command && (typeof options.raidInstance==='boolean' || !featureEnabled('map'))){
        const message='No known location for this source.';
        showNotice(message,{tone:'warning'});
        return {waypointNotice:message};
    }
    // Never let clipboard permission, focus or latency hold up the route.
    const copied=command?copyWaypoint(command):null;
    if(!featureEnabled('map'))return {waypointNotice:await copied};
    if(!overlay && !document.body.classList.contains('map-active'))setView('map',{sync:false});
    const mapOpen=embeddedViewerNeeded()||nativeMap3D;
    const same=activeRoute&&activeRoute.zone===s.zone && activeRoute.name===name && activeRoute.raidInstance===options.raidInstance;
    if(!same || !activeRoute.busy){
        clearTimeout(routeRefreshTimer);routeRefreshTimer=null;
        if(!same && activeRoute)viewerApi()?.clearPath?.();
        activeRoute={name,npc,raidInstance:options.raidInstance,zone:s.zone,copyLabel:!command && mapOpen,
            status:'waiting',message:'Destination saved. Open Live Map to calculate the route.'};
        viewerApi()?.setActiveRareMob?.(name);
        setRouteDestinationValue(name);
        renderMapRoutePlanner(s);
        if(mapOpen && (s.location || !command))void calculateActiveRoute();
        else if(mapOpen){
            activeRoute.message='Destination saved · type /loc in EverQuest to start the path.';
            renderMapRoutePlanner(s);
            queueCurrentViewerSync();
        }
        overlaySession.requestPublish();
    }
    const message=await copied;
    return {waypointNotice:message && !mapOpen?message+' · Open Live Map for the route.':message};
}

function runWikiSearch() {
    const input = $('#wiki-search');
    const query = input?.value.trim() || '';
    if (!query) return;
    openExternal(wikiSearchUrl(query));
}

function exportDiagnostics() {
    const snapshot = buildDiagnosticSnapshot({
        version:bridgeInfo?.version,
        pack,
        parserState:state(),
        settings,
        bridgeInfo,
        viewerStatus:viewerApi()?.status?.(),
        activeRoute
    });
    const blob = new Blob([`${JSON.stringify(snapshot, null, 2)}\n`], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `eye-of-zomm-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice('Redacted diagnostics exported. Character names, log contents, and filesystem paths were excluded.', { tone:'success' });
}

async function openAppLogs(){
    const button=$('#open-app-logs'),status=$('#app-log-status');
    button.disabled=true;status.textContent='Opening app logs…';
    try{
        if(typeof window.eyeOfZommAppLog?.openFolder!=='function'){status.textContent='This build cannot open app logs. Use the manual folder locations below, or include your app version when contacting support.';return;}
        const result=await window.eyeOfZommAppLog.openFolder();
        status.textContent=result?.ok===true?'App logs opened. Reproduce the problem, then share eye-of-zomm.log with support.':'The folder could not be opened. Use the manual folder locations below to find eye-of-zomm.log.';
    }catch{status.textContent='The folder could not be opened. Use the manual folder locations below, or select Open app logs from the tray menu.';}
    finally{button.disabled=false;}
}

function syncGameSetup() {
    const setup = $('#setup-overlay');
    const visible = bridgeInfo?.eqRootExists === false && needsLog(features) && $('#player-tour').hidden && !setupDeferred;
    if (visible === !setup.hidden) return;
    setup.hidden = !visible;
    $('.app-shell').inert = visible;
    if (visible) $('#setup-choose-folder').focus();
    else if ($('#player-tour').hidden) $('.nav-button.is-active')?.focus({preventScroll:true});
}

async function applyLogSelection(info) {
    const previousRoot = String(bridgeInfo?.eqRootPath || '');
    const previousLog = String(bridgeInfo?.logPath || '');
    bridgeInfo = info;
    if (previousRoot !== String(info.eqRootPath || '') || previousLog !== String(info.logPath || '')) clearSourceLocation();
    whatsNew.refresh();
    logOffset = 0;
    partialLine = '';
    discardingOversizedLogLine = false;
    parser.character = '';
    parser.setCharacterFromFilename(info.logPath || '');
    $('#settings-eq-root').textContent = info.eqRootPath || 'No folder selected';
    $('#settings-log-path').textContent = info.logPath || 'No log selected';
    $('#settings-log-mode').textContent = info.logSelection === 'manual' ? 'Specific file' : 'Newest log automatically';
    $('#app-version').textContent = info.version || bridgeInfo?.version || 'unknown';
    $('#titlebar-version').textContent = `v${info.version || bridgeInfo?.version || 'unknown'}`;
    $('#automatic-log').hidden = info.logSelection !== 'manual';
    syncGameSetup();
    if (previousRoot !== String(info.eqRootPath || '')) { viewerFolderPath = ''; mapDataLoader.invalidate(); }
    if (!info.eqRootExists) updateViewerFolderStatus('missing');
    else if (embeddedViewerNeeded()) void ensureViewerFolderConnected(false, previousRoot !== String(info.eqRootPath || ''));
    else if (previousRoot !== String(info.eqRootPath || '')) updateViewerFolderStatus('idle');
    renderAll();
}

async function chooseEqFolder() {
    const previousRoot = String(bridgeInfo?.eqRootPath || '');
    const info = await mutate('/api/select-eq-root');
    await applyLogSelection(info);
    if (info.eqRootExists) {
        if (String(info.eqRootPath || '') !== previousRoot) {
            const logName = String(info.logPath || '').split(/[\\/]/).pop();
            showNotice(logName
                ? `Folder saved. Following ${logName}. Type /loc in EverQuest once to place yourself.`
                : 'Folder saved. Waiting for the newest eqlog_*.txt in its Logs folder.', { tone:'success', duration:8000 });
        }
        queueCurrentViewerSync();
    }
}

async function handleMapPrimaryAction() {
    const s = state();
    if (!bridgeInfo?.eqRootExists) return chooseEqFolder();
    if (!bridgeInfo?.logExists) {
        showSettingsNotice(`The folder is ready, but no eqlog_*.txt was found under ${bridgeInfo.eqRootPath}\\Logs.`);
        return false;
    }
    if (!s.zone) {
        showNotice('The folder and log are ready. Enter or zone in EverQuest; the map will load automatically.', { tone:'warning' });
        return false;
    }
    if (viewerZoneState.status !== 'ready' || viewerZoneState.zone !== zoneKey(s.zone)) {
        return syncZoneToViewer(true);
    }
    if (!s.location) {
        showNotice('Type /loc in EverQuest once. Eye of Zomm will center automatically and follow later /loc updates.', { tone:'warning', duration:8000 });
        return false;
    }
    return syncLocationToViewer(true);
}

function wireUi() {
    bindCompanionSettings({ api:window.eyeOfZommCompanion, getSession:() => ({
        following:!sessionDraining && needsLog(features) && bridgeInfo?.logExists === true && performance.now() - lastSuccessfulLogPoll < 10_000,
        zone:parser.zone, location:parser.location,
        damage:featureEnabled('combat') ? parser.totalDamage : null,
        kills:featureEnabled('combat') ? parser.totalOwnKills : null,
        loot:featureEnabled('drops') ? parser.totalLoot : null
    }) });
    document.addEventListener('eoz-viewer-failed',event=>{
        if(event.target!==$('#zone-viewer'))return;
        unmountEmbeddedViewer();
        const error=$('#map-viewer-error'),message=$('#map-viewer-error-message');
        if(error)error.hidden=false;
        if(message)message.textContent='The Live Map stopped responding. Reload the map or open Settings; the rest of Eye of Zomm is still available.';
        for(const selector of ['#map-viewer-retry','#map-open-settings']){const element=$(selector);if(element)element.hidden=false;}
        updateViewerFolderStatus('error','Map paused');
        recordAppLog('map.viewer-failed',null,{stage:'map-viewer',reason:'timed-out'});
    });
    $('#map-viewer-retry')?.addEventListener('click',()=>{clearEmbeddedViewerFailure();mountEmbeddedViewer();queueCurrentViewerSync();});
    $('#map-open-settings')?.addEventListener('click',()=>setView('settings'));
    $('#zone-viewer').addEventListener('load',syncViewerAppearance);
    syncViewerAppearance();
    $('#settings-font-family').innerHTML = FONT_PRESETS.map(font => `<option value="${font.id}">${esc(font.label)}</option>`).join('')+'<option value="local">Installed font…</option>';
    renderAppearanceSettings();
    $('#settings-font-family').addEventListener('change',event => { if(event.target.value!=='local')void saveAppearance({...settings.appearance,fontFamily:event.target.value}); });
    systemFontSettings = mountSystemFontSettings({document,getAppearance:()=>settings.appearance,saveAppearance});
    $('#settings-font-size').addEventListener('input',event => {
        appearanceGeneration++; appearanceDraft = true;
        settings.appearance = normalizeAppearance({...settings.appearance,fontSize:Number(event.target.value)});
        applyAppearance(document,settings.appearance); renderAppearanceSettings(); syncViewerAppearance(); refreshItemTooltip();
    });
    $('#settings-font-size').addEventListener('change',() => { void saveAppearance(settings.appearance); });
    $('#reset-appearance').addEventListener('click',() => { void saveAppearance(DEFAULT_APPEARANCE); });
    $$('.nav-button').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
    $$('[data-go-view]').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.goView)));
    $('#overview-npcs').addEventListener('click',event=>{
        const row=event.target.closest('[data-npc-key]');
        if(!row||!featureEnabled('npcIntel'))return;
        $('#npc-search').value=row.dataset.name;
        selectedNpcKey=row.dataset.npcKey;
        setView('npcs');
        const card=$('#npc-list [data-npc-selected]');
        card?.focus({preventScroll:true});
        card?.scrollIntoView({block:'nearest'});
    });
    $('#npc-search').addEventListener('input', () => { selectedNpcKey='';const s = state(); renderNpcList(s, effectiveProfile(s)); });
    $('#npc-current-zone').addEventListener('change', () => { const s = state(); renderNpcList(s, effectiveProfile(s)); });
    $('#item-search').addEventListener('input', () => {
        if (!itemZoneFilterExplicit) $('#item-current-zone').checked = !$('#item-search').value.trim();
        const s = state();
        renderItems(s, effectiveProfile(s));
    });
    $('#item-current-zone').addEventListener('change', event => {
        itemZoneFilterExplicit = true;
        settings.itemCurrentZoneOnly = Boolean(event.target.checked);
        settings.itemZoneFilterExplicit = true;
        prefs.save(settings);
        const s = state();
        renderItems(s, effectiveProfile(s));
    });
    $('#item-amplified').addEventListener('change', e => {
        settings.itemAmplified=e.target.checked;
        prefs.save(settings);
        const s=state();
        renderItems(s,effectiveProfile(s));
        refreshItemTooltip();
    });
    $('#item-tier').addEventListener('input', e => {
        $('#item-amplified-label').hidden=Number(e.target.value)!==11;
        settings.itemTier = Number(e.target.value) || 0;
        prefs.save(settings);
        $('#item-tier-value').textContent = settings.itemTier ? `Tier ${settings.itemTier}` : 'Base';
        const s = state();
        renderItems(s, effectiveProfile(s));
        refreshItemTooltip();
    });
    $('#item-slot').addEventListener('change', e => {
        settings.itemSlot = e.target.value;
        prefs.save(settings);
        const s = state();
        renderItems(s, effectiveProfile(s));
    });
    $('#item-sort').addEventListener('change', e => {
        settings.itemSort = e.target.value;
        prefs.save(settings);
        const s = state();
        renderItems(s, effectiveProfile(s));
    });
    $('#reset-item-filters').addEventListener('click', () => {
        $('#item-search').value = '';
        itemZoneFilterExplicit = false;
        settings.itemCurrentZoneOnly = true;
        settings.itemZoneFilterExplicit = false;
        settings.itemSlot = '';
        settings.itemSort = 'recommended';
        $('#item-current-zone').checked = true;
        $('#item-slot').value = '';
        $('#item-sort').value = 'recommended';
        prefs.save(settings);
        const s = state();
        renderItems(s, effectiveProfile(s));
    });
    $('#era-select').addEventListener('change', e => {
        settings.era = e.target.value;
        prefs.save(settings);
        renderAll();
    });
    $('#manual-level').addEventListener('change', e => {
        settings.manualLevel = Number(e.target.value) || 0;
        prefs.save(settings);
        renderAll();
    });
    $('#new-session').addEventListener('click', startNewSession);
    $('#encounter-gap').addEventListener('change', e => {
        settings.encounterGapSeconds = Math.max(3, Math.min(300, Number(e.target.value) || 15));
        parser.setEncounterGapSeconds(settings.encounterGapSeconds);
        selectedEncounterId = '';
        prefs.save(settings);
        renderAll();
    });
    $('#change-log').addEventListener('click', async () => {
        try {
            await applyLogSelection(await mutate('/api/select-log'));
        } catch (error) {
            showNotice(`Unable to change log: ${error.message}`, { tone:'error' });
        }
    });
    $('#automatic-log').addEventListener('click', async () => {
        try {
            await applyLogSelection(await mutate('/api/log/automatic'));
            showNotice('Automatic log selection is on. Eye of Zomm will follow the newest eqlog_*.txt.', { tone:'success' });
        } catch (error) {
            showNotice(`Unable to select the newest log: ${error.message}`, { tone:'error' });
        }
    });
    $('#change-eq-folder').addEventListener('click', () => chooseEqFolder().catch(error => showNotice(`Unable to change folder: ${error.message}`, { tone:'error' })));
    $('#setup-choose-folder').addEventListener('click', () => chooseEqFolder().catch(error => showNotice(`Unable to choose folder: ${error.message}`, { tone:'error' })));
    $('#setup-later').addEventListener('click', () => {
        setupDeferred = true;
        setView('overview', {remember:false});
        syncGameSetup();
    });
    $('#setup-overlay').addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        $('#setup-later').click();
    });
    $('#update-pack').addEventListener('click', async () => {
        const button = $('#update-pack');
        button.disabled = true;
        $('#pack-update-status').textContent = 'checking…';
        try {
            const result = await mutate('/api/update-pack?force=1');
            if (result.dataPack) {
                bridgeInfo = { ...(bridgeInfo || {}), dataPack:result.dataPack, productionPack:result.productionPack };
                renderPackSyncStatus(result.dataPack);
            }
            $('#pack-update-status').textContent = result.status || (result.ok ? 'current' : 'unavailable');
            if (result.productionPack) await loadPack(await api('/api/info'),{force:true});
            if (!result.ok && result.error) {
                recordAppLog('dataset.refresh-failed',null,{stage:'pack-refresh'});
                showNotice(`Using the last valid dataset. Update unavailable: ${result.error}`, { tone:'warning' });
            } else {
                showNotice('EQLWiki dataset is current.', { tone:'success' });
            }
        } catch (error) {
            recordAppLog('dataset.refresh-failed',error,{stage:'pack-refresh'});
            $('#pack-update-status').textContent = 'unavailable';
            showNotice(`Using the last valid dataset. Unable to sync: ${error.message}`, { tone:'error' });
        } finally {
            button.disabled = false;
        }
    });
    $('#settings-routing-enabled').addEventListener('change', event => { settings.routingEnabled = event.target.checked; prefs.save(settings); renderAll(); });
    $('#export-diagnostics').addEventListener('click', exportDiagnostics);
    $('#open-app-logs').addEventListener('click',()=>void openAppLogs());
    $('#wiki-search-form').addEventListener('submit', e => { e.preventDefault(); runWikiSearch(); });
    $('#wiki-search-button').addEventListener('click', runWikiSearch);
    $('#settings-minimize-to-tray').addEventListener('change', event => { void saveWindowSetting('minimizeToTray', event.target.checked); });
    $('#settings-start-minimized').addEventListener('change', event => { void saveWindowSetting('startMinimized', event.target.checked); });
    document.addEventListener('pointerover', event => {
        const target = event.target.closest?.('[data-item-title]');
        if (target && !target.contains(event.relatedTarget)) {
            if(activeTooltipMode==='focus'&&document.activeElement?.closest?.('[data-item-title]')===target)return;
            hideItemTooltip();itemTooltipHover.queue(target,event);
        }
    });
    document.addEventListener('pointermove', event => {
        const target = event.target.closest?.('[data-item-title]');
        if (target && (activeTooltipTarget !== target || !activeTooltipItem)) itemTooltipHover.queue(target,event);
        if (activeTooltipItem && activeTooltipMode === 'pointer') lastTooltipPointer = { clientX:event.clientX, clientY:event.clientY };
        positionTooltip(event);
    });
    document.addEventListener('pointerout', event => {
        const target = event.target.closest?.('[data-item-title]');
        if (target && !target.contains(event.relatedTarget)) {
            itemTooltipHover.cancel();
            // Removing a hovered row can deliver pointerout after keyboard
            // focus has already been restored to its replacement control.
            if(activeTooltipMode==='focus'&&document.activeElement?.closest?.('[data-item-title]'))return;
            if(document.activeElement!==target)hideItemTooltip();
        }
    });
    document.addEventListener('focusin', event => {
        const target = event.target.closest?.('[data-item-title]');
        if (target) showItemTooltip(target);
    });
    document.addEventListener('focusout', event => {
        const target = event.target.closest?.('[data-item-title]');
        if (target && !target.contains(event.relatedTarget)) hideItemTooltip();
    });
    document.addEventListener('scroll',()=>{
        itemTooltipHover.cancel();
        // Browser scroll anchoring can run after a focused row is restored.
        // Keep keyboard help attached to that exact focused control while
        // dismissing pointer previews and every pending hover on scroll.
        const focused=document.activeElement?.closest?.('[data-item-title]');
        if(activeTooltipMode==='focus'&&focused?.closest('.view.is-active'))showItemTooltip(focused);
        else hideItemTooltip();
    },true);
    window.addEventListener('blur',hideItemTooltip);
    window.addEventListener('pagehide',()=>itemTooltipHover.dispose());
    document.addEventListener('keydown', event => {
        const editing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || '');
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            const input = $('#wiki-search');
            input?.focus();
            input?.select();
        } else if (event.key === '/' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            const input = $('#wiki-search');
            input?.focus();
        } else if (event.key === 'Escape') {
            hideItemTooltip();
        }
    });
    $$('[data-map-mode]').forEach(button => button.addEventListener('click', () => setMapMode(button.dataset.mapMode, true)));
    $('#sync-zone').addEventListener('click', async () => {
        mapDataLoader.invalidate();mapDataRevision++;void overlaySession.publish();
        if(await syncZoneToViewer(true,true) && state().location){
            if(activeRoute)void calculateActiveRoute();
            else void syncLocationToViewer(false);
        }
    });
    $('#sync-location').addEventListener('click', () => handleMapPrimaryAction().catch(error => showNotice(error.message, { tone:'error' })));
    $('#start-route').addEventListener('click', () => pathToNpc($('#map-destination').value));
    for (const input of routeDestinationInputs()) {
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                pathToNpc(event.currentTarget.value);
            }
        });
        input.addEventListener('input', event => {
            setRouteDestinationValue(event.currentTarget.value, event.currentTarget);
            if (activeRoute && npcNameKey(event.currentTarget.value) !== npcNameKey(activeRoute.name)) clearActiveRoute({ keepInput:true });
        });
    }
    $('#clear-route').addEventListener('click', () => clearActiveRoute());

    window.addEventListener('message', event => {
        if (!isViewerFrameMessage(event,$('#zone-viewer'))) return;
        if (event.data?.type === 'eoz-viewer-ready') {
            viewerReady = true;
            syncViewerAppearance();
            queueCurrentViewerSync();
        } else if(event.data?.type==='eoz-open-settings'){
            setView('settings');
        } else if (event.data?.type === 'eoz-rare-mob-selected' && event.data.name) {
            selectMapLoot(event.data.name,event.data.raidInstance);
        } else if (event.data?.type === 'eoz-route-candidate-ready' && event.data.name) {
            if (!activeRoute || npcNameKey(event.data.name) !== npcNameKey(activeRoute.resolvedName || activeRoute.name) ||
                zoneKey(activeRoute.zone) !== zoneKey(state().zone)) return;
            const distance = Number(event.data.distance);
            activeRoute.status = 'ready';
            activeRoute.source = 'collision-navmesh';
            activeRoute.message = `${event.data.name} · ${routeDistanceLabel(distance)} units remaining · following /loc.`;
            applyRouteGuidance(event.data.guidance);
            renderMapRoutePlanner(state());
            overlaySession.requestPublish();
            scheduleRouteRefresh(state().location);
        } else if (event.data?.type === 'eoz-route-cancelled') {
            clearActiveRoute({ clearViewer:false });
        }
    });
}

buildClassChips();
wireUi();
const overlaySession = createOverlaySession({ api:window.eyeOfZommOverlays, storage:preferences.storage, getSession:overlaySessionSnapshot,features,
    onLiveEvent:(event,context)=>{
        if(!featureEnabled('character')||(!featureEnabled('items')&&!featureEnabled('npcIntel')))return;
        const log=parser.logContext;
        camp.consume(event,context.text,{...context,source:parser.sourceContextId,visit:log.visit,instance:log.instance,instanceId:log.instanceId,
            session:parser.sessionNumber,playerNames:parser.knownPlayerNames});
    },
    onCommand:handleOverlayCommand, onCues:cues => timerAlerts.play(cues), notify:message => showNotice(message, { tone:'warning' }) });
const timerAlerts = createTimerAlerts();
const wikiDiscovery = createWikiDiscovery({storage:preferences.storage,getPack:()=>pack,
    getSuppression:(kind,name,options)=>captureWorkspace.suppression?.(kind,name,options),
    onIgnore:(kind,name,options)=>captureWorkspace.suppress?.(kind,name,options),
    onMissing:entry=>window.eyeOfZommDiscovery?.show(entry) || Promise.reject(new Error('The desktop discovery prompt is unavailable.')),
    onWarning:message=>showNotice(message,{tone:'warning'})});
function cancelDiscoveryChecks(){
    wikiDiscovery.cancelChecks();
    if(featureEnabled('contributions'))void window.eyeOfZommDiscovery?.action('cancel-item-checks').catch(()=>{});
}
window.eyeOfZommDiscovery?.onAction?.(event=>{
    const {action,id,candidateId,purpose,captureRequest,captureState,captureMessage}=event;
    if(action==='set-notable'&&purpose==='spawn-location'){
        let result;try{result=captureWorkspace.setDiscoveryNotable?.(event)||{ok:false,error:'Contribute is not ready. Try again.'};}catch(error){result={ok:false,error:error.message||'The notable choice could not be saved.'};}
        void window.eyeOfZommDiscovery.action('notable-status',{id,candidateId,notableChoiceId:event.notableChoiceId,...result}).catch(()=>{});
    }else if(action==='contribute'&&['item-link','spawn-location'].includes(purpose)){
        discoveryCaptureStates.set(id,{captureRequest,captureState:'waiting',captureMessage});
        void discoveryContributionFlow?.request(event);
    }else if(action==='capture-status'){
        const prior=discoveryCaptureStates.get(id);
        if(!prior||prior.captureRequest===captureRequest)discoveryCaptureStates.set(id,{captureRequest,captureState,captureMessage});
    }else if(action==='dismiss'||action==='ignore'){
        void discoveryContributionFlow?.cancel(event);
        discoveryCaptureStates.delete(id);
        if(purpose==='spawn-location'&&candidateId){if(action==='ignore')captureWorkspace.ignoreContribution(candidateId);}
        else if(action==='ignore')wikiDiscovery.ignore(id);else wikiDiscovery.dismiss(id);
    }
    void overlaySession.publish();
});
let initialOverlayStateCurrent = true;
function syncNativeMapVisibility(next){
    nativeMapVisible=Boolean(next.panels?.map?.visible);
    const needed=nativeMapVisible&&next.nativeMap3D===true;
    if(needed===nativeMap3D)return;
    nativeMap3D=needed;
    if(!activeRoute||document.body.classList.contains('map-active'))return;
    if(embeddedViewerNeeded())queueCurrentViewerSync();
    else unmountEmbeddedViewer();
}
window.eyeOfZommOverlays?.onState?.(next => {
    initialOverlayStateCurrent = false;
    if (next.appearance && !appearancePending && !appearanceDraft) acceptAppearance(next.appearance);
    syncNativeMapVisibility(next);
});
const initialAppearanceGeneration = appearanceGeneration;
Promise.resolve(window.eyeOfZommOverlays?.getState?.()).then(next => {
    if (next && initialOverlayStateCurrent) syncNativeMapVisibility(next);
    if (next?.appearance && appearanceGeneration === initialAppearanceGeneration) acceptAppearance(next.appearance);
}).catch(() => {});
const overlayController = mountOverlayController({ root:document.getElementById('overlay-controller'), api:window.eyeOfZommOverlays, enabled:features.overlays });
const timerSettings = mountTimerSettings({ root:document.getElementById('timer-settings'), session:overlaySession });
const appUpdatesUi = mountAppUpdates({
    openSettings:async () => {
        setView('settings');
        document.getElementById('check-app-update').focus();
    }
});
const whatsNew = mountWhatsNew({ storage:preferences.storage, button:$('#open-whats-new'), navigate:view => setView(view),getVersion:()=>bridgeInfo?.version });
let captureWorkspace={consumeLog(){},refresh(){},dispose(){}};
window.eyeOfZommLifecycle?.onDrain(async () => {
    sessionDraining = true;
    clearTimeout(pollTimer);
    while (observationPending.length) {
        if (!await flushObservations()) return false;
    }
    try { await captureWorkspace.drainForClose?.(); } catch { return false; }
    overlaySession.flush();
    return preferences.flush();
}, () => { sessionDraining=false; captureWorkspace.resumeAfterCloseDrain?.(); schedulePoll(0); });
discoveryContributionFlow=createDiscoveryContributionFlow({
    begin:request=>captureWorkspace.beginDiscoveryContribution(request),
    cancel:request=>captureWorkspace.cancelDiscoveryContribution(request),
    status:value=>window.eyeOfZommDiscovery.action('capture-status',value),
    dismiss:value=>window.eyeOfZommDiscovery.action('dismiss',{id:value.id})
});
const characterStorage=await createCharacterStorage({onWarning:message=>showNotice(message,{tone:'warning'})});
captureWorkspace = mountCaptureWorkspace({features,preferenceStorage:preferences.storage,characterStorage,contributionStorage:characterStorage,getPack:()=>pack,getBasePack:()=>basePack,getProfile:()=>({...effectiveProfile(state()),character:state().character}),
    onReplay:(event,details,error)=>recordAppLog(`contribution.replay-${event}`,error,{stage:'contribution-replay',...details}),
    getAppearance:()=>settings.appearance,notify:showNotice,navigate:view=>setView(view),openWikiPage:title=>openExternal(wikiUrl(title)),
    onDiscoveryItem:(observation,match)=>discoveryContributionFlow.recordItem(observation,match),
    onDiscoveryLocation:location=>discoveryContributionFlow.recordLocation(location),
    onDiscoveryCapture:(request,result)=>discoveryContributionFlow.ready(request,result)});
const planning = mountPlanningWorkspace({
    settings,storage:preferences.storage,getPack:()=>pack,lookup:itemRecord,sourceId:intelIdentity,zoneKey,raidVariant,
    wikiUrl,itemIconHtml,itemHoverAttrs,featureEnabled,getCharacter:()=>captureWorkspace.planningContext?.(),
    warn:message=>showNotice(message,{tone:'warning'}),hideTooltip:hideItemTooltip,openCharacter:()=>setView('character'),
    route:(name,raidInstance)=>void pathToNpc(name,{raidInstance}),
    identity:()=>({name:parser.character,path:bridgeInfo?.logPath,enabled:featureEnabled('character')}),
    refresh:()=>{
        const s=state(),view=$('.nav-button.is-active')?.dataset.view;
        if(['items','map','npcs'].includes(view))renderViewPanel(view,s,effectiveProfile(s));
        overlaySession.requestPublish();
    }
});
planning.sync();
planning.updateCharacter();
const camp=createCampJournal({planning,zoneKey,featureEnabled,named:isNamedSource,lookup:itemRecord,sourceId:intelIdentity,raidVariant,
    startTimer:args=>overlaySession.commandTimer('start',args),notify:message=>showNotice(message,{tone:'warning'})});
let travel;
const stopLiveWikiEntries=window.eyeOfZommWiki?.onLiveEntriesChanged?.(snapshot=>{if(needsCatalog(features))acceptLiveWikiEntries(snapshot);});
function startCatalog(){
    if(!needsCatalog(features))return;
    const epoch=catalogEpoch;
    void window.eyeOfZommWiki?.liveEntries?.().then(snapshot=>{if(epoch===catalogEpoch)acceptLiveWikiEntries(snapshot);}).catch(()=>{});
    void loadPack().catch(error=>recordAppLog('dataset.refresh-failed',error,{stage:'pack-refresh'}));
}
const observationSettings=document.createElement('section');observationSettings.className='observation-settings';document.getElementById('observation-settings').append(observationSettings);
observationSettingsUi=mountDropObservationSettings({root:observationSettings,api:window.eyeOfZommObservations,login:()=>window.eyeOfZommWiki?.login(),isFeatureEnabled:()=>featureEnabled('dropObservations'),getConfiguredCharacter:()=>captureWorkspace.dropObservationIdentity?.(),getDetectedCharacter:()=>parser.character,notify:showNotice,
    onDecision:answer=>captureWorkspace.classifyVisit?.(answer),
    onStatus:status=>{observationPreference=status.enabled;observationIncludeCharacterName=status.includeCharacterName===true;observationCharacterNameSupported=status.characterNameSupported===true;}});
const renderObservationStatus=()=>observationSettingsUi.refresh();
const settingsNavigation=mountSettingsNavigation();
const featureSettings=mountFeatureControls({root:$('#feature-settings'),api:featureApi,initial:featureState,beforeChange:patch=>captureWorkspace.prepareFeatureChange?.(patch),onChange:applyFeatureAvailability});
const playerTour = mountPlayerTour({
    featureEnabled,
    onActiveChange:syncGameSetup,
    navigate:view => setView(view, {remember:false, sync:false}),
    disableFeature:id => featureSettings.change({[id]:false})
});
applyFeatureAvailability(featureState);
window.addEventListener('pagehide', () => { planning.plans.dispose();clearTimeout(liveEntriesTimer);stopLiveWikiEntries?.();clearTimeout(observationRetry);observationSettingsUi.dispose();wikiDiscovery.dispose();void discoveryContributionFlow.dispose();featureSettings.dispose();featureVisibility.dispose();settingsNavigation.dispose();captureWorkspace.dispose();if(!sessionDraining)void characterStorage.flush();playerTour.dispose(); whatsNew.dispose(); appUpdatesUi.dispose(); timerSettings.dispose(); overlaySession.dispose(); overlayController.dispose(); timerAlerts.dispose(); }, { once:true });
setView(settings.lastView || 'overview', { remember:false });
startCatalog();
connectBridge();
renderAll();
recordAppLog('renderer.ready',null,{stage:'renderer'});
