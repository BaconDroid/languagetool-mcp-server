import { Dialect, LocalLinter, type Lint } from 'harper.js';
import { binary } from 'harper.js/binary';
import { CHARACTER_LIMIT } from '../constants.js';
import {
  buildCheckResult,
  type RawMatch,
} from '../services/normalize.js';
import type {
  CheckInput,
  CheckResult,
  Engine,
  IssueCategory,
  LtLanguageEntry,
} from '../types.js';

interface LanguageChoice {
  dialect: Dialect;
  name: string;
  code: string;
  longCode: string;
}

const US: LtLanguageEntry = { name: 'English (US)', code: 'en', longCode: 'en-US' };
const GB: LtLanguageEntry = { name: 'English (UK)', code: 'en', longCode: 'en-GB' };
const AU: LtLanguageEntry = { name: 'English (Australia)', code: 'en', longCode: 'en-AU' };
const CA: LtLanguageEntry = { name: 'English (Canada)', code: 'en', longCode: 'en-CA' };
const IN: LtLanguageEntry = { name: 'English (India)', code: 'en', longCode: 'en-IN' };

const LANGUAGE_BY_CODE: Record<string, LanguageChoice> = {
  'en-us': { dialect: Dialect.American, ...US },
  'en-gb': { dialect: Dialect.British, ...GB },
  'en-au': { dialect: Dialect.Australian, ...AU },
  'en-ca': { dialect: Dialect.Canadian, ...CA },
  'en-in': { dialect: Dialect.Indian, ...IN },
};

const CATEGORY_BY_KIND: Record<string, IssueCategory> = {
  Agreement: 'GRAMMAR',
  BoundaryError: 'GRAMMAR',
  Grammar: 'GRAMMAR',
  WordOrder: 'GRAMMAR',
  Punctuation: 'PUNCTUATION',
  Capitalization: 'TYPOGRAPHY',
  Formatting: 'TYPOGRAPHY',
  Spelling: 'SPELLING',
  Typo: 'SPELLING',
  Eggcorn: 'SPELLING',
  Malapropism: 'SPELLING',
  Style: 'STYLE',
  Readability: 'STYLE',
  Redundancy: 'STYLE',
  Repetition: 'STYLE',
  Enhancement: 'STYLE',
  WordChoice: 'STYLE',
  Usage: 'STYLE',
  Nonstandard: 'STYLE',
  Regionalism: 'STYLE',
};

interface HarperLint {
  offset: number;
  length: number;
  kind: string;
  message: string;
  suggestions: string[];
}

function resolveLanguage(language: string | undefined): LanguageChoice {
  const lang = (language ?? 'auto').toLowerCase();
  if (lang === 'auto' || lang === 'en') return LANGUAGE_BY_CODE['en-us'];
  const choice = LANGUAGE_BY_CODE[lang];
  if (choice) return choice;
  throw new Error(
    `Harper unterstützt nur Englisch (en, en-US, en-GB, en-AU, en-CA, en-IN), nicht "${language}".`,
  );
}

function categoryFor(kind: string): IssueCategory {
  return CATEGORY_BY_KIND[kind] ?? 'OTHER';
}

function extractLint(lint: Lint): HarperLint {
  const span = lint.span();
  const offset = span.start;
  const length = Math.max(0, span.end - span.start);
  span.free();

  const suggestions = lint.suggestions().map((suggestion) => {
    const value = suggestion.get_replacement_text();
    suggestion.free();
    return value;
  });

  return {
    offset,
    length,
    kind: lint.lint_kind(),
    message: lint.message(),
    suggestions,
  };
}

function lineBounds(text: string, offset: number): { start: number; end: number } {
  let start = Math.min(Math.max(offset, 0), text.length);
  while (start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r') start--;
  let end = Math.min(Math.max(offset, 0), text.length);
  while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
  return { start, end };
}

function rejectUnsupported(input: CheckInput): void {
  if (input.picky) {
    throw new Error('Harper unterstützt die Option "picky" nicht.');
  }
  if ((input.disabledRules?.length ?? 0) > 0 || (input.enabledRules?.length ?? 0) > 0) {
    throw new Error('Harper unterstützt "disabled_rules"/"enabled_rules" nicht.');
  }
}

class HarperClient {
  private linterPromise: Promise<LocalLinter> | null = null;
  private currentDialect: Dialect | null = null;
  private queue: Promise<void> = Promise.resolve();

  private getLinter(): Promise<LocalLinter> {
    if (!this.linterPromise) {
      const linter = new LocalLinter({ binary, dialect: Dialect.American });
      this.linterPromise = linter.setup().then(
        () => {
          this.currentDialect = Dialect.American;
          return linter;
        },
        (error) => {
          this.linterPromise = null;
          throw error;
        },
      );
    }
    return this.linterPromise;
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  lint(
    text: string,
    dialect: Dialect,
    language: 'plaintext' | 'markdown',
  ): Promise<HarperLint[]> {
    return this.runExclusive(async () => {
      const linter = await this.getLinter();
      if (this.currentDialect !== dialect) {
        await linter.setDialect(dialect);
        this.currentDialect = dialect;
      }
      const lints = await linter.lint(text, { language });
      try {
        return lints.map(extractLint);
      } finally {
        for (const lint of lints) lint.free();
      }
    });
  }

  close(): Promise<void> {
    return this.runExclusive(async () => {
      const linter = this.linterPromise ? await this.linterPromise.catch(() => null) : null;
      if (linter) await linter.dispose();
      this.linterPromise = null;
      this.currentDialect = null;
    });
  }
}

async function check(client: HarperClient, input: CheckInput): Promise<CheckResult> {
  rejectUnsupported(input);
  const language = resolveLanguage(input.language);

  const text = input.text;
  if (text.length > CHARACTER_LIMIT) {
    throw new Error(
      `Text zu lang (${text.length} Zeichen). Maximum: ${CHARACTER_LIMIT} Zeichen.`,
    );
  }

  const format = input.format ?? 'plain';
  const lints = await client.lint(
    text,
    language.dialect,
    format === 'markdown' ? 'markdown' : 'plaintext',
  );

  const matches: RawMatch[] = lints.map((lint) => {
    const { start, end } = lineBounds(text, lint.offset);
    const context = text.slice(start, end);
    const category = categoryFor(lint.kind);
    return {
      offset: lint.offset,
      length: lint.length,
      category,
      ruleId: `HARPER_${lint.kind.toUpperCase()}`,
      message: lint.message,
      shortMessage: lint.message,
      context,
      contextOffset: lint.offset - start,
      suggestions: lint.suggestions,
    };
  });

  return buildCheckResult(language.name, language.longCode, matches, 1);
}

const LANGUAGES = [AU, CA, IN, GB, US];

export function createHarperEngine(): Engine {
  const client = new HarperClient();
  return {
    id: 'harper',
    capabilities: {
      languages: LANGUAGES.map((language) => language.longCode),
      autoDetect: false,
      picky: false,
      ruleToggle: false,
      markdown: true,
    },
    check: (input) => check(client, input),
    listLanguages: async (): Promise<LtLanguageEntry[]> => LANGUAGES,
    close: async () => client.close(),
  };
}
