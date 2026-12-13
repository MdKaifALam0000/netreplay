/**
 * NetReplay Target Validator & Anti-SSRF Defense Module (Step 16)
 *
 * Implements strict server-side validation for experiment target destinations,
 * path sanitation, blocking of cloud metadata, private address spoofing,
 * protocol-relative URLs, userinfo injections, and redirect protections.
 */

export interface TargetValidationResult {
  valid: boolean;
  sanitizedPath?: string;
  error?: string;
}

// Blocked cloud metadata hosts and IP representations
const BLOCKED_HOST_PATTERNS = [
  /^169\.254\./,                       // Link-local / AWS / GCP / Azure metadata (169.254.169.254)
  /^100\.100\.100\.200/,               // Alibaba Cloud metadata
  /^metadata\.google\.internal/i,      // GCP metadata DNS
  /^instance-data/i,                   // AWS metadata legacy DNS
  /^0xa9\.0xfe/i,                      // Hex encoded 169.254
  /^0251\.0376/i,                      // Octal encoded 169.254
  /^2852039166$/,                      // Dword / Decimal encoded 169.254.169.254
  /^::ffff:169\.254\./i,               // IPv6-mapped IPv4 metadata
  /^::ffff:a9fe:/i,                    // IPv6-mapped IPv4 hex metadata
  /^fe80:/i,                           // IPv6 link-local
  /^fd00:ec2::254/i,                   // AWS IPv6 metadata
];

/**
 * Validates and sanitizes a relative target path for experiment probes.
 *
 * Strict Rules:
 * 1. Must be a relative path starting with a single '/'
 * 2. Must not start with '//' (protocol-relative URL bypass)
 * 3. Must not start with '/\' or contain backslashes (Windows UNC / normalization bypass)
 * 4. Must not contain '://' (explicit scheme injection: http://, https://, file://, gopher://)
 * 5. Must not contain userinfo '@' symbol (host spoofing: http://proxy/@evil.com)
 * 6. Must not contain path traversal sequences ('..', '/../', '/..')
 * 7. Must not contain ASCII control characters, null bytes (%00, \0), or CRLF (\r, \n)
 * 8. Must not exceed 200 characters in length
 *
 * @param {string} rawPath
 * @returns {TargetValidationResult}
 */
export function validateTargetPath(rawPath: string): TargetValidationResult {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return {
      valid: false,
      error: 'Target path must be a non-empty string starting with /',
    };
  }

  const trimmed = rawPath.trim();

  // Rule 8: Max length check
  if (trimmed.length > 200) {
    return {
      valid: false,
      error: `Target path exceeds maximum permitted length of 200 characters (got ${trimmed.length})`,
    };
  }

  // Rule 7: Control characters and null bytes
  // eslint-disable-next-line no-control-regex
  if (
    /[\x00-\x1F\x7F]/.test(trimmed) ||
    trimmed.includes('\0') ||
    trimmed.includes('\r') ||
    trimmed.includes('\n') ||
    trimmed.toLowerCase().includes('%00') ||
    trimmed.toLowerCase().includes('%0d') ||
    trimmed.toLowerCase().includes('%0a')
  ) {
    return {
      valid: false,
      error: 'Target path contains invalid control characters or null bytes',
    };
  }

  // Rule 4: Scheme injection or full URLs
  if (trimmed.includes('://') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return {
      valid: false,
      error: 'Target path cannot contain full URLs or schemes (e.g. http://, https://, file://). Only relative local paths are permitted.',
    };
  }

  // Rule 1: Must start with '/'
  if (!trimmed.startsWith('/')) {
    return {
      valid: false,
      error: `Target path must be a relative local path starting with a forward slash '/' (got: '${trimmed.slice(0, 30)}')`,
    };
  }

  // Rule 2 & 3: Protocol-relative URLs and backslashes
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.startsWith('\\') || trimmed.includes('\\')) {
    return {
      valid: false,
      error: 'Target path cannot use protocol-relative notation (//) or backslashes',
    };
  }

  // Rule 5: Userinfo spoofing (@)
  if (trimmed.includes('@')) {
    return {
      valid: false,
      error: "Target path cannot contain the '@' symbol",
    };
  }

  // Rule 6: Path traversal (..)
  const pathPart = trimmed.split('?')[0] || '';
  const segments = pathPart.split('/');
  if (segments.some((seg) => seg === '..') || trimmed.includes('/../') || trimmed.endsWith('/..') || trimmed === '/..') {
    return {
      valid: false,
      error: "Target path cannot contain directory traversal sequences ('..')",
    };
  }

  // Check for cloud metadata IP patterns within the path or query string
  for (const pattern of BLOCKED_HOST_PATTERNS) {
    if (pattern.test(trimmed.slice(1)) || pattern.test(pathPart.slice(1))) {
      return {
        valid: false,
        error: 'Target path contains a forbidden cloud metadata or link-local address',
      };
    }
  }

  return {
    valid: true,
    sanitizedPath: trimmed,
  };
}

/**
 * Checks whether an absolute URL or hostname destination is permitted.
 * In NetReplay's architecture, probes must only ever dispatch to the approved
 * local proxy/direct endpoints configured for the active test topology.
 *
 * @param {string} destinationUrl
 * @param {string[]} approvedBaseUrls
 * @returns {boolean}
 */
export function isApprovedDestination(destinationUrl: string, approvedBaseUrls: string[]): boolean {
  try {
    const target = new URL(destinationUrl);

    // Reject non-http/https protocols
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return false;
    }

    // Check against blocked metadata hosts
    for (const pattern of BLOCKED_HOST_PATTERNS) {
      if (pattern.test(target.hostname)) {
        return false;
      }
    }

    // Verify against approved destination bases
    return approvedBaseUrls.some((base) => {
      try {
        const approved = new URL(base);
        return (
          target.protocol === approved.protocol &&
          target.hostname.toLowerCase() === approved.hostname.toLowerCase() &&
          target.port === approved.port
        );
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}
