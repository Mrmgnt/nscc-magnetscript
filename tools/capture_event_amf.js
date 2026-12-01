#!/usr/bin/env node
/**
 * tools/capture_event_amf.js
 * Alat capture & decoder AMF event-generic untuk Ninja Saga (Adobe AIR HTTPS proxy,
 * import .saz/.har/.jsonl/raw_dir, serta perekam request/response AMF live).
 *
 * Penggunaan:
 *   node tools/capture_event_amf.js --event christmas-2026 --duration 600
 *   node tools/capture_event_amf.js --event christmas-2026 --import path\ke\capture.saz
 *   node tools/capture_event_amf.js --event christmas-2026 --import logs\christmas-2026_amf_capture.jsonl
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseArgs, getOutputPaths, getEventInstructions, startProxyCapture } = require('./capture_thanksgiving_amf.js');
const { importCapture, decodeJsonlCapture, analyzeAmfTransactions } = require('./import_thanksgiving_saz.js');

const u16be = v => { const b = Buffer.allocUnsafe(2); b.writeUInt16BE(v, 0); return b; };
const u32be = v => { const b = Buffer.allocUnsafe(4); b.writeUInt32BE(v, 0); return b; };

function encodeAmf0(val) {
    if (val === null || val === undefined) return Buffer.from([0x05]);
    if (typeof val === 'boolean') return Buffer.from([0x01, val ? 1 : 0]);
    if (typeof val === 'number') {
        const b = Buffer.allocUnsafe(9);
        b[0] = 0x00;
        b.writeDoubleBE(val, 1);
        return b;
    }
    if (typeof val === 'string') {
        const s = Buffer.from(val, 'utf8');
        return Buffer.concat([Buffer.from([0x02]), u16be(s.length), s]);
    }
    if (Array.isArray(val)) {
        return Buffer.concat([Buffer.from([0x0a]), u32be(val.length), ...val.map(encodeAmf0)]);
    }
    if (typeof val === 'object') {
        const parts = [Buffer.from([0x03])];
        for (const [k, v] of Object.entries(val)) {
            const kb = Buffer.from(k, 'utf8');
            parts.push(u16be(kb.length), kb, encodeAmf0(v));
        }
        parts.push(u16be(0), Buffer.from([0x09]));
        return Buffer.concat(parts);
    }
    return Buffer.from([0x05]);
}

function buildAmf0Packet(targetUri, responseUri, body) {
    const t = Buffer.from(String(targetUri || ''), 'utf8');
    const r = Buffer.from(String(responseUri || ''), 'utf8');
    return Buffer.concat([
        u16be(0), u16be(0), u16be(1),
        u16be(t.length), t,
        u16be(r.length), r,
        Buffer.from([0xff, 0xff, 0xff, 0xff]),
        encodeAmf0(body)
    ]);
}

function parseEventArgs(argv) {
    const base = parseArgs(argv);
    if (!base.event) base.event = 'event';
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--out' && argv[i + 1]) {
            base.outPath = path.resolve(argv[++i]);
        }
    }
    return base;
}

function importEventCapture(inputPath, event = 'event', outPath = '') {
    const output = getOutputPaths(event);
    const targetDecoded = outPath || output.decoded;
    return importCapture(inputPath, targetDecoded);
}

function createJsonlSessionRecorder(event = 'event', options = {}) {
    const output = getOutputPaths(event);
    fs.mkdirSync(path.dirname(output.jsonl), { recursive: true });
    const lines = [];
    if (options.append && fs.existsSync(output.jsonl)) {
        const existing = fs.readFileSync(output.jsonl, 'utf8').split(/\r?\n/).filter(Boolean);
        lines.push(...existing);
    }

    let seq = 0;
    return {
        output,
        record(service, params, response, url = 'https://amf.ninjasaga.cc/') {
            seq++;
            const requestId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${seq}`;
            const reqBuf = buildAmf0Packet(service, `/${seq}`, Array.isArray(params) ? params : [params]);
            const target = (response && response.target) || `/${seq}/onResult`;
            const resBody = response && response.body !== undefined ? response.body : response;
            const resBuf = buildAmf0Packet(target, '', resBody);
            const now = new Date().toISOString();

            lines.push(JSON.stringify({
                at: now,
                kind: 'request',
                requestId,
                url,
                method: 'POST',
                headers: { 'content-type': 'application/x-amf', host: 'amf.ninjasaga.cc' },
                bodyBase64: reqBuf.toString('base64')
            }));
            lines.push(JSON.stringify({
                at: now,
                kind: 'response',
                requestId,
                url,
                status: 200,
                headers: { 'content-type': 'application/x-amf' },
                bodyBase64: resBuf.toString('base64')
            }));
        },
        flush(reason = 'completed') {
            fs.writeFileSync(output.jsonl, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
            const decoded = decodeJsonlCapture(output.jsonl);
            fs.writeFileSync(output.decoded, JSON.stringify(decoded, null, 2), 'utf8');
            fs.writeFileSync(output.meta, JSON.stringify({
                event,
                status: 'finished',
                reason,
                finishedAt: new Date().toISOString(),
                capturedCount: decoded.totalAmfCalls,
                decodedCount: decoded.totalAmfCalls,
                eventCallCount: decoded.eventCallCount,
                services: decoded.services,
                out: output.jsonl,
                decodedOut: output.decoded
            }, null, 2), 'utf8');
            return decoded;
        }
    };
}

function main() {
    const opts = parseEventArgs(process.argv.slice(2));
    if (opts.importPath) {
        try {
            const { report, outPath } = importEventCapture(opts.importPath, opts.event, opts.outPath);
            console.log(`Import AMF (${opts.event}) selesai: ${report.totalAmfCalls} call (${report.eventCallCount} event call) -> ${outPath}`);
        } catch (error) {
            console.error('ERROR:', error.message);
            process.exitCode = 1;
        }
        return;
    }

    try {
        startProxyCapture(opts);
    } catch (error) {
        console.error('ERROR:', error.message);
        process.exitCode = 1;
    }
}

if (require.main === module) {
    main();
}

module.exports = {
    parseEventArgs,
    getOutputPaths,
    getEventInstructions,
    importEventCapture,
    createJsonlSessionRecorder,
    buildAmf0Packet,
    analyzeAmfTransactions,
    startProxyCapture
};
