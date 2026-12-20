import dns from 'node:dns/promises';
import net from 'node:net';

export interface SsrfValidationResult {
  allowed: boolean;
  normalizedUrl: string | null;
  hostname: string | null;
  reason?: string;
  resolvedAddresses?: string[];
  dnsStatus?: 'verified' | 'skipped' | 'unresolved';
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

function isInIpv4Cidr(ip: string, cidrBase: string, prefixLen: number): boolean {
  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(cidrBase);
  if (ipInt === null || baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isBlockedIpAddress(ip: string): { blocked: boolean; reason?: string } {
  const normalized = ip.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const embedded = normalized.slice(7);
    if (net.isIPv4(embedded)) {
      return isBlockedIpAddress(embedded);
    }
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const blockedRanges: Array<[string, number, string]> = [
      ['0.0.0.0', 8, 'Unspecified network address (0.0.0.0/8) is blocked'],
      ['10.0.0.0', 8, 'Private network address (10.0.0.0/8) is blocked'],
      ['100.64.0.0', 10, 'Carrier-grade NAT address (100.64.0.0/10) is blocked'],
      ['127.0.0.0', 8, 'Loopback address (127.0.0.0/8) is blocked'],
      ['169.254.0.0', 16, 'Link-local / cloud metadata address (169.254.0.0/16) is blocked'],
      ['172.16.0.0', 12, 'Private network address (172.16.0.0/12) is blocked'],
      ['192.0.0.0', 24, 'Reserved protocol address (192.0.0.0/24) is blocked'],
      ['192.168.0.0', 16, 'Private network address (192.168.0.0/16) is blocked'],
      ['198.18.0.0', 15, 'Benchmark reserved range (198.18.0.0/15) is blocked'],
      ['224.0.0.0', 4, 'Multicast address range is blocked'],
      ['240.0.0.0', 4, 'Reserved address range is blocked'],
    ];

    for (const [base, prefix, reason] of blockedRanges) {
      if (isInIpv4Cidr(normalized, base, prefix)) {
        return { blocked: true, reason };
      }
    }
    return { blocked: false };
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') {
      return { blocked: true, reason: 'IPv6 loopback or unspecified address is blocked' };
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return { blocked: true, reason: 'IPv6 unique local private address (fc00::/7) is blocked' };
    }
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return { blocked: true, reason: 'IPv6 link-local address (fe80::/10) is blocked' };
    }
    if (normalized.startsWith('ff')) {
      return { blocked: true, reason: 'IPv6 multicast address is blocked' };
    }
    return { blocked: false };
  }

  return { blocked: false };
}

/**
 * Synchronous syntactic SSRF check (scheme, credentials, hostname, IP literals).
 */
export function validateUrlSyntaxForSsrf(rawUrl: string): SsrfValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: 'Malformed URL',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: `Unsupported URL scheme "${parsed.protocol}". Only http:// and https:// are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: 'URLs containing embedded credentials are not permitted.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: null,
      reason: 'URL must include a valid hostname.',
    };
  }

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
      reason: 'Local, internal, and cloud metadata hostnames are blocked by security policy.',
    };
  }

  // Block integer/hex/octal encoded IPv4 obfuscation (e.g., http://2130706433 or http://0x7f000001)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^0[0-7]+(\.0?[0-7]+){0,3}$/.test(host)) {
    return {
      allowed: false,
      normalizedUrl: null,
      hostname: host,
      reason: 'Numeric or obfuscated IP literals are blocked by security policy.',
    };
  }

  if (net.isIP(host)) {
    const ipCheck = isBlockedIpAddress(host);
    if (ipCheck.blocked) {
      return {
        allowed: false,
        normalizedUrl: null,
        hostname: host,
        reason: ipCheck.reason,
      };
    }
  }

  return {
    allowed: true,
    normalizedUrl: parsed.toString(),
    hostname: host,
    dnsStatus: 'skipped',
  };
}

/**
 * Full async SSRF validation including DNS resolution against private/metadata ranges.
 */
export async function validateTargetUrlForSsrf(rawUrl: string): Promise<SsrfValidationResult> {
  const syntax = validateUrlSyntaxForSsrf(rawUrl);
  if (!syntax.allowed || !syntax.hostname) {
    return syntax;
  }

  if (net.isIP(syntax.hostname)) {
    return {
      ...syntax,
      resolvedAddresses: [syntax.hostname],
      dnsStatus: 'verified',
    };
  }

  try {
    const records = await dns.lookup(syntax.hostname, { all: true, verbatim: true });
    const addresses = records.map((r) => r.address);
    for (const addr of addresses) {
      const check = isBlockedIpAddress(addr);
      if (check.blocked) {
        return {
          allowed: false,
          normalizedUrl: null,
          hostname: syntax.hostname,
          resolvedAddresses: addresses,
          dnsStatus: 'verified',
          reason: `Hostname resolves to a blocked address (${check.reason}).`,
        };
      }
    }
    return {
      ...syntax,
      resolvedAddresses: addresses,
      dnsStatus: 'verified',
    };
  } catch {
    // Allow saving syntactic valid public hostnames in isolated environments,
    // while reporting DNS was unresolved so workers re-verify before connecting.
    return {
      ...syntax,
      dnsStatus: 'unresolved',
      resolvedAddresses: [],
    };
  }
}
