import assert from 'node:assert/strict';
import { once } from 'node:events';
import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { checkServerIdentity, connect } from 'node:tls';
import { createServer } from 'node:net';
import test from 'node:test';
import companion from '../desktop/companion-host.cjs';

const { CompanionHost, PATH } = companion;

test('off by default and public/loopback adapters are never offered', () => {
    const host = new CompanionHost({ interfaces:() => ({ network:[
        { address:'127.0.0.1', netmask:'255.0.0.0', internal:true },
        { address:'8.8.8.8', netmask:'255.255.255.0' },
        { address:'100.64.3.4', netmask:'255.255.255.0' },
        { address:'192.168.1.1', netmask:'0.0.0.0' },
        { address:'172.31.1.2', netmask:'255.255.255.0' }
    ] }) });
    assert.deepEqual(host.status(), { enabled:false, address:null, adapters:[{ label:'network', address:'172.31.1.2' }] });
    assert.equal(host.pairingCode(), null);
    assert.throws(() => host.start('8.8.8.8'), /private network adapter/);
});

const address = new CompanionHost().status().adapters[0]?.address;
test('TLS snapshot uses pinned credentials, is read-only, and expires or revokes', { skip:!address }, async t => {
    let time = 0;
    const host = new CompanionHost({ port:0, now:() => time });
    t.after(() => host.disable());
    await host.start(address);
    assert.equal(host.server.address().address, address);
    const [, destination, pin, key] = host.pairingCode().split(' ');
    const port = Number(destination.split(':')[1]);

    // Bootstrap the test client with the certificate from this test listener;
    // first verify its DER fingerprint against the desktop-generated code.
    const socket = connect({ host:address, port, rejectUnauthorized:false });
    await once(socket, 'secureConnect');
    const cert = new X509Certificate(socket.getPeerCertificate().raw);
    socket.destroy();
    assert.equal(cert.fingerprint256.replaceAll(':', '').toLowerCase(), pin);
    assert.equal(cert.checkIP(address), address);

    const send = ({ path = PATH, method = 'GET', token = key, headers = {}, ca = cert.toString() } = {}) => new Promise((resolve, reject) => {
        const req = request({ host:address, port, path, method, ca, agent:false,
            checkServerIdentity:(_name, peer) => checkServerIdentity(address, peer),
            headers:{ ...(token ? { Authorization:`Bearer ${token}` } : {}), ...headers } }, response => {
            let data = '';
            response.setEncoding('utf8');
            response.on('data', chunk => { data += chunk; });
            response.on('end', () => resolve({ status:response.statusCode, headers:response.headers, body:JSON.parse(data) }));
        });
        req.on('error', reject);
        req.setTimeout(3000, () => req.destroy(new Error('Timed out')));
        req.end();
    });

    assert.equal((await send()).status, 503);
    await assert.rejects(send({ ca:[] }), { code:'DEPTH_ZERO_SELF_SIGNED_CERT' });
    assert.equal((await send({ token:null })).status, 401);
    assert.equal((await send({ token:'A'.repeat(43) })).status, 401);
    assert.equal((await send({ method:'POST' })).status, 405);
    assert.equal((await send({ headers:{ origin:'https://example.test' } })).status, 403);
    assert.equal((await send({ headers:{ host:'example.test' } })).status, 400);
    assert.equal((await send({ path:'/api/log' })).status, 404);
    assert.equal((await send({ path:`${PATH}?test=1` })).status, 404);
    host.publish({ following:true, zone:'Demo zone', location:{ y:2, x:-4, z:5, heading:33 }, damage:450,
        kills:1, loot:2, logPath:'private', rawLog:'private', character:'private' });
    const snapshot = await send();
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.headers['cache-control'], 'no-store');
    assert.deepEqual(snapshot.body, { schemaVersion:1, following:true, zone:'Demo zone', location:{ y:2, x:-4, z:5 }, damage:450, kills:1, loot:2 });
    host.publish({ following:false, zone:'Demo zone', damage:450 });
    assert.deepEqual((await send()).body, { schemaVersion:1, following:false, zone:null, location:null, damage:null, kills:null, loot:null });
    time = 10_000;
    assert.equal((await send()).status, 503);
    host.publish({ following:true, zone:'Demo zone', damage:Infinity, kills:-1 });
    assert.equal((await send()).body.damage, null);
    host.rotate();
    const newKey = host.pairingCode().split(' ')[3];
    assert.notEqual(key, newKey);
    assert.equal((await send()).status, 401);
    assert.equal((await send({ token:newKey })).status, 200);
    host.revokeSnapshot();
    assert.equal((await send({ token:newKey })).status, 503);
    await host.disable();
    assert.equal(host.pairingCode(), null);
    await assert.rejects(send({ token:newKey }), { code:'ECONNREFUSED' });
});

test('occupied LAN port fails closed and can be retried', { skip:!address }, async t => {
    const listener = createServer().listen(0, address);
    await once(listener, 'listening');
    const host = new CompanionHost({ port:listener.address().port });
    t.after(() => host.disable());
    try {
        await assert.rejects(host.start(address), /Could not start/);
        assert.equal(host.pairingCode(), null);
    } finally {
        await new Promise(resolve => listener.close(resolve));
    }
    assert.equal((await host.start(address)).enabled, true);
});
