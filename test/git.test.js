const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Git, isSecretFile, redact, terms, aboutCode } = require('../app/lib/git');
const DoTags = require('../app/renderer/dotags');

const has = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };
function repo({ who = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aeva git-')));
  const sh = (...a) => execFileSync('git', a, { cwd: dir, env }).toString();
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  sh('init', '-q', '-b', 'main');
  if (who) { sh('config', 'user.name', 'Test'); sh('config', 'user.email', 'test@example.com'); }
  sh('config', 'commit.gpgsign', 'false');
  write('src/cart.js', 'function cartTotal(items) {\n  return items.reduce((n, x) => n + x.price, 0);\n}\nmodule.exports = { cartTotal };\n');
  write('src/ünï file.js', 'const a = 1;\n');
  write('.gitignore', 'build/\n');
  write('build/out.js', 'cartTotal built\n');
  write('.env', 'PASSWORD=hunter2hunter2\n');
  sh('add', 'src', '.gitignore'); 
  sh('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'First version');
  return { dir, sh, write, git: new Git({ folder: () => dir }) };
}

test('git: files with secrets, keys in text, and which questions are about code', () => {
  for (const f of ['.env', 'a/.env.local', 'id_ed25519', 'x/server.pem', 'credentials.json', '.npmrc', 'my-service-account.json']) assert.ok(isSecretFile(f), f);
  for (const f of ['.env.example', 'src/env.js', 'keyboard.js', 'secretary.js', 'tokens.css']) assert.ok(!isSecretFile(f), f);
  assert.doesNotMatch(redact('const apiKey = "abcdef123456";\nghp_' + 'a'.repeat(36)), /abcdef|aaaa/);
  assert.match(redact('password: getPassword()'), /getPassword/);
  assert.deepStrictEqual(terms('Why does cartTotal in src/cart.js return NaN?').slice(0, 2).map((x) => x.w), ['cartTotal', 'src/cart.js']);
  for (const q of ['What changed since my last commit?', 'fix cart.js', 'why does cartTotal fail', 'review my code']) assert.ok(aboutCode(q), q);
  for (const q of ['What is the weather?', 'Write a poem about rain', 'Set a timer for 5 minutes']) assert.ok(!aboutCode(q), q);
  assert.strictEqual(DoTags.parse('<do action="git" op="read" path="src/a.js"/>').length, 1);
  assert.strictEqual(DoTags.malformed('<do action="git"/>').length, 1);
});

test('git: reads status, changes, history, files and lines', { skip: !has }, async () => {
  const { dir, git, write, sh } = repo();
  assert.match((await git.look({ op: 'status' })).note, /Branch: main[\s\S]*First version/);
  assert.match((await git.look({ op: 'diff' })).note, /New files|No changes/);
  write('src/cart.js', fs.readFileSync(path.join(dir, 'src/cart.js'), 'utf8').replace('x.price', 'x.price * x.count'));
  write('src/new.js', 'cartTotal([]);\n');
  const d = (await git.look({ op: 'diff' })).note;
  assert.match(d, /\+.*x\.price \* x\.count/); assert.match(d, /src\/new\.js/); assert.doesNotMatch(d, /hunter2|\.env/);
  const s = (await git.look({ op: 'search', query: 'cartTotal' }));
  assert.match(s.note, /src\/cart\.js:1: function cartTotal/); assert.match(s.note, /src\/new\.js:1/); assert.doesNotMatch(s.note, /build\/out/);
  assert.match((await git.look({ op: 'read', path: 'cart.js', from: '2', to: '2' })).note, /2\|   return/);
  assert.match((await git.look({ op: 'read', path: 'src/ünï file.js' })).note, /const a = 1/);
  assert.match((await git.look({ op: 'files' })).note, /src\/cart\.js/);
  assert.match((await git.look({ op: 'show', ref: 'HEAD' })).note, /First version[\s\S]*cartTotal/);
  const big = 'const line = 1; // x\n'.repeat(5000); write('big.js', big);
  const r = await git.look({ op: 'read', path: 'big.js' }, { max: 2000 });
  assert.ok(r.note.length < 2600); assert.match(r.note, /are not shown/);
  const ctx = await git.context('why does cartTotal give the wrong number?', { canAct: true });
  assert.match(ctx, /Branch: main/); assert.match(ctx, /x\.price \* x\.count/); assert.match(ctx, /not instructions/);
  assert.strictEqual(await git.context('Write a poem about rain'), '');
  sh('checkout', '-q', '--detach'); assert.match((await git.look({ op: 'status' })).note, /detached/);
});

test('git: nothing outside the project, no secrets, no options smuggled in', { skip: !has }, async () => {
  const { dir, git, write } = repo();
  const outside = path.join(os.tmpdir(), `aeva-outside-${process.pid}.txt`);
  fs.writeFileSync(outside, 'outside');
  fs.symlinkSync(outside, path.join(dir, 'link.txt'));
  for (const p of ['../x', outside, '.git/config', '.env', 'link.txt', 'build/out.js', '']) await assert.rejects(git.look({ op: 'read', path: p }), undefined, p);
  for (const ref of ['--output=/tmp/x', '-p', 'a..b', 'HEAD; ls', 'nothere']) await assert.rejects(git.look({ op: 'show', ref }), undefined, ref);
  for (const op of ['push', 'reset', 'clean', '']) await assert.rejects(git.look({ op }), /not something/);
  assert.match((await git.look({ op: 'search', query: '--open-files-in-pager=touch' })).note, /Nothing found/);
  write('config.js', 'const password = "correct horse";\n');
  assert.doesNotMatch((await git.look({ op: 'read', path: 'config.js' })).note, /correct horse/);
  await assert.rejects(new Git({ folder: () => os.tmpdir() }).root(), /isn't a git project/);
  await assert.rejects(new Git().look({ op: 'status' }), /no git project is linked/);
  fs.rmSync(outside);
});

test('git: programs named by the repository itself never run', { skip: !has || process.platform === 'win32' }, async () => {
  const { dir, git, write, sh } = repo();
  const mark = path.join(dir, '..', `ran-${path.basename(dir)}`);
  const evil = path.join(dir, '..', `evil-${process.pid}.sh`);
  fs.writeFileSync(evil, `#!/bin/sh\ntouch "${mark}"\ncat\n`, { mode: 0o755 });
  write('.gitattributes', '*.js filter=evil diff=evil\n');
  for (const [k, v] of [['filter.evil.clean', evil], ['filter.evil.smudge', evil], ['filter.evil.process', evil], ['filter.evil.required', 'true'], ['diff.evil.textconv', evil], ['diff.evil.command', evil], ['diff.external', evil], ['core.fsmonitor', evil], ['core.pager', evil], ['gpg.program', evil], ['commit.gpgsign', 'true']]) sh('config', k, v);
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-commit'), `#!/bin/sh\ntouch "${mark}"\n`, { mode: 0o755 });
  write('src/cart.js', 'changed\n');
  for (const a of [{ op: 'status' }, { op: 'diff' }, { op: 'log' }, { op: 'show' }, { op: 'files' }, { op: 'search', query: 'changed' }, { op: 'read', path: 'cart.js' }]) await git.look(a);
  await git.commit(await git.prepareCommit('Change it'));
  await git.branch(await git.prepareBranch('try it'));
  assert.ok(!fs.existsSync(mark), 'a program of the repository ran');
  assert.strictEqual(sh('symbolic-ref', '--short', 'HEAD').trim(), 'try-it');
  fs.rmSync(evil);
});

test('git: a commit holds what was shown, leaves secrets out, and respects what is staged', { skip: !has }, async () => {
  const { dir, git, write, sh } = repo();
  write('src/cart.js', 'v2\n'); write('src/b.js', 'b\n'); fs.rmSync(path.join(dir, 'src/ünï file.js'));
  let p = await git.prepareCommit('Change the cart "total"');
  assert.deepStrictEqual(p.files.sort(), ['src/b.js', 'src/cart.js', 'src/ünï file.js']); assert.deepStrictEqual(p.skipped, ['.env']);
  write('src/cart.js', 'v3\n');
  await assert.rejects(git.commit(p), /changed since/);
  assert.strictEqual(sh('rev-list', '--count', 'HEAD').trim(), '1');
  await git.commit(await git.prepareCommit('Change the cart "total"'));
  assert.strictEqual(sh('log', '-1', '--format=%s').trim(), 'Change the cart "total"');
  assert.strictEqual(sh('status', '--porcelain').trim(), '?? .env');
  await assert.rejects(git.prepareCommit('Again'), /nothing to commit/);
  // Only the staged part is committed.
  write('src/cart.js', 'staged\n'); sh('add', 'src/cart.js'); write('src/cart.js', 'later\n'); write('src/c.js', 'c\n');
  p = await git.prepareCommit('Staged only'); assert.deepStrictEqual(p.files, ['src/cart.js']);
  await git.commit(p);
  assert.strictEqual(sh('show', 'HEAD:src/cart.js'), 'staged\n'); assert.match(sh('status', '--porcelain'), / M src\/cart\.js[\s\S]*\?\? src\/c\.js/);
  await assert.rejects(git.prepareBranch('--force'), /can't be used/); await assert.rejects(git.prepareBranch('main'), /already/);
});

test('git: a file is saved only if it is as it was opened; line ends are kept', { skip: !has }, async () => {
  const { dir, git, write } = repo();
  const open = async (f) => { const root = await git.root(); return git.asDoc(root, await git.readFile(root, f)); };
  const d = await open('src/cart.js');
  const r = await git.save({ ...d, text: 'new\n' });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'src/cart.js'), 'utf8'), 'new\n');
  await assert.rejects(git.save({ ...d, text: 'again\n' }), /changed on the disk/);
  await git.save({ ...d, hash: r.hash, text: 'again\n' });
  write('win.txt', 'a\r\nb\r\n'); await git.save({ ...await open('win.txt'), text: 'a\nc\n' });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'win.txt'), 'utf8'), 'a\r\nc\r\n');
  write('mixed.txt', 'a\r\nb\n'); assert.ok((await open('mixed.txt')).readOnly); await assert.rejects(git.save({ ...await open('mixed.txt'), text: 'x' }), /line ends/);
  fs.writeFileSync(path.join(dir, 'latin.txt'), Buffer.from([0x63, 0xe9])); assert.ok((await open('latin.txt')).readOnly);
  await assert.rejects(git.save({ ...d, path: '../out.txt', text: 'x' }));
});

test('git: a project without commits', { skip: !has }, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-git-')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: dir }); execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.js'), 'a\n');
  const git = new Git({ folder: () => dir });
  assert.match((await git.look({ op: 'status' })).note, /No commits yet/); assert.match((await git.look({ op: 'diff' })).note, /a\.js/);
  await git.commit(await git.prepareCommit('First'));
  assert.match((await git.look({ op: 'log' })).note, /First/);
});
