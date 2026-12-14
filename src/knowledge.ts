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
const priority = ['task', 'project', 'technology', 'organization'] as const;
type Scope = typeof priority[number];

function checkedScope(value: string): Scope {
  const scope = priority.find(level => level === value);
  if (!scope) throw new Error('Expected scope ' + priority.join(', '));
  return scope;
}

function scopeKey(name: string) {
  return 'rsc-knowledge.' + name + '.scope';
}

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

// Existing clones keep rsc.knowledgeRoot as their project source without migrating their Git config.
function sources(project: string) {
  const links = new Map<string, string>();
  const scopes = new Map<string, Scope>([['project', 'project']]);
  const result = spawnSync('git', ['config', '--local', '-z', '--get-regexp',
    '^rsc[.]knowledgeroot$|^rsc-knowledge[.][a-z0-9_-]+[.](path|scope)$'], { cwd: project, encoding: 'utf8' });
  if (result.status === 1) return { links, scopes };
  if (result.status !== 0) throw new Error(result.stderr || 'Cannot read local Git configuration');
  for (const pair of result.stdout.split('\0').filter(Boolean)) {
    const split = pair.indexOf('\n');
    const key = pair.slice(0, split);
    const name = key === configKey.toLowerCase() ? 'project' : key.split('.')[1];
    const isScope = key.endsWith('.scope');
    if (split < 0 || (isScope ? scopes : links).has(name)) throw new Error('Invalid or duplicate wiki configuration for ' + name);
    const value = pair.slice(split + 1);
    if (isScope) scopes.set(name, checkedScope(value));
    else links.set(name, value);
  }
  return { links, scopes };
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
  const [action = 'status'] = args;
  const project = realpathSync(git(cwd, 'rev-parse', '--show-toplevel'));
  const { links, scopes } = sources(project);
  if (action === 'scope') {
    const [, name, level] = args;
    if (args.length !== 3 || !links.has(name) || name === 'project') {
      throw new Error('Use rsc knowledge scope <named-source> <scope>. The default project scope is fixed.');
    }
    const scope = checkedScope(level);
    git(project, 'config', '--local', scopeKey(name), scope);
    return { source: name, scope };
  }
  if (action === 'link') {
    const [, directory, option, alias] = args;
    if (!directory || !(args.length === 2 || (args.length === 4 && option === '--as'))) {
      throw new Error('Use rsc knowledge link <directory> [--as name]');
    }
    const source = alias ?? 'project';
    if (alias === 'project') throw new Error('The project source is reserved. Use link without --as.');
    const root = checkRoot(project, realpathSync(resolve(cwd, directory)));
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
    const source = args[1] ?? 'project';
    if (source !== 'project' && scopes.has(source)) git(project, 'config', '--local', '--unset-all', scopeKey(source));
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
    return { linked: links.size > 0, root: links.get('project'), sources: all().map(s => ({ ...s, scope: scopes.get(s.source) ?? null })) };
  }
  if (!links.size) throw new Error('No external wiki linked. Run rsc knowledge link <repo> first.');
  if (action === 'list' && args.length === 1) {
    const entries = all().flatMap(({ source, root }) => listIds(root).map(id => ({ source, id })));
    const ids = entries.map(e => links.size === 1 && e.source === 'project' ? e.id : e.source + ':' + e.id);
    return { root: links.get('project'), ids, entries };
  }
  const parts = (args[1] ?? '').split(':');
  if (parts.length > 2 || !parts.every(part => validId.test(part))) throw new Error('Invalid decision id');
  const id = parts.pop()!;
  const source = parts[0];
  if (action === 'resolve') {
    const task = args[3];
    if (source || !(args.length === 2 || (args.length === 4 && args[2] === '--task'
      && links.has(task) && scopes.get(task) === 'task'))) {
      throw new Error('Use rsc knowledge resolve <id> [--task <linked-task>]');
    }
    const active = [...links.keys()].filter(name => scopes.get(name) !== 'task' || name === task);
    const matches = active.map(lookup).filter(s => listIds(s.root).includes(id)).map(s => {
      const scope = scopes.get(s.source);
      if (!scope) throw new Error('Assign a scope with rsc knowledge scope ' + s.source + ' <scope>');
      return { ...s, scope };
    }).sort((a, b) => priority.indexOf(a.scope) - priority.indexOf(b.scope));
    if (!matches.length) throw new Error('Unknown decision: ' + id);
    const winner = matches[0];
    const peers = matches.filter(item => item.scope === winner.scope).map(item => readDecision(item, id));
    const agreeing = peers.map(note => note.source);
    if (peers.some(note => note.markdown !== peers[0].markdown)) {
      throw new Error('Conflicting ' + winner.scope + ' decisions. Clarify ' + agreeing.map(name => name + ':' + id).join(' or '));
    }
    const overridden = matches.slice(peers.length).map(({ source, scope }) => ({ source, scope }));
    const reason = 'Most specific matching scope first: ' + [...new Set(matches.map(item => item.scope))].join(' > ');
    return { ...peers[0], scope: winner.scope, agreeing, overridden, reason };
  }
  if (action === 'write' && args.length === 3 && args[2].trim()) {
    const text = args[2];
    return writeDecision(lookup(source ?? 'project'), id, '---\ntype: decision\n---\n\n' + text + '\n');
  }

  function selectedNote() {
    if (source) return readDecision(lookup(source), id);
    const matches = all().filter(item => listIds(item.root).includes(id));
    if (!matches.length) throw new Error('Unknown decision: ' + id);
    if (matches.length > 1) {
      throw new Error('Ambiguous decision. Choose ' + matches.map(m => m.source + ':' + id).join(' or '));
    }
    return readDecision(matches[0], id);
  }

  if (action === 'read' && args.length === 2) return selectedNote();
  if (action === 'share' && args.length === 3) {
    const destination = args[2];
    if (destination === 'project') throw new Error('Choose a named destination for sharing');
    const target = lookup(destination);
    const note = selectedNote();
    if (note.source === destination) throw new Error('Choose a different destination');
    return writeDecision(target, id, note.markdown);
  }
  throw new Error('Use rsc knowledge link <directory> [--as name] | status | unlink [name] | list | write [name:]id <text> | read [name:]id | share [name:]id <name>');
}
