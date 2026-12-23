import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINES, ENGINE_IDS, ORDER_INTERNAL, ORDER_EXTERNAL, BUILD_TAG, AUTHOR_NAME, AUTHOR_HOME,
  DEFAULTS, normalizeConfig, saveConfig, getConfig, CONFIG_FILE,
  looksRelevant, rssShortfall,
  AD_RULE_COUNT, isAdUrl, isInternalUrl,
  OFFICIAL_DOMAINS, SEED_COUNT, registrableDomain, assessUrl,
  parseTrustedDomains, vetSources, hiddenTrace,
  detectNetwork, resolveEngineOrder,
  parseRss, parseBingHtml, parseGoogleHtml,
  decodeBingRedirect, decodeGoogleRedirect,
  toSearchKeywords, stripChineseFiller, isChinese, chineseQueryToKeywords, searchRss,
  CHANNEL_PRESETS, CHANNEL_IDS, DEFAULTS as CHANNEL_DEFAULTS, defaultChannels, normalizeChannel,
  mergeChannels, publicChannels, maskKey, listHostBuiltinProviders, resolveChannelKey,
  searchOneChannel, searchViaChannels,
} from '../lib/index.js';

test('exactly three engines, cn-bing first by default', () => {
  assert.equal(ENGINES.length, 3);
  assert.deepEqual(ENGINE_IDS, ['cn-bing', 'bing', 'google']);
  assert.equal(DEFAULTS.engine, 'cn-bing');
  assert.equal(DEFAULTS.blockAds, true);
  assert.equal(DEFAULTS.checkOfficial, true);
  assert.equal(DEFAULTS.strictOfficial, false);
  assert.equal(DEFAULTS.trustedDomainsUrl, '');
  assert.equal(DEFAULTS.autoNetwork, true);
  assert.equal(DEFAULTS.rssMinResults, 3);
  assert.equal(DEFAULTS.apiFallbackOnLowQuality, true);
  assert.equal(ENGINES.find((e) => e.id === 'cn-bing').base, 'https://cn.bing.com/search');
  assert.equal(ENGINES.find((e) => e.id === 'google').rss, false);
  assert.deepEqual(ORDER_INTERNAL, ['cn-bing', 'bing', 'google']);
  assert.deepEqual(ORDER_EXTERNAL, ['google', 'bing', 'cn-bing']);
});

test('author mark is folded into an opaque build tag', () => {
  assert.equal(AUTHOR_NAME, 'KILL-STAR SX');
  assert.equal(AUTHOR_HOME, 'https://github.com/KILLSTARSX');
  assert.match(BUILD_TAG, /^[0-9a-f]+$/u);
  assert.ok(BUILD_TAG.length >= 20);
  assert.match(hiddenTrace(), /^[0-9a-f]+\.[0-9a-f]+$/u);
});

test('no domestic or browser engine can be configured', () => {
  for (const bad of ['baidu', 'sogou', '360', 'so.com', 'browser', 'cn-bing-ads']) {
    assert.equal(normalizeConfig({ engine: bad }).engine, undefined);
  }
  assert.equal(normalizeConfig({ engine: 'google' }).engine, 'google');
});

test('normalizeConfig whitelists keys and validates types', () => {
  const n = normalizeConfig({
    engine: 'google', maxResults: 999, blockAds: 'yes', debug: true,
    evil: 1, trustedDomainsUrl: 'https://example.com/list.txt',
  });
  assert.equal(n.engine, 'google');
  assert.equal(n.maxResults, 20);
  assert.equal(n.blockAds, undefined);
  assert.equal(n.debug, true);
  assert.equal(n.evil, undefined);
  assert.equal(n.trustedDomainsUrl, 'https://example.com/list.txt');
  assert.equal(normalizeConfig({ trustedDomainsUrl: 'javascript:alert(1)' }).trustedDomainsUrl, '');
  assert.equal(normalizeConfig({ maxResults: 0 }).maxResults, undefined);
});

