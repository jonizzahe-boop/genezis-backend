
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  db,
  initDb,
  LINE_COLUMN,
  VALID_LINES,
  VALID_AUDIENCES,
  VALID_FORMATS,
} from './src/db.js';

import { seedIfEmpty } from './src/seed.js';
import {
  generateText,
  generateJson,
  HttpError,
  modelName,
} from './src/ai.js';

import * as P from './src/prompts.js';
import { markdownToDocx, safeFilename } from './src/docx-export.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '2mb' }));

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const bad = (msg) => new HttpError(400, msg);

// ─────────── CORS ───────────

const ALLOWED = (process.env.ALLOWED_ORIGIN || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use('/api', (req, res, next) => {
  const origin = req.get('origin');

  if (origin && ALLOWED.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-access-key',
    );
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS',
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition',
    );
  }

  if (req.method === 'OPTIONS') return res.sendStatus(204);

  next();
});

// ─────────── Acceso opcional ───────────

app.use('/api', (req, res, next) => {
  const key = process.env.ACCESS_KEY;

  if (!key || req.path === '/health') return next();

  if (req.get('x-access-key') === key) return next();

  res.status(401).json({ error: 'Clave de acceso requerida' });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    model: modelName,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    accessKeyRequired: Boolean(process.env.ACCESS_KEY),
    database: 'Turso',
  });
});

// ─────────── Utilidades ───────────

const normLine = (v) =>
  VALID_LINES.includes(v) ? v : 'NO_DENOMINACIONAL';

async function lessonRow(id) {
  const result = await db.execute({
    sql: `SELECT
      l.*,
      m.category_type,
      m.audience,
      m.area_name,
      m.module_number,
      m.module_title,
      m.description
      FROM lessons l
      JOIN curriculum_modules m ON m.id = l.module_id
      WHERE l.id = ?`,
    args: [id],
  });

  const row = result.rows[0];

  if (!row) throw new HttpError(404, 'Clase no encontrada');

  return row;
}

function effectiveLine(row, requested) {
  if (row.category_type === 'SEMINARIO_PERSONAL') {
    return 'NO_DENOMINACIONAL';
  }

  if (row.category_type === 'NAZARENO_ESPECIAL') {
    return 'NAZARENO';
  }

  return normLine(requested);
}

function effectiveAudience(row) {
  if (row.category_type === 'EDADES') return row.audience;

  return row.category_type === 'NAZARENO_ESPECIAL'
    ? 'ADULTOS'
    : 'SEMINARIO';
}

const inflight = new Map();

