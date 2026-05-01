---
name: "book-review-generator"
version: "1.0.0"
description: "Generate book reviews in Marathi or English based on book content, summary, or plot details"
author: "tatya"
tags: ["books","review","marathi","english","writing"]
---

# book-review-generator

## Purpose

Generate book reviews in Marathi or English based on book content, summary, or plot details

## Tools Provided

### `generate_review`
- **Description**: Generate a book review based on book title, author, plot summary, and rating
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | title | string | yes | Book title |
  | author | string | yes | Book author |
  | summary | string | yes | Brief plot summary |
  | rating | number | no | Rating out of 5 or 10 |
  | themes | string | no | Key themes or genre |
  | language | string | no | Output language (marathi/english) |
  | tone | string | no | Review tone (formal/casual/enthusiastic) |

## Hooks Used

None.
