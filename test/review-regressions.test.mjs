// Regression coverage for the whole-repository review. Synthetic mail only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { tools } from '../mcp/src/tools.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS:', name); }
  catch (e) { failed++; console.error('FAIL:', name, e.message); }
}
const tool = (name, args, api = async (_method, _path, body) => body) => tools.find(t => t.name === name).handler(args, api);
await test('MCP search preserves zero limit, size bounds and false flagged', async () => {
  const p = await tool('email_search', { sizeMax: 0, sizeMin: 0, limit: 0, flagged: false });
  assert.deepEqual(p, { limit: 0, flagged: false, sizeMin: 0, sizeMax: 0 });
});
await test('MCP list preserves zero limit', async () => assert.equal((await tool('email_list', { folderId: 'test', limit: 0 })).limit, 0));
await test('MCP forwards and validates explicit search modes', async () => {
  for (const searchMode of ['body', 'fulltext']) {
    assert.equal((await tool('email_search', { query: 'invoice', searchMode })).searchMode, searchMode);
  }
  await assert.rejects(tool('email_search', { query: 'invoice', searchMode: 'indexed' }), e => e.code === 'INVALID_ARGS');
});
await test('disabled MCP switches do not count as a search filter', async () => {
  await assert.rejects(tool('email_search', { unread: false, hasAttachment: false }), /requires a query/);
});
await test('MCP caps HTML and raw bodies, not only plain text', async () => {
  const r = await tool('email_read', { messageId: 1, maxBody: 3 }, async () => ({ parts: { html: 'abcdefgh' }, raw: 'abcdefgh' }));
  assert.equal(r.parts.html, 'abc\n...[truncated]'); assert.equal(r.raw, 'abc\n...[truncated]');
});
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => ({ status: 200, json: async () => ({ error: 'Synthetic failure', code: 'NOT_FOUND' }) });
try {
  for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
    await test(`${module} rejects HTTP-200 error payloads`, async () => {
      const { api } = await import(module);
      await assert.rejects(api('GET', '/test'), e => e.code === 'NOT_FOUND');
    });
  }
} finally { globalThis.fetch = originalFetch; }
await test('both clients give searches longer without overriding an explicit timeout', async () => {
  globalThis.fetch = async (_, opts) => ({ status: 200, json: async () => opts.headers['X-TB-Timeout'] });
  try {
    for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
      const { api } = await import(module);
      assert.equal(await api('GET', '/health'), '30000');
      assert.equal(await api('POST', '/messages/search', {}), '120000');
      assert.equal(await api('POST', '/messages/search', {}, 4567), '4567');
    }
  } finally { globalThis.fetch = originalFetch; }
});
await test('both clients reject unsafe paths before making any HTTP request', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { status: 200, json: async () => ({}) }; };
  try {
    for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
      const { api } = await import(module);
      for (const path of ['relative', '//host/health', '/accounts/../health', '/accounts/./folders',
        '/accounts/%2e%2e/health', '/accounts/.%2e/health', '/accounts/..\\health',
        '/accounts/%2e%2e%2fhealth', '/accounts/test?x/folders', '/accounts/test#x/folders',
        '/accounts/test%3fx/folders', '/accounts/test\n/folders', '/accounts/%ZZ/folders', null]) {
        await assert.rejects(api('GET', path), e => e.code === 'INVALID_ARGS');
      }
      assert.equal(calls, 0);
    }
    for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
      for (const path of ['/health', '/accounts/account1/folders', '/messages/42/headers', '/contacts/a-b.c']) {
        await (await import(module)).api('GET', path);
      }
    }
    assert.equal(calls, 8);
  } finally { globalThis.fetch = originalFetch; }
});
await test('both clients retain useful HTTP and extension error codes', async () => {
  try {
    for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
      const { api } = await import(module);
      for (const [status, data, expected] of [
        [504, {}, 'TIMEOUT'], [503, {}, 'EXTENSION_DISCONNECTED'], [404, {}, 'NOT_FOUND'],
        [400, {}, 'INVALID_ARGS'], [401, {}, 'AUTH_REQUIRED'], [403, {}, 'FORBIDDEN'],
        [200, { error: 'Folder not found' }, 'NOT_FOUND'],
        [500, { error: 'Message not found: 42.' }, 'NOT_FOUND'],
        [500, { error: 'Failure' }, 'THUNDERBIRD_ERROR'],
        [500, { error: 'Not found', code: 'FORBIDDEN' }, 'FORBIDDEN'],
      ]) {
        globalThis.fetch = async () => ({ status, json: async () => data });
        await assert.rejects(api('GET', '/test'), e => e.code === expected);
      }
      globalThis.fetch = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
      await assert.rejects(api('GET', '/test'), e => e.code === 'TIMEOUT' && /still be processing/.test(e.message));
    }
  } finally { globalThis.fetch = originalFetch; }
});
await test('HTTP failures with a null JSON body retain their status', async () => {
  globalThis.fetch = async () => ({ status: 503, json: async () => null });
  try {
    for (const module of ['../cli/src/client.js', '../mcp/src/client.js']) {
      await assert.rejects((await import(module)).api('GET', '/test'), e => e.message === 'HTTP 503' && e.code === 'EXTENSION_DISCONNECTED');
    }
  } finally { globalThis.fetch = originalFetch; }
});
await test('CLI caps HTML/raw bodies inside batch output', async () => {
  const { output } = await import('../cli/src/client.js');
  const write = process.stdout.write; let text = '';
  process.stdout.write = chunk => { text += chunk; return true; };
  try { output([{ parts: { html: 'abcdefgh' }, raw: 'abcdefgh' }], 'json', { maxBody: 3 }); }
  finally { process.stdout.write = write; }
  const data = JSON.parse(text).data[0];
  assert.equal(data.parts.html, 'abc\n...[truncated]'); assert.equal(data.raw, 'abc\n...[truncated]');
});

