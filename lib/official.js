/**
 * Official-domain library + result vetting (offline, zero dependencies).
 *
 * Library-known registrable domains are passed through directly and nudged up
 * in ranking; everything else is assessed with local heuristics. This is the
 * "search library" layer: it avoids a manual check on every hit while still
 * catching look-alike / typosquatting hosts that pretend to be an official
 * download site.
 *
 * Seed ideas / upstream references (documented in README):
 *   - https://publicsuffix.org/list/            (registrable-domain boundary)
 *   - https://tranco-list.eu/                   (manipulation-resistant ranking)
 *   - https://github.com/microsoft/winget-pkgs  (per-app official homepage/installer)
 *   - https://github.com/ScoopInstaller/Main    (homepage + url per manifest)
 *
 * AUTHOR MARK (folded): KILL-STAR SX / https://github.com/KILLSTARSX
 */
import { isAdUrl, isInternalUrl } from './ads.js';
import { BUILD_TAG } from './constants.js';

/** Registrable domains of widely used official sites / project homepages. */
export const OFFICIAL_DOMAINS = Object.freeze([
  // developer platforms & package registries
  'github.com', 'gitlab.com', 'bitbucket.org', 'sourceforge.net', 'codeberg.org',
  'npmjs.com', 'pypi.org', 'crates.io', 'rubygems.org', 'packagist.org',
  'nuget.org', 'maven.org', 'central.sonatype.com', 'hub.docker.com',
  'registry.npmmirror.com', 'goproxy.io', 'proxy.golang.org',
  // language / runtime / tooling homepages
  'python.org', 'nodejs.org', 'deno.land', 'golang.org', 'go.dev', 'rust-lang.org',
  'docs.rs', 'java.com', 'openjdk.org', 'oracle.com', 'php.net', 'ruby-lang.org',
  'perl.org', 'lua.org', 'r-project.org', 'scala-lang.org', 'kotlinlang.org',
  'swift.org', 'dart.dev', 'elixir-lang.org', 'haskell.org', 'clojure.org',
  'typescriptlang.org', 'react.dev', 'vuejs.org', 'angular.io', 'svelte.dev',
  'nextjs.org', 'vitejs.dev', 'webpack.js.org', 'babeljs.io', 'eslint.org',
  'prettier.io', 'jestjs.io', 'tailwindcss.com', 'getbootstrap.com',
  'jquery.com', 'd3js.org', 'threejs.org', 'flutter.dev', 'electronjs.org',
  'tauri.app', 'qt.io', 'dotnet.microsoft.com', 'gradle.org', 'maven.apache.org',
  // vendors / cloud / software publishers
  'microsoft.com', 'windows.com', 'office.com', 'visualstudio.com', 'vscode.dev',
  'azure.com', 'apple.com', 'google.com', 'gstatic.com', 'googleapis.com',
  'android.com', 'chromium.org', 'mozilla.org', 'firefox.com', 'adobe.com',
  'jetbrains.com', 'docker.com', 'kubernetes.io', 'nginx.org', 'apache.org',
  'postgresql.org', 'mysql.com', 'sqlite.org', 'redis.io', 'mongodb.com',
  'elasticsearch.com', 'grafana.com', 'prometheus.io', 'terraform.io',
  'ansible.com', 'puppet.com', 'chef.io', 'vagrantup.com', 'git-scm.com',
  'curl.se', 'openssl.org', 'openssh.com', 'wireshark.org', 'notepad-plus-plus.org',
  '7-zip.org', 'videolan.org', 'ffmpeg.org', 'gimp.org', 'inkscape.org',
  'blender.org', 'libreoffice.org', 'obsproject.com', 'audacityteam.org',
  'steamcommunity.com', 'steampowered.com', 'epicgames.com', 'unity.com',
  'unrealengine.com', 'godotengine.org', 'npmjs.org',
  // documentation / standards / community (canonical, not mirrors)
  'stackoverflow.com', 'stackexchange.com', 'developer.mozilla.org',
  'w3.org', 'ietf.org', 'rfc-editor.org', 'unicode.org', 'ecma-international.org',
  'linux.org', 'kernel.org', 'gnu.org', 'debian.org', 'ubuntu.com', 'redhat.com',
  'archlinux.org', 'fedora.org', 'opensuse.org', 'freebsd.org', 'alpinelinux.org',
  'homebrew.sh', 'scoop.sh', 'chocolatey.org', 'learn.microsoft.com',
  'docs.python.org', 'docs.docker.com', 'docs.github.com', 'pkg.go.dev',
  'npmjs.com', 'yarnpkg.com', 'pnpm.io', 'bun.sh',
  // reference / encyclopedia (kept out of the junk dictionary filter upstream)
  'britannica.com', 'nature.com', 'sciencedirect.com', 'springer.com',
  'ieee.org', 'acm.org', 'arxiv.org', 'nytimes.com', 'bbc.com', 'reuters.com',
]);

