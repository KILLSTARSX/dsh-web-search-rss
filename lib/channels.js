/**
 * Search channels.
 *
 * The default channel is the host's own search: DSH already registers a
 * built-in provider (the DeepSeek Search API by default), and that provider
 * already resolves the account or key it runs on. Borrowing it means the user
 * never pastes a DeepSeek API key into this plugin, and searches bill the same
 * way the rest of DSH does.
 *
 * Optional channels exist for everything else: Brave / Tavily / Serper hosted
 * APIs and one generic JSON channel for any endpoint the user owns.
 *
 * Everything degrades to a readable error instead of a silent empty result: a
 * missing key says which environment variable or settings field to fill in.
 *
 * Zero dependencies: only node builtins.
 * KILL-STAR SX / https://github.com/KILLSTARSX
 */
import { CJK } from './constants.js';

/** Timeout for one API request. Model-backed search is slower than a scrape. */
export const API_TIMEOUT_MS = 25000;

/** Ids this plugin never borrows from the host registry: that would be itself. */
const SELF_PROVIDER_IDS = Object.freeze(['rss', 'web-search-rss']);

/**
 * Preset catalogue. `kind` selects the wire format, not the endpoint, so a
 * preset stays usable when a user points it at a mirror.
 */
export const CHANNEL_PRESETS = Object.freeze([
  Object.freeze({
    id: 'host-builtin',
    label: 'DSH 内置搜索',
    labelEn: 'DSH built-in search',
    kind: 'host-builtin',
    baseURL: '',
    needsKey: false,
    note: '调用宿主已注册的搜索提供方（默认 DS 官方搜索），按你自己的账号计费，不用填 Key',
  }),
  Object.freeze({
    id: 'brave',
    label: 'Brave Search API',
    labelEn: 'Brave',
    kind: 'brave',
    baseURL: 'https://api.search.brave.com/res/v1/web/search',
    apiKeyEnv: 'BRAVE_SEARCH_API_KEY',
    needsKey: true,
    note: '独立密钥，免费额度每月 2000 次',
  }),
  Object.freeze({
    id: 'tavily',
    label: 'Tavily',
    labelEn: 'Tavily',
    kind: 'tavily',
    baseURL: 'https://api.tavily.com/search',
    apiKeyEnv: 'TAVILY_API_KEY',
    needsKey: true,
    note: '为检索优化，免费额度每月 1000 次',
  }),
  Object.freeze({
    id: 'serper',
    label: 'Serper（Google 结果）',
    labelEn: 'Serper',
    kind: 'serper',
    baseURL: 'https://google.serper.dev/search',
    apiKeyEnv: 'SERPER_API_KEY',
    needsKey: true,
    note: 'Google 结果代理，按次计费',
  }),
  Object.freeze({
    id: 'custom',
    label: '自定义 JSON 频道',
    labelEn: 'Custom JSON',
    kind: 'custom',
    baseURL: 'https://example.com/api/search?q={query}',
    apiKeyEnv: 'SEARCH_API_KEY',
    needsKey: false,
    note: '自己填地址、鉴权头与取值路径',
  }),
]);

export const PRESET_BY_ID = new Map(CHANNEL_PRESETS.map((preset) => [preset.id, preset]));
export const CHANNEL_IDS = Object.freeze(CHANNEL_PRESETS.map((preset) => preset.id));

/** The channel that answers when API mode is switched on and nothing was configured. */
export const DEFAULT_CHANNEL_ID = 'host-builtin';

/** Default channel list: the host's built-in search on, everything else off. */
export function defaultChannels() {
  return CHANNEL_PRESETS.map((preset) => ({
    id: preset.id,
    enabled: preset.id === DEFAULT_CHANNEL_ID,
  }));
}

export function channelPreset(id) {
  return PRESET_BY_ID.get(String(id ?? '')) || null;
}

