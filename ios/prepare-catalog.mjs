import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !['--sample', '--cached'].includes(args[0]))) {
    throw new Error('Usage: node ios/prepare-catalog.mjs [--sample | --cached]');
}
const sample = args[0] === '--sample';
if (!args.length) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/fetch-bootstrap-pack.mjs', import.meta.url)), '--required'], { stdio:'inherit' });
    if (result.error || result.status !== 0) throw result.error ?? new Error('Could not fetch the public catalog.');
}
const source = new URL(`../app/data/eye-of-zomm-pack.${sample ? 'sample' : 'bootstrap'}.json`, import.meta.url);
const pack = JSON.parse(await readFile(source, 'utf8'));
if (pack.meta?.schemaVersion !== 3 || !Array.isArray(pack.zones) || !Array.isArray(pack.npcs) || !Array.isArray(pack.items)) {
    throw new Error('A schema 3 Eye of Zomm catalog is required.');
}
const fields = (row, keys) => Object.fromEntries(keys.filter(key => row[key] != null).map(key => [key, row[key]]));
const scope = row => ({ ...fields(row, ['zone', 'instance', 'difficulty']), items:row.items.map(item => fields(item, ['item', 'reports'])) });
const output = {
    meta:fields(pack.meta, ['schemaVersion', 'version', 'currentEra', 'sample', 'observedDropsVersion']),
    zones:pack.zones.map(zone => fields(zone, ['name', 'wikiTitle', 'aliases'])),
    npcs:pack.npcs.map(npc => fields(npc, ['name', 'zone', 'categoryZones', 'aliases', 'wikiTitle', 'era', 'levelMin', 'levelMax', 'loc', 'spellLoot', 'instanceType', 'raidInstance'])),
    items:pack.items.map(item => ({ ...fields(item, ['name', 'wikiTitle', 'era', 'classes', 'slots', 'displayLines', 'stats']),
        dropSources:item.dropSources?.map(source => fields(source, ['name', 'zone', 'instanceType', 'raidInstance'])) })),
    ...(pack.meta.observedDropsVersion === 1 && pack.observedDrops ? {
        observedDrops:Object.fromEntries(Object.entries(pack.observedDrops).map(([npc, scopes]) => [npc, scopes.map(scope)]))
    } : {})
};
const folder = new URL('Generated/', import.meta.url);
await mkdir(folder, { recursive:true });
const temp = new URL('catalog.json.tmp', folder);
await writeFile(temp, JSON.stringify(output));
await rename(temp, new URL('catalog.json', folder));
console.log(`Prepared ${sample ? 'sample' : 'public'} iOS catalog ${pack.meta.version}: ${output.zones.length} zones, ${output.npcs.length} NPCs, ${output.items.length} items.`);
