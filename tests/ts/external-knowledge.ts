import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  assert.match(markdown, /^---\ntype: decision\ntopic_key: retention\n---\n\nConservar borradores 45 días\.$/);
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

test('one memory Git can host project and technology folders with distinct origins', (t) => {
  const { code, wiki, ok } = project(t);
  const atlas = join(wiki, 'projects', 'atlas');
  const payload = join(wiki, 'technology', 'payload');
  mkdirSync(atlas, { recursive: true });
  mkdirSync(payload, { recursive: true });
  ok('link', atlas);
  ok('link', payload, '--as', 'payload');
  ok('write', 'local-rule', 'Atlas only');
  assert.equal(ok('write', 'payload:migrations', 'Generate migrations').source, 'payload');
  assert.deepEqual(ok('list').entries, [
    { source: 'project', scope: 'project', id: 'local-rule' }, { source: 'payload', scope: null, id: 'migrations' },
  ]);
  assert.equal(ok('read', 'migrations').root, payload);
  assert.deepEqual(git(wiki, 'ls-files', '--others').split('\n'), [
    'projects/atlas/02-DOCS/wiki/decisions/local-rule.md',
    'technology/payload/02-DOCS/wiki/decisions/migrations.md',
  ]);
  assert.equal(git(code, 'status', '--porcelain'), '');
});

test('distinct Git sources keep conflicting ids and require an explicit choice', (t) => {
  const { code, wiki, ok, run } = project(t);
  const org = join(code, '..', 'org');
  git(code, 'init', '-q', org);
  ok('link', wiki);
  ok('link', org, '--as', 'org');
  ok('write', 'retention', '7');
  ok('write', 'org:retention', '45');
  const ambiguous = run('read', 'retention');
  assert.notEqual(ambiguous.status, 0);
  assert.match(ambiguous.stderr, /project:retention/);
  assert.match(ambiguous.stderr, /org:retention/);
  assert.match(ok('read', 'project:retention').markdown, /7/);
  assert.match(ok('read', 'org:retention').markdown, /45/);
  assert.deepEqual(ok('list').ids, ['project:retention', 'org:retention']);
  ok('unlink', 'org');
  assert.equal(ok('read', 'retention').source, 'project');
  assert.equal(git(org, 'ls-files', '--others'), '02-DOCS/wiki/decisions/retention.md');
});

test('Atlas shares only the selected note with Boreal across a mix of folders and repos', (t) => {
  const { code, wiki, ok, run } = project(t);
  const stack = join(code, '..', 'technology');
  const payload = join(stack, 'payload');
  const boreal = join(code, '..', 'boreal');
  git(code, 'init', '-q', stack);
  mkdirSync(payload);
  git(code, 'init', '-q', boreal);
  const consumer = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, 'knowledge', ...args], {
    cwd: boreal, encoding: 'utf8',
  }));
  ok('link', wiki);
  ok('link', payload, '--as', 'payload');
  consumer('link', payload, '--as', 'payload');
  ok('write', 'private', 'Atlas only');
  ok('write', 'migration', 'Reusable lesson');
  assert.deepEqual(consumer('list').entries, []);
  assert.equal(ok('share', 'migration', 'payload').source, 'payload');
  assert.deepEqual(consumer('list').ids, ['payload:migration']);
  assert.equal(consumer('read', 'migration').markdown, ok('read', 'project:migration').markdown);
  assert.notEqual(run('share', 'migration', 'payload').status, 0);
  assert.notEqual(run('share', 'private', 'unknown').status, 0);
  assert.equal(git(stack, 'ls-files', '--others'), 'payload/02-DOCS/wiki/decisions/migration.md');
  assert.equal(git(boreal, 'status', '--porcelain'), '');
});

