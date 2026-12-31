<p align="center">
  <img src="logo.png" alt="Material Icon Theme logo" width="112" height="112" />
</p>

<h1 align="center">Material Icon Theme for Orca</h1>

<p align="center"><em>Material Design file and folder icons for Orca — single theme with automatic dark/light adaptation, zero permissions required</em></p>

<p align="center">
  <a href="https://github.com/GilbertzzzZZ/orca-material-icon-theme/releases"><img src="https://img.shields.io/badge/version-1.0.0-4CAF50?style=flat-square&labelColor=263238" alt="Version" /></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.246-1976D2?style=flat-square&labelColor=263238" alt="Orca >= 1.4.246" />
  <img src="https://img.shields.io/badge/execution-data%20only-43A047?style=flat-square&labelColor=263238" alt="Data only" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1976D2?style=flat-square&labelColor=263238" alt="MIT License" /></a>
</p>

<p align="center"><b>English</b> | <a href="README-zh.md">简体中文</a></p>

<p align="center">
  <img src="docs/_assets/cover.png" alt="Material Icon Theme for Orca showcasing paired open and closed folder icons alongside curated file icons" width="100%" />
</p>

---

## Screenshots

| Dark theme | Light theme |
| --- | --- |
| ![Dark theme workspace](docs/_assets/dark.png) | ![Light theme workspace](docs/_assets/light.png) |

![Complete gallery of all 348 bundled file and folder icons](docs/_assets/gallery.png)

## Features

- **512 curated mappings** (Orca's per-theme limit) backed by **348 unique SVGs**:
  - 3 generic slots (`file`, `folder`, `folder-open`)
  - 202 file extensions (including compound extensions such as `d.ts`, `test.ts`, `gitlab-ci.yml`, and PKM extensions `.canvas` & `.base`)
  - 115 exact file names (`package.json`, `tsconfig.json`, `Dockerfile`, `Makefile`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `CODEOWNERS`, `.env.local`, and more)
  - 96 **paired** folder icons (192 slots: every folder ships both collapsed and expanded SVGs so expanding never snaps back to a generic folder)
- **One theme entry with automatic dark/light adaptation**:
  - Registers a single **Material Icon Theme** option in Orca's **Icon theme** picker so switching UI modes requires no manual icon swap
  - Adapts monochrome icons with differing dark/light upstream fills (`vercel.svg`, `next.svg`, `deno.svg`, `cursor.svg`, `bashly-settings.svg`) to `fill="currentColor"`, rendered automatically via Orca's mask mode in dark ink on light UI and light ink on dark UI
- **Zero runtime code, zero approval prompts**: Pure declarative `execution: "data"` plugin with committed SVG assets sanitized strictly for Orca's renderer allowlist.
- **Reproducible upstream provenance**: Built deterministically from exact-pinned `material-icon-theme@5.38.1`.

## Install

Requires Orca `>= 1.4.246`.

Search **Material Icon Theme** in the Orca Plugin Marketplace, or install from the CLI:

```sh
orca plugin install GilbertzzzZZ/orca-material-icon-theme
```

Then open **Settings → Appearance → Icon theme** and choose **Material Icon Theme**.

### Try from a local checkout

```sh
git clone https://github.com/GilbertzzzZZ/orca-material-icon-theme.git
cd orca-material-icon-theme
orca plugin dev load .
```

To remove the temporary development folder:

```sh
orca plugin dev unload local.material-icon-theme
```

## How It Differs from VS Code / Obsidian

Orca icon themes are static, data-only packs with explicit safety and size caps:

- **512 mappings max per theme**: Common folders, extensions, and config file names are prioritized in [`scripts/priority.json`](scripts/priority.json), then remaining budget fills distinct upstream icons round-robin. See [`COVERAGE.md`](COVERAGE.md) for every omitted Orca-compatible upstream mapping.
- **Strict folder pairing**: Because Orca resolves expanded folders via `folderNamesExpanded ?? icons['folder-open'] ?? folderNames`, every mapped folder allocates 2 slots (closed + expanded).
- **No directory-scoped file names or root-folder slots**: Orca forbids `/` and `\` in `fileNames` and has no `rootFolderNames` field.
- **No runtime settings or custom rule UI**: Data-only plugins run no code; customize mappings by editing `scripts/priority.json` and rebuilding.
- **Pre-sanitized SVGs**: `<use>` elements and gradient `xlink:href` references are flattened at build time, non-allowlisted metadata attributes are stripped, and every SVG includes `xmlns` and a valid numeric `viewBox`.

Full architecture notes live in [`docs/designs/orca-material-icon-theme.md`](docs/designs/orca-material-icon-theme.md).

## Development

```sh
npm ci
npm run build         # regenerate icons/ and COVERAGE.md
npm run build:check   # fail if committed artifacts drift
npm test              # schema, SVG safety, pairing, coverage, determinism & release tests
npm run validate      # run orca plugin validate . --json
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for upstream updates, validation, and release steps.

## Credits & License

- Plugin repository: [MIT License](LICENSE).
- Bundled icon artwork (`icons/files/*.svg`, `icons/folders/*.svg`): generated from [`material-icon-theme`](https://www.npmjs.com/package/material-icon-theme) (MIT License) — see [`NOTICE`](NOTICE).
- Plugin logo (`logo.svg`, `logo.png`): Material Icon Theme logo by Philipp Kief / Material Extensions, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — see [`NOTICE`](NOTICE).