test('RSS fallback settings are validated and clamped', () => {
  assert.equal(normalizeConfig({ rssMinResults: 0 }).rssMinResults, undefined);
  assert.equal(normalizeConfig({ rssMinResults: -2 }).rssMinResults, undefined);
  assert.equal(normalizeConfig({ rssMinResults: 'many' }).rssMinResults, undefined);
  assert.equal(normalizeConfig({ rssMinResults: true }).rssMinResults, undefined);
  assert.equal(normalizeConfig({ rssMinResults: null }).rssMinResults, undefined);
  assert.equal(normalizeConfig({ rssMinResults: 2.9 }).rssMinResults, 2);
  assert.equal(normalizeConfig({ rssMinResults: 999 }).rssMinResults, 20);
  assert.equal(normalizeConfig({ apiFallbackOnLowQuality: false }).apiFallbackOnLowQuality, false);
  assert.equal(normalizeConfig({ apiFallbackOnLowQuality: 'no' }).apiFallbackOnLowQuality, undefined);
});

test('looksRelevant matches query terms in title, snippet or url', () => {
  const unrelated = [{ title: 'Microsoft Learn documentation', snippet: 'Guides for developers', url: 'https://learn.microsoft.com/en-us/' }];
  assert.equal(looksRelevant('model rocket kit', unrelated), false);
  assert.equal(looksRelevant('model rocket kit', [{ title: 'Model rocket starter kit', snippet: '', url: 'https://shop.example/1' }]), true);
  assert.equal(looksRelevant('model rocket kit', [{ title: 'Rocket', snippet: '', url: 'https://example.org/category/kit' }]), true);
  assert.equal(looksRelevant('请问白上吹雪是谁', [{ title: '白上吹雪 官方资料', snippet: '', url: 'https://example.org/fubuki' }]), true);
  assert.equal(looksRelevant('请问白上吹雪是谁', [{ title: '在线新华字典', snippet: '按偏旁查字', url: 'https://example.org/zdic' }]), false);
  assert.equal(looksRelevant('what is the', unrelated), true);
  assert.equal(looksRelevant('请问是什么', unrelated), true);
});

test('rssShortfall: empty, too few, off-topic, or no fallback', () => {
  const config = { maxResults: 10, rssMinResults: 3, apiFallbackOnLowQuality: true };
  const relevant = [
    { title: 'Python docs', snippet: 'python language', url: 'https://docs.python.org/3/' },
    { title: 'Python tutorial', snippet: 'python basics', url: 'https://example.org/python/1' },
  ];
  const offTopic = [
    { title: 'Microsoft Learn documentation', snippet: 'Guides for developers', url: 'https://learn.microsoft.com/en-us/' },
  ];
  assert.deepEqual(rssShortfall(config, { query: 'python docs', maxResults: 10 }, []), { reason: 'empty', count: 0, minWanted: 3 });
  assert.deepEqual(rssShortfall(config, { query: 'python docs', maxResults: 10 }, relevant), { reason: 'too-few', count: 2, minWanted: 3 });
  assert.equal(rssShortfall(config, { query: 'python docs', maxResults: 2 }, relevant), null);
  assert.deepEqual(rssShortfall(config, { query: 'model rocket kit', maxResults: 10 }, [1, 2, 3].map(() => ({ ...offTopic[0] }))), { reason: 'off-topic', count: 3, minWanted: 3 });
  assert.equal(rssShortfall({ ...config, apiFallbackOnLowQuality: false }, { query: 'python docs', maxResults: 10 }, relevant), null);
  assert.equal(rssShortfall({ ...config, rssMinResults: 1, apiFallbackOnLowQuality: false }, { query: 'model rocket kit' }, offTopic), null);
});

test('saveConfig persists and is live', () => {
  const next = saveConfig({ maxResults: 7, engine: 'google' });
  assert.equal(next.maxResults, 7);
  assert.equal(getConfig().engine, 'google');
  assert.equal(typeof CONFIG_FILE, 'string');
  saveConfig({ maxResults: 10, engine: 'cn-bing' });
});

