#!/usr/bin/env node
/**
 * classify_monorepo.js — detect user-facing sub-app surfaces inside a single
 * monorepo checkout (e.g. apps/web + apps/mobile, or app/ + cli/).
 *
 * Returns entries only when the repo is genuinely a monorepo with sub-apps:
 *   - 2+ user-facing sub-apps (surface !== 'none'), OR
 *   - 1 user-facing sub-app when the repo root itself has no UI (surface === 'none',
 *     e.g. LocalSend where the Flutter app lives in app/).
 *
 * Otherwise returns [] so standard single-app repos stay untouched.
 *
 * Usage: node classify_monorepo.js <repo_dir> [directory_name]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'classify_surface.sh');

const MANIFEST_FILES = [
  'package.json', 'pubspec.yaml', 'Gemfile', 'pyproject.toml',
  'Cargo.toml', 'go.mod', 'composer.json', 'Package.swift', 'index.html'
];

const DIRECT_CANDIDATES = [
  'app', 'web', 'mobile', 'desktop', 'cli', 'frontend', 'client', 'admin', 'dashboard'
];

const CONTAINER_DIRS = ['apps', 'packages'];

const IGNORED_NAMES = new Set([
  'node_modules', '.git', 'vendor', 'tmp', 'dist', 'build', 'coverage',
  '.next', 'out', 'target', 'test', 'tests', 'spec', 'docs', 'doc',
  'scripts', 'tools', 'examples', 'example', 'fixtures', 'shared', 'common', 'ui', 'types', 'config'
]);

function hasManifest(dirPath) {
  return MANIFEST_FILES.some(file => fs.existsSync(path.join(dirPath, file)));
}

function expandWorkspacePattern(repoDir, pattern) {
  const clean = String(pattern || '').trim().replace(/^['"]|['"]$/g, '').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || clean.startsWith('!') || clean.includes('..')) return [];
  if (clean.endsWith('/*')) {
    const parent = clean.slice(0, -2);
    const parentPath = path.join(repoDir, parent);
    if (!fs.existsSync(parentPath) || !fs.statSync(parentPath).isDirectory()) return [];
    return fs.readdirSync(parentPath, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('.') && !IGNORED_NAMES.has(e.name.toLowerCase()))
      .map(e => `${parent}/${e.name}`);
  }
  if (clean.includes('*')) return [];
  const full = path.join(repoDir, clean);
  return fs.existsSync(full) && fs.statSync(full).isDirectory() ? [clean] : [];
}

function readWorkspaceCandidates(repoDir) {
  const found = [];

  // package.json workspaces
  const pkgPath = path.join(repoDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces : (Array.isArray(pkg.workspaces?.packages) ? pkg.workspaces.packages : []);
      for (const p of ws) found.push(...expandWorkspacePattern(repoDir, p));
    } catch { /* ignore invalid json */ }
  }

  // pnpm-workspace.yaml
  const pnpmPath = path.join(repoDir, 'pnpm-workspace.yaml');
  if (fs.existsSync(pnpmPath)) {
    try {
      const lines = fs.readFileSync(pnpmPath, 'utf8').split('\n');
      for (const line of lines) {
        const m = line.match(/^\s*-\s*(.+)$/);
        if (m) found.push(...expandWorkspacePattern(repoDir, m[1]));
      }
    } catch { /* ignore */ }
  }

  // Cargo.toml [workspace] members
  const cargoPath = path.join(repoDir, 'Cargo.toml');
  if (fs.existsSync(cargoPath)) {
    try {
      const text = fs.readFileSync(cargoPath, 'utf8');
      const m = text.match(/\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/);
      if (m) {
        const items = m[1].match(/['"]([^'"]+)['"]/g) || [];
        for (const item of items) found.push(...expandWorkspacePattern(repoDir, item));
      }
    } catch { /* ignore */ }
  }

  return found;
}

function discoverCandidateSubpaths(repoDir) {
  const set = new Set();

  for (const rel of readWorkspaceCandidates(repoDir)) set.add(rel);

  for (const name of DIRECT_CANDIDATES) {
    const full = path.join(repoDir, name);
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) set.add(name);
  }

  for (const parent of CONTAINER_DIRS) {
    const parentPath = path.join(repoDir, parent);
    if (!fs.existsSync(parentPath) || !fs.statSync(parentPath).isDirectory()) continue;
    for (const entry of fs.readdirSync(parentPath, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || IGNORED_NAMES.has(entry.name.toLowerCase())) continue;
      set.add(`${parent}/${entry.name}`);
    }
  }

  return Array.from(set)
    .filter(rel => hasManifest(path.join(repoDir, rel)))
    .sort();
}

function classifyDir(dirPath) {
  let out = '';
  try {
    out = execFileSync('bash', [SCRIPT, dirPath], { encoding: 'utf8' });
  } catch { /* fallback below */ }
  const fields = Object.fromEntries(out.trim().split('\n').filter(Boolean).map(line => {
    const i = line.indexOf('=');
    return [line.slice(0, i), line.slice(i + 1)];
  }));
  return {
    surface: fields.surface || 'none',
    source: fields.source || 'default',
    reason: fields.reason || ''
  };
}

function classifyMonorepo(repoDir, directoryName) {
  if (!repoDir || !fs.existsSync(repoDir)) return [];
  const directory = directoryName || path.basename(path.resolve(repoDir));
  const candidates = discoverCandidateSubpaths(repoDir);
  if (candidates.length === 0) return [];

  const subSurfaces = [];
  for (const subpath of candidates) {
    const result = classifyDir(path.join(repoDir, subpath));
    if (result.surface && result.surface !== 'none') {
      subSurfaces.push({
        directory,
        subpath,
        surface: result.surface,
        source: result.source,
        reason: result.reason
      });
    }
  }

  if (subSurfaces.length >= 2) return subSurfaces;
  if (subSurfaces.length === 1) {
    const rootResult = classifyDir(repoDir);
    if (rootResult.surface === 'none') return subSurfaces;
  }
  return [];
}

if (require.main === module) {
  const result = classifyMonorepo(process.argv[2], process.argv[3]);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

module.exports = { classifyMonorepo, discoverCandidateSubpaths };
