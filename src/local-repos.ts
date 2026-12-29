/**
 * Local multi-repo registry for a container (or any process) that was started
 * with one or more codebase folders.
 *
 * `SPANNERCG_LOCAL_REPOS` is a comma-separated list of in-container paths.
 * Each path is a separate repository. The repo name is the folder basename.
 * When this list is set, MCP query tools require `repo`, and
 * `spannercg_list_repos` returns these local indexes.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  detectLocalRepoStatus,
  localRepoIsQueryable,
  type LocalRepoStatus,
} from './index-status';

export interface LocalRepo {
  name: string;
  path: string;
  indexed: boolean;
  status: LocalRepoStatus;
}

const ENV = 'SPANNERCG_LOCAL_REPOS';

function reposFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPANNERCG_LOCAL_REPOS_FILE || '/tmp/spannercg-local-repos';
}

function localReposRaw(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env[ENV] && env[ENV]!.trim()) return env[ENV];
  // `docker exec` does not inherit variables exported only by the entrypoint.
  const file = reposFile(env);
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  return undefined;
}

export function localReposConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseLocalRepoPaths(localReposRaw(env)).length > 0;
}

export function parseLocalRepoPaths(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    paths.push(resolved);
  }
  return paths;
}

export function listLocalRepos(env: NodeJS.ProcessEnv = process.env): LocalRepo[] {
  const repos: LocalRepo[] = [];
  const names = new Map<string, string>();
  for (const repoPath of parseLocalRepoPaths(localReposRaw(env))) {
    const name = path.basename(repoPath);
    const previous = names.get(name);
    if (previous && previous !== repoPath) {
      throw new Error(
        `Two mounted repositories share the name "${name}": ${previous} and ${repoPath}. Mount them under distinct folder names.`,
      );
    }
    names.set(name, repoPath);
    const status = detectLocalRepoStatus(repoPath, name, env);
    repos.push({ name, path: repoPath, indexed: localRepoIsQueryable(status), status });
  }
  return repos;
}

export function resolveLocalRepo(repo: string, env: NodeJS.ProcessEnv = process.env): LocalRepo | null {
  const needle = repo.trim();
  if (!needle) return null;
  const repos = listLocalRepos(env);
  const exact = repos.find((item) => item.name === needle || item.path === path.resolve(needle));
  if (exact) return exact;
  const lower = needle.toLowerCase();
  const matches = repos.filter((item) => item.name.toLowerCase() === lower);
  return matches.length === 1 ? matches[0]! : null;
}

export function resolveLocalRepoByPath(
  projectPath: string,
  env: NodeJS.ProcessEnv = process.env,
): LocalRepo | null {
  const resolved = path.resolve(projectPath);
  return listLocalRepos(env).find((item) => item.path === resolved) ?? null;
}

function statusLabel(status: LocalRepoStatus): string {
  switch (status) {
    case 'ready':
      return 'ready';
    case 'indexing':
      return 'indexing';
    case 'failed':
      return 'failed';
    default:
      return 'pending';
  }
}

export function formatLocalRepoList(repos: LocalRepo[]): string {
  if (repos.length === 0) return 'No repositories are mounted.';
  const lines = repos.map((repo) => {
    return `- ${repo.name}  ${repo.path}  (${statusLabel(repo.status)})`;
  });
  return `Mounted repositories (pass \`repo\` to every query tool):\n${lines.join('\n')}`;
}

export function localRepoRequiredMessage(repos: LocalRepo[]): string {
  return (
    'Pass `repo` with the repository to search. ' +
    'Call spannercg_list_repos to see the mounted names.\n' +
    formatLocalRepoList(repos)
  );
}

export function localRepoUnknownMessage(repo: string, repos: LocalRepo[]): string {
  return `No mounted repository named "${repo}".\n${formatLocalRepoList(repos)}`;
}

export function localRepoBusyMessage(repo: LocalRepo, repos: LocalRepo[]): string {
  const ready = repos.filter((item) => item.status === 'ready').map((item) => item.name);
  const readyLine = ready.length > 0
    ? `Ready repositories: ${ready.join(', ')}.`
    : 'No repository is ready to query yet.';
  if (repo.status === 'indexing') {
    return (
      `Repository "${repo.name}" is currently indexing. ` +
      `Queries to this repository are unavailable until indexing finishes.\n` +
      `${readyLine}\n` +
      formatLocalRepoList(repos)
    );
  }
  if (repo.status === 'failed') {
    return (
      `Repository "${repo.name}" failed to index. ` +
      `Queries to this repository are unavailable.\n` +
      `${readyLine}\n` +
      formatLocalRepoList(repos)
    );
  }
  return (
    `Repository "${repo.name}" is pending indexing. ` +
    `Queries to this repository are unavailable until indexing finishes.\n` +
    `${readyLine}\n` +
    formatLocalRepoList(repos)
  );
}

/** Status message when this path cannot be queried, or null when it can. */
export function localIndexBusyMessage(
  projectPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const resolved = path.resolve(projectPath);
  if (localReposConfigured(env)) {
    const repos = listLocalRepos(env);
    const match = repos.find((item) => item.path === resolved);
    if (match && match.status !== 'ready') return localRepoBusyMessage(match, repos);
    if (match) return null;
  }
  const name = path.basename(resolved);
  const status = detectLocalRepoStatus(resolved, name, env);
  if (status === 'ready') return null;
  if (status === 'indexing') {
    return `Repository "${name}" is currently indexing. Queries to this repository are unavailable until indexing finishes.`;
  }
  if (status === 'failed') {
    return `Repository "${name}" failed to index. Queries to this repository are unavailable.`;
  }
  if (status === 'pending' && !fs.existsSync(path.join(resolved, '.spannercg', 'spannercg.db'))) {
    return null;
  }
  return `Repository "${name}" is pending indexing. Queries to this repository are unavailable until indexing finishes.`;
}
