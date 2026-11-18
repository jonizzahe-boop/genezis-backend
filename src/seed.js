import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Las mallas viven en archivos de texto editables dentro de /curriculum:
//   seminario.txt  → Mi Seminario (9 áreas)
//   edades.txt     → 5 audiencias × 8 módulos
//   herejias.txt   → Bloque Maestro (48 clases) + bloque anual de Herejías/Reforma/Sectas por edad
// Si editas esos archivos, al reiniciar la app se re-sincroniza la base y se CONSERVAN las clases ya
// generadas cuyo título no haya cambiado.

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'curriculum');
const readTxt = (f) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r/g, '');
const lines = (txt) => txt.split('\n').map((l) => l.trim()).filter(Boolean);
const stripNum = (s) => s.replace(/^\d+\.\s+/, '');
const warnings = [];

// ───────────────── Temas de la malla anterior que NO están en las nuevas: se conservan ─────────────────
const EXTRA_MAESTRO = {
  // módulo (coincidencia por texto) → clases añadidas al final
  'Herejías sobre la Salvación': ['Maniqueísmo: el dualismo de Mani y su influencia en el joven Agustín'],
};
const EXTRA_EDADES = {
  ADULTOS: {
    'Bibliología y Hermenéutica': [
      'Estudio de un libro bíblico completo: Romanos (panorama y estructura)',
      'Géneros bíblicos: narrativa, profecía, epístola y apocalíptica',
    ],
  },
};

// ───────────────── Curso corto del Nazareno (sin cambios) ─────────────────
const NAZARENO = [
  { t: 'Origen e historia', d: 'De Wesley a la fundación de la denominación', l: ['Juan Wesley y el metodismo', 'El movimiento de santidad en Estados Unidos', 'La fundación de la Iglesia del Nazareno (1908) y su expansión'] },
  { t: 'Doctrina nazarena', d: 'Artículos de Fe y herencia wesleyana', l: ['Los Artículos de Fe: panorama general', 'Gracia preveniente y libre albedrío restaurado', 'La Santificación Entera', 'Apostasía y perseverancia desde la perspectiva wesleyana'] },
  { t: 'Gobierno y vida de la iglesia', d: 'Estructura organizacional', l: ['Asambleas, distritos y gobierno de la denominación', 'El Manual, la membresía y la disciplina', 'La misión compasiva y la vida congregacional'] },
];