function limitedString(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function httpUrl(value) {
  const text = limitedString(value, 500);
  if (text === '') return '';
  try {
    const parsed = new URL(text);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return text;
  } catch { /* not a URL */ }
  return '';
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Normalize one user-supplied channel record. Presets fill the defaults, so a
 * record only needs its id plus whatever the user changed.
 * @param raw - untrusted record from config.json / the settings page.
 * @returns the normalized record, or null when the id is unknown.
 */
export function normalizeChannel(raw) {
  const src = plainObject(raw);
  const preset = channelPreset(src.id);
  if (!preset) return null;
  const out = { id: preset.id };
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled;
  const baseURL = httpUrl(src.baseURL);
  if (baseURL !== '') out.baseURL = baseURL;
  const apiKeyEnv = limitedString(src.apiKeyEnv, 80);
  if (/^[A-Za-z_][A-Za-z0-9_]{0,79}$/u.test(apiKeyEnv)) out.apiKeyEnv = apiKeyEnv;
  const apiKey = limitedString(src.apiKey, 400);
  if (apiKey !== '') out.apiKey = apiKey;

  if (preset.kind === 'custom') {
    const method = limitedString(src.method, 6).toUpperCase();
    if (method === 'GET' || method === 'POST') out.method = method;
    const authHeader = limitedString(src.authHeader, 64);
    if (/^[A-Za-z0-9-]{1,64}$/u.test(authHeader)) out.authHeader = authHeader;
    const authPrefix = limitedString(src.authPrefix, 40);
    if (authPrefix !== '') out.authPrefix = authPrefix;
    const queryParam = limitedString(src.queryParam, 40);
    if (/^[A-Za-z0-9_-]{1,40}$/u.test(queryParam)) out.queryParam = queryParam;
    const bodyTemplate = typeof src.bodyTemplate === 'string' ? src.bodyTemplate.slice(0, 4000) : '';
    if (bodyTemplate !== '') out.bodyTemplate = bodyTemplate;
    const resultsPath = limitedString(src.resultsPath, 120);
    if (resultsPath !== '') out.resultsPath = resultsPath;
    const titleKey = limitedString(src.titleKey, 60);
    if (titleKey !== '') out.titleKey = titleKey;
    const urlKey = limitedString(src.urlKey, 60);
    if (urlKey !== '') out.urlKey = urlKey;
    const snippetKey = limitedString(src.snippetKey, 60);
    if (snippetKey !== '') out.snippetKey = snippetKey;
  }
  return out;
}

/** Merge the incoming channel list over the saved one, preserving keys left blank. */
export function mergeChannels(saved, incoming) {
  const savedById = new Map((Array.isArray(saved) ? saved : []).map((item) => [item.id, item]));
  const list = Array.isArray(incoming) ? incoming.slice(0, CHANNEL_IDS.length + 2) : [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const channel = normalizeChannel(raw);
    if (!channel || seen.has(channel.id)) continue;
    seen.add(channel.id);
    const previous = savedById.get(channel.id);
    if (previous) {
      if (channel.apiKey === undefined && previous.apiKey !== undefined) channel.apiKey = previous.apiKey;
      if (channel.enabled === undefined && typeof previous.enabled === 'boolean') channel.enabled = previous.enabled;
    }
    if (channel.enabled === undefined) channel.enabled = channel.id === DEFAULT_CHANNEL_ID;
    out.push(channel);
  }
  // The catalogue is fixed, so a partial save must not delete the rest of it.
  for (const id of CHANNEL_IDS) {
    if (seen.has(id)) continue;
    const previous = savedById.get(id);
    out.push(previous ? { ...previous } : { id, enabled: id === DEFAULT_CHANNEL_ID });
  }
  return out;
}

/** Effective settings for one channel: preset defaults plus saved overrides. */
export function channelSettings(record) {
  const preset = channelPreset(record?.id);
  if (!preset) return null;
  const saved = plainObject(record);
  return {
    ...preset,
    ...saved,
    enabled: saved.enabled === true,
    hasLiteralKey: typeof saved.apiKey === 'string' && saved.apiKey.length > 0,
  };
}

/** Mask a key for the settings payload: enough to recognise, never enough to use. */
export function maskKey(value) {
  const text = typeof value === 'string' ? value : '';
  if (text === '') return '';
  if (text.length <= 8) return '*'.repeat(text.length);
  return text.slice(0, 4) + '*'.repeat(Math.min(12, text.length - 8)) + text.slice(-2);
}

/**
 * Resolve one channel's key without ever retaining it.
 * @param channel - effective channel settings.
 * @param deps.credentials - optional host credentials service (may be absent).
 * @returns { key, source } where source is literal | credentials | env | none.
 */
export async function resolveChannelKey(channel, deps = {}) {
  if (typeof channel.apiKey === 'string' && channel.apiKey.length > 0) {
    return { key: channel.apiKey, source: 'literal' };
  }
  const env = channel.apiKeyEnv;
  if (env) {
    const credentials = deps.credentials;
    if (credentials && typeof credentials.resolve === 'function') {
      try {
        const resolved = await credentials.resolve(env);
        const value = typeof resolved?.value === 'string' ? resolved.value : '';
        if (value.length > 0) return { key: value, source: 'credentials' };
      } catch { /* fall through to the environment */ }
    }
    const ambient = typeof process !== 'undefined' && process.env ? process.env[env] : undefined;
    if (typeof ambient === 'string' && ambient.length > 0) return { key: ambient, source: 'env' };
  }
  return { key: '', source: 'none' };
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function pushSource(out, seen, url, title, snippet, publishedAt) {
  const link = textOf(url);
  if (link === '' || seen.has(link)) return;
  seen.add(link);
  out.push({
    url: link,
    ...title ? { title: title.slice(0, 300) } : {},
    ...snippet ? { snippet: snippet.replace(/\s+/gu, ' ').trim().slice(0, 480) } : {},
    ...publishedAt ? { publishedAt: publishedAt.slice(0, 80) } : {},
  });
}

function pickPath(value, path) {
  if (typeof path !== 'string' || path === '') return value;
  let cursor = value;
  for (const part of path.split('.')) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = cursor[part];
  }
  return cursor;
}

/** Normalize an arbitrary result list through the user's field names. */
function mapRecords(records, keys) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(records) ? records.slice(0, 40) : []) {
    const record = plainObject(item);
    const url = textOf(record[keys.urlKey]);
    const title = textOf(record[keys.titleKey]);
    const snippet = textOf(record[keys.snippetKey]) || textOf(record.description) || textOf(record.content);
    pushSource(out, seen, url, title, snippet, textOf(record.publishedAt) || textOf(record.date) || textOf(record.age));
  }
  return out;
}

