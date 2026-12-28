
import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!url || !authToken) {
  throw new Error(
    'Faltan TURSO_DATABASE_URL o TURSO_AUTH_TOKEN en las variables de entorno.'
  );
}

export const db = createClient({
  url,
  authToken,
});

export async function initDb() {
  await db.execute('PRAGMA foreign_keys = ON');

  const schema = [
    `CREATE TABLE IF NOT EXISTS curriculum_modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_type TEXT NOT NULL,
      audience TEXT,
      area_name TEXT NOT NULL,
      module_number INTEGER NOT NULL,
      module_title TEXT NOT NULL,
      description TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS lessons (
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
    )`,

    `CREATE INDEX IF NOT EXISTS idx_lessons_module
      ON lessons(module_id)`,

    `CREATE TABLE IF NOT EXISTS conferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      format_type TEXT NOT NULL,
      audience TEXT NOT NULL,
      doctrinal_line TEXT NOT NULL,
      topics_json TEXT NOT NULL,
      generated_outline TEXT NOT NULL,
      slides_guide TEXT,
      dynamics_resources TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS theological_queries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      doctrinal_context TEXT,
      response_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS exegesis_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      excerpt TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    )`
  ];

  for (const sql of schema) {
    await db.execute(sql);
  }

  console.log('✔ Base de datos Turso inicializada.');
}

export const LINE_COLUMN = {
  NAZARENO: 'content_nazareno',
  BAUTISTA: 'content_bautista',
  NO_DENOMINACIONAL: 'content_nodenom',
};

export const VALID_LINES = Object.keys(LINE_COLUMN);

export const VALID_AUDIENCES = [
  'NINOS',
  'ADOLESCENTES',
  'JOVENES',
  'JOVENES_ADULTOS',
  'ADULTOS',
];

export const VALID_FORMATS = [
  'PREDICA',
  'ESTUDIO',
  'CONFERENCIA',
  'DEBATE',
];
