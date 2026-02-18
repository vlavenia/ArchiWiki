/**
 * ArchiMate Viewer — server.js v5
 * node server.js  →  http://localhost:3000
 * Tidak perlu npm install!
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 3000;
const GITHUB = { owner: 'vlavenia', repo: 'testingArchiPKG', branch: 'master' };
const RAW_BASE = 'https://raw.githubusercontent.com/' + GITHUB.owner + '/' + GITHUB.repo + '/' + GITHUB.branch;
const API_BASE = 'https://api.github.com/repos/' + GITHUB.owner + '/' + GITHUB.repo;
const PUBLIC = path.join(__dirname, 'public');

// ── cache (5 menit) ───────────────────────────────────────────────────────────
var CACHE = {};
function fromCache(k, ttl) { var c = CACHE[k]; return (c && Date.now() - c.ts < ttl) ? c.value : null; }
function toCache(k, v) { CACHE[k] = { value: v, ts: Date.now() }; }

// ── HTTPS GET ──────────────────────────────────────────────────────────────────
function ghGet(u, extra) {
    return new Promise(function (resolve, reject) {
        https.get(u, { headers: Object.assign({ 'User-Agent': 'ArchiMate-Viewer' }, extra || {}) }, function (res) {
            var b = ''; res.on('data', function (c) { b += c; }); res.on('end', function () {
                if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode + ' ' + u));
                resolve(b);
            });
        }).on('error', reject);
    });
}
function ghJSON(u) { return ghGet(u, { Accept: 'application/vnd.github.v3+json' }).then(JSON.parse); }

// ── parallel fetch with concurrency limit ─────────────────────────────────────
function pLimit(tasks, lim) {
    return new Promise(function (resolve) {
        var res = [], idx = 0, active = 0, done = 0;
        if (!tasks.length) return resolve([]);
        function next() {
            while (active < lim && idx < tasks.length) {
                (function (i) {
                    active++;
                    tasks[i]().then(function (r) { res[i] = r; }).catch(function () { res[i] = null; }).then(function () {
                        active--; done++;
                        if (done === tasks.length) resolve(res); else next();
                    });
                })(idx++);
            }
        }
        next();
    });
}

// ── serve static ──────────────────────────────────────────────────────────────
function serveStatic(res, fp) {
    fs.readFile(fp, function (err, data) {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        var mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };
        res.writeHead(200, { 'Content-Type': (mime[path.extname(fp)] || 'text/plain') + '; charset=utf-8' });
        res.end(data);
    });
}
function sendJSON(res, data, st) { res.writeHead(st || 200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); }

// ── Git Tree API (1 request dapat semua file) ─────────────────────────────────
async function getTree() {
    var c = fromCache('tree', 5 * 60 * 1000); if (c) return c;
    var t = await ghJSON(API_BASE + '/git/trees/' + GITHUB.branch + '?recursive=1');
    toCache('tree', t); return t;
}

// ── baca folder.xml untuk dapat nama folder dari ArchiMate ───────────────────
// folder.xml formatnya: <folder name="Nama Folder" ...>
async function getFolderNames() {
    var c = fromCache('foldernames', 5 * 60 * 1000); if (c) return c;
    var tree = await getTree();
    if (!tree || !tree.tree) return {};

    var folderXmls = tree.tree.filter(function (i) {
        return i.type === 'blob' && i.path.endsWith('folder.xml');
    });

    var map = {}; // path_of_parent_folder -> display name
    var tasks = folderXmls.map(function (item) {
        return function () {
            return ghGet(RAW_BASE + '/' + item.path).then(function (xml) {
                var nm = xml.match(/\bname="([^"]+)"/);
                if (nm) {
                    // simpan: folderPath (tanpa /folder.xml) -> name
                    var folderPath = item.path.replace('/folder.xml', '');
                    map[folderPath] = nm[1];
                }
            }).catch(function () { });
        };
    });
    await pLimit(tasks, 8);
    toCache('foldernames', map);
    return map;
}

// ── get element names ─────────────────────────────────────────────────────────
async function getElementNames() {
    var c = fromCache('elements', 5 * 60 * 1000); if (c) return c;
    var tree = await getTree();
    if (!tree || !tree.tree) return {};

    var modelFolders = ['model/strategy', 'model/business', 'model/application',
        'model/technology', 'model/motivation', 'model/other',
        'model/implementation_migration', 'model/relations'];

    var files = tree.tree.filter(function (i) {
        if (i.type !== 'blob') return false;
        if (!i.path.endsWith('.xml') || i.path.endsWith('folder.xml')) return false;
        return modelFolders.some(function (f) { return i.path.startsWith(f + '/'); });
    });

    console.log('Loading ' + files.length + ' element files...');
    var tasks = files.map(function (item) {
        return function () {
            return ghGet(RAW_BASE + '/' + item.path).then(function (xml) {
                var idM = xml.match(/\bid="([^"]+)"/);
                var nmM = xml.match(/\bname="([^"]+)"/);
                if (idM && nmM) return { id: idM[1], name: nmM[1] };
                return null;
            }).catch(function () { return null; });
        };
    });
    var results = await pLimit(tasks, 10);
    var map = {};
    results.forEach(function (r) { if (r) map[r.id] = r.name; });
    toCache('elements', map);
    console.log('Elements loaded: ' + Object.keys(map).length);
    return map;
}

// ── get diagrams (recursive, with proper folder names) ────────────────────────
async function getDiagrams() {
    var c = fromCache('diagrams', 5 * 60 * 1000); if (c) return c;
    var [tree, folderNames] = await Promise.all([getTree(), getFolderNames()]);
    if (!tree || !tree.tree) return [];

    var diagFiles = tree.tree.filter(function (i) {
        return i.type === 'blob'
            && i.path.startsWith('model/diagrams/')
            && i.path.endsWith('.xml')
            && !i.path.endsWith('folder.xml');
    });

    var tasks = diagFiles.map(function (item) {
        return function () {
            return ghGet(RAW_BASE + '/' + item.path).then(function (xml) {
                var nm = xml.match(/name="([^"]+)"/);
                // get parent folder path
                var parts = item.path.split('/'); parts.pop();
                var parentPath = parts.join('/');
                // resolve folder display name
                var folderDisplay = folderNames[parentPath] || parts[parts.length - 1] || '/';
                // if parent is model/diagrams itself, use "Root"
                if (parentPath === 'model/diagrams') folderDisplay = 'Root';
                return { name: nm ? nm[1] : item.path.split('/').pop(), path: item.path, folder: folderDisplay };
            }).catch(function () {
                return { name: item.path.split('/').pop(), path: item.path, folder: '/' };
            });
        };
    });

    var results = await pLimit(tasks, 8);
    var diags = results.filter(Boolean);
    toCache('diagrams', diags);
    return diags;
}

// ── request handler ───────────────────────────────────────────────────────────
async function handle(req, res) {
    var p = url.parse(req.url, true); var pn = p.pathname; var q = p.query;

    if (pn === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (pn === '/' || pn === '/index.html') return serveStatic(res, path.join(PUBLIC, 'index.html'));

    if (pn === '/api/raw') {
        if (!q.path) return sendJSON(res, { ok: false, error: 'path required' }, 400);
        try { var xml = await ghGet(RAW_BASE + '/' + q.path); res.writeHead(200, { 'Content-Type': 'text/xml;charset=utf-8' }); return res.end(xml); }
        catch (e) { return sendJSON(res, { ok: false, error: e.message }, 502); }
    }

    if (pn === '/api/elements') {
        try { return sendJSON(res, { ok: true, data: await getElementNames() }); }
        catch (e) { console.error(e.message); return sendJSON(res, { ok: true, data: {} }); }
    }

    if (pn === '/api/diagrams') {
        try { return sendJSON(res, { ok: true, data: await getDiagrams() }); }
        catch (e) { console.error(e.message); return sendJSON(res, { ok: true, data: [] }); }
    }

    if (pn === '/api/repo') {
        try {
            var cm = await ghJSON(API_BASE + '/commits/' + GITHUB.branch);
            return sendJSON(res, { ok: true, data: { sha: cm.sha.substring(0, 7), author: cm.commit.author.name, date: cm.commit.author.date, message: cm.commit.message } });
        } catch (e) { return sendJSON(res, { ok: false, error: e.message }, 502); }
    }

    if (pn === '/api/cache/clear') { CACHE = {}; return sendJSON(res, { ok: true, message: 'Cache cleared' }); }

    res.writeHead(404); res.end('Not Found');
}

http.createServer(function (req, res) {
    handle(req, res).catch(function (e) {
        console.error('Err:', e.message);
        if (!res.headersSent) { res.writeHead(500); res.end('Error'); }
    });
}).listen(PORT, function () {
    console.log('\n  ArchiMate Viewer v5  →  http://localhost:' + PORT + '\n');
});
