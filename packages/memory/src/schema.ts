import Database from "better-sqlite3";

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      source TEXT,
      session_key TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      metadata TEXT,
      tags TEXT DEFAULT '[]',
      importance REAL DEFAULT 0.5,
      pinned INTEGER DEFAULT 0,
      archived INTEGER DEFAULT 0,
      recall_count INTEGER DEFAULT 0,
      last_recalled INTEGER,
      distilled_from TEXT
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      embedding BLOB,
      model TEXT,
      offsets TEXT,
      FOREIGN KEY (entry_id) REFERENCES entries(id)
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      text, content='chunks', content_rowid='rowid'
    );

    CREATE TABLE IF NOT EXISTS embedding_cache (
      content_hash TEXT NOT NULL,
      embedding BLOB NOT NULL,
      model TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'openai',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (content_hash, provider)
    );

    CREATE INDEX IF NOT EXISTS idx_embedding_cache_created
      ON embedding_cache(created_at);

    CREATE INDEX IF NOT EXISTS idx_entries_created
      ON entries(created_at);

    CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
      INSERT INTO chunks_fts(rowid, text) VALUES (new.rowid, new.text);
    END;

    CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', old.rowid, old.text);
    END;
  `);

  // Migration: add provider column if missing (upgrade from old schema)
  try {
    db.exec("ALTER TABLE embedding_cache ADD COLUMN provider TEXT NOT NULL DEFAULT 'openai'");
  } catch {
    // Column already exists
  }

  // Migration: add enhanced memory columns (for existing databases)
  const newColumns = [
    "ALTER TABLE entries ADD COLUMN tags TEXT DEFAULT '[]'",
    "ALTER TABLE entries ADD COLUMN importance REAL DEFAULT 0.5",
    "ALTER TABLE entries ADD COLUMN pinned INTEGER DEFAULT 0",
    "ALTER TABLE entries ADD COLUMN archived INTEGER DEFAULT 0",
    "ALTER TABLE entries ADD COLUMN recall_count INTEGER DEFAULT 0",
    "ALTER TABLE entries ADD COLUMN last_recalled INTEGER",
    "ALTER TABLE entries ADD COLUMN distilled_from TEXT",
  ];
  for (const sql of newColumns) {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  }

  // Create indexes on enhanced memory columns (after migrations ensure columns exist)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_entries_importance ON entries(importance);
    CREATE INDEX IF NOT EXISTS idx_entries_archived ON entries(archived);
    CREATE INDEX IF NOT EXISTS idx_entries_pinned ON entries(pinned);
  `);

  // --- Cognitive Architecture Tables (Phase 0) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'user_request',
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      priority REAL NOT NULL DEFAULT 0.5,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      completed_at INTEGER,
      parent_goal_id TEXT,
      progress REAL DEFAULT 0.0,
      blocked_by TEXT,
      context TEXT DEFAULT '{}',
      session_key TEXT,
      channel_id TEXT,
      FOREIGN KEY (parent_goal_id) REFERENCES goals(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      session_key TEXT NOT NULL,
      channel_id TEXT,
      started_at INTEGER NOT NULL DEFAULT (unixepoch()),
      ended_at INTEGER,
      summary TEXT,
      outcome TEXT,
      participants TEXT DEFAULT '[]',
      goal_ids TEXT DEFAULT '[]',
      emotion_arc TEXT DEFAULT '[]',
      importance REAL DEFAULT 0.5,
      embedding BLOB
    );

    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'concept',
      properties TEXT DEFAULT '{}',
      first_seen INTEGER NOT NULL DEFAULT (unixepoch()),
      last_seen INTEGER NOT NULL DEFAULT (unixepoch()),
      mention_count INTEGER DEFAULT 1,
      confidence REAL DEFAULT 0.5,
      source_session TEXT
    );

    CREATE TABLE IF NOT EXISTS relations (
      id TEXT PRIMARY KEY,
      source_entity_id TEXT NOT NULL,
      target_entity_id TEXT NOT NULL,
      relation_type TEXT NOT NULL,
      properties TEXT DEFAULT '{}',
      confidence REAL DEFAULT 0.5,
      first_seen INTEGER NOT NULL DEFAULT (unixepoch()),
      last_seen INTEGER NOT NULL DEFAULT (unixepoch()),
      mention_count INTEGER DEFAULT 1,
      FOREIGN KEY (source_entity_id) REFERENCES entities(id) ON DELETE CASCADE,
      FOREIGN KEY (target_entity_id) REFERENCES entities(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS procedures (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      steps TEXT DEFAULT '[]',
      trigger_pattern TEXT,
      success_count INTEGER DEFAULT 0,
      failure_count INTEGER DEFAULT 0,
      last_used INTEGER,
      avg_duration_ms REAL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      source TEXT DEFAULT 'observed'
    );

    CREATE TABLE IF NOT EXISTS learning_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'feedback',
      session_key TEXT,
      description TEXT NOT NULL,
      lesson TEXT,
      confidence REAL DEFAULT 0.5,
      applied_count INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      context TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS performance_metrics (
      id TEXT PRIMARY KEY,
      cycle_id TEXT NOT NULL,
      session_key TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER NOT NULL,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      tool_calls INTEGER DEFAULT 0,
      memory_recalls INTEGER DEFAULT 0,
      confidence REAL,
      user_satisfaction REAL,
      context TEXT DEFAULT '{}'
    );

    -- Indexes for cognitive tables (Phase 0)
    CREATE INDEX IF NOT EXISTS idx_goals_status ON goals(status);
    CREATE INDEX IF NOT EXISTS idx_goals_session ON goals(session_key);
    CREATE INDEX IF NOT EXISTS idx_goals_parent ON goals(parent_goal_id);
    CREATE INDEX IF NOT EXISTS idx_episodes_session ON episodes(session_key);
    CREATE INDEX IF NOT EXISTS idx_episodes_started ON episodes(started_at);
    CREATE INDEX IF NOT EXISTS idx_entities_name ON entities(name);
    CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);
    CREATE INDEX IF NOT EXISTS idx_relations_source ON relations(source_entity_id);
    CREATE INDEX IF NOT EXISTS idx_relations_target ON relations(target_entity_id);
    CREATE INDEX IF NOT EXISTS idx_relations_type ON relations(relation_type);
    CREATE INDEX IF NOT EXISTS idx_procedures_name ON procedures(name);
    CREATE INDEX IF NOT EXISTS idx_procedures_last_used ON procedures(last_used);
    CREATE INDEX IF NOT EXISTS idx_learning_events_type ON learning_events(type);
    CREATE INDEX IF NOT EXISTS idx_learning_events_created ON learning_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_performance_metrics_cycle ON performance_metrics(cycle_id);
    CREATE INDEX IF NOT EXISTS idx_performance_metrics_session ON performance_metrics(session_key);

    -- World Model State (Phase 6)
    CREATE TABLE IF NOT EXISTS world_model_state (
      session_key TEXT PRIMARY KEY,
      user_activity TEXT DEFAULT 'active',
      user_mood TEXT DEFAULT 'neutral',
      mood_trend TEXT DEFAULT 'stable',
      interaction_count INTEGER DEFAULT 0,
      avg_response_satisfaction REAL DEFAULT 0,
      last_active_at INTEGER NOT NULL DEFAULT (unixepoch()),
      preferred_hours TEXT DEFAULT '[]',
      recent_topics TEXT DEFAULT '[]',
      active_goal_count INTEGER DEFAULT 0,
      pending_goal_descriptions TEXT DEFAULT '[]',
      frequent_tools TEXT DEFAULT '[]',
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_world_model_active ON world_model_state(last_active_at);

    -- Workflows (Feature: Event-Driven Reactive Workflows)
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      trigger_config TEXT DEFAULT '{}',
      condition TEXT,
      actions TEXT DEFAULT '[]',
      enabled INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      last_triggered_at INTEGER,
      trigger_count INTEGER DEFAULT 0,
      session_key TEXT,
      channel_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workflows_trigger_type ON workflows(trigger_type);
    CREATE INDEX IF NOT EXISTS idx_workflows_enabled ON workflows(enabled);

    -- RAG Documents (Feature: RAG Document Ingestion)
    CREATE TABLE IF NOT EXISTS rag_documents (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_type TEXT DEFAULT 'file',
      title TEXT,
      ingested_at INTEGER DEFAULT (unixepoch()),
      chunk_count INTEGER DEFAULT 0,
      metadata TEXT DEFAULT '{}',
      status TEXT DEFAULT 'active'
    );
    CREATE INDEX IF NOT EXISTS idx_rag_documents_status ON rag_documents(status);

    CREATE TABLE IF NOT EXISTS rag_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES rag_documents(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      embedding BLOB,
      model TEXT,
      chunk_index INTEGER NOT NULL,
      metadata TEXT DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_rag_chunks_document ON rag_chunks(document_id);

    -- Task Graphs (Feature: Multi-Agent Task Graphs)
    CREATE TABLE IF NOT EXISTS task_graphs (
      id TEXT PRIMARY KEY,
      goal TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at INTEGER DEFAULT (unixepoch()),
      completed_at INTEGER,
      total_input_tokens INTEGER DEFAULT 0,
      total_output_tokens INTEGER DEFAULT 0,
      session_key TEXT,
      channel_id TEXT,
      result TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_task_graphs_status ON task_graphs(status);

    CREATE TABLE IF NOT EXISTS task_nodes (
      id TEXT PRIMARY KEY,
      graph_id TEXT NOT NULL REFERENCES task_graphs(id) ON DELETE CASCADE,
      task TEXT NOT NULL,
      agent_id TEXT,
      model TEXT,
      provider TEXT,
      status TEXT DEFAULT 'pending',
      result TEXT,
      error TEXT,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      started_at INTEGER,
      completed_at INTEGER,
      node_index INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_nodes_graph ON task_nodes(graph_id);
    CREATE INDEX IF NOT EXISTS idx_task_nodes_status ON task_nodes(status);

    CREATE TABLE IF NOT EXISTS task_edges (
      id TEXT PRIMARY KEY,
      graph_id TEXT NOT NULL REFERENCES task_graphs(id) ON DELETE CASCADE,
      from_node_id TEXT NOT NULL,
      to_node_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_edges_graph ON task_edges(graph_id);

    -- Agent Threads (Feature: Persistent Agent Threads)
    CREATE TABLE IF NOT EXISTS agent_threads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      task TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      agent_id TEXT,
      channel_id TEXT NOT NULL,
      to_recipient TEXT NOT NULL,
      checkpoint_data TEXT DEFAULT '{}',
      last_run_at INTEGER,
      next_run_at INTEGER,
      schedule TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      run_count INTEGER DEFAULT 0,
      total_tokens INTEGER DEFAULT 0,
      last_result TEXT,
      error_count INTEGER DEFAULT 0,
      max_runs INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_agent_threads_status ON agent_threads(status);

    -- Healing Events (Feature: Self-Healing with Permission)
    CREATE TABLE IF NOT EXISTS healing_events (
      id TEXT PRIMARY KEY,
      error_type TEXT NOT NULL,
      error_message TEXT NOT NULL,
      error_context TEXT DEFAULT '{}',
      proposed_fix TEXT NOT NULL,
      fix_strategy TEXT DEFAULT 'retry',
      approved INTEGER,
      applied INTEGER DEFAULT 0,
      rolled_back INTEGER DEFAULT 0,
      success INTEGER,
      session_key TEXT,
      channel_id TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_healing_events_session ON healing_events(session_key);
  `);

  // RAG FTS5 virtual table (must be created after rag_chunks table)
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
      text, content='rag_chunks', content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS rag_chunks_ai AFTER INSERT ON rag_chunks BEGIN
      INSERT INTO rag_chunks_fts(rowid, text) VALUES (new.rowid, new.text);
    END;

    CREATE TRIGGER IF NOT EXISTS rag_chunks_ad AFTER DELETE ON rag_chunks BEGIN
      INSERT INTO rag_chunks_fts(rag_chunks_fts, rowid, text) VALUES('delete', old.rowid, old.text);
    END;
  `);

  // Migration: add Phase 2 episode columns (for databases created in Phase 0)
  const episodeColumns = [
    "ALTER TABLE episodes ADD COLUMN events TEXT DEFAULT '[]'",
    "ALTER TABLE episodes ADD COLUMN topics TEXT DEFAULT '[]'",
    "ALTER TABLE episodes ADD COLUMN related_episode_ids TEXT DEFAULT '[]'",
    "ALTER TABLE episodes ADD COLUMN lessons_learned TEXT DEFAULT '[]'",
  ];
  for (const sql of episodeColumns) {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  }
}
