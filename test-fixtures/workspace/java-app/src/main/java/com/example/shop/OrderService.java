package com.example.shop;

public interface OrderService {
    Order place(String sku, int quantity);

    double quote(String sku, int quantity);
}
