// Step 1 check, run outside VS Code: asks the same language servers VS Code uses
// (Eclipse JDT LS behind the Red Hat Java extension, tsserver behind built-in TS)
// for definitions, references, implementations and document symbols on the fixtures.
//
//   node scripts/lsp-smoke.mjs ts
//   JDTLS_HOME=/path/to/jdt-language-server node scripts/lsp-smoke.mjs java
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import * as rpc from 'vscode-jsonrpc/node.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'test-fixtures', 'workspace');
const lang = process.argv[2];

function start(cmd, args, cwd) {
  const p = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  const conn = rpc.createMessageConnection(new rpc.StreamMessageReader(p.stdout), new rpc.StreamMessageWriter(p.stdin));
  conn.listen();
  return { p, conn };
}

function posOf(file, needle, offsetInNeedle = 0) {
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const c = lines[i].indexOf(needle);
    if (c >= 0) return { line: i, character: c + offsetInNeedle };
  }
  throw new Error(`${needle} not in ${file}`);
}

const short = (loc) => {
  const uri = loc.uri ?? loc.targetUri;
  const range = loc.range ?? loc.targetSelectionRange;
  return `${uri.split('/').pop()}:${range.start.line + 1}`;
};
const symTree = (syms, depth = 0) => syms.map((s) => '  '.repeat(depth) + s.name + '\n' + symTree(s.children ?? [], depth + 1)).join('');

const caps = {
  textDocument: {
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    definition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
  },
  workspace: { workspaceFolders: true },
};

