import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../dist/index.js', import.meta.url));

function startHttpStub(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const entry = { method: req.method, url: req.url, headers: req.headers, body };
      requests.push(entry);
      handler(entry, res);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((done) => {
          server.close(done);
          server.closeAllConnections?.();
        }),
      });
    });
  });
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const ltRequests = [];
let ltLanguages = [
  { name: 'German (Germany)', code: 'de', longCode: 'de-DE' },
  { name: 'English (US)', code: 'en', longCode: 'en-US' },
];
const ltStub = await startHttpStub((entry, res) => {
  ltRequests.push(entry);
  if (entry.url.endsWith('/languages')) {
    sendJson(res, ltLanguages);
    return;
  }
  sendJson(res, {
    software: { name: 'LanguageTool', version: '6.0', buildDate: '', apiVersion: 1, status: 'ok' },
    language: {
      name: 'German (Germany)',
      code: 'de-DE',
      detectedLanguage: { name: 'German (Germany)', code: 'de-DE', confidence: 0.99, source: 'ngram' },
    },
    matches: [{
      message: 'Möglicher Tippfehler',
      shortMessage: 'Tippfehler',
      replacements: [{ value: 'Test' }],
      offset: 4,
      length: 4,
      context: { text: 'Das Tset ist gut.', offset: 4, length: 4 },
      sentence: 'Das Tset ist gut.',
      rule: {
        id: 'GERMAN_SPELLER_RULE',
        description: 'Möglicher Tippfehler',
        issueType: 'misspelling',
        category: { id: 'TYPOS', name: 'Mögliche Tippfehler' },
      },
      type: { typeName: 'Other' },
      ignoreForIncompleteSentence: false,
    }],
  });
});
after(() => ltStub.close());

process.env.LANGUAGETOOL_URL = `${ltStub.url}/v2`;
delete process.env.LT_USERNAME;
delete process.env.LT_API_KEY;

const {
  createEngine,
  getEngine,
  parseEngineId,
  closeEngines,
} = await import('../dist/engines/index.js');

test('parseEngineId accepts known engines and rejects unknown ones', () => {
  assert.equal(parseEngineId('languagetool'), 'languagetool');
  assert.equal(parseEngineId('grammalecte'), 'grammalecte');
  assert.equal(parseEngineId('grammaria'), 'grammaria');
  assert.equal(parseEngineId('harper'), 'harper');
  assert.throws(() => parseEngineId('vale'), /Unbekannte Engine "vale"/);
});

test('getEngine reads GRAMMAR_ENGINE, allows per-call override and caches instances', async () => {
  const env = { GRAMMAR_ENGINE: 'grammalecte', GRAMMALECTE_URL: 'http://127.0.0.1:9' };
  const defaultEngine = getEngine(undefined, env);
  assert.equal(defaultEngine.id, 'grammalecte');

  const overridden = getEngine('languagetool', env);
  assert.equal(overridden.id, 'languagetool');
  assert.equal(getEngine('languagetool', env), overridden);
  assert.equal(getEngine('grammalecte', env), defaultEngine);
  await closeEngines();
});

test('LanguageTool engine maps the API response to the stable CheckResult shape', async () => {
  const engine = createEngine('languagetool');
  assert.equal(engine.id, 'languagetool');
  assert.equal(engine.capabilities.languages, 'dynamic');

  ltRequests.length = 0;
  const result = await engine.check({ text: 'Das Tset ist gut.', language: 'auto', format: 'plain' });

  assert.equal(ltRequests.length, 1);
  assert.equal(ltRequests[0].url, '/v2/check');
  assert.equal(ltRequests[0].method, 'POST');
  const params = new URLSearchParams(ltRequests[0].body);
  assert.equal(params.get('text'), 'Das Tset ist gut.');
  assert.equal(params.get('language'), 'auto');
  assert.equal(params.get('disabledRules'), 'FRENCH_WHITESPACE,FRENCH_WHITESPACE_STRICT');
  assert.equal(params.get('level'), null);
  assert.equal(params.get('username'), null);
  assert.equal(params.get('apiKey'), null);

  assert.equal(result.detectedLanguage, 'German (Germany)');
  assert.equal(result.detectedLanguageCode, 'de-DE');
  assert.equal(result.languageConfidence, 0.99);
  assert.equal(result.totalMatches, 1);
  assert.equal(result.hasCriticalIssues, true);
  assert.deepEqual(result.matchesByCategory, {
    SPELLING: 1, GRAMMAR: 0, STYLE: 0, PUNCTUATION: 0, TYPOGRAPHY: 0, OTHER: 0,
  });
  assert.deepEqual(result.matches[0], {
    category: 'SPELLING',
    ruleId: 'GERMAN_SPELLER_RULE',
    message: 'Möglicher Tippfehler',
    shortMessage: 'Tippfehler',
    context: 'Das Tset ist gut.',
    contextHighlight: 'Das [Tset] ist gut.',
    suggestions: ['Test'],
    offset: 4,
    length: 4,
  });
});