test('ad blocking rules cover hosts, paths, click ids and engine ads', () => {
  assert.ok(AD_RULE_COUNT >= 30);
  assert.equal(isAdUrl('https://www.bing.com/aclick?u=x'), true);
  assert.equal(isAdUrl('https://ads.doubleclick.net/click'), true);
  assert.equal(isAdUrl('https://example.com/page?gclid=abc'), true);
  assert.equal(isAdUrl('https://github.com/a/b'), false);
  assert.equal(isInternalUrl('https://www.bing.com/search?q=x'), true);
  assert.equal(isInternalUrl('https://www.google.com/search?q=x'), true);
  assert.equal(isInternalUrl('https://github.com/a/b'), false);
  const adsOff = vetSources([{ url: 'https://ads.doubleclick.net/click' }], { blockAds: false });
  assert.equal(adsOff.items.length, 1);
  const adsOn = vetSources([{ url: 'https://ads.doubleclick.net/click' }], { blockAds: true });
  assert.equal(adsOn.items.length, 0);
  assert.equal(adsOn.stats.ads, 1);
});

test('official library: trusted pass, look-alikes and literals drop', () => {
  assert.ok(SEED_COUNT >= 100);
  assert.equal(assessUrl('https://github.com/microsoft/winget-pkgs').verdict, 'trusted');
  assert.equal(assessUrl('https://www.python.org/downloads/').verdict, 'trusted');
  assert.equal(assessUrl('https://micros0ft.com/login').verdict, 'drop');
  assert.equal(assessUrl('https://xn--pple-43d.com/').verdict, 'drop');
  assert.equal(assessUrl('http://192.168.1.5/download').verdict, 'drop');
  assert.equal(assessUrl('https://example-unknown-site.com/page').verdict, 'unknown');
});

test('registrableDomain uses the compact public-suffix table', () => {
  assert.equal(registrableDomain('www.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('a.b.example.com.cn'), 'example.com.cn');
  assert.equal(registrableDomain('foo.github.io'), 'foo.github.io');
  assert.equal(registrableDomain('www.python.org'), 'python.org');
  assert.equal(registrableDomain('localhost'), 'localhost');
});

test('strictOfficial drops everything outside the library', () => {
  const items = [{ url: 'https://example-unknown-site.net/download' }];
  assert.equal(vetSources(items, { strictOfficial: true }).items.length, 0);
  assert.equal(vetSources(items, { strictOfficial: false }).items.length, 1);
  const lib = OFFICIAL_DOMAINS.includes('github.com') ? [{ url: 'https://github.com/a/b' }] : [];
  assert.equal(vetSources(lib, { strictOfficial: true }).items.length, lib.length);
});

test('parseTrustedDomains handles json, lines and tranco csv', () => {
  const json = parseTrustedDomains('["https://a.example.org/x", "b.example.org"]');
  assert.ok(json.includes('example.org'));
  assert.equal(json.length, 1);
  const csv = '1,google.com\n2,python.org\n# comment line\n3,foo.co.uk\n';
  const list = parseTrustedDomains(csv);
  assert.ok(list.includes('google.com'));
  assert.ok(list.includes('python.org'));
  assert.ok(list.includes('foo.co.uk'));
  assert.equal(parseTrustedDomains('').length, 0);
});

test('detectNetwork is local and reads proxy / virtual adapters', () => {
  const plain = detectNetwork({}, { eth0: [{ family: 'IPv4', address: '192.168.1.10' }] });
  assert.equal(plain.external, false);
  assert.equal(plain.proxy, false);
  const proxied = detectNetwork({ HTTPS_PROXY: 'http://127.0.0.1:7890' }, {});
  assert.equal(proxied.external, true);
  assert.equal(proxied.proxy, true);
  const virtual = detectNetwork({}, {
    eth0: [{ family: 'IPv4', address: '192.168.1.10' }],
    utun3: [{ family: 'IPv4', address: '10.8.0.2' }],
  });
  assert.equal(virtual.external, true);
  assert.ok(virtual.reasons.some((r) => r.includes('utun3')));
});

test('resolveEngineOrder: external prefers google, internal prefers cn.bing, explicit wins', () => {
  assert.deepEqual(resolveEngineOrder({ autoNetwork: true, engine: 'cn-bing' }, { external: true }), ['google', 'bing', 'cn-bing']);
  assert.deepEqual(resolveEngineOrder({ autoNetwork: true, engine: 'cn-bing' }, { external: false }), ['cn-bing', 'bing', 'google']);
  assert.equal(resolveEngineOrder({ autoNetwork: true, engine: 'google' }, { external: false })[0], 'google');
  assert.deepEqual(resolveEngineOrder({ autoNetwork: false, engine: 'bing' }, { external: false }), ['bing', 'cn-bing', 'google']);
  assert.equal(resolveEngineOrder({ autoNetwork: false, engine: 'cn-bing' }, { external: true }).length, 3);
});

test('text helpers', () => {
  assert.equal(isChinese('rust 原理'), true);
  assert.equal(isChinese('rust'), false);
  assert.equal(stripChineseFiller('请问 rust 的 borrow checker 是什么'), 'rust 的 borrow checker');
  assert.equal(toSearchKeywords('What is the Rust borrow checker?'), 'Rust borrow checker');
});

test('chineseQueryToKeywords translates the whole phrase before splitting it', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => ({ responseData: { translatedText: 'cross-platform note taking app' } }),
    };
  };
  const keywords = await chineseQueryToKeywords(fetchImpl, null, '跨平台笔记软件');
  assert.equal(calls.length, 1);
  assert.equal(keywords, 'cross-platform note taking app');
});

