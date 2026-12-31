import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXTENSION_KEY_RE,
  MAX_MAPPINGS,
  MAX_THEME_JSON_BYTES,
  MAX_THEME_SVG_TOTAL_BYTES,
  MAX_UNIQUE_SVGS,
  adaptMonochromeSvg,
  isOrcaMonochromeSvg,
  sanitizeSvg,
  validateSvgXmlStructure,
} from '../scripts/build-icons.mjs';

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));

const ALLOWED_THEME_TOP_KEYS = new Set([
  'schemaVersion',
  'icons',
  'fileNames',
  'fileExtensions',
  'folderNames',
  'folderNamesExpanded',
]);

const ALLOWED_ICON_SLOTS = new Set(['file', 'folder', 'folder-open']);
const NAME_MAP_KEYS = ['fileNames', 'fileExtensions', 'folderNames', 'folderNamesExpanded'];
const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

function readUtf8NoBom(relPath) {
  const buf = readFileSync(join(rootDir, relPath));
  assert.ok(
    !(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf),
    `${relPath} must not contain a UTF-8 BOM`,
  );
  return buf.toString('utf8');
}

function readJson(relPath) {
  return JSON.parse(readUtf8NoBom(relPath));
}

function hasExactCasePath(baseDir, relPath) {
  const segments = relPath.split('/');
  let current = baseDir;
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return false;
    if (!existsSync(current)) return false;
    const entries = readdirSync(current);
    if (!entries.includes(segment)) return false;
    current = join(current, segment);
  }
  return statSync(current).isFile();
}

function listSvgFiles(baseDir, subdir) {
  const dir = join(baseDir, subdir);
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir).sort()) {
    const rel = `${subdir}/${entry}`;
    const st = statSync(join(baseDir, rel));
    if (st.isDirectory()) results.push(...listSvgFiles(baseDir, rel));
    else if (entry.endsWith('.svg')) results.push(rel);
  }
  return results;
}

function collectRefs(theme) {
  return [
    ...Object.values(theme.icons),
    ...NAME_MAP_KEYS.flatMap((key) => Object.values(theme[key])),
  ];
}

function assertValidOrcaSvg(svg, label) {
  validateSvgXmlStructure(svg, label);
}

const EXPECTED_MONOCHROME_SVGS = [
  'icons/files/bashly-settings.svg',
  'icons/files/cursor.svg',
  'icons/files/deno.svg',
  'icons/files/next.svg',
  'icons/files/vercel.svg',
];

const MAX_ICON_BYTES = 256 * 1024;
const MAX_COVER_BYTES = 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 1536 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_SIDE = 4096;

