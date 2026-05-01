---
name: "price-compare-india"
version: "1.0.0"
description: "Compare product prices across Indian e-commerce websites like Amazon India, Flipkart, Myntra, Snapdeal, Croma, and more to find the best deal"
author: "tatya"
tags: ["shopping","ecommerce","price","comparison","india"]
---

# price-compare-india

## Purpose

Compare product prices across Indian e-commerce websites like Amazon India, Flipkart, Myntra, Snapdeal, Croma, and more to find the best deal

## Tools Provided

### `compare_prices`
- **Description**: Search for a product across multiple Indian e-commerce websites and return price comparison with links. Searches Amazon India, Flipkart, Myntra, Snapdeal, Croma, and others.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | product | string | yes | Product name to search for (e.g., 'Samsung Galaxy S24', 'Sony WH-1000XM5', 'Nike Air Max') |
  | category | string | no | Product category hint (e.g., 'electronics', 'fashion', 'home', 'books') to narrow search results |

### `find_best_deal`
- **Description**: Find the absolute best deal for a product across Indian e-commerce sites. Returns only the top 3 cheapest options with direct links.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | product | string | yes | Product name to find the best deal for |
  | max_budget | string | no | Maximum budget in INR (e.g., '30000'). Only shows results within this budget. |

### `price_alert_setup`
- **Description**: Search for a product's current price and provide details needed to set up a price drop alert. Returns current prices and suggested alert thresholds.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | product | string | yes | Product name to set up a price alert for |
  | target_price | string | yes | Target price in INR at which you want to be notified (e.g., '15000') |

## Hooks Used

None.
