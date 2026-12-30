import { LT_API_URL, CHARACTER_LIMIT } from '../constants.js';
import { markdownToAnnotatedText } from '../services/markdown.js';
import {
  NBSP_RULE_IDS,
  buildCheckResult,
  fromLanguageToolMatch,
  type RawMatch,
} from '../services/normalize.js';
import type {
  CheckInput,
  CheckResult,
  Engine,
  LtCheckResponse,
  LtLanguageEntry,
} from '../types.js';

function getCredentials(): { username: string; apiKey: string } | null {
  const username = process.env.LT_USERNAME;
  const apiKey = process.env.LT_API_KEY;

  if (!username || !apiKey) {
    return null;
  }

  return { username, apiKey };
}

async function ltPost(
  endpoint: string,
  params: Record<string, string>,
): Promise<unknown> {
  const creds = getCredentials();

  const bodyParams: Record<string, string> = { ...params };
  if (creds) {
    bodyParams.username = creds.username;
    bodyParams.apiKey = creds.apiKey;
  }

  const body = new URLSearchParams(bodyParams);

  const response = await fetch(`${LT_API_URL}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `LanguageTool API Fehler ${response.status}: ${text || response.statusText}`,
    );
  }

  return response.json();
}

async function ltGet(endpoint: string): Promise<unknown> {
  const response = await fetch(`${LT_API_URL}/${endpoint}`);
  if (!response.ok) {
    throw new Error(`LanguageTool API Fehler ${response.status}: ${response.statusText}`);
  }
  return response.json();
}

async function check(input: CheckInput): Promise<CheckResult> {
  const text = input.text;
  const language = input.language ?? 'auto';
  const enabledOnly = false;
  const picky = input.picky ?? false;
  const format = input.format ?? 'plain';

  if (text.length > CHARACTER_LIMIT) {
    throw new Error(
      `Text zu lang (${text.length} Zeichen). Maximum: ${CHARACTER_LIMIT} Zeichen.`,
    );
  }

  const annotatedText = format === 'markdown'
    ? markdownToAnnotatedText(text)
    : undefined;
  const enabledRules = input.enabledRules ?? [];
  const enabled = new Set(enabledRules);
  const disabledRules = [...new Set([
    ...(format === 'markdown' ? ['WHITESPACE_RULE'] : []),
    ...NBSP_RULE_IDS.filter((rule) => !enabled.has(rule)),
    ...(input.disabledRules ?? []),
  ])];

  const params: Record<string, string> = { language };

  if (annotatedText) {
    params['data'] = JSON.stringify({ annotation: annotatedText });
  } else {
    params['text'] = text;
  }

  if (picky)                    params['level']         = 'picky';
  if (enabledOnly)              params['enabledOnly']   = 'true';
  if (disabledRules.length > 0) params['disabledRules'] = disabledRules.join(',');
  if (enabledRules.length > 0)  params['enabledRules']  = enabledRules.join(',');

  const raw = await ltPost('check', params) as LtCheckResponse;

  const rawMatches: RawMatch[] = raw.matches.map(fromLanguageToolMatch);

  return buildCheckResult(
    raw.language.detectedLanguage?.name ?? raw.language.name,
    raw.language.detectedLanguage?.code ?? raw.language.code,
    rawMatches,
    raw.language.detectedLanguage?.confidence ?? 1,
  );
}

async function listLanguages(): Promise<LtLanguageEntry[]> {
  const raw = await ltGet('languages') as LtLanguageEntry[];
  return raw.sort((a, b) => a.name.localeCompare(b.name));
}

export function createLanguageToolEngine(): Engine {
  return {
    id: 'languagetool',
    capabilities: {
      languages: 'dynamic',
      autoDetect: true,
      picky: true,
      ruleToggle: true,
      markdown: true,
    },
    check,
    listLanguages,
  };
}
