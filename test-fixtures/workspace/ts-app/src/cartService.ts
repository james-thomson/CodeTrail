import { priceCart } from './pricing';

export class CartService {
  checkout(cartId: string): number {
    const total = priceCart(this.load(cartId));
    return Math.round(total * 100) / 100;
  }

  preview(cartId: string): number {
    return priceCart(this.load(cartId));
  }

  private load(cartId: string): string[] {
    return cartId.split(',');
  }
}
