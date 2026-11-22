/**
 * Search pipeline: parse -> dedupe -> vet -> rank -> (optional) translate back.
 *
 * Three engines only: cn.bing, bing, google. Chinese queries are reduced to
 * topic words, translated into English keywords, searched, then the results
 * are translated back to Chinese when a translation route is reachable.
 * Every failure is converted into a readable message and the next engine is
 * tried; a single dead endpoint never makes the whole search fail.
 */
import {
  CJK, ZH_FILLER, EN_STOP, JUNK_HOSTS, JUNK_PATHS,
  DEFAULT_MAX_RESULTS, MAX_MAX_RESULTS, REQUEST_TIMEOUT_MS,
  TRANSLATE_TIMEOUT_MS, MEMORY_MAX_CHARS, USER_AGENT,
  ENGINES, engineById,
} from './constants.js';
import { BING_REDIRECT, GOOGLE_REDIRECT, isInternalUrl } from './ads.js';
import { vetSources } from './official.js';
import { getConfig } from './config.js';
import { getNetwork, resolveEngineOrder } from './network.js';

/* ------------------------------------------------------------------ *
 * text helpers
 * ------------------------------------------------------------------ */

/** True when the text contains Han characters (a query worth translating). */
export function isChinese(text) {
  return CJK.test(String(text ?? ''));
}

/** Drop a Chinese question scaffolding so only topic words remain. */
export function stripChineseFiller(text) {
  let value = String(text ?? '');
  for (const pattern of ZH_FILLER) value = value.replace(pattern, ' ');
  return value.replace(/[\u3000-\u303f\uff00-\uffef]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/** Squeeze an English translation into the short keyword query engines like. */
export function toSearchKeywords(text) {
  let value = String(text ?? '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’?!.。,，;；:：]+$/gu, ' ')
    .replace(/[?!.。,，;；:：]+/gu, ' ');
  for (let round = 0; round < 3; round += 1) {
    const next = value.replace(
      /^(?:what|who|which|when|where|why|how)\s+(?:is|are|was|were|does|do|did|can|could|should|would|will)\b\s*/iu,
      '',
    );
    if (next === value) break;
    value = next;
  }
  const tokens = value.split(/\s+/gu).filter((token) => token !== '');
  const kept = [];
  for (const token of tokens) {
    const bare = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#.-]+$/gu, '');
    if (bare === '') continue;
    if (EN_STOP.has(bare.toLowerCase())) continue;
    kept.push(token);
    if (kept.length >= 10) break;
  }
  return (kept.length === 0 ? tokens.slice(0, 6) : kept).join(' ').trim();
}

/** Decode the XML entities an RSS writer emits plus numeric references. */
export function decodeEntities(text) {
  const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019',
    hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', middot: '\u00b7',
  };
  return String(text)
    .replace(/&#x([0-9a-f]+);/giu, (_m, hex) => {
      const point = Number.parseInt(hex, 16);
      return Number.isFinite(point) && point > 0 ? String.fromCodePoint(point) : '';
    })
    .replace(/&#(\d+);/gu, (_m, dec) => {
      const point = Number.parseInt(dec, 10);
      return Number.isFinite(point) && point > 0 ? String.fromCodePoint(point) : '';
    })
    .replace(/&([a-z]+);/giu, (match, entity) => named[String(entity).toLowerCase()] ?? match);
}

/** Strip markup from an RSS description and collapse its whitespace. */
export function plainText(value) {
  const withoutTags = String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1')
    .replace(/<[^>]*>/gu, ' ');
  return decodeEntities(withoutTags).replace(/\s+/gu, ' ').trim();
}

/** Read one tag text out of an <item> block. */
function tagText(item, tag) {
  const pattern = '<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>';
  const match = new RegExp(pattern, 'iu').exec(item);
  return match === null ? '' : plainText(match[1]);
}

