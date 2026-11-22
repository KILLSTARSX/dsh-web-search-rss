/**
 * Ad / sponsored-placement blocking rules.
 * Applied to every result URL before it is returned to the model.
 */
export const AD_HOST_SUFFIXES = Object.freeze([
  'doubleclick.net', 'googleadservices.com', 'googlesyndication.com',
  'adservice.google.com', 'google-analytics.com', 'googletagmanager.com',
  'adnxs.com', 'adsrvr.org', 'taboola.com', 'outbrain.com', 'criteo.com',
  'amazon-adsystem.com', 'scorecardresearch.com', 'quantserve.com',
  'popads.net', 'onclickads.net', 'redirectvoluum.com', 'adform.net',
  'adcash.com', 'hilltopads.net', 'propellerads.com', 'mgid.com',
  'exoclick.com', 'adcolony.com',
]);

export const AD_PATH_PATTERNS = Object.freeze([
  /\/(?:aclick|aclk|adclick)\b/iu,
  /\/ck\/a\b/iu,
  /\/aclk\?/iu,
  /\/pagead\//iu,
  /\/ads\/(?:click|view)/iu,
]);

/** Click-id parameters mark a paid placement rather than an organic result. */
export const AD_CLICK_KEYS = Object.freeze([
  'msclkid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'yclid', 'igshid',
]);

export const BING_AD_URL = /^https?:\/\/(?:[a-z0-9-]+\.)*bing\.com\/(?:aclick|aclk|ck\/a)\b/iu;
export const GOOGLE_AD_URL = /^https?:\/\/(?:[a-z0-9-]+\.)*google\.[a-z.]+\/(?:aclk|url\?.*\badurl=)/iu;
export const BING_REDIRECT = /^https?:\/\/(?:[a-z0-9-]+\.)*bing\.com\/ck\/a\b/iu;
export const GOOGLE_REDIRECT = /^https?:\/\/(?:[a-z0-9-]+\.)*google\.[a-z.]+\/url\b/iu;

export const AD_RULE_COUNT = AD_HOST_SUFFIXES.length + AD_PATH_PATTERNS.length + AD_CLICK_KEYS.length + 4;

/** True when the URL is a sponsored / tracking / non-http placement. */
export function isAdUrl(url) {
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    const host = parsed.hostname.toLowerCase();
    const tail = parsed.pathname.toLowerCase() + parsed.search.toLowerCase();
    if (BING_AD_URL.test(String(url)) || GOOGLE_AD_URL.test(String(url))) return true;
    if (AD_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix))) return true;
    if (AD_PATH_PATTERNS.some((pattern) => pattern.test(tail))) return true;
    if (AD_CLICK_KEYS.some((key) => parsed.searchParams.has(key))) return true;
    return false;
  } catch {
    return true;
  }
}

/** Search-engine own pages are not citeable sources. */
export function isInternalUrl(url) {
  try {
    const host = new URL(String(url)).hostname.toLowerCase();
    return /(?:^|\.)bing\.com$/iu.test(host) || /(?:^|\.)google\.[a-z.]+$/iu.test(host);
  } catch {
    return true;
  }
}
