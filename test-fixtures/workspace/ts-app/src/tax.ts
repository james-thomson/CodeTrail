export const TAX_RATE = 0.2;

export function taxFor(net: number): number {
  return net * TAX_RATE;
}
