# Contributing

Thanks for contributing to Material Icon Theme for Orca.

## Local Setup

```sh
npm ci
npm run build:check
npm test
npm run validate
```

## What to Edit

- **Mapping priority or custom PKM extensions** — `scripts/priority.json`
- **Build & SVG sanitization pipeline** — `scripts/build-icons.mjs`
- **Plugin manifest** — `orca-plugin.json`
- **Design documentation** — `docs/designs/orca-material-icon-theme.md`

Do **not** edit generated files under `icons/` or `COVERAGE.md` by hand. Run `npm run build` and commit the regenerated output together with your source changes.

## Updating Upstream `material-icon-theme`

1. Verify the target stable release on npm and GitHub:

   ```sh
   UPSTREAM_VERSION="x.y.z"
   npm view "material-icon-theme@$UPSTREAM_VERSION" version gitHead dist --registry=https://registry.npmjs.org --json
   gh api "repos/material-extensions/vscode-material-icon-theme/releases/tags/v$UPSTREAM_VERSION" \
     --jq '{tag_name,draft,prerelease,published_at}'
   git ls-remote https://github.com/material-extensions/vscode-material-icon-theme.git \
     "refs/tags/v$UPSTREAM_VERSION" "refs/tags/v$UPSTREAM_VERSION^{}"
   ```

2. Confirm `draft` and `prerelease` are `false`, `published_at` is non-empty, and npm `gitHead` matches the upstream tag commit.

3. Pin the exact version, regenerate icons, and verify:

   ```sh
   npm install --save-dev --save-exact "material-icon-theme@$UPSTREAM_VERSION" --registry=https://registry.npmjs.org
   npm run build
   npm run build:check
   npm test
   npm run validate
   ```

## Releases

Orca expects Git release tags in `vX.Y.Z` format (matching `version` in `package.json` and `orca-plugin.json`).

1. Keep `package.json` and `orca-plugin.json` `version` identical on the target commit.
2. Push tag `vX.Y.Z`. `.github/workflows/release.yml` runs `scripts/verify-release.mjs` to attest upstream provenance, verifies `npm run build:check` and `npm test`, and creates the GitHub Release.
3. To print an Orca community catalog entry for the committed `HEAD`:

   ```sh
   orca plugin release-entry . --json
   ```
