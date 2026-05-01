/**
 * Episode Manager — structured temporal memory.
 *
 * Phase 2: CRUD operations on the episodes table, time-based topic shift
 * detection, and date-range search. Episodes group conversation events
 * into coherent temporal units.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export interface EpisodeEvent {
  timestamp: number; // ms (JS convention)
  type: "user_message" | "assistant_response" | "tool_call" | "tool_result" | "error";
  content: string;
  metadata?: Record<string, unknown>;
}

export interface Episode {
  id: string;
  sessionKey: string;
  channelId: string;
  startedAt: number; // unix seconds
  endedAt?: number;  // unix seconds
  summary?: string;
  outcome?: string;
  events: EpisodeEvent[];
  participants: string[];
  topics: string[];
  goalIds: string[];
  emotionArc: string[];
  relatedEpisodeIds: string[];
  lessonsLearned: string[];
  importance: number;
}

// --- Row type for SQLite result ---

interface EpisodeRow {
  id: string;
  session_key: string;
  channel_id: string;
  started_at: number;
  ended_at: number | null;
  summary: string | null;
  outcome: string | null;
  events: string;
  participants: string;
  topics: string;
  goal_ids: string;
  emotion_arc: string;
  related_episode_ids: string;
  lessons_learned: string;
  importance: number;
  embedding: Buffer | null;
}

const MAX_EVENT_CONTENT_LENGTH = 500;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max) + "…";
}

export class EpisodeManager {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Create a new episode for a session.
   */
  create(sessionKey: string, channelId: string, participant?: string): Episode {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const participants = participant ? [participant] : [];

    this.db.prepare(`
      INSERT INTO episodes (id, session_key, channel_id, started_at, participants, events, topics, related_episode_ids, lessons_learned)
      VALUES (?, ?, ?, ?, ?, '[]', '[]', '[]', '[]')
    `).run(id, sessionKey, channelId, now, JSON.stringify(participants));

    return {
      id,
      sessionKey,
      channelId,
      startedAt: now,
      events: [],
      participants,
      topics: [],
      goalIds: [],
      emotionArc: [],
      relatedEpisodeIds: [],
      lessonsLearned: [],
      importance: 0.5,
    };
  }

  /**
   * Append an event to an episode's events JSON array.
   * Content is truncated to prevent unbounded growth.
   */
  addEvent(episodeId: string, event: EpisodeEvent): void {
    const row = this.db.prepare("SELECT events FROM episodes WHERE id = ?").get(episodeId) as { events: string } | undefined;
    if (!row) return;

    const events: EpisodeEvent[] = safeJsonParse(row.events, []);
    events.push({
      ...event,
      content: truncate(event.content, MAX_EVENT_CONTENT_LENGTH),
    });

    this.db.prepare("UPDATE episodes SET events = ? WHERE id = ?").run(JSON.stringify(events), episodeId);
  }

  /**
   * Close an episode, setting ended_at and optional summary/outcome.
   * If no summary is provided, uses the first user message as a title.
   */
  close(episodeId: string, summary?: string, outcome?: string): void {
    const now = Math.floor(Date.now() / 1000);

    // Auto-generate summary from first user message if not provided
    let effectiveSummary = summary;
    if (!effectiveSummary) {
      const row = this.db.prepare("SELECT events FROM episodes WHERE id = ?").get(episodeId) as { events: string } | undefined;
      if (row) {
        const events: EpisodeEvent[] = safeJsonParse(row.events, []);
        const firstUserMsg = events.find(e => e.type === "user_message");
        if (firstUserMsg) {
          effectiveSummary = truncate(firstUserMsg.content, 120);
        }
      }
    }

    this.db.prepare(`
      UPDATE episodes
      SET ended_at = ?, summary = COALESCE(?, summary), outcome = COALESCE(?, outcome)
      WHERE id = ?
    `).run(now, effectiveSummary ?? null, outcome ?? null, episodeId);
  }

  /**
   * Get the currently active (open) episode for a session.
   */
  getActive(sessionKey: string): Episode | undefined {
    const row = this.db.prepare(
      "SELECT * FROM episodes WHERE session_key = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1",
    ).get(sessionKey) as EpisodeRow | undefined;
    return row ? this.rowToEpisode(row) : undefined;
  }

  /**
   * Get an episode by ID.
   */
  get(id: string): Episode | undefined {
    const row = this.db.prepare("SELECT * FROM episodes WHERE id = ?").get(id) as EpisodeRow | undefined;
    return row ? this.rowToEpisode(row) : undefined;
  }

  /**
   * Get recent episodes for a session (most recent first).
   */
  recent(sessionKey: string, limit = 5): Episode[] {
    const rows = this.db.prepare(
      "SELECT * FROM episodes WHERE session_key = ? ORDER BY started_at DESC LIMIT ?",
    ).all(sessionKey, limit) as EpisodeRow[];
    return rows.map(r => this.rowToEpisode(r));
  }

  /**
   * Search episodes by date range (unix seconds).
   */
  searchByDateRange(from: number, to: number, sessionKey?: string): Episode[] {
    if (sessionKey) {
      const rows = this.db.prepare(
        "SELECT * FROM episodes WHERE session_key = ? AND started_at >= ? AND started_at <= ? ORDER BY started_at DESC",
      ).all(sessionKey, from, to) as EpisodeRow[];
      return rows.map(r => this.rowToEpisode(r));
    }
    const rows = this.db.prepare(
      "SELECT * FROM episodes WHERE started_at >= ? AND started_at <= ? ORDER BY started_at DESC",
    ).all(from, to) as EpisodeRow[];
    return rows.map(r => this.rowToEpisode(r));
  }

  /**
   * Determine if a new episode should start based on time gap.
   * Returns true if there's no active episode, or if the time since
   * the last event exceeds the threshold (default 30 minutes).
   */
  shouldStartNewEpisode(sessionKey: string, gapThresholdMs = 30 * 60 * 1000): boolean {
    const active = this.getActive(sessionKey);
    if (!active) return true;

    // No events yet — episode just created, don't restart
    if (active.events.length === 0) return false;

    const lastEvent = active.events[active.events.length - 1];
    const gap = Date.now() - lastEvent.timestamp;
    return gap > gapThresholdMs;
  }

  /**
   * Count message events (user + assistant) in an episode.
   */
  messageCount(episode: Episode): number {
    return episode.events.filter(
      e => e.type === "user_message" || e.type === "assistant_response",
    ).length;
  }

  private rowToEpisode(row: EpisodeRow): Episode {
    return {
      id: row.id,
      sessionKey: row.session_key,
      channelId: row.channel_id,
      startedAt: row.started_at,
      endedAt: row.ended_at ?? undefined,
      summary: row.summary ?? undefined,
      outcome: row.outcome ?? undefined,
      events: safeJsonParse(row.events, []),
      participants: safeJsonParse(row.participants, []),
      topics: safeJsonParse(row.topics, []),
      goalIds: safeJsonParse(row.goal_ids, []),
      emotionArc: safeJsonParse(row.emotion_arc, []),
      relatedEpisodeIds: safeJsonParse(row.related_episode_ids, []),
      lessonsLearned: safeJsonParse(row.lessons_learned, []),
      importance: row.importance,
    };
  }
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}