test('parseRss keeps organic items and drops engine internal/ad links', () => {
  const xml = '<rss><channel>'
    + '<item><title>Alpha</title><link>https://github.com/a/b</link><description>Desc &amp; more</description><pubDate>Thu, 19 Nov 2026 08:21:00 GMT</pubDate></item>'
    + '<item><title>Ad</title><link>https://cn.bing.com/aclick?u=x</link><description>ad</description></item>'
    + '<item><title>Internal</title><link>https://www.bing.com/search?q=x</link><description>internal</description></item>'
    + '</channel></rss>';
  const out = parseRss(xml);
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://github.com/a/b');
  assert.equal(out[0].title, 'Alpha');
  assert.equal(out[0].snippet, 'Desc & more');
  assert.ok(out[0].publishedAt.startsWith('2026-11-19'));
});

test('redirect decoding', () => {
  const target = 'https://example.org/page';
  const b64 = Buffer.from(target).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(decodeBingRedirect('https://www.bing.com/ck/a?u=a1' + b64), target);
  assert.equal(decodeBingRedirect('https://www.bing.com/ck/a'), null);
  assert.equal(decodeGoogleRedirect('/url?q=https%3A%2F%2Fwww.python.org%2Fdownloads'), 'https://www.python.org/downloads');
  assert.equal(decodeGoogleRedirect('https://github.com/a/b'), 'https://github.com/a/b');
});

test('html parsers ignore sponsored blocks', () => {
  const bing = '<li class="b_algo"><h2><a href="https://github.com/microsoft/winget-pkgs">winget-pkgs</a></h2><p>Official packages</p></li>'
    + '<li class="b_ad"><h2><a href="https://cn.bing.com/aclick?x=1">Sponsored</a></h2></li>';
  assert.equal(parseBingHtml(bing).length, 1);
  assert.equal(parseBingHtml(bing)[0].url, 'https://github.com/microsoft/winget-pkgs');
  const google = '<a href="/url?q=https%3A%2F%2Fwww.python.org%2Fdownloads"><h3>Python downloads</h3></a><div>Download Python</div>';
  const g = parseGoogleHtml(google);
  assert.equal(g.length, 1);
  assert.equal(g[0].url, 'https://www.python.org/downloads');
  assert.equal(g[0].title, 'Python downloads');
});

