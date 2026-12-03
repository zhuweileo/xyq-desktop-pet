import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_BUCKET,
  DEFAULT_RELEASE_PAGE,
  FORBIDDEN_BUCKETS,
  PRODUCT_SLUG,
  RELEASE_INDEX_NAME,
  UPDATER_MANIFEST_NAME,
  assertBucket,
  assertPublishEnv,
  assertSafeObjectPath,
  buildReleaseIndex,
  buildUpdaterManifest,
  classifyArtifact,
  collectReleaseFiles,
  mergeUpdaterManifest,
  normalizeNotes,
  parseArgs,
  publicObjectUrl,
  readReleaseNotes,
  validateUpdaterReadBack,
  versionFromTauriConf,
} from './publish-release.mjs';

const VERSION = '5.1.8';
const BASE = 'https://ltwkbxlzrfpqiamwwzcx.supabase.co';

function makeTempDir(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'xyq-publish-release-'));
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(dir, relPath);
    if (relPath.endsWith('/')) {
      mkdirSync(fullPath, { recursive: true });
      writeFileSync(join(fullPath, 'Contents'), content);
    } else {
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content);
    }
  }
  return dir;
}

test('classifyArtifact handles Windows setup.exe, generic exe, optional macOS, and ignored files', () => {
  assert.deepEqual(classifyArtifact('KuroCat_5.1.8_x64-setup.exe', 'v5.1.8'), {
    platform: 'windows-x86_64',
    roles: ['installer', 'updater'],
    assetName: `${PRODUCT_SLUG}-5.1.8-x64-setup.exe`,
    objectPath: `5.1.8/${PRODUCT_SLUG}-5.1.8-x64-setup.exe`,
    aliasPath: `${PRODUCT_SLUG}-latest-x64-setup.exe`,
  });

  assert.deepEqual(classifyArtifact('xyq-desktop-pet-portable.exe', '5.1.8'), {
    platform: 'windows-x86_64',
    roles: ['installer', 'updater'],
    assetName: `${PRODUCT_SLUG}-5.1.8-x64-setup.exe`,
    objectPath: `5.1.8/${PRODUCT_SLUG}-5.1.8-x64-setup.exe`,
    aliasPath: `${PRODUCT_SLUG}-latest-x64-setup.exe`,
  });

  assert.deepEqual(classifyArtifact('KuroCat_5.1.8_universal.dmg', '5.1.8'), {
    platform: 'darwin-universal',
    roles: ['installer'],
    assetName: `${PRODUCT_SLUG}-5.1.8-macos-universal.dmg`,
    objectPath: `5.1.8/${PRODUCT_SLUG}-5.1.8-macos-universal.dmg`,
    aliasPath: `${PRODUCT_SLUG}-latest-macos-universal.dmg`,
  });

  assert.deepEqual(classifyArtifact('KuroCat.app.tar.gz', '5.1.8'), {
    platform: 'darwin-universal',
    roles: ['updater'],
    assetName: `${PRODUCT_SLUG}-5.1.8-macos-universal.app.tar.gz`,
    objectPath: `5.1.8/${PRODUCT_SLUG}-5.1.8-macos-universal.app.tar.gz`,
  });

  assert.equal(classifyArtifact('uninstall.exe', '5.1.8'), null);
  assert.equal(classifyArtifact('KuroCat_5.1.8_x64-setup.exe.sig', '5.1.8'), null);
  assert.equal(classifyArtifact('latest.json', '5.1.8'), null);
  assert.equal(classifyArtifact('KuroCat.pdb', '5.1.8'), null);
  assert.equal(classifyArtifact('KuroCat.app', '5.1.8'), null);
});

test('assertSafeObjectPath, assertBucket, and publicObjectUrl enforce isolation and path safety', () => {
  assert.throws(() => assertSafeObjectPath('/etc/passwd'));
  assert.throws(() => assertSafeObjectPath('5.1.8/../../x.exe'));
  assert.throws(() => assertSafeObjectPath('5.1.8\\x.exe'));
  assert.throws(() => assertSafeObjectPath('5.1.8/with space.exe'));
  assert.equal(assertSafeObjectPath('5.1.8/setup.exe'), '5.1.8/setup.exe');

  for (const forbidden of ['release', 'desktop-release', 'role-valuation-release']) {
    assert.ok(FORBIDDEN_BUCKETS.includes(forbidden));
    assert.throws(() => assertBucket(forbidden), /其他产品或项目/);
  }
  assert.throws(() => assertBucket('Bad_Bucket'));
  assert.equal(assertBucket(DEFAULT_BUCKET), DEFAULT_BUCKET);

  assert.equal(
    publicObjectUrl(`${BASE}/`, DEFAULT_BUCKET, UPDATER_MANIFEST_NAME),
    `${BASE}/storage/v1/object/public/${DEFAULT_BUCKET}/${UPDATER_MANIFEST_NAME}`,
  );
});

