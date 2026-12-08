import { taxFor } from './tax';

export function priceCart(items: string[]): number {
  const net = items.reduce((sum, item) => sum + unitPrice(item), 0);
  return net + taxFor(net);
}

function unitPrice(item: string): number {
  return item.startsWith('b') ? 12.5 : 4;
}
