---
name: "stock-price-lookup"
version: "1.0.0"
description: "Fetch real-time stock prices, quotes, and market data for any stock symbol"
author: "tatya"
tags: ["finance","stocks","api","market"]
---

# stock-price-lookup

## Purpose

Fetch real-time stock prices, quotes, and market data for any stock symbol

## Tools Provided

### `get_stock_price`
- **Description**: Get the current stock price for a given symbol (e.g., AAPL, GOOGL, TSLA)
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | symbol | string | yes | Stock symbol (e.g., AAPL, GOOGL, TSLA, RELIANCE) |

### `get_stock_quote`
- **Description**: Get detailed stock quote including open, high, low, close, and volume
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | symbol | string | yes | Stock symbol (e.g., AAPL, GOOGL, TSLA, RELIANCE) |

### `search_stocks`
- **Description**: Search for stocks by company name or symbol
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | query | string | yes | Search query (company name or symbol) |

## Hooks Used

None.