/** Official seed size, shown on the settings page. */
export const SEED_COUNT = OFFICIAL_DOMAINS.length;

/**
 * Multi-label public suffixes (a compact PSL subset). If the last two labels
 * are one of these, the registrable domain is the last three labels.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn', 'co.cn',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz',
  'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr', 're.kr',
  'com.tw', 'org.tw', 'edu.tw', 'gov.tw', 'idv.tw',
  'com.hk', 'org.hk', 'edu.hk', 'gov.hk', 'com.sg', 'org.sg', 'edu.sg',
  'com.br', 'net.br', 'org.br', 'gov.br', 'com.mx', 'org.mx',
  'co.in', 'net.in', 'org.in', 'gen.in', 'firm.in',
  'co.za', 'org.za', 'gov.za', 'com.de', 'org.de', 'net.de',
  'com.ru', 'net.ru', 'org.ru', 'co.it', 'org.it', 'gov.it',
  'com.es', 'org.es', 'com.fr', 'org.fr', 'com.pl', 'org.pl', 'gov.pl',
  'com.tr', 'org.tr', 'gov.tr', 'com.ua', 'org.ua', 'co.id', 'org.id', 'go.id',
  'com.vn', 'org.vn', 'edu.vn', 'com.ph', 'org.ph', 'com.my', 'org.my',
  'com.ar', 'org.ar', 'com.pe', 'org.pe', 'com.co', 'org.co',
  'com.pt', 'org.pt', 'com.gr', 'org.gr', 'co.at', 'or.at', 'co.ch',
  'github.io', 'gitlab.io', 'pages.dev', 'vercel.app', 'netlify.app',
  'herokuapp.com', 'azurewebsites.net', 'cloudfront.net', 'appspot.com',
  'blogspot.com', 'wordpress.com', 'firebaseapp.com',
]);

/** Cheap / abuse-prone TLDs frequently used by look-alike download pages. */
const SUSPECT_TLDS = new Set([
  'zip', 'mov', 'top', 'xyz', 'click', 'download', 'exe', 'apk', 'torrent',
  'tk', 'ml', 'ga', 'cf', 'gq', 'work', 'men', 'loan', 'win', 'review',
  'party', 'gdn', 'stream', 'science', 'racing', 'cricket', 'bid', 'mom',
  'cam', 'rest', 'fit', 'kim', 'pw', 'su', 'link', 'webcam', 'date',
  'faith', 'trade', 'host', 'press', 'space', 'website', 'icu', 'cyou',
  'monster', 'beauty', 'hair', 'skin', 'makeup', 'universe', 'bond',
]);

/** Known URL shorteners: never an official product homepage. */
const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'ow.ly', 'buff.ly',
  'rebrand.ly', 'cutt.ly', 's.id', 't.cn', 'dwz.cn', 'suo.im', 'mrw.so',
  'u.nu', 'cli.re', 'rb.gy', 'shorturl.at', 'tiny.cc', 'lnkd.in',
]);

const SUSPECT_WORDS = /(?:login|verify|secure|update|download|account|support|billing|claim|prize|gift|free|win|bonus|alert|confirm|signin|password)/iu;

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

/** Opaque per-build trace mark, derived from the author signature. */
export function hiddenTrace() {
  return BUILD_TAG.slice(0, 12) + '.' + (OFFICIAL_DOMAINS.length * 7 + 3).toString(16);
}

