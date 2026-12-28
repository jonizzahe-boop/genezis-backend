
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Las mallas viven en /curriculum.
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'curriculum');
const readTxt = (f) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r/g, '');
const lines = (txt) => txt.split('\n').map((l) => l.trim()).filter(Boolean);
const stripNum = (s) => s.replace(/^\d+\.\s+/, '');
const warnings = [];

const EXTRA_MAESTRO = {
  'Herejías sobre la Salvación': [
    'Maniqueísmo: el dualismo de Mani y su influencia en el joven Agustín',
  ],
};

const EXTRA_EDADES = {
  ADULTOS: {
    'Bibliología y Hermenéutica': [
      'Estudio de un libro bíblico completo: Romanos (panorama y estructura)',
      'Géneros bíblicos: narrativa, profecía, epístola y apocalíptica',
    ],
  },
};

const NAZARENO = [
  {
    t: 'Origen e historia',
    d: 'De Wesley a la fundación de la denominación',
    l: [
      'Juan Wesley y el metodismo',
      'El movimiento de santidad en Estados Unidos',
      'La fundación de la Iglesia del Nazareno (1908) y su expansión',
    ],
  },
  {
    t: 'Doctrina nazarena',
    d: 'Artículos de Fe y herencia wesleyana',
    l: [
      'Los Artículos de Fe: panorama general',
      'Gracia preveniente y libre albedrío restaurado',
      'La Santificación Entera',
      'Apostasía y perseverancia desde la perspectiva wesleyana',
    ],
  },
  {
    t: 'Gobierno y vida de la iglesia',
    d: 'Estructura organizacional',
    l: [
      'Asambleas, distritos y gobierno de la denominación',
      'El Manual, la membresía y la disciplina',
      'La misión compasiva y la vida congregacional',
    ],
  },
];

const AUD_KEYS = {
  'niños': 'NINOS',
  adolescentes: 'ADOLESCENTES',
  'jóvenes': 'JOVENES',
  'jóvenes adultos': 'JOVENES_ADULTOS',
  adultos: 'ADULTOS',
};

const AUD_LABEL = {
  NINOS: 'Niños',
  ADOLESCENTES: 'Adolescentes',
  JOVENES: 'Jóvenes',
  JOVENES_ADULTOS: 'Jóvenes adultos',
  ADULTOS: 'Adultos',
};

