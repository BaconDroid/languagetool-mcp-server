
export interface LtMatch {
  message: string;
  shortMessage: string;
  replacements: { value: string }[];
  offset: number;
  length: number;
  context: {
    text: string;
    offset: number;
    length: number;
  };
  sentence: string;
  rule: {
    id: string;
    description: string;
    issueType: string;
    category: {
      id: string;
      name: string;
    };
    urls?: { value: string }[];
  };
  type: {
    typeName: string;
  };
  ignoreForIncompleteSentence: boolean;
}

export interface LtDetectedLanguage {
  name: string;
  code: string;
  confidence: number;
  source: string;
}

export interface LtLanguage {
  name: string;
  code: string;
  detectedLanguage: LtDetectedLanguage;
}

export interface LtSoftwareInfo {
  name: string;
  version: string;
  buildDate: string;
  apiVersion: number;
  status: string;
}

export interface LtCheckResponse {
  software: LtSoftwareInfo;
  warnings?: { incompleteResults: boolean };
  language: LtLanguage;
  matches: LtMatch[];
}

export interface LtLanguageEntry {
  name: string;
  code: string;
  longCode: string;
}

export type IssueCategory =
  | 'SPELLING'
  | 'GRAMMAR'
  | 'STYLE'
  | 'PUNCTUATION'
  | 'TYPOGRAPHY'
  | 'OTHER';

export interface FormattedMatch {
  category: IssueCategory;
  ruleId: string;
  message: string;
  shortMessage: string;
  context: string;
  contextHighlight: string;
  suggestions: string[];
  offset: number;
  length: number;
}

export interface CheckResult {
  [key: string]: unknown;
  detectedLanguage: string;
  detectedLanguageCode: string;
  languageConfidence: number;
  totalMatches: number;
  matchesByCategory: Record<IssueCategory, number>;
  matches: FormattedMatch[];
  hasCriticalIssues: boolean;
}

export interface StructuredCheckResult extends CheckResult {
  schemaVersion: string;
  engine?: EngineId;
}

export type EngineId = 'languagetool' | 'grammalecte' | 'grammaria' | 'harper';

export interface EngineCapabilities {
  languages: 'dynamic' | string[];
  autoDetect: boolean;
  picky: boolean;
  ruleToggle: boolean;
  markdown: boolean;
}

export interface CheckInput {
  text: string;
  language?: string;
  picky?: boolean;
  disabledRules?: string[];
  enabledRules?: string[];
  format?: 'plain' | 'markdown';
}

export interface Engine {
  id: EngineId;
  capabilities: EngineCapabilities;
  check(input: CheckInput): Promise<CheckResult>;
  listLanguages(): Promise<LtLanguageEntry[]>;
  close?(): Promise<void>;
}