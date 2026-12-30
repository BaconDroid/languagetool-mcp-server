import { createGrammariaEngine } from './grammaria.js';
import { createHarperEngine } from './harper.js';
import { createLanguageToolEngine } from './languagetool.js';
import type { Engine, EngineId } from '../types.js';

export const ENGINE_IDS: EngineId[] = ['languagetool', 'grammaria', 'harper'];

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

export function createEngine(
  id: EngineId,
  env: NodeJS.ProcessEnv = process.env,
): Engine {
  switch (id) {
    case 'languagetool':
      return createLanguageToolEngine();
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
