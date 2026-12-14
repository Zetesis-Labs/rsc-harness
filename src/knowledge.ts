import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const configKey = 'rsc.knowledgeRoot';
const decisions = '02-DOCS/wiki/decisions';
const validId = /^[a-z0-9][a-z0-9_-]{0,99}$/;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}

function commonDir(root: string) {
  return realpathSync(resolve(root, git(root, 'rev-parse', '--git-common-dir')));
}

type Source = { source: string; root: string };

function checkRoot(project: string, root: string) {
  const repo = realpathSync(git(root, 'rev-parse', '--show-toplevel'));
  if (root !== realpathSync(root) || repo.startsWith(project + sep) || project.startsWith(repo + sep)
    || commonDir(repo) === commonDir(project)) {
    throw new Error('Expected a directory in a separate Git repository');
  }
  return root;
}

function sourceKey(name: string) {
  if (!validId.test(name)) throw new Error('Invalid source name');
  return name === 'project' ? configKey : 'rsc-knowledge.' + name + '.path';
}

// Keep P0.1's local link as the default. Named sources are local to the same clone.
function sources(project: string): Map<string, string> {
  const result = spawnSync('git', ['config', '--local', '-z', '--get-regexp',
    '^rsc[.]knowledgeroot$|^rsc-knowledge[.][a-z0-9_-]+[.]path$'], { cwd: project, encoding: 'utf8' });
  if (result.status === 1) return new Map();
  if (result.status !== 0) throw new Error(result.stderr || 'Cannot read local Git configuration');
  const found = new Map<string, string>();
  for (const pair of result.stdout.split('\0').filter(Boolean)) {
    const split = pair.indexOf('\n');
    const key = pair.slice(0, split);
    const name = key === configKey.toLowerCase() ? 'project' : key.split('.')[1];
    if (split < 0 || found.has(name)) throw new Error('Invalid or duplicate wiki configuration for ' + name);
    found.set(name, pair.slice(split + 1));
  }
  return found;
}

function decisionDir(root: string) {
  let dir = root;
  for (const part of decisions.split('/')) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (!stat.isDirectory()) throw new Error('Expected a directory without symlinks at ' + dir);
  }
  return dir;
}

function listIds(root: string) {
  const dir = decisionDir(root);
  const entries = dir ? readdirSync(dir, { withFileTypes: true }) : [];
  return entries.filter(e => e.isFile() && e.name.endsWith('.md'))
    .map(e => e.name.slice(0, -3)).filter(id => validId.test(id)).sort();
}

function writeDecision(target: Source, id: string, markdown: string) {
  const { root } = target;
  decisionDir(root);
  const file = decisions + '/' + id + '.md';
  const ignored = spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: root, encoding: 'utf8' });
  if (ignored.status === 0) throw new Error(file + ' is ignored by Git in the linked wiki');
  if (ignored.status !== 1) throw new Error(ignored.stderr || 'Cannot check Git ignore rules');
  mkdirSync(join(root, decisions), { recursive: true });
  writeFileSync(join(root, file), markdown, { flag: 'wx' });
  return { ...target, path: file };
}

function readDecision(origin: Source, id: string) {
  const { root } = origin;
  decisionDir(root);
  const file = decisions + '/' + id + '.md';
  if (!lstatSync(join(root, file)).isFile()) throw new Error('Expected a regular decision file');
  return { ...origin, path: file, markdown: readFileSync(join(root, file), 'utf8') };
}

export function knowledge(cwd: string, args: string[]) {
  const [action = 'status', value, text] = args;
  const project = realpathSync(git(cwd, 'rev-parse', '--show-toplevel'));
  const links = sources(project);
  if (action === 'link' && value && (args.length === 2 || (args.length === 4 && text === '--as'))) {
    const source = args[3] ?? 'project';
    if (args[3] === 'project') throw new Error('The project source is reserved. Use link without --as.');
    const root = checkRoot(project, realpathSync(resolve(cwd, value)));
    if (source !== 'project' && links.has(source) && links.get(source) !== root) {
      throw new Error('Unlink the existing source before changing its location: ' + source);
    }
    for (const [name, dir] of links) {
      if (name !== source && dir === root) throw new Error('Directory already linked as ' + name);
    }
    git(project, 'config', '--local', sourceKey(source), root);
    return { linked: true, source, root };
  }
  if (action === 'unlink' && args.length <= 2) {
    const source = value ?? 'project';
    git(project, 'config', '--local', '--unset-all', sourceKey(source));
    return { linked: links.size > 1, removed: source };
  }

  function lookup(source: string): Source {
    const root = links.get(source);
    if (!root) throw new Error('Unknown knowledge source: ' + source);
    return { source, root: checkRoot(project, root) };
  }
  const all = () => [...links.keys()].map(lookup);
  if (action === 'status' && args.length <= 1) {
    return { linked: links.size > 0, root: links.get('project'), sources: all() };
  }
  if (!links.size) throw new Error('No external wiki linked. Run rsc knowledge link <repo> first.');
  if (action === 'list' && args.length === 1) {
    const entries = all().flatMap(({ source, root }) => listIds(root).map(id => ({ source, id })));
    const ids = entries.map(e => links.size === 1 && e.source === 'project' ? e.id : e.source + ':' + e.id);
    return { root: links.get('project'), ids, entries };
  }
  const parts = (value ?? '').split(':');
  if (parts.length > 2 || !parts.every(part => validId.test(part))) throw new Error('Invalid decision id');
  const id = parts.pop()!;
  const source = parts[0];
  if (action === 'share' && args.length === 3 && !source && text !== 'project') {
    const target = lookup(text);
    const note = readDecision(lookup('project'), id);
    return writeDecision(target, id, note.markdown);
  }
  if (action === 'write' && args.length === 3 && text.trim()) {
    return writeDecision(lookup(source ?? 'project'), id, '---\ntype: decision\n---\n\n' + text + '\n');
  }
  if (action === 'read' && args.length === 2) {
    if (source) return readDecision(lookup(source), id);
    const matches = all().filter(item => listIds(item.root).includes(id));
    if (!matches.length) throw new Error('Unknown decision: ' + id);
    if (matches.length > 1) {
      throw new Error('Ambiguous decision. Choose ' + matches.map(m => m.source + ':' + id).join(' or '));
    }
    return readDecision(matches[0], id);
  }
  throw new Error('Use rsc knowledge link <directory> [--as name] | status | unlink [name] | list | write [name:]id <text> | read [name:]id | share <id> <name>');
}
