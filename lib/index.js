/**
 * dsh-web-search-rss - host entry point.
 *
 * Registers one free ctx.web search provider (id rss) that searches only
 * cn.bing / bing / google, blocks sponsored placements, and vets result
 * domains against a built-in official-domain library. Returns titles,
 * links and snippets only: no generated answer, no file writes, no downloads.
 *
 * Zero dependencies: only node builtins and sibling modules. A
 * profile-installed bundle cannot resolve the host's internal packages.
 *
 * The author mark is folded into BUILD_TAG (see constants.js); it travels as
 * an opaque build/trace key rather than a visible banner.
 * KILL-STAR SX / https://github.com/KILLSTARSX
 */
import {
  name, inject, RSS_PROVIDER_ID, ENGINES, ENGINE_IDS, BUILD_TAG,
  ORDER_INTERNAL, ORDER_EXTERNAL, AUTHOR_NAME, AUTHOR_HOME, EN_STOP, DEFAULT_MAX_RESULTS,
} from './constants.js';
import {
  CONFIG_FILE, DEFAULTS, normalizeConfig, loadConfig,
  getConfig, replaceConfig, saveConfig, publicChannels,
} from './config.js';
import { AD_RULE_COUNT, isAdUrl, isInternalUrl } from './ads.js';
import {
  OFFICIAL_DOMAINS, SEED_COUNT, hiddenTrace,
  assessUrl, registrableDomain, vetSources, parseTrustedDomains,
} from './official.js';
import { detectNetwork, getNetwork, probeExternal, resolveEngineOrder } from './network.js';
import { searchRss, llmTranslate, stripChineseFiller } from './search.js';
import {
  CHANNEL_PRESETS, CHANNEL_IDS, apiModeNeedsTranslation, channelSettings, defaultChannels,
  maskKey, listHostBuiltinProviders, mergeChannels, normalizeChannel, resolveChannelKey,
  searchOneChannel, searchViaChannels,
} from './channels.js';

export { name, inject, RSS_PROVIDER_ID, ENGINES, ENGINE_IDS, BUILD_TAG, ORDER_INTERNAL, ORDER_EXTERNAL, AUTHOR_NAME, AUTHOR_HOME };
export { CONFIG_FILE, DEFAULTS, normalizeConfig, loadConfig, getConfig, replaceConfig, saveConfig, publicChannels };
export {
  CHANNEL_PRESETS, CHANNEL_IDS, apiModeNeedsTranslation, channelSettings, defaultChannels,
  maskKey, listHostBuiltinProviders, mergeChannels, normalizeChannel, resolveChannelKey,
  searchOneChannel, searchViaChannels,
};
export { AD_RULE_COUNT, isAdUrl, isInternalUrl };
export { OFFICIAL_DOMAINS, SEED_COUNT, hiddenTrace, assessUrl, registrableDomain, vetSources, parseTrustedDomains };
export { detectNetwork, getNetwork, probeExternal, resolveEngineOrder };
export {
  isChinese, stripChineseFiller, toSearchKeywords, decodeEntities, plainText,
  searchUrl, isJunkUrl, dropJunk, queryTerms, scoreSource,
  decodeBingRedirect, decodeGoogleRedirect, hostLabel,
  parseRss, parseBingHtml, parseGoogleHtml,
  searchEngineHtml, searchEngineRss, memoryTranslate, llmTranslate,
  chineseQueryToKeywords, searchRss,
} from './search.js';

const API = '/api/web-search-rss';
/** Live ctx.web reference, so API mode can borrow the host's own search provider. */
let hostWebRef = null;
const MAX_DIAGNOSTICS = 20;
const TRUSTED_FETCH_TIMEOUT_MS = 8000;
const PROBE_BUDGET_MS = 20000;

let extraDomains = [];
let trustedSource = '';
/** Host credential seam, captured lazily: absent in headless or bare profiles. */
let credentialsRef;
const recentDiagnostics = [];

function recordDiagnostic(info) {
  if (info === null || typeof info !== 'object') return;
  recentDiagnostics.push({ ...info, at: new Date().toISOString() });
  if (recentDiagnostics.length > MAX_DIAGNOSTICS) recentDiagnostics.shift();
}

/**
 * Cheap relevance gate for RSS hits. True when the results contain a keyword
 * token from the query or, for Chinese, a two-character window of it. Queries
 * with nothing checkable (only stop words) always pass.
 */
