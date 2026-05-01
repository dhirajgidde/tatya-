---
name: "bowling-coach"
version: "1.0.0"
description: "Provides lessons, rules, scoring, and improvement tips for bowling."
author: "tatya"
tags: []
---

# bowling-coach

## Purpose

Provides lessons, rules, scoring, and improvement tips for bowling.

## Tools Provided

### `get_technique_lesson`
- **Description**: Get a detailed lesson on a specific bowling technique (e.g., 'stance', 'approach', 'release', 'follow-through').
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | technique | string | yes | The bowling technique to learn about. |

### `explain_bowling_rule`
- **Description**: Explain a specific rule of bowling (e.g., 'foul line', 'scoring a strike', 'scoring a spare', 'open frame').
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | rule | string | yes | The bowling rule to explain. |

### `get_scoring_info`
- **Description**: Get information on how bowling is scored.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|


### `get_tip_for_improvement`
- **Description**: Get a tip for improving bowling skills (e.g., 'accuracy', 'power', 'consistency').
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | focus | string | yes | The area of improvement (e.g., 'accuracy', 'power', 'consistency', 'hook'). |

## Hooks Used

None.
