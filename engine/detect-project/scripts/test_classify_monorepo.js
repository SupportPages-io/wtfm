#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { classifyMonorepo } = require('./classify_monorepo.js');

function withTmpRepo(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtfm-mono-test-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
    }
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 1. Standard single-app repo at root -> []
withTmpRepo({
  'package.json': { name: 'single-web', dependencies: { next: '15.0.0', react: '19.0.0' } },
  'src/app/page.tsx': 'export default function Page() { return <main>Hi</main>; }'
}, (dir) => {
  const res = classifyMonorepo(dir, 'acme-web');
  assert.deepStrictEqual(res, [], 'single-app repo should not emit monorepo sub-surfaces');
});

// 2. LocalSend-style monorepo: Flutter mobile app in app/, library in common/
withTmpRepo({
  'README.md': '# LocalSend',
  'app/pubspec.yaml': 'name: localsend_app\ndependencies:\n  flutter:\n    sdk: flutter\n',
  'common/Cargo.toml': '[package]\nname = "common"\nversion = "0.1.0"\n'
}, (dir) => {
  const res = classifyMonorepo(dir, 'localsend-localsend');
  assert.strictEqual(res.length, 1, 'should detect single sub-app when root has no UI');
  assert.strictEqual(res[0].subpath, 'app');
  assert.strictEqual(res[0].surface, 'mobile');
});

// 3. Multi-surface monorepo: apps/web (Next.js) + apps/mobile (Expo) + packages/shared (library)
withTmpRepo({
  'package.json': { private: true, workspaces: ['apps/*', 'packages/*'] },
  'apps/web/package.json': { name: 'web', dependencies: { next: '15.0.0', react: '19.0.0' } },
  'apps/web/src/page.tsx': 'export default function Home() { return <div>Web</div>; }',
  'apps/mobile/package.json': { name: 'mobile', dependencies: { expo: '52.0.0', 'react-native': '0.76.0' } },
  'packages/shared/package.json': { name: 'shared', main: 'index.js' },
  'packages/shared/index.js': 'module.exports = {};'
}, (dir) => {
  const res = classifyMonorepo(dir, 'acme-platform');
  assert.strictEqual(res.length, 2, 'should detect both web and mobile sub-apps');
  assert.deepStrictEqual(
    res.map(r => [r.subpath, r.surface]),
    [['apps/mobile', 'mobile'], ['apps/web', 'web']]
  );
});

console.log('test_classify_monorepo: all 3 scenarios passed');
