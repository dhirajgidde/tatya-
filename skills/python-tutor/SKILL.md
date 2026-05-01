---
name: "python-tutor"
version: "1.0.0"
description: "An interactive Python tutorial guide with lessons, examples, and concept explanations."
author: "tatya"
tags: ["education","python","programming"]
---

# python-tutor

## Purpose

An interactive Python tutorial guide with lessons, examples, and concept explanations.

## Tools Provided

### `get_python_lesson`
- **Description**: Get a detailed lesson on a specific Python topic like basics, data types, control flow, functions, etc.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | topic | string | yes | The Python topic to learn about (e.g., 'basics', 'variables', 'data-types', 'operators', 'control-flow', 'functions', 'modules', 'classes', 'file-io', 'error-handling', 'libraries') |

### `list_python_topics`
- **Description**: List all available Python tutorial topics to learn from.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|


### `get_python_example`
- **Description**: Get code examples for specific Python patterns and features.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | pattern | string | yes | The pattern to get an example for (e.g., 'hello-world', 'loops', 'functions', 'lists', 'dictionaries') |

### `explain_python_concept`
- **Description**: Get a simple explanation of any Python concept.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | concept | string | yes | The Python concept to explain (e.g., 'PEP8', 'scope', 'comprehensions', 'decorators', 'generators') |

## Hooks Used

None.
