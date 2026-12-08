package com.example.shop;

public class OrderController {
    private final OrderService orderService = new DefaultOrderService(new PriceCalculator());

    public String placeOrder(String sku, int quantity) {
        Order order = orderService.place(sku, quantity);
        return "Order total: " + order.total();
    }

    public String previewOrder(String sku, int quantity) {
        return "Preview: " + orderService.quote(sku, quantity);
    }
}
