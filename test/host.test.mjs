import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { rmSync } from 'node:fs';
import * as mod from '../lib/index.js';

function makeRes() {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  return {
    statusCode: 200,
    headers: {},
    body: '',
    done,
    setHeader(k, v) { this.headers[k] = v; },
    end(value) { this.body = String(value ?? ''); resolve(); },
  };
}

async function call(route, method, url, body) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  const res = makeRes();
  const promise = route.handler(req, res);
  if (body !== undefined) req.emit('data', JSON.stringify(body));
  req.emit('end');
  await promise;
  return { res, json: () => JSON.parse(res.body) };
}

function fakeCtx(hostSearch) {
  const captured = {};
  const registered = [];
  const web = { registerSearchProvider: (p) => registered.push(p) };
  if (typeof hostSearch === 'function') {
    web.searchProviders = new Map([[
      'deepseek-search-api',
      { id: 'deepseek-search-api', title: 'DS Search', available: () => true, search: hostSearch },
    ]]);
  }
  const root = {
    web,
    registered,
    get(name) {
      if (name === 'web') return this.web;
      return undefined;
    },
    effect(fn) {
      const disposer = fn();
      return typeof disposer === 'function' ? disposer : () => {};
    },
    inject(deps, fn) { captured[deps[0]] = fn; },
    captured,
  };
  return root;
}

test('apply registers one search provider and mounts the settings route', () => {
  const root = fakeCtx();
  mod.apply(root, { engine: 'bing' });
  assert.equal(root.registered.length, 1);
  assert.equal(root.registered[0].id, 'rss');
  assert.equal(root.registered[0].available(), true);
  assert.equal(typeof root.registered[0].search, 'function');
  assert.equal(typeof root.captured.webServer, 'function');
  let route = null;
  const sub = {
    webServer: { register: (r) => { route = r; return () => {}; } },
    get: () => undefined,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {}; },
  };
  root.captured.webServer(sub);
  assert.ok(route !== null);
  assert.equal(route.kind, 'prefix');
  assert.equal(route.path, '/api/web-search-rss');
});

test('GET /status and POST /config /detect /vet-urls /probe all work', async () => {
  const root = fakeCtx();
  mod.apply(root, {});
  let route = null;
  root.captured.webServer({
    webServer: { register: (r) => { route = r; return () => {}; } },
    get: () => undefined,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {}; },
  });
  assert.ok(route !== null);

  const status = await call(route, 'GET', '/api/web-search-rss/status');
  assert.equal(status.res.statusCode, 200);
  assert.equal(status.json().ok, true);
  assert.equal(status.json().engines.length, 3);
  assert.equal(status.json().effectiveOrder.length, 3);
  assert.ok(status.json().adRuleCount > 0);
  assert.ok(status.json().seedCount > 0);
  assert.equal(typeof status.json().build, 'string');

  const saved = await call(route, 'POST', '/api/web-search-rss/config', { engine: 'google', maxResults: 4 });
  assert.equal(saved.json().ok, true);
  assert.equal(saved.json().engine, 'google');
  assert.equal(saved.json().maxResults, 4);

  const detect = await call(route, 'POST', '/api/web-search-rss/detect', {});
  assert.equal(detect.json().ok, true);
  assert.equal(typeof detect.json().external, 'boolean');
  assert.equal(detect.json().effectiveOrder.length, 3);

  const vet = await call(route, 'POST', '/api/web-search-rss/vet-urls', {
    urls: ['https://github.com/a/b', 'https://micros0ft.com/login', 'https://example-unknown-site.net/x'],
  });
  assert.equal(vet.json().ok, true);
  assert.equal(vet.json().results.length, 3);
  assert.equal(vet.json().results[0].verdict, 'trusted');
  assert.equal(vet.json().results[1].verdict, 'drop');
  assert.equal(vet.json().results[2].verdict, 'unknown');

  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('format=rss')) return { ok: true, status: 200, text: async () => '<rss></rss>' };
    return { ok: true, status: 200, text: async () => '<li class="b_algo"><h2><a href="https://github.com/a/b">Repo</a></h2><p>Desc</p></li>' };
  };
  try {
    const probe = await call(route, 'POST', '/api/web-search-rss/probe', { query: 'github repo' });
    assert.equal(probe.json().ok, true);
    assert.ok(Array.isArray(probe.json().sources));
    assert.ok(probe.json().diagnostics !== null);
  } finally {
    globalThis.fetch = original;
  }

  const missing = await call(route, 'GET', '/api/web-search-rss/nope');
  assert.equal(missing.res.statusCode, 404);
  assert.equal(missing.json().ok, false);
});

