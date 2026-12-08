package com.example.shop;

public class DefaultOrderService implements OrderService {
    private final PriceCalculator calculator;

    public DefaultOrderService(PriceCalculator calculator) {
        this.calculator = calculator;
    }

    @Override
    public Order place(String sku, int quantity) {
        double total = calculator.total(sku, quantity);
        return new Order(sku, quantity, total);
    }

    @Override
    public double quote(String sku, int quantity) {
        return calculator.total(sku, quantity);
    }
}