test('aliases cannot silently replace the project or redirect an existing source', (t) => {
  const { code, wiki, run, ok } = project(t);
  const stack = join(code, '..', 'technology');
  git(code, 'init', '-q', stack);
  ok('link', wiki);
  assert.notEqual(run('link', stack, '--as', 'project').status, 0);
  assert.notEqual(run('link', wiki, '--as', 'duplicate').status, 0);
  ok('link', stack, '--as', 'tech');
  const other = join(stack, 'other');
  mkdirSync(other);
  assert.notEqual(run('link', other, '--as', 'tech').status, 0);
  assert.notEqual(run('link', other, '--as', 'bad:name').status, 0);
  assert.notEqual(run('link', stack).status, 0);
  assert.equal(ok('status').root, wiki);
  assert.equal(ok('status').sources.length, 2);
  assert.equal(ok('write', 'tech:ok', 'Shared').root, join(wiki, '..', 'technology'));
});

test('an offline source prevents incomplete reads but cannot redirect writes', (t) => {
  const { code, wiki, ok, run } = project(t);
  const stack = join(code, '..', 'technology');
  git(code, 'init', '-q', stack);
  ok('link', wiki);
  ok('link', stack, '--as', 'tech');
  ok('write', 'retention', '7');
  rmSync(stack, { recursive: true });
  assert.notEqual(run('read', 'retention').status, 0);
  assert.notEqual(run('list').status, 0);
  assert.notEqual(run('write', 'tech:remote', '45').status, 0);
  assert.match(ok('read', 'project:retention').markdown, /7/);
  assert.equal(ok('unlink', 'tech').linked, true);
  assert.deepEqual(ok('list').ids, ['retention']);
  assert.equal(git(code, 'status', '--porcelain'), '');
});

test('share requires a qualified origin for ambiguous notes and copies exactly that version', (t) => {
  const { code, wiki, ok, run } = project(t);
  const stack = join(code, '..', 'technology');
  const org = join(code, '..', 'organization');
  git(code, 'init', '-q', stack);
  git(code, 'init', '-q', org);
  ok('link', wiki);
  ok('link', stack, '--as', 'tech');
  ok('link', org, '--as', 'org');
  ok('write', 'retention', 'Private exception');
  ok('write', 'org:retention', 'Organization rule');
  assert.match(run('share', 'retention', 'tech').stderr, /Ambiguous/);
  assert.equal(git(stack, 'status', '--porcelain'), '');
  ok('share', 'org:retention', 'tech');
  assert.equal(ok('read', 'tech:retention').markdown, '---\ntype: decision\ntopic_key: retention\n---\n\nOrganization rule\n');
});

test('scope: Atlas inherits the organization rule while Boreal explains its project exception', (t) => {
  const { code, wiki, ok } = project(t);
  const org = join(code, '..', 'org');
  git(code, 'init', '-q', org);
  ok('link', wiki);
  ok('link', org, '--as', 'team');
  ok('scope', 'team', 'organization');
  ok('write', 'team:retention', '45 days');
  const atlas = ok('resolve', 'retention');
  assert.equal(atlas.scope, 'organization');
  assert.equal(atlas.source, 'team');
  assert.match(atlas.markdown, /45 days/);
  const boreal = project(t);
  boreal.ok('link', boreal.wiki);
  boreal.ok('link', org, '--as', 'team');
  boreal.ok('scope', 'team', 'organization');
  boreal.ok('write', 'retention', '7 days');
  const result = boreal.ok('resolve', 'retention');
  assert.equal(result.scope, 'project');
  assert.equal(result.source, 'project');
  assert.equal(result.path, '02-DOCS/wiki/decisions/retention.md');
  assert.match(result.markdown, /7 days/);
  assert.deepEqual(result.overridden, [{ source: 'team', scope: 'organization' }]);
  assert.match(result.reason, /project.*organization/);
  assert.equal(git(boreal.code, 'status', '--porcelain'), '');
});

