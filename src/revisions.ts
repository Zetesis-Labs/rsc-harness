import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export type DecisionNote = { root: string; source: string; path: string; markdown: string };

export function checksum(markdown: string): string {
  return createHash('sha256').update(markdown).digest('hex');
}

const validId = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const validChecksum = /^[a-f0-9]{64}$/;

function decisionFile(note: DecisionNote, id: string): string {
  if (!validId.test(id) || !validId.test(note.source)) throw new Error('Invalid decision id or source');
  if (isAbsolute(note.path) || !/^02-DOCS\/wiki\/decisions\/[^/\\]+\.md$/.test(note.path)
    || note.path.split(/[\\/]/).some(part => part === '.' || part === '..' || !part)) {
    throw new Error('Invalid decision path');
  }
  const root = resolve(note.root);
  const file = resolve(root, note.path);
  if (!relative(root, file) || relative(root, file).startsWith('..' + sep)) throw new Error('Decision path leaves its source');
  let dir = root;
  for (const part of note.path.split('/')) {
    dir = join(dir, part);
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink() || (dir === file ? !stat.isFile() : !stat.isDirectory())) {
      throw new Error('Expected a regular decision path without symlinks');
    }
  }
  return file;
}

function privateDir(note: DecisionNote): string {
  const gitPath = execFileSync('git', ['rev-parse', '--git-path', 'rsc/knowledge-revisions'], {
    cwd: note.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return resolve(note.root, gitPath);
}

function locked<T>(note: DecisionNote, action: () => T): T {
  const dir = privateDir(note);
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'lock');
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(lock); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 500) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { return action(); } finally { rmdirSync(lock); }
}

function parsedHeader(markdown: string, id: string) {
  const match = /^(---\r?\n)([\s\S]*?)(\r?\n---\r?\n)(?:\r?\n)?/.exec(markdown);
  if (!match) throw new Error('Decision frontmatter is missing');
  const topic = /^topic_key:\s*(.*?)\s*$/m.exec(match[2]);
  const topicValue = topic?.[1].replace(/^(?:"([^"]*)"|'([^']*)')$/, (_match, double: string, single: string) => double ?? single);
  if (topic && topicValue !== id) throw new Error('Decision topic_key does not match its id');
  return { match, topic };
}

function revisedMarkdown(markdown: string, id: string, text: string): string {
  const { match, topic } = parsedHeader(markdown, id);
  let header = match[2];
  if (!topic) header += '\ntopic_key: ' + id;
  return match[1] + header + match[3] + '\n' + text.replace(/\n+$/, '') + '\n';
}

function writeMarkdown(file: string, markdown: string): void {
  const temp = file + '.rsc-' + randomUUID();
  try {
    writeFileSync(temp, markdown, { flag: 'wx' });
    renameSync(temp, file);
  } finally {
    try { unlinkSync(temp); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

type Proposal = {
  proposal: string;
  source: string;
  id: string;
  expected: string;
  text: string;
  createdAt: string;
  status: 'pending' | 'reconciled';
};

function proposalDir(note: DecisionNote, id: string): string {
  const key = createHash('sha256').update(JSON.stringify([resolve(note.root), note.source, id])).digest('hex');
  return join(privateDir(note), 'proposals', key);
}

function saveProposal(note: DecisionNote, id: string, expected: string, text: string): Proposal {
  const dir = proposalDir(note, id);
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error('Invalid proposal directory');
  const item: Proposal = {
    proposal: randomUUID(), source: note.source, id, expected, text,
    createdAt: new Date().toISOString(), status: 'pending',
  };
  writeFileSync(join(dir, item.proposal + '.json'), JSON.stringify(item) + '\n', { flag: 'wx', mode: 0o600 });
  return item;
}

function readProposals(note: DecisionNote, id: string): Proposal[] {
  const dir = proposalDir(note, id);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isDirectory()) throw new Error('Invalid proposal directory');
  return readdirSync(dir).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(name => {
    const file = join(dir, name);
    if (!lstatSync(file).isFile()) throw new Error('Invalid proposal file');
    const item = JSON.parse(readFileSync(file, 'utf8')) as Proposal;
    if (item.proposal + '.json' !== name || item.source !== note.source || item.id !== id
      || !validChecksum.test(item.expected) || typeof item.text !== 'string'
      || (item.status !== 'pending' && item.status !== 'reconciled')) {
      throw new Error('Invalid proposal record');
    }
    return item;
  }).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.proposal.localeCompare(b.proposal));
}

export function updateDecision(note: DecisionNote, id: string, expected: string, text: string): object {
  if (!validChecksum.test(expected)) throw new Error('Invalid expected checksum');
  if (!text.trim()) throw new Error('Decision text must not be empty');
  return locked(note, () => {
    const file = decisionFile(note, id);
    const current = readFileSync(file, 'utf8');
    parsedHeader(current, id);
    const actual = checksum(current);
    if (actual !== expected) {
      const saved = saveProposal(note, id, expected, text);
      return { status: 'conflict', source: note.source, id, path: note.path,
        checksum: actual, markdown: current, proposal: saved.proposal };
    }
    const markdown = revisedMarkdown(current, id, text);
    writeMarkdown(file, markdown);
    return { status: 'updated', source: note.source, id, path: note.path, checksum: checksum(markdown), markdown };
  });
}

export function proposals(note: DecisionNote, id: string): object {
  return locked(note, () => {
    const current = readFileSync(decisionFile(note, id), 'utf8');
    return { source: note.source, id, path: note.path, checksum: checksum(current),
      proposals: readProposals(note, id) };
  });
}

export function reconcile(note: DecisionNote, id: string, proposal: string, expected: string, text: string): object {
  if (!/^[a-f0-9-]{36}$/.test(proposal)) throw new Error('Invalid proposal id');
  if (!validChecksum.test(expected)) throw new Error('Invalid expected checksum');
  if (!text.trim()) throw new Error('Decision text must not be empty');
  return locked(note, () => {
    const file = decisionFile(note, id);
    const item = readProposals(note, id).find(entry => entry.proposal === proposal);
    if (!item || item.status !== 'pending') throw new Error('Unknown or reconciled proposal');
    const current = readFileSync(file, 'utf8');
    parsedHeader(current, id);
    const actual = checksum(current);
    if (actual !== expected) {
      const saved = saveProposal(note, id, expected, text);
      return { status: 'conflict', source: note.source, id, path: note.path,
        checksum: actual, markdown: current, proposal: saved.proposal };
    }
    const markdown = revisedMarkdown(current, id, text);
    writeMarkdown(file, markdown);
    writeMarkdown(join(proposalDir(note, id), proposal + '.json'),
      JSON.stringify({ ...item, status: 'reconciled' }) + '\n');
    return { status: 'updated', source: note.source, id, path: note.path,
      checksum: checksum(markdown), markdown, proposal };
  });
}
