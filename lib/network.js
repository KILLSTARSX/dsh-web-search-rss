/**
 * Local network-environment detection (no network traffic by default).
 *
 * A proxy env var or a virtual/tunnel adapter signals that the machine can
 * reach the open internet; in that case google / bing are preferred. Without
 * such a signal cn.bing stays the default. available() never calls a probe.
 */
import { networkInterfaces } from 'node:os';
import { ENGINE_IDS, ORDER_INTERNAL, ORDER_EXTERNAL, PROBE_TIMEOUT_MS } from './constants.js';

const PROXY_KEYS = Object.freeze([
  'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY',
  'https_proxy', 'http_proxy', 'all_proxy',
  'npm_config_https_proxy', 'npm_config_proxy',
]);

const VIRTUAL_ADAPTER = /vpn|tun|tap|virtual|vmware|vbox|hyper-?v|wsl|docker|veth|ppp|zerotier|tailscale|wireguard|hamachi|loopback|bridge|nordvpn|openvpn|clash|tun2socks|sstap|netch|utun|proxifier|tunnelbear/i;

const PRIVATE_IPV4 = /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/iu;

/** Inspect env + local interfaces. Purely local, cheap, side-effect free. */
export function detectNetwork(env = process.env, interfaces = networkInterfaces()) {
  const reasons = [];
  const adapters = [];
  let proxy = false;
  for (const key of PROXY_KEYS) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '' && !/^direct:\/\//iu.test(value.trim())) {
      proxy = true;
      reasons.push('proxy env: ' + key);
      break;
    }
  }
  let external = proxy;
  for (const [name, addresses] of Object.entries(interfaces ?? {})) {
    for (const address of addresses ?? []) {
      const family = String(address?.family ?? '');
      const ip = String(address?.address ?? '');
      const virtual = VIRTUAL_ADAPTER.test(name);
      if (virtual && !/^127\./u.test(ip)) {
        adapters.push({ name, address: ip, virtual: true });
        reasons.push('virtual / tunnel adapter: ' + name);
        external = true;
      } else if (family === 'IPv4' && !PRIVATE_IPV4.test(ip) && ip !== '') {
        adapters.push({ name, address: ip, virtual: false });
        reasons.push('public IPv4 address on ' + name);
        external = true;
      }
    }
  }
  return { external, proxy, reasons, adapters };
}

let cached = null;
let cachedAt = 0;
const CACHE_MS = 30000;

/** Cached detection; force=true is used by the settings "re-detect" button. */
export function getNetwork(force = false) {
  const now = Date.now();
  if (!force && cached !== null && now - cachedAt < CACHE_MS) return cached;
  cached = detectNetwork();
  cachedAt = now;
  return cached;
}

/** Active reachability probe — debug only, never used by available(). */
export async function probeExternal(fetchImpl = globalThis.fetch, signal) {
  if (typeof fetchImpl !== 'function') return { reachable: false, detail: 'no fetch implementation' };
  const targets = ['https://www.google.com/generate_204', 'https://www.gstatic.com/generate_204'];
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const combined = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeout].filter(Boolean))
    : timeout;
  for (const target of targets) {
    try {
      const response = await fetchImpl(target, { signal: combined, redirect: 'manual' });
      if (response?.ok === true || response?.status === 204 || response?.status === 302) {
        return { reachable: true, detail: target + ' -> ' + response.status };
      }
    } catch (error) {
      if (signal?.aborted === true) return { reachable: false, detail: 'cancelled' };
    }
  }
  return { reachable: false, detail: 'both probes failed' };
}

/** Engine precedence from config + detected environment. Exactly three ids. */
export function resolveEngineOrder(config, netInfo) {
  const auto = config?.autoNetwork !== false;
  const base = auto
    ? (netInfo?.external === true ? ORDER_EXTERNAL : ORDER_INTERNAL)
    : ORDER_INTERNAL;
  const forced = ENGINE_IDS.includes(config?.engine) ? config.engine : 'cn-bing';
  // An explicit non-default engine choice wins even while auto detection is on.
  if (forced !== 'cn-bing') return [forced, ...base.filter((id) => id !== forced)];
  return base.slice();
}
