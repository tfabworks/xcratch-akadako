#!/usr/bin/env node
/**
 * xcratch-st: check a published (or local) editor in a real browser.
 *
 * Opens the editor in headless Chromium and checks what the fork promises:
 * the start screen, the "クラウド共有(β)" button, the preloaded extensions
 * (count and order), that loading them needs no host other than the site
 * itself, the URLs saved in projects, the block palette switch (bpa), the logo
 * and that there are no errors.
 *
 *   npm run check:site -w packages/scratch-gui                # https://xcratch.699.jp/st2/
 *   npm run check:site -w packages/scratch-gui -- st          # https://xcratch.699.jp/st/
 *   npm run check:site -w packages/scratch-gui -- 2026        # https://xcratch.699.jp/2026/
 *   npm run check:site -w packages/scratch-gui -- http://localhost:8602/st2/ --profile new
 *
 * Options:
 *   --profile new|st|old   which checks to run (default: from the target name)
 *   --origin <url>         also compare gui.js with this copy (e.g. the GitHub Pages URL)
 *   --load <n>             how many preloaded extensions to load (default 3, "all" for all)
 *   --headed               show the browser
 *
 * Not covered: AkaDako hardware, the share upload, iPad / Scrub / Chromebook
 * and school web filters. Exit code 1 when a check fails.
 */
/* global document -- used in functions that run in the page */
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-chromium';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const TARGETS = {
    st2: {url: 'https://xcratch.699.jp/st2/', profile: 'new', origin: 'https://tfabworks.github.io/xcratch-akadako/'},
    st: {url: 'https://xcratch.699.jp/st/', profile: 'st', origin: 'https://xcratch-st.699.jp/'},
    2026: {url: 'https://xcratch.699.jp/2026/', profile: 'old', origin: 'https://xcratch.699.jp/'}
};

// Hosts a page may talk to besides its own. Analytics is harmless when blocked.
const ALLOWED_HOSTS = ['www.googletagmanager.com', 'www.google-analytics.com'];
// Hosts that must never be needed (school web filters block them).
const FORBIDDEN_HOST = /(^|\.)github\.io$|jsdelivr|unpkg|cdnjs|googleapis\.com$|gstatic\.com$/;
const SHARE_LABEL = 'クラウド共有(β)';

const parseArgs = argv => {
    const args = {load: 3};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--profile') args.profile = argv[++i];
        else if (arg === '--origin') args.origin = argv[++i];
        else if (arg === '--load') args.load = argv[++i] === 'all' ? Infinity : Number(argv[i]);
        else if (arg === '--headed') args.headed = true;
        else if (arg === '--help' || arg === '-h') args.help = true;
        else args.target = arg;
    }
    const preset = TARGETS[args.target || 'st2'];
    if (preset) return {...preset, ...args, name: args.target || 'st2'};
    if (!/^https?:\/\//.test(args.target)) throw new Error(`Unknown target: ${args.target}`);
    return {profile: 'new', ...args, url: args.target.replace(/\/?$/, '/'), name: args.target};
};

const results = [];
const record = (ok, label, detail = '') => {
    results.push({ok, label, detail});
    console.log(`${ok === null ? 'SKIP' : (ok ? ' ok ' : 'FAIL')}  ${label}${detail ? `  — ${detail}` : ''}`);
};
const check = async (label, fn) => {
    try {
        const detail = await fn();
        record(true, label, typeof detail === 'string' ? detail : '');
    } catch (error) {
        record(false, label, String(error.message || error).split('\n')[0]);
    }
};
const expect = (condition, message) => {
    if (!condition) throw new Error(message);
};

const sha = buffer => createHash('sha256').update(buffer)
    .digest('hex')
    .slice(0, 16);
const get = async url => {
    const response = await fetch(url, {redirect: 'manual', cache: 'no-store'});
    return {
        status: response.status,
        location: response.headers.get('location'),
        body: Buffer.from(await response.arrayBuffer())
    };
};

/** The URLs of preload-rules.json as they are saved in projects (publicURL applied). */
const readExpectedPreload = async () => {
    const rules = JSON.parse(await readFile(path.join(SCRIPT_DIR, 'preload-rules.json'), 'utf8'));
    const {match, replace} = rules.publicURL || {};
    return (rules.approved || rules.urls || []).map(url => (match ? url.replace(new RegExp(match), replace) : url));
};