test('LanguageTool engine keeps AnnotatedText for markdown, rule toggles and picky', async () => {
  const engine = createEngine('languagetool');

  ltRequests.length = 0;
  await engine.check({ text: 'Nutze `foo` hier.', format: 'markdown', picky: true });
  const markdownParams = new URLSearchParams(ltRequests[0].body);
  assert.equal(markdownParams.get('text'), null);
  assert.deepEqual(JSON.parse(markdownParams.get('data')).annotation, [
    { text: 'Nutze ' },
    { markup: '`foo`', interpretAs: 'X' },
    { text: ' hier.' },
  ]);
  assert.equal(markdownParams.get('disabledRules'), 'WHITESPACE_RULE,FRENCH_WHITESPACE,FRENCH_WHITESPACE_STRICT');
  assert.equal(markdownParams.get('level'), 'picky');

  ltRequests.length = 0;
  await engine.check({
    text: 'Hallo',
    language: 'de-DE',
    disabledRules: ['RULE_A'],
    enabledRules: ['RULE_B'],
    format: 'markdown',
  });
  const combinedParams = new URLSearchParams(ltRequests[0].body);
  assert.equal(combinedParams.get('disabledRules'), 'WHITESPACE_RULE,FRENCH_WHITESPACE,FRENCH_WHITESPACE_STRICT,RULE_A');
  assert.equal(combinedParams.get('enabledRules'), 'RULE_B');
  assert.equal(combinedParams.get('language'), 'de-DE');

  ltRequests.length = 0;
  await engine.check({ text: 'Bonjour', language: 'fr', enabledRules: ['FRENCH_WHITESPACE'] });
  const enabledParams = new URLSearchParams(ltRequests[0].body);
  assert.equal(enabledParams.get('disabledRules'), 'FRENCH_WHITESPACE_STRICT');
  assert.equal(enabledParams.get('enabledRules'), 'FRENCH_WHITESPACE');
});

test('LanguageTool engine rejects text over the character limit and sorts languages', async () => {
  const engine = createEngine('languagetool');
  await assert.rejects(
    engine.check({ text: 'a'.repeat(40001) }),
    /Text zu lang \(40001 Zeichen\)/,
  );

  ltRequests.length = 0;
  const languages = await engine.listLanguages();
  assert.equal(ltRequests[0].url, '/v2/languages');
  assert.deepEqual(languages.map((l) => l.longCode), ['en-US', 'de-DE']);
});

