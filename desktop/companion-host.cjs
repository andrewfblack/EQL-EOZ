'use strict';

const { createServer } = require('node:https');
const { randomBytes, timingSafeEqual, X509Certificate } = require('node:crypto');
const { networkInterfaces } = require('node:os');
const { isIPv4 } = require('node:net');
const { performance } = require('node:perf_hooks');
const selfsigned = require('selfsigned');

const PORT = 53149;
const PATH = '/companion/v1/session';
const CHANNEL = 'eye-of-zomm:companion';
const STALE_MS = 10_000;

const ipv4 = value => value.split('.').reduce((result, octet) => (result << 8) | Number(octet), 0);
function privateAddress(address) {
    if (typeof address !== 'string' || !isIPv4(address)) return false;
    const [a, b] = address.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

async function credentials(address) {
    const pems = await selfsigned.generate([{ name:'commonName', value:address }], {
        keyType:'ec', curve:'P-256', algorithm:'sha256',
        notBeforeDate:new Date(Date.now() - 300_000), notAfterDate:new Date(Date.now() + 30 * 86_400_000),
        extensions:[
            { name:'basicConstraints', cA:false, critical:true },
            { name:'keyUsage', digitalSignature:true, critical:true },
            { name:'extKeyUsage', serverAuth:true },
            { name:'subjectAltName', altNames:[{ type:7, ip:address }] }
        ]
    });
    return { key:pems.private, cert:pems.cert, pin:new X509Certificate(pems.cert).fingerprint256.replaceAll(':', '').toLowerCase() };
}

const coordinate = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e8;
const total = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
function projectSession(value) {
    const following = value?.following === true;
    const loc = following ? value.location : null;
    const location = loc && [loc.y, loc.x, loc.z].every(coordinate)
        ? { y:loc.y, x:loc.x, z:loc.z } : null;
    const zone = following && typeof value.zone === 'string' && !/[\u0000-\u001f\u007f]/.test(value.zone)
        ? value.zone.slice(0, 160).trim() || null : null;
    return {
        schemaVersion:1, following, zone, location:zone ? location : null,
        damage:following ? total(value.damage) : null,
        kills:following ? total(value.kills) : null,
        loot:following ? total(value.loot) : null
    };
}

class CompanionHost {
    constructor({ port = PORT, now = () => performance.now(), interfaces = networkInterfaces } = {}) {
        this.port = port;
        this.now = now;
        this.interfaces = interfaces;
        this.server = null;
        this.starting = null;
        this.token = null;
        this.pin = null;
        this.address = null;
        this.latest = null;
    }

    adapters() {
        const result = new Map();
        for (const [label, entries] of Object.entries(this.interfaces())) {
            for (const entry of entries ?? []) {
                if (!entry.internal && privateAddress(entry.address) && isIPv4(entry.netmask) && ipv4(entry.netmask) !== 0) {
                    result.set(entry.address, { label, address:entry.address, netmask:entry.netmask });
                }
            }
        }
        return result;
    }

    status() {
        return { enabled:Boolean(this.server?.listening && this.token), address:this.address,
            adapters:[...this.adapters().values()].map(({label,address}) => ({label,address})) };
    }

    pairingCode() {
        return this.server?.listening && this.token && this.pin
            ? `EOZ1 ${this.address}:${this.server.address().port} ${this.pin} ${this.token}` : null;
    }

    start(address) {
        if (this.starting) return this.starting;
        if (this.server?.listening) return Promise.resolve(this.status());
        const adapter = this.adapters().get(address);
        if (!adapter) throw new Error('Choose an available private network adapter.');
        this.starting = (async () => {
            const { key, cert, pin } = await credentials(address);
            const server = createServer({ key, cert, minVersion:'TLSv1.2', handshakeTimeout:5000,
                maxHeaderSize:4096, headersTimeout:5000, requestTimeout:5000, connectionsCheckingInterval:1000 },
            (request, response) => this.handle(request, response));
            const mask = ipv4(adapter.netmask);
            const network = ipv4(address) & mask;
            const sockets = new Set();
            server.on('connection', socket => {
                const peer = socket.remoteAddress;
                if (!privateAddress(peer) || (ipv4(peer) & mask) !== network) return socket.destroy();
                sockets.add(socket);
                socket.once('close', () => sockets.delete(socket));
            });
            server.maxConnections = 12;
            server.setTimeout(5000, socket => socket.destroy());
            this.server = server;
            this.sockets = sockets;
            this.address = address;
            this.pin = pin;
            this.token = randomBytes(32).toString('base64url');
            await new Promise((resolve, reject) => {
                server.on('error', () => {
                    if (this.server !== server) return;
                    this.stop();
                    reject(new Error(`Could not start Companion Connect on ${address}:${this.port}. Check the adapter and port.`));
                });
                server.listen({ host:address, port:this.port, exclusive:true }, resolve);
            });
            return this.status();
        })().finally(() => { this.starting = null; });
        return this.starting;
    }

    revokeSnapshot() { this.latest = null; }

    publish(value) {
        if (this.server?.listening && this.token) this.latest = { at:this.now(), session:projectSession(value) };
    }

    rotate() {
        if (this.status().enabled) this.token = randomBytes(32).toString('base64url');
        return this.status();
    }

    async disable() {
        if (this.starting) await this.starting.catch(() => {});
        this.stop();
        return this.status();
    }

    stop() {
        this.token = null;
        this.pin = null;
        this.address = null;
        this.revokeSnapshot();
        const server = this.server;
        this.server = null;
        server?.close();
        for (const socket of this.sockets ?? []) socket.destroy();
        this.sockets = null;
    }

    handle(request, response) {
        const send = (status, content) => {
            response.writeHead(status, {
                'Content-Type':'application/json', 'Cache-Control':'no-store',
                'X-Content-Type-Options':'nosniff', Connection:'close'
            });
            response.end(JSON.stringify(content));
        };
        if (request.url !== PATH) return send(404, { error:'not-found' });
        if (request.headers.host !== `${this.address}:${this.server?.address()?.port}`) return send(400, { error:'invalid-host' });
        if (request.method !== 'GET' || request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0) {
            return send(405, { error:'method-not-allowed' });
        }
        if (request.headers.origin !== undefined || request.headers['sec-fetch-site'] !== undefined) {
            return send(403, { error:'browser-requests-not-allowed' });
        }
        const supplied = request.headers.authorization;
        if (!this.token || typeof supplied !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(supplied)
            || !timingSafeEqual(Buffer.from(supplied.slice(7)), Buffer.from(this.token))) {
            return send(401, { error:'invalid-pairing-key' });
        }
        if (!this.latest || this.now() - this.latest.at >= STALE_MS) return send(503, { error:'session-unavailable' });
        return send(200, this.latest.session);
    }
}

module.exports = { CompanionHost, CHANNEL, PATH, PORT };
