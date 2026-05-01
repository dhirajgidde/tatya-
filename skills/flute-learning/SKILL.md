---
name: "flute-learning"
version: "1.0.0"
description: "Provides lessons, tutorials, and explanations for learning to play the flute."
author: "tatya"
tags: []
---

# flute-learning

## Purpose

Provides lessons, tutorials, and explanations for learning to play the flute.

## Tools Provided

### `get_lesson`
- **Description**: Get a detailed lesson on a specific flute learning topic.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | topic | string | yes | The flute topic to learn about (e.g., 'basics', 'holding-flute', 'embouchure-basics', 'first-notes', 'reading-music', 'posture', 'finger-positions'). |

### `get_song_tutorial`
- **Description**: Get a tutorial for playing a simple song on the flute.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | song_name | string | yes | The name of the simple song to get a tutorial for (e.g., 'twinkle-twinkle', 'happy-birthday', 'ode-to-joy', 'mary-had-a-little-lamb'). |

### `explain_flute_concept`
- **Description**: Explain a specific concept related to playing the flute.
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
  | concept | string | yes | The flute concept to explain (e.g., 'chromatic-scale', 'articulation', 'vibrato', 'dynamics', 'intonation'). |

## Hooks Used

None.
