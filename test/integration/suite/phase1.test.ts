import * as assert from 'assert';
import * as vscode from 'vscode';
import { activeEditorAt, api, cursorAt, javaFile, nodeByLabel, nonEmpty, pathTo, tsFile, until } from './util';

type Loc = vscode.Location | vscode.LocationLink;
const where = (l: Loc) => {
  const uri = 'targetUri' in l ? l.targetUri : l.uri;
  const r = 'targetUri' in l ? (l.targetSelectionRange ?? l.targetRange) : l.range;
  return `${uri.path.split('/').pop()}:${r.start.line + 1}`;
};
async function lookup(cmd: string, uri: vscode.Uri, needle: string, offset = 1): Promise<string[]> {
  const e = await cursorAt(uri, needle, offset);
  const res = await until(cmd, () => vscode.commands.executeCommand<Loc[]>(cmd, uri, e.selection.active), nonEmpty);
  return res.map(where);
}
async function symbolNames(uri: vscode.Uri): Promise<string[]> {
  const syms = await until('symbols', () => vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', uri), nonEmpty);
  const out: string[] = [];
  const walk = (s: vscode.DocumentSymbol[], prefix: string) => s.forEach((x) => {
    out.push(prefix + x.name);
    walk(x.children ?? [], prefix + x.name + '/');
  });
  walk(syms, '');
  return out;
}

describe('Step 1: language lookups', () => {
  it('TypeScript: definition, references, symbols', async () => {
    assert.deepStrictEqual(await lookup('vscode.executeDefinitionProvider', tsFile('api.ts'), 'service.checkout', 9), ['cartService.ts:4']);
    const refs = await lookup('vscode.executeReferenceProvider', tsFile('pricing.ts'), 'function priceCart', 10);
    for (const r of ['cartService.ts:5', 'cartService.ts:10']) assert.ok(refs.includes(r), `refs ${refs}`);
    assert.ok((await symbolNames(tsFile('cartService.ts'))).includes('CartService/checkout'));
  });

  it('TSX: definition and symbols', async () => {
    assert.deepStrictEqual(await lookup('vscode.executeDefinitionProvider', tsFile('CheckoutButton.tsx'), 'handleCheckout(props'), ['api.ts:3']);
    assert.ok((await symbolNames(tsFile('CheckoutButton.tsx'))).includes('CheckoutButton'));
  });

  it('Java (Red Hat): definition, implementation, references, symbols', async () => {
    assert.ok(vscode.extensions.getExtension('redhat.java'), 'redhat.java is not installed');
    await vscode.extensions.getExtension('redhat.java')!.activate();
    assert.deepStrictEqual(await lookup('vscode.executeDefinitionProvider', javaFile('OrderController.java'), 'orderService.place', 14), ['OrderService.java:4']);
    assert.deepStrictEqual(await lookup('vscode.executeImplementationProvider', javaFile('OrderService.java'), 'Order place', 7), ['DefaultOrderService.java:11']);
    const refs = await lookup('vscode.executeReferenceProvider', javaFile('PriceCalculator.java'), 'double total', 8);
    for (const r of ['DefaultOrderService.java:12', 'DefaultOrderService.java:18']) assert.ok(refs.includes(r), `refs ${refs}`);
    const syms = await symbolNames(javaFile('DefaultOrderService.java'));
    assert.ok(syms.some((s) => s.startsWith('DefaultOrderService/place')), syms.join(', '));
  });
});

describe('Following a trail', () => {
  it('TypeScript: chain several levels deep, note, branch, take me back, park', async () => {
    const { store, activeTrail } = await api();
    await cursorAt(tsFile('api.ts'), 'service.checkout', 9);
    await vscode.commands.executeCommand('codeTrail.start', 'Where does the checkout total get its tax?');

    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'cartService.ts:4');
    await cursorAt(tsFile('cartService.ts'), 'priceCart(this.load(cartId));\n    return Math');
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'pricing.ts:3');
    await cursorAt(tsFile('pricing.ts'), 'taxFor(net)');
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'tax.ts:3');

    let t = activeTrail()!;
    assert.deepStrictEqual(pathTo(t), ['handleCheckout', 'CartService.checkout', 'priceCart', 'taxFor']);
    await vscode.commands.executeCommand('codeTrail.addNote', undefined, 'Tax is a flat 20% of net');

    // Branch: back at checkout, jump to load() instead.
    assert.ok(await vscode.commands.executeCommand('codeTrail.openNode', nodeByLabel(t, 'CartService.checkout').id));
    await cursorAt(tsFile('cartService.ts'), 'this.load(cartId));\n    return Math', 6);
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    t = activeTrail()!;
    assert.deepStrictEqual(pathTo(t), ['handleCheckout', 'CartService.checkout', 'CartService.load']);
    assert.strictEqual(t.children[nodeByLabel(t, 'CartService.checkout').id].length, 2, 'checkout should fork');

    await vscode.commands.executeCommand('codeTrail.park', undefined, 'Does preview() round the same way?');
    await vscode.commands.executeCommand('codeTrail.takeMeBack');
    assert.strictEqual(pathTo(activeTrail()!).pop(), 'CartService.checkout');
    assert.strictEqual(activeEditorAt(), 'cartService.ts:4');
    await store.flush();
  });

  it('Java: chain through an interface, note, flag, branch, take me back', async () => {
    const { store, activeTrail } = await api();
    await cursorAt(javaFile('OrderController.java'), 'orderService.place', 14);
    await vscode.commands.executeCommand('codeTrail.start', 'How is tax applied to an order?');

    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'OrderService.java:4');
    await vscode.commands.executeCommand('codeTrail.goToImplementation');
    assert.strictEqual(activeEditorAt(), 'DefaultOrderService.java:11');
    await cursorAt(javaFile('DefaultOrderService.java'), 'calculator.total(sku, quantity);\n        return new', 12);
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'PriceCalculator.java:4');
    await vscode.commands.executeCommand('codeTrail.toggleFlag');
    await cursorAt(javaFile('PriceCalculator.java'), 'TaxRules.taxFor', 10);
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'TaxRules.java:6');
    await cursorAt(javaFile('TaxRules.java'), 'rateFor(sku);');
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    assert.strictEqual(activeEditorAt(), 'TaxRules.java:10');
    await vscode.commands.executeCommand('codeTrail.addNote', undefined, 'Books (B…) are zero-rated');

    let t = activeTrail()!;
    assert.deepStrictEqual(pathTo(t), [
      'OrderController.placeOrder', 'OrderService.place', 'DefaultOrderService.place', 'PriceCalculator.total', 'TaxRules.taxFor', 'TaxRules.rateFor',
    ]);

    // Take me back goes to the flagged PriceCalculator.total; branch from there into unitPrice.
    await vscode.commands.executeCommand('codeTrail.takeMeBack');
    assert.strictEqual(activeEditorAt(), 'PriceCalculator.java:4');
    await cursorAt(javaFile('PriceCalculator.java'), 'unitPrice(sku) *');
    await vscode.commands.executeCommand('codeTrail.goToDefinition');
    t = activeTrail()!;
    assert.deepStrictEqual(pathTo(t).slice(-2), ['PriceCalculator.total', 'PriceCalculator.unitPrice']);
    assert.strictEqual(t.children[nodeByLabel(t, 'PriceCalculator.total').id].length, 2);
    await vscode.commands.executeCommand('codeTrail.addNote', undefined, 'Unit price is hard-coded');
    await store.flush();
    assert.strictEqual(store.all().length, 2);
  });
});