test('searchRss merges three engines, vets and ranks, with diagnostics', () => {
  const bingHtml = '<li class="b_algo"><h2><a href="https://github.com/microsoft/winget-pkgs">winget-pkgs</a></h2><p>Official package repository</p></li>'
    + '<li class="b_ad"><h2><a href="https://cn.bing.com/aclick?x=1">Ad</a></h2></li>';
  const googleHtml = '<a href="/url?q=https%3A%2F%2Fwww.python.org%2Fdownloads"><h3>Python downloads</h3></a><div>Download Python</div>';
  const rss = '<rss><channel><item><title>Rust</title><link>https://www.rust-lang.org/tools</link><description>Install Rust</description></item></channel></rss>';
  const calls = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('format=rss')) return { ok: true, status: 200, text: async () => rss };
    if (u.includes('google.com/search')) return { ok: true, status: 200, text: async () => googleHtml };
    return { ok: true, status: 200, text: async () => bingHtml };
  };
  const config = { engine: 'cn-bing', autoNetwork: true, blockAds: true, checkOfficial: true, strictOfficial: false, maxResults: 10, translate: false, debug: false };
  let diag = null;
  return searchRss({ query: 'python download', maxResults: 5 }, undefined, {
    config, fetchImpl, translate: null,
    netInfo: { external: false },
    engineOrder: ['cn-bing', 'bing', 'google'],
    onDiagnostics: (d) => { diag = d; },
  }).then((result) => {
    assert.ok(result.sources.length >= 2);
    assert.equal(result.truncated, false);
    assert.ok(result.sources.every((s) => typeof s.url === 'string'));
    assert.ok(diag !== null);
    assert.deepEqual(diag.order, ['cn-bing', 'bing', 'google']);
    assert.equal(diag.engines.length, 3);
    assert.equal(diag.vet.trusted, result.sources.length);
    assert.ok(calls.some((u) => u.includes('cn.bing.com')));
    assert.ok(calls.some((u) => u.includes('www.bing.com')));
    assert.ok(calls.some((u) => u.includes('google.com')));
  });
});

test('searchRss rejects an empty query', async () => {
  await assert.rejects(() => searchRss({ query: '  ' }, undefined, { config: DEFAULTS }), /non-empty query/);
});

test('channel presets: the host built-in search is on by default, RSS stays the default mode', () => {
  assert.equal(CHANNEL_PRESETS.length, 5);
  assert.deepEqual(CHANNEL_IDS, ['host-builtin', 'brave', 'tavily', 'serper', 'custom']);
  assert.equal(DEFAULTS.useRss, true);
  assert.equal(DEFAULTS.apiFallbackToRss, true);
  const channels = defaultChannels();
  assert.equal(channels.find((c) => c.id === 'host-builtin').enabled, true);
  assert.equal(channels.filter((c) => c.enabled).length, 1);
  assert.equal(CHANNEL_PRESETS[0].kind, 'host-builtin');
  assert.equal(CHANNEL_PRESETS[0].needsKey, false);
  assert.equal(CHANNEL_PRESETS[0].baseURL, '');
});

test('normalizeConfig keeps only known channels and validates their fields', () => {
  const normalized = normalizeConfig({
    useRss: false,
    apiChannels: [
      { id: 'brave', enabled: true, baseURL: ' https://api.search.brave.com/res/v1/web/search ', apiKey: 'bsa-test-123456789' },
      { id: 'nope', enabled: true },
      { id: 'custom', enabled: false, baseURL: 'ftp://bad', resultsPath: 'data.items', method: 'post', queryParam: 'q' },
    ],
  });
  assert.equal(normalized.useRss, false);
  assert.equal(normalized.apiChannels.length, 5);
  const brave = normalized.apiChannels.find((c) => c.id === 'brave');
  assert.equal(brave.apiKey, 'bsa-test-123456789');
  assert.equal(brave.baseURL, 'https://api.search.brave.com/res/v1/web/search');
  const custom = normalized.apiChannels.find((c) => c.id === 'custom');
  assert.equal(custom.baseURL, undefined);
  assert.equal(custom.method, 'POST');
  assert.equal(custom.resultsPath, 'data.items');
});

