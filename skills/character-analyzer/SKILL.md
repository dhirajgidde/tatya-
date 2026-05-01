---
name: "character-analyzer"
version: "1.0.0"
description: "Analyze characters, plot structure, and themes from book text excerpts or summaries"
author: "tatya"
tags: ["books","analysis","characters","plot","literature"]
---

# character-analyzer

## Purpose

Analyze characters, plot structure, and themes from book text excerpts or summaries

## Tools Provided

### `analyze_characters`
- **Description**: Extract and analyze characters from book text including their traits, roles, and relationships
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | text | string | yes | Book text or excerpt to analyze |
  | language | string | no | Output language (marathi/english) |

### `analyze_plot`
- **Description**: Analyze plot structure including introduction, rising action, climax, falling action, and resolution
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | text | string | yes | Book text or summary to analyze |
  | language | string | no | Output language (marathi/english) |

### `analyze_themes`
- **Description**: Identify and explain themes, motifs, and messages in the book text
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | text | string | yes | Book text to analyze for themes |
  | language | string | no | Output language (marathi/english) |

## Hooks Used

None.