test('scope: task overrides project for one query, technology overrides organization otherwise', (t) => {
  const { wiki, ok, run } = project(t);
  ok('link', wiki);
  for (const [name, scope] of [['org', 'organization'], ['payload', 'technology'], ['import', 'task'], ['other', 'task']]) {
    const dir = join(wiki, name);
    mkdirSync(dir);
    ok('link', dir, '--as', name);
    ok('scope', name, scope);
    ok('write', name + ':limit', name);
  }
  assert.equal(ok('resolve', 'limit').source, 'payload');
  ok('write', 'limit', 'standard');
  assert.equal(ok('resolve', 'limit', '--task', 'import').source, 'import');
  assert.equal(ok('resolve', 'limit').source, 'project');
  assert.notEqual(run('resolve', 'limit', '--task', 'unknown').status, 0);
  assert.notEqual(run('resolve', 'limit', '--task', 'org').status, 0);
  assert.notEqual(run('read', 'limit').status, 0);
});

test('scope: identical rules agree, conflicting rules at the winning scope require clarification', (t) => {
  const { wiki, ok, run } = project(t);
  for (const name of ['cms', 'web']) {
    const dir = join(wiki, name);
    mkdirSync(dir);
    ok('link', dir, '--as', name);
    ok('scope', name, 'technology');
    ok('write', name + ':same', '45');
    ok('write', name + ':conflict', name);
  }
  const both = ok('resolve', 'same');
  assert.deepEqual(both.agreeing, ['cms', 'web']);
  assert.deepEqual(both.overridden, []);
  const conflict = run('resolve', 'conflict');
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /clarify.*cms:conflict.*web:conflict/i);
});

test('identity: Git renames keep one topic and its history, independent of other sources', (t) => {
  const { code, wiki, ok, run } = project(t);
  const org = join(code, '..', 'org');
  git(code, 'init', '-q', org);
  ok('link', wiki);
  ok('link', org, '--as', 'org');
  ok('scope', 'org', 'organization');
  ok('write', 'org:retention', '7');
  const first = ok('write', 'retention', '30');
  git(wiki, 'add', first.path);
  git(wiki, 'commit', '-qm', 'Initial decision');
  const renamed = '02-DOCS/wiki/decisions/Draft retention.md';
  git(wiki, 'mv', first.path, renamed);
  git(wiki, 'commit', '-qm', 'Rename decision');
  assert.equal(ok('read', 'project:retention').path, renamed);
  assert.match(ok('read', 'project:retention').markdown, /topic_key: retention/);
  assert.equal(ok('resolve', 'retention').path, renamed);
  assert.notEqual(run('write', 'retention', '45').status, 0);
  assert.deepEqual(ok('list').ids, ['project:retention', 'org:retention']);
  assert.match(ok('read', 'org:retention').markdown, /7/);
  assert.match(git(wiki, 'show', 'HEAD~1:' + first.path), /30/);
});