async function generateLesson(row, line) {
  const key = `${row.id}:${line}`;

  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    const audience = effectiveAudience(row);

    const text = await generateText({
      system: P.buildSystem({ line, audience }),
      prompt: P.lessonPrompt({
        lesson: row,
        module: row,
        audience,
        line,
      }),
    });

    await db.execute({
      sql: `UPDATE lessons
        SET ${LINE_COLUMN[line]} = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      args: [text, row.id],
    });

    return text;
  })().finally(() => inflight.delete(key));

  inflight.set(key, job);

  return job;
}

function lessonPayload(row, line, content, generated) {
  return {
    id: Number(row.id),
    title: row.lesson_title,
    module: row.module_title,
    area: row.area_name,
    category: row.category_type,
    audience: row.audience,
    mandatory: Boolean(row.is_mandatory_apologetics),
    line,
    lineLocked: row.category_type !== 'EDADES',
    content,
    notes: row.personal_notes || '',
    cached: !generated,
    updatedAt: row.updated_at,
  };
}

// ─────────── Currículo ───────────

const AUD_ORDER = `
  CASE m.audience
    WHEN 'NINOS' THEN 1
    WHEN 'ADOLESCENTES' THEN 2
    WHEN 'JOVENES' THEN 3
    WHEN 'JOVENES_ADULTOS' THEN 4
    WHEN 'ADULTOS' THEN 5
    ELSE 0
  END
`;

app.get('/api/curriculum/:category', wrap(async (req, res) => {
  const { category } = req.params;
  const { audience } = req.query;

  let modules;

  if (category === 'RADAR') {
    const result = await db.execute(`
      SELECT m.*
      FROM curriculum_modules m
      WHERE EXISTS (
        SELECT 1
        FROM lessons l
        WHERE l.module_id = m.id
          AND l.is_mandatory_apologetics = 1
      )
      ORDER BY ${AUD_ORDER}, m.id
    `);

    modules = result.rows;
  } else if (
    ['SEMINARIO_PERSONAL', 'EDADES', 'NAZARENO_ESPECIAL'].includes(category)
  ) {
    if (
      category === 'EDADES' &&
      !VALID_AUDIENCES.includes(audience)
    ) {
      throw bad('Audiencia no válida');
    }

    const result = await db.execute({
      sql: `SELECT m.*
        FROM curriculum_modules m
        WHERE m.category_type = ?
          AND (? IS NULL OR m.audience = ?)
        ORDER BY m.module_number, m.id`,
      args: [
        category,
        category === 'EDADES' ? audience : null,
        category === 'EDADES' ? audience : null,
      ],
    });

    modules = result.rows;
  } else {
    throw bad('Categoría no válida');
  }

  const result = [];

  for (const m of modules) {
    const lessonsResult = await db.execute({
      sql: `SELECT
        id,
        lesson_number,
        lesson_title,
        is_mandatory_apologetics,
        content_nazareno IS NOT NULL AS c_naz,
        content_bautista IS NOT NULL AS c_bau,
        content_nodenom IS NOT NULL AS c_nod,
        (personal_notes IS NOT NULL AND personal_notes != '') AS has_notes
        FROM lessons
        WHERE module_id = ?
        ORDER BY lesson_number`,
      args: [m.id],
    });

    result.push({
      id: Number(m.id),
      category: m.category_type,
      audience: m.audience,
      area: m.area_name,
      number: Number(m.module_number),
      title: m.module_title,
      description: m.description,
      lessons: lessonsResult.rows.map((l) => ({
        id: Number(l.id),
        number: Number(l.lesson_number),
        title: l.lesson_title,
        mandatory: Boolean(l.is_mandatory_apologetics),
        hasNotes: Boolean(l.has_notes),
        cached: {
          NAZARENO: Boolean(l.c_naz),
          BAUTISTA: Boolean(l.c_bau),
          NO_DENOMINACIONAL: Boolean(l.c_nod),
        },
      })),
    });
  }

  res.json(result);
}));

// ─────────── Clases ───────────

app.get('/api/lessons/:id', wrap(async (req, res) => {
  const row = await lessonRow(Number(req.params.id));
  const line = effectiveLine(row, req.query.line);

  let content = row[LINE_COLUMN[line]];
  let generated = false;

  if (!content) {
    content = await generateLesson(row, line);
    generated = true;
  }

  const updated = await lessonRow(row.id);

  res.json(lessonPayload(updated, line, content, generated));
}));

app.post('/api/lessons/:id/regenerate', wrap(async (req, res) => {
  const row = await lessonRow(Number(req.params.id));
  const line = effectiveLine(row, req.body?.line);

  const content = await generateLesson(row, line);
  const updated = await lessonRow(row.id);

  res.json(lessonPayload(updated, line, content, true));
}));

app.put('/api/lessons/:id', wrap(async (req, res) => {
  const row = await lessonRow(Number(req.params.id));
  const line = effectiveLine(row, req.body?.line);
  const { content, notes } = req.body || {};

  if (typeof content === 'string') {
    await db.execute({
      sql: `UPDATE lessons
        SET ${LINE_COLUMN[line]} = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      args: [content, row.id],
    });
  }

  if (typeof notes === 'string') {
    await db.execute({
      sql: `UPDATE lessons
        SET personal_notes = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      args: [notes, row.id],
    });
  }

  res.json({ ok: true });
}));

app.get('/api/lessons/:id/docx', wrap(async (req, res) => {
  const row = await lessonRow(Number(req.params.id));
  const line = effectiveLine(row, req.query.line);
  const content = row[LINE_COLUMN[line]];

  if (!content) throw bad('Esta clase aún no ha sido generada.');

  const notes = row.personal_notes
    ? `\n\n## Notas personales\n\n${row.personal_notes}`
    : '';

  const buf = await markdownToDocx({
    title: row.lesson_title,
    subtitle: `${row.area_name} · ${P.LINE_LABELS[line]}`,
    markdown: content + notes,
  });

  sendDocx(res, buf, `${row.lesson_title}_${line}`);
}));