/** <pubDate> -> ISO-8601, when the feed supplies a usable date. */
function isoDate(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

/** Build the RSS search URL for a Bing endpoint. */
export function searchUrl(base, query) {
  const url = new URL(base);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'rss');
  url.searchParams.set('count', String(MAX_MAX_RESULTS));
  return url.toString();
}

/* ------------------------------------------------------------------ *
 * relevance / junk
 * ------------------------------------------------------------------ */

/** True when a host is a dictionary/encyclopedia placement rather than a useful source. */
export function isJunkUrl(url) {
  try {
    const parsed = new URL(url);
    if (JUNK_HOSTS.some((pattern) => pattern.test(parsed.hostname))) return true;
    return JUNK_PATHS.some((pattern) => pattern.test(parsed.pathname + parsed.search));
  } catch {
    return true;
  }
}

/** Drop dictionary/encyclopedia placements and generic home pages. */
export function dropJunk(sources) {
  return sources.filter((source) => !isJunkUrl(source.url));
}

/** Rough relevance: how many query terms appear in the title or snippet. */
export function queryTerms(query) {
  const terms = new Set();
  for (const term of String(query ?? '').toLowerCase().split(/[^a-z0-9+#.]+/u)) {
    if (term.length > 2) terms.add(term);
  }
  // Chinese terms have no spaces, so match 2- and 3-character windows instead.
  for (const run of String(query ?? '').match(/[\u3400-\u9fff]+/gu) ?? []) {
    for (let index = 0; index < run.length - 1; index += 1) {
      terms.add(run.slice(index, index + 2));
      if (index + 3 <= run.length) terms.add(run.slice(index, index + 3));
    }
  }
  return [...terms];
}

export function scoreSource(source, terms, preferChinese = false) {
  const text = (source.title ?? '') + ' ' + (source.snippet ?? '');
  const lower = text.toLowerCase();
  let hits = 0;
  for (const term of terms) if (lower.includes(term)) hits += 1;
  // A Chinese question deserves Chinese answers: pages written in Chinese win.
  if (preferChinese && isChinese(text)) hits += 2;
  // A site front page rarely answers a specific question; keep it below the
  // concrete pages that do.
  try {
    if (new URL(source.url).pathname.replace(/\/+$/u, '') === '') hits -= 2;
  } catch { /* an unparsable URL was already dropped */ }
  return hits;
}

/* ------------------------------------------------------------------ *
 * redirect decoding
 * ------------------------------------------------------------------ */

/** Decode a Bing click-tracker link (ck/a with u=a1<base64url>) to its target. */
export function decodeBingRedirect(href) {
  try {
    const target = new URL(href).searchParams.get('u');
    if (typeof target !== 'string' || target === '') return null;
    const base64 = target.replace(/^a1/u, '').replace(/-/gu, '+').replace(/_/gu, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    return /^https?:\/\//iu.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/** Decode a Google /url?q=... redirect, or pass a direct absolute URL through. */
export function decodeGoogleRedirect(href) {
  const raw = decodeEntities(String(href ?? ''));
  try {
    const resolved = new URL(raw, 'https://www.google.com');
    const isRedirect = GOOGLE_REDIRECT.test(resolved.toString())
      || resolved.pathname === '/url' || resolved.pathname === '/url/';
    if (!isRedirect) return /^https?:\/\//iu.test(raw) ? raw : null;
    const target = resolved.searchParams.get('q')
      ?? resolved.searchParams.get('url')
      ?? resolved.searchParams.get('u');
    return typeof target === 'string' && /^https?:\/\//iu.test(target) ? target : null;
  } catch {
    return /^https?:\/\//iu.test(raw) ? raw : null;
  }
}

/** Short label for one engine host, used in error messages. */
export function hostLabel(base) {
  if (String(base).includes('cn.bing.com')) return 'Bing CN';
  if (String(base).includes('google.')) return 'Google';
  if (String(base).includes('bing.com')) return 'Bing';
  return 'Search';
}

function usableUrl(url) {
  return typeof url === 'string' && /^https?:\/\//iu.test(url) && !isInternalUrl(url);
}

/* ------------------------------------------------------------------ *
 * HTML / RSS parsers
 * ------------------------------------------------------------------ */

/**
 * Parse an RSS 2.0 document into citeable sources.
 * Policy filtering (ads / official) is NOT done here: vetSources owns it so
 * every toggle in the settings page has a real effect.
 */
export function parseRss(xml) {
  const sources = [];
  const seen = new Set();
  const items = String(xml ?? '').match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/giu) ?? [];
  for (const item of items) {
    const url = tagText(item, 'link');
    if (url === '' || seen.has(url) || !usableUrl(url)) continue;
    seen.add(url);
    const title = tagText(item, 'title');
    const snippet = tagText(item, 'description');
    const publishedAt = isoDate(tagText(item, 'pubDate'));
    sources.push({
      url,
      ...(title === '' ? {} : { title }),
      ...(snippet === '' ? {} : { snippet }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    });
  }
  return sources;
}

/**
 * Parse Bing organic result list out of a search HTML page.
 * Sponsored blocks carry b_ad classes, not b_algo, so they never match.
 */
export function parseBingHtml(html) {
  const sources = [];
  const seen = new Set();
  const blocks = String(html ?? '').match(/<li class="b_algo"[\s\S]*?(?=<li class="b_algo"|<\/ol>|$)/giu) ?? [];
  for (const block of blocks) {
    const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/iu.exec(block);
    if (heading === null) continue;
    const anchor = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/iu.exec(heading[1]);
    if (anchor === null) continue;
    const rawHref = decodeEntities(anchor[1]);
    const url = BING_REDIRECT.test(rawHref) ? decodeBingRedirect(rawHref) : rawHref;
    if (!usableUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const title = plainText(heading[1]);
    const paragraph = /<p[^>]*>([\s\S]*?)<\/p>/iu.exec(block);
    const snippet = paragraph === null ? '' : plainText(paragraph[1]);
    sources.push({
      url,
      ...(title === '' ? {} : { title }),
      ...(snippet === '' ? {} : { snippet }),
    });
  }
  return sources;
}

/**
 * Parse Google organic result list. Google wraps result links in
 * /url?q=<target> and puts the title inside an <h3> within that anchor.
 */
export function parseGoogleHtml(html) {
  const sources = [];
  const seen = new Set();
  const text = String(html ?? '');
  const anchors = text.match(/<a\s[^>]*href="([^"]+)"[^>]*>[\s\S]*?<h3[^>]*>[\s\S]*?<\/h3>/giu) ?? [];
  for (const anchor of anchors) {
    const href = /href="([^"]+)"/iu.exec(anchor);
    const heading = /<h3[^>]*>([\s\S]*?)<\/h3>/iu.exec(anchor);
    if (href === null || heading === null) continue;
    const url = decodeGoogleRedirect(href[1]);
    if (!usableUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const title = plainText(heading[1]);
    // Snippet: the text right after the anchor, before the next heading.
    const after = text.slice(text.indexOf(anchor) + anchor.length, text.indexOf(anchor) + anchor.length + 1600);
    const snippet = plainText(after.split(/<h3[^>]*>/iu)[0]).slice(0, 320);
    sources.push({
      url,
      ...(title === '' ? {} : { title }),
      ...(snippet === '' ? {} : { snippet }),
    });
  }
  return sources;
}

/** Fetch + parse one engine HTML result page. */
export async function searchEngineHtml(fetchImpl, engine, query, english, signal) {
  const url = new URL(engine.base);
  url.searchParams.set('q', query);
  if (engine.id === 'google') {
    url.searchParams.set('num', String(MAX_MAX_RESULTS));
    url.searchParams.set('hl', english ? 'en' : 'zh-CN');
  } else {
    url.searchParams.set('count', String(MAX_MAX_RESULTS));
    if (english) {
      url.searchParams.set('mkt', 'en-US');
      url.searchParams.set('setlang', 'en');
    }
  }
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const combined = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeout].filter(Boolean))
    : timeout;
  const response = await fetchImpl(url.toString(), {
    signal: combined,
    redirect: 'follow',
    headers: {
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': english ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': USER_AGENT,
    },
  });
  if (response?.ok !== true) return [];
  const html = await response.text();
  return engine.id === 'google' ? parseGoogleHtml(html) : parseBingHtml(html);
}

/** Fetch + parse one Bing engine RSS feed (Google has no public RSS feed). */
export async function searchEngineRss(fetchImpl, engine, query, english, signal) {
  if (engine.rss !== true) return [];
  const url = searchUrl(engine.base, query);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const combined = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeout].filter(Boolean))
    : timeout;
  const response = await fetchImpl(url, {
    signal: combined,
    redirect: 'follow',
    headers: {
      accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
      'accept-language': english ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': USER_AGENT,
    },
  });
  if (response?.ok !== true) return [];
  return parseRss(await response.text());
}

