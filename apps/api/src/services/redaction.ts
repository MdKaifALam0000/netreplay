const sensitiveKey = /^(?:.*(?:authorization|cookie|password|passwd|secret|token|credential|apikey|authkey|privatekey|accesskey|databaseurl|connectionstring)|auth|key|signature|pwd)$/i;
const mask = '[REDACTED]';

export function redactText(value: string): string {
  return value
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;"']+/gi, mask)
    .replace(/([a-z][\w+.-]*:\/\/)[^/\s?#]+@/gi, '$1[REDACTED]@')
    .replace(/([?&])([^?&=#\s]+)=([^&#\s]*)/g, (part, sep, key) => {
      try {
        if (!sensitiveKey.test(decodeURIComponent(key).replace(/\W|_/g, ''))) return part;
      } catch { /* Mask malformed query keys. */ }
      return sep + key + '=' + mask;
    })
    .replace(/(\b(?:authorization|cookie|password|passwd|pwd|[\w.-]*(?:token|secret|api[_-]?key|credential|connectionstring|databaseurl))["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&"']+)/gi, '$1[REDACTED]');
}

// Copy on output. Never mutate persisted snapshots used to replay experiments.
export function redact<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map(redact) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key, sensitiveKey.test(key.replace(/[\W_]/g, '')) ? mask : redact(entry),
    ])) as T;
  }
  return value;
}
