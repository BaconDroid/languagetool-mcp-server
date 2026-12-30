import { CHARACTER_LIMIT } from '../constants.js';
import {
  maskMarkdown,
  overlapsMaskedRegion,
  type MaskedRegion,
} from '../services/markdown.js';
import {
  FRENCH_LANGUAGE_ENTRY,
  buildCheckResult,
  resolveFrenchLanguage,
  type RawMatch,
} from '../services/normalize.js';
import type {
  CheckInput,
  CheckResult,
  Engine,
  IssueCategory,
  LtLanguageEntry,
} from '../types.js';

export interface GrammalecteConfig {
  url: string;
}

interface GmGrammarError {
  nStart: number;
  nEnd: number;
  sRuleId?: string;
  sType?: string;
  sMessage?: string;
  aSuggestions?: string[];
}

interface GmSpellingError {
  nStart: number;
  nEnd: number;
  sValue?: string;
  aSuggestions?: string[];
}

interface GmParagraph {
  iParagraph?: number;
  lGrammarErrors?: GmGrammarError[];
  lSpellingErrors?: GmSpellingError[];
}

interface GmResponse {
  error?: string;
  data?: GmParagraph[];
}

const HAS_SURROGATES = /[\uD800-\uDFFF]/;

const CATEGORY_BY_TYPE: Record<string, IssueCategory> = {
  typo: 'TYPOGRAPHY', nbsp: 'TYPOGRAPHY', esp: 'TYPOGRAPHY', tab: 'TYPOGRAPHY',
  apos: 'TYPOGRAPHY', liga: 'TYPOGRAPHY', unit: 'TYPOGRAPHY', nf: 'TYPOGRAPHY',
  mapos: 'TYPOGRAPHY',
  poncfin: 'PUNCTUATION', virg: 'PUNCTUATION',
  pleo: 'STYLE', redon1: 'STYLE', redon2: 'STYLE', bs: 'STYLE',
};

function grammalecteCategory(sType: string | undefined): IssueCategory {
  if (!sType) return 'OTHER';
  return CATEGORY_BY_TYPE[sType] ?? 'GRAMMAR';
}

function toUtf16Index(text: string, codePointIndex: number): number {
  if (codePointIndex <= 0 || !HAS_SURROGATES.test(text)) return codePointIndex;
  let cp = 0;
  let utf16 = 0;
  for (const ch of text) {
    if (cp >= codePointIndex) return utf16;
    cp += 1;
    utf16 += ch.length;
  }
  return codePointIndex > cp ? utf16 + (codePointIndex - cp) : utf16;
}

function rejectUnsupported(input: CheckInput): void {
  if (input.picky) {
    throw new Error('Grammalecte unterstützt die Option "picky" nicht.');
  }
  if ((input.disabledRules?.length ?? 0) > 0 || (input.enabledRules?.length ?? 0) > 0) {
    throw new Error('Grammalecte unterstützt "disabled_rules"/"enabled_rules" nicht.');
  }
}

function mapParagraphs(
  payload: GmResponse,
  checkedText: string,
  displayLines: string[],
  regions: MaskedRegion[],
): RawMatch[] {
  const lines = checkedText.split('\n');
  const lineStartCodePoints: number[] = [];
  let codePointOffset = 0;
  for (const line of lines) {
    lineStartCodePoints.push(codePointOffset);
    codePointOffset += Array.from(line).length + 1;
  }

  const matches: RawMatch[] = [];

  for (const paragraph of payload.data ?? []) {
    const lineIndex = (paragraph.iParagraph ?? 0) - 1;
    if (lineIndex < 0 || lineIndex >= lines.length) continue;

    const line = lines[lineIndex];
    const displayLine = displayLines[lineIndex] ?? line;
    const lineStart = lineStartCodePoints[lineIndex];

    for (const err of paragraph.lGrammarErrors ?? []) {
      const startWithin = toUtf16Index(line, err.nStart);
      const endWithin = toUtf16Index(line, err.nEnd);
      const offset = toUtf16Index(checkedText, lineStart + err.nStart);
      const length = Math.max(0, endWithin - startWithin);
      if (overlapsMaskedRegion(offset, length, regions)) continue;

      const message = err.sMessage || err.sRuleId || 'Grammatikfehler';
      matches.push({
        category: grammalecteCategory(err.sType),
        ruleId: err.sRuleId || 'GRAMMALECTE',
        message,
        shortMessage: message,
        context: displayLine,
        contextOffset: startWithin,
        length,
        suggestions: err.aSuggestions ?? [],
        offset,
      });
    }

    for (const err of paragraph.lSpellingErrors ?? []) {
      const startWithin = toUtf16Index(line, err.nStart);
      const endWithin = toUtf16Index(line, err.nEnd);
      const offset = toUtf16Index(checkedText, lineStart + err.nStart);
      const length = Math.max(0, endWithin - startWithin);
      if (overlapsMaskedRegion(offset, length, regions)) continue;

      const word = err.sValue ?? displayLine.slice(startWithin, startWithin + length);
      matches.push({
        category: 'SPELLING',
        ruleId: 'GRAMMALECTE_SPELLING',
        message: `Mot inconnu : << ${word} >>`,
        shortMessage: `Mot inconnu : << ${word} >>`,
        context: displayLine,
        contextOffset: startWithin,
        length,
        suggestions: err.aSuggestions ?? [],
        offset,
      });
    }
  }

  return matches.sort((a, b) => a.offset - b.offset);
}

async function check(input: CheckInput, config: GrammalecteConfig): Promise<CheckResult> {
  rejectUnsupported(input);
  const languageCode = resolveFrenchLanguage(input.language, 'Grammalecte');

  const normalizedText = input.text.replace(/\r\n?/g, '\n');
  if (normalizedText.length > CHARACTER_LIMIT) {
    throw new Error(
      `Text zu lang (${normalizedText.length} Zeichen). Maximum: ${CHARACTER_LIMIT} Zeichen.`,
    );
  }

  const format = input.format ?? 'plain';
  const masked = format === 'markdown'
    ? maskMarkdown(normalizedText)
    : { text: normalizedText, regions: [] as MaskedRegion[] };

  const response = await fetch(`${config.url}/gc_text/fr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ text: masked.text }).toString(),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `Grammalecte API Fehler ${response.status}: ${body || response.statusText}`,
    );
  }

  const payload = await response.json() as GmResponse;
  if (payload.error && !payload.data) {
    throw new Error(`Grammalecte API Fehler: ${payload.error}`);
  }

  const matches = mapParagraphs(
    payload,
    masked.text,
    normalizedText.split('\n'),
    masked.regions,
  );

  return buildCheckResult('French', languageCode, matches, 1);
}

export function createGrammalecteEngine(config: GrammalecteConfig): Engine {
  return {
    id: 'grammalecte',
    capabilities: {
      languages: [FRENCH_LANGUAGE_ENTRY.longCode],
      autoDetect: false,
      picky: false,
      ruleToggle: false,
      markdown: true,
    },
    check: (input) => check(input, config),
    listLanguages: async (): Promise<LtLanguageEntry[]> => [FRENCH_LANGUAGE_ENTRY],
  };
}