test('Grammalecte engine maps paragraphs, spelling errors and UTF-16 offsets', async () => {
  const text = '😀 Bonjour\nUn teste ici.\nMotinconnu';
  const paragraphPayload = {
    program: 'grammalecte-fr',
    version: '2.3.0',
    lang: 'fr',
    error: '',
    data: [
      {
        iParagraph: 2,
        lGrammarErrors: [{
          nStart: 3,
          nEnd: 8,
          sRuleId: 'TEST_RULE',
          sType: 'gram',
          sMessage: 'Accord ?',
          aSuggestions: ['test', 'tester'],
        }],
        lSpellingErrors: [],
      },
      {
        iParagraph: 3,
        lGrammarErrors: [],
        lSpellingErrors: [{ nStart: 0, nEnd: 10, sValue: 'Motinconnu' }],
      },
    ],
  };
  const stub = await startHttpStub((entry, res) => sendJson(res, paragraphPayload));
  const engine = createEngine('grammalecte', { GRAMMALECTE_URL: stub.url });

  const result = await engine.check({ text, language: 'auto' });

  assert.equal(stub.requests.length, 1);
  assert.equal(stub.requests[0].method, 'POST');
  assert.equal(stub.requests[0].url, '/gc_text/fr');
  const params = new URLSearchParams(stub.requests[0].body);
  assert.equal(params.get('text'), text);
  assert.equal(params.get('options'), '{"nbsp":false}');

  const line2Start = text.indexOf('Un teste');
  const line3Start = text.indexOf('Motinconnu');
  assert.equal(result.detectedLanguage, 'French');
  assert.equal(result.detectedLanguageCode, 'fr');
  assert.equal(result.totalMatches, 2);
  assert.deepEqual(result.matchesByCategory, {
    SPELLING: 1, GRAMMAR: 1, STYLE: 0, PUNCTUATION: 0, TYPOGRAPHY: 0, OTHER: 0,
  });
  assert.equal(result.hasCriticalIssues, true);

  const grammarMatch = result.matches.find((m) => m.ruleId === 'TEST_RULE');
  assert.equal(grammarMatch.category, 'GRAMMAR');
  assert.equal(grammarMatch.offset, line2Start + 3);
  assert.equal(grammarMatch.length, 5);
  assert.equal(grammarMatch.message, 'Accord ?');
  assert.deepEqual(grammarMatch.suggestions, ['test', 'tester']);
  assert.equal(grammarMatch.context, 'Un teste ici.');
  assert.equal(grammarMatch.contextHighlight, 'Un [teste] ici.');

  const spellingMatch = result.matches.find((m) => m.category === 'SPELLING');
  assert.equal(spellingMatch.ruleId, 'GRAMMALECTE_SPELLING');
  assert.equal(spellingMatch.offset, line3Start);
  assert.equal(spellingMatch.length, 10);
  assert.equal(spellingMatch.contextHighlight, '[Motinconnu]');
  assert.match(spellingMatch.message, /Motinconnu/);

  assert.deepEqual(await engine.listLanguages(), [{ name: 'French', code: 'fr', longCode: 'fr' }]);
  await stub.close();
});

test('Grammalecte sends NBSP checks off by default and accepts option overrides', async () => {
  const stub = await startHttpStub((entry, res) => sendJson(res, { error: '', data: [] }));
  const defaultEngine = createEngine('grammalecte', { GRAMMALECTE_URL: stub.url });
  await defaultEngine.check({ text: 'Bonjour!', language: 'fr' });
  assert.equal(
    new URLSearchParams(stub.requests[0].body).get('options'),
    '{"nbsp":false}',
  );

  const customEngine = createEngine('grammalecte', {
    GRAMMALECTE_URL: stub.url,
    GRAMMALECTE_OPTIONS: '{"nbsp":true,"typo":false}',
  });
  await customEngine.check({ text: 'Bonjour!', language: 'fr' });
  assert.equal(
    new URLSearchParams(stub.requests[1].body).get('options'),
    '{"nbsp":true,"typo":false}',
  );

  assert.throws(
    () => createEngine('grammalecte', { GRAMMALECTE_URL: stub.url, GRAMMALECTE_OPTIONS: '{bad' }),
    /GRAMMALECTE_OPTIONS/,
  );
  await stub.close();
});

