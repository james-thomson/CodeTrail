package com.example.shop;

public final class TaxRules {
    private TaxRules() {}

    public static double taxFor(String sku, double net) {
        return net * rateFor(sku);
    }

    static double rateFor(String sku) {
        return sku.startsWith("B") ? 0.0 : 0.2;
    }
}