export function looksRelevant(query, sources) {
  if (!Array.isArray(sources) || sources.length === 0) return false;
  const cleaned = stripChineseFiller(String(query ?? '').toLowerCase());
  const tokens = new Set();
  for (const word of cleaned.split(/[^a-z0-9+#]+/u)) {
    if (word.length >= 2 && !EN_STOP.has(word)) tokens.add(word);
  }
  for (const run of cleaned.match(/[\u3400-\u9fff\uf900-\ufaff]+/gu) ?? []) {
    if (run.length < 2) continue;
    for (let index = 0; index + 2 <= run.length; index += 1) tokens.add(run.slice(index, index + 2));
  }
  if (tokens.size === 0) return true;
  const haystack = sources
    .map((source) => `${source?.title ?? ''} ${source?.snippet ?? ''} ${source?.url ?? ''}`)
    .join(' ')
    .toLowerCase();
  for (const token of tokens) {
    if (haystack.includes(token)) return true;
  }
  return false;
}

/**
 * Why an RSS answer should give way to an API channel, or null when it can be
 * returned as is. `minWanted` is the floor clamped to the caller's page size.
 */
export function rssShortfall(config, request, sources) {
  if (config?.apiFallbackOnLowQuality === false) return null;
  const list = Array.isArray(sources) ? sources : [];
  const asked = Number(request?.maxResults ?? config?.maxResults);
  const want = Number.isFinite(asked) && asked > 0 ? Math.floor(asked) : DEFAULT_MAX_RESULTS;
  const configured = Number(config?.rssMinResults);
  const floor = Math.min(Math.max(1, Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 1), want);
  if (list.length === 0) return { reason: 'empty', count: 0, minWanted: floor };
  if (list.length < floor) return { reason: 'too-few', count: list.length, minWanted: floor };
  if (!looksRelevant(request?.query, list)) {
    return { reason: 'off-topic', count: list.length, minWanted: floor };
  }
  return null;
}

function sendJson(res, code, value) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1000000) req.destroy();
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

/** Optional remote seed list. Never throws; an unreachable list simply adds nothing. */
async function loadTrustedDomains(fetchImpl) {
  const url = getConfig().trustedDomainsUrl;
  if (!url) {
    extraDomains = [];
    trustedSource = '';
    return;
  }
  if (url === trustedSource && extraDomains.length > 0) return;
  if (typeof fetchImpl !== 'function') return;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(TRUSTED_FETCH_TIMEOUT_MS) });
    if (response?.ok !== true) return;
    const list = parseTrustedDomains(await response.text());
    if (list.length > 0) {
      extraDomains = list;
      trustedSource = url;
    }
  } catch { /* optional seed list must never break anything */ }
}

function statusPayload() {
  const config = getConfig();
  const net = getNetwork();
  // apiChannels is replaced by the sanitized view: a saved key must never
  // travel back to the browser.
  const { apiChannels, ...rest } = config;
  return {
    ok: true,
    ...rest,
    mode: config.useRss ? 'rss' : 'api',
    channels: publicChannels(),
    builtinProviders: listHostBuiltinProviders(hostWebRef),
    channelPresets: CHANNEL_PRESETS.map((preset) => ({
      id: preset.id, label: preset.label, labelEn: preset.labelEn, kind: preset.kind,
      baseURL: preset.baseURL, apiKeyEnv: preset.apiKeyEnv,
      needsKey: preset.needsKey, note: preset.note,
    })),
    configFile: CONFIG_FILE,
    engines: ENGINES.map((engine) => ({
      id: engine.id, label: engine.label, labelZh: engine.labelZh,
      base: engine.base, rss: engine.rss,
    })),
    network: {
      external: net.external, proxy: net.proxy,
      reasons: net.reasons, adapters: net.adapters,
    },
    effectiveOrder: resolveEngineOrder(config, net),
    adRuleCount: AD_RULE_COUNT,
    seedCount: SEED_COUNT,
    extraDomainCount: extraDomains.length,
    trustedSource,
    build: BUILD_TAG,
    diagnostics: config.debug ? recentDiagnostics.slice() : [],
  };
}

