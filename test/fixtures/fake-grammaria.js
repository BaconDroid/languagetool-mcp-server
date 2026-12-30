#!/usr/bin/env node
// Fake `grammaria serve` process for tests. Protocol (grammaria-rc main.rs):
// request: `<id> <byte length>\n` followed by exactly that many UTF-8 bytes.
// response: one JSON line `{"ready":true}` at startup, then `{"id":<id>,"matches":[...]}`.
process.stdout.write(JSON.stringify({ ready: true }) + '\n');

let buffer = Buffer.alloc(0);
let pendingHeader = null;

function handle(id, text) {
  if (text.includes('CRASH')) {
    process.stderr.write('boom\n');
    process.exit(1);
  }
  if (text.includes('HANG')) {
    return;
  }
  const matches = [];
  const nbspIdx = text.indexOf('NBSPERR');
  if (nbspIdx !== -1) {
    matches.push({
      message: 'Espace insécable manquant',
      shortMessage: 'Espace insécable',
      replacements: [{ value: '\u202f?' }],
      offset: nbspIdx,
      length: 7,
      context: { text, offset: nbspIdx, length: 7 },
      sentence: text,
      type: { typeName: 'Other' },
      rule: {
        id: 'FRENCH_WHITESPACE',
        description: 'Espaces insécables',
        issueType: 'uncategorized',
        category: { id: 'MISC', name: 'Règles de base' },
      },
    });
  }
  const marker = 'FAKEERR';
  let from = 0;
  let idx;
  while ((idx = text.indexOf(marker, from)) !== -1) {
    matches.push({
      message: 'Accord factice',
      shortMessage: 'Accord',
      replacements: [{ value: 'FAKEFIX' }],
      offset: idx,
      length: marker.length,
      context: { text, offset: idx, length: marker.length },
      sentence: text,
      type: { typeName: 'Other' },
      rule: {
        id: 'FAKE_RULE',
        description: 'Fake rule',
        issueType: 'uncategorized',
        category: { id: 'AGREEMENT', name: 'Concordances' },
      },
    });
    from = idx + marker.length;
  }
  process.stdout.write(JSON.stringify({ id, matches }) + '\n');
}

function parseRequests() {
  for (;;) {
    if (pendingHeader === null) {
      const newline = buffer.indexOf(0x0a);
      if (newline === -1) return;
      const header = buffer.subarray(0, newline).toString('utf8').trim();
      buffer = buffer.subarray(newline + 1);
      if (!header) continue;
      const [idText, lengthText] = header.split(' ');
      const id = Number(idText);
      const length = Number(lengthText);
      if (!Number.isInteger(id) || !Number.isInteger(length)) {
        process.stderr.write('bad header\n');
        process.exit(2);
      }
      pendingHeader = { id, length };
    }
    if (buffer.length < pendingHeader.length) return;
    const text = buffer.subarray(0, pendingHeader.length).toString('utf8');
    buffer = buffer.subarray(pendingHeader.length);
    const { id } = pendingHeader;
    pendingHeader = null;
    handle(id, text);
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  parseRequests();
});
process.stdin.on('end', () => process.exit(0));