const AUD_HEADER = /^\d+\.\s+(Niños|Adolescentes|Jóvenes Adultos|Jóvenes|Adultos)\b[^(]*\(\s*\d+\s*Clases/i;

function parseModuleHeader(line) {
  const m = line.match(/^(?:M[óo]dulo|Bloque)\s+\d+\s*:\s*(.+)$/i);
  if (!m) return null;

  let title = m[1];
  let count = null;

  const c = title.match(/\s*\((\d+)\s*clases\)\s*$/i);
  if (c) {
    count = Number(c[1]);
    title = title.slice(0, c.index);
  }

  const star = title.includes('★');

  return {
    t: title.replace(/★/g, '').trim(),
    count,
    star,
    l: [],
  };
}

function parseStructured(txt) {
  const groups = [];
  let g = null;
  let mod = null;
  let skipNext = false;

  for (const line of lines(txt)) {
    if (/^Con (este|esta) (listado|estructura)/i.test(line)) break;

    if (/^0\.\s+Bloque Maestro/i.test(line)) {
      g = { key: 'MAESTRO', modules: [] };
      groups.push(g);
      mod = null;
      skipNext = true;
      continue;
    }

    const a = line.match(AUD_HEADER);
    if (a) {
      g = { key: AUD_KEYS[a[1].toLowerCase()], modules: [] };
      groups.push(g);
      mod = null;
      skipNext = true;
      continue;
    }

    if (skipNext) {
      skipNext = false;
      continue;
    }

    const h = parseModuleHeader(line);
    if (h) {
      mod = h;
      if (!g) throw new Error(`Módulo sin grupo: ${line}`);
      g.modules.push(mod);
      continue;
    }

    if (mod) mod.l.push(stripNum(line));
  }

  for (const grp of groups) {
    for (const m of grp.modules) {
      if (m.count != null && m.count !== m.l.length) {
        warnings.push(
          `[${grp.key}] "${m.t}": declara ${m.count} clases y se leyeron ${m.l.length}`,
        );
      }

      if (!m.l.length) {
        warnings.push(`[${grp.key}] "${m.t}" quedó sin clases`);
      }
    }
  }

  return groups;
}

const MODULE_BASES = [
  'Prolegómenos', 'Bibliología', 'Hermenéutica',
  'Teología de los Pactos y Promesas', 'Panorama del Antiguo Testamento',
  'Literatura Sapiencial y Profética',
  'Período Intertestamentario y Nuevo Testamento',
  'Teología Propia', 'Antropología y Hamartiología', 'Cristología',
  'Pneumatología', 'Soteriología', 'Eclesiología', 'Escatología',
  'Iglesia Primitiva y Padres Apostólicos', 'Los Siete Concilios Ecuménicos',
  'Edad Media y Reforma Protestante',
  'Avivamientos, Misiones y Cristianismo Global',
  'Credos Ecuménicos', 'Confesiones y Catecismos históricos',
  'Escuelas Apologéticas', 'Objeciones Contemporáneas',
  'Fundamentos Éticos', 'Ética Aplicada', 'Homilética',
  'Pedagogía Cristiana y Didáctica', 'Teología Pastoral y Consejería',
];

function splitParen(s) {
  const m = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return m
    ? { t: m[1].trim(), d: m[2].trim() }
    : { t: s, d: null };
}

function parseSeminario(txt) {
  const areas = [];
  let area = null;
  let mod = null;

  for (const line of lines(txt)) {
    if (/^Con este /i.test(line)) break;

    const a = line.match(/^(\d+)\.\s+(.+)$/);
    if (a) {
      area = {
        idx: Number(a[1]),
        name: a[2].trim(),
        modules: [],
      };
      areas.push(area);
      mod = null;
      continue;
    }

    if (!area) continue;

    const base = MODULE_BASES.find(
      (b) => line === b || line.startsWith(b + ' ('),
    );

    if (base) {
      const { t, d } = splitParen(line);
      mod = { t, d, l: [] };
      area.modules.push(mod);
      continue;
    }

    if (mod) mod.l.push(line);
  }

  return areas;
}

function build() {
  warnings.length = 0;

  const hereGroups = parseStructured(readTxt('herejias.txt'));
  const ageGroups = parseStructured(readTxt('edades.txt'));
  const find = (arr, key) => arr.find((g) => g.key === key);

  const maestro = find(hereGroups, 'MAESTRO');
  if (!maestro) {
    throw new Error('herejias.txt: no se encontró el Bloque Maestro');
  }

  for (const m of maestro.modules) {
    m.m = true;

    for (const [key, extra] of Object.entries(EXTRA_MAESTRO)) {
      if (m.t.includes(key)) m.l.push(...extra);
    }
  }

  const seminario = parseSeminario(readTxt('seminario.txt'));

  if (seminario.length !== 9) {
    warnings.push(
      `seminario.txt: se esperaban 9 áreas y se leyeron ${seminario.length}`,
    );
  }

  for (const ar of seminario) {
    if (ar.idx === 7) {
      ar.name = 'Herejías Históricas, Reforma, Catolicismo y Sectas (Bloque Maestro)';
      ar.modules = maestro.modules;
    } else {
      if (!ar.modules.length) {
        warnings.push(`seminario.txt: el área "${ar.name}" quedó sin módulos`);
      }

      for (const m of ar.modules) {
        if (!m.l.length) {
          warnings.push(`seminario.txt: "${m.t}" quedó sin clases`);
        }
      }
    }
  }

  const edades = {};

  for (const key of Object.keys(AUD_LABEL)) {
    const base = find(ageGroups, key);
    const deep = find(hereGroups, key);

    if (!base || !deep) {
      warnings.push(`Falta la audiencia ${key} en edades.txt o herejias.txt`);
      continue;
    }

    const deepMods = deep.modules.map((m) => ({
      ...m,
      m: true,
      d: 'Bloque anual: Herejías, Reforma y Sectas',
    }));

    const mods = [];
    let placed = false;

    for (const m of base.modules) {
      if (m.star) {
        if (!placed) {
          mods.push(...deepMods);
          placed = true;
        }
        continue;
      }

      mods.push(m);
    }

    if (!placed) mods.push(...deepMods);

    for (const [key2, extra] of Object.entries(EXTRA_EDADES[key] || {})) {
      const target = mods.find((m) => m.t.includes(key2));

      if (target) {
        target.l.push(...extra);
      } else {
        warnings.push(
          `EXTRA_EDADES: no existe el módulo "${key2}" en ${key}`,
        );
      }
    }

    edades[key] = mods;
  }

  return {
    seminario,
    edades,
    nazareno: NAZARENO,
  };
}

function curriculumVersion() {
  const h = crypto.createHash('sha1');

  for (const f of ['seminario.txt', 'edades.txt', 'herejias.txt']) {
    h.update(readTxt(f));
  }

  h.update(JSON.stringify([NAZARENO, EXTRA_MAESTRO, EXTRA_EDADES]));

  return h.digest('hex').slice(0, 16);
}

// ─────────── Persistencia compatible con Turso ───────────

async function insertAll(tx, data) {
  const add = async (category, audience, area, num, mod) => {
    const result = await tx.execute({
      sql: `INSERT INTO curriculum_modules
        (category_type, audience, area_name, module_number, module_title, description)
        VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        category,
        audience,
        area,
        num,
        mod.t,
        mod.d || null,
      ],
    });

    const moduleId = Number(result.lastInsertRowid);

    for (let i = 0; i < mod.l.length; i++) {
      await tx.execute({
        sql: `INSERT INTO lessons
          (module_id, lesson_number, lesson_title, is_mandatory_apologetics)
          VALUES (?, ?, ?, ?)`,
        args: [
          moduleId,
          i + 1,
          mod.l[i],
          mod.m ? 1 : 0,
        ],
      });
    }
  };

  let n = 0;

  for (const area of data.seminario) {
    for (const mod of area.modules) {
      await add('SEMINARIO_PERSONAL', null, area.name, ++n, mod);
    }
  }

  for (let i = 0; i < data.nazareno.length; i++) {
    await add(
      'NAZARENO_ESPECIAL',
      null,
      'Curso corto: Iglesia del Nazareno',
      i + 1,
      data.nazareno[i],
    );
  }

  for (const [aud, mods] of Object.entries(data.edades)) {
    for (let i = 0; i < mods.length; i++) {
      await add('EDADES', aud, AUD_LABEL[aud], i + 1, mods[i]);
    }
  }
}

const LESSON_KEY_SQL = `
  SELECT l.id
  FROM lessons l
  JOIN curriculum_modules m ON m.id = l.module_id
  WHERE m.category_type = ?
    AND COALESCE(m.audience, '') = COALESCE(?, '')
    AND l.lesson_title = ?
  LIMIT 1
`;

/**
 * Sincroniza las mallas con Turso.
 * Conserva contenido generado y notas personales de las clases
 * cuyos títulos siguen existiendo.
 */
export async function syncCurriculum(db, { force = false } = {}) {
  await db.execute(
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)',
  );

  const version = curriculumVersion();

  const storedResult = await db.execute(
    "SELECT value FROM meta WHERE key = 'curriculum_version'",
  );

  const stored = storedResult.rows[0];

  const countResult = await db.execute(
    'SELECT COUNT(*) AS n FROM curriculum_modules',
  );

  const n = Number(countResult.rows[0].n);

  if (!force && n > 0 && stored && stored.value === version) {
    console.log('✔ Las mallas ya están actualizadas.');
    return false;
  }

  const data = build();

  let saved = [];

  if (!force && n > 0) {
    const savedResult = await db.execute(`
      SELECT
        m.category_type,
        m.audience,
        l.lesson_title,
        l.content_nazareno,
        l.content_bautista,
        l.content_nodenom,
        l.personal_notes
      FROM lessons l
      JOIN curriculum_modules m ON m.id = l.module_id
      WHERE
        l.content_nazareno IS NOT NULL
        OR l.content_bautista IS NOT NULL
        OR l.content_nodenom IS NOT NULL
        OR (l.personal_notes IS NOT NULL AND l.personal_notes != '')
    `);

    saved = savedResult.rows;
  }

  let restored = 0;

  const tx = await db.transaction('write');

  try {
    await tx.execute('DELETE FROM lessons');
    await tx.execute('DELETE FROM curriculum_modules');

    await insertAll(tx, data);

    for (const s of saved) {
      const found = await tx.execute({
        sql: LESSON_KEY_SQL,
        args: [
          s.category_type,
          s.audience ?? null,
          s.lesson_title,
        ],
      });

      const row = found.rows[0];

      if (row) {
        await tx.execute({
          sql: `UPDATE lessons
            SET content_nazareno = ?,
                content_bautista = ?,
                content_nodenom = ?,
                personal_notes = ?
            WHERE id = ?`,
          args: [
            s.content_nazareno ?? null,
            s.content_bautista ?? null,
            s.content_nodenom ?? null,
            s.personal_notes ?? null,
            row.id,
          ],
        });

        restored++;
      }
    }

    await tx.execute({
      sql: `INSERT INTO meta (key, value)
        VALUES ('curriculum_version', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      args: [version],
    });

    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  }

  const totalResult = await db.execute(
    'SELECT COUNT(*) AS n FROM lessons',
  );

  const total = Number(totalResult.rows[0].n);

  console.log(
    `✔ Mallas sincronizadas: ${total} clases.` +
    (saved.length
      ? ` Conservadas ${restored} de ${saved.length} clases ya generadas.`
      : ''),
  );

  if (saved.length > restored) {
    console.log(
      `  (${saved.length - restored} clases generadas antes no se conservaron porque su título ya no existe en las mallas.)`,
    );
  }

  for (const w of warnings) {
    console.warn('  ⚠', w);
  }

  return true;
}

// Compatibilidad con server.js
export const seedIfEmpty = (db) => syncCurriculum(db);

// Utilidades para pruebas
export const _build = build;
export const _warnings = warnings;

// Ejecución manual:
// node src/seed.js
// node src/seed.js --reset
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { db, initDb } = await import('./db.js');

  try {
    await initDb();

    const force = process.argv.includes('--reset');

    if (force) {
      console.log(
        '⚠️ Reinicio completo: se borran también las clases generadas.',
      );
    }

    const changed = await syncCurriculum(db, { force });

    console.log(
      changed ? 'Listo.' : 'Las mallas ya están al día.',
    );
  } catch (error) {
    console.error('Error al sincronizar las mallas:', error);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