function makeHandler() {
  return async (req, res) => {
    let path = '/';
    try {
      path = new URL(req.url, 'http://127.0.0.1').pathname.replace(/^\/api\/web-search-rss/, '') || '/';
    } catch { path = '/'; }

    if (req.method === 'GET' && (path === '/' || path === '/status')) {
      return sendJson(res, 200, statusPayload());
    }

    if (req.method === 'POST' && path === '/config') {
      const body = await readBody(req);
      saveConfig(body);
      loadTrustedDomains(globalThis.fetch).catch(() => {});
      return sendJson(res, 200, statusPayload());
    }

    if (req.method === 'POST' && path === '/detect') {
      const net = getNetwork(true);
      return sendJson(res, 200, {
        ok: true,
        external: net.external, proxy: net.proxy,
        reasons: net.reasons, adapters: net.adapters,
        effectiveOrder: resolveEngineOrder(getConfig(), net),
      });
    }

    if (req.method === 'POST' && path === '/vet-urls') {
      const body = await readBody(req);
      const urls = Array.isArray(body?.urls) ? body.urls.slice(0, 50) : [];
      return sendJson(res, 200, {
        ok: true,
        results: urls.map((item) => {
          const value = String(item);
          return { url: value, ...assessUrl(value, extraDomains) };
        }),
      });
    }

    if (req.method === 'POST' && path === '/channel-test') {
      const body = await readBody(req);
      const query = String(body?.query ?? '').trim() || 'github official site';
      const config = getConfig();
      // The page can test unsaved edits: normalize a draft list over the saved one.
      const pool = Array.isArray(body?.draft) ? mergeChannels(config.apiChannels, body.draft) : config.apiChannels;
      const wanted = String(body?.channelId ?? '');
      const record = wanted !== ''
        ? pool.find((channel) => channel.id === wanted)
        : pool.find((channel) => channel.enabled === true);
      if (!record) {
        return sendJson(res, 200, { ok: false, query, error: '没有这个频道，或当前没有启用的频道' });
      }
      if (body?.dryRun === true) {
        // Resolve the credential only: proves the key is reachable without
        // spending a paid search request.
        const settings = channelSettings(record);
        const resolved = await resolveChannelKey(settings || {}, { credentials: credentialsRef });
        return sendJson(res, 200, {
          ok: resolved.key !== '' || settings?.needsKey === false,
          query,
          dryRun: true,
          channel: { id: record.id, label: (settings && settings.label) || record.id },
          hasKey: resolved.key !== '',
          keySource: settings?.kind === 'host-builtin' ? 'host' : resolved.source,
          error: resolved.key === '' && settings?.needsKey !== false
            ? '缺少 API Key：填一个，或把 ' + (settings?.apiKeyEnv || '环境变量') + ' 写进模型页 / 环境变量'
            : undefined,
        });
      }
      let payload;
      try {
        const result = await searchOneChannel(record, query, 5, { credentials: credentialsRef, hostWeb: hostWebRef });
        payload = { ok: true, query, channel: result.channel, keySource: result.keySource, sources: result.sources };
      } catch (failure) {
        payload = { ok: false, query, error: String(failure?.message ?? failure) };
      }
      return sendJson(res, 200, payload);
    }

    if (req.method === 'POST' && path === '/probe') {
      const body = await readBody(req);
      const query = String(body?.query ?? '').trim() || 'github official site';
      const config = getConfig();
      const mode = body?.mode === 'api' ? 'api' : body?.mode === 'rss' ? 'rss' : (config.useRss ? 'rss' : 'api');
      let diagnostics = null;
      let sources = [];
      let error = null;
      try {
        const signal = typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(PROBE_BUDGET_MS)
          : undefined;
        if (mode === 'api') {
          const result = await searchViaChannels(config, { query, maxResults: 5 }, signal, { credentials: credentialsRef, hostWeb: hostWebRef });
          sources = result.sources;
          diagnostics = result.diagnostics;
        } else {
          const result = await searchRss({ query, maxResults: 5 }, signal, {
            translate: null,
            extraDomains: [...extraDomains],
            onDiagnostics: (info) => { diagnostics = info; },
            hiddenTrace: hiddenTrace(),
          });
          sources = result.sources;
        }
      } catch (failure) {
        error = String(failure?.message ?? failure);
      }
      return sendJson(res, 200, {
        ok: error === null, query, mode, sources, diagnostics, error,
        translated: mode === 'api' ? apiModeNeedsTranslation(query) : undefined,
      });
    }

    return sendJson(res, 404, { ok: false, error: 'not found' });
  };
}

/** Mount the settings API. Works both with a live webServer and a lazy inject. */
function mountRoutes(server, effect) {
  if (!server || typeof server.register !== 'function') return;
  const route = {
    kind: 'prefix',
    path: API,
    handler: (req, res) => Promise.resolve(makeHandler()(req, res)).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
    }),
  };
  const label = 'dsh-web-search-rss: ' + API;
  if (typeof effect === 'function') effect(() => server.register(route), label);
  else server.register(route);
}

/**
 * Register the provider. Cordis plugin entry point.
 * @param ctx - plugin context; ctx.web is present because of the static inject.
 * @param rawConfig - config from cordis.patch.yml, overridden by config.json.
 */
