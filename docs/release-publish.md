# 安装包发布到 Supabase Storage

目标：通过 GitHub Actions 在打 `v*` 标签或手动触发 `workflow_dispatch` 时构建 Windows x64 (NSIS) 安装包，并自动上传到独立的 Supabase Storage 公开桶，提供长期固定下载地址与客户端应用内更新源。

## Supabase 项目与桶隔离

| 项目 | ref | 桶名 | 用途 |
| --- | --- | --- | --- |
| **CbgValuation** | `ltwkbxlzrfpqiamwwzcx` | `xyq-desktop-pet-release`（**本项目专用**） | 存放 `xyq-desktop-pet` 安装包与更新清单 |
| CbgValuation | `ltwkbxlzrfpqiamwwzcx` | `role-valuation-release` | `cbg-role-valuation` 专用，**绝不触碰** |
| CbgAuth | `fevamscjnemmcwvurevx` | `release` / `desktop-release` | `cbg-plugin` 专用，**绝不触碰** |

发布脚本 [scripts/publish-release.mjs](../scripts/publish-release.mjs) 内置了 `FORBIDDEN_BUCKETS` 守卫（禁止写入 `release`、`desktop-release`、`role-valuation-release`），防止误覆盖其他产品的存储桶。

## GitHub Actions 凭据配置

在仓库 `Settings → Secrets and variables → Actions` 配置：

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Secret | `SUPABASE_URL` | `https://ltwkbxlzrfpqiamwwzcx.supabase.co` |
| Secret | `SUPABASE_SERVICE_ROLE_KEY` | Supabase 控制台 → `CbgValuation` → Project Settings → API → `service_role` 密钥 |
| Variable（可选） | `SUPABASE_BUCKET` | 覆盖默认桶名（默认 `xyq-desktop-pet-release`，一般不用填） |

`SUPABASE_SERVICE_ROLE_KEY` 仅注入 `publish` job，构建 job 无法读取，也不会进入构建产物或 Git 仓库。未配置该 Secret 时，`publish` job 会跳过上传且不影响构建状态。

## 公开下载地址与桶内对象布局

### 固定访问地址

- **Windows x64 最新版直链（稳定名）**：
  `https://ltwkbxlzrfpqiamwwzcx.supabase.co/storage/v1/object/public/xyq-desktop-pet-release/xyq-desktop-pet-latest-x64-setup.exe`
- **客户端更新清单（[src-tauri/src/updater.rs](../src-tauri/src/updater.rs) 读取）**：
  `https://ltwkbxlzrfpqiamwwzcx.supabase.co/storage/v1/object/public/xyq-desktop-pet-release/latest.json`
- **人工阅读发布索引**：
  `https://ltwkbxlzrfpqiamwwzcx.supabase.co/storage/v1/object/public/xyq-desktop-pet-release/release.json`

### 桶内目录结构

```text
xyq-desktop-pet-release/
├── latest.json                              # 兼容 updater.rs 的清单（tag_name/body/assets/digest）
├── release.json                             # 发布索引（版本、commit、大小、sha256）
├── xyq-desktop-pet-latest-x64-setup.exe     # 稳定名别名（每次发版覆盖）
└── 5.1.8/                                   # 版本化对象（不可变）
    └── xyq-desktop-pet-5.1.8-x64-setup.exe
```

## 缓存策略与中转说明

- **Cache-Control**：
  - Supabase 会在传入的 `Cache-Control` 前自动拼接 `public, `。
  - 版本化对象（`<version>/*`）使用 `max-age=31536000, immutable`。
  - 稳定名别名与清单（`xyq-desktop-pet-latest-*`、`latest.json`、`release.json`）使用 `max-age=0, must-revalidate`（**不要使用裸数字 `'0'`**，否则拼接为非法的 `public, 0` 会导致 CDN 回退默认缓存）。
  - 每次上传完成后，脚本会携带 cache-buster 参数从公开地址读回校验 `latest.json` 字段与每个稳定别名的 SHA-256。
- **CI 产物中转**：
  - 为避免占用 GitHub 账号级 500MB Actions Artifact 配额，[.github/workflows/release.yml](../.github/workflows/release.yml) 使用临时 Release（`ci-staging-<run_id>-windows`）中转安装包，并在 `publish` job 结束时通过 `if: always()` 自动清理。

## 发版流程

1. （可选）新增 `release-notes/<version>.md`（每条改动一行，发布脚本会优先读取它作为更新说明；缺失时回退到 `--notes` 或最近提交标题）。
2. 同步升级三处版本号：
   - [package.json](../package.json)
   - [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json)
   - [src-tauri/Cargo.toml](../src-tauri/Cargo.toml)
3. 提交改动并推送到 `main`，然后推送版本标签触发正式构建与发布（或在 GitHub Actions 手动运行 `workflow_dispatch`）：

```bash
git tag v5.1.9
git push origin v5.1.9
```

## 本地演练、手动发布与测试

```bash
# 运行发布脚本单元测试
npm run test:release

# 本地干跑演练（不写远端，仅打印将生成的 latest.json 与 release.json）
node scripts/publish-release.mjs --dir release-artifacts --version 5.1.8 --dry-run \
  --base-url https://ltwkbxlzrfpqiamwwzcx.supabase.co

# 手动发布（凭据仅通过环境变量传入）
SUPABASE_URL=https://ltwkbxlzrfpqiamwwzcx.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=... \
npm run release:publish -- --dir release-artifacts --version 5.1.8
```
