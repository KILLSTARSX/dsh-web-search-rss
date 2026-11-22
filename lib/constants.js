/**
 * dsh-web-search-rss — zero-dependency shared constants.
 *
 * Only three search engines exist here on purpose. Ad-heavy domestic engines
 * and browser-engine aggregators are deliberately not wired in.
 *
 * AUTHOR_SIGNATURE is folded into BUILD_TAG, an opaque cache/trace key that
 * carries the author mark inside the program without a visible banner.
 * KILL-STAR SX / https://github.com/KILLSTARSX
 */
export const name = 'web-search-rss';
export const inject = ['web'];
export const RSS_PROVIDER_ID = 'rss';

const AUTHOR_SIGNATURE = [75, 73, 76, 76, 45, 83, 84, 65, 82, 32, 83, 88];
export const BUILD_TAG = AUTHOR_SIGNATURE
  .map((code, index) => (code ^ (index * 7 + 13)).toString(16).padStart(2, '0'))
  .join('');
export const AUTHOR_NAME = 'KILL-STAR SX';
export const AUTHOR_HOME = 'https://github.com/KILLSTARSX';

/** Exactly three engines. No domestic / browser-engine aggregator is included. */
export const ENGINES = Object.freeze([
  Object.freeze({ id: 'cn-bing', label: 'Bing CN', labelZh: 'cn.bing', base: 'https://cn.bing.com/search', rss: true }),
  Object.freeze({ id: 'bing', label: 'Bing', labelZh: 'bing', base: 'https://www.bing.com/search', rss: true }),
  Object.freeze({ id: 'google', label: 'Google', labelZh: 'google', base: 'https://www.google.com/search', rss: false }),
]);
export const ENGINE_IDS = Object.freeze(ENGINES.map((engine) => engine.id));
export function engineById(id) {
  return ENGINES.find((engine) => engine.id === id);
}

/** No external network detected: cn.bing first, bing / google as fallbacks. */
export const ORDER_INTERNAL = Object.freeze(['cn-bing', 'bing', 'google']);
/** Proxy / virtual NIC detected: prefer google, then bing, then cn.bing. */
export const ORDER_EXTERNAL = Object.freeze(['google', 'bing', 'cn-bing']);

export const DEFAULT_MAX_RESULTS = 10;
export const MAX_MAX_RESULTS = 20;
export const REQUEST_TIMEOUT_MS = 15000;
export const TRANSLATE_TIMEOUT_MS = 20000;
export const PROBE_TIMEOUT_MS = 3000;
export const MEMORY_MAX_CHARS = 480;
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;

/** Chinese question scaffolding that adds nothing to a search. */
export const ZH_FILLER = [
  /请问|请教|麻烦|帮我|帮忙|我想|想要|想知道|想了解/gu,
  /是什么|是啥|有哪些|有什么|为什么|怎么样|怎么办|怎么弄|怎么做|怎么用|如何|怎样|能不能|可不可以|是否/gu,
  /一下|一些|几个|的相关|方面的|有关的|的话|呢|吗|吧|啊|呀|哦/gu,
];

/** English question scaffolding and stop words dropped from a query. */
export const EN_STOP = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'with', 'about', 'and', 'or', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'does', 'do',
  'did', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must', 'i', 'me', 'my', 'we',
  'please', 'tell', 'explain', 'definition', 'meaning', 'it', 'its', 'this', 'that', 'these', 'those',
]);

/** Known low-value placements: dictionary/translation pages and generic home pages. */
export const JUNK_HOSTS = [
  /(^|\.)merriam-webster\.com$/iu,
  /(^|\.)dictionary\.cambridge\.org$/iu,
  /(^|\.)iciba\.com$/iu,
  /(^|\.)dict\.(?:cn|youdao)\.com$/iu,
  /(^|\.)fanyi\.(?:baidu|youdao)\.com$/iu,
  /(^|\.)baike\.baidu\.com$/iu,
  /(^|\.)wikipedia\.org$/iu,
  /(^|\.)zdic\.net$/iu,
  /(^|\.)hanyuguoxue\.com$/iu,
  /(^|\.)hgcha\.com$/iu,
  /(^|\.)hanyu\.baidu\.com$/iu,
];

/** Dictionary paths on sites whose host alone does not give it away. */
export const JUNK_PATHS = [
  /\/(?:zidian|cidian|dictionary|dict)\//iu,
  /\/word\?/iu,
];
