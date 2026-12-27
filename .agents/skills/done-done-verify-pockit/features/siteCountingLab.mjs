// What trymuxr.com sends to its counting server, read off a real Chromium. The built
// site (apps/site/dist) runs locally; the browser asks for https://trymuxr.com and
// every request is paused over CDP: the site's are answered by the local server, the
// counting server's script is the one it serves today, and each event is recorded and
// answered here, so nothing is ever sent to it. Chromium resolves no other host.
// See site-counting.md. Run from the repo root after `yarn workspace @trymuxr/site build`:
//   node .agents/skills/done-done-verify-pockit/features/siteCountingLab.mjs <evidence dir>
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const evidence = process.argv[2];
if (!evidence) throw new Error('usage: node siteCountingLab.mjs <evidence dir>');
mkdirSync(evidence, { recursive: true });
const SERVER = 'https://umami.178-104-81-27.sslip.io';
const PUBLIC = 'https://trymuxr.com';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const report = [];
const say = (line) => { report.push(line); console.log(line); };
const check = (ok, what) => { say(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
const until = async (what, test) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(50)) { const got = await test(); if (got) return got; }
    throw new Error(`never saw ${what}`);
};

const asset = (name) => `https://github.com/umeranjum17/muxr/releases/download/v0.2.9/${name}`;
const catalog = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ schema: 1, channels: { stable: {
        version: '0.2.9', appVersion: '0.2.9', tag: 'v0.2.9', releaseUrl: 'https://github.com/umeranjum17/muxr/releases/tag/v0.2.9',
        npmDistTag: 'latest', publishedAt: '2026-10-14T10:00:00.000Z', manifestUrl: asset('release-manifest.json'),
        android: { url: asset('muxr-0.2.9-400.apk'), sha256: 'a'.repeat(64), bytes: 170_000_000, versionCode: 400, applicationId: 'com.trymuxr.app' },
    } } }));
});
process.env.MUXR_RELEASE_CATALOG_URL = await listen(catalog);
const { createSiteServer } = await import(pathToFileURL(resolve('apps/site/dist/site.js')).href);
const site = createSiteServer();
const local = await listen(site);
const script = await (await fetch(`${SERVER}/script.js`)).text();
writeFileSync(join(evidence, 'served-umami-script.js.txt'), script);