/** Watch what a page asks the network for. */
const watch = page => {
    const log = {hosts: new Map(), failed: [], errors: [], requests: []};
    page.on('request', request => {
        const url = new URL(request.url());
        if (!/^https?:$/.test(url.protocol)) return;
        log.hosts.set(url.host, (log.hosts.get(url.host) || 0) + 1);
        log.requests.push(url);
    });
    page.on('response', response => {
        if (response.status() >= 400) log.failed.push(`${response.status()} ${response.url().split('?')[0]}`);
    });
    page.on('pageerror', error => log.errors.push(String(error.message).slice(0, 200)));
    page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
    return log;
};

/** The VM of the mounted editor, found through React (there is no global). */
const VM_FINDER = `(() => {
    const seen = new Set();
    const roots = [...document.querySelectorAll('body *')];
    for (const element of roots) {
        const key = Object.keys(element)
            .find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
        if (!key) continue;
        let fiber = element[key];
        for (let depth = 0; fiber && depth < 200; depth++, fiber = fiber.return) {
            if (seen.has(fiber)) break;
            seen.add(fiber);
            const props = fiber.memoizedProps;
            if (props && props.vm && props.vm.runtime && props.vm.extensionManager) return props.vm;
        }
    }
    return null;
})()`;

const waitForEditor = async page => {
    await page.waitForSelector('#logo_img', {timeout: 90000});
    await page.waitForSelector('.blocklyWorkspace', {timeout: 90000});
};
const startScreen = page => page.locator('[class*="start-screen_start-screen"]');
const closeStartScreen = async page => {
    if (await startScreen(page).count()) {
        await page.locator('button[class*="start-screen_tile"]').first()
            .click();
        await startScreen(page).waitFor({state: 'detached', timeout: 30000});
    }
};

const checkHttp = async target => {
    const base = target.url;
    await check('ページが 200 を返す', async () => {
        const {status} = await get(base);
        expect(status === 200, `status ${status}`);
    });
    if (new URL(base).pathname !== '/') {
        await check('末尾の / が無い URL は / 付きに転送される', async () => {
            const {status, location} = await get(base.replace(/\/$/, ''));
            expect(status === 301 && location && location.replace(/\?.*/, '').endsWith(new URL(base).pathname),
                `status ${status} location ${location}`);
        });
    }
    if (target.origin && target.origin !== base) {
        await check(`gui.js が配信元と同じ（${target.origin}）`, async () => {
            const [here, there] = await Promise.all([get(`${base}gui.js`), get(`${target.origin}gui.js`)]);
            expect(here.status === 200 && there.status === 200, `status ${here.status} / ${there.status}`);
            expect(sha(here.body) === sha(there.body), `${sha(here.body)} != ${sha(there.body)}（キャッシュは最大 10 分）`);
            return sha(here.body);
        });
    }
    await check('player.html が 200 を返す', async () => {
        const {status} = await get(`${base}player.html`);
        expect(status === 200, `status ${status}`);
    });
};

const checkPreloadManifest = async (target, expected) => {
    let manifest = null;
    await check(`先読みの一覧（preload.json）が rules と同じ ${expected.length} 件・同じ順`, async () => {
        const {status, body} = await get(`${target.url}preload/preload.json`);
        expect(status === 200, `status ${status}`);
        manifest = JSON.parse(body.toString('utf8'));
        const urls = manifest.extensions.map(extension => extension.url);
        expect(JSON.stringify(urls) === JSON.stringify(expected),
            `違い: ${urls.filter(u => !expected.includes(u)).concat(expected.filter(u => !urls.includes(u)))
                .join(', ') || '順番'}`);
        expect(manifest.mirrorFirst === true, 'mirrorFirst が true でない');
    });
    if (!manifest) return null;
    await check('先読みのコピーがすべて 200 を返す', async () => {
        const files = [...new Set(manifest.extensions.flatMap(e => [e.entry, e.module]).filter(Boolean))];
        const statuses = await Promise.all(files.map(file => get(`${target.url}preload/${file}`).then(r => r.status)));
        const bad = files.filter((file, index) => statuses[index] !== 200);
        expect(bad.length === 0, `取れない: ${bad.join(', ')}`);
        return `${files.length} ファイル`;
    });
    return manifest;
};

const checkHosts = (log, target, label) => check(label, () => {
    const own = new URL(target.url).host;
    const others = [...log.hosts.keys()].filter(host => host !== own && !ALLOWED_HOSTS.includes(host));
    const forbidden = others.filter(host => FORBIDDEN_HOST.test(host));
    expect(forbidden.length === 0, `止められるホストへの通信: ${forbidden.join(', ')}`);
    expect(others.length === 0, `想定外のホスト: ${others.join(', ')}`);
    return `${own} ${log.hosts.get(own)} 件`;
});
const checkNoErrors = (log, label) => check(label, () => {
    expect(log.errors.length === 0, `例外: ${log.errors.slice(0, 3).join(' / ')}`);
    expect(log.failed.length === 0, `4xx/5xx: ${log.failed.slice(0, 3).join(' / ')}`);
});