test('identity: legacy notes remain readable and duplicate keys never select a file arbitrarily', (t) => {
  const { wiki, ok, run } = project(t);
  ok('link', wiki);
  const dir = join(wiki, '02-DOCS/wiki/decisions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'retention.md'), '---\ntype: decision\n---\n\nLegacy rule.\n');
  assert.equal(ok('read', 'retention').id, 'retention');
  writeFileSync(join(dir, 'other.md'), '---\ntype: decision\ntopic_key: retention\n---\n\nOther rule.\n');
  assert.match(run('read', 'retention').stderr, /Duplicate decision retention/);
  ok('write', 'independent', 'Unaffected');
  assert.equal(ok('read', 'independent').id, 'independent');
});

test('identity: after git mv an edit updates the same decision and preserves prior commits and other projects', (t) => {
  const { code, wiki, ok } = project(t);
  const boreal = join(code, '..', 'boreal');
  git(code, 'init', '-q', boreal);
  ok('link', wiki);
  ok('link', boreal, '--as', 'boreal');
  ok('write', 'boreal:retention', '7 days');
  const first = ok('write', 'retention', '30 days');
  git(wiki, 'add', first.path);
  git(wiki, 'commit', '-qm', 'Initial rule');
  const renamed = '02-DOCS/wiki/decisions/Draft retention.md';
  git(wiki, 'mv', first.path, renamed);
  const before = ok('read', 'project:retention');
  ok('update', 'project:retention', '45 days', '--expected', before.checksum);
  git(wiki, 'add', renamed);
  git(wiki, 'commit', '-qm', 'Extend retention');
  assert.match(git(wiki, 'show', 'HEAD~1:' + first.path), /30 days/);
  assert.match(git(wiki, 'show', 'HEAD:' + renamed), /45 days/);
  assert.match(ok('read', 'boreal:retention').markdown, /7 days/);
  assert.deepEqual(ok('list').ids, ['project:retention', 'boreal:retention']);
});

test('scope: unclassified matches stop resolution, and unlinking drops their assignment', (t) => {
  const { wiki, ok, run } = project(t);
  const stack = join(wiki, 'technology');
  mkdirSync(stack);
  ok('link', wiki);
  ok('link', stack, '--as', 'stack');
  ok('write', 'stack:limit', '10');
  assert.match(run('resolve', 'limit').stderr, /knowledge scope stack/);
  assert.notEqual(run('scope', 'stack', 'invalid').status, 0);
  assert.notEqual(run('scope', 'project', 'organization').status, 0);
  ok('scope', 'stack', 'technology');
  assert.equal(ok('resolve', 'limit').scope, 'technology');
  ok('unlink', 'stack');
  ok('link', stack, '--as', 'stack');
  assert.match(run('resolve', 'limit').stderr, /knowledge scope stack/);
});

test('identity: two project clones can recover a stale proposal after a note is renamed', (t) => {
  const author = project(t);
  const reviewer = project(t);
  author.ok('link', author.wiki);
  reviewer.ok('link', author.wiki);
  const created = author.ok('write', 'retention', '30 days');
  const first = author.ok('read', 'retention');
  const second = reviewer.ok('read', 'retention');
  git(author.wiki, 'add', created.path);
  git(author.wiki, 'commit', '-qm', 'Initial rule');
  author.ok('update', 'retention', '45 days', '--expected', first.checksum);
  const rejected = reviewer.run('update', 'retention', '60 days', '--expected', second.checksum);
  assert.equal(rejected.status, 1);
  const pending = JSON.parse(rejected.stdout).proposal;
  git(author.wiki, 'mv', created.path, '02-DOCS/wiki/decisions/new-title.md');
  assert.equal(author.ok('proposals', 'retention').proposals[0].proposal, pending);
  assert.match(reviewer.ok('resolve', 'retention').markdown, /45 days/);
  assert.equal(git(author.code, 'status', '--porcelain'), '');
  assert.equal(git(reviewer.code, 'status', '--porcelain'), '');
});

test('scope: explicit reads and listings retain origin and scope without resolving', (t) => {
  const { wiki, ok } = project(t);
  ok('link', wiki, '--as', 'team');
  ok('scope', 'team', 'organization');
  ok('write', 'team:limit', '10');
  assert.equal(ok('read', 'team:limit').scope, 'organization');
  assert.deepEqual(ok('list').entries, [{ source: 'team', scope: 'organization', id: 'limit' }]);
});

test('scope: matching decision bodies agree despite different titles and line endings', (t) => {
  const { wiki, ok } = project(t);
  for (const name of ['cms', 'web']) {
    const dir = join(wiki, name);
    mkdirSync(dir);
    ok('link', dir, '--as', name);
    ok('scope', name, 'technology');
    ok('write', name + ':limit', '45');
  }
  writeFileSync(join(wiki, 'cms', '02-DOCS/wiki/decisions/limit.md'),
    '---\r\ntype: decision\r\ntitle: CMS\r\ntopic_key: limit\r\n---\r\n\r\n45\r\n');
  assert.deepEqual(ok('resolve', 'limit').agreeing, ['cms', 'web']);
  assert.notEqual(ok('read', 'cms:limit').checksum, ok('read', 'web:limit').checksum);
});