export function apply(ctx, rawConfig = {}) {
  replaceConfig(rawConfig);
  const translate = (prompt) => llmTranslate(ctx, prompt);

  // Search channels can name an env-var style key (Brave / Tavily / Serper). The
  // credentials service is where the Models page stores those, so a saved key
  // does not have to be pasted again here.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['credentials'], (sub) => {
      try { credentialsRef = sub.credentials } catch { /* headless: no credentials */ }
    });
  }

  const web = ctx.web || (typeof ctx.get === 'function' ? ctx.get('web') : undefined);
  hostWebRef = web || null;
  if (web && typeof web.registerSearchProvider === 'function') {
    web.registerSearchProvider({
      id: RSS_PROVIDER_ID,
      title: '联网搜索（RSS / DSH 内置搜索）',
      description: {
        en: 'Web search for DSH. RSS mode reads cn.bing, bing or google result pages, drops sponsored placements and checks result domains against a bundled official-site list. If RSS fails, returns too few results or looks off-topic, it can try the enabled API channels instead. API mode calls the search provider DSH already registered (the DeepSeek Search API by default, billed to your DSH account), or Brave / Tavily / Serper / a generic JSON endpoint.',
        zh: 'DSH 的联网搜索。RSS 模式读 cn.bing / bing / google 的结果页，去掉广告位，再按内置官网库核对结果域名。RSS 抓取失败、返回条数太少或结果离题时，可以改试已启用的 API 频道。API 模式调用 DSH 已经注册的搜索提供方（默认是 DS 官方 Search API，记在你自己的 DSH 账号上），也可以接 Brave / Tavily / Serper 或自定义 JSON 接口。',
      },
      /** No credential, no local state: always usable, never touches the network. */
      available: () => true,
      search: async (request, signal) => {
        const config = getConfig();
        const viaRss = () => searchRss(request, signal, {
          translate,
          extraDomains: [...extraDomains],
          onDiagnostics: recordDiagnostic,
          hiddenTrace: hiddenTrace(),
        });
        if (config.useRss) {
          let rssResult = null;
          let rssError = null;
          try {
            rssResult = await viaRss();
          } catch (error) {
            rssError = error instanceof Error ? error : new Error(String(error));
            recordDiagnostic({ mode: 'rss-error', error: rssError.message });
          }
          const sources = Array.isArray(rssResult?.sources) ? rssResult.sources : [];
          const shortfall = rssShortfall(config, request, sources);
          if (shortfall === null) {
            if (rssError !== null) throw rssError;
            return rssResult;
          }
          if (signal?.aborted === true) {
            if (rssError !== null) throw rssError;
            return rssResult;
          }
          recordDiagnostic({ mode: 'rss-low-quality', ...shortfall });
          try {
            const api = await searchViaChannels(config, request, signal, { credentials: credentialsRef, hostWeb: hostWebRef });
            if (Array.isArray(api?.sources) && api.sources.length > 0) {
              recordDiagnostic({ mode: 'rss-fallback-api', reason: shortfall.reason, count: api.sources.length });
              if (api.diagnostics && typeof api.diagnostics === 'object') recordDiagnostic(api.diagnostics);
              return { sources: api.sources, truncated: api.truncated };
            }
            recordDiagnostic({ mode: 'rss-fallback-api-empty', reason: shortfall.reason });
          } catch (error) {
            recordDiagnostic({ mode: 'rss-fallback-api-failed', reason: shortfall.reason, error: String(error?.message ?? error) });
          }
          if (rssError !== null) throw rssError;
          return rssResult;
        }
        return searchViaChannels(config, request, signal, { credentials: credentialsRef, hostWeb: hostWebRef })
          .then((result) => {
            recordDiagnostic(result.diagnostics);
            return { sources: result.sources, truncated: result.truncated };
          })
          .catch(async (error) => {
            recordDiagnostic({ mode: 'api', error: String(error?.message ?? error) });
            if (config.apiFallbackToRss !== true) throw error;
            const fallback = await viaRss();
            recordDiagnostic({ mode: 'api-fallback-rss', note: 'every api channel failed; answered through rss' });
            return fallback;
          });
      },
    });
  }

  loadTrustedDomains(globalThis.fetch).catch(() => {});

  // Cordis contexts are strict: reading ctx.webServer before declaring the
  // dependency throws "cannot get property webServer without inject", and that
  // throw aborts the whole apply - taking the search provider down with it.
  // Declare the dependency and mount the settings routes from inside the callback.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (sub) => {
      try {
        mountRoutes(sub.webServer, typeof sub.effect === 'function' ? sub.effect.bind(sub) : undefined);
      } catch (error) {
        console.warn('[web-search-rss] settings routes unavailable:', error && error.message ? error.message : error);
      }
    });
  }
}

export default { name, inject, apply };