const profile = join(tmpdir(), `muxr-site-counting-${process.pid}`);
const chromium = spawn(process.env.CHROMIUM ?? 'chromium', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
let socket;
try {
    const port = await until('the browser', () => { try { return readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return undefined; } });
    const page = await until('a tab', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((target) => target.type === 'page'));
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
    let next = 0;
    const waiting = new Map();
    const send = (method, params = {}) => new Promise((done, fail) => { const id = ++next; waiting.set(id, { done, fail }); socket.send(JSON.stringify({ id, method, params })); });

    /** Every request the browser made, and what became of the counting server's. */
    let requests = [];
    const events = [];
    const errors = [];
    // 'up', 'refused' (no request to it succeeds) or 'hung' (no request to it is ever answered).
    let counting = 'up';
    const reply = (requestId, responseCode, headers = {}, body = '') => send('Fetch.fulfillRequest', { requestId, responseCode,
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), body: Buffer.from(body).toString('base64') });
    const paused = async ({ requestId, request }) => {
        const url = new URL(request.url);
        const body = request.postData ?? (request.postDataEntries ?? []).map((entry) => Buffer.from(entry.bytes ?? '', 'base64')).join('');
        requests.push({ method: request.method, url: request.url + (request.urlFragment ?? ''), headers: request.headers, body });
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
        if (url.origin === SERVER) {
            if (counting === 'hung') return;
            if (counting === 'refused') return send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' });
            if (request.method === 'OPTIONS') return reply(requestId, 204, cors);
            if (url.pathname === '/script.js') return reply(requestId, 200, { 'content-type': 'application/javascript' }, script);
            events.push({ to: request.url, ...JSON.parse(body) });
            return reply(requestId, 200, { ...cors, 'content-type': 'application/json' }, '{}');
        }
        if (url.origin === PUBLIC) {
            const range = request.headers.Range;
            const answer = await fetch(local + url.pathname + url.search, { redirect: 'manual', headers: { accept: request.headers.Accept ?? '*/*', ...(range ? { range } : {}) } });
            const headers = Object.fromEntries([...answer.headers].filter(([name]) => !['connection', 'keep-alive', 'transfer-encoding'].includes(name)));
            return reply(requestId, answer.status, headers, Buffer.from(await answer.arrayBuffer()));
        }
        if (url.hostname === '127.0.0.1') return send('Fetch.continueRequest', { requestId });
        // A link that leaves the site: 204 keeps this page, and nothing goes out.
        return reply(requestId, 204);
    };
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) {
            const call = waiting.get(message.id);
            waiting.delete(message.id);
            if (message.error) call.fail(new Error(message.error.message));
            else call.done(message.result);
        } else if (message.method === 'Fetch.requestPaused') {
            // A request the page gave up on can no longer be answered.
            paused(message.params).catch(() => {});
        } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

    const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const open = async (url, referrer) => {
        requests = [];
        await send('Page.navigate', { url: 'about:blank' });
        await send('Page.navigate', { url, ...(referrer ? { referrer, referrerPolicy: 'unsafeUrl' } : {}) });
        await until(`${url} to be ready`, () => evaluate(`location.href !== 'about:blank' && document.readyState !== 'loading' && !!document.querySelector('main')`));
        await sleep(1500);
    };
    const click = async (selector) => { check(await evaluate(`(() => { const a = document.querySelector(${JSON.stringify(selector)}); a?.click(); return !!a })()`), `clicked ${selector}`); await sleep(1200); };
    const toServer = () => requests.filter((request) => request.url.startsWith(SERVER));
    const pageviews = () => events.filter((event) => !event.payload.name);
    const show = () => { for (const event of events.splice(0)) say(`      SENT (blocked) ${new URL(event.to).pathname} ${JSON.stringify(event.payload)}`); };

    say('\n# 1. A visit from outside, with UTM tags, a secret query, a click id and a fragment');
    await open(`${PUBLIC}/?utm_source=github&utm_medium=readme&utm_campaign=repository&code=FAKE-QUERY-SECRET&gclid=FAKE-CLICK-ID#FAKE-FRAGMENT-SECRET`,
        'https://news.example/item?id=FAKE-REFERRER-SECRET#FAKE-REFERRER-FRAGMENT');
    check(pageviews().length === 1, 'one page view');
    const first = pageviews()[0]?.payload ?? {};
    check(first.url === `${PUBLIC}/?utm_source=github&utm_medium=readme&utm_campaign=repository`, `page address keeps utm_* only: ${first.url}`);
    check(first.referrer === 'https://news.example/item', `referrer keeps no query or fragment: ${first.referrer}`);
    show();

    say('\n# 2. The install, download and GitHub buttons');
    // The /downloads link is last: it is the one click here that leaves the landing page.
    for (const [selector, name] of [['.hero a[href="#install"]', 'install_clicked'], ['.hero a[href^="https://github.com"]', 'github_clicked'],
        ['#install a[href="/downloads/stable/android"]', 'android_apk'], ['#install a[href^="https://testflight"]', 'ios_testflight'],
        ['#install a[href="/downloads"]', 'downloads_opened']]) {
        await click(selector);
        check(events.some((event) => event.payload.name === name), `counted as "${name}"`);
        show();
    }
    check(requests.some((request) => request.url.endsWith('/muxr-0.2.9-400.apk')), 'the Android button still reached the release download');
    check(!requests.filter((request) => request.url.startsWith(SERVER)).some((request) => /FAKE/.test(JSON.stringify(request))), 'no request to the counting server carries any of the fake secrets');
    check((await send('Network.getAllCookies')).cookies.length === 0, 'no cookie is set');
    check(await evaluate('localStorage.length + sessionStorage.length') === 0, 'nothing is written to browser storage');

    say('\n# 3. A pairing link with a fake secret');
    await open(`${PUBLIC}/pair#FAKE-PAIRING-SECRET`);
    check(toServer().length === 0 && !requests.some((request) => request.url.includes('analytics.js')), '/pair loads no tracker and asks the counting server for nothing');
    check(await evaluate(`[...document.scripts].length`) === 0, '/pair runs no script at all');
    say(`      requests from /pair: ${requests.map((request) => new URL(request.url).pathname).join(' ')}`);
    requests = [];
    await click('a[href="/docs/quickstart"]');
    await until('the quickstart page view', () => pageviews().length === 1);
    check(toServer().length > 0 && !/FAKE/.test(JSON.stringify(toServer())), 'the page opened from /pair is counted without the secret');
    show();
    await open(`${PUBLIC}/no-such-page/FAKE-PATH-SECRET`);
    check(toServer().length === 0, 'an address that is not a page is not counted');

    say('\n# 4. Any other hostname (lab, test, staging) counts nothing');
    await open(`${local}/`);
    await click('.hero a[href="#install"]');
    check(toServer().length === 0 && events.length === 0, 'nothing is asked of the counting server from 127.0.0.1');

    for (const mode of ['refused', 'hung']) {
        say(`\n# 5. The counting server is ${mode}`);
        counting = mode;
        errors.length = 0;
        await open(`${PUBLIC}/`);
        check(await evaluate(`document.querySelectorAll('.film-toggle').length > 0`), "the page's own script runs");
        await click('.hero a[href^="https://github.com"]');
        check(requests.some((request) => request.url.startsWith('https://github.com/umeranjum17/muxr')), 'the GitHub button still leaves at once');
        await click('#install a[href="/downloads/stable/android"]');
        check(requests.some((request) => request.url.endsWith('/muxr-0.2.9-400.apk')), 'the download still starts');
        check(errors.length === 0, `no script error ${errors.join(' | ')}`);
    }
    counting = 'up';

    say('\n# 6. What the pages say');
    await send('Emulation.setScrollbarsHidden', { hidden: true });
    // Phone and desktop widths in both themes, and the narrowest one again with the browser's text size doubled.
    const shots = [270, 360, 390, 445, 1280, 1440].flatMap((width) => [[width, 'light', 16], [width, 'dark', 16]]);
    for (const [width, scheme, text] of [...shots, [270, 'light', 32], [270, 'dark', 32]]) {
        const size = (height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 800 });
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await send('Page.setFontSizes', { fontSizes: { standard: text } });
        const label = `${width} ${scheme}${text > 16 ? ' large text' : ''}`;
        for (const [name, path, box] of [
            ['privacy', '/privacy', `(() => { const h = [...document.querySelectorAll('h2')].find((n) => n.textContent === 'Website'); let end = h; while (end.nextElementSibling && end.nextElementSibling.tagName !== 'H2') end = end.nextElementSibling; return { top: h.getBoundingClientRect().top + scrollY, bottom: end.getBoundingClientRect().bottom + scrollY } })()`],
            ['trust', '/', `(() => { const r = document.querySelector('#trust').getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY } })()`],
        ]) {
            await size(844);
            await open(PUBLIC + path);
            // A lazy drawing that loads after the box is measured would move it.
            await evaluate(`Promise.all([...document.images].map((image) => { image.loading = 'eager'; return image.decode().catch(() => {}) })).then(() => true)`);
            // The pages space themselves in vh, so the box is measured at the height it is
            // shot at: a capture beyond the viewport resizes it and moves the section.
            const rough = await evaluate(box);
            // The sticky header must end above the shot, however tall the text size makes it.
            const bar = await evaluate(`document.querySelector('.topbar').offsetHeight`);
            await size(Math.ceil(rough.bottom - rough.top) + bar + 100);
            await sleep(200);
            await evaluate(`scrollTo({ top: (${box}).top - ${bar} - 32, behavior: 'instant' })`);
            await sleep(200);
            const { top, bottom } = await evaluate(box);
            check(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${name} ${label}: no sideways overflow`);
            check(await evaluate(`${top} - 16 >= scrollY + ${bar} && ${bottom} + 16 <= scrollY + innerHeight`), `${name} ${label}: the whole section is in the shot, clear of the header`);
            const { data } = await send('Page.captureScreenshot', { clip: { x: 0, y: top - 16, width, height: bottom - top + 32, scale: 1 } });
            writeFileSync(join(evidence, `${name}-${label.replaceAll(' ', '-')}.png`), Buffer.from(data, 'base64'));
        }
    }
    events.length = 0;
} finally {
    writeFileSync(join(evidence, 'outgoing-requests.txt'), `${report.join('\n')}\n`);
    socket?.close();
    const gone = new Promise((done) => chromium.once('exit', done));
    chromium.kill('SIGTERM');
    await gone;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    for (const server of [site, catalog]) { server.closeAllConnections(); server.close(); }
}
