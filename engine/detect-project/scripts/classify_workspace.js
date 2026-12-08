#!/usr/bin/env node
/**
 * classify_workspace.js — run classify_surface.sh on every git checkout
 * directly under a multi-repo workspace root (and expand monorepos with
 * multiple user-facing sub-apps via classify_monorepo.js), printing JSON:
 *
 *   [{ "directory": "acme-web", "surface": "web", "source": "auto", "reason": "…" }, …]
 *   [{ "directory": "acme-mono", "subpath": "apps/web", "surface": "web", … }, …]
 *
 * Usage: node classify_workspace.js <repos_root>
 * Sorted by directory; prints [] for a missing root. Always exits 0.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { classifyMonorepo } = require('./classify_monorepo.js');

const SCRIPT = path.join(__dirname, 'classify_surface.sh');

function classifyWorkspace(root) {
    if (!root || !fs.existsSync(root)) return [];
    const results = [];
    const dirs = fs.readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, '.git')))
        .map(entry => entry.name)
        .sort();

    for (const directory of dirs) {
        const repoPath = path.join(root, directory);
        const mono = classifyMonorepo(repoPath, directory);
        if (mono.length > 0) {
            results.push(...mono);
            continue;
        }
        let out = '';
        try { out = execFileSync('bash', [SCRIPT, repoPath], { encoding: 'utf8' }); } catch { /* none below */ }
        const fields = Object.fromEntries(out.trim().split('\n').filter(Boolean).map(line => {
            const i = line.indexOf('=');
            return [line.slice(0, i), line.slice(i + 1)];
        }));
        results.push({ directory, surface: fields.surface || 'none', source: fields.source || 'default', reason: fields.reason || '' });
    }
    return results;
}

if (require.main === module) {
    process.stdout.write(JSON.stringify(classifyWorkspace(process.argv[2]), null, 2) + '\n');
}

module.exports = { classifyWorkspace };
