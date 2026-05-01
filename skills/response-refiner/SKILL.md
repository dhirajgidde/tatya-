---
name: "response-refiner"
version: "1.0.0"
description: "Refines generated responses for completeness, accuracy, consistency, formatting, and user intent before delivery."
author: "tatya"
tags: ["utility","internal","auto"]
---

# response-refiner

## Purpose

Refines generated responses for completeness, accuracy, consistency, formatting, and user intent before delivery.

## Tools Provided

### `refine_response`
- **Description**: Evaluates and refines a draft response for quality before sending to the user.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | draft_response | string | yes | The draft response text to be evaluated and refined. |
  | user_intent | string | yes | The original user intent or query that the response is addressing. |

## Hooks Used

None.