/** Open the extension library and count what it lists. */
const checkLibrary = async (page, atLeast) => {
    await page.locator('[class*="extension-button-container"] button, button[class*="extension-button"]').first()
        .click();
    const items = page.locator('[class*="library-item_library-item_"]');
    await items.first().waitFor({timeout: 30000});
    await page.waitForFunction(
        min => document.querySelectorAll('[class*="library-item_library-item_"]').length >= min,
        atLeast, {timeout: 30000}
    ).catch(() => {});
    const count = await items.count();
    expect(count >= atLeast, `一覧が ${count} 件しかない（${atLeast} 件以上のはず）`);
    await page.keyboard.press('Escape');
    return `${count} 件`;
};

/** Checks for the new editor (this repository). */
const checkNew = async (browser, target) => {
    const expected = await readExpectedPreload();
    const manifest = await checkPreloadManifest(target, expected);

    const context = await browser.newContext({viewport: {width: 1400, height: 900}, locale: 'ja-JP'});
    const page = await context.newPage();
    const log = watch(page);
    await page.goto(target.url);
    await waitForEditor(page);

    await check('何も付けずに開くとスタート画面が出る', async () => {
        await startScreen(page).waitFor({timeout: 30000});
    });
    await closeStartScreen(page);
    await check(`メニューに「${SHARE_LABEL}」がある`, async () => {
        await page.getByText(SHARE_LABEL, {exact: true}).first()
            .waitFor({timeout: 15000});
    });

    const vm = await page.evaluateHandle(VM_FINDER);
    const hasVM = await vm.evaluate(value => !!value);
    await check('VM が持つ先読みの一覧が rules と同じ順', async () => {
        expect(hasVM, 'VM が見つからない');
        const urls = await vm.evaluate(async value => {
            await value.extensionManager._preloadReady;
            return value.extensionManager._preloadRecords.map(item => item.url);
        });
        expect(JSON.stringify(urls) === JSON.stringify(expected), `順番または件数が違う（${urls.length} 件）`);
        return `${urls.length} 件`;
    });
    await check('拡張機能の一覧が開き、先読みの拡張が並ぶ', () => checkLibrary(page, expected.length));

    const toLoad = (manifest ? manifest.extensions : []).slice(0, target.load);
    await check(`先読みの拡張 ${toLoad.length} 件を読みこめる`, async () => {
        expect(hasVM, 'VM が見つからない');
        expect(toLoad.length > 0, 'preload.json が読めていない');
        for (const extension of toLoad) {
            const url = extension.url;
            const error = await vm.evaluate((value, extensionURL) => Promise.race([
                value.extensionManager.loadExtensionURL(extensionURL).then(() => null, e => String(e)),
                new Promise(resolve => setTimeout(() => resolve('timeout 60s'), 60000))
            ]), url);
            expect(!error, `${url}: ${error}`);
        }
    });
    await check('拡張機能はコピー（preload/）から読み、/ext/ を通らない', () => {
        const proxied = log.requests.filter(url => url.pathname.startsWith('/ext/'));
        const copies = log.requests.filter(url => url.pathname.includes('/preload/files/'));
        expect(proxied.length === 0, `/ext/ への通信 ${proxied.length} 件`);
        expect(copies.length > 0, 'コピーへの通信が無い');
        return `コピー ${copies.length} 件`;
    });
    await check('プロジェクトに保存される URL が /ext/?url=… の形', async () => {
        // The same lookup as the serializer (sb3.js): the URL registered with the blocks of each extension.
        const saved = await vm.evaluate(value => value.runtime._blockInfo
            .map(info => info.extensionURL)
            .filter(Boolean));
        expect(saved.length >= toLoad.length, `URL を持つ拡張が ${saved.length} 件`);
        const wrong = saved.filter(url => !/^https:\/\/xcratch\.699\.jp\/ext\/\?url=[\w-]+\/.+\.mjs$/.test(url));
        expect(wrong.length === 0, `形が違う: ${wrong.join(', ')}`);
        return `${saved.length} 件`;
    });
    await checkHosts(log, target, '通信先がサイト自身と Google アナリティクスだけ');
    await checkNoErrors(log, '例外と 4xx/5xx の応答が無い');

    await check('?bpa=0 でブロックパレットの切り替えが無効、指定なしで有効', async () => {
        const classOf = async query => {
            const other = await context.newPage();
            await other.goto(`${target.url}${query}`);
            await waitForEditor(other);
            await closeStartScreen(other);
            await other.waitForFunction(
                () => /toolboxtoggler_(en|dis)abled/.test(document.body.className), null, {timeout: 30000}
            );
            const name = await other.evaluate(() => document.body.className);
            await other.close();
            return name;
        };
        const [none, zero] = [await classOf(''), await classOf('?bpa=0')];
        expect(/toolboxtoggler_enabled/.test(none), `指定なし: ${none}`);
        expect(/toolboxtoggler_disabled/.test(zero), `bpa=0: ${zero}`);
    });

    await check('ロゴを押すとサイトのルート（/）に行く', async () => {
        const fresh = await context.newPage();
        await fresh.goto(target.url);
        await waitForEditor(fresh);
        await closeStartScreen(fresh);
        await Promise.all([
            fresh.waitForURL(url => url.pathname === '/', {timeout: 30000}),
            fresh.locator('#logo_img').click()
        ]);
        await fresh.close();
    });
    await context.close();
};

