const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const deps = Module.createRequire(path.join(process.env.FLYDE_TEST_DEPS || path.resolve(__dirname, '../..'), 'package.json'));
const ts = deps('typescript');
const yaml = deps('yaml');
const filename = path.resolve(__dirname, '../importPaths.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.require = name => name === 'yaml' ? yaml : require(name);
loaded._compile(compiled.outputText, filename);
const { rewriteImportPaths, movedPath } = loaded.exports;
const root = path.resolve('synthetic-workspace');
const file = p => path.join(root, p);
const move = (a, b) => ({ oldPath: file(a), newPath: file(b) });
const flow = data => `# keep this comment\nnode:\n  instances:\n    - source:\n        type: file\n        data: ${data} # reference\n`;
const target = text => yaml.parse(text).node.instances[0].source.data;
test('keeps a bare file reference explicitly relative when both flows move into a dotted subtree', () => {
  const result = rewriteImportPaths(flow('ChildFlow.flyde'), file('Parent.flyde'), [
    move('Parent.flyde', 'app/Parent.flyde'),
    move('ChildFlow.flyde', 'app/.shared/ChildFlow.flyde'),
  ]);
  assert.equal(target(result), './.shared/ChildFlow.flyde');
});
test('updates a referenced file and preserves comments', () => {
  const result = rewriteImportPaths(flow('./child.flyde'), file('main.flyde'), [move('child.flyde', 'lib/child.flyde')]);
  assert.equal(target(result), './lib/child.flyde');
  assert.match(result, /# keep this comment/);
  assert.match(result, /# reference/);
});
test('updates references inside a moved referring flow', () => {
  assert.equal(target(rewriteImportPaths(flow('./child.flyde'), file('main.flyde'), [move('main.flyde', 'lib/main.flyde')])), '../child.flyde');
});
test('directory moves map descendants but not similarly named siblings', () => {
  const moves = [move('lib', 'src/lib')];
  assert.equal(target(rewriteImportPaths(flow('./lib/child.flyde'), file('main.flyde'), moves)), './src/lib/child.flyde');
  assert.equal(movedPath(file('library/child.flyde'), moves), file('library/child.flyde'));
});
test('shared directory moves keep internal relative paths unchanged', () => {
  const text = flow('./child.flyde');
  assert.equal(rewriteImportPaths(text, file('lib/main.flyde'), [move('lib', 'src/lib')]), text);
});
test('simultaneous swaps map each original target only once', () => {
  assert.equal(target(rewriteImportPaths(flow('./a.flyde'), file('main.flyde'), [move('a.flyde', 'b.flyde'), move('b.flyde', 'a.flyde')])), './b.flyde');
});
test('most-specific move overrides parent move', () => {
  assert.equal(movedPath(file('lib/child.flyde'), [move('lib', 'new'), move('lib/child.flyde', 'special.flyde')]), file('special.flyde'));
});
test('updates nested inline sources', () => {
  const text = yaml.stringify({ node: { instances: [{ source: { type: 'inline', data: { instances: [{ source: { type: 'file', data: './child.flyde' } }] } } }] } });
  const result = yaml.parse(rewriteImportPaths(text, file('main.flyde'), [move('child.flyde', 'lib/child.flyde')]));
  assert.equal(result.node.instances[0].source.data.instances[0].source.data, './lib/child.flyde');
});
test('invalid, non-flow and unchanged documents are not rewritten', () => {
  for (const text of ['node: [', 'hello', '# comment\nnode: {}\n', flow('./child.flyde')]) {
    assert.equal(rewriteImportPaths(text, file('main.flyde'), [move('unrelated', 'elsewhere')]), text);
  }
});
test('legacy import keys follow moved code files without changing package imports', () => {
  const text = '# legacy\nimports:\n  "@flyde/nodes": []\n  bob.flyde.ts: [Bob] # keep names\nnode: {}\n';
  const result = rewriteImportPaths(text, file('main.flyde'), [move('bob.flyde.ts', 'lib/bob.flyde.ts')]);
  assert.deepEqual(yaml.parse(result).imports, { '@flyde/nodes': [], './lib/bob.flyde.ts': ['Bob'] });
  assert.match(result, /# keep names/);
});
test('legacy import swaps retain both original binding lists', () => {
  const text = 'imports:\n  a.flyde: [A]\n  b.flyde: [B]\nnode: {}\n';
  const result = rewriteImportPaths(text, file('main.flyde'), [move('a.flyde', 'b.flyde'), move('b.flyde', 'a.flyde')]);
  assert.deepEqual(yaml.parse(result).imports, { './b.flyde': ['A'], './a.flyde': ['B'] });
});
