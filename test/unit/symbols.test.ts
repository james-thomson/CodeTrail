import * as assert from 'assert';
import { baseName, enclosingSymbols, findByPath, symbolPathAt } from '../../src/model/symbols';
import { sym } from './helpers';

// class CartService {          0
//   checkout() {               1
//     const total = 1;         2
//     return total;            3
//   }                          4
//   private handler = () => {  5
//     go();                    6
//   };                         7
// }                            8
const ts = [sym('CartService', 'Class', 0, 8, [
  sym('checkout', 'Method', 1, 4, [sym('total', 'Variable', 2, 2)]),
  sym('handler', 'Property', 5, 7),
])];

describe('symbol naming', () => {
  it('names a spot by its enclosing class and method', () => {
    assert.deepStrictEqual(symbolPathAt(ts, { line: 3, character: 4 }), ['CartService', 'checkout']);
  });
  it('ignores single-line locals', () => {
    assert.deepStrictEqual(symbolPathAt(ts, { line: 2, character: 10 }), ['CartService', 'checkout']);
  });
  it('keeps multi-line function-valued properties and variables', () => {
    assert.deepStrictEqual(symbolPathAt(ts, { line: 6, character: 4 }), ['CartService', 'handler']);
  });
  it('is empty outside every symbol', () => {
    assert.deepStrictEqual(symbolPathAt(ts, { line: 20, character: 0 }), []);
  });
  it('strips Java signatures from names', () => {
    assert.strictEqual(baseName('place(String, int) : Order'), 'place');
    assert.strictEqual(baseName('OrderService'), 'OrderService');
    const java = [sym('Svc', 'Class', 0, 20, [sym('place(String, int)', 'Method', 2, 6), sym('place(String)', 'Method', 8, 10)])];
    assert.deepStrictEqual(symbolPathAt(java, { line: 9, character: 2 }), ['Svc', 'place']);
    assert.strictEqual(findByPath(java, ['Svc', 'place']).length, 2, 'overloads are all candidates');
  });
  it('picks the smallest symbol when ranges overlap', () => {
    const overlapping = [sym('Big', 'Class', 0, 10), sym('Small', 'Function', 2, 4)];
    assert.deepStrictEqual(enclosingSymbols(overlapping, { line: 3, character: 0 }).map((s) => s.name), ['Small']);
  });
});
