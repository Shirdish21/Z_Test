import dns from 'node:dns/promises';
import net from 'node:net';

export interface SsrfCheckResult {
  allowed: boolean;
  normalizedUrl: string | null;
  hostname: string | null;
  reason?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number.parseInt(part, 10);
    if (num < 0 || num > 255) return null;
    result = ((result << 8) | num) >>> 0;
  }
  return result;
}

function inCidr(ip: string, base: string, prefix: number): boolean {
  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(base);
  if (ipInt === null || baseInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isBlockedIp(ip: string, allowLoopback = false): { blocked: boolean; reason?: string } {
  const normalized = ip.trim().toLowerCase();

  if (normalized.startsWith('::ffff:')) {
    const embedded = normalized.slice(7);
    if (net.isIPv4(embedded)) {
      return isBlockedIp(embedded, allowLoopback);
    }
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    if (allowLoopback && inCidr(normalized, '127.0.0.0', 8)) {
      return { blocked: false };
    }
    const ranges: Array<[string, number, string]> = [
      ['0.0.0.0', 8, 'Unspecified address (0.0.0.0/8) is blocked'],
      ['10.0.0.0', 8, 'Private network (10.0.0.0/8) is blocked'],
      ['100.64.0.0', 10, 'Carrier-grade NAT (100.64.0.0/10) is blocked'],
      ['127.0.0.0', 8, 'Loopback address (127.0.0.0/8) is blocked'],
      ['169.254.0.0', 16, 'Link-local / cloud metadata (169.254.0.0/16) is blocked'],
      ['172.16.0.0', 12, 'Private network (172.16.0.0/12) is blocked'],
      ['192.0.0.0', 24, 'Reserved protocol address (192.0.0.0/24) is blocked'],
      ['192.168.0.0', 16, 'Private network (192.168.0.0/16) is blocked'],
      ['198.18.0.0', 15, 'Benchmark reserved range (198.18.0.0/15) is blocked'],
      ['224.0.0.0', 4, 'Multicast address range is blocked'],
      ['240.0.0.0', 4, 'Reserved address range is blocked'],
    ];
    for (const [base, prefix, reason] of ranges) {
      if (inCidr(normalized, base, prefix)) {
        return { blocked: true, reason };
      }
    }
    return { blocked: false };
  }

  if (version === 6) {
    if (allowLoopback && normalized === '::1') {
      return { blocked: false };
    }
    if (normalized === '::' || normalized === '::1') {
      return { blocked: true, reason: 'IPv6 loopback/unspecified address is blocked' };
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return { blocked: true, reason: 'IPv6 unique local private address is blocked' };
    }
    if (/^fe[89ab]/.test(normalized)) {
      return { blocked: true, reason: 'IPv6 link-local address is blocked' };
    }
    if (normalized.startsWith('ff')) {
      return { blocked: true, reason: 'IPv6 multicast address is blocked' };
    }
  }

  return { blocked: false };
}

export async function validateUrlForWorkerFetch(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {}
): Promise<SsrfCheckResult> {
  const allowLocalhost = Boolean(options.allowLocalhost);
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, normalizedUrl: null, hostname: null, reason: 'Malformed URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: `Unsupported scheme "${parsed.protocol}". Only http/https are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: 'Embedded credentials in URLs are blocked.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopbackHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';

  if (!(allowLocalhost && isLoopbackHost)) {
    if (
      BLOCKED_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return {
        allowed: false,
        normalizedUrl: null,
        hostname: host,
        reason: 'Local, internal, and cloud metadata hostnames are blocked.',
      };
    }
  }

  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^0[0-7]+(\.0?[0-7]+){0,3}$/.test(host)) {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: host,
      reason: 'Numeric or obfuscated IP literals are blocked.',
    };
  }

  if (net.isIP(host)) {
    const check = isBlockedIp(host, allowLocalhost);
    if (check.blocked) {
      return { allowed: false, normalizedUrl: null, hostname: host, reason: check.reason };
    }
    return { allowed: true, normalizedUrl: parsed.toString(), hostname: host };
  }

  if (allowLocalhost && host === 'localhost') {
    return { allowed: true, normalizedUrl: parsed.toString(), hostname: host };
  }

  // Re-verify DNS resolution to mitigate DNS rebinding attacks
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    for (const rec of records) {
      const check = isBlockedIp(rec.address, allowLocalhost);
      if (check.blocked) {
        return {
          allowed: false,
          normalizedUrl: null,
          hostname: host,
          reason: `DNS resolved to blocked address (${check.reason}).`,
        };
      }
    }
    return { allowed: true, normalizedUrl: parsed.toString(), hostname: host };
  } catch {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: host,
      reason: `Hostname "${host}" could not be resolved.`,
    };
  }
}

export function normalizeUrlForDedupe(rawUrl: string): string {
  const u = new URL(rawUrl);
  u.hash = '';
  // Remove trailing slash except root
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.slice(0, -1);
  }
  // Sort query params deterministically for deduplication
  u.searchParams.sort();
  return u.toString();
}

export function isSameScopeOrigin(
  candidateUrl: string,
  baseUrl: string,
  includeSubdomains: boolean
): boolean {
  try {
    const candidate = new URL(candidateUrl);
    const base = new URL(baseUrl);
    if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') return false;
    if (candidate.origin === base.origin) return true;
    if (!includeSubdomains) return false;
    const baseHost = base.hostname.toLowerCase();
    const candHost = candidate.hostname.toLowerCase();
    return candHost.endsWith(`.${baseHost}`) && candidate.protocol === base.protocol;
  } catch {
    return false;
  }
}

export function matchesPathRules(
  pathname: string,
  allowedPaths: string[],
  excludedPaths: string[]
): { allowed: boolean; reason?: string } {
  for (const excl of excludedPaths) {
    if (pathname === excl || pathname.startsWith(excl.endsWith('/') ? excl : `${excl}/`)) {
      return { allowed: false, reason: `Matches excluded path "${excl}"` };
    }
  }
  if (allowedPaths.length === 0) {
    return { allowed: true };
  }
  for (const allow of allowedPaths) {
    if (pathname === allow || pathname.startsWith(allow.endsWith('/') ? allow : `${allow}/`)) {
      return { allowed: true };
    }
  }
  return { allowed: false, reason: 'Outside configured allowed paths' };
}