test('Grammalecte engine keeps offsets in the original text with CRLF and emoji', async () => {
  const entryStub = await startHttpStub((entry, res) => {
    const requestText = new URLSearchParams(entry.body).get('text');
    const lines = requestText.split(/\r\n|\r|\n/);
    const line1 = lines[0];
    const line1Start = Array.from(line1.slice(0, line1.indexOf('teste'))).length;
    sendJson(res, {
      error: '',
      data: [
        {
          iParagraph: 1,
          lGrammarErrors: [{
            nStart: line1Start,
            nEnd: line1Start + 5,
            sRuleId: 'EMOJI_RULE',
            sType: 'gn',
            sMessage: 'Accord',
            aSuggestions: [],
          }],
          lSpellingErrors: [],
        },
        {
          iParagraph: 2,
          lGrammarErrors: [{
            nStart: 0,
            nEnd: 5,
            sRuleId: 'CRLF_RULE',
            sType: 'gn',
            sMessage: 'Accord',
            aSuggestions: [],
          }],
          lSpellingErrors: [],
        },
      ],
    });
  });
  const engine = createEngine('grammalecte', { GRAMMALECTE_URL: entryStub.url });

  const text = '\u{1F600} Un teste.\r\nCette \u00e9v\u00e9nement.';
  const result = await engine.check({ text, language: 'fr-FR' });

  const sent = new URLSearchParams(entryStub.requests[0].body).get('text');
  assert.equal(sent, text);

  const emojiMatch = result.matches.find((m) => m.ruleId === 'EMOJI_RULE');
  assert.equal(emojiMatch.offset, text.indexOf('teste'));
  assert.equal(emojiMatch.length, 5);
  assert.equal(emojiMatch.contextHighlight, '\u{1F600} Un [teste].');

  const crlfMatch = result.matches.find((m) => m.ruleId === 'CRLF_RULE');
  assert.equal(crlfMatch.offset, text.indexOf('Cette'));
  assert.equal(crlfMatch.length, 5);
  assert.equal(crlfMatch.contextHighlight, '[Cette] \u00e9v\u00e9nement.');
  await entryStub.close();
});

test('Grammalecte engine masks markdown, drops matches on markup and rejects unsupported options', async () => {
  const stub = await startHttpStub((entry, res) => sendJson(res, {
    error: '',
    data: [{
      iParagraph: 1,
      lGrammarErrors: [
        { nStart: 3, nEnd: 10, sRuleId: 'IN_MARKUP', sType: 'gram', sMessage: 'Code', aSuggestions: [] },
        { nStart: 11, nEnd: 14, sRuleId: 'REAL', sType: 'typo', sMessage: 'Ici', aSuggestions: [] },
      ],
      lSpellingErrors: [],
    }],
  }));
  const engine = createEngine('grammalecte', { GRAMMALECTE_URL: stub.url });

  const source = 'Un `teste` ici.';
  const result = await engine.check({ text: source, format: 'markdown' });

  const sent = new URLSearchParams(stub.requests[0].body).get('text');
  assert.equal(sent, 'Un         ici.');
  assert.equal(sent.length, source.length);
  assert.equal(result.totalMatches, 1);
  assert.equal(result.matches[0].ruleId, 'REAL');
  assert.equal(result.matches[0].category, 'TYPOGRAPHY');
  assert.equal(result.matches[0].offset, 11);
  assert.equal(result.matches[0].context, source);
  assert.equal(result.matches[0].contextHighlight, 'Un `teste` [ici].');

  await assert.rejects(engine.check({ text: 'x', picky: true }), /picky/);
  await assert.rejects(engine.check({ text: 'x', disabledRules: ['A'] }), /disabled_rules/);
  await assert.rejects(engine.check({ text: 'x', enabledRules: ['A'] }), /enabled_rules/);
  await assert.rejects(engine.check({ text: 'x', language: 'de-DE' }), /nur Französisch/);
  await assert.rejects(engine.check({ text: 'a'.repeat(40001) }), /Text zu lang/);
  await stub.close();
});

