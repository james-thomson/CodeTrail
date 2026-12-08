import { CartService } from './cartService';

export function handleCheckout(cartId: string): string {
  const service = new CartService();
  const total = service.checkout(cartId);
  return `Total: ${total}`;
}

export function handlePreview(cartId: string): number {
  return new CartService().preview(cartId);
}
