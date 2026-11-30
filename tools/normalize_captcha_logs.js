'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOGS_DIR = path.join(__dirname, '..', 'logs', 'captcha_fail');
const LABELS_FILE = 'captcha_labels.json';

function artifactPrefix(file) {
    return file.replace(/\.json$/i, '');
}

function artifactTimestamp(file) {
    const match = String(file).match(/_(\d+)(?:_[^.]*)?\.[^.]+$/);
    return match ? Number(match[1]) : NaN;
}

function isCompleteDataImage(extension, payload) {
    if (String(extension).toLowerCase() !== 'png') return payload.length > 0;
    return payload.length >= 12 && payload.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]));
}

function isCompleteImageFile(file) {
    if (!file || !/\.png$/i.test(file)) return Boolean(file && fs.existsSync(path.join(LOGS_DIR, file)));
    try {
        return isCompleteDataImage('png', fs.readFileSync(path.join(LOGS_DIR, file)));
    } catch (_) {
        return false;
    }
}

function extractDataImage(prefix, name, source, check) {
    const match = String(source || '').match(/^data:image\/(\w+);base64,(.*)$/s);
    if (!match) return null;
    const file = prefix + '_' + name + '.' + match[1];
    const payload = Buffer.from(match[2], 'base64');
    if (!isCompleteDataImage(match[1], payload)) return { unavailable: 'incomplete_data_image' };
    if (!check) fs.writeFileSync(path.join(LOGS_DIR, file), payload);
    return { file };
}

function sanitizeGridTiles(data) {
    const tiles = data && data.details && data.details.tiles;
    if (!Array.isArray(tiles)) return false;
    let changed = false;
    for (const tile of tiles) {
        if (!tile || !/^data:image\//i.test(String(tile.src || ''))) continue;
        if (!tile.signature) tile.signature = crypto.createHash('sha256').update(String(tile.src)).digest('hex');
        delete tile.src;
        tile.sourceType = 'data_image';
        changed = true;
    }
    return changed;
}

function loadGridPromptTargets() {
    try {
        const labels = JSON.parse(fs.readFileSync(path.join(LOGS_DIR, LABELS_FILE), 'utf8'));
        const signatures = labels.grid_select && labels.grid_select.promptSignatures;
        if (!signatures || typeof signatures !== 'object') return {};
        const targets = {};
        for (const [target, values] of Object.entries(signatures)) {
            for (const signature of Array.isArray(values) ? values : []) targets[String(signature)] = target;
        }
        return targets;
    } catch (_) {
        return {};
    }
}

function normalizeArtifact(file, files, check) {
    const fullPath = path.join(LOGS_DIR, file);
    let data;
    try { data = JSON.parse(fs.readFileSync(fullPath, 'utf8')); } catch (error) { return { file, changed: false, error: error.message }; }
    const prefix = artifactPrefix(file);
    const stamp = artifactTimestamp(file);
    const tilesChanged = sanitizeGridTiles(data);
    const promptTargets = loadGridPromptTargets();
    let promptImage = null;
    let promptUnavailable = false;
    if (data.details && typeof data.details.prompt === 'string') {
        const prompt = extractDataImage(prefix, 'prompt', data.details.prompt, check);
        if (prompt && prompt.file) {
            promptImage = prompt.file;
            data.details.prompt = { image: promptImage };
        } else if (prompt && prompt.unavailable) {
            promptUnavailable = true;
            data.details.prompt = { unavailable: prompt.unavailable };
        }
    } else if (data.details && data.details.prompt && typeof data.details.prompt === 'object' && data.details.prompt.image && !isCompleteImageFile(data.details.prompt.image)) {
        promptUnavailable = true;
        if (!check) {
            try { fs.unlinkSync(path.join(LOGS_DIR, data.details.prompt.image)); } catch (_) {}
        }
        data.details.prompt = { unavailable: 'incomplete_data_image' };
    }
    const artifacts = files.filter(name => fs.existsSync(path.join(LOGS_DIR, name)) && (name === file || name.startsWith(prefix + '_') || (name.endsWith('.png') && Number.isFinite(stamp) && Math.abs(artifactTimestamp(name) - stamp) <= 1500)));
    if (promptImage && !artifacts.includes(promptImage)) artifacts.push(promptImage);
    artifacts.sort();
    const storedPrompt = data.details && data.details.prompt && data.details.prompt.image;
    const sidecarPrompt = [prefix + '_prompt.png', prefix.replace(/_\d+$/, '') + '_prompt.png']
        .find(name => isCompleteImageFile(name));
    const promptPath = promptImage || storedPrompt || sidecarPrompt || null;
    const promptSignature = promptPath && isCompleteImageFile(promptPath)
        ? crypto.createHash('sha256').update(fs.readFileSync(path.join(LOGS_DIR, promptPath))).digest('hex')
        : null;
    const promptTarget = promptSignature && promptTargets[promptSignature];
    if (data.details && /grid/i.test(String(data.type || '')) && promptTarget && !data.details.target) {
        data.details.target = promptTarget;
        data.details.targetMatch = 'prompt_signature';
    }
    const gridTiles = data.details && Array.isArray(data.details.tiles) ? data.details.tiles : null;
    const nscc = {
        schemaVersion: 1,
        artifactId: (file.match(/_(\d+)\.json$/) || [])[1] || prefix,
        artifactPrefix: prefix,
        artifacts,
        status: /rejected/i.test(file) ? 'rejected' : 'failed',
        captcha: {
            type: data.type || null,
            promptImage: promptPath || null,
            promptSignature,
            target: data.details && data.details.target || null,
            tileCount: gridTiles ? gridTiles.length : null,
        },
        review: { state: promptTarget && gridTiles ? 'needs_tile_templates' : 'pending' },
    };
    const changed = Boolean(promptImage || promptUnavailable || tilesChanged) || JSON.stringify(data.nscc) !== JSON.stringify(nscc);
    if (changed && !check) {
        data.nscc = nscc;
        fs.writeFileSync(fullPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    }
    return { file, changed, error: null };
}

function normalizeCaptchaLogs(opts = {}) {
    const files = fs.readdirSync(LOGS_DIR);
    const check = Boolean(opts.check);
    const results = files.filter(name => name.endsWith('.json') && name !== LABELS_FILE).map(file => normalizeArtifact(file, files, check));
    return { total: results.length, changed: results.filter(result => result.changed).length, errors: results.filter(result => result.error) };
}

if (require.main === module) {
    const report = normalizeCaptchaLogs({ check: process.argv.includes('--check') });
    console.log('captcha log normalize: total=' + report.total + ' changed=' + report.changed + ' errors=' + report.errors.length);
    if (report.errors.length) process.exitCode = 1;
}

module.exports = { normalizeCaptchaLogs };