test('status reports the channel list without leaking keys', async () => {
  const root = fakeCtx();
  mod.apply(root, {});
  let route = null;
  root.captured.webServer({
    webServer: { register: (r) => { route = r; return () => {}; } },
    get: () => undefined,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {}; },
  });

  const status = await call(route, 'GET', '/api/web-search-rss/status');
  assert.equal(status.json().mode, 'rss');
  assert.equal(status.json().channels.length, 5);
  assert.equal(status.json().channelPresets.length, 5);
  assert.equal(status.json().channels.find((c) => c.id === 'host-builtin').enabled, true);
  assert.equal(status.json().channels.find((c) => c.id === 'brave').enabled, false);
  assert.ok(Array.isArray(status.json().builtinProviders));

  const saved = await call(route, 'POST', '/api/web-search-rss/config', {
    useRss: false,
    apiChannels: [
      { id: 'custom', enabled: true, baseURL: 'https://api.example.test/search', resultsPath: 'items', apiKey: 'sk-host-test-secret' },
    ],
  });
  assert.equal(saved.json().mode, 'api');
  const custom = saved.json().channels.find((c) => c.id === 'custom');
  assert.equal(custom.hasKey, true);
  assert.ok(!saved.res.body.includes('sk-host-test-secret'));
  assert.ok(custom.keyPreview.startsWith('sk-h'));

  const dry = await call(route, 'POST', '/api/web-search-rss/channel-test', {
    query: 'x', channelId: 'brave', dryRun: true,
  });
  assert.equal(dry.json().dryRun, true);
  assert.equal(dry.json().hasKey, false);
  assert.match(dry.json().error, /API Key/u);

  const hosted = await call(route, 'POST', '/api/web-search-rss/channel-test', {
    query: 'x', channelId: 'host-builtin', dryRun: true,
  });
  assert.equal(hosted.json().ok, true);
  assert.equal(hosted.json().keySource, 'host');
  assert.equal(hosted.json().hasKey, false);
});

test('POST /channel-test runs an enabled draft channel end to end', async () => {
  const root = fakeCtx();
  mod.apply(root, {});
  let route = null;
  root.captured.webServer({
    webServer: { register: (r) => { route = r; return () => {}; } },
    get: () => undefined,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {}; },
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: { items: [{ title: 'Channel Hit', url: 'https://example.com/hit', snippet: 'ok' }] } }),
  });
  try {
    const tested = await call(route, 'POST', '/api/web-search-rss/channel-test', {
      query: 'anything',
      channelId: 'custom',
      draft: [{ id: 'custom', enabled: true, baseURL: 'https://api.example.test/search', resultsPath: 'data.items' }],
    });
    assert.equal(tested.json().ok, true);
    assert.equal(tested.json().sources[0].url, 'https://example.com/hit');
    assert.equal(tested.json().sources[0].title, 'Channel Hit');
  } finally {
    globalThis.fetch = original;
  }
});

/** The saved config.json beats patch config by design, so drop it for tests that pin the patch. */
function clearSavedConfig() {
  try { rmSync(mod.CONFIG_FILE, { force: true }); } catch { /* nothing saved */ }
}

test('provider answers through RSS when every API channel fails and fallback is on', async () => {
  clearSavedConfig();
  const root = fakeCtx();
  mod.apply(root, {
    useRss: false,
    apiFallbackToRss: true,
    apiChannels: [
      { id: 'custom', enabled: true, baseURL: 'https://api.example.test/search' },
    ],
  });
  const provider = root.registered.find((p) => p.id === 'rss');
  assert.ok(provider);
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.example.test')) throw new Error('ECONNREFUSED');
    if (u.includes('format=rss')) return { ok: true, status: 200, text: async () => '<rss></rss>' };
    return {
      ok: true,
      status: 200,
      text: async () => '<li class="b_algo"><h2><a href="https://github.com/a/b">Repo</a></h2><p>Desc</p></li>',
    };
  };
  try {
    const result = await provider.search({ query: 'github repo', maxResults: 3 });
    assert.ok(Array.isArray(result.sources));
    assert.ok(result.sources.length > 0, 'fallback RSS returned no sources');
    assert.equal(result.sources[0].url, 'https://github.com/a/b');
  } finally {
    globalThis.fetch = original;
  }
});