// ───────────────── Parser: edades.txt y herejias.txt ─────────────────
const AUD_KEYS = { 'niños': 'NINOS', adolescentes: 'ADOLESCENTES', 'jóvenes': 'JOVENES', 'jóvenes adultos': 'JOVENES_ADULTOS', adultos: 'ADULTOS' };
const AUD_LABEL = { NINOS: 'Niños', ADOLESCENTES: 'Adolescentes', JOVENES: 'Jóvenes', JOVENES_ADULTOS: 'Jóvenes adultos', ADULTOS: 'Adultos' };
const AUD_HEADER = /^\d+\.\s+(Niños|Adolescentes|Jóvenes Adultos|Jóvenes|Adultos)\b[^(]*\(\s*\d+\s*Clases/i;

function parseModuleHeader(line) {
  const m = line.match(/^(?:M[óo]dulo|Bloque)\s+\d+\s*:\s*(.+)$/i);
  if (!m) return null;
  let title = m[1];
  let count = null;
  const c = title.match(/\s*\((\d+)\s*clases\)\s*$/i);
  if (c) { count = Number(c[1]); title = title.slice(0, c.index); }
  const star = title.includes('★');
  return { t: title.replace(/★/g, '').trim(), count, star, l: [] };
}

function parseStructured(txt) {
  const groups = [];
  let g = null;
  let mod = null;
  let skipNext = false;
  for (const line of lines(txt)) {
    if (/^Con (este|esta) (listado|estructura)/i.test(line)) break;
    if (/^0\.\s+Bloque Maestro/i.test(line)) { g = { key: 'MAESTRO', modules: [] }; groups.push(g); mod = null; skipNext = true; continue; }
    const a = line.match(AUD_HEADER);
    if (a) { g = { key: AUD_KEYS[a[1].toLowerCase()], modules: [] }; groups.push(g); mod = null; skipNext = true; continue; }
    if (skipNext) { skipNext = false; continue; } // línea descriptiva del grupo
    const h = parseModuleHeader(line);
    if (h) { mod = h; g.modules.push(mod); continue; }
    if (mod) mod.l.push(stripNum(line));
  }
  for (const grp of groups) {
    for (const m of grp.modules) {
      if (m.count != null && m.count !== m.l.length) warnings.push(`[${grp.key}] "${m.t}": declara ${m.count} clases y se leyeron ${m.l.length}`);
      if (!m.l.length) warnings.push(`[${grp.key}] "${m.t}" quedó sin clases`);
    }
  }
  return groups;
}

// ───────────────── Parser: seminario.txt ─────────────────
const MODULE_BASES = [
  'Prolegómenos', 'Bibliología', 'Hermenéutica',
  'Teología de los Pactos y Promesas', 'Panorama del Antiguo Testamento', 'Literatura Sapiencial y Profética', 'Período Intertestamentario y Nuevo Testamento',
  'Teología Propia', 'Antropología y Hamartiología', 'Cristología', 'Pneumatología', 'Soteriología', 'Eclesiología', 'Escatología',
  'Iglesia Primitiva y Padres Apostólicos', 'Los Siete Concilios Ecuménicos', 'Edad Media y Reforma Protestante', 'Avivamientos, Misiones y Cristianismo Global',
  'Credos Ecuménicos', 'Confesiones y Catecismos históricos',
  'Escuelas Apologéticas', 'Objeciones Contemporáneas',
  'Fundamentos Éticos', 'Ética Aplicada',
  'Homilética', 'Pedagogía Cristiana y Didáctica', 'Teología Pastoral y Consejería',
];

function splitParen(s) {
  const m = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return m ? { t: m[1].trim(), d: m[2].trim() } : { t: s, d: null };
}

function parseSeminario(txt) {
  const areas = [];
  let area = null;
  let mod = null;
  for (const line of lines(txt)) {
    if (/^Con este /i.test(line)) break;
    const a = line.match(/^(\d+)\.\s+(.+)$/);
    if (a) { area = { idx: Number(a[1]), name: a[2].trim(), modules: [] }; areas.push(area); mod = null; continue; }
    if (!area) continue;
    const base = MODULE_BASES.find((b) => line === b || line.startsWith(b + ' ('));
    if (base) { const { t, d } = splitParen(line); mod = { t, d, l: [] }; area.modules.push(mod); continue; }
    if (mod) mod.l.push(line);
  }
  return areas;
}

// ───────────────── Construcción de las mallas ─────────────────
function build() {
  warnings.length = 0;
  const hereGroups = parseStructured(readTxt('herejias.txt'));
  const ageGroups = parseStructured(readTxt('edades.txt'));
  const find = (arr, key) => arr.find((g) => g.key === key);

  // Bloque Maestro: reemplaza el área 7 del seminario
  const maestro = find(hereGroups, 'MAESTRO');
  if (!maestro) throw new Error('herejias.txt: no se encontró el Bloque Maestro');
  for (const m of maestro.modules) {
    m.m = true;
    for (const [key, extra] of Object.entries(EXTRA_MAESTRO)) if (m.t.includes(key)) m.l.push(...extra);
  }

  const seminario = parseSeminario(readTxt('seminario.txt'));
  if (seminario.length !== 9) warnings.push(`seminario.txt: se esperaban 9 áreas y se leyeron ${seminario.length}`);
  for (const ar of seminario) {
    if (ar.idx === 7) {
      ar.name = 'Herejías Históricas, Reforma, Catolicismo y Sectas (Bloque Maestro)';
      ar.modules = maestro.modules;
    } else {
      if (!ar.modules.length) warnings.push(`seminario.txt: el área "${ar.name}" quedó sin módulos`);
      for (const m of ar.modules) if (!m.l.length) warnings.push(`seminario.txt: "${m.t}" quedó sin clases`);
    }
  }

  // Edades: el módulo ★ breve se sustituye por el bloque anual profundo (cubre todos sus temas)
  const edades = {};
  for (const key of Object.keys(AUD_LABEL)) {
    const base = find(ageGroups, key);
    const deep = find(hereGroups, key);
    if (!base || !deep) { warnings.push(`Falta la audiencia ${key} en edades.txt o herejias.txt`); continue; }
    const deepMods = deep.modules.map((m) => ({ ...m, m: true, d: 'Bloque anual: Herejías, Reforma y Sectas' }));
    const mods = [];
    let placed = false;
    for (const m of base.modules) {
      if (m.star) { if (!placed) { mods.push(...deepMods); placed = true; } continue; }
      mods.push(m);
    }
    if (!placed) mods.push(...deepMods);
    for (const [key2, extra] of Object.entries(EXTRA_EDADES[key] || {})) {
      const target = mods.find((m) => m.t.includes(key2));
      if (target) target.l.push(...extra); else warnings.push(`EXTRA_EDADES: no existe el módulo "${key2}" en ${key}`);
    }
    edades[key] = mods;
  }
  return { seminario, edades, nazareno: NAZARENO };
}

// ───────────────── Carga en la base ─────────────────
function curriculumVersion() {
  const h = crypto.createHash('sha1');
  for (const f of ['seminario.txt', 'edades.txt', 'herejias.txt']) h.update(readTxt(f));
  h.update(JSON.stringify([NAZARENO, EXTRA_MAESTRO, EXTRA_EDADES]));
  return h.digest('hex').slice(0, 16);
}

function insertAll(db, data) {
  const insMod = db.prepare('INSERT INTO curriculum_modules (category_type, audience, area_name, module_number, module_title, description) VALUES (?,?,?,?,?,?)');
  const insLes = db.prepare('INSERT INTO lessons (module_id, lesson_number, lesson_title, is_mandatory_apologetics) VALUES (?,?,?,?)');
  const add = (category, audience, area, num, mod) => {
    const { lastInsertRowid } = insMod.run(category, audience, area, num, mod.t, mod.d || null);
    mod.l.forEach((title, i) => insLes.run(lastInsertRowid, i + 1, title, mod.m ? 1 : 0));
  };
  let n = 0;
  for (const area of data.seminario) area.modules.forEach((mod) => add('SEMINARIO_PERSONAL', null, area.name, ++n, mod));
  data.nazareno.forEach((mod, i) => add('NAZARENO_ESPECIAL', null, 'Curso corto: Iglesia del Nazareno', i + 1, mod));
  for (const [aud, mods] of Object.entries(data.edades)) mods.forEach((mod, i) => add('EDADES', aud, AUD_LABEL[aud], i + 1, mod));
}

const LESSON_KEY_SQL = `SELECT l.id FROM lessons l JOIN curriculum_modules m ON m.id = l.module_id
  WHERE m.category_type = ? AND COALESCE(m.audience,'') = COALESCE(?, '') AND l.lesson_title = ? LIMIT 1`;

/**
 * Sincroniza la base con los archivos de /curriculum.
 * Conserva el contenido generado, las ediciones y las notas de las clases cuyo título no cambió.
 * @returns {boolean} true si se (re)cargaron las mallas
 */
export function syncCurriculum(db, { force = false } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  const version = curriculumVersion();
  const stored = db.prepare("SELECT value FROM meta WHERE key = 'curriculum_version'").get();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM curriculum_modules').get();
  if (!force && n > 0 && stored && stored.value === version) return false;

  const data = build();
  const saved = force || n === 0 ? [] : db.prepare(
    `SELECT m.category_type, m.audience, l.lesson_title, l.content_nazareno, l.content_bautista, l.content_nodenom, l.personal_notes
     FROM lessons l JOIN curriculum_modules m ON m.id = l.module_id
     WHERE l.content_nazareno IS NOT NULL OR l.content_bautista IS NOT NULL OR l.content_nodenom IS NOT NULL OR (l.personal_notes IS NOT NULL AND l.personal_notes != '')`
  ).all();

  let restored = 0;
  db.transaction(() => {
    db.exec('DELETE FROM lessons; DELETE FROM curriculum_modules;');
    insertAll(db, data);
    const find = db.prepare(LESSON_KEY_SQL);
    const upd = db.prepare('UPDATE lessons SET content_nazareno = ?, content_bautista = ?, content_nodenom = ?, personal_notes = ? WHERE id = ?');
    for (const s of saved) {
      const row = find.get(s.category_type, s.audience ?? null, s.lesson_title);
      if (row) { upd.run(s.content_nazareno ?? null, s.content_bautista ?? null, s.content_nodenom ?? null, s.personal_notes ?? null, row.id); restored++; }
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('curriculum_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(version);
  })();

  const total = db.prepare('SELECT COUNT(*) AS n FROM lessons').get().n;
  console.log(`✔ Mallas sincronizadas: ${total} clases.` + (saved.length ? ` Conservadas ${restored} de ${saved.length} clases ya generadas.` : ''));
  if (saved.length > restored) console.log(`  (${saved.length - restored} clases generadas antes no se conservaron porque su título ya no existe en las mallas.)`);
  for (const w of warnings) console.warn('  ⚠', w);
  return true;
}

// Compatibilidad con server.js
export const seedIfEmpty = (db) => syncCurriculum(db);

// Utilidad para pruebas
export const _build = build;
export const _warnings = warnings;

// node src/seed.js          → sincroniza
// node src/seed.js --reset  → borra TODO (también las clases generadas) y recarga
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { db } = await import('./db.js');
  if (process.argv.includes('--reset')) console.log('⚠️  Reinicio completo: se borran también las clases generadas.');
  console.log(syncCurriculum(db, { force: process.argv.includes('--reset') }) ? 'Listo.' : 'Las mallas ya están al día.');
}
