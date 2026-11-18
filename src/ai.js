import { GoogleGenAI } from '@google/genai';

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
let client = null;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new HttpError(500, 'Falta GEMINI_API_KEY. Créala en Google AI Studio y colócala en el archivo .env');
  }
  if (!client) client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isRetryable(err) {
  const code = err?.status || err?.code;
  const msg = String(err?.message || '');
  return code === 429 || code === 500 || code === 503 || /overloaded|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(msg);
}

/**
 * Llamada única al motor de IA con System Instruction dinámica y reintentos.
 * @returns {Promise<string>} texto generado
 */
export async function generateText({ system, prompt, json = false, temperature = 0.6, maxOutputTokens = 16000 }) {
  const ai = getClient();
  const config = {
    systemInstruction: system,
    temperature,
    maxOutputTokens,
    thinkingConfig: { thinkingBudget: 1024 },
  };
  if (json) config.responseMimeType = 'application/json';

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config,
      });
      const text = response.text;
      if (!text || !text.trim()) throw new Error('El modelo devolvió una respuesta vacía.');
      return text.trim();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === 3) break;
      await sleep(1500 * 2 ** attempt);
    }
  }
  console.error('[IA] Error:', lastErr?.message || lastErr);
  if (lastErr instanceof HttpError) throw lastErr;
  if (isRetryable(lastErr)) {
    throw new HttpError(503, 'El motor de IA está saturado o llegaste al límite de cuota. Intenta de nuevo en unos segundos.');
  }
  throw new HttpError(502, `Error del motor de IA: ${String(lastErr?.message || lastErr).slice(0, 300)}`);
}

export function parseJson(text) {
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a !== -1 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        /* cae abajo */
      }
    }
    throw new HttpError(502, 'La IA devolvió un formato inesperado. Vuelve a intentarlo.');
  }
}

export async function generateJson(opts) {
  const text = await generateText({ ...opts, json: true });
  return parseJson(text);
}

export const modelName = MODEL;
