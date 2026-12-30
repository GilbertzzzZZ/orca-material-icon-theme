import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseNotes, verifyRelease } from '../scripts/verify-release.mjs';

function fixture() {
  const sha = 'a'.repeat(40);
  const upstreamSha = 'b'.repeat(40);
  const repository = 'example/orca-material-icon-theme';
  const upstream = 'material-extensions/vscode-material-icon-theme';
  const locked = {
    version: '5.38.1',
    resolved: 'https://registry.npmjs.org/material-icon-theme/-/material-icon-theme-5.38.1.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`,
  };
  const context = {
    ref: 'refs/tags/v1.0.0',
    sha,
    head: sha,
    repository,
    pkg: { version: '1.0.0', devDependencies: { 'material-icon-theme': '5.38.1' } },
    manifest: { version: '1.0.0' },
    lock: { packages: { 'node_modules/material-icon-theme': locked } },
  };
  const release = {
    tag_name: 'v5.38.1',
    draft: false,
    prerelease: false,
    published_at: '2026-08-24T07:12:51Z',
  };
  const metadata = {
    version: '5.38.1',
    gitHead: upstreamSha,
    dist: { tarball: locked.resolved, integrity: locked.integrity },
  };
  const responses = {
    [`repos/${repository}/git/ref/tags/v1.0.0`]: { object: { type: 'commit', sha } },
    [`repos/${upstream}/releases/tags/v5.38.1`]: release,
    [`repos/${upstream}/git/ref/tags/v5.38.1`]: { object: { type: 'tag', sha: 'c'.repeat(40) } },
    [`repos/${upstream}/git/tags/${'c'.repeat(40)}`]: { object: { type: 'commit', sha: upstreamSha } },
  };
  const clients = {
    github: (endpoint) => {
      assert.ok(endpoint in responses, `unexpected request: ${endpoint}`);
      return responses[endpoint];
    },
    registry: (version) => {
      assert.equal(version, '5.38.1');
      return metadata;
    },
  };
  return { context, clients, responses, release, metadata, locked, upstream, upstreamSha };
}

test('verified Orca vX.Y.Z release produces provenance release notes', () => {
  const f = fixture();
  const source = verifyRelease(f.context, f.clients);
  const notes = releaseNotes(source);
  assert.ok(notes.includes('v1.0.0'));
  assert.ok(notes.includes(f.context.sha.slice(0, 7)));
  assert.ok(notes.includes(f.upstreamSha.slice(0, 7)));
  assert.ok(notes.includes('/releases/tag/v5.38.1'));
  assert.ok(notes.includes(f.locked.resolved));
  assert.ok(notes.includes(f.locked.integrity));
  assert.ok(notes.includes('orca plugin install example/orca-material-icon-theme@v1.0.0'));
});

test('lightweight upstream tag resolves to commit sha', () => {
  const f = fixture();
  f.responses[`repos/${f.upstream}/git/ref/tags/v5.38.1`].object = { type: 'commit', sha: f.upstreamSha };
  assert.equal(verifyRelease(f.context, f.clients).upstreamSha, f.upstreamSha);
});

for (const [name, change, error] of [
  ['branch ref', (f) => { f.context.ref = 'refs/heads/main'; }, /版本标签/],
  ['missing v prefix', (f) => { f.context.ref = 'refs/tags/1.0.0'; }, /以 v 开头/],
  ['prerelease tag', (f) => { f.context.ref = 'refs/tags/v1.0.0-beta.1'; }, /正式版本/],
  ['head sha mismatch', (f) => { f.context.head = 'd'.repeat(40); }, /实际构建提交/],
  ['package.json version mismatch', (f) => { f.context.pkg.version = '1.0.1'; }, /package.json/],
  ['orca-plugin.json version mismatch', (f) => { f.context.manifest.version = '1.0.1'; }, /orca-plugin.json/],
  ['floating upstream range', (f) => { f.context.pkg.devDependencies['material-icon-theme'] = '^5.38.1'; }, /精确版本/],
  ['upstream prerelease package', (f) => { f.locked.version = '5.38.1-beta.1'; }, /正式版本/],
  ['moved remote tag', (f) => { f.responses['repos/example/orca-material-icon-theme/git/ref/tags/v1.0.0'].object.sha = 'd'.repeat(40); }, /远端发布标签/],
  ['upstream draft release', (f) => { f.release.draft = true; }, /草稿/],
  ['upstream prerelease', (f) => { f.release.prerelease = true; }, /预发布/],
  ['upstream unpublished', (f) => { f.release.published_at = null; }, /尚未正式发布/],
  ['upstream release tag mismatch', (f) => { f.release.tag_name = 'v5.38.0'; }, /上游发布标签/],
  ['registry version mismatch', (f) => { f.metadata.version = '5.38.0'; }, /发布包版本/],
  ['gitHead mismatch', (f) => { f.metadata.gitHead = 'd'.repeat(40); }, /源码提交/],
  ['missing gitHead', (f) => { delete f.metadata.gitHead; }, /源码提交/],
  ['tarball URL mismatch', (f) => { f.metadata.dist.tarball += '.other'; }, /发布包地址/],
  ['integrity mismatch', (f) => { f.metadata.dist.integrity += 'x'; }, /完整性校验值/],
]) {
  test(`rejects release: ${name}`, () => {
    const f = fixture();
    change(f);
    assert.throws(() => verifyRelease(f.context, f.clients), error);
  });
}

test('upstream query error aborts release note generation', () => {
  const f = fixture();
  f.clients.github = () => { throw new Error('HTTP 404'); };
  assert.throws(() => releaseNotes(verifyRelease(f.context, f.clients)), /HTTP 404/);
});