const header = id => ({ id, date: new Date('2026-01-01'), subject: 'Topic', headerMessageId: 'root@example.invalid', tags: [] });
const messenger = {
  folders: { get: async id => ({ id }), getSubFolders: async () => [], getFolderInfo: async () => ({ totalMessageCount: 7, unreadMessageCount: 2 }) },
  messages: {
    get: async id => header(id), getRaw: async () => 'Message-ID: <root@example.invalid>\r\n\r\nBody',
    getFull: async () => ({ parts: [{ contentType: 'text/plain', body: 'body' }, { contentType: 'text/plain', name: 'note.txt', partName: '1.2', body: 'file content' }] }),
    listAttachments: async () => [{ name: 'note.txt', partName: '1.2', contentType: 'text/plain', size: 12 }],
    query: async q => q.headerMessageId ? { messages: [header(1)], id: 'more' } : { messages: [] },
    continueList: async () => ({ messages: [header(2)] }), abortList: async () => {},
  },
};
const ctx = vm.createContext({ messenger, console, WebSocket: class {}, setTimeout() {}, clearTimeout() {} });
// These regressions exercise explicitly enabled write operations on synthetic mail.
ctx.TB_ACCESS_CONFIG = { send: true, tag: true };
for (const file of ['access-control.js', 'thread-utils.js', 'html-text.js', 'background.js']) vm.runInContext(fs.readFileSync(new URL('../extension/src/' + file, import.meta.url), 'utf8'), ctx);
const handle = (method, path, body) => ctx.handleRequest({ method, path, body });
await test('search defaults to fullText, preserves filters and never retries failed searches', async () => {
  const savedQuery = messenger.messages.query;
  let queries = [];
  messenger.messages.query = async q => { queries.push(q); return { messages: [header(1)] }; };
  try {
    for (const searchMode of [undefined, 'fulltext', 'body']) {
      const result = await handle('POST', '/messages/search', { query: 'invoice', searchMode,
        fromAddress: 'sender@example.org', toAddress: 'Person <recipient@example.org>', subject: 'subject', limit: 25 });
      const q = queries.at(-1);
      assert.equal(q[searchMode === 'body' ? 'body' : 'fullText'], 'invoice');
      assert.equal(q[searchMode === 'body' ? 'fullText' : 'body'], undefined);
      assert.equal(q.author, 'sender@example.org'); assert.equal(q.recipients, 'Person <recipient@example.org>');
      assert.equal(q.subject, 'subject'); assert.equal(q.junk, false);
      assert.equal(result.searchMode, searchMode || 'fulltext');
    }
    const result = await handle('POST', '/messages/search', { query: '', subject: 'invoice' });
    assert.equal(queries.at(-1).body, undefined); assert.equal(queries.at(-1).fullText, undefined);
    assert.equal(result.searchMode, undefined);
    for (const body of [{ query: 42 }, { query: 'x', searchMode: 'indexed' }, { searchMode: null },
                        { fromAddress: 42 }, { toAddress: ['recipient'] }]) {
      await assert.rejects(handle('POST', '/messages/search', body), e => e.code === 'INVALID_ARGS');
    }
    queries = [];
    const failure = new Error('Native search failure');
    messenger.messages.query = async q => { queries.push(q); throw failure; };
    await assert.rejects(handle('POST', '/messages/search', { query: 'invoice' }), e => e === failure);
    assert.equal(queries.length, 1);
    assert.equal(queries[0].fullText, 'invoice');
  } finally { messenger.messages.query = savedQuery; }
});
await test('message dates preserve UTC and add local time with positive, negative and zero offsets', async () => {
  for (const [offset, expected] of [[-120, '2026-01-02T01:30:00.123+02:00'],
    [-180, '2026-01-02T02:30:00.123+03:00'], [-330, '2026-01-02T05:00:00.123+05:30'],
    [360, '2026-01-01T17:30:00.123-06:00'], [0, '2026-01-01T23:30:00.123+00:00']]) {
    const date = new Date('2026-01-01T23:30:00.123Z');
    date.getTimezoneOffset = () => offset;
    const formatted = ctx.formatMessage({ ...header(1), date });
    assert.equal(formatted.date, date.toISOString()); assert.equal(formatted.dateLocal, expected);
    assert.equal(Date.parse(formatted.dateLocal), date.getTime());
  }
  assert.equal(ctx.formatMessage({ id: 1 }).dateLocal, undefined);
});
await test('account roots skip native counts while real-folder failures propagate', async () => {
  const savedFolders = messenger.folders, savedAccounts = messenger.accounts;
  const leaf = { id: 'leaf', name: 'Leaf', isRoot: false };
  const child = { id: 'child', name: 'Child', isRoot: false, subFolders: [leaf] };
  const rootFolder = { id: 'root', name: 'Root', isRoot: true, subFolders: [child] };
  messenger.accounts = { get: async () => ({ rootFolder }), list: async () => [{ id: 'account', rootFolder }] };
  const routes = [['GET', '/accounts/account/folders'],
    ['GET', '/stats'], ['POST', '/stats', {}], ['POST', '/stats', { folders: true }]];
  let failedFolder, count = 7, queried = [];
  messenger.folders = { get: async id => [rootFolder, child, leaf].find(f => f.id === id), getFolderInfo: async folder => {
    queried.push(folder.id);
    if (folder.isRoot) throw Error('Native API does not support root counts');
    if (folder.id === failedFolder) throw Error('Native count failure');
    return { totalMessageCount: count, unreadMessageCount: count ? 2 : 0, newMessageCount: 0 };
  } };
  try {
    for (count of [7, 0]) {
      for (const [method, path, body] of routes) {
        queried = [];
        const result = await handle(method, path, body);
        assert(!queried.includes('root'));
        assert(queried.includes('child') && queried.includes('leaf'));
        const rows = Array.isArray(result) ? result : result.accounts[0].folderDetails;
        if (rows) {
          assert.equal(rows.length, 3);
          assert.equal(rows[0].totalMessageCount, 0);
          assert.equal(rows[1].totalMessageCount, count);
          assert.equal(rows[2].depth, 2);
        }
        if (!Array.isArray(result)) {
          assert.equal(result.totalMessages, 2 * count);
          assert.equal(result.totalUnread, count ? 4 : 0);
        }
      }
    }
    for (failedFolder of ['child', 'leaf']) {
      for (const [method, path, body] of routes) {
        await assert.rejects(handle(method, path, body), /Native count failure/);
      }
      await assert.rejects(handle('POST', '/folders/info', { folderId: failedFolder }), /Native count failure/);
    }
    failedFolder = null;
    assert.equal((await handle('POST', '/folders/info', { folderId: 'child' })).totalMessageCount, 0);
    await assert.rejects(handle('POST', '/folders/info', { folderId: 'root' }), /does not support root/);
    rootFolder.subFolders = [];
    assert.equal((await handle('GET', '/stats')).totalMessages, 0);
  } finally { messenger.folders = savedFolders; messenger.accounts = savedAccounts; }
});
await test('download status uses native headersOnly, accepts empty bodies and propagates read failures', async () => {
  const savedGet = messenger.messages.get, savedFull = messenger.messages.getFull;
  try {
    for (const headersOnly of [false, true]) {
      messenger.messages.get = async id => ({ ...header(id), headersOnly });
      for (const full of [{ contentType: 'text/plain', body: '' },
        { parts: [{ contentType: 'application/pdf', name: 'file.pdf', partName: '1.2' }] }]) {
        messenger.messages.getFull = async (id, options) => {
          assert.equal(id, 1); assert.equal(options.decrypt, false);
          return full;
        };
        const check = await handle('GET', '/messages/1/check-download');
        const status = await handle('GET', '/messages/1/download-status');
        assert.equal(check.downloadState, headersOnly ? 'headers_only' : 'full');
        assert.equal(status.state, check.downloadState);
        assert.equal(check.hasBody, !headersOnly);
      }
    }
    for (const path of ['check-download', 'download-status']) {
      let headersOnly = true;
      messenger.messages.get = async id => ({ ...header(id), headersOnly });
      messenger.messages.getFull = async () => { headersOnly = false; return { contentType: 'text/plain', body: '' }; };
      const result = await handle('GET', '/messages/1/' + path);
      assert.equal(result.state ?? result.downloadState, 'full');
    }
    messenger.messages.get = async () => { throw Error('Native header failure'); };
    for (const path of ['check-download', 'download-status']) {
      await assert.rejects(handle('GET', '/messages/1/' + path), /Native header failure/);
    }
    messenger.messages.getFull = async () => { throw Error('Native read failure'); };
    for (const path of ['check-download', 'download-status']) {
      await assert.rejects(handle('GET', '/messages/1/' + path), /Native read failure/);
    }
  } finally { messenger.messages.get = savedGet; messenger.messages.getFull = savedFull; }
});
await test('download check reports real attachment presence and propagates listing failures', async () => {
  const original = messenger.messages.listAttachments;
  try {
    for (const count of [0, 1, 2]) {
      messenger.messages.listAttachments = async id => {
        assert.equal(id, 1);
        return Array.from({ length: count }, () => ({ name: 'note.txt', partName: '1.2' }));
      };
      const result = await handle('GET', '/messages/1/check-download');
      assert.equal(result.hasAttachments, count > 0);
      assert.equal(result.hasBody, true);
    }
    messenger.messages.listAttachments = async () => { throw new Error('Attachment listing failed'); };
    await assert.rejects(handle('GET', '/messages/1/check-download'), /Attachment listing failed/);
  } finally { messenger.messages.listAttachments = original; }
});
await test('extension rejects malformed IDs and non-boolean operation flags before doing work', async () => {
  for (const body of [{ messageIds: [1.2] }, { messageId: '1' }, { send: 'false' }, { flagged: 'false' }, []]) {
    await assert.rejects(handle('POST', '/compose', body), /INVALID_ARGS/);
  }
});
await test('reply preserves native quotation and refuses to send after preparation failure', async () => {
  let opened, updated, insertion, sent = 0;
  messenger.tabs = { executeScript: async (_id, { code }) => { insertion = code; return [true]; } };
  messenger.compose = {
    beginReply: async (...args) => { opened = args; return { id: 7 }; },
    getComposeDetails: async () => ({ type: 'reply', relatedMessageId: 1, plainTextBody: 'Original quotation', isPlainText: true }),
    setComposeDetails: async (_id, details) => { updated = details; },
    sendMessage: async () => { sent++; },
  };
  const r = await handle('POST', '/reply', { messageId: 1, body: 'Answer', open: true });
  assert.equal(r.tabId, 7); assert.equal(opened[0], 1); assert.equal(opened[2].plainTextBody, undefined);
  assert.equal(updated, undefined); assert(insertion.includes(JSON.stringify('Answer\n\n')));
  assert(!insertion.includes('Original quotation')); assert.equal(sent, 0);
  messenger.tabs.executeScript = async () => { throw Error('preparation failure'); };
  await assert.rejects(handle('POST', '/reply', { messageId: 1, body: 'Answer', send: true }), /tab 7.*inspect it/);
  assert.equal(sent, 0);
});
await test('compose uses native priority and forwards custom headers', async () => {
  let details;
  messenger.compose.beginNew = async (_id, d) => { details = d; return { id: 8 }; };
  await handle('POST', '/compose', { to: 'test@example.invalid', body: 'Text', priority: 'high', header: 'X-Test: one:two', open: true });
  assert.equal(details.priority, 'high'); assert.equal(details.customHeaders[0].name, 'X-Test');
  assert.equal(details.customHeaders[0].value, 'one:two');
  await assert.rejects(handle('POST', '/compose', { header: 'X-Test: one\r\nBcc: injected@example.invalid' }), /INVALID_ARGS/);
});
await test('HTML reply prepends content inside the native document without replacing its quotation', async () => {
  let details, parsed, inserted, opened;
  messenger.tabs = { executeScript: async (_id, { code }) => { inserted = code; return [true]; } };
  ctx.DOMParser = class {
    parseFromString(html, type) {
      parsed = { html, type };
      return { createElement: () => ({ get outerHTML() { return `<div>${this.innerHTML}</div>`; } }) };
    }
  };
  messenger.compose.beginReply = async (_id, _type, d) => { opened = d; return { id: 7 }; };
  messenger.compose.getComposeDetails = async () => ({ type: 'reply', relatedMessageId: 1, body: '<blockquote>Quote</blockquote>', isPlainText: false });
  messenger.compose.setComposeDetails = async (_id, d) => { details = d; };
  await handle('POST', '/reply', { messageId: 1, body: '<b>Answer</b>', isHTML: true, open: true });
  assert.equal(opened.isPlainText, false); assert.equal(parsed.type, 'text/html');
  assert.equal(parsed.html, ''); assert(inserted.includes('<div><b>Answer</b></div>'));
  assert(!inserted.includes('<blockquote>')); assert.equal(details, undefined);
});
await test('search filters partial headers and orders all pages before limiting', async () => {
  const { query, continueList } = messenger.messages;
  const search = body => handle('POST', '/messages/search', body);
  const row = (id, fields) => ({ ...header(id), date: new Date(2026, 0, id), author: 'A <a@example.org>', ...fields });
  let native;
  messenger.messages.query = async q => {
    native = q;
    return { messages: [row(1, { recipients: ['Team <me@example.net>'] })], id: 'next' };
  };
  messenger.messages.continueList = async () => ({ messages: [
    row(2, { ccList: ['me@example.net'] }), row(3, { bccList: ['me@example.net'] }),
    row(4, { author: 'other@else.net', recipients: ['me@example.net'] }),
    row(5, { recipients: ['other@else.net'] }),
  ] });
  try {
    const newest = await search({ limit: 1 });
    assert.equal(newest.messages[0].id, 5);
    assert.equal(newest.hasMore, true);
    const partial = await search({ fromAddress: '@EXAMPLE.org', toAddress: 'Example.NET', limit: 2 });
    assert.equal(native.author, undefined); assert.equal(native.recipients, undefined);
    assert.equal(partial.messages.map(m => m.id).join(), '3,2');
    assert.equal(partial.hasMore, true);
    const mixed = await search({ fromAddress: 'a@example.org', toAddress: 'Team' });
    assert.equal(native.author, 'a@example.org');
    assert.equal(mixed.messages.map(m => m.id).join(), '1');
    assert.equal(mixed.hasMore, false);
    const empty = await search({ limit: 0 });
    assert.equal(empty.total, 0); assert.equal(empty.hasMore, true);
  } finally { Object.assign(messenger.messages, { query, continueList }); }
});
await test('large searches format only the selected page and retain stable ties', async () => {
  const { query } = messenger.messages;
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    ...header(i + 1), date: i === 0 ? undefined : new Date(2026, 0, Math.floor(i / 2)),
  }));
  let formatted = 0;
  for (const row of rows) {
    if (row.date) row.date.toISOString = function () {
      formatted++;
      return Date.prototype.toISOString.call(this);
    };
  }
  messenger.messages.query = async () => ({ messages: rows });
  try {
    const r = await handle('POST', '/messages/search', { limit: 3 });
    assert.equal(r.messages.map(m => m.id).join(), '2999,3000,2997');
    assert.equal(r.hasMore, true);
    assert.equal(formatted, 3);
  } finally { messenger.messages.query = query; }
});
await test('bulk filters and already-tagged messages are skipped before limiting', async () => {
  const saved = messenger.messages.continueList;
  messenger.messages.list = async () => ({ messages: [{ ...header(1), author: 'other' }], id: 'second' });
  messenger.messages.continueList = async () => ({ messages: [
    { ...header(2), author: 'wanted', tags: ['tag'] }, { ...header(3), author: 'wanted' },
  ] });
  const updated = [];
  messenger.messages.update = async id => { updated.push(id); };
  try {
    await handle('POST', '/bulk/tag', { folderId: 'test', from: 'wanted', limit: 1, tagKey: 'tag' });
    assert.deepEqual(updated, [3]);
    const r = await handle('POST', '/messages/list', { folderId: 'test', from: 'wanted', subjectPattern: '^Top', limit: 1 });
    assert.equal(r.messages[0].id, 2); assert.equal(r.hasMore, true);
    await handle('POST', '/bulk/tag', { folderId: 'test', limit: 0, tagKey: 'tag' });
    assert.deepEqual(updated, [3]);
    await assert.rejects(handle('POST', '/bulk/tag', { folderId: 'test', olderThan: null }), /INVALID_ARGS/);
  } finally { messenger.messages.continueList = saved; }
});
await test('attachment listing includes native text attachments', async () => {
  const r = await handle('GET', '/messages/1/attachments'); assert.equal(r[0]?.name, 'note.txt');
});
await test('text attachment is not merged into message body', async () => {
  const r = await handle('GET', '/messages/1'); assert.equal(r.parts.text, 'body'); assert.equal(r.parts.attachments[0]?.name, 'note.txt');
});
await test('attachments without part IDs stay separate on every read path', async () => {
  const saved = messenger.messages.getFull;
  messenger.messages.getFull = async () => ({ parts: [
    { contentType: 'text/plain', body: 'Body' },
    { contentType: 'text/plain', name: 'note.txt', body: 'File' },
    { contentType: 'text/html', headers: { 'content-disposition': ['Attachment; filename=test.html'] }, body: '<p>File</p>' },
    { contentType: 'message/rfc822', name: 'mail.eml', parts: [{ contentType: 'text/plain', body: 'Nested' }] },
  ] });
  try {
    const [batch] = await handle('POST', '/messages/read-batch', { messageIds: [1] });
    for (const { parts } of [batch, await handle('GET', '/messages/1'), await handle('GET', '/messages/1/full')]) {
      assert.equal(parts.text, 'Body');
      assert.equal(parts.html, '');
      assert.equal(parts.attachments.map(a => a.name).join(), 'note.txt,unnamed,mail.eml');
      assert(parts.attachments.every(a => a.partName === undefined));
    }
  } finally { messenger.messages.getFull = saved; }
});
await test('preformatted blocks preserve indentation, tabs, blank lines and nested formatting', async () => {
  const text = nodeValue => ({ nodeType: 3, nodeValue });
  const el = (nodeName, ...childNodes) => ({ nodeType: 1, nodeName, childNodes });
  const pre = el('pre', text('   A   B\n'), el('code', text('\t1   2\n\n\n  3')), el('br'), text('  4  '));
  const expected = '   A   B\n\t1   2\n\n\n  3\n  4  ';
  const render = (...nodes) => {
    ctx.document = { createElement: () => ({ content: el('fragment', ...nodes) }) };
    return ctx.htmlToText('fixture');
  };
  try {
    assert.equal(render(pre), expected);
    assert.equal(render(el('p', text(' Before   block ')), pre, el('p', text(' After '))),
      'Before block\n\n' + expected + '\n\nAfter');
    assert.equal(render(pre, pre), expected + '\n\n' + expected);
  } finally { delete ctx.document; }
});
await test('HTML-only reads extract visible text, preserve HTML and prefer native plain text', async () => {
  const saved = messenger.messages.getFull;
  const html = '<p>Hello<br>World</p><div hidden>skip</div><script>skip</script>';
  const text = nodeValue => ({ nodeType: 3, nodeValue });
  const el = (nodeName, ...childNodes) => ({ nodeType: 1, nodeName, childNodes });
  let parses = 0;
  ctx.document = { createElement(name) {
    assert.equal(name, 'template');
    return { set innerHTML(value) {
      assert.equal(value, html);
      parses++;
      this.content = el('fragment', el('p', text('Hello'), el('br'), text('World')),
        { ...el('div', text('skip')), hasAttribute: key => key === 'hidden' }, el('script', text('skip')));
    } };
  } };
  const parts = [{ contentType: 'text/html', body: html }];
  messenger.messages.getFull = async () => ({ parts });
  try {
    const read = await handle('GET', '/messages/1');
    assert.equal(read.parts.html, html);
    assert.equal(read.parts.text, 'Hello\nWorld');
    assert.equal(read.parts.textFromHtml, true);
    assert.equal(read.parts.textConversionWarning, undefined);
    const [batch] = await handle('POST', '/messages/read-batch', { messageIds: [1] });
    assert.equal(batch.parts.text, read.parts.text);
    assert.equal(batch.parts.textFromHtml, true);
    parts.push({ contentType: 'text/plain', body: 'native' });
    const native = await handle('GET', '/messages/1');
    assert.equal(native.parts.text, 'native');
    assert.equal(native.parts.textFromHtml, undefined);
    assert.equal(parses, 2);
  } finally { messenger.messages.getFull = saved; delete ctx.document; }
});
await test('conversion failures keep HTML and attachments with a content-free warning on all read paths', async () => {
  const saved = messenger.messages.getFull;
  const html = '<p>Original message</p>';
  ctx.document = { createElement() { throw new Error('private parser detail'); } };
  messenger.messages.getFull = async () => ({ parts: [
    { contentType: 'text/html', body: html },
    { contentType: 'text/plain', name: 'note.txt', partName: '1.2' },
  ] });
  try {
    const [batch] = await handle('POST', '/messages/read-batch', { messageIds: [1] });
    for (const result of [batch, await handle('GET', '/messages/1'), await handle('GET', '/messages/1/full')]) {
      assert.equal(result.parts.html, html);
      assert.equal(result.parts.text, '');
      assert.equal(result.parts.textFromHtml, undefined);
      assert.match(result.parts.textConversionWarning, /conversion failed.*parts\.html/);
      assert.equal(result.parts.attachments[0].name, 'note.txt');
      assert.doesNotMatch(JSON.stringify(result), /private parser detail/);
    }
  } finally { messenger.messages.getFull = saved; delete ctx.document; }
});
await test('contact limit is checked before book access and applies across books', async () => {
  let calls = 0;
  messenger.addressBooks = { list: async () => { calls++; return [{ id: 'a' }, { id: 'b' }]; } };
  messenger.contacts = { list: async id => [{ id }] };
  const search = limit => handle('POST', '/contacts/search', { limit });
  try {
    for (const limit of [-1, null, '1', 1.5, 2 ** 53]) await assert.rejects(search(limit), /INVALID_ARGS/);
    assert.equal((await search(0)).length, 0);
    assert.equal(calls, 0);
    assert.equal((await search(1)).length, 1);
    assert.equal((await search()).length, 2);
  } finally { delete messenger.addressBooks; delete messenger.contacts; }
});
await test('thread fails explicitly if neither raw nor full headers can be read', async () => {
  const { getRaw, getFull } = messenger.messages;
  messenger.messages.getRaw = async () => { throw new Error('raw unavailable'); };
  messenger.messages.getFull = async () => { throw new Error('full unavailable'); };
  try {
    await assert.rejects(handle('GET', '/messages/1/thread'), /Thread header lookup failed: full unavailable/);
    messenger.messages.getFull = async () => ({});
    await assert.rejects(handle('GET', '/messages/1/thread'), /Missing message headers/);
  } finally { Object.assign(messenger.messages, { getRaw, getFull }); }
});
await test('thread includes the selected message once even without an indexed match', async () => {
  const { get, getRaw, getFull, query } = messenger.messages;
  messenger.messages.get = async id => ({ ...header(id), subject: '', headerMessageId: '' });
  messenger.messages.getRaw = async () => 'Date: Mon, 14 Dec 2026 10:00:00 +0000\r\n\r\nBody';
  messenger.messages.getFull = async () => ({ headers: {} });
  messenger.messages.query = async () => ({ messages: [] });
  try {
    for (const source of ['raw', 'full', 'unindexed']) {
      if (source === 'full') messenger.messages.getRaw = async () => { throw Error('no raw'); };
      if (source === 'unindexed') messenger.messages.get = get;
      const r = await handle('GET', '/messages/42/thread');
      assert.equal(r.count, 1, source);
      assert.equal(r.thread[0].id, 42);
      assert.equal(r.thread[0].threadMatch, 'original');
    }
    messenger.messages.query = async () => ({ messages: [header(42), header(42)] });
    assert.equal((await handle('GET', '/messages/42/thread')).count, 1);
  } finally { Object.assign(messenger.messages, { get, getRaw, getFull, query }); }
});
await test('thread query consumes later native pages', async () => {
  const r = await handle('GET', '/messages/1/thread'); assert(r.thread.some(m => m.id === 2));
});
await test('thread query failure is not reported as a complete empty result', async () => {
  const saved = messenger.messages.query;
  messenger.messages.query = async () => { throw Error('query failed'); };
  try { await assert.rejects(handle('GET', '/messages/1/thread'), /query failed/); }
  finally { messenger.messages.query = saved; }
});
await test('sync does not fake success by listing folders', async () => assert.rejects(handle('POST', '/sync', { folderId: 'test' }), /Manual sync required/));
await test('sync status uses native message counts', async () => {
  const r = await handle('POST', '/sync/status', { folderId: 'test' }); assert.equal(r.totalMessages, 7); assert.equal(r.unread, 2);
});

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = fs.mkdtempSync(root + '.review-test-');
let filename = '../escape.txt', received = 0, lastBody, listResult = { messages: [{ id: 9 }], bulkFiltersApplied: true }, lastListBody;
let lastTimeout;
const server = createServer(async (req, res) => {
  lastTimeout = req.headers['x-tb-timeout'];
  let body = '';
  for await (const chunk of req) body += chunk;
  if (body) lastBody = JSON.parse(body);
  if (req.url === '/messages/list') lastListBody = lastBody;
  received++;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.url === '/messages/list' ? listResult : req.url.endsWith('/attachments') ? [{ name: filename, partName: '1.2' }]
    : req.url.endsWith('/attachment') ? { data: Buffer.from('synthetic').toString('base64') }
    : req.url === '/messages/read-batch' ? [{ id: 1, subject: 'ok' }, { id: 2, error: 'failed', code: 'NOT_FOUND' }]
    : req.url === '/compose/5' ? { body: 'abcdef', plainTextBody: 'uvwxyz', inlineImages: [
      { src: 'data:image/png;base64,abc', complete: true }, { src: 'abc' }] }
    : req.url === '/messages/2' ? { parts: { html: '<img>' } }
    : req.url === '/messages/3' ? { parts: { html: '<p>Original</p>', textConversionWarning: 'Conversion failure' } }
    : req.url === '/messages/1' ? { parts: { text: 'x'.repeat(2000) } } : { success: true }));
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
async function cli(args) {
  const p = spawn(process.execPath, ['cli/src/cli.js', ...args], { cwd: root,
    env: { ...process.env, TB_BRIDGE_HOST: '127.0.0.1', TB_BRIDGE_PORT: String(server.address().port) },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  p.stdout.on('data', b => { stdout += b; }); p.stderr.on('data', b => { stderr += b; });
  const [code] = await once(p, 'exit'); return { code, stdout, stderr };
}
try {
  await test('CLI field projection keeps batch failures and their IDs visible', async () => {
    const r = await cli(['--compact', '--fields', 'subject', 'read-batch', '1,2']);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).data, [{ subject: 'ok' }, { id: 2, error: 'failed', code: 'NOT_FOUND' }]);
  });
  await test('CLI caps both compose bodies and inline image sources but keeps image metadata', async () => {
    const r = await cli(['inspect-compose', '5', '--max-body', '3']);
    assert.equal(r.code, 0, r.stderr);
    const data = JSON.parse(r.stdout).data;
    assert.equal(data.plainTextBody, 'uvw\n...[truncated]');
    assert.equal(data.plainTextBodyTruncated, true);
    assert.equal(data.body, 'abc\n...[truncated]');
    assert.deepEqual(data.inlineImages, [{ src: 'dat\n...[truncated]', complete: true, srcTruncated: true }, { src: 'abc' }]);
  });
  await test('body-only reports HTML with no readable text instead of empty success', async () => {
    const r = await cli(['read', '2', '--body-only']);
    assert.notEqual(r.code, 0); assert.match(r.stderr, /parts\.html/);
    const failed = await cli(['read', '3', '--body-only']);
    assert.notEqual(failed.code, 0); assert.match(failed.stderr, /conversion failed.*parts\.html/);
    assert.equal(failed.stdout, '');
  });
  await test('malformed numeric arguments never reach the bridge', async () => {
    const before = received;
    for (const args of [['search', 'x', '--limit', '1.5'], ['search', 'x', '--size-min', '1MB'],
      ['search', 'x', '--size-max', ''], ['list', 'folder', '--offset', '-1'], ['recent', '--hours', '2h'],
      ['contacts', '--limit', 'oops'], ['fetch', '1', '--limit', '2x'], ['read', '12x'],
      ['tag', '1x', 'tag'], ['--max-body', '0', 'health'],
      ['--timeout', '2147483648', 'health'], ['--timeout', '0', 'health'], ['health', '--max-body', '5x'],
      ['bulk', 'mark-read', 'folder', '--limit', '2oops'], ['bulk', 'fetch', 'folder', '--limit', '2.5']]) {
      const r = await cli(args);
      assert.notEqual(r.code, 0, args.join(' '));
      assert.equal(JSON.parse(r.stderr).code, 'INVALID_ARGS');
    }
    assert.equal(received, before);
  });
  await test('CLI forwards zero limits, size bounds and explicit search timeout', async () => {
    const r = await cli(['--timeout', '60000', 'search', 'x', '--limit', '0', '--size-max', '0']);
    assert.equal(r.code, 0, r.stderr); assert.equal(lastTimeout, '60000');
    assert.equal(lastBody.limit, 0); assert.equal(lastBody.sizeMax, 0);
    assert.equal((await cli(['contacts', '--limit', '0'])).code, 0);
    assert.equal(lastBody.limit, 0); assert.equal(lastTimeout, '30000');
  });
  await test('CLI forwards default and body-only searches, including metadata-only requests', async () => {
    for (const [args, expected] of [[['search', 'invoice'], 'fulltext'],
      [['search', 'invoice', '--body-only'], 'body'], [['search', '', '--subject', 'invoice'], 'fulltext']]) {
      const r = await cli(args);
      assert.equal(r.code, 0, r.stderr); assert.equal(lastBody.searchMode, expected);
      assert.equal(lastBody.query, args[1]);
      assert.equal(lastTimeout, '120000');
    }
  });
  await test('actual CLI body-only output obeys max-body without changing short or uncapped output', async () => {
    for (const [limit, expected] of [[10, 'x'.repeat(10) + '\n...[truncated]'], [2000, 'x'.repeat(2000)], [null, 'x'.repeat(2000)]]) {
      const r = await cli([...(limit === null ? [] : ['--max-body', String(limit)]), 'read', '1', '--body-only']);
      assert.equal(r.code, 0, r.stderr);
      assert.equal(JSON.parse(r.stdout), expected);
    }
  });
  await test('bridge rejects unsupported read-only mode instead of silently enabling writes', async () => {
    const p = spawn(process.execPath, ['bridge/bridge.js', '--read-only'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = ''; p.stderr.on('data', b => { stderr += b; }); p.stdout.resume();
    const [code] = await once(p, 'exit'); assert.equal(code, 1); assert.match(stderr, /not implemented/);
  });
  await test('XPI build preserves package contents and private permissions on create and overwrite', async () => {
    const build = dir + '/build'; fs.mkdirSync(build + '/scripts', { recursive: true });
    fs.cpSync(root + 'extension', build + '/extension', { recursive: true });
    fs.copyFileSync(root + 'scripts/build-xpi.mjs', build + '/scripts/build-xpi.mjs');
    const version = JSON.parse(fs.readFileSync(build + '/extension/manifest.json')).version;
    const xpi = build + `/dist/thunderbird-cli-${version}.xpi`;
    for (let i = 0; i < 2; i++) {
      if (i) fs.chmodSync(xpi, 0o666);
      const p = spawn(process.execPath, [build + '/scripts/build-xpi.mjs'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = ''; p.stderr.on('data', b => { stderr += b; }); p.stdout.resume();
      const [code] = await once(p, 'exit'); assert.equal(code, 0, stderr);
      assert.equal(fs.statSync(xpi).mode & 0o777, 0o600);
    }
    const { default: AdmZip } = await import('adm-zip');
    const zip = new AdmZip(xpi);
    assert.equal(zip.readAsText('src/background.js'), fs.readFileSync(build + '/extension/src/background.js', 'utf8'));
    assert.equal(zip.readAsText('src/html-text.js'), fs.readFileSync(build + '/extension/src/html-text.js', 'utf8'));
    assert.equal(JSON.parse(zip.readAsText('manifest.json')).version, version);
  });
  fs.mkdirSync(dir + '/downloads');
  await test('download-all rejects attachment path traversal', async () => {
    const r = await cli(['attachment-download', '1', '--all', '--output-dir', dir + '/downloads']);
    assert.notEqual(r.code, 0); assert(!fs.existsSync(dir + '/escape.txt'));
  });
  await test('download-all will not overwrite an existing file', async () => {
    filename = 'saved.txt'; fs.writeFileSync(dir + '/downloads/saved.txt', 'keep');
    const r = await cli(['attachment-download', '1', '--all', '--output-dir', dir + '/downloads']);
    assert.notEqual(r.code, 0); assert.equal(fs.readFileSync(dir + '/downloads/saved.txt', 'utf8'), 'keep');
  });
  await test('downloaded attachment stays private', async () => {
    filename = 'new.txt'; const r = await cli(['attachment-download', '1', '--all', '--output-dir', dir + '/downloads']);
    assert.equal(r.code, 0, r.stderr); assert.equal(fs.statSync(dir + '/downloads/new.txt').mode & 0o777, 0o600);
  });
  await test('malformed destructive IDs do not reach the bridge', async () => {
    const before = received;
    for (const id of ['42oops', '42.5', '42,', '-1', '9007199254740993']) assert.notEqual((await cli(['move', id, 'trash'])).code, 0);
    assert.equal(received, before);
  });
  await test('malformed single-message IDs and bulk counts do not reach the bridge', async () => {
    const before = received;
    for (const args of [['reply', '1oops'], ['forward', '1.2', '--to', 'test@example.invalid'],
      ['fetch', '1oops'], ['bulk', 'tag', 'folder', 'tag', '--older-than', 'oops'],
      ['bulk', 'tag', 'folder', 'tag', '--limit', '1oops']]) assert.notEqual((await cli(args)).code, 0);
    assert.equal(received, before);
  });
  await test('CLI forwards reply HTML flag', async () => {
    const r = await cli(['reply', '1', '--html', '--body', '<b>Answer</b>', '--open']);
    assert.equal(r.code, 0, r.stderr); assert.equal(lastBody.isHTML, true);
  });
  await test('bulk move forwards filters before limiting and requires a compatible extension', async () => {
    const args = ['bulk', 'move', 'source', 'destination', '--from', 'wanted', '--subject', '^Topic', '--older-than', '3', '--limit', '1'];
    const r = await cli(args); assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(lastListBody, { folderId: 'source', limit: 1, from: 'wanted', subjectPattern: '^Topic', olderThan: 3 });
    assert.deepEqual(lastBody, { messageIds: [9], destinationFolderId: 'destination' });
    listResult = { messages: [{ id: 9 }] }; const before = received;
    assert.notEqual((await cli(args)).code, 0); assert.equal(received, before + 1);
  });
} finally {
  await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