function sendDocx(res, buf, name) {
  const fname = safeFilename(name) + '.docx';

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );

  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${fname}"; filename*=UTF-8''${encodeURIComponent(fname)}`,
  );

  res.send(buf);
}

// ─────────── Exportación DOCX ───────────

app.post('/api/export/docx', wrap(async (req, res) => {
  const { title, markdown, subtitle } = req.body || {};

  if (!markdown || typeof markdown !== 'string') {
    throw bad('Falta el contenido a exportar');
  }

  const buf = await markdownToDocx({
    title: title || 'GENEZIS',
    subtitle,
    markdown,
  });

  sendDocx(res, buf, title || 'genezis');
}));

// ─────────── Conferencias ───────────

function splitConference(text) {
  const grab = (a, b) => {
    const i = text.indexOf(a);
    if (i === -1) return '';

    const start = i + a.length;
    const end = b ? text.indexOf(b, start) : -1;

    return text.slice(start, end === -1 ? undefined : end).trim();
  };

  const manuscript =
    grab('===MANUSCRITO===', '===DIAPOSITIVAS===') || text.trim();

  const slides = grab('===DIAPOSITIVAS===', '===DINAMICAS===');
  const dynamics = grab('===DINAMICAS===', null);

  return { manuscript, slides, dynamics };
}

function conferencePayload(c) {
  return {
    id: Number(c.id),
    title: c.title,
    format: c.format_type,
    audience: c.audience,
    line: c.doctrinal_line,
    topics: JSON.parse(c.topics_json),
    manuscript: c.generated_outline,
    slides: c.slides_guide || '',
    dynamics: c.dynamics_resources || '',
    createdAt: c.created_at,
  };
}

