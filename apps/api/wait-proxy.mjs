// Toxiproxy's image has no shell or HTTP probe binary.
import { setTimeout as wait } from 'node:timers/promises';
for (let attempt = 1; attempt <= 30; attempt++) {
  try {
    const result = await fetch('http://toxiproxy:8474/version', { signal: AbortSignal.timeout(1000) });
    if (result.ok) break;
  } catch { /* Docker DNS or the listener may still be starting. */ }
  if (attempt === 30) throw new Error('Toxiproxy did not start. Check docker compose logs toxiproxy.');
  await wait(1000);
}