function assertStaticPng(relPath, { minWidth, minHeight, maxBytes, square = false }) {
  assert.ok(hasExactCasePath(rootDir, relPath), `image path missing or wrong case: ${relPath}`);
  const buf = readFileSync(join(rootDir, relPath));
  assert.ok(buf.length <= maxBytes, `${relPath} exceeds ${maxBytes} bytes (${buf.length})`);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${relPath} must be PNG`);
  // Reject animated PNG (APNG) by scanning chunk types for acTL.
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    assert.notEqual(chunkType, 'acTL', `${relPath} must be a static PNG (APNG acTL chunk forbidden)`);
    if (chunkType === 'IEND') break;
    offset += 12 + chunkLen;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (square) assert.equal(width, height, `${relPath} must be square (${width}x${height})`);
  assert.ok(width >= minWidth && height >= minHeight, `${relPath} too small (${width}x${height}, need >=${minWidth}x${minHeight})`);
  assert.ok(width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE, `${relPath} exceeds max side ${MAX_IMAGE_SIDE} (${width}x${height})`);
  return buf.length;
}

function parseOrcaVersion(range) {
  assert.match(range, /^>=\d+\.\d+\.\d+$/);
  return range.slice(2).split('.').map(Number);
}

test('orca-plugin.json conforms to Orca v2 data icon-theme contract', () => {
  const pkg = readJson('package.json');
  const manifest = readJson('orca-plugin.json');

  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.execution, 'data');
  assert.equal(manifest.id, 'material-icon-theme');
  assert.match(manifest.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(!manifest.id.startsWith('orca-'), 'orca- id prefix is reserved for official plugins');
  assert.equal(manifest.publisher, undefined, 'publisher must be omitted in manifestVersion 2');
  assert.equal(manifest.pluginApi, undefined, 'pluginApi is forbidden for data plugins');
  assert.equal(manifest.main, undefined, 'data plugins must not declare a worker entry');
  assert.equal(manifest.capabilities, undefined, 'data plugins must not declare capabilities');
  assert.match(manifest.version, SEMVER_RE);
  assert.equal(manifest.version, pkg.version, 'package.json and orca-plugin.json versions must match');

  const [major, minor, patch] = parseOrcaVersion(manifest.engines.orca);
  const versionTuple = major * 1_000_000 + minor * 1_000 + patch;
  assert.ok(versionTuple >= 1_004_246, 'engines.orca must be >=1.4.246 when publisher is omitted');

  let totalImageBytes = assertStaticPng(manifest.icon, {
    minWidth: 128,
    minHeight: 128,
    maxBytes: MAX_ICON_BYTES,
    square: true,
  });

  assert.ok(manifest.cover && typeof manifest.cover === 'object', 'manifest.cover must be defined');
  assert.ok(
    typeof manifest.cover.alt === 'string' && manifest.cover.alt.length >= 1 && manifest.cover.alt.length <= 160,
    'cover.alt must be 1-160 characters',
  );
  totalImageBytes += assertStaticPng(manifest.cover.path, {
    minWidth: 800,
    minHeight: 500,
    maxBytes: MAX_COVER_BYTES,
  });

  assert.ok(
    Array.isArray(manifest.screenshots) && manifest.screenshots.length >= 1 && manifest.screenshots.length <= 6,
    'manifest.screenshots must contain 1-6 entries',
  );
  for (const shot of manifest.screenshots) {
    assert.ok(
      typeof shot.alt === 'string' && shot.alt.length >= 1 && shot.alt.length <= 160,
      `${shot.path}: screenshot alt must be 1-160 characters`,
    );
    if (shot.caption !== undefined) {
      assert.ok(
        typeof shot.caption === 'string' && shot.caption.length >= 1 && shot.caption.length <= 120,
        `${shot.path}: screenshot caption must be 1-120 characters`,
      );
    }
    if (shot.theme !== undefined) {
      assert.ok(shot.theme === 'dark' || shot.theme === 'light', `${shot.path}: invalid screenshot theme "${shot.theme}"`);
    }
    totalImageBytes += assertStaticPng(shot.path, {
      minWidth: 1280,
      minHeight: 800,
      maxBytes: MAX_SCREENSHOT_BYTES,
    });
  }
  assert.ok(
    totalImageBytes <= MAX_TOTAL_IMAGE_BYTES,
    `combined plugin images exceed ${MAX_TOTAL_IMAGE_BYTES} bytes (${totalImageBytes})`,
  );

  const themes = manifest.contributes?.iconThemes;
  assert.ok(Array.isArray(themes) && themes.length === 1, 'must contribute exactly one icon theme');
  assert.equal(themes[0].id, 'material-icon-theme');
  assert.equal(themes[0].title, 'Material Icon Theme');
  assert.equal(themes[0].path, 'icons/theme.json');
  assert.ok(hasExactCasePath(rootDir, themes[0].path), `missing theme file: ${themes[0].path}`);
});

test('single theme JSON satisfies Orca schema, limits, pairing, and exact-case paths', () => {
  const manifest = readJson('orca-plugin.json');
  assert.equal(existsSync(join(rootDir, 'icons/theme-light.json')), false, 'theme-light.json must not exist');

  const allReferenced = new Set();
  const [entry] = manifest.contributes.iconThemes;
  const text = readUtf8NoBom(entry.path);
  const jsonBytes = Buffer.byteLength(text, 'utf8');
  assert.ok(jsonBytes <= MAX_THEME_JSON_BYTES, `${entry.path} exceeds 64 KiB (${jsonBytes})`);
  const theme = JSON.parse(text);

  for (const key of Object.keys(theme)) {
    assert.ok(ALLOWED_THEME_TOP_KEYS.has(key), `${entry.path}: unexpected top-level key "${key}"`);
  }
  assert.equal(theme.schemaVersion, 1);

  const iconKeys = Object.keys(theme.icons).sort();
  assert.deepEqual(iconKeys, [...ALLOWED_ICON_SLOTS].sort(), `${entry.path}: must define file, folder, and folder-open slots`);

  for (const mapName of NAME_MAP_KEYS) {
    const seenLower = new Set();
    for (const [key, svgPath] of Object.entries(theme[mapName])) {
      assert.equal(key, key.toLowerCase(), `${entry.path}: ${mapName}.${key} must be lowercase`);
      assert.ok(!seenLower.has(key), `${entry.path}: duplicate ${mapName}.${key}`);
      seenLower.add(key);

      if (mapName === 'fileExtensions') {
        assert.match(key, EXTENSION_KEY_RE, `${entry.path}: invalid extension key "${key}"`);
      } else {
        assert.ok(key.length >= 1 && key.length <= 128, `${entry.path}: bad key length "${key}"`);
        assert.ok(!/[\\/]/.test(key), `${entry.path}: path separator forbidden in "${key}"`);
        assert.ok([...key].every((ch) => ch.charCodeAt(0) > 31), `${entry.path}: control char in "${key}"`);
      }

      assert.ok(hasExactCasePath(rootDir, svgPath), `${entry.path}: missing or wrong-case SVG "${svgPath}"`);
      allReferenced.add(svgPath);
    }
  }

  for (const svgPath of Object.values(theme.icons)) {
    assert.ok(hasExactCasePath(rootDir, svgPath), `${entry.path}: missing or wrong-case slot SVG "${svgPath}"`);
    allReferenced.add(svgPath);
  }

  const closedKeys = Object.keys(theme.folderNames).sort();
  const openKeys = Object.keys(theme.folderNamesExpanded).sort();
  assert.deepEqual(closedKeys, openKeys, `${entry.path}: folderNames and folderNamesExpanded must be 100% paired`);
  assert.equal(closedKeys.length, 96, 'expected 96 paired folders');
  for (const folder of closedKeys) {
    assert.notEqual(
      theme.folderNames[folder],
      theme.folderNamesExpanded[folder],
      `${entry.path}: folder "${folder}" should have distinct closed and expanded icons`,
    );
  }

  const refs = collectRefs(theme);
  assert.equal(refs.length, MAX_MAPPINGS, `${entry.path}: expected ${MAX_MAPPINGS} mappings (${refs.length})`);
  const uniqueRefs = [...new Set(refs)];
  assert.equal(uniqueRefs.length, 348, `expected 348 unique SVGs, got ${uniqueRefs.length}`);
  assert.ok(uniqueRefs.length <= MAX_UNIQUE_SVGS, `${entry.path}: exceeds ${MAX_UNIQUE_SVGS} unique SVGs`);
  const totalSvgBytes = uniqueRefs.reduce(
    (sum, rel) => sum + readFileSync(join(rootDir, rel)).byteLength,
    0,
  );
  assert.ok(
    totalSvgBytes <= MAX_THEME_SVG_TOTAL_BYTES,
    `${entry.path}: SVGs exceed ${MAX_THEME_SVG_TOTAL_BYTES} bytes (${totalSvgBytes})`,
  );

  const diskSvgs = listSvgFiles(rootDir, 'icons');
  assert.equal(diskSvgs.length, 348, `expected 348 SVG files on disk, got ${diskSvgs.length}`);
  for (const diskPath of diskSvgs) {
    assert.ok(!diskPath.endsWith('-light.svg'), `unexpected *-light.svg artifact: ${diskPath}`);
    assert.ok(allReferenced.has(diskPath), `orphan SVG file not referenced by theme: ${diskPath}`);
  }
});

test('every shipped SVG passes Orca sanitizer allowlist and safety checks', () => {
  const svgs = listSvgFiles(rootDir, 'icons');
  assert.ok(svgs.length > 0, 'no SVG files found under icons/');
  for (const rel of svgs) {
    const content = readUtf8NoBom(rel);
    assertValidOrcaSvg(content, rel);
  }
});

test('sanitizeSvg rejects dangerous inputs and flattens gradients, use tags, and styles', () => {
  assert.throws(() => sanitizeSvg('<!DOCTYPE svg><svg viewBox="0 0 16 16"><path d="M0 0"/></svg>', 'doc'), /DOCTYPE/);
  assert.throws(() => sanitizeSvg('<svg viewBox="0 0 16 16"><script>alert(1)</script><path d="M0 0"/></svg>', 'scr'), /script/i);
  assert.throws(() => sanitizeSvg('<svg viewBox="0 0 16 16"><path onclick="x()" d="M0 0"/></svg>', 'evt'), /event handler/);
  assert.throws(() => sanitizeSvg('<svg viewBox="0 0 16 16"><path fill="url(https://evil.example/a)" d="M0 0"/></svg>', 'ext'), /unsafe value|url/);
  assert.throws(() => sanitizeSvg('<svg viewBox="0 0 16 16"><path d="M0 0"></g></svg>', 'mismatch'), /mismatched closing tag/);
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><path fill="&#117;rl(https://evil.example/a)" d="M0 0"/></svg>', 'entity-url'),
    /unsafe value|url/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><path id="dup" d="M0 0"/><path id="dup" d="M1 1"/></svg>', 'dup-id'),
    /duplicate id/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><title>R & D</title><path d="M0 0"/></svg>', 'bare-amp'),
    /bare or unterminated "&"/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><desc>&bad</desc><path d="M0 0"/></svg>', 'bad-ref'),
    /bare or unterminated "&"/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><title>&#1;</title><path d="M0 0"/></svg>', 'ctrl-entity'),
    /invalid XML 1\.0 character entity/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><title>a]]>b</title><path d="M0 0"/></svg>', 'cdata-end'),
    /\]\]>/,
  );
  assert.throws(
    () => sanitizeSvg('<svg viewBox="0 0 16 16"><path style="fill:u\\72l(//example.invalid/paint)" d="M0 0"/></svg>', 'css-escape'),
    /CSS backslash escape/,
  );

  const gtTitle = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><title>A > B</title><path d="M0 0"/></svg>',
    'gt-title',
  );
  assertValidOrcaSvg(gtTitle, 'gt-title');

  const flattened = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16">' +
      '<defs><linearGradient id="base"><stop id = "s1" offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>' +
      '<linearGradient id="child" xlink:href="#base" x1="0" x2="1"/>' +
      '<path id="p" fill="#fff" d="M1 1h2v2H1z"/></defs>' +
      '<path fill="url(#child)" d="M0 0h16v16H0z"/><use xlink:href="#p" x="4" y="2" transform="scale(2)"/></svg>',
    'flatten',
  );
  assertValidOrcaSvg(flattened, 'flatten');
  assert.match(flattened, /<linearGradient[^>]*id="child"[^>]*><stop offset="0"/);
  assert.match(flattened, /<g transform="scale\(2\) translate\(4 2\)"><path fill="#fff" d="M1 1h2v2H1z"\/><\/g>/);

  const cascaded = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
      '<style>.a{fill:red}.b{fill:blue}</style>' +
      '<path class="b a" d="M0 0h16v16z"/></svg>',
    'cascade',
  );
  assertValidOrcaSvg(cascaded, 'cascade');
  assert.match(cascaded, /style="fill:red;fill:blue;"/);
});

test('key extensions, filenames, paired folders, and monochrome currentColor adaptation work', () => {
  const theme = readJson('icons/theme.json');

  for (const ext of [
    'ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'md', 'json', 'yml', 'yaml',
    'toml', 'sql', 'sh', 'css', 'html', 'd.ts', 'test.ts', 'gitlab-ci.yml', 'canvas', 'base',
  ]) {
    assert.ok(theme.fileExtensions[ext], `missing essential extension: ${ext}`);
  }
  for (const name of [
    'package.json', 'tsconfig.json', 'dockerfile', 'docker-compose.yml',
    'makefile', 'justfile', '.gitignore', 'readme.md', 'license',
    'codeowners', 'security.md', 'claude.md', 'agents.md',
    'playwright.config.ts', 'cypress.config.ts', 'dependabot.yml',
    'caddyfile', 'nginx.conf',
  ]) {
    assert.ok(theme.fileNames[name], `missing essential fileName: ${name}`);
  }
  for (const folder of [
    'src', 'docs', 'tests', 'components', 'scripts', 'node_modules',
    '.github', '.git', 'dist', 'docker', '.cursor', '.idea',
  ]) {
    assert.ok(theme.folderNames[folder], `missing essential folder closed icon: ${folder}`);
    assert.ok(theme.folderNamesExpanded[folder], `missing essential folder expanded icon: ${folder}`);
  }

  const monochromeMatches = listSvgFiles(rootDir, 'icons')
    .filter((rel) => isOrcaMonochromeSvg(readUtf8NoBom(rel)))
    .sort();
  assert.deepEqual(monochromeMatches, EXPECTED_MONOCHROME_SVGS);

  const singleDark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#e0e0e0" d="M0 0h16v16z"/></svg>';
  const singleLight = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#424242" d="M0 0h16v16z"/></svg>';
  const adapted = adaptMonochromeSvg(singleDark, singleLight, 'sample');
  assert.equal(adapted.monochrome, true);
  assert.match(adapted.svg, /fill="currentColor"/);
  assert.equal(isOrcaMonochromeSvg(adapted.svg), true);

  const multiDark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#e0e0e0" d="M0 0h8v8z"/><path fill="#ffb300" d="M8 8h8v8z"/></svg>';
  const multiLight = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#424242" d="M0 0h8v8z"/><path fill="#ffb300" d="M8 8h8v8z"/></svg>';
  const untouched = adaptMonochromeSvg(multiDark, multiLight, 'multi');
  assert.equal(untouched.monochrome, false);
  assert.equal(untouched.svg, multiDark);
  assert.equal(isOrcaMonochromeSvg(untouched.svg), false);

  const unfilledShape = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="currentColor" d="M0 0h8v8z"/><path d="M8 8h8v8z"/></svg>';
  assert.equal(isOrcaMonochromeSvg(unfilledShape), false);
});

test('generated artifacts are deterministic across locales (build:check exits 0)', () => {
  execFileSync(process.execPath, [join(rootDir, 'scripts/build-icons.mjs'), '--check'], {
    cwd: rootDir,
    stdio: 'pipe',
  });
  execFileSync(process.execPath, [join(rootDir, 'scripts/build-icons.mjs'), '--check'], {
    cwd: rootDir,
    env: { ...process.env, LANG: 'th_TH.UTF-8', LC_ALL: 'th_TH.UTF-8' },
    stdio: 'pipe',
  });
});

test('orca plugin validate accepts the repository when orca CLI is installed', (t) => {
  const probe = spawnSync('orca', ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('orca CLI is not available in this environment');
    return;
  }
  const result = spawnSync('orca', ['plugin', 'validate', rootDir, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.valid, true);
  assert.deepEqual(parsed.result.errors, []);
  assert.equal(parsed.result.warnings, undefined);
  assert.equal(parsed.result.plugin.needsApproval, false);
});
