---
name: "svelte-tutorial-guide"
version: "1.0.0"
description: "Interactive Svelte.js tutorial guide with lessons, examples, and cheatsheets"
author: "tatya"
tags: ["svelte","javascript","tutorial","web","frontend"]
---

# svelte-tutorial-guide

## Purpose

Interactive Svelte.js tutorial guide with lessons, examples, and cheatsheets

## Tools Provided

### `get_svelte_lesson`
- **Description**: Get a detailed lesson on a specific Svelte topic like basics, reactivity, stores, components, etc.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | topic | string | yes | The Svelte topic to learn about (basics, reactivity, stores, components, props, events, bindings, lifecycle, transitions, animations, actions, slots, context, special-elements) |

### `list_svelte_topics`
- **Description**: List all available Svelte tutorial topics to learn from
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|


### `get_svelte_example`
- **Description**: Get code examples for specific Svelte patterns and features
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | pattern | string | yes | The pattern to get an example for (counter, todo-list, form-input, modal, data-fetching, store-usage, etc.) |

### `explain_svelte_concept`
- **Description**: Get a simple explanation of any Svelte concept
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | concept | string | yes | The Svelte concept to explain (reactive, props, stores, slots, etc.) |

### `get_svelte_cheatsheet`
- **Description**: Get a quick reference cheatsheet with common Svelte syntax and directives
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|


## Hooks Used

None.