async function readJson(response) {
  const text = await response.text();
  try {
    return text === '' ? {} : JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 400) };
  }
}

function httpError(response, body, label) {
  const detail = typeof body?.error === 'string'
    ? body.error
    : body?.error?.message ?? body?.message ?? body?.detail ?? '';
  const suffix = detail ? ': ' + String(detail).slice(0, 240) : '';
  return new Error(label + ' 返回 HTTP ' + response.status + suffix);
}

function endpointError(channel, message) {
  return new Error(message + '（频道：' + channel.label + '，地址：' + channel.baseURL + '）');
}

/** Enumerate the host's own providers, skipping this plugin. Never throws. */
export function listHostBuiltinProviders(hostWeb) {
  const registry = hostWeb && hostWeb.searchProviders;
  if (!registry || typeof registry.get !== 'function' || typeof registry.values !== 'function') return [];
  const out = [];
  try {
    for (const provider of registry.values()) {
      const id = typeof provider?.id === 'string' ? provider.id : '';
      if (id === '' || SELF_PROVIDER_IDS.includes(id)) continue;
      let available = true;
      try { available = typeof provider.available === 'function' ? provider.available() !== false : true; } catch { available = false; }
      out.push({ id, title: typeof provider.title === 'string' ? provider.title : '', available });
    }
  } catch { /* registry is not iterable in this host build */ }
  return out;
}

/**
 * Borrow the host's registered search provider, preferring the DeepSeek Search
 * API and falling back to whatever else the host offers. The provider resolves
 * its own credential, so nothing here needs a key.
 */
