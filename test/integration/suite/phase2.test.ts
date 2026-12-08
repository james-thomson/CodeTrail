import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { searchTrails } from '../../../src/model/search';
import { activeEditorAt, api, javaFile, nodeByLabel, nonEmpty, pathTo, until, ws } from './util';

describe('After closing and reopening VS Code', () => {
  it('still has both trails, the active one, its position and the notes', async () => {
    const { store, activeTrail } = await api();
    assert.strictEqual(store.all().length, 2);
    const t = activeTrail()!;
    assert.strictEqual(t.question, 'How is tax applied to an order?');
    assert.deepStrictEqual(pathTo(t).slice(-2), ['PriceCalculator.total', 'PriceCalculator.unitPrice']);
    assert.deepStrictEqual(nodeByLabel(t, 'TaxRules.rateFor').notes.map((n) => n.text), ['Books (B…) are zero-rated']);
    assert.ok(nodeByLabel(t, 'PriceCalculator.total').flagged);
    const ts = store.all().find((x) => x.question.startsWith('Where does the checkout'))!;
    assert.deepStrictEqual(nodeByLabel(ts, 'taxFor').notes.map((n) => n.text), ['Tax is a flat 20% of net']);
    assert.strictEqual(nodeByLabel(ts, 'CartService.checkout').parked[0].text, 'Does preview() round the same way?');
  });

  it('finds a spot again after code moves, and marks a changed one stale instead of guessing', async () => {
    const { activeTrail } = await api();
    await vscode.workspace.openTextDocument(javaFile('PriceCalculator.java'));
    await until('Java symbols after restart', () => vscode.commands.executeCommand<unknown[]>('vscode.executeDocumentSymbolProvider', javaFile('PriceCalculator.java')), nonEmpty);

    const edit = new vscode.WorkspaceEdit();
    edit.insert(javaFile('PriceCalculator.java'), new vscode.Position(2, 0), '/** Prices. */\n// moved down\n\n');
    const rate = await vscode.workspace.openTextDocument(javaFile('TaxRules.java'));
    const line = rate.getText().split('\n').findIndex((l) => l.includes('? 0.0 : 0.2'));
    edit.replace(javaFile('TaxRules.java'), rate.lineAt(line).range, '        return 0.2;');
    assert.ok(await vscode.workspace.applyEdit(edit));
    await vscode.workspace.saveAll();
    await new Promise((r) => setTimeout(r, 2000));

    const t = activeTrail()!;
    assert.ok(await vscode.commands.executeCommand('codeTrail.openNode', nodeByLabel(t, 'PriceCalculator.total').id));
    assert.strictEqual(activeEditorAt(), 'PriceCalculator.java:7');

    const rateFor = nodeByLabel(t, 'TaxRules.rateFor');
    // The jump landed on the method name, which didn't change; a node on the edited line must go stale.
    rateFor.anchor = { ...rateFor.anchor, line: rateFor.anchor.line + 1, lineText: '        return sku.startsWith("B") ? 0.0 : 0.2;', lineInSymbol: 1 };
    assert.strictEqual(await vscode.commands.executeCommand('codeTrail.openNode', rateFor.id), false);
    assert.ok(activeTrail()!.nodes[rateFor.id].stale);
  });

  it('searches and exports', async () => {
    const { store, activeTrail } = await api();
    assert.deepStrictEqual(searchTrails(store.all(), 'zero-rated').map((r) => r.trail.question), ['How is tax applied to an order?']);
    assert.deepStrictEqual(searchTrails(store.all(), 'cartService.ts').map((r) => r.trail.question), ['Where does the checkout total get its tax?']);

    const out = vscode.Uri.joinPath(ws(), 'trail.md');
    await vscode.commands.executeCommand('codeTrail.export', activeTrail()!.id, out);
    const md = fs.readFileSync(out.fsPath, 'utf8');
    assert.match(md, /\[PriceCalculator\.total\]\(java-app\/src\/main\/java\/com\/example\/shop\/PriceCalculator\.java#L7\)/);
    assert.match(md, /Books \(B…\) are zero-rated/);
  });

  it('ends the trail with a finding and reopens it', async () => {
    const { store, activeTrail } = await api();
    const id = activeTrail()!.id;
    await vscode.commands.executeCommand('codeTrail.end', 'TaxRules.rateFor decides: 20%, books 0%.');
    assert.strictEqual(activeTrail(), undefined);
    assert.ok(store.get(id)!.endedAt);
    await vscode.commands.executeCommand('codeTrail.open', id);
    assert.strictEqual(activeTrail()!.id, id);
    assert.strictEqual(activeTrail()!.finding, 'TaxRules.rateFor decides: 20%, books 0%.');
  });
});
