import { createGrammariaEngine } from './grammaria.js';
import { createGrammalecteEngine } from './grammalecte.js';
import { createHarperEngine } from './harper.js';
import { createLanguageToolEngine } from './languagetool.js';
import type { Engine, EngineId } from '../types.js';

export const ENGINE_IDS: EngineId[] = ['languagetool', 'grammalecte', 'grammaria', 'harper'];

const instances = new Map<EngineId, Engine>();

export function parseEngineId(value: string): EngineId {
  if ((ENGINE_IDS as string[]).includes(value)) return value as EngineId;
  throw new Error(
    `Unbekannte Engine "${value}". Unterstützt: ${ENGINE_IDS.join(', ')}.`,
  );
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseGrammalecteOptions(
  value: string | undefined,
): Record<string, boolean> | undefined {
  if (!value) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('GRAMMALECTE_OPTIONS muss gültiges JSON sein (z. B. {"nbsp":false}).');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GRAMMALECTE_OPTIONS muss ein JSON-Objekt sein.');
  }
  return parsed as Record<string, boolean>;
}

export function createEngine(
  id: EngineId,
  env: NodeJS.ProcessEnv = process.env,
): Engine {
  switch (id) {
    case 'languagetool':
      return createLanguageToolEngine();
    case 'grammalecte':
      return createGrammalecteEngine({
        url: (env.GRAMMALECTE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, ''),
        options: parseGrammalecteOptions(env.GRAMMALECTE_OPTIONS),
      });
    case 'grammaria':
      return createGrammariaEngine({
        bin: env.GRAMMARIA_BIN || 'grammaria',
        data: env.GRAMMARIA_DATA || undefined,
        timeoutMs: parsePositiveInt(env.GRAMMARIA_TIMEOUT_MS, 30000),
      });
    case 'harper':
      return createHarperEngine();
  }
}

export function getEngine(
  override?: EngineId,
  env: NodeJS.ProcessEnv = process.env,
): Engine {
  const id = override ?? parseEngineId(env.GRAMMAR_ENGINE || 'languagetool');
  let engine = instances.get(id);
  if (!engine) {
    engine = createEngine(id, env);
    instances.set(id, engine);
  }
  return engine;
}

export async function closeEngines(): Promise<void> {
  const engines = [...instances.values()];
  instances.clear();
  await Promise.allSettled(engines.map((engine) => engine.close?.()));
}