test('provider surfaces the API error when fallback is off', async () => {
  clearSavedConfig();
  const root = fakeCtx();
  mod.apply(root, {
    useRss: false,
    apiFallbackToRss: false,
    apiChannels: [
      { id: 'custom', enabled: true, baseURL: 'https://api.example.test/search' },
    ],
  });
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
  try {
    await assert.rejects(() => provider.search({ query: 'x', maxResults: 3 }), /所有启用的 API 频道都失败了/u);
  } finally {
    globalThis.fetch = original;
  }
});

/** RSS answers: the same list whatever engine is asked; feeds are empty. */
function rssFetch(items) {
  const html = items.map(([url, title, snippet]) =>
    `<li class="b_algo"><h2><a href="${url}">${title}</a></h2><p>${snippet}</p></li>`).join('');
  return async (url) => {
    if (String(url).includes('format=rss')) return { ok: true, status: 200, text: async () => '<rss></rss>' };
    return { ok: true, status: 200, text: async () => html };
  };
}

const RSS_CONFIG = {
  useRss: true, engine: 'google', autoNetwork: false, translate: false,
  rssMinResults: 3, apiFallbackOnLowQuality: true,
};

test('RSS with too few results hands the query to an API channel', async () => {
  clearSavedConfig();
  let apiCalls = 0;
  const root = fakeCtx(async () => {
    apiCalls += 1;
    return { sources: [{ url: 'https://api.example.test/python', title: 'Python docs', snippet: 'python' }] };
  });
  mod.apply(root, RSS_CONFIG);
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = rssFetch([['https://docs.python.org/3/', 'Python docs', 'python language']]);
  try {
    const result = await provider.search({ query: 'python docs', maxResults: 6 });
    assert.equal(apiCalls, 1);
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, 'https://api.example.test/python');
  } finally {
    globalThis.fetch = original;
  }
});

test('RSS with enough relevant results never calls the API channel', async () => {
  clearSavedConfig();
  let apiCalls = 0;
  const root = fakeCtx(async () => { apiCalls += 1; return { sources: [] }; });
  mod.apply(root, RSS_CONFIG);
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = rssFetch([
    ['https://docs.python.org/3/', 'Python docs', 'python language'],
    ['https://docs.python.org/3/tutorial/', 'Python tutorial', 'learn python'],
    ['https://www.python.org/about/', 'About Python', 'python community'],
  ]);
  try {
    const result = await provider.search({ query: 'python docs', maxResults: 6 });
    assert.equal(apiCalls, 0);
    assert.equal(result.sources.length, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test('RSS results unrelated to the query hand over to the API channel', async () => {
  clearSavedConfig();
  let apiCalls = 0;
  const root = fakeCtx(async () => {
    apiCalls += 1;
    return { sources: [{ url: 'https://api.example.test/rocket', title: 'Model rocket kits', snippet: 'rocket' }] };
  });
  mod.apply(root, RSS_CONFIG);
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = rssFetch([
    ['https://learn.microsoft.com/en-us/dotnet/', 'Microsoft Learn documentation', 'Guides for developers'],
    ['https://learn.microsoft.com/en-us/azure/', 'Microsoft Learn documentation', 'Guides for developers'],
    ['https://learn.microsoft.com/en-us/windows/', 'Microsoft Learn documentation', 'Guides for developers'],
  ]);
  try {
    const result = await provider.search({ query: 'model rocket kit', maxResults: 6 });
    assert.equal(apiCalls, 1);
    assert.equal(result.sources[0].url, 'https://api.example.test/rocket');
  } finally {
    globalThis.fetch = original;
  }
});

test('with apiFallbackOnLowQuality off, thin RSS results stay free', async () => {
  clearSavedConfig();
  let apiCalls = 0;
  const root = fakeCtx(async () => { apiCalls += 1; return { sources: [] }; });
  mod.apply(root, { ...RSS_CONFIG, apiFallbackOnLowQuality: false });
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = rssFetch([['https://docs.python.org/3/', 'Python docs', 'python language']]);
  try {
    const result = await provider.search({ query: 'python docs', maxResults: 6 });
    assert.equal(apiCalls, 0);
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, 'https://docs.python.org/3/');
  } finally {
    globalThis.fetch = original;
  }
});

test('when RSS errors and the API fallback also fails, the RSS error is surfaced', async () => {
  clearSavedConfig();
  let apiCalls = 0;
  const root = fakeCtx(async () => { apiCalls += 1; throw new Error('host search down'); });
  mod.apply(root, RSS_CONFIG);
  const provider = root.registered.find((p) => p.id === 'rss');
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('ENETDOWN'); };
  try {
    await assert.rejects(() => provider.search({ query: 'python docs', maxResults: 6 }), /no search engine answered/u);
    assert.equal(apiCalls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