app.post('/api/conferences/generate', wrap(async (req, res) => {
  const {
    title,
    format,
    audience,
    line,
    topics,
    notes,
    duration,
  } = req.body || {};

  if (!VALID_FORMATS.includes(format)) {
    throw bad('Tipo de ponencia no válido');
  }

  if (!VALID_AUDIENCES.includes(audience)) {
    throw bad('Audiencia no válida');
  }

  const cleanTopics = (Array.isArray(topics) ? topics : [])
    .map((t) => String(t).trim())
    .filter(Boolean)
    .slice(0, 12);

  if (!cleanTopics.length) throw bad('Agrega al menos un tema');

  const lineN = normLine(line);

  const text = await generateText({
    system: P.buildSystem({ line: lineN, audience }),
    prompt: P.conferencePrompt({
      title,
      format,
      audience,
      line: lineN,
      topics: cleanTopics,
      notes,
      duration,
    }),
    maxOutputTokens: 24000,
  });

  const { manuscript, slides, dynamics } = splitConference(text);

  const h1 = manuscript.match(/^#\s+(.+)$/m);

  const finalTitle =
    (title && title.trim()) ||
    (h1 && h1[1].trim()) ||
    cleanTopics[0];

  const info = await db.execute({
    sql: `INSERT INTO conferences (
      title,
      format_type,
      audience,
      doctrinal_line,
      topics_json,
      generated_outline,
      slides_guide,
      dynamics_resources
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      finalTitle,
      format,
      audience,
      lineN,
      JSON.stringify(cleanTopics),
      manuscript,
      slides,
      dynamics,
    ],
  });

  const id = Number(info.lastInsertRowid);

  const saved = await db.execute({
    sql: 'SELECT * FROM conferences WHERE id = ?',
    args: [id],
  });

  res.json(conferencePayload(saved.rows[0]));
}));

app.get('/api/conferences', wrap(async (req, res) => {
  const result = await db.execute(`
    SELECT
      id,
      title,
      format_type,
      audience,
      doctrinal_line,
      created_at
    FROM conferences
    ORDER BY id DESC
    LIMIT 100
  `);

  res.json(result.rows.map((r) => ({
    id: Number(r.id),
    title: r.title,
    format: r.format_type,
    audience: r.audience,
    line: r.doctrinal_line,
    createdAt: r.created_at,
  })));
}));

app.get('/api/conferences/:id', wrap(async (req, res) => {
  const result = await db.execute({
    sql: 'SELECT * FROM conferences WHERE id = ?',
    args: [Number(req.params.id)],
  });

  const c = result.rows[0];

  if (!c) throw new HttpError(404, 'Conferencia no encontrada');

  res.json(conferencePayload(c));
}));

app.put('/api/conferences/:id', wrap(async (req, res) => {
  const { manuscript, slides, dynamics } = req.body || {};

  const result = await db.execute({
    sql: 'SELECT id FROM conferences WHERE id = ?',
    args: [Number(req.params.id)],
  });

  const c = result.rows[0];

  if (!c) throw new HttpError(404, 'Conferencia no encontrada');

  await db.execute({
    sql: `UPDATE conferences
      SET generated_outline = COALESCE(?, generated_outline),
          slides_guide = COALESCE(?, slides_guide),
          dynamics_resources = COALESCE(?, dynamics_resources)
      WHERE id = ?`,
    args: [
      manuscript ?? null,
      slides ?? null,
      dynamics ?? null,
      c.id,
    ],
  });

  res.json({ ok: true });
}));

app.delete('/api/conferences/:id', wrap(async (req, res) => {
  await db.execute({
    sql: 'DELETE FROM conferences WHERE id = ?',
    args: [Number(req.params.id)],
  });

  res.json({ ok: true });
}));

app.get('/api/conferences/:id/docx', wrap(async (req, res) => {
  const result = await db.execute({
    sql: 'SELECT * FROM conferences WHERE id = ?',
    args: [Number(req.params.id)],
  });

  const c = result.rows[0];

  if (!c) throw new HttpError(404, 'Conferencia no encontrada');

  const md = [
    c.generated_outline,
    c.slides_guide
      ? `# Guía de diapositivas\n\n${c.slides_guide}`
      : '',
    c.dynamics_resources
      ? `# Caja de herramientas del expositor\n\n${c.dynamics_resources}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const buf = await markdownToDocx({
    title: c.title,
    subtitle:
      `${P.FORMAT_LABELS[c.format_type]} · ` +
      `${P.AUDIENCE_LABELS[c.audience]} · ` +
      `${P.LINE_LABELS[c.doctrinal_line]}`,
    markdown: md,
  });

  sendDocx(res, buf, c.title);
}));

// ─────────── Dudas y preguntas ───────────

app.post('/api/questions', wrap(async (req, res) => {
  const { question, context, audience, line } = req.body || {};

  if (!question || !String(question).trim()) {
    throw bad('Escribe la pregunta');
  }

  const lineN = normLine(line);

  const aud = VALID_AUDIENCES.includes(audience)
    ? audience
    : 'SEMINARIO';

  const data = await generateJson({
    system: P.buildSystem({
      line: lineN,
      audience: aud,
      markdown: false,
    }),
    prompt: P.questionPrompt({
      question: String(question).trim(),
      context,
      audience: aud,
      line: lineN,
    }),
    maxOutputTokens: 12000,
  });

  const clean = {
    exegesis: String(data.exegesis || ''),
    patristica: String(data.patristica || ''),
    confesiones: String(data.confesiones || ''),
    alertas_herejia: String(data.alertas_herejia || ''),
    fuentes: String(data.fuentes || ''),
  };

  const cleanQuestion = String(question).trim();

  const info = await db.execute({
    sql: `INSERT INTO theological_queries
      (question, doctrinal_context, response_json)
      VALUES (?, ?, ?)`,
    args: [
      cleanQuestion,
      lineN,
      JSON.stringify(clean),
    ],
  });

  res.json({
    id: Number(info.lastInsertRowid),
    question: cleanQuestion,
    line: lineN,
    ...clean,
  });
}));

app.get('/api/questions', wrap(async (req, res) => {
  const result = await db.execute(`
    SELECT id, question, doctrinal_context, created_at
    FROM theological_queries
    WHERE doctrinal_context != 'TUTOR'
    ORDER BY id DESC
    LIMIT 50
  `);

  res.json(result.rows);
}));

app.get('/api/questions/:id', wrap(async (req, res) => {
  const result = await db.execute({
    sql: 'SELECT * FROM theological_queries WHERE id = ?',
    args: [Number(req.params.id)],
  });

  const r = result.rows[0];

  if (!r) throw new HttpError(404, 'Consulta no encontrada');

  res.json({
    id: Number(r.id),
    question: r.question,
    line: r.doctrinal_context,
    createdAt: r.created_at,
    ...JSON.parse(r.response_json),
  });
}));

// ─────────── Tutor conversacional ───────────

app.post('/api/tutor', wrap(async (req, res) => {
  const question = String(req.body?.question || '').trim();

  if (!question) throw bad('Escribe tu pregunta');

  const result = await db.execute(`
    SELECT
      l.id,
      m.area_name,
      m.module_title,
      l.lesson_title
    FROM lessons l
    JOIN curriculum_modules m ON m.id = l.module_id
    WHERE m.category_type = 'SEMINARIO_PERSONAL'
    ORDER BY m.module_number, l.lesson_number
  `);

  const rows = result.rows;

  const index = rows
    .map((r) =>
      `${r.id} | ${r.area_name} | ${r.module_title} | ${r.lesson_title}`,
    )
    .join('\n');

  const data = await generateJson({
    system: P.buildSystem({
      line: 'NO_DENOMINACIONAL',
      audience: 'SEMINARIO',
      markdown: false,
    }),
    prompt: P.tutorPrompt({ question, index }),
    maxOutputTokens: 10000,
  });

  const byId = new Map(rows.map((r) => [Number(r.id), r]));

  const cards = (Array.isArray(data.cards) ? data.cards : [])
    .map((c) => ({
      id: Number(c.lesson_id),
      why: String(c.why || ''),
    }))
    .filter((c) => byId.has(c.id))
    .slice(0, 4)
    .map((c) => ({
      lesson_id: c.id,
      why: c.why,
      area: byId.get(c.id).area_name,
      module: byId.get(c.id).module_title,
      title: byId.get(c.id).lesson_title,
    }));

  const answer = String(data.answer || '');

  await db.execute({
    sql: `INSERT INTO theological_queries
      (question, doctrinal_context, response_json)
      VALUES (?, ?, ?)`,
    args: [
      question,
      'TUTOR',
      JSON.stringify({ answer, cards }),
    ],
  });

  res.json({ answer, cards });
}));

// ─────────── Laboratorio exegético ───────────

app.post('/api/exegesis', wrap(async (req, res) => {
  const reference = String(req.body?.reference || '').trim();
  const passage = String(req.body?.passage || '').trim();

  if (!reference) {
    throw bad('Indica el pasaje (ej. Juan 1:1-5)');
  }

  const data = await generateJson({
    system: P.buildSystem({
      line: 'NO_DENOMINACIONAL',
      audience: 'SEMINARIO',
      markdown: false,
    }),
    prompt: P.exegesisPrompt({ reference, passage }),
    maxOutputTokens: 14000,
  });

  const info = await db.execute({
    sql: `INSERT INTO exegesis_notes
      (reference, response_json)
      VALUES (?, ?)`,
    args: [
      data.referencia || reference,
      JSON.stringify(data),
    ],
  });

  res.json({
    id: Number(info.lastInsertRowid),
    ...data,
  });
}));

app.get('/api/exegesis', wrap(async (req, res) => {
  const result = await db.execute(`
    SELECT id, reference, created_at
    FROM exegesis_notes
    ORDER BY id DESC
    LIMIT 100
  `);

  res.json(result.rows);
}));

app.get('/api/exegesis/:id', wrap(async (req, res) => {
  const result = await db.execute({
    sql: 'SELECT * FROM exegesis_notes WHERE id = ?',
    args: [Number(req.params.id)],
  });

  const r = result.rows[0];

  if (!r) throw new HttpError(404, 'Ficha no encontrada');

  res.json({
    id: Number(r.id),
    ...JSON.parse(r.response_json),
  });
}));

app.delete('/api/exegesis/:id', wrap(async (req, res) => {
  await db.execute({
    sql: 'DELETE FROM exegesis_notes WHERE id = ?',
    args: [Number(req.params.id)],
  });

  res.json({ ok: true });
}));

// ─────────── Auditor de ortodoxia ───────────

app.post('/api/audit', wrap(async (req, res) => {
  const text = String(req.body?.text || '').trim();

  if (text.length < 80) {
    throw bad('Pega un texto más largo para auditar (mínimo ~80 caracteres)');
  }

  if (text.length > 40000) {
    throw bad('El texto es demasiado largo (máximo 40 000 caracteres)');
  }

  const line = normLine(req.body?.line);

  const data = await generateJson({
    system: P.buildSystem({
      line,
      audience: 'SEMINARIO',
      markdown: false,
    }),
    prompt: P.auditPrompt({ text, line }),
    maxOutputTokens: 14000,
  });

  await db.execute({
    sql: `INSERT INTO audits (excerpt, response_json)
      VALUES (?, ?)`,
    args: [
      text.slice(0, 300),
      JSON.stringify(data),
    ],
  });

  res.json(data);
}));

// ─────────── Estáticos y errores ───────────

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'Ruta no encontrada' });
  }

  const index = path.join(__dirname, 'public', 'index.html');

  if (fs.existsSync(index)) return res.sendFile(index);

  res.json({
    ok: true,
    service: 'GENEZIS API',
    health: '/api/health',
  });
});

app.use((err, req, res, next) => {
  const status =
    err.status && Number.isInteger(err.status)
      ? err.status
      : 500;

  if (status >= 500) console.error(err);

  res.status(status).json({
    error: err.message || 'Error interno',
  });
});

// ─────────── Inicio seguro del servidor ───────────

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  try {
    console.log('Conectando con Turso...');

    await initDb();

    console.log('Sincronizando currículo...');

    await seedIfEmpty(db);

    app.listen(PORT, () => {
      console.log(`\n  GENEZIS en marcha → puerto ${PORT}`);
      console.log(
        `  Base de datos: Turso ✔`,
      );
      console.log(
        `  Modelo: ${modelName} · IA ${
          process.env.GEMINI_API_KEY
            ? 'configurada ✔'
            : 'SIN CONFIGURAR (falta GEMINI_API_KEY)'
        }\n`,
      );
    });
  } catch (error) {
    console.error('\n❌ No se pudo iniciar GENEZIS:', error);
    process.exit(1);
  }
}

startServer();