/** Checks for the current editor (the xcratch branch, /st/). */
const checkSt = async (browser, target) => {
    const context = await browser.newContext({viewport: {width: 1400, height: 900}, locale: 'ja-JP'});
    const page = await context.newPage();
    const log = watch(page);
    await page.goto(target.url);
    await check('エディターが開く', () => waitForEditor(page));
    await check(`メニューに「${SHARE_LABEL}」がある`, async () => {
        await page.getByText(SHARE_LABEL, {exact: true}).first()
            .waitFor({timeout: 15000});
    });
    await check('拡張機能の一覧が開き、先読みの拡張が並ぶ', () => checkLibrary(page, 19));
    await checkHosts(log, target, '通信先がサイト自身と Google アナリティクスだけ');
    await checkNoErrors(log, '例外と 4xx/5xx の応答が無い');
    await check('ロゴを押すとサイトのルート（/）に行く', async () => {
        await Promise.all([
            page.waitForURL(url => url.pathname === '/', {timeout: 30000}),
            page.locator('#logo_img').click()
        ]);
    });
    await context.close();
};

/** Checks for the old editor (/2026/): it only has to keep working under a directory. */
const checkOld = async (browser, target) => {
    const context = await browser.newContext({viewport: {width: 1400, height: 900}, locale: 'ja-JP'});
    const page = await context.newPage();
    const log = watch(page);
    await page.goto(target.url);
    await check('旧エディターが開く', () => waitForEditor(page));
    await check('ファイルの通信がこのフォルダーの中に収まる', () => {
        const own = new URL(target.url);
        const outside = log.requests.filter(url => url.host === own.host && !url.pathname.startsWith(own.pathname));
        expect(outside.length === 0, `フォルダーの外: ${outside.slice(0, 3).map(url => url.pathname)
            .join(', ')}`);
    });
    await check('Service Worker の範囲がこのフォルダー', async () => {
        const scopes = await page.evaluate(async () => {
            for (let i = 0; i < 50; i++) {
                const registrations = await navigator.serviceWorker.getRegistrations();
                if (registrations.length) return registrations.map(r => new URL(r.scope).pathname);
                await new Promise(resolve => setTimeout(resolve, 200));
            }
            return [];
        });
        const own = new URL(target.url).pathname;
        expect(scopes.length === 1 && scopes[0] === own, `scope: ${scopes.join(', ') || 'なし'}`);
    });
    await checkNoErrors(log, '例外と 4xx/5xx の応答が無い');
    await check('player（別名）が開く', async () => {
        const player = await context.newPage();
        const response = await player.goto(`${target.url}player`);
        expect(response.status() === 200, `status ${response.status()}`);
        await player.waitForSelector('canvas', {timeout: 60000});
        await player.close();
    });
    await context.close();
};

const main = async () => {
    const target = parseArgs(process.argv.slice(2));
    if (target.help) {
        console.log((await readFile(fileURLToPath(import.meta.url), 'utf8')).split('*/')[0]);
        return;
    }
    console.log(`対象: ${target.url}  （確認の種類: ${target.profile}）\n`);
    await checkHttp(target);
    const browser = await chromium.launch({headless: !target.headed});
    try {
        if (target.profile === 'new') await checkNew(browser, target);
        else if (target.profile === 'st') await checkSt(browser, target);
        else if (target.profile === 'old') await checkOld(browser, target);
        else throw new Error(`Unknown profile: ${target.profile}`);
    } finally {
        await browser.close();
    }
    const failed = results.filter(result => result.ok === false);
    console.log(`\n${results.length} 件中 ${results.length - failed.length} 件 合格、${failed.length} 件 不合格`);
    console.log('確かめていないもの: AkaDako の実物、共有のアップロード、iPad・Scrub・Chromebook、学校のフィルタリング下');
    process.exitCode = failed.length ? 1 : 0;
};

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
