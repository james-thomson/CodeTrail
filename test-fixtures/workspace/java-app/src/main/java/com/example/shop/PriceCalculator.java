package com.example.shop;

public class PriceCalculator {
    public double total(String sku, int quantity) {
        double net = unitPrice(sku) * quantity;
        return net + TaxRules.taxFor(sku, net);
    }

    private double unitPrice(String sku) {
        return sku.startsWith("B") ? 12.5 : 4.0;
    }
}
