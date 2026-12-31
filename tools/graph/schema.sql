PRAGMA foreign_keys = OFF;

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL,
  note_id TEXT,
  url TEXT,
  title TEXT NOT NULL,
  author TEXT,
  published_at TEXT,
  city TEXT,
  captured_at TEXT,
  stats_json TEXT
);

CREATE TABLE images (
  article_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  label TEXT,
  text TEXT,
  PRIMARY KEY (article_id, idx)
);

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT,
  district TEXT,
  kinds_json TEXT NOT NULL DEFAULT '[]',
  props_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE node_kinds (
  node_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (node_id, kind)
);

CREATE TABLE aliases (
  alias TEXT NOT NULL,
  node_id TEXT NOT NULL,
  PRIMARY KEY (alias, node_id)
);

CREATE TABLE edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src TEXT NOT NULL,
  dst TEXT NOT NULL,
  type TEXT NOT NULL,
  props_json TEXT NOT NULL DEFAULT '{}',
  article_id TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  evidence_quote TEXT,
  evidence_image INTEGER,
  UNIQUE (src, dst, type, article_id, props_json)
);

CREATE TABLE claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  field TEXT NOT NULL,
  value TEXT NOT NULL,
  article_id TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  evidence_quote TEXT,
  evidence_image INTEGER
);

CREATE INDEX idx_edges_src ON edges(src);
CREATE INDEX idx_edges_dst ON edges(dst);
CREATE INDEX idx_edges_type ON edges(type);
CREATE INDEX idx_nodes_type ON nodes(type);
CREATE INDEX idx_nodes_district ON nodes(district);
CREATE INDEX idx_claims_node ON claims(node_id);
CREATE INDEX idx_aliases_alias ON aliases(alias);