async function searchHostBuiltin(channel, query, maxResults, deps) {
  const hostWeb = deps.hostWeb;
  const registry = hostWeb && hostWeb.searchProviders;
  if (!registry || typeof registry.get !== 'function' || typeof registry.values !== 'function') {
    throw new Error('宿主没有暴露内置搜索，DSH 内置搜索不可用');
  }
  const pick = (id) => {
    const provider = registry.get(id);
    return provider && !SELF_PROVIDER_IDS.includes(provider.id) ? provider : null;
  };
  const provider = pick('deepseek-search-api') || pick('deepseek-official')
    || [...registry.values()].find((item) => item && typeof item.search === 'function'
      && !SELF_PROVIDER_IDS.includes(item.id));
  if (!provider) throw new Error('宿主内置搜索没有可用的提供方');
  if (typeof provider.available === 'function' && provider.available() === false) {
    throw new Error('宿主内置搜索（' + provider.id + '）当前不可用：先在 DSH 里确认账号已登录，或模型页里配好 DeepSeek');
  }
  const request = { query, maxResults: Math.max(1, maxResults) };
  // The host's provider may pick its credential from the model route that
  // served the search, so forward the route when the host gave us one.
  if (typeof deps.llmProvider === 'string' && deps.llmProvider !== '') request.llmProvider = deps.llmProvider;
  const result = await provider.search(request, deps.signal);
  const sources = Array.isArray(result?.sources) ? result.sources.slice(0, Math.max(1, maxResults)) : [];
  if (sources.length === 0) throw new Error('宿主内置搜索（' + provider.id + '）没有返回结果');
  return sources.map((source) => ({
    url: textOf(source?.url),
    ...source?.title ? { title: String(source.title).slice(0, 300) } : {},
    ...source?.snippet ? { snippet: String(source.snippet).replace(/\s+/gu, ' ').trim().slice(0, 480) } : {},
    ...source?.publishedAt ? { publishedAt: String(source.publishedAt).slice(0, 80) } : {},
  })).filter((source) => source.url !== '');
}

