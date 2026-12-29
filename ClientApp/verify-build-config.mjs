import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const clientRoot = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(clientRoot, 'node_modules/@angular/cli/bin/ng.js');
const versionScript = resolve(clientRoot, 'scripts/write-version.mjs');
const outputRoot = mkdtempSync(join(tmpdir(), 'mycollections-build-config-'));
const localUrl = 'http://127.0.0.1:54321';
const localKey = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const productionUrl = 'https://iycthwrskqadbqgzyzgv.supabase.co';
const productionKey = 'sb_publishable_Nkz40RKOySYDxSqQ6XD3tQ_mfXSF2Tc';
const localSignInCopy = 'local test account instead of Google';

function collectBrowserAssets(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return collectBrowserAssets(path);
        return /\.(?:css|html|js|json|map|webmanifest)$/i.test(entry.name) ? [path] : [];
    });
}

function findEmittedFile(directory, fileName) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            const nested = findEmittedFile(path, fileName);
            if (nested) return nested;
        } else if (entry.name === fileName) {
            return path;
        }
    }
    return undefined;
}

function parseTagAttributes(tag) {
    return Object.fromEntries(
        [...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    );
}

const requiredHeadMetas = [
    ['viewport', 'width=device-width, initial-scale=1, viewport-fit=cover'],
    ['theme-color', '#f4f0e6'],
    ['mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-title', 'MyCollections'],
    ['apple-mobile-web-app-status-bar-style', 'default'],
];

function verifyInstalledIosHead(outputPath, configuration) {
    const indexPath = findEmittedFile(outputPath, 'index.html');
    assert.ok(indexPath, `${configuration} build emitted no index.html`);
    const html = readFileSync(indexPath, 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';

    assert.ok(
        /<title>\s*MyCollections\s*<\/title>/i.test(head),
        `${configuration} index.html title is not MyCollections`,
    );

    const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => parseTagAttributes(tag));
    for (const [name, content] of requiredHeadMetas) {
        assert.ok(
            metas.some((meta) => meta.name === name && meta.content === content),
            `${configuration} index.html is missing <meta name="${name}" content="${content}">`,
        );
    }

    const links = [...head.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => parseTagAttributes(tag));
    assert.ok(
        links.some((link) => link.rel === 'apple-touch-icon' && link.sizes === '180x180' && link.href?.endsWith('icons/icon-180x180.png')),
        `${configuration} index.html is missing the 180x180 apple-touch-icon link`,
    );
    assert.ok(findEmittedFile(outputPath, 'icon-180x180.png'), `${configuration} build did not emit icons/icon-180x180.png`);

    const manifestPath = findEmittedFile(outputPath, 'manifest.webmanifest');
    assert.ok(manifestPath, `${configuration} build emitted no manifest.webmanifest`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.ok(manifest.name?.includes('MyCollections'), `${configuration} manifest name is not MyCollections`);
    assert.ok(manifest.short_name?.includes('MyCollections'), `${configuration} manifest short_name is not MyCollections`);
    const manifestIcons = manifest.icons ?? [];
    assert.ok(
        manifestIcons.some((icon) => icon.sizes === '180x180' && icon.src?.endsWith('icons/icon-180x180.png')),
        `${configuration} manifest.webmanifest is missing the 180x180 icon`,
    );
    for (const icon of manifestIcons) {
        const fileName = icon.src?.split('/').pop();
        assert.ok(fileName && findEmittedFile(outputPath, fileName), `${configuration} manifest icon ${icon.src} was not emitted`);
    }

    console.log(`Verified ${configuration} installed-iOS head, viewport, and manifest icons.`);
}

function verifyProductionPwa(outputPath) {
    const indexPath = findEmittedFile(outputPath, 'index.html');
    assert.ok(indexPath, 'production build emitted no index.html');
    const html = readFileSync(indexPath, 'utf8');
    assert.ok(
        html.includes('<base href="/MyCollections/">'),
        'production index.html is missing <base href="/MyCollections/">',
    );

    const workerPath = findEmittedFile(outputPath, 'ngsw-worker.js');
    assert.ok(workerPath, 'production build emitted no ngsw-worker.js');
    const manifestPath = findEmittedFile(outputPath, 'ngsw.json');
    assert.ok(manifestPath, 'production build emitted no ngsw.json');
    const serviceWorkerManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const prefetchGroup = (serviceWorkerManifest.assetGroups ?? [])
        .find((group) => group.installMode === 'prefetch');
    assert.ok(prefetchGroup, 'production ngsw.json is missing a prefetch asset group');
    const prefetchUrls = prefetchGroup.urls ?? [];
    assert.ok(
        prefetchUrls.includes('/MyCollections/index.html'),
        'production prefetch group does not include /MyCollections/index.html',
    );
    assert.ok(
        prefetchUrls.includes('/MyCollections/version.json'),
        'production prefetch group does not include /MyCollections/version.json',
    );
    assert.ok(
        prefetchUrls.some((url) => String(url).endsWith('.js')),
        'production prefetch group does not include JavaScript bundles',
    );
    assert.ok(
        prefetchUrls.some((url) => String(url).endsWith('.css')),
        'production prefetch group does not include CSS bundles',
    );
    console.log('Verified production base href, service worker, and prefetch manifest.');
}

function verifyDevelopmentHasNoServiceWorker(outputPath) {
    assert.equal(
        findEmittedFile(outputPath, 'ngsw-worker.js'),
        undefined,
        'development build unexpectedly emitted ngsw-worker.js',
    );
    assert.equal(
        findEmittedFile(outputPath, 'ngsw.json'),
        undefined,
        'development build unexpectedly emitted ngsw.json',
    );
    console.log('Verified development build emits no service worker.');
}

function containsServiceRoleJwt(bundle) {
    const jwtPattern = /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g;
    return [...bundle.matchAll(jwtPattern)].some(([token]) => {
        const [, payload] = token.split('.');
        try {
            return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role === 'service_role';
        } catch {
            return false;
        }
    });
}

function verifyVersionStamp(outputPath, configuration) {
    const versionPath = findEmittedFile(outputPath, 'version.json');
    assert.ok(versionPath, `${configuration} build emitted no version.json`);
    const versionInfo = JSON.parse(readFileSync(versionPath, 'utf8'));
    const packageVersion = JSON.parse(readFileSync(join(clientRoot, 'package.json'), 'utf8')).version;
    assert.deepEqual(
        versionInfo,
        { version: packageVersion },
        `${configuration} version.json does not match the package.json version`,
    );
}

function verifyBuild(configuration, expectedValues, excludedValues) {
    const outputPath = join(outputRoot, configuration);
    const result = spawnSync(process.execPath, [
        cliPath,
        'build',
        '--configuration',
        configuration,
        '--output-path',
        outputPath,
    ], { cwd: clientRoot, stdio: 'inherit' });

    if (result.error) throw result.error;
    assert.equal(result.status, 0, `Angular ${configuration} build failed`);

    const assets = collectBrowserAssets(outputPath);
    assert.ok(assets.length > 0, `Angular ${configuration} build emitted no browser assets`);
    verifyVersionStamp(outputPath, configuration);
    const bundle = assets.map((asset) => readFileSync(asset, 'utf8')).join('\n');
    for (const value of expectedValues) {
        assert.ok(bundle.includes(value), `${configuration} bundle is missing ${value}`);
    }
    for (const value of excludedValues) {
        assert.ok(!bundle.includes(value), `${configuration} bundle unexpectedly includes ${value}`);
    }
    const containsSecretKey = /sb_secret_[A-Za-z0-9_-]+/.test(bundle);
    assert.ok(!containsSecretKey && !containsServiceRoleJwt(bundle), `${configuration} bundle contains an administrative Supabase credential`);

    verifyInstalledIosHead(outputPath, configuration);
    if (configuration === 'production') {
        verifyProductionPwa(outputPath);
    } else {
        verifyDevelopmentHasNoServiceWorker(outputPath);
    }
    console.log(`Verified ${configuration} browser assets and auth configuration.`);
}

const versionResult = spawnSync(process.execPath, [versionScript], { cwd: clientRoot, stdio: 'inherit' });
if (versionResult.error) throw versionResult.error;
assert.equal(versionResult.status, 0, 'version stamp generation failed');

try {
    verifyBuild(
        'development',
        [localUrl, localKey, 'current-password', localSignInCopy],
        [productionUrl, productionKey],
    );
    verifyBuild(
        'production',
        [productionUrl, productionKey, 'Continue with Google'],
        [localUrl, localKey, 'current-password', localSignInCopy],
    );
} finally {
    rmSync(outputRoot, { recursive: true, force: true });
}
