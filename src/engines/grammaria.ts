import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { CHARACTER_LIMIT } from '../constants.js';
import {
  maskMarkdown,
  overlapsMaskedRegion,
  type MaskedRegion,
} from '../services/markdown.js';
import {
  FRENCH_LANGUAGE_ENTRY,
  NBSP_RULE_IDS,
  buildCheckResult,
  fromLanguageToolMatch,
  mapIssueType,
  resolveFrenchLanguage,
} from '../services/normalize.js';
import type {
  CheckInput,
  CheckResult,
  Engine,
  IssueCategory,
  LtLanguageEntry,
  LtMatch,
} from '../types.js';

export interface GrammariaConfig {
  bin: string;
  data?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30000;

interface PendingRequest {
  resolve: (matches: LtMatch[]) => void;
  reject: (error: Error) => void;
}

interface ServeMessage {
  ready?: boolean;
  id?: number;
  matches?: LtMatch[];
  error?: string;
}

class GrammariaClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;
  private buffer = '';
  private stderrTail = '';
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  constructor(private readonly config: GrammariaConfig) {}

  private fail(
    child: ChildProcessWithoutNullStreams,
    error: Error,
    killChild: boolean,
  ): void {
    if (this.child !== child) return;
    this.child = null;
    this.ready = null;
    const rejectReady = this.rejectReady;
    this.resolveReady = null;
    this.rejectReady = null;

    if (killChild) child.kill();
    if (rejectReady) rejectReady(error);
    for (const [, request] of this.pending) request.reject(error);
    this.pending.clear();
    this.buffer = '';
    this.stderrTail = '';
  }

  private ensureStarted(): Promise<void> {
    if (this.ready) return this.ready;

    const args = ['serve'];
    if (this.config.data) args.push('--data', this.config.data);

    const child = spawn(this.config.bin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    this.child = child;
    this.buffer = '';
    this.stderrTail = '';

    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      this.buffer += chunk;
      let newline: number;
      while ((newline = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line) this.handleLine(line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-500);
    });
    child.stdin.on('error', (error: Error) => {
      this.fail(
        child,
        new Error(`Grammaria stdin Fehler: ${error.message}`),
        true,
      );
    });

    child.on('error', (error) => {
      this.fail(
        child,
        new Error(`Grammaria konnte nicht gestartet werden (${this.config.bin}): ${error.message}`),
        false,
      );
    });
    child.on('exit', (code, signal) => {
      const detail = this.stderrTail.trim();
      this.fail(
        child,
        new Error(
          `Grammaria-Prozess beendet (${signal ?? `Code ${code}`})${detail ? `: ${detail}` : ''}`,
        ),
        false,
      );
    });

    return this.ready;
  }

  private handleLine(line: string): void {
    let message: ServeMessage;
    try {
      message = JSON.parse(line) as ServeMessage;
    } catch {
      return;
    }
    if (message.ready === true) {
      const resolveReady = this.resolveReady;
      this.resolveReady = null;
      this.rejectReady = null;
      resolveReady?.();
      return;
    }
    if (typeof message.id !== 'number') return;
    const request = this.pending.get(message.id);
    if (!request) return;
    this.pending.delete(message.id);
    if (message.error) {
      request.reject(new Error(`Grammaria API Fehler: ${message.error}`));
    } else {
      request.resolve(message.matches ?? []);
    }
  }