test('mergeChannels keeps a saved key when the page sends the field blank', () => {
  const saved = [{ id: 'brave', enabled: true, apiKey: 'saved-key-123456' }];
  const merged = mergeChannels(saved, [{ id: 'brave', enabled: true, apiKey: '' }]);
  assert.equal(merged.find((c) => c.id === 'brave').apiKey, 'saved-key-123456');
  const cleared = mergeChannels(saved, [{ id: 'brave', enabled: true }]);
  assert.equal(cleared.find((c) => c.id === 'brave').apiKey, 'saved-key-123456');
  assert.equal(cleared.length, 5);
});

test('publicChannels never returns a raw key', () => {
  const rendered = publicChannels().find((c) => c.id === 'brave');
  assert.equal(rendered.apiKey, undefined);
  assert.equal(typeof rendered.hasKey, 'boolean');
  assert.match(maskKey('sk-abcdefghijklmnop'), /^sk-a\*+op$/u);
  assert.ok(!maskKey('sk-abcdefghijklmnop').includes('mnop'));
});

test('resolveChannelKey prefers literal, then credentials, then environment', async () => {
  const env = 'WSR_TEST_KEY_' + Date.now();
  process.env[env] = 'from-env';
  try {
    const literal = await resolveChannelKey({ apiKey: 'from-literal', apiKeyEnv: env });
    assert.deepEqual(literal, { key: 'from-literal', source: 'literal' });
    const fromCred = await resolveChannelKey(
      { apiKeyEnv: env },
      { credentials: { resolve: async () => ({ value: 'from-credentials' }) } },
    );
    assert.deepEqual(fromCred, { key: 'from-credentials', source: 'credentials' });
    const fromEnv = await resolveChannelKey({ apiKeyEnv: env }, { credentials: { resolve: async () => undefined } });
    assert.deepEqual(fromEnv, { key: 'from-env', source: 'env' });
    const none = await resolveChannelKey({ apiKeyEnv: 'WSR_DEFINITELY_ABSENT_' + Date.now() });
    assert.deepEqual(none, { key: '', source: 'none' });
  } finally {
    delete process.env[env];
  }
});

test('listHostBuiltinProviders lists the host providers and never itself', () => {
  const registry = new Map([
    ['rss', { id: 'rss', title: 'this plugin' }],
    ['deepseek-search-api', { id: 'deepseek-search-api', title: 'DS Search', available: () => true }],
    ['broken', { id: 'broken', available: () => { throw new Error('nope') } }],
  ]);
  const list = listHostBuiltinProviders({ searchProviders: registry });
  assert.deepEqual(list.map((p) => p.id), ['deepseek-search-api', 'broken']);
  assert.equal(list[0].available, true);
  assert.equal(list[1].available, false);
  assert.deepEqual(listHostBuiltinProviders(null), []);
  assert.deepEqual(listHostBuiltinProviders({}), []);
});

test('searchOneChannel borrows the host search provider without any key', async () => {
  const seen = {};
  const provider = {
    id: 'deepseek-search-api',
    title: 'DS Search',
    available: () => true,
    search: async (request, signal) => {
      seen.request = request;
      seen.signal = signal;
      return {
        sources: [
          { url: 'https://docs.python.org/3/', title: 'Python docs', snippet: 'official docs', publishedAt: '2026-01-02' },
          { url: '', title: 'no url' },
          { url: 'https://example.org/x', title: 'Example', snippet: 'other' },
        ],
      };
    },
  };
  const hostWeb = {
    searchProviders: new Map([
      ['deepseek-search-api', provider],
      ['rss', { id: 'rss', search: async () => ({}) }],
    ]),
  };
  const result = await searchOneChannel({ id: 'host-builtin', enabled: true }, 'python docs', 5, { hostWeb, noTimeout: true });
  assert.deepEqual(seen.request, { query: 'python docs', maxResults: 5 });
  assert.equal(result.channel.id, 'host-builtin');
  assert.equal(result.keySource, 'host');
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].publishedAt, '2026-01-02');
  assert.equal(result.sources[1].url, 'https://example.org/x');
});

