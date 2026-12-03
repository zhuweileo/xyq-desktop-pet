#!/usr/bin/env node
/**
 * Publish built desktop release installers to Supabase Storage (`xyq-desktop-pet-release`)
 * for direct user download and in-app updates via `src-tauri/src/updater.rs`.
 *
 * Usage:
 *   node scripts/publish-release.mjs --dir <artifacts-dir> [--version 5.1.8]
 *                                    [--notes "Release notes"] [--bucket <bucket>]
 *                                    [--base-url <url>] [--release-url <url>]
 *                                    [--dry-run] [--allow-partial]
 *
 * Environment variables (only used during publish, never bundled or committed):
 *   SUPABASE_URL               e.g. https://<ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY  writable service role key
 *   SUPABASE_BUCKET            optional, defaults to xyq-desktop-pet-release
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Fixed ASCII product slug used for Storage object paths and stable alias URLs. */
export const PRODUCT_SLUG = 'xyq-desktop-pet';

/** Dedicated bucket inside CbgValuation project; isolated from other apps/buckets. */
export const DEFAULT_BUCKET = 'xyq-desktop-pet-release';

/** Guardrail against writing into other products' buckets. */
export const FORBIDDEN_BUCKETS = ['release', 'desktop-release', 'role-valuation-release'];

/** Updater manifest consumed by src-tauri/src/updater.rs (GhRelease-compatible schema). */
export const UPDATER_MANIFEST_NAME = 'latest.json';

/** Human-readable release index with commit, sizes, and SHA-256 checksums. */
export const RELEASE_INDEX_NAME = 'release.json';

/** Versioned objects are immutable; aliases and manifests must always revalidate. */
export const IMMUTABLE_CACHE_CONTROL = 'max-age=31536000, immutable';
export const MUTABLE_CACHE_CONTROL = 'max-age=0, must-revalidate';

export const RELEASE_NOTES_DIR = 'release-notes';
export const DEFAULT_RELEASE_PAGE = 'https://github.com/zhuweileo/xyq-desktop-pet/releases';

/** Required platforms for a complete release unless `--allow-partial` is passed. */
export const PLATFORMS = ['windows-x86_64'];

const PLATFORM_ORDER = ['windows-x86_64', 'darwin-universal'];

function stripLeadingV(raw) {
  return String(raw ?? '').trim().replace(/^[vV]/, '');
}

/** Parse CLI arguments. */
export function parseArgs(argv) {
  const args = {
    dir: resolve('release-artifacts'),
    bucket: process.env.SUPABASE_BUCKET?.trim() || DEFAULT_BUCKET,
    version: '',
    notes: '',
    baseUrl: null,
    releaseUrl: null,
    dryRun: false,
    allowPartial: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case '--dir':
        args.dir = resolve(takeValue(argv, ++i, token));
        break;
      case '--bucket':
        args.bucket = takeValue(argv, ++i, token);
        break;
      case '--version':
        args.version = stripLeadingV(takeValue(argv, ++i, token));
        break;
      case '--notes':
        args.notes = takeValue(argv, ++i, token);
        break;
      case '--base-url':
        args.baseUrl = takeValue(argv, ++i, token).replace(/\/+$/, '');
        break;
      case '--release-url':
        args.releaseUrl = takeValue(argv, ++i, token).trim();
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--allow-partial':
        args.allowPartial = true;
        break;
      default:
        throw new Error(`未知参数：${token}`);
    }
  }
  return args;
}

