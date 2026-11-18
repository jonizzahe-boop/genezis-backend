# GENEZIS — Seminario Teológico Personal

Aplicación web de uso personal: seminario de autoestudio, clases por 5 edades con switch de 3 líneas doctrinales, conferencias, dudas en vivo y laboratorio exegético. Exporta a Word (`.docx`).

**Stack:** Node.js + Express · SQLite (`better-sqlite3`) · `@google/genai` (`gemini-2.5-flash`) · `docx` · Frontend SPA en HTML/CSS/JS puro (sin build).

## Instalación (5 minutos)

Requisitos: Node.js 20 o superior.

```bash
cd genezis
npm install
cp .env.example .env        # en Windows: copy .env.example .env
```

Abre `.env` y pega tu clave de Google AI Studio (https://aistudio.google.com/apikey):

```
GEMINI_API_KEY=tu_clave
```

Arranca:

```bash
npm start
```

Abre http://localhost:3000. La primera vez se crea `data/genezis.db` y se cargan las mallas curriculares automáticamente.

## Cómo funciona

| Módulo | Dónde |
|---|---|
| 1. Mi Seminario (8 áreas + tutor con tarjetas de redirección) | pestaña 1 |
| 2. Clases por edades (5 audiencias) | pestaña 2 |
| 3. Conferencias y ponencias | pestaña 3 |
| 4. Raíces nazarenas + Radar de sectas/catolicismo | pestaña 4 |
| 5. Dudas y preguntas (5 bloques) | botón flotante `?` |
| 6. Laboratorio exegético + Auditor de ortodoxia | pestaña 6 |

- **Caché:** una clase se genera con IA la primera vez que la abres y se guarda en SQLite (una versión por línea doctrinal). Después carga al instante, sin gastar API. Puedes editarla, añadir notas o regenerarla.
- **Línea doctrinal:** el seminario personal usa siempre la línea No Denominacional; el curso del Nazareno usa siempre la línea Nazarena. En las demás vistas manda el interruptor superior.
- **Blindaje histórico:** el prompt del sistema obliga a conservar Padres, concilios y credos en las tres líneas.
- **Word:** botón "Descargar Word" en cada clase y ponencia (archivo `.docx` real).

## Estructura

```
server.js            API Express y rutas
src/db.js            Esquema SQLite
src/seed.js          Mallas curriculares (editables)
src/prompts.js       System prompt compuesto de 4 capas
src/ai.js            Cliente Gemini con reintentos
src/docx-export.js   Markdown → .docx
public/              Frontend (index.html, styles.css, app.js)
```

## Ajustes útiles

- **Mallas curriculares:** viven en archivos de texto dentro de `curriculum/` (`seminario.txt`, `edades.txt`, `herejias.txt`). Edítalos y reinicia la app: se re-sincroniza la base y **se conservan las clases ya generadas, ediciones y notas** cuyo título no haya cambiado. Respeta el formato (líneas "Módulo N:" / "Bloque N:" y una clase por línea). Al arrancar, la consola avisa si algún módulo declara un número de clases distinto del que se leyó. Los temas de la malla anterior que no estaban en las nuevas están en `src/seed.js` (`EXTRA_*`). `npm run seed:reset` borra todo, incluidas las clases generadas.
- **Clave de acceso:** define `ACCESS_KEY` en `.env` y la app la pedirá al abrir. Hazlo siempre que la publiques en internet, porque cada consulta consume tu cuota de IA.
- **Respaldo:** copia el archivo `data/genezis.db`.

## Publicarla en internet

Funciona en cualquier servidor con Node (Render, Railway, Fly.io, un VPS). Dos cosas importantes: configura las variables de `.env` en el panel del servicio y apunta `DB_PATH` a un **disco persistente**; si no, la base se borra en cada despliegue.

## Nota sobre el contenido

Las clases las redacta un modelo de IA. El sistema le exige no inventar citas y declarar cuando una ubicación es aproximada, pero conviene verificar citas patrísticas, fechas y referencias antes de enseñarlas.
