/**
 * Knowledge Store — entity and relation graph persistence.
 *
 * Phase 4: CRUD operations on the entities and relations tables.
 * Stores knowledge graph extracted from conversations via heuristic NER.
 * Zero extra LLM calls.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type EntityType = "person" | "project" | "tool" | "concept" | "location" | "preference" | "fact";

export interface KnowledgeEntity {
  id: string;
  name: string;
  type: EntityType;
  properties: Record<string, unknown>;
  firstSeen: number;      // unix seconds
  lastSeen: number;
  mentionCount: number;
  confidence: number;      // 0-1
  sourceSession?: string;
}

export interface KnowledgeRelation {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  relationType: string;    // "uses", "prefers", "works_on", "located_in", etc.
  properties: Record<string, unknown>;
  confidence: number;
  firstSeen: number;
  lastSeen: number;
  mentionCount: number;
}

// --- Row types for SQLite ---

interface EntityRow {
  id: string;
  name: string;
  type: string;
  properties: string | null;
  first_seen: number;
  last_seen: number;
  mention_count: number;
  confidence: number;
  source_session: string | null;
}

interface RelationRow {
  id: string;
  source_entity_id: string;
  target_entity_id: string;
  relation_type: string;
  properties: string | null;
  confidence: number;
  first_seen: number;
  last_seen: number;
  mention_count: number;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class KnowledgeStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Upsert an entity: insert if new, or update mention_count/last_seen/properties if existing.
   * Match by name (case-insensitive) + type.
   */
  upsertEntity(opts: {
    name: string;
    type: EntityType;
    properties?: Record<string, unknown>;
    confidence?: number;
    sourceSession?: string;
  }): KnowledgeEntity {
    const now = Math.floor(Date.now() / 1000);
    const confidence = opts.confidence ?? 0.5;
    const properties = opts.properties ?? {};

    // Check for existing entity by name + type (case-insensitive)
    const existing = this.db.prepare(
      "SELECT * FROM entities WHERE name COLLATE NOCASE = ? AND type = ?",
    ).get(opts.name, opts.type) as EntityRow | undefined;

    if (existing) {
      // Merge properties
      const existingProps = safeJsonParse(existing.properties, {});
      const merged = { ...existingProps, ...properties };

      this.db.prepare(`
        UPDATE entities
        SET mention_count = mention_count + 1, last_seen = ?, properties = ?, confidence = MAX(confidence, ?)
        WHERE id = ?
      `).run(now, JSON.stringify(merged), confidence, existing.id);

      return {
        id: existing.id,
        name: existing.name,
        type: existing.type as EntityType,
        properties: merged,
        firstSeen: existing.first_seen,
        lastSeen: now,
        mentionCount: existing.mention_count + 1,
        confidence: Math.max(existing.confidence, confidence),
        sourceSession: existing.source_session ?? undefined,
      };
    }

    // Insert new entity
    const id = generateId();
    this.db.prepare(`
      INSERT INTO entities (id, name, type, properties, first_seen, last_seen, mention_count, confidence, source_session)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      opts.name,
      opts.type,
      JSON.stringify(properties),
      now,
      now,
      confidence,
      opts.sourceSession ?? null,
    );

    return {
      id,
      name: opts.name,
      type: opts.type,
      properties,
      firstSeen: now,
      lastSeen: now,
      mentionCount: 1,
      confidence,
      sourceSession: opts.sourceSession,
    };
  }

  /**
   * Get an entity by ID.
   */
  getEntity(id: string): KnowledgeEntity | undefined {
    const row = this.db.prepare("SELECT * FROM entities WHERE id = ?").get(id) as EntityRow | undefined;
    return row ? this.rowToEntity(row) : undefined;
  }

  /**
   * Find entities by name (case-insensitive LIKE search).
   */
  findByName(name: string, userId?: string): KnowledgeEntity[] {
    const sql = userId
      ? "SELECT * FROM entities WHERE name LIKE ? COLLATE NOCASE AND (source_session IS NULL OR source_session LIKE ? || '%')"
      : "SELECT * FROM entities WHERE name LIKE ? COLLATE NOCASE";
    const params = userId ? [`%${name}%`, userId] : [`%${name}%`];
    const rows = this.db.prepare(sql).all(...params) as EntityRow[];
    return rows.map(r => this.rowToEntity(r));
  }

  /**
   * Find entities by type (newest first by last_seen).
   */
  findByType(type: EntityType, limit = 20): KnowledgeEntity[] {
    const rows = this.db.prepare(
      "SELECT * FROM entities WHERE type = ? ORDER BY last_seen DESC LIMIT ?",
    ).all(type, limit) as EntityRow[];
    return rows.map(r => this.rowToEntity(r));
  }

  /**
   * Upsert a relation: insert if new, or update mention_count/last_seen if existing.
   * Match by source + target + relation_type.
   */
  upsertRelation(opts: {
    sourceEntityId: string;
    targetEntityId: string;
    relationType: string;
    properties?: Record<string, unknown>;
    confidence?: number;
  }): KnowledgeRelation {
    const now = Math.floor(Date.now() / 1000);
    const confidence = opts.confidence ?? 0.5;
    const properties = opts.properties ?? {};

    // Check for existing relation
    const existing = this.db.prepare(
      "SELECT * FROM relations WHERE source_entity_id = ? AND target_entity_id = ? AND relation_type = ?",
    ).get(opts.sourceEntityId, opts.targetEntityId, opts.relationType) as RelationRow | undefined;

    if (existing) {
      const existingProps = safeJsonParse(existing.properties, {});
      const merged = { ...existingProps, ...properties };

      this.db.prepare(`
        UPDATE relations
        SET mention_count = mention_count + 1, last_seen = ?, properties = ?, confidence = MAX(confidence, ?)
        WHERE id = ?
      `).run(now, JSON.stringify(merged), confidence, existing.id);

      return {
        id: existing.id,
        sourceEntityId: existing.source_entity_id,
        targetEntityId: existing.target_entity_id,
        relationType: existing.relation_type,
        properties: merged,
        confidence: Math.max(existing.confidence, confidence),
        firstSeen: existing.first_seen,
        lastSeen: now,
        mentionCount: existing.mention_count + 1,
      };
    }

    // Insert new relation
    const id = generateId();
    this.db.prepare(`
      INSERT INTO relations (id, source_entity_id, target_entity_id, relation_type, properties, confidence, first_seen, last_seen, mention_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      id,
      opts.sourceEntityId,
      opts.targetEntityId,
      opts.relationType,
      JSON.stringify(properties),
      confidence,
      now,
      now,
    );

    return {
      id,
      sourceEntityId: opts.sourceEntityId,
      targetEntityId: opts.targetEntityId,
      relationType: opts.relationType,
      properties,
      confidence,
      firstSeen: now,
      lastSeen: now,
      mentionCount: 1,
    };
  }

  /**
   * Get all relations involving an entity (as source or target).
   */
  getRelationsFor(entityId: string): KnowledgeRelation[] {
    const rows = this.db.prepare(
      "SELECT * FROM relations WHERE source_entity_id = ? OR target_entity_id = ?",
    ).all(entityId, entityId) as RelationRow[];
    return rows.map(r => this.rowToRelation(r));
  }

  /**
   * Get entities connected to a given entity, optionally filtered by relation type.
   */
  getRelated(entityId: string, relationType?: string): KnowledgeEntity[] {
    let relations: RelationRow[];
    if (relationType) {
      relations = this.db.prepare(
        "SELECT * FROM relations WHERE (source_entity_id = ? OR target_entity_id = ?) AND relation_type = ?",
      ).all(entityId, entityId, relationType) as RelationRow[];
    } else {
      relations = this.db.prepare(
        "SELECT * FROM relations WHERE source_entity_id = ? OR target_entity_id = ?",
      ).all(entityId, entityId) as RelationRow[];
    }

    const relatedIds = new Set<string>();
    for (const r of relations) {
      if (r.source_entity_id === entityId) {
        relatedIds.add(r.target_entity_id);
      } else {
        relatedIds.add(r.source_entity_id);
      }
    }

    const entities: KnowledgeEntity[] = [];
    for (const id of relatedIds) {
      const entity = this.getEntity(id);
      if (entity) entities.push(entity);
    }
    return entities;
  }

  /**
   * Get recently seen entities (by last_seen desc).
   */
  recentEntities(limit = 20): KnowledgeEntity[] {
    const rows = this.db.prepare(
      "SELECT * FROM entities ORDER BY last_seen DESC LIMIT ?",
    ).all(limit) as EntityRow[];
    return rows.map(r => this.rowToEntity(r));
  }

  private rowToEntity(row: EntityRow): KnowledgeEntity {
    return {
      id: row.id,
      name: row.name,
      type: row.type as EntityType,
      properties: safeJsonParse(row.properties, {}),
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      mentionCount: row.mention_count,
      confidence: row.confidence,
      sourceSession: row.source_session ?? undefined,
    };
  }

  private rowToRelation(row: RelationRow): KnowledgeRelation {
    return {
      id: row.id,
      sourceEntityId: row.source_entity_id,
      targetEntityId: row.target_entity_id,
      relationType: row.relation_type,
      properties: safeJsonParse(row.properties, {}),
      confidence: row.confidence,
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      mentionCount: row.mention_count,
    };
  }
}