/** Registrable (eTLD+1) domain of a hostname, using the compact PSL subset. */
export function registrableDomain(hostname) {
  const host = String(hostname ?? '').replace(/\.$/u, '').toLowerCase();
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  return MULTI_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

/** Levenshtein distance, enough for short brand labels. */
function editDistance(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_v, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Fold the digit/letter tricks a typosquatter uses back into plain letters. */
function normalizeBrand(label) {
  return String(label).toLowerCase()
    .replace(/0/gu, 'o').replace(/1/gu, 'l').replace(/3/gu, 'e')
    .replace(/5/gu, 's').replace(/7/gu, 't').replace(/@/gu, 'a')
    .replace(/-/gu, '');
}

const BRAND_LABELS = OFFICIAL_DOMAINS.map((domain) => normalizeBrand(domain.split('.')[0]))
  .filter((label) => label.length >= 4);

/** True when a host looks like a typosquat of a library-known brand. */
function isTyposquat(domain, host, trusted) {
  // A library-known host is never a typosquat of itself.
  if (trusted?.has(domain)) return false;
  const rawLabel = domain.split('.')[0];
  const label = normalizeBrand(rawLabel);
  if (label.length < 4) return false;
  for (const brand of BRAND_LABELS) {
    // A plain sibling domain (same brand label, different suffix) stays on the
    // unknown path; only an obfuscated label is a hard drop here.
    if (brand === label && /[0-9-]/u.test(rawLabel)) return true;
    const distance = editDistance(label, brand);
    if (distance === 1 && brand.length >= 5) return true;
    if (distance === 2 && brand.length >= 7 && /[0-9-]/u.test(rawLabel)) return true;
  }
  // "brand-login.com" style: a known brand plus a credential-harvesting word.
  for (const brand of BRAND_LABELS) {
    if (brand.length >= 5 && host.includes(brand) && SUSPECT_WORDS.test(host)) return true;
  }
  return false;
}

/**
 * Assess one result URL.
 * @returns {{ verdict: 'trusted'|'unknown'|'drop', domain: string, reasons: string[], weight: number }}
 */
export function assessUrl(url, extraDomains = []) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return { verdict: 'drop', domain: '', reasons: ['unparsable URL'], weight: 0 };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
  const domain = registrableDomain(host);
  const reasons = [];

  // Hard rejections: no hostname, IP literal, punycode / homograph.
  if (IPV4.test(host) || host.includes(':') || !host.includes('.')) {
    return { verdict: 'drop', domain, reasons: ['IP literal or single-label host'], weight: 0 };
  }
  if (host.startsWith('xn--') || host.includes('.xn--') || /[^\x00-\x7f]/u.test(host)) {
    return { verdict: 'drop', domain, reasons: ['punycode / non-ASCII homograph host'], weight: 0 };
  }
  const trusted = new Set(OFFICIAL_DOMAINS);
  for (const extra of extraDomains) {
    if (typeof extra === 'string' && extra.trim() !== '') trusted.add(registrableDomain(extra.trim().toLowerCase()));
  }
  // Library-known hosts pass directly: no heuristic is allowed to override the
  // library. Everything else is assessed below.
  if (trusted.has(domain)) {
    return { verdict: 'trusted', domain, reasons: ['in official-domain library'], weight: 2 };
  }
  if (isTyposquat(domain, host, trusted)) {
    return { verdict: 'drop', domain, reasons: ['typosquat of a known official domain'], weight: 0 };
  }

  const tld = host.split('.').pop() ?? '';
  if (SUSPECT_TLDS.has(tld)) reasons.push('abuse-prone TLD: .' + tld);
  if (SHORTENERS.has(host) || SHORTENERS.has(domain)) reasons.push('URL shortener');
  if (SUSPECT_WORDS.test(host)) reasons.push('credential / download wording in host');
  if (reasons.length === 0) reasons.push('not in the library; no high-risk signal');

  const weight = SUSPECT_TLDS.has(tld) ? -2 : -1;
  return { verdict: 'unknown', domain, reasons, weight };
}

/**
 * Parse an optional remote seed list. Accepts a JSON array, one host per line,
 * or a Tranco-style CSV ("rank,domain"). Lines starting with # are ignored.
 */
export function parseTrustedDomains(text) {
  const raw = String(text ?? '').trim();
  if (raw === '') return [];
  const out = new Set();
  const add = (value) => {
    let host = String(value ?? '').trim().toLowerCase()
      .replace(/^https?:\/\//u, '')
      .split(/[/\s,]/u)[0]
      .replace(/^[^a-z0-9]+/u, '')
      .replace(/[^a-z0-9.-]+$/gu, '');
    if (host !== '' && host.includes('.') && !host.startsWith('#')) out.add(registrableDomain(host));
  };
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) add(typeof item === 'string' ? item : item?.domain);
        return [...out].slice(0, 20000);
      }
    } catch { /* fall through to line parsing */ }
  }
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const cells = trimmed.split(',');
    add(cells.length > 1 ? cells[1] : cells[0]);
  }
  return [...out].slice(0, 20000);
}

/**
 * Filter + classify a result list. Never mutates the source objects and never
 * leaks internal fields into the returned search result.
 */
export function vetSources(sources, options = {}) {
  const {
    blockAds = true,
    checkOfficial = true,
    strictOfficial = false,
    extraDomains = [],
  } = options;
  const stats = { input: sources.length, ads: 0, internal: 0, dropped: 0, trusted: 0, unknown: 0 };
  const items = [];
  for (const source of sources) {
    if (blockAds && isAdUrl(source.url)) { stats.ads += 1; continue; }
    if (isInternalUrl(source.url)) { stats.internal += 1; continue; }
    if (!checkOfficial) {
      items.push({ source, weight: 0, verdict: 'off', reasons: [] });
      continue;
    }
    const assessment = assessUrl(source.url, extraDomains);
    if (assessment.verdict === 'drop' || (strictOfficial && assessment.verdict !== 'trusted')) {
      stats.dropped += 1;
      continue;
    }
    stats[assessment.verdict] += 1;
    items.push({ source, weight: assessment.weight, verdict: assessment.verdict, reasons: assessment.reasons });
  }
  return { items, stats };
}