  async send(text: string): Promise<LtMatch[]> {
    await this.ensureStarted();
    const child = this.child;
    if (!child) throw new Error('Grammaria-Prozess ist nicht verfügbar.');

    const id = this.nextId++;
    const byteLength = Buffer.byteLength(text, 'utf8');
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return new Promise<LtMatch[]>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        this.fail(
          child,
          new Error(`Grammaria-Zeitüberschreitung nach ${timeoutMs} ms.`),
          true,
        );
      }, timeoutMs);
      timer.unref?.();

      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };

      this.pending.set(id, {
        resolve: (matches) => finish(() => resolve(matches)),
        reject: (error) => finish(() => reject(error)),
      });
      child.stdin.write(`${id} ${byteLength}\n${text}`);
    });
  }

  close(): void {
    const child = this.child;
    if (child) {
      this.fail(child, new Error('Grammaria-Engine wurde geschlossen.'), true);
      return;
    }
    const error = new Error('Grammaria-Engine wurde geschlossen.');
    for (const [, request] of this.pending) request.reject(error);
    this.pending.clear();
  }
}

const FALLBACK_CATEGORY_PATTERNS: [RegExp, IssueCategory][] = [
  [/punct|ponc|virgul/i, 'PUNCTUATION'],
  [/typograph|typo/i, 'TYPOGRAPHY'],
  [/spell|orthograph|unknownword/i, 'SPELLING'],
  [/style|repetition|redon|pleonas|pléonas|populaire|register/i, 'STYLE'],
];

function grammariaCategory(m: LtMatch): IssueCategory {
  const issue = mapIssueType(m.rule.issueType ?? m.type?.typeName ?? '');
  if (issue !== 'OTHER') return issue;
  const category = m.rule.category;
  const text = `${category?.id ?? ''} ${category?.name ?? ''}`;
  for (const [pattern, mapped] of FALLBACK_CATEGORY_PATTERNS) {
    if (pattern.test(text)) return mapped;
  }
  return category?.id ? 'GRAMMAR' : 'OTHER';
}

function rejectUnsupported(input: CheckInput): void {
  if (input.picky) {
    throw new Error('Grammaria unterstützt die Option "picky" nicht.');
  }
  if ((input.disabledRules?.length ?? 0) > 0) {
    throw new Error('Grammaria unterstützt "disabled_rules" nicht.');
  }
  const unsupportedEnabled = (input.enabledRules ?? []).filter(
    (rule) => !NBSP_RULE_IDS.includes(rule),
  );
  if (unsupportedEnabled.length > 0) {
    throw new Error(
      `Grammaria unterstützt "enabled_rules" nur für ${NBSP_RULE_IDS.join(', ')}.`,
    );
  }
}

async function check(
  client: GrammariaClient,
  input: CheckInput,
): Promise<CheckResult> {
  rejectUnsupported(input);
  const languageCode = resolveFrenchLanguage(input.language, 'Grammaria');

  const text = input.text;
  if (text.length > CHARACTER_LIMIT) {
    throw new Error(
      `Text zu lang (${text.length} Zeichen). Maximum: ${CHARACTER_LIMIT} Zeichen.`,
    );
  }

  const format = input.format ?? 'plain';
  const masked = format === 'markdown'
    ? maskMarkdown(text)
    : { text, regions: [] as MaskedRegion[] };

  const enabledRules = new Set(input.enabledRules ?? []);
  const rawMatches = await client.send(masked.text);
  const matches = rawMatches
    .filter((m) => !NBSP_RULE_IDS.includes(m.rule.id) || enabledRules.has(m.rule.id))
    .map((m) => ({ ...fromLanguageToolMatch(m), category: grammariaCategory(m) }))
    .filter((m) => !overlapsMaskedRegion(m.offset, m.length, masked.regions));

  return buildCheckResult('French', languageCode, matches, 1);
}

export function createGrammariaEngine(config: GrammariaConfig): Engine {
  const client = new GrammariaClient(config);
  return {
    id: 'grammaria',
    capabilities: {
      languages: [FRENCH_LANGUAGE_ENTRY.longCode],
      autoDetect: false,
      picky: false,
      ruleToggle: false,
      markdown: true,
    },
    check: (input) => check(client, input),
    listLanguages: async (): Promise<LtLanguageEntry[]> => [FRENCH_LANGUAGE_ENTRY],
    close: async () => client.close(),
  };
}