async function searchBrave(channel, query, maxResults, key, deps) {
  const url = new URL(channel.baseURL);
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(Math.max(1, Math.min(20, maxResults))));
  const response = await (deps.fetchImpl || fetch)(url.toString(), {
    headers: { accept: 'application/json', 'x-subscription-token': key },
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  const payload = await readJson(response);
  if (!response.ok) throw httpError(response, payload, channel.label);
  return mapRecords(pickPath(payload, 'web.results'), { titleKey: 'title', urlKey: 'url', snippetKey: 'description' });
}

async function searchTavily(channel, query, maxResults, key, deps) {
  const response = await (deps.fetchImpl || fetch)(channel.baseURL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({ query, max_results: Math.max(1, Math.min(20, maxResults)), include_answer: false }),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  const payload = await readJson(response);
  if (!response.ok) throw httpError(response, payload, channel.label);
  return mapRecords(Array.isArray(payload.results) ? payload.results : [], { titleKey: 'title', urlKey: 'url', snippetKey: 'content' });
}

async function searchSerper(channel, query, maxResults, key, deps) {
  const response = await (deps.fetchImpl || fetch)(channel.baseURL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': key },
    body: JSON.stringify({ q: query, num: Math.max(1, Math.min(20, maxResults)) }),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  const payload = await readJson(response);
  if (!response.ok) throw httpError(response, payload, channel.label);
  return mapRecords(Array.isArray(payload.organic) ? payload.organic : [], { titleKey: 'title', urlKey: 'link', snippetKey: 'snippet' });
}

/** Generic GET/POST channel: the user owns the URL, headers, and field names. */
async function searchCustom(channel, query, maxResults, key, deps) {
  const method = channel.method === 'POST' ? 'POST' : 'GET';
  const queryParam = channel.queryParam || 'q';
  const maxResultsParam = 'max_results';
  const headers = { accept: 'application/json' };
  if (key) {
    const headerName = channel.authHeader || 'Authorization';
    headers[headerName] = (channel.authPrefix || '') + key;
  }
  let target = channel.baseURL.replaceAll('{query}', encodeURIComponent(query)).replaceAll('{max}', String(maxResults));
  let body;
  if (method === 'GET') {
    if (!target.includes('{query}')) {
      const url = new URL(target);
      url.searchParams.set(queryParam, query);
      url.searchParams.set(maxResultsParam, String(maxResults));
      target = url.toString();
    }
  } else if (channel.bodyTemplate) {
    body = channel.bodyTemplate.replaceAll('{query}', JSON.stringify(query).slice(1, -1)).replaceAll('{max}', String(maxResults));
    headers['content-type'] = 'application/json';
  } else {
    body = JSON.stringify({ [queryParam]: query, [maxResultsParam]: maxResults });
    headers['content-type'] = 'application/json';
  }
  const response = await (deps.fetchImpl || fetch)(target, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  const payload = await readJson(response);
  if (!response.ok) throw httpError(response, payload, channel.label);
  const list = pickPath(payload, channel.resultsPath || 'results');
  const keys = {
    titleKey: channel.titleKey || 'title',
    urlKey: channel.urlKey || 'url',
    snippetKey: channel.snippetKey || 'snippet',
  };
  const mapped = mapRecords(Array.isArray(list) ? list : [], keys);
  if (mapped.length === 0) throw endpointError(channel, 'JSON 里没取到结果，检查 resultsPath 与字段名');
  return mapped;
}

/** Run one channel once. Returns sources or throws an actionable error. */
export async function searchOneChannel(channel, query, maxResults, deps = {}) {
  const settings = channelSettings(channel);
  if (!settings) throw new Error('未知的搜索频道：' + String(channel?.id));
  const size = Math.max(1, Math.min(20, Math.floor(maxResults) || 10));
  let sources;
  let keySource = 'none';
  if (settings.kind === 'host-builtin') {
    sources = await searchHostBuiltin(settings, query, size, deps);
    keySource = 'host';
  } else {
    if (!settings.baseURL) throw new Error(settings.label + ' 还没填地址');
    const { key, source } = await resolveChannelKey(settings, deps);
    keySource = source;
    if (!key && settings.needsKey !== false) {
      const env = settings.apiKeyEnv || '（未命名）';
      throw new Error(settings.label + ' 缺少 API Key：在设置里填一个，或把 ' + env + ' 写进模型页 / 环境变量');
    }
    const signal = deps.signal && typeof AbortSignal.timeout === 'function' && !deps.noTimeout
      ? AbortSignal.any([deps.signal, AbortSignal.timeout(API_TIMEOUT_MS)])
      : deps.signal || AbortSignal.timeout(API_TIMEOUT_MS);
    if (settings.kind === 'brave') {
      sources = await searchBrave(settings, query, size, key, { ...deps, signal });
    } else if (settings.kind === 'tavily') {
      sources = await searchTavily(settings, query, size, key, { ...deps, signal });
    } else if (settings.kind === 'serper') {
      sources = await searchSerper(settings, query, size, key, { ...deps, signal });
    } else {
      sources = await searchCustom(settings, query, size, key, { ...deps, signal });
    }
  }
  return { sources, channel: { id: settings.id, label: settings.label }, keySource };
}

/**
 * Try the enabled channels in order and return the first success.
 * Skips are reported instead of thrown so the caller can explain the chain.
 */
export async function searchViaChannels(config, request, signal, deps = {}) {
  const query = String(request?.query ?? '').trim();
  if (query === '') throw new Error('搜索词为空');
  const maxResults = Number(request?.maxResults) || config.maxResults || 10;
  const records = Array.isArray(config.apiChannels) && config.apiChannels.length > 0
    ? config.apiChannels
    : defaultChannels();
  const enabled = records.filter((record) => record.enabled === true);
  if (enabled.length === 0) throw new Error('API 模式下没有启用任何频道：打开设置页启用一个，或把开关切回 RSS');
  const skipped = [];
  const llmProvider = typeof request?.llmProvider === 'string' && request.llmProvider !== ''
    ? request.llmProvider
    : undefined;
  for (const record of enabled) {
    try {
      const result = await searchOneChannel(record, query, maxResults, {
        ...deps,
        signal,
        ...(llmProvider === undefined ? {} : { llmProvider }),
      });
      return {
        sources: result.sources,
        truncated: false,
        diagnostics: {
          mode: 'api', channel: result.channel, keySource: result.keySource,
          query, skipped: skipped.length > 0 ? skipped : undefined,
          at: new Date().toISOString(),
        },
      };
    } catch (error) {
      skipped.push({ channel: record.id, reason: String(error?.message ?? error) });
      const aborted = signal?.aborted === true;
      if (aborted) break;
    }
  }
  const reasons = skipped.map((item) => item.channel + '：' + item.reason).join('；');
  throw new Error('所有启用的 API 频道都失败了（' + reasons + '）。需要免费兜底就把设置页的「RSS 搜索」开关打开');
}

/** Chinese queries need no keyword bridge in API mode; this only reports the fact. */
export function apiModeNeedsTranslation(query) {
  return CJK.test(String(query ?? ''));
}
