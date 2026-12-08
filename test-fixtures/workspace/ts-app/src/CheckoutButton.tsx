import { handleCheckout } from './api';

export function CheckoutButton(props: { cartId: string }) {
  const onClick = () => handleCheckout(props.cartId);
  return <button onClick={onClick}>Checkout</button>;
}
