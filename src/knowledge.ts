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

function checkRoot(project: string, root: string) {
  if (root !== realpathSync(root) || root !== realpathSync(git(root, 'rev-parse', '--show-toplevel'))
    || root.startsWith(project + sep) || project.startsWith(root + sep)
    || commonDir(root) === commonDir(project)) {
    throw new Error('Expected the root of a separate Git repository');
  }
  return root;
}

function linkedRoot(project: string): string | undefined {
  const result = spawnSync('git', ['config', '--local', '--get', configKey], { cwd: project, encoding: 'utf8' });
  if (result.status === 1) return undefined;
  if (result.status !== 0) throw new Error(result.stderr || 'Cannot read local Git configuration');
  return checkRoot(project, result.stdout.trimEnd());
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

export function knowledge(cwd: string, args: string[]) {
  const [action = 'status', path] = args;
  const project = realpathSync(git(cwd, 'rev-parse', '--show-toplevel'));
  if (action === 'link' && args.length === 2 && path) {
    const root = checkRoot(project, realpathSync(resolve(cwd, path)));
    git(project, 'config', '--local', configKey, root);
    return { linked: true, root };
  }
  if (action === 'unlink' && args.length === 1) {
    git(project, 'config', '--local', '--unset-all', configKey);
    return { linked: false };
  }
  if (action === 'status' && args.length <= 1) {
    const root = linkedRoot(project);
    return { linked: root !== undefined, root };
  }
  const root = linkedRoot(project);
  if (!root) throw new Error('No external wiki linked. Run rsc knowledge link <repo> first.');
  const dir = decisionDir(root);
  if (action === 'list' && args.length === 1) {
    const entries = dir ? readdirSync(dir, { withFileTypes: true }) : [];
    const ids = entries.filter(e => e.isFile() && e.name.endsWith('.md'))
      .map(e => e.name.slice(0, -3)).filter(id => validId.test(id)).sort();
    return { root, ids };
  }
  const [, id, text] = args;
  if (!validId.test(id ?? '')) throw new Error('Invalid decision id');
  const file = decisions + '/' + id + '.md';
  if (action === 'write' && args.length === 3 && text.trim()) {
    const ignored = spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: root, encoding: 'utf8' });
    if (ignored.status === 0) throw new Error(file + ' is ignored by Git in the linked wiki');
    if (ignored.status !== 1) throw new Error(ignored.stderr || 'Cannot check Git ignore rules');
    mkdirSync(join(root, decisions), { recursive: true });
    writeFileSync(join(root, file), '---\ntype: decision\n---\n\n' + text + '\n', { flag: 'wx' });
    return { root, path: file };
  }
  if (action === 'read' && args.length === 2) {
    if (!lstatSync(join(root, file)).isFile()) throw new Error('Expected a regular decision file');
    return { root, path: file, markdown: readFileSync(join(root, file), 'utf8') };
  }
  throw new Error('Use rsc knowledge link <repo> | status | write <id> <text> | read <id>');
}
