import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = process.env.DB_PATH || path.join(process.cwd(), 'data', 'genezis.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS curriculum_modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_type TEXT NOT NULL,      -- 'SEMINARIO_PERSONAL' | 'EDADES' | 'NAZARENO_ESPECIAL'
  audience TEXT,                    -- 'NINOS' | 'ADOLESCENTES' | 'JOVENES' | 'JOVENES_ADULTOS' | 'ADULTOS' | NULL
  area_name TEXT NOT NULL,
  module_number INTEGER NOT NULL,
  module_title TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  module_id INTEGER NOT NULL REFERENCES curriculum_modules(id) ON DELETE CASCADE,
  lesson_number INTEGER NOT NULL,
  lesson_title TEXT NOT NULL,
  is_mandatory_apologetics BOOLEAN DEFAULT 0,
  content_nazareno TEXT,
  content_bautista TEXT,
  content_nodenom TEXT,
  personal_notes TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_lessons_module ON lessons(module_id);

CREATE TABLE IF NOT EXISTS conferences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  format_type TEXT NOT NULL,        -- 'PREDICA' | 'ESTUDIO' | 'CONFERENCIA' | 'DEBATE'
  audience TEXT NOT NULL,
  doctrinal_line TEXT NOT NULL,     -- 'NAZARENO' | 'BAUTISTA' | 'NO_DENOMINACIONAL'
  topics_json TEXT NOT NULL,
  generated_outline TEXT NOT NULL,
  slides_guide TEXT,
  dynamics_resources TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS theological_queries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  doctrinal_context TEXT,
  response_json TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Laboratorio exegético: fichas persistentes por pasaje
CREATE TABLE IF NOT EXISTS exegesis_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Auditor de ortodoxia
CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  excerpt TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`);

export const LINE_COLUMN = {
  NAZARENO: 'content_nazareno',
  BAUTISTA: 'content_bautista',
  NO_DENOMINACIONAL: 'content_nodenom',
};

export const VALID_LINES = Object.keys(LINE_COLUMN);
export const VALID_AUDIENCES = ['NINOS', 'ADOLESCENTES', 'JOVENES', 'JOVENES_ADULTOS', 'ADULTOS'];
export const VALID_FORMATS = ['PREDICA', 'ESTUDIO', 'CONFERENCIA', 'DEBATE'];