let failures = 0;
function expect(label, results, wanted) {
  const got = (Array.isArray(results) ? results : results ? [results] : []).map(short);
  const ok = wanted.every((w) => got.includes(w));
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${got.join(', ') || '(none)'}${ok ? '' : `  (wanted ${wanted.join(', ')})`}`);
}

async function run(conn, folder, files, checks, initOptions) {
  const rootUri = pathToFileURL(folder).href;
  await conn.sendRequest('initialize', { processId: process.pid, rootUri, capabilities: caps, workspaceFolders: [{ uri: rootUri, name: 'fixture' }], initializationOptions: initOptions });
  conn.sendNotification('initialized', {});
  for (const f of files) {
    conn.sendNotification('textDocument/didOpen', { textDocument: { uri: pathToFileURL(f).href, languageId: f.endsWith('.java') ? 'java' : f.endsWith('x') ? 'typescriptreact' : 'typescript', version: 1, text: readFileSync(f, 'utf8') } });
  }
  await checks(conn);
}

const td = (f) => ({ uri: pathToFileURL(f).href });
async function retry(fn, ok, tries = 30) {
  let r;
  for (let i = 0; i < tries; i++) {
    r = await fn();
    if (ok(r)) return r;
    await new Promise((res) => setTimeout(res, 2000));
  }
  return r;
}
const nonEmpty = (r) => Array.isArray(r) ? r.length > 0 : !!r;

if (lang === 'ts') {
  const dir = join(root, 'ts-app');
  const f = (n) => join(dir, 'src', n);
  const files = ['api.ts', 'cartService.ts', 'pricing.ts', 'tax.ts', 'CheckoutButton.tsx'].map(f);
  const { p, conn } = start(process.execPath, [resolve('node_modules/typescript-language-server/lib/cli.mjs'), '--stdio'], dir);
  await run(conn, dir, files, async (c) => {
    const def = (file, needle, off) => retry(() => c.sendRequest('textDocument/definition', { textDocument: td(file), position: posOf(file, needle, off) }), nonEmpty);
    expect('tsx def handleCheckout', await def(f('CheckoutButton.tsx'), 'handleCheckout(props', 1), ['api.ts:3']);
    expect('ts def checkout', await def(f('api.ts'), 'service.checkout', 9), ['cartService.ts:4']);
    expect('ts def priceCart', await def(f('cartService.ts'), 'priceCart(this.load(cartId));\n'.slice(0, 9), 1), ['pricing.ts:3']);
    expect('ts def taxFor', await def(f('pricing.ts'), 'taxFor(net)', 1), ['tax.ts:3']);
    expect('ts refs priceCart', await c.sendRequest('textDocument/references', { textDocument: td(f('pricing.ts')), position: posOf(f('pricing.ts'), 'function priceCart', 10), context: { includeDeclaration: true } }), ['cartService.ts:5', 'cartService.ts:10', 'pricing.ts:3']);
    const syms = await c.sendRequest('textDocument/documentSymbol', { textDocument: td(f('cartService.ts')) });
    console.log(symTree(syms));
    const ok = syms.some((s) => s.name === 'CartService' && s.children?.some((m) => m.name === 'checkout'));
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ts symbols nested (CartService > checkout)`);
    const tsxSyms = await c.sendRequest('textDocument/documentSymbol', { textDocument: td(f('CheckoutButton.tsx')) });
    console.log(symTree(tsxSyms));
  });
  p.kill();
} else if (lang === 'java') {
  const home = process.env.JDTLS_HOME;
  const dir = join(root, 'java-app');
  const pkg = join(dir, 'src/main/java/com/example/shop');
  const f = (n) => join(pkg, n);
  const files = readdirSync(pkg).map(f);
  const launcher = readdirSync(join(home, 'plugins')).find((n) => n.startsWith('org.eclipse.equinox.launcher_'));
  const data = mkdtempSync(join(tmpdir(), 'jdtls-data-'));
  const { p, conn } = start('java', [
    '-Declipse.application=org.eclipse.jdt.ls.core.id1', '-Dosgi.bundles.defaultStartLevel=4', '-Declipse.product=org.eclipse.jdt.ls.core.product',
    '-Xmx1G', '--add-modules=ALL-SYSTEM', '--add-opens', 'java.base/java.util=ALL-UNNAMED', '--add-opens', 'java.base/java.lang=ALL-UNNAMED',
    '-jar', join(home, 'plugins', launcher), '-configuration', join(home, 'config_linux'), '-data', data,
  ], dir);
  let ready;
  const readyP = new Promise((r) => (ready = r));
  conn.onNotification('language/status', (s) => { if (s.type === 'ServiceReady' || s.type === 'Started') ready(); });
  conn.onRequest(() => null);
  conn.onNotification(() => {});
  await run(conn, dir, files, async (c) => {
    await Promise.race([readyP, new Promise((r) => setTimeout(r, 120000))]);
    const def = (file, needle, off) => retry(() => c.sendRequest('textDocument/definition', { textDocument: td(file), position: posOf(file, needle, off) }), nonEmpty);
    expect('java def place (interface)', await def(f('OrderController.java'), 'orderService.place', 14), ['OrderService.java:4']);
    expect('java impl place', await retry(() => c.sendRequest('textDocument/implementation', { textDocument: td(f('OrderService.java')), position: posOf(f('OrderService.java'), 'Order place', 7) }), nonEmpty), ['DefaultOrderService.java:11']);
    expect('java def total', await def(f('DefaultOrderService.java'), 'calculator.total', 12), ['PriceCalculator.java:4']);
    expect('java def taxFor', await def(f('PriceCalculator.java'), 'TaxRules.taxFor', 10), ['TaxRules.java:6']);
    expect('java def rateFor', await def(f('TaxRules.java'), 'rateFor(sku);', 1), ['TaxRules.java:10']);
    expect('java refs total', await retry(() => c.sendRequest('textDocument/references', { textDocument: td(f('PriceCalculator.java')), position: posOf(f('PriceCalculator.java'), 'double total', 8), context: { includeDeclaration: false } }), nonEmpty), ['DefaultOrderService.java:12', 'DefaultOrderService.java:18']);
    const syms = await c.sendRequest('textDocument/documentSymbol', { textDocument: td(f('DefaultOrderService.java')) });
    console.log(symTree(syms));
    const ok = syms.some((s) => s.name === 'DefaultOrderService' && s.children?.some((m) => m.name.startsWith('place')));
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} java symbols nested (DefaultOrderService > place)`);
  }, { extendedClientCapabilities: {} });
  p.kill();
} else {
  console.error('usage: lsp-smoke.mjs ts|java');
  process.exit(2);
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