function takeValue(argv, index, flag) {
  const value = argv[index];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} 需要一个值`);
  }
  return value;
}

/** Normalize release notes markdown into clean `- item` lines. */
export function normalizeNotes(raw) {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => (/^[-*•·]\s+/.test(line) ? `- ${line.replace(/^[-*•·]\s+/, '')}` : `- ${line}`))
    .join('\n');
}

/** Read `release-notes/<version>.md` if present and non-empty; otherwise return null. */
export function readReleaseNotes(version, root = resolve('.')) {
  const cleanVer = stripLeadingV(version);
  if (!cleanVer) return null;
  const file = resolve(root, RELEASE_NOTES_DIR, `${cleanVer}.md`);
  if (!existsSync(file)) return null;
  const notes = normalizeNotes(readFileSync(file, 'utf-8'));
  return notes === '' ? null : notes;
}

/** Reject unsafe Storage object paths (leading slash, traversal, backslash, or whitespace). */
export function assertSafeObjectPath(objectPath) {
  if (!objectPath || objectPath.startsWith('/') || objectPath.includes('..') || objectPath.includes('\\')) {
    throw new Error(`非法对象路径：${objectPath}`);
  }
  if (/\s/.test(objectPath)) {
    throw new Error(`对象路径不得含空白：${objectPath}`);
  }
  return objectPath;
}

/** Enforce bucket naming rules and guard against writing to other products' buckets. */
export function assertBucket(bucket) {
  if (FORBIDDEN_BUCKETS.includes(bucket)) {
    throw new Error(`拒绝写入桶 ${bucket}：该桶属于其他产品或项目`);
  }
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)) {
    throw new Error(`桶名不合法：${bucket}`);
  }
  return bucket;
}

/** Build public Supabase Storage object URL. */
export function publicObjectUrl(baseUrl, bucket, objectPath) {
  return `${baseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${assertBucket(bucket)}/${assertSafeObjectPath(objectPath)}`;
}

/**
 * Classify a local build artifact into target platform, roles, asset name, and Storage paths.
 * Returns null for non-release files (`.sig`, `uninstall.exe`, `.json`, `.pdb`, etc.).
 */
export function classifyArtifact(fileName, version) {
  const cleanVer = stripLeadingV(version);
  if (!cleanVer) {
    throw new Error('版本号不能为空');
  }
  const lower = String(fileName ?? '').toLowerCase();
  if (!lower || lower.endsWith('.sig') || lower.endsWith('.json') || lower.endsWith('.pdb') || lower.endsWith('.app')) {
    return null;
  }

  if (lower.endsWith('-setup.exe') || (lower.endsWith('.exe') && !lower.includes('uninstall'))) {
    const assetName = `${PRODUCT_SLUG}-${cleanVer}-x64-setup.exe`;
    return {
      platform: 'windows-x86_64',
      roles: ['installer', 'updater'],
      assetName,
      objectPath: `${cleanVer}/${assetName}`,
      aliasPath: `${PRODUCT_SLUG}-latest-x64-setup.exe`,
    };
  }

  if (lower.endsWith('.dmg')) {
    const assetName = `${PRODUCT_SLUG}-${cleanVer}-macos-universal.dmg`;
    return {
      platform: 'darwin-universal',
      roles: ['installer'],
      assetName,
      objectPath: `${cleanVer}/${assetName}`,
      aliasPath: `${PRODUCT_SLUG}-latest-macos-universal.dmg`,
    };
  }

  if (lower.endsWith('.app.tar.gz')) {
    const assetName = `${PRODUCT_SLUG}-${cleanVer}-macos-universal.app.tar.gz`;
    return {
      platform: 'darwin-universal',
      roles: ['updater'],
      assetName,
      objectPath: `${cleanVer}/${assetName}`,
    };
  }

  return null;
}

/** Recursively collect release files from `dir`, compute SHA-256 and size, and sort deterministically. */
export function collectReleaseFiles(dir, version) {
  if (!existsSync(dir)) {
    throw new Error(`未找到产物目录：${dir}`);
  }
  const files = [];
  const seen = new Set();

  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = resolve(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase().endsWith('.app')) continue;
        walk(fullPath);
        continue;
      }
      const classified = classifyArtifact(entry.name, version);
      if (!classified) continue;

      const key = `${classified.platform}:${classified.roles.join('+')}`;
      if (seen.has(key)) {
        throw new Error(`同一平台同一用途出现多个产物（${key}）：${entry.name}`);
      }
      seen.add(key);

      const content = readFileSync(fullPath);
      files.push({
        platform: classified.platform,
        roles: classified.roles,
        sourcePath: fullPath,
        sourceName: entry.name,
        assetName: classified.assetName,
        size: statSync(fullPath).size,
        sha256: createHash('sha256').update(content).digest('hex'),
        objectPath: assertSafeObjectPath(classified.objectPath),
        ...(classified.aliasPath ? { aliasPath: assertSafeObjectPath(classified.aliasPath) } : {}),
      });
    }
  };

  walk(resolve(dir));
  const rank = (file) => (file.roles.includes('installer') ? 0 : 1);
  return files.sort((a, b) => {
    const byPlatform = PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform);
    return byPlatform !== 0 ? byPlatform : rank(a) - rank(b);
  });
}

/** Build `latest.json` matching `GhRelease` / `GhAsset` in `src-tauri/src/updater.rs`. */
export function buildUpdaterManifest({ version, notes, pubDate, files, baseUrl, bucket, releaseUrl }) {
  const cleanVer = stripLeadingV(version);
  const tagName = `v${cleanVer}`;
  return {
    tag_name: tagName,
    html_url: releaseUrl?.trim() || `${DEFAULT_RELEASE_PAGE}/tag/${tagName}`,
    body: notes,
    published_at: pubDate,
    assets: files.map((file) => ({
      name: file.assetName,
      browser_download_url: publicObjectUrl(baseUrl, bucket, file.objectPath),
      size: file.size,
      digest: `sha256:${file.sha256}`,
    })),
  };
}

/**
 * Merge remote `latest.json` assets when publishing a partial platform update of the same version.
 * Replaces entirely if remote tag differs or payload is malformed.
 */
export function mergeUpdaterManifest(existing, incoming) {
  if (
    !existing ||
    typeof existing !== 'object' ||
    existing.tag_name !== incoming.tag_name ||
    !Array.isArray(existing.assets)
  ) {
    return incoming;
  }
  const incomingNames = new Set(incoming.assets.map((asset) => asset.name));
  const preserved = existing.assets.filter(
    (asset) => asset && typeof asset.name === 'string' && !incomingNames.has(asset.name),
  );
  return {
    ...incoming,
    assets: [...preserved, ...incoming.assets],
  };
}

/** Build human-readable `release.json` index. */
export function buildReleaseIndex({ version, notes, publishedAt, commit, files, baseUrl, bucket }) {
  const cleanVer = stripLeadingV(version);
  return {
    product: PRODUCT_SLUG,
    version: cleanVer,
    publishedAt,
    commit,
    notes,
    files: files.map((file) => ({
      platform: file.platform,
      roles: file.roles,
      name: file.objectPath,
      assetName: file.assetName,
      url: publicObjectUrl(baseUrl, bucket, file.objectPath),
      ...(file.aliasPath ? { aliasUrl: publicObjectUrl(baseUrl, bucket, file.aliasPath) } : {}),
      size: file.size,
      sha256: file.sha256,
    })),
  };
}

/** Validate required publish environment variables. */
export function assertPublishEnv(env) {
  const supabaseUrl = (env.SUPABASE_URL ?? '').replace(/\/+$/, '');
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!supabaseUrl) throw new Error('缺少 SUPABASE_URL');
  if (!/^https?:\/\//.test(supabaseUrl)) throw new Error(`SUPABASE_URL 必须是 http(s) 地址：${supabaseUrl}`);
  if (!serviceRoleKey) throw new Error('缺少 SUPABASE_SERVICE_ROLE_KEY');
  return { supabaseUrl, serviceRoleKey };
}

/** Read version string from `src-tauri/tauri.conf.json`. */
export function versionFromTauriConf(confPath) {
  const raw = JSON.parse(readFileSync(confPath, 'utf-8'));
  if (typeof raw?.version !== 'string' || !raw.version.trim()) {
    throw new Error(`tauri.conf.json 里没有可用的 version：${confPath}`);
  }
  return stripLeadingV(raw.version);
}

/** Verify the public `latest.json` read-back matches expected tag, URLs, sizes, and SHA-256 digests. */
export function validateUpdaterReadBack(body, { version, files, baseUrl, bucket }) {
  const cleanVer = stripLeadingV(version);
  const expectedTag = `v${cleanVer}`;
  if (!body || typeof body !== 'object' || body.tag_name !== expectedTag) {
    throw new Error(`读回清单 tag_name 不符：期望 ${expectedTag}，实际 ${String(body?.tag_name)}`);
  }
  if (!Array.isArray(body.assets)) {
    throw new Error('读回清单缺少 assets 数组');
  }
  if (!files.length) {
    throw new Error('本地没有任何可校验的发布文件');
  }

  for (const file of files) {
    const entry = body.assets.find((asset) => asset?.name === file.assetName);
    if (!entry) {
      throw new Error(`读回清单缺少资产：${file.assetName}`);
    }
    const expectedUrl = publicObjectUrl(baseUrl, bucket, file.objectPath);
    if (entry.browser_download_url !== expectedUrl) {
      throw new Error(`读回清单 ${file.assetName} 下载地址不符：${entry.browser_download_url}`);
    }
    if (entry.size !== file.size) {
      throw new Error(`读回清单 ${file.assetName} 文件大小不符：期望 ${file.size}，实际 ${entry.size}`);
    }
    const expectedDigest = `sha256:${file.sha256}`;
    if (entry.digest !== expectedDigest) {
      throw new Error(`读回清单 ${file.assetName} SHA-256 摘要不一致`);
    }
  }
}

async function sha256OfUrl(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  return createHash('sha256').update(buffer).digest('hex');
}

async function retryFetch(label, attempts, run) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run(attempt);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        console.log(`     · ${label} 第 ${attempt} 次未通过（${error.message}），3 秒后重试`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = args.version || versionFromTauriConf(resolve('src-tauri/tauri.conf.json'));
  const notesFromFile = readReleaseNotes(version);
  const notes = notesFromFile ?? (args.notes.trim() || `${PRODUCT_SLUG} ${version}`);
  assertBucket(args.bucket);

  console.log(`→ 发布 ${PRODUCT_SLUG} v${version}${args.dryRun ? '（dry-run，不写入）' : ''}`);
  console.log(
    `  更新说明来源：${
      notesFromFile
        ? `${RELEASE_NOTES_DIR}/${version}.md`
        : args.notes.trim()
          ? '命令行 --notes'
          : '默认占位'
    }`,
  );

  const files = collectReleaseFiles(args.dir, version);
  if (!files.length) {
    throw new Error(`产物目录里没有可发布文件：${args.dir}`);
  }
  for (const file of files) {
    const kinds = [
      file.roles.includes('installer') ? '手动下载' : null,
      file.roles.includes('updater') ? '自动更新' : null,
    ]
      .filter(Boolean)
      .join(' + ');
    console.log(`   · ${file.platform}（${kinds}）: ${file.sourceName} → ${file.objectPath}`);
  }

  if (!args.allowPartial) {
    const missing = PLATFORMS.filter((platform) => !files.some((file) => file.platform === platform));
    if (missing.length) {
      throw new Error(`缺少平台产物：${missing.join(', ')}（单平台发布请显式传 --allow-partial）`);
    }
  }

  const baseUrl = args.baseUrl ?? (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '');
  const publishedAt = new Date().toISOString();
  const commit = process.env.GITHUB_SHA ?? null;
  if (args.dryRun && !baseUrl) {
    console.log('\ndry-run：未提供 SUPABASE_URL / --base-url，跳过清单与 URL 打印');
    return;
  }

  const manifest = buildUpdaterManifest({
    version,
    notes,
    pubDate: publishedAt,
    files,
    baseUrl,
    bucket: args.bucket,
    releaseUrl: args.releaseUrl,
  });
  const index = buildReleaseIndex({
    version,
    notes,
    publishedAt,
    commit,
    files,
    baseUrl,
    bucket: args.bucket,
  });

  if (args.dryRun) {
    console.log('\ndry-run：latest.json（updater.rs 更新清单）');
    console.log(JSON.stringify(manifest, null, 2));
    console.log('\ndry-run：release.json（发布索引）');
    console.log(JSON.stringify(index, null, 2));
    return;
  }

  const { supabaseUrl, serviceRoleKey } = assertPublishEnv(process.env);
  const resolvedBase = args.baseUrl ?? supabaseUrl;
  const headers = (extra = {}) => ({
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    ...extra,
  });

  console.log('  1) 准备桶（公开读，幂等）');
  const bucketResponse = await fetch(`${supabaseUrl}/storage/v1/bucket`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: args.bucket, name: args.bucket, public: true }),
  });
  if (!bucketResponse.ok) {
    const detail = await bucketResponse.text();
    if (bucketResponse.status !== 409 && !/already exists|duplicate/i.test(detail)) {
      throw new Error(`无法准备 ${args.bucket} 桶：HTTP ${bucketResponse.status} ${detail}`);
    }
    console.log('     · 桶已存在');
  } else {
    console.log(`     ✓ 已创建公开桶 ${args.bucket}`);
  }

  const upload = async (objectPath, body, contentType, cacheControl) => {
    const path = assertSafeObjectPath(objectPath);
    const response = await fetch(`${supabaseUrl}/storage/v1/object/${args.bucket}/${path}`, {
      method: 'PUT',
      headers: headers({ 'Content-Type': contentType, 'Cache-Control': cacheControl, 'x-upsert': 'true' }),
      body: new Uint8Array(body),
    });
    if (!response.ok) {
      throw new Error(`${path} 上传失败：HTTP ${response.status} ${await response.text()}`);
    }
    console.log(`     ✓ ${path}（${cacheControl}）`);
  };

  console.log('  2) 上传版本化对象（不可变）');
  for (const file of files) {
    await upload(file.objectPath, readFileSync(file.sourcePath), 'application/octet-stream', IMMUTABLE_CACHE_CONTROL);
  }

  console.log('  3) 上传稳定名别名（手动下载入口，可覆盖）');
  const aliased = files.filter((file) => file.aliasPath);
  if (!aliased.length) console.log('     · 本次没有需要稳定名的产物');
  for (const file of aliased) {
    await upload(file.aliasPath, readFileSync(file.sourcePath), 'application/octet-stream', MUTABLE_CACHE_CONTROL);
  }

  let manifestToWrite = manifest;
  if (args.allowPartial) {
    try {
      const remoteUrl = publicObjectUrl(resolvedBase, args.bucket, UPDATER_MANIFEST_NAME);
      const response = await fetch(`${remoteUrl}?v=${Date.now()}`, { cache: 'no-store' });
      if (response.ok) {
        manifestToWrite = mergeUpdaterManifest(await response.json(), manifest);
        console.log(`     · 更新清单已合并远端同版本资产（共 ${manifestToWrite.assets.length} 个）`);
      }
    } catch {
      console.log('     · 未读到远端清单，按本次资产写入');
    }
  }

  console.log('  4) 上传清单 latest.json 与 release.json');
  await upload(
    UPDATER_MANIFEST_NAME,
    Buffer.from(`${JSON.stringify(manifestToWrite, null, 2)}\n`, 'utf-8'),
    'application/json',
    MUTABLE_CACHE_CONTROL,
  );
  await upload(
    RELEASE_INDEX_NAME,
    Buffer.from(`${JSON.stringify(index, null, 2)}\n`, 'utf-8'),
    'application/json',
    MUTABLE_CACHE_CONTROL,
  );

  console.log('  5) 通过公开地址读回校验');
  const manifestUrl = publicObjectUrl(resolvedBase, args.bucket, UPDATER_MANIFEST_NAME);
  await retryFetch('清单读回', 6, async (attempt) => {
    const response = await fetch(`${manifestUrl}?v=${encodeURIComponent(version)}-${Date.now()}-${attempt}`, {
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    validateUpdaterReadBack(await response.json(), {
      version,
      files,
      baseUrl: resolvedBase,
      bucket: args.bucket,
    });
  });
  console.log('     ✓ 更新清单读回通过（版本、URL、大小与 SHA-256 一致）');

  for (const file of aliased) {
    const aliasUrl = publicObjectUrl(resolvedBase, args.bucket, file.aliasPath);
    await retryFetch(`别名 ${file.aliasPath} 读回`, 4, async (attempt) => {
      const digest = await sha256OfUrl(`${aliasUrl}?v=${Date.now()}-${attempt}`);
      if (digest !== file.sha256) {
        throw new Error(`内容与本地 ${file.sourceName} 不一致（sha256 ${digest.slice(0, 12)}…）`);
      }
    });
    console.log(`     ✓ ${file.aliasPath} 与本地逐字节相同`);
  }

  console.log(`\n发布完成：v${version}`);
  console.log(`  发布页面: ${manifestToWrite.html_url || DEFAULT_RELEASE_PAGE}`);
  console.log(`  更新清单: ${manifestUrl}`);
  console.log(`  发布索引: ${publicObjectUrl(resolvedBase, args.bucket, RELEASE_INDEX_NAME)}`);
  for (const file of aliased) {
    console.log(`  ${file.platform}: ${publicObjectUrl(resolvedBase, args.bucket, file.aliasPath)}`);
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`发布中止：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
