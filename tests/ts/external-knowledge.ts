import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../../scripts/rsc.js', import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rsc-external-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const code = join(root, 'atlas');
  const wiki = join(root, 'shared decisions');
  for (const dir of [code, wiki]) {
    git(root, 'init', '-q', dir);
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.test');
    git(dir, 'commit', '-qm', 'initial', '--allow-empty');
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, 'knowledge', ...args], { cwd: code, encoding: 'utf8' });
  const ok = (...args: string[]) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  return { code, wiki, run, ok };
}

test('a project can link a separate wiki locally without changing code or its index', (t) => {
  const { code, wiki, ok } = project(t);
  writeFileSync(join(code, 'app.js'), 'pending work');
  git(code, 'add', 'app.js');
  const before = [git(code, 'rev-parse', 'HEAD'), git(code, 'write-tree'), git(code, 'status', '--porcelain')];
  ok('link', '../shared decisions');
  assert.equal(ok('status').root, wiki);
  assert.deepEqual([git(code, 'rev-parse', 'HEAD'), git(code, 'write-tree'), git(code, 'status', '--porcelain')], before);
});

test('a shared decision lives only in the linked Git wiki and can be read after a commit', (t) => {
  const { code, wiki, ok } = project(t);
  const note = '02-DOCS/wiki/decisions/retention.md';
  ok('link', wiki);
  assert.equal(ok('write', 'retention', 'Conservar borradores 45 días.').path, note);
  assert.equal(git(wiki, 'ls-files', '--others', '--exclude-standard'), note);
  git(wiki, 'add', note);
  git(wiki, 'commit', '-qm', 'Atlas retention');
  const markdown = git(wiki, 'show', 'HEAD:' + note);
  assert.match(markdown, /^---\ntype: decision\n---\n\nConservar borradores 45 días\.$/);
  assert.equal(ok('read', 'retention').markdown, markdown + '\n');
  assert.equal(git(code, 'status', '--porcelain'), '');
  assert.equal(git(code, 'rev-list', '--count', 'HEAD'), '1');
});

test('link requires a separate Git root and keeps the previous link on error', (t) => {
  const { code, wiki, run, ok } = project(t);
  ok('link', wiki);
  git(code, 'init', '-q', 'nested');
  git(code, 'worktree', 'add', '-q', '--detach', '../other-checkout');
  for (const dir of [code, '..', 'nested', '../other-checkout', 'missing']) {
    assert.notEqual(run('link', dir).status, 0, dir);
    assert.equal(ok('status').root, wiki);
  }
});

test('an unavailable wiki blocks writes, and unlink still works without it', (t) => {
  const { code, wiki, run, ok } = project(t);
  assert.equal(ok('status').linked, false);
  ok('link', wiki);
  rmSync(wiki, { recursive: true });
  assert.notEqual(run('write', 'retention', '45').status, 0);
  assert.notEqual(run('status').status, 0);
  assert.equal(ok('unlink').linked, false);
  assert.equal(ok('status').linked, false);
  assert.match(run('write', 'retention', '45').stderr, /No external wiki linked/);
  assert.equal(git(code, 'status', '--porcelain'), '');
});

test('list discovers decisions without overwriting an existing note', (t) => {
  const { wiki, ok, run } = project(t);
  ok('link', wiki);
  assert.deepEqual(ok('list').ids, []);
  ok('write', 'retention', '45');
  ok('write', 'archive', '90');
  assert.deepEqual(ok('list').ids, ['archive', 'retention']);
  assert.notEqual(run('write', 'retention', '30').status, 0);
  assert.match(ok('read', 'retention').markdown, /45/);
});

test('decision paths cannot cross a directory link into the code project', (t) => {
  const { code, wiki, ok, run } = project(t);
  ok('link', wiki);
  symlinkSync(code, join(wiki, '02-DOCS'), 'junction');
  assert.notEqual(run('write', 'retention', '45').status, 0);
  assert.notEqual(run('list').status, 0);
  assert.equal(git(code, 'status', '--porcelain'), '');
});

test('reads refuse linked files and ids outside the decisions folder', (t) => {
  const { code, wiki, ok, run } = project(t);
  ok('link', wiki);
  ok('write', 'retention', '45');
  writeFileSync(join(code, 'private.md'), 'personal');
  symlinkSync(join(code, 'private.md'), join(wiki, '02-DOCS/wiki/decisions/private.md'));
  assert.notEqual(run('read', 'private').status, 0);
  assert.notEqual(run('write', '../other', 'test').status, 0);
  assert.deepEqual(ok('list').ids, ['retention']);
});

test('an ignored wiki path is reported before creating a decision Git would miss', (t) => {
  const { wiki, ok, run } = project(t);
  writeFileSync(join(wiki, '.gitignore'), '02-DOCS/\n');
  ok('link', wiki);
  assert.match(run('write', 'retention', '45').stderr, /ignored by Git/);
  assert.deepEqual(ok('list').ids, []);
});

test('linking a wiki keeps session history and approved private lessons out of it', (t) => {
  const { code, wiki, ok } = project(t);
  ok('link', wiki);
  const memory = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, 'memory', ...args], {
    cwd: code, encoding: 'utf8',
  }));
  const saved = memory('save', '--session', 'local-only', '--target', 'codex');
  assert.equal(saved.record.sessionId, 'local-only');
  const lesson = memory('learn', '--text', 'Local lesson', '--evidence', 'Observed locally',
    '--scope', 'project', '--confidence', '0.9', '--approve');
  assert.equal(lesson.saved, true);
  assert.deepEqual(ok('list').ids, []);
  assert.equal(git(wiki, 'status', '--porcelain', '--ignored'), '');
  assert.equal(git(code, 'status', '--porcelain'), '');
});
