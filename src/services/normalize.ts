import { ISSUE_TYPE_MAP } from '../constants.js';
import type {
  CheckResult,
  FormattedMatch,
  IssueCategory,
  LtMatch,
} from '../types.js';

export interface RawMatch {
  category: IssueCategory;
  ruleId: string;
  message: string;
  shortMessage?: string;
  context: string;
  contextOffset: number;
  length: number;
  suggestions: string[];
  offset: number;
}

const ISSUE_TYPE_PATTERNS: [RegExp, IssueCategory][] = [
  [/spell|orthograph|unknownword/i, 'SPELLING'],
  [/typograph|whitespace|typo|esp/i, 'TYPOGRAPHY'],
  [/punct|ponc|virgul/i, 'PUNCTUATION'],
  [/style/i, 'STYLE'],
  [/gram|conjug|accord|syntax|homoph|confus|infinitif|participe/i, 'GRAMMAR'],
];

export function mapIssueType(issueType: string): IssueCategory {
  const key = (issueType || '').toLowerCase();
  const mapped = ISSUE_TYPE_MAP[key];
  if (mapped) return mapped as IssueCategory;

  for (const [pattern, category] of ISSUE_TYPE_PATTERNS) {
    if (pattern.test(key)) return category;
  }
  return 'OTHER';
}

export function buildContextHighlight(
  context: string,
  offset: number,
  length: number,
): string {
  const start = Math.max(0, Math.min(offset, context.length));
  const end = Math.max(start, Math.min(start + length, context.length));
  return `${context.slice(0, start)}[${context.slice(start, end)}]${context.slice(end)}`;
}

export function toFormattedMatch(raw: RawMatch): FormattedMatch {
  return {
    category: raw.category,
    ruleId: raw.ruleId,
    message: raw.message,
    shortMessage: raw.shortMessage || raw.message,
    context: raw.context,
    contextHighlight: buildContextHighlight(raw.context, raw.contextOffset, raw.length),
    suggestions: raw.suggestions.slice(0, 5),
    offset: raw.offset,
    length: raw.length,
  };
}

export function buildCheckResult(
  detectedLanguage: string,
  detectedLanguageCode: string,
  rawMatches: RawMatch[],
  languageConfidence = 1,
): CheckResult {
  const matches = rawMatches.map(toFormattedMatch);

  const matchesByCategory: Record<IssueCategory, number> = {
    SPELLING: 0, GRAMMAR: 0, STYLE: 0, PUNCTUATION: 0, TYPOGRAPHY: 0, OTHER: 0,
  };
  for (const m of matches) {
    matchesByCategory[m.category]++;
  }

  return {
    detectedLanguage,
    detectedLanguageCode,
    languageConfidence,
    totalMatches: matches.length,
    matchesByCategory,
    matches,
    hasCriticalIssues:
      matchesByCategory.SPELLING > 0 || matchesByCategory.GRAMMAR > 0,
  };
}

export function fromLanguageToolMatch(m: LtMatch): RawMatch {
  return {
    category: mapIssueType(m.rule.issueType ?? m.type?.typeName ?? ''),
    ruleId: m.rule.id,
    message: m.message,
    shortMessage: m.shortMessage || m.message,
    context: m.context.text,
    contextOffset: m.context.offset,
    length: m.length,
    suggestions: m.replacements.slice(0, 5).map((r) => r.value),
    offset: m.offset,
  };
}

export function resolveFrenchLanguage(
  language: string | undefined,
  engineLabel: string,
): string {
  const lang = (language ?? 'auto').toLowerCase();
  if (lang === 'auto' || lang === 'fr' || lang.startsWith('fr-')) return 'fr';
  throw new Error(
    `${engineLabel} unterstützt nur Französisch (fr), nicht "${language}".`,
  );
}

export const FRENCH_LANGUAGE_ENTRY = { name: 'French', code: 'fr', longCode: 'fr' };

export const NBSP_RULE_IDS = ['FRENCH_WHITESPACE', 'FRENCH_WHITESPACE_STRICT'];