test('searchViaChannels forwards the model route to the host provider', async () => {
  let route;
  const hostWeb = {
    searchProviders: new Map([
      ['deepseek-search-api', {
        id: 'deepseek-search-api',
        available: () => true,
        search: async (request) => {
          route = request.llmProvider;
          return { sources: [{ url: 'https://example.com/r' }] };
        },
      }],
    ]),
  };
  const config = { maxResults: 5, apiChannels: [{ id: 'host-builtin', enabled: true }] };
  await searchViaChannels(config, { query: 'q', maxResults: 5, llmProvider: 'deepseek-account' }, undefined, { hostWeb, noTimeout: true });
  assert.equal(route, 'deepseek-account');
});

test('searchOneChannel explains a missing or unusable host provider', async () => {
  await assert.rejects(
    () => searchOneChannel({ id: 'host-builtin' }, 'x', 5, { noTimeout: true }),
    /宿主没有暴露内置搜索/u,
  );
  await assert.rejects(
    () => searchOneChannel({ id: 'host-builtin' }, 'x', 5, {
      noTimeout: true,
      hostWeb: {
        searchProviders: new Map([
          ['deepseek-search-api', { id: 'deepseek-search-api', available: () => false, search: async () => ({}) }],
        ]),
      },
    }),
    /当前不可用/u,
  );
});

test('searchViaChannels falls through to the host built-in channel', async () => {
  const config = {
    maxResults: 5,
    apiChannels: [
      { id: 'brave', enabled: true, apiKeyEnv: 'WSR_ABSENT_' + Date.now() },
      { id: 'host-builtin', enabled: true },
    ],
  };
  const hostWeb = {
    searchProviders: new Map([
      ['deepseek-search-api', { id: 'deepseek-search-api', available: () => true, search: async () => ({ sources: [{ url: 'https://example.com/a', title: 'A' }] }) }],
    ]),
  };
  const result = await searchViaChannels(config, { query: 'x' }, undefined, { hostWeb, noTimeout: true });
  assert.equal(result.diagnostics.channel.id, 'host-builtin');
  assert.equal(result.diagnostics.keySource, 'host');
  assert.equal(result.diagnostics.skipped[0].channel, 'brave');
  assert.equal(result.sources[0].url, 'https://example.com/a');
});

test('searchViaChannels skips keyless channels and reports the whole chain', async () => {
  const config = {
    maxResults: 5,
    apiChannels: [
      { id: 'brave', enabled: true, apiKeyEnv: 'WSR_ABSENT_' + Date.now() },
      { id: 'tavily', enabled: true, apiKeyEnv: 'WSR_ABSENT2_' + Date.now() },
    ],
  };
  await assert.rejects(
    () => searchViaChannels(config, { query: 'x' }, undefined, { noTimeout: true }),
    /所有启用的 API 频道都失败了/u,
  );
  const empty = { maxResults: 5, apiChannels: [{ id: 'brave', enabled: false }] };
  await assert.rejects(
    () => searchViaChannels(empty, { query: 'x' }, undefined, { noTimeout: true }),
    /没有启用任何频道/u,
  );
  const custom = {
    maxResults: 5,
    apiChannels: [{ id: 'custom', enabled: true, baseURL: 'https://api.example.test/search', resultsPath: 'data.items', needsKey: false }],
  };
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: { items: [{ title: 'T', url: 'https://example.com/', snippet: 'S' }] } }),
  });
  const ok = await searchViaChannels(custom, { query: 'x' }, undefined, { fetchImpl, noTimeout: true });
  assert.equal(ok.sources[0].url, 'https://example.com/');
  assert.equal(ok.diagnostics.mode, 'api');
});
