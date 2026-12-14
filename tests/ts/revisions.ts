import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../../scripts/rsc.js', import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rsc-revisions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  const memory = join(root, 'memory');
  for (const dir of [project, memory]) {
    git(root, 'init', '-q', dir);
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.test');
    git(dir, 'commit', '-qm', 'initial', '--allow-empty');
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, 'knowledge', ...args], { cwd: project, encoding: 'utf8' });
  const ok = (...args: string[]) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  return { project, memory, run, ok };
}

test('a current checksum lets a project revise its decision in the memory Git', (t) => {
  const { project, memory, ok } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', 'Conservar 45 días.');
  const before = ok('read', 'retention');
  const result = ok('update', 'retention', 'Conservar 30 días.', '--expected', before.checksum);
  assert.equal(result.status, 'updated');
  assert.match(ok('read', 'retention').markdown, /Conservar 30 días\./);
  assert.equal(git(project, 'status', '--porcelain'), '');
  assert.equal(git(memory, 'rev-list', '--count', 'HEAD'), '1');
});

test('a stale edit becomes a recoverable local proposal without replacing the winner', (t) => {
  const { memory, run, ok } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', 'Conservar 45 días.');
  const original = ok('read', 'retention');
  ok('update', 'retention', 'Conservar 30 días.', '--expected', original.checksum);
  const rejected = run('update', 'retention', 'Conservar 60 días.', '--expected', original.checksum);
  assert.equal(rejected.status, 1);
  const conflict = JSON.parse(rejected.stdout);
  assert.equal(conflict.status, 'conflict');
  assert.match(ok('read', 'retention').markdown, /Conservar 30 días\./);
  assert.deepEqual(ok('proposals', 'retention').proposals.map((p: { proposal: string; text: string }) =>
    [p.proposal, p.text]), [[conflict.proposal, 'Conservar 60 días.']]);
  assert.equal(git(memory, 'status', '--porcelain').split('\n').filter(line => line.includes('proposal')).length, 0);
});

test('a saved proposal can be reconciled against the current decision', (t) => {
  const { memory, run, ok } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', 'Conservar 45 días.');
  const original = ok('read', 'retention');
  ok('update', 'retention', 'Conservar 30 días.', '--expected', original.checksum);
  const conflict = JSON.parse(run('update', 'retention', 'Conservar 60 días.', '--expected', original.checksum).stdout);
  const current = ok('read', 'retention');
  const result = ok('reconcile', 'retention', conflict.proposal, 'Conservar 45 días tras revisión.',
    '--expected', current.checksum);
  assert.equal(result.status, 'updated');
  assert.match(ok('read', 'retention').markdown, /Conservar 45 días tras revisión\./);
  assert.equal(ok('proposals', 'retention').proposals.find((p: { proposal: string }) =>
    p.proposal === conflict.proposal).status, 'reconciled');
  if (process.platform !== 'win32') {
    const dir = join(memory, git(memory, 'rev-parse', '--git-path', 'rsc/knowledge-revisions/proposals'));
    const [topic] = readdirSync(dir);
    const json = join(dir, topic, conflict.proposal + '.json');
    assert.equal(statSync(json).mode & 0o077, 0, 'local proposals must stay private after reconciliation');
  }
});

test('simultaneous edits leave one winner and one recoverable proposal', async (t) => {
  const { project, memory, ok } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', 'Conservar 45 días.');
  const expected = ok('read', 'retention').checksum;
  const edit = (text: string) => new Promise<{ status: number | null; result: Record<string, string> }>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'knowledge', 'update', 'retention', text, '--expected', expected],
      { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', status => {
      try { resolve({ status, result: JSON.parse(stdout) }); }
      catch { reject(new Error(stderr || stdout)); }
    });
  });
  const results = await Promise.all([edit('Conservar 30 días.'), edit('Conservar 60 días.')]);
  assert.deepEqual(results.map(r => r.status).sort(), [0, 1]);
  const winner = results.find(r => r.status === 0)!.result;
  const loser = results.find(r => r.status === 1)!.result;
  assert.equal(winner.status, 'updated');
  assert.equal(loser.status, 'conflict');
  assert.equal(ok('read', 'retention').checksum, winner.checksum);
  assert.equal(ok('proposals', 'retention').proposals[0].proposal, loser.proposal);
});

test('invalid revisions do not change a decision or create a proposal', (t) => {
  const { memory, run, ok } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', 'Conservar 45 días.');
  const original = ok('read', 'retention');
  assert.notEqual(run('update', 'retention', 'Conservar 30 días.', '--expected', 'invalid').status, 0);
  ok('update', 'retention', 'Conservar 30 días.', '--expected', original.checksum);
  assert.notEqual(run('update', 'retention', '', '--expected', original.checksum).status, 0);
  assert.deepEqual(ok('proposals', 'retention').proposals, []);
  assert.match(ok('read', 'retention').markdown, /Conservar 30 días\./);
});

test('a stale reconciliation keeps both proposals and the current decision intact', (t) => {
  const { memory, ok, run } = fixture(t);
  ok('link', memory);
  ok('write', 'retention', '30 days');
  const before = ok('read', 'retention');
  ok('update', 'retention', '45 days', '--expected', before.checksum);
  const pending = JSON.parse(run('update', 'retention', '60 days', '--expected', before.checksum).stdout);
  const stale = run('reconcile', 'retention', pending.proposal, '50 days', '--expected', before.checksum);
  assert.equal(stale.status, 1);
  const retry = JSON.parse(stale.stdout);
  assert.equal(retry.status, 'conflict');
  assert.notEqual(retry.proposal, pending.proposal);
  assert.match(ok('read', 'retention').markdown, /45 days/);
  const entries = ok('proposals', 'retention').proposals;
  assert.deepEqual(entries.map((entry: { status: string }) => entry.status), ['pending', 'pending']);
});
