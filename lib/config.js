/**
 * Configuration: DEFAULTS <- host patch config <- user-saved config.json.
 * Atomic write (tmp + rename), hot-reloaded through getConfig().
 *
 * Two search paths are configured here:
 *   - useRss true: scrape cn.bing / bing / google (free, no key)
 *   - useRss false: call an API channel (DSH's own search provider by default)
 *
 * Zero dependencies: only node: builtins plus sibling modules.
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_IDS, MAX_MAX_RESULTS } from './constants.js';
import { mergeChannels, defaultChannels, maskKey } from './channels.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONFIG_FILE = process.env.DSH_WEB_SEARCH_RSS_CONFIG || join(HERE, '..', 'config.json');

export const DEFAULTS = Object.freeze({
  useRss: true,            // true: RSS scrape; false: the API channel below
  apiFallbackToRss: true,  // every API channel failed -> still answer through RSS
  engine: 'cn-bing',       // default address is cn.bing
  autoNetwork: true,       // proxy / virtual NIC -> prefer google or bing
  blockAds: true,
  checkOfficial: true,     // library-known domains pass; others are assessed
  strictOfficial: false,   // true: drop every domain not in the library
  trustedDomainsUrl: '',   // optional remote seed list; off by default
  maxResults: 10,
  translate: true,         // Chinese -> English keyword bridge (RSS mode)
  debug: false,
  rssMinResults: 3,         // fewer vetted RSS hits than this -> try the API channels
  apiFallbackOnLowQuality: true, // RSS error / too few / off-topic -> try the API channels
  apiChannels: Object.freeze(defaultChannels().map((channel) => Object.freeze(channel))),
});

const BOOL_KEYS = Object.freeze([
  'useRss', 'apiFallbackToRss', 'autoNetwork', 'blockAds',
  'checkOfficial', 'strictOfficial', 'translate', 'debug', 'apiFallbackOnLowQuality',
]);

/** Deep copy so a caller can mutate the live config without touching DEFAULTS. */
function seededChannels() {
  return DEFAULTS.apiChannels.map((channel) => ({ ...channel }));
}

/** Whitelist + type-check every key. Unknown keys are dropped. */
export function normalizeConfig(raw = {}) {
  const src = raw !== null && typeof raw === 'object' ? raw : {};
  const out = {};
  if (ENGINE_IDS.includes(src.engine)) out.engine = src.engine;
  for (const key of BOOL_KEYS) {
    if (typeof src[key] === 'boolean') out[key] = src[key];
  }
  const max = Number(src.maxResults);
  if (Number.isFinite(max) && max > 0) {
    out.maxResults = Math.min(Math.max(1, Math.floor(max)), MAX_MAX_RESULTS);
  }
  const minRss = Number(src.rssMinResults);
  if (typeof src.rssMinResults !== 'boolean' && src.rssMinResults !== null && Number.isFinite(minRss) && minRss > 0) {
    out.rssMinResults = Math.min(Math.max(1, Math.floor(minRss)), MAX_MAX_RESULTS);
  }
  if (Object.prototype.hasOwnProperty.call(src, 'trustedDomainsUrl')) {
    const value = typeof src.trustedDomainsUrl === 'string' ? src.trustedDomainsUrl.trim() : '';
    let accepted = '';
    if (value !== '') {
      try {
        const parsed = new URL(value);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') accepted = value.slice(0, 500);
      } catch { /* not a URL -> keep it off */ }
    }
    out.trustedDomainsUrl = accepted;
  }
  if (Array.isArray(src.apiChannels)) {
    out.apiChannels = mergeChannels([], src.apiChannels);
  }
  return out;
}

export function loadConfig(hostConfig = {}) {
  const out = { ...DEFAULTS, apiChannels: seededChannels(), ...normalizeConfig(hostConfig) };
  try {
    const saved = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
    Object.assign(out, normalizeConfig(saved));
  } catch { /* no file / broken file -> defaults */ }
  return out;
}

let live = loadConfig();

export function getConfig() { return live; }
export function replaceConfig(hostConfig = {}) { live = loadConfig(hostConfig); return live; }

/** Persist a patch and make it live immediately. */
export function saveConfig(patch = {}) {
  const normalized = normalizeConfig(patch);
  const next = { ...live, ...normalized };
  if (Array.isArray(normalized.apiChannels)) {
    // Keys are never round-tripped to the browser, so a blank field means
    // "keep the saved key", not "delete it".
    next.apiChannels = mergeChannels(live.apiChannels, normalized.apiChannels);
  }
  mkdirSync(dirname(CONFIG_FILE), { recursive: true });
  writeFileSync(CONFIG_FILE + '.tmp', JSON.stringify(next, null, 2) + '\n');
  renameSync(CONFIG_FILE + '.tmp', CONFIG_FILE);
  live = next;
  return next;
}

/** Public view of the channel list: no secrets, plus what is actually usable. */
export function publicChannels() {
  return (live.apiChannels || []).map((channel) => {
    const { apiKey, ...rest } = channel;
    return {
      ...rest,
      hasKey: typeof apiKey === 'string' && apiKey.length > 0,
      keyPreview: typeof apiKey === 'string' && apiKey.length > 0 ? maskKey(apiKey) : '',
    };
  });
}