test('collectReleaseFiles scans nested directories, skips .app dirs, computes sha256/size, and detects duplicates', () => {
  const dir = makeTempDir({
    'nsis/KuroCat_5.1.8_x64-setup.exe': 'exe-payload',
    'nsis/uninstall.exe': 'ignore-me',
    'macos/KuroCat.app/': 'app-dir-ignored',
    'macos/KuroCat.app.tar.gz': 'tar-payload',
  });
  try {
    const files = collectReleaseFiles(dir, VERSION);
    assert.equal(files.length, 2);
    assert.equal(files[0].platform, 'windows-x86_64');
    assert.equal(files[0].assetName, `${PRODUCT_SLUG}-5.1.8-x64-setup.exe`);
    assert.equal(files[0].size, Buffer.byteLength('exe-payload'));
    assert.match(files[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(files[1].platform, 'darwin-universal');
    assert.equal(files[1].aliasPath, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const dupDir = makeTempDir({
    'a-setup.exe': 'one',
    'b-setup.exe': 'two',
  });
  try {
    assert.throws(() => collectReleaseFiles(dupDir, VERSION), /同一平台同一用途/);
  } finally {
    rmSync(dupDir, { recursive: true, force: true });
  }

  assert.throws(() => collectReleaseFiles('/definitely/missing/dir', VERSION), /未找到产物目录/);
});

test('normalizeNotes and readReleaseNotes parse markdown release notes cleanly', () => {
  assert.equal(
    normalizeNotes('# v5.1.8\n\n- 新增剑侠客角色\n* 新增骨精灵角色\n• 修复托盘菜单\n纯文本行\n   \n'),
    '- 新增剑侠客角色\n- 新增骨精灵角色\n- 修复托盘菜单\n- 纯文本行',
  );

  const root = makeTempDir({
    'release-notes/5.1.8.md': '# 5.1.8\n\n- 新增剑侠客与骨精灵\n',
    'release-notes/5.1.9.md': '# 5.1.9\n\n   \n',
  });
  try {
    assert.equal(readReleaseNotes('5.1.8', root), '- 新增剑侠客与骨精灵');
    assert.equal(readReleaseNotes('v5.1.8', root), '- 新增剑侠客与骨精灵');
    assert.equal(readReleaseNotes('5.1.9', root), null);
    assert.equal(readReleaseNotes('9.9.9', root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('buildUpdaterManifest, mergeUpdaterManifest, buildReleaseIndex, and validateUpdaterReadBack', () => {
  const dir = makeTempDir({
    'xyq-desktop-pet-5.1.8-x64-setup.exe': 'installer-bytes',
  });
  try {
    const files = collectReleaseFiles(dir, VERSION);
    const manifest = buildUpdaterManifest({
      version: VERSION,
      notes: '- 剑侠客上线',
      pubDate: '2026-12-03T08:00:00.000Z',
      files,
      baseUrl: BASE,
      bucket: DEFAULT_BUCKET,
    });
    assert.equal(manifest.tag_name, 'v5.1.8');
    assert.equal(manifest.html_url, `${DEFAULT_RELEASE_PAGE}/tag/v5.1.8`);
    assert.equal(manifest.body, '- 剑侠客上线');
    assert.equal(manifest.assets.length, 1);
    assert.equal(manifest.assets[0].name, `${PRODUCT_SLUG}-5.1.8-x64-setup.exe`);
    assert.equal(
      manifest.assets[0].browser_download_url,
      `${BASE}/storage/v1/object/public/${DEFAULT_BUCKET}/5.1.8/${PRODUCT_SLUG}-5.1.8-x64-setup.exe`,
    );
    assert.equal(manifest.assets[0].digest, `sha256:${files[0].sha256}`);

    validateUpdaterReadBack(manifest, {
      version: VERSION,
      files,
      baseUrl: BASE,
      bucket: DEFAULT_BUCKET,
    });

    assert.throws(
      () => validateUpdaterReadBack({ ...manifest, tag_name: 'v5.1.7' }, { version: VERSION, files, baseUrl: BASE, bucket: DEFAULT_BUCKET }),
      /tag_name/,
    );
    assert.throws(
      () => validateUpdaterReadBack({ ...manifest, assets: [] }, { version: VERSION, files, baseUrl: BASE, bucket: DEFAULT_BUCKET }),
      /缺少资产/,
    );
    assert.throws(
      () =>
        validateUpdaterReadBack(
          {
            ...manifest,
            assets: [{ ...manifest.assets[0], digest: 'sha256:' + '0'.repeat(64) }],
          },
          { version: VERSION, files, baseUrl: BASE, bucket: DEFAULT_BUCKET },
        ),
      /SHA-256/,
    );
    assert.throws(
      () =>
        validateUpdaterReadBack(
          {
            ...manifest,
            assets: [{ ...manifest.assets[0], browser_download_url: 'https://example.com/other.exe' }],
          },
          { version: VERSION, files, baseUrl: BASE, bucket: DEFAULT_BUCKET },
        ),
      /下载地址/,
    );

    const mergedSameTag = mergeUpdaterManifest(
      {
        tag_name: 'v5.1.8',
        assets: [
          { name: `${PRODUCT_SLUG}-5.1.8-macos-universal.app.tar.gz`, browser_download_url: 'https://example.com/mac.tar.gz', size: 10, digest: 'sha256:abc' },
          { name: `${PRODUCT_SLUG}-5.1.8-x64-setup.exe`, browser_download_url: 'https://example.com/old.exe', size: 1, digest: 'sha256:old' },
        ],
      },
      manifest,
    );
    assert.equal(mergedSameTag.assets.length, 2);
    assert.equal(mergedSameTag.assets[0].name, `${PRODUCT_SLUG}-5.1.8-macos-universal.app.tar.gz`);
    assert.equal(mergedSameTag.assets[1].browser_download_url, manifest.assets[0].browser_download_url);

    const replacedDifferentTag = mergeUpdaterManifest(
      {
        tag_name: 'v5.1.7',
        assets: [{ name: `${PRODUCT_SLUG}-5.1.7-macos-universal.app.tar.gz`, browser_download_url: 'https://example.com/old.tar.gz', size: 10, digest: 'sha256:old' }],
      },
      manifest,
    );
    assert.equal(replacedDifferentTag.assets.length, 1);

    const index = buildReleaseIndex({
      version: VERSION,
      notes: '- 剑侠客上线',
      publishedAt: '2026-12-03T08:00:00.000Z',
      commit: 'abc1234',
      files,
      baseUrl: BASE,
      bucket: DEFAULT_BUCKET,
    });
    assert.equal(index.product, PRODUCT_SLUG);
    assert.equal(index.version, VERSION);
    assert.equal(index.commit, 'abc1234');
    assert.equal(
      index.files[0].aliasUrl,
      `${BASE}/storage/v1/object/public/${DEFAULT_BUCKET}/${PRODUCT_SLUG}-latest-x64-setup.exe`,
    );
    assert.equal(RELEASE_INDEX_NAME, 'release.json');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgs, assertPublishEnv, and versionFromTauriConf validate CLI options and configs', () => {
  const parsed = parseArgs([
    '--dir',
    './out',
    '--bucket',
    'custom-bucket',
    '--version',
    'v5.2.0',
    '--notes',
    'hello',
    '--base-url',
    `${BASE}/`,
    '--release-url',
    `${DEFAULT_RELEASE_PAGE}/tag/v5.2.0`,
    '--dry-run',
    '--allow-partial',
  ]);
  assert.equal(parsed.bucket, 'custom-bucket');
  assert.equal(parsed.version, '5.2.0');
  assert.equal(parsed.notes, 'hello');
  assert.equal(parsed.baseUrl, BASE);
  assert.equal(parsed.releaseUrl, `${DEFAULT_RELEASE_PAGE}/tag/v5.2.0`);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.allowPartial, true);

  assert.throws(() => parseArgs(['--unknown']), /未知参数/);
  assert.throws(() => parseArgs(['--version']), /需要一个值/);

  assert.deepEqual(assertPublishEnv({ SUPABASE_URL: `${BASE}/`, SUPABASE_SERVICE_ROLE_KEY: 'secret' }), {
    supabaseUrl: BASE,
    serviceRoleKey: 'secret',
  });
  assert.throws(() => assertPublishEnv({ SUPABASE_SERVICE_ROLE_KEY: 'secret' }), /SUPABASE_URL/);
  assert.throws(() => assertPublishEnv({ SUPABASE_URL: 'ftp://bad', SUPABASE_SERVICE_ROLE_KEY: 'secret' }), /http\(s\)/);
  assert.throws(() => assertPublishEnv({ SUPABASE_URL: BASE }), /SUPABASE_SERVICE_ROLE_KEY/);

  const confDir = makeTempDir({
    'tauri.conf.json': JSON.stringify({ version: '5.1.8' }),
  });
  try {
    assert.equal(versionFromTauriConf(join(confDir, 'tauri.conf.json')), '5.1.8');
  } finally {
    rmSync(confDir, { recursive: true, force: true });
  }
});