/* ------------------------------------------------------------------ *
 * translation
 * ------------------------------------------------------------------ */

/** Free MyMemory endpoint: no key, short inputs only, daily quota per IP. */
export async function memoryTranslate(fetchImpl, text, from, to) {
  const value = String(text ?? '').trim();
  if (value === '' || value.length > MEMORY_MAX_CHARS) return null;
  const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(value) + '&langpair=' + from + '|' + to;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (response?.ok !== true) return null;
    const data = await response.json();
    if (data?.quotaFinished === true) return null;
    const translated = String(data?.responseData?.translatedText ?? '').trim();
    if (translated === '' || /MYMEMORY WARNING|PLEASE SELECT TWO DISTINCT/iu.test(translated)) return null;
    return translated;
  } catch {
    return null;
  }
}

/** One-shot translation through the session own model route. */
export async function llmTranslate(ctx, prompt) {
  const llm = ctx.get('llm');
  const route = ctx.get('agents')?.currentInitiator?.()?.session?.requestContext?.();
  if (llm === undefined || typeof route?.provider !== 'string' || typeof route?.model !== 'string') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  if (typeof timer.unref === 'function') timer.unref();
  let text = '';
  try {
    for await (const chunk of llm.stream({
      provider: route.provider,
      model: route.model,
      system: 'You are a translation engine. Reply with the translation only: no quotes, no notes, no formatting.',
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      maxTokens: 1200,
      temperature: 0,
      signal: controller.signal,
    })) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  return text.trim() === '' ? null : text.trim();
}

/** Reject translations that are empty, still Chinese, or sentence-shaped. */
function cleanKeywords(value) {
  const text = String(value ?? '').trim();
  if (text === '' || isChinese(text)) return null;
  const keywords = toSearchKeywords(text.split('\n')[0]);
  if (keywords === '') return null;
  if (keywords.split(' ').length > 12 || keywords.length > 120) return null;
  return keywords;
}

/**
 * Turn one Chinese query into English search keywords.
 *
 * The whole phrase is translated first: per-piece translation loses context and
 * renders a technical term as a literal compound instead of its proper name.
 * Piece-by-piece is kept only as a fallback for mixed queries that the
 * endpoints cannot read as one phrase.
 */
export async function chineseQueryToKeywords(fetchImpl, translate, query) {
  const topic = stripChineseFiller(query) || String(query).trim();
  if (!isChinese(topic)) return cleanKeywords(topic);

  const wholeMemory = cleanKeywords(await memoryTranslate(fetchImpl, topic, 'zh-CN', 'en'));
  if (wholeMemory !== null) return wholeMemory;
  if (typeof translate === 'function') {
    const wholeModel = cleanKeywords(await translate(
      'Translate this Chinese search query into English search keywords. '
      + 'Keep acronyms, model numbers and product names exactly as written. '
      + 'Output only the keywords, space separated.\n\n' + topic,
    ));
    if (wholeModel !== null) return wholeModel;
  }

  const pieces = topic.split(/([\u3400-\u9fff\uf900-\ufaff]+)/u).filter((piece) => piece.trim() !== '');
  const out = [];
  for (const piece of pieces) {
    if (!isChinese(piece)) {
      out.push(piece.trim());
      continue;
    }
    let english = await memoryTranslate(fetchImpl, piece, 'zh-CN', 'en');
    if (english === null && typeof translate === 'function') {
      english = await translate(
        'Translate this Chinese term into English search keywords. Output only the keywords.\n\n' + piece,
      );
    }
    // A failed segment is dropped rather than left in Chinese: a mixed-language
    // query makes the engine answer with the Chinese half only.
    if (english !== null && !isChinese(english)) out.push(english);
  }
  const keywords = toSearchKeywords(out.join(' '));
  return keywords === '' ? null : keywords;
}

/** Translate every source title/snippet back to Chinese in one model call. */
async function translateSourcesInOneCall(translate, sources) {
  if (typeof translate !== 'function' || sources.length === 0) return null;
  const payload = sources.map((source, index) => ({
    i: index,
    t: source.title ?? '',
    s: (source.snippet ?? '').slice(0, 300),
  }));
  const answer = await translate(
    'Translate the "t" and "s" fields of this JSON array into natural Simplified Chinese. '
    + 'Keep every "i" unchanged, keep proper nouns and product names in their usual Chinese form, '
    + 'and output only the JSON array with the same shape.\n\n'
    + JSON.stringify(payload),
  );
  if (answer === null) return null;
  const match = answer.match(/\[[\s\S]*\]/u);
  if (match === null) return null;
  let parsed;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const byIndex = new Map();
  for (const entry of parsed) {
    if (entry === null || typeof entry !== 'object' || !Number.isInteger(entry.i)) continue;
    byIndex.set(entry.i, entry);
  }
  return sources.map((source, index) => {
    const translated = byIndex.get(index);
    if (translated === undefined) return source;
    const title = typeof translated.t === 'string' && translated.t.trim() !== '' ? translated.t.trim() : source.title;
    const snippet = typeof translated.s === 'string' && translated.s.trim() !== '' ? translated.s.trim() : source.snippet;
    return { ...source, ...(title === undefined ? {} : { title }), ...(snippet === undefined ? {} : { snippet }) };
  });
}

/* ------------------------------------------------------------------ *
 * search
 * ------------------------------------------------------------------ */

/**
 * Run one search. options may override config / fetchImpl / translate for
 * tests; onDiagnostics receives per-engine counts without polluting the
 * search result handed back to the model.
 */
export async function searchRss(request, signal, options = {}) {
  const original = String(request?.query ?? '').trim();
  if (original === '') throw new Error('the RSS search provider needs a non-empty query');

  const config = options.config ?? getConfig();
  const requested = Number(request?.maxResults ?? config.maxResults);
  const limit = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_MAX_RESULTS)
    : DEFAULT_MAX_RESULTS;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('this host has no fetch implementation to run a search');
  const translate = typeof options.translate === 'function' ? options.translate : null;

  // Chinese query -> topic words -> English keywords -> English search -> Chinese sources.
  let query = isChinese(original) ? (stripChineseFiller(original) || original) : original;
  let translated = false;
  if (config.translate !== false && isChinese(original)) {
    const keywords = await chineseQueryToKeywords(fetchImpl, translate, original);
    if (keywords !== null) {
      query = keywords;
      translated = true;
    }
  }
  const englishSearch = translated || !isChinese(original);

  /** Translate translated-search results back, when a translation is available. */
  const finish = async (sources) => {
    if (!translated) return Object.freeze({ sources: Object.freeze(sources), truncated: false });
    const inOneCall = await translateSourcesInOneCall(translate, sources);
    if (inOneCall !== null) return Object.freeze({ sources: Object.freeze(inOneCall), truncated: false });
    const titled = await Promise.all(sources.map(async (source) => {
      const title = typeof source.title === 'string' && source.title !== ''
        ? await memoryTranslate(fetchImpl, source.title, 'en', 'zh-CN')
        : null;
      return title === null ? source : { ...source, title };
    }));
    return Object.freeze({ sources: Object.freeze(titled), truncated: false });
  };

  const netInfo = options.netInfo ?? getNetwork();
  const order = options.engineOrder ?? resolveEngineOrder(config, netInfo);
  const engines = order.map((id) => engineById(id)).filter((engine) => engine !== undefined);

  const failures = [];
  const diagnostics = [];
  const collected = [];
  const seenUrls = new Set();

  const merge = (sources) => {
    let added = 0;
    for (const source of dropJunk(sources)) {
      if (seenUrls.has(source.url)) continue;
      seenUrls.add(source.url);
      collected.push(source);
      added += 1;
    }
    return added;
  };

  // Primary path: each engine organic HTML list.
  for (const engine of engines) {
    const record = { engine: engine.id, html: 0, rss: 0 };
    try {
      const found = await searchEngineHtml(fetchImpl, engine, query, englishSearch, signal);
      record.html = merge(found);
      if (found.length === 0) failures.push(engine.label + ': no organic result parsed');
    } catch (error) {
      if (signal?.aborted === true) throw error;
      failures.push(engine.label + ': ' + String(error?.message ?? error));
    }
    diagnostics.push(record);
  }

  // A translated keyword search sometimes lands on low-value placements. The
  // native Chinese index is a different set, so merge it in rather than
  // returning a thin result set.
  if (translated) {
    try {
      const nativeQuery = stripChineseFiller(original) || original;
      const cn = ENGINES.find((engine) => engine.id === 'cn-bing');
      const native = await searchEngineHtml(fetchImpl, cn, nativeQuery, false, signal);
      merge(dropJunk(native));
    } catch (error) {
      if (signal?.aborted !== true) failures.push('Bing CN: ' + String(error?.message ?? error));
    }
  }

  // RSS is a different result set again; merge it rather than keeping it as a
  // last resort, because it often knows pages the HTML lists miss.
  for (const engine of engines.filter((item) => item.rss === true)) {
    const record = diagnostics.find((item) => item.engine === engine.id) ?? { engine: engine.id, html: 0, rss: 0 };
    try {
      const found = await searchEngineRss(fetchImpl, engine, query, englishSearch, signal);
      record.rss = merge(found);
      if (found.length === 0) failures.push(engine.label + ' RSS: the feed returned no results');
    } catch (error) {
      if (signal?.aborted === true) throw error;
      failures.push(engine.label + ' RSS: ' + String(error?.message ?? error));
    }
    if (!diagnostics.includes(record)) diagnostics.push(record);
  }

  // Policy filter: ads, engine-internal pages, official-domain vetting.
  const vetted = vetSources(collected, {
    blockAds: config.blockAds !== false,
    checkOfficial: config.checkOfficial !== false,
    strictOfficial: config.strictOfficial === true,
    extraDomains: options.extraDomains ?? [],
  });

  if (typeof options.onDiagnostics === 'function') {
    try {
      options.onDiagnostics({
        query: original,
        searchQuery: query,
        translated,
        englishSearch,
        netExternal: netInfo?.external === true,
        order: engines.map((engine) => engine.id),
        engines: diagnostics,
        vet: vetted.stats,
        failures,
        hiddenTrace: options.hiddenTrace,
      });
    } catch { /* diagnostics must never fail a search */ }
  }

  if (vetted.items.length === 0) {
    throw new Error('no search engine answered for "' + original + '" — ' + failures.join('; '));
  }

  const preferChinese = isChinese(original);
  const terms = queryTerms(translated ? query + ' ' + (stripChineseFiller(original) || original) : query);
  const rank = (item) => scoreSource(item.source, terms, preferChinese) + item.weight;
  vetted.items.sort((left, right) => rank(right) - rank(left));
  const picked = vetted.items.slice(0, limit).map((item) => item.source);
  return await finish(picked);
}