function makeFakeGrammariaBin() {
  const dir = mkdtempSync(join(tmpdir(), 'grammaria-bin-'));
  const bin = join(dir, 'fake-grammaria');
  const fixture = fileURLToPath(new URL('./fixtures/fake-grammaria.js', import.meta.url));
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`);
  chmodSync(bin, 0o755);
  return { bin, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('Grammaria engine speaks framed serve protocol, maps matches and restarts after a crash', { timeout: 10000 }, async () => {
  const fake = makeFakeGrammariaBin();
  const engine = createEngine('grammaria', { GRAMMARIA_BIN: fake.bin });
  try {
    const text = '😀 Un FAKEERR ici.';
    const result = await engine.check({ text, language: 'auto' });
    const expectedOffset = text.indexOf('FAKEERR');

    assert.equal(result.detectedLanguage, 'French');
    assert.equal(result.detectedLanguageCode, 'fr');
    assert.equal(result.totalMatches, 1);
    assert.equal(result.matches[0].ruleId, 'FAKE_RULE');
    assert.equal(result.matches[0].category, 'GRAMMAR');
    assert.equal(result.matches[0].offset, expectedOffset);
    assert.equal(result.matches[0].length, 7);
    assert.deepEqual(result.matches[0].suggestions, ['FAKEFIX']);
    assert.equal(result.matches[0].contextHighlight, `😀 Un [FAKEERR] ici.`);

    const markdownResult = await engine.check({ text: 'Un `FAKEERR` ici.', format: 'markdown' });
    assert.equal(markdownResult.totalMatches, 0);

    const second = await engine.check({ text: 'Encore FAKEERR.' });
    assert.equal(second.matches[0].offset, 'Encore FAKEERR.'.indexOf('FAKEERR'));

    await assert.rejects(engine.check({ text: 'CRASH' }), /Grammaria-Prozess beendet/);
    const afterCrash = await engine.check({ text: 'Un FAKEERR.' });
    assert.equal(afterCrash.totalMatches, 1);
    assert.equal(afterCrash.matches[0].offset, 'Un FAKEERR.'.indexOf('FAKEERR'));

    const nbspDefault = await engine.check({ text: 'Un NBSPERR.' });
    assert.equal(nbspDefault.totalMatches, 0);
    const nbspEnabled = await engine.check({
      text: 'Un NBSPERR.',
      enabledRules: ['FRENCH_WHITESPACE'],
    });
    assert.equal(nbspEnabled.totalMatches, 1);
    assert.equal(nbspEnabled.matches[0].ruleId, 'FRENCH_WHITESPACE');

    await assert.rejects(engine.check({ text: 'x', picky: true }), /picky/);
    await assert.rejects(engine.check({ text: 'x', disabledRules: ['A'] }), /disabled_rules/);
    await assert.rejects(engine.check({ text: 'x', enabledRules: ['OTHER_RULE'] }), /enabled_rules/);
    await assert.rejects(engine.check({ text: 'x', language: 'en-US' }), /nur Französisch/);

    assert.deepEqual(await engine.listLanguages(), [{ name: 'French', code: 'fr', longCode: 'fr' }]);
  } finally {
    await engine.close?.();
    fake.cleanup();
  }
});

test('Grammaria engine times out a stuck request and recovers on the next check', { timeout: 10000 }, async () => {
  const fake = makeFakeGrammariaBin();
  const engine = createEngine('grammaria', {
    GRAMMARIA_BIN: fake.bin,
    GRAMMARIA_TIMEOUT_MS: '200',
  });
  try {
    await assert.rejects(engine.check({ text: 'HANG please' }), /Zeitüberschreitung nach 200 ms/);
    const result = await engine.check({ text: 'Un FAKEERR.' });
    assert.equal(result.totalMatches, 1);
    assert.equal(result.matches[0].offset, 'Un FAKEERR.'.indexOf('FAKEERR'));
  } finally {
    await engine.close?.();
    fake.cleanup();
  }
});

test('Harper engine checks English text, maps categories and honors dialects', async () => {
  const engine = createEngine('harper');
  try {
    const text = 'She go to the store. We was happy.';
    const result = await engine.check({ text, language: 'auto' });
    assert.equal(result.detectedLanguage, 'English (US)');
    assert.equal(result.detectedLanguageCode, 'en-US');
    assert.equal(result.totalMatches, 2);
    assert.deepEqual(result.matchesByCategory, {
      SPELLING: 0, GRAMMAR: 2, STYLE: 0, PUNCTUATION: 0, TYPOGRAPHY: 0, OTHER: 0,
    });
    assert.equal(result.hasCriticalIssues, true);
    assert.deepEqual(
      result.matches.map((m) => [m.ruleId, m.category, m.offset, m.length, m.suggestions[0]]),
      [
        ['HARPER_AGREEMENT', 'GRAMMAR', 4, 2, 'goes'],
        ['HARPER_AGREEMENT', 'GRAMMAR', 24, 3, 'were'],
      ],
    );
    assert.equal(result.matches[0].contextHighlight, 'She [go] to the store. We was happy.');

    const gb = await engine.check({ text: 'The colour is nice.', language: 'en-GB' });
    assert.equal(gb.totalMatches, 0);
    assert.equal(gb.detectedLanguageCode, 'en-GB');
    const us = await engine.check({ text: 'The colour is nice.', language: 'en-US' });
    assert.equal(us.totalMatches, 1);
    assert.equal(us.matches[0].ruleId, 'HARPER_SPELLING');
    assert.equal(us.matches[0].suggestions[0], 'color');

    await assert.rejects(engine.check({ text: 'x', language: 'de-DE' }), /nur Englisch/);
    await assert.rejects(engine.check({ text: 'x', picky: true }), /picky/);
    await assert.rejects(engine.check({ text: 'x', disabledRules: ['A'] }), /disabled_rules/);
    await assert.rejects(engine.check({ text: 'a'.repeat(40001) }), /Text zu lang/);
  } finally {
    await engine.close?.();
  }
});

test('Harper engine uses its markdown parser and keeps original offsets', async () => {
  const engine = createEngine('harper');
  try {
    const text = 'Use `teh` here and teh there.\n\n```js\nconst x = 1;\n```\n\nIts a test.';
    const result = await engine.check({ text, format: 'markdown' });
    assert.equal(result.totalMatches, 2);
    assert.deepEqual(
      result.matches.map((m) => [m.ruleId, m.offset, m.length, m.suggestions[0]]),
      [
        ['HARPER_TYPO', text.indexOf('teh there'), 3, 'the'],
        ['HARPER_PUNCTUATION', text.indexOf('Its a test'), 3, "It's"],
      ],
    );
    assert.equal(result.matches[0].contextHighlight, 'Use `teh` here and [teh] there.');
  } finally {
    await engine.close?.();
  }
});

test('Harper exposes its English dialects as languages', async () => {
  const engine = createEngine('harper');
  assert.deepEqual(engine.capabilities.languages, ['en-AU', 'en-CA', 'en-IN', 'en-GB', 'en-US']);
  assert.deepEqual(
    (await engine.listLanguages()).map((language) => language.longCode),
    ['en-AU', 'en-CA', 'en-IN', 'en-GB', 'en-US'],
  );
  await engine.close?.();
});

test('MCP tool routes a per-call engine selection and reports it in structuredContent', { timeout: 10000 }, async (t) => {
  const stub = await startHttpStub((entry, res) => {
    sendJson(res, {
      error: '',
      data: [{
        iParagraph: 1,
        lGrammarErrors: [{
          nStart: 3, nEnd: 8, sRuleId: 'TOOL_RULE', sType: 'gram', sMessage: 'Accord', aSuggestions: ['test'],
        }],
        lSpellingErrors: [],
      }],
    });
  });

  const child = spawn(process.execPath, [ENTRY], {
    env: {
      ...process.env,
      TRANSPORT: 'stdio',
      GRAMMAR_ENGINE: 'languagetool',
      LANGUAGETOOL_URL: 'http://127.0.0.1:9/v2',
      GRAMMALECTE_URL: stub.url,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGKILL');
    await stub.close();
  });

  const messages = [];
  let pending = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    pending += chunk;
    let newline;
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      if (line) messages.push(JSON.parse(line));
    }
  });

  const waitFor = (id) => new Promise((resolve, reject) => {
    const deadline = Date.now() + 8000;
    const poll = () => {
      const hit = messages.find((m) => m.id === id);
      if (hit) return resolve(hit);
      if (Date.now() > deadline) return reject(new Error(`no response for id=${id}`));
      setTimeout(poll, 20);
    };
    poll();
  });

  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  await waitFor(1);
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'lt_check_text', arguments: { text: 'Un teste.', engine: 'grammalecte' } },
  });
  const response = await waitFor(2);

  assert.equal(response.result.isError, undefined);
  assert.equal(response.result.structuredContent.engine, 'grammalecte');
  assert.equal(response.result.structuredContent.schemaVersion, '1.0');
  assert.equal(response.result.structuredContent.totalMatches, 1);
  assert.equal(response.result.structuredContent.matches[0].ruleId, 'TOOL_RULE');
  assert.match(response.result.content[0].text, /\[teste\]/);
  assert.equal(stub.requests.length, 1);
  assert.equal(stub.requests[0].url, '/gc_text/fr');
});
