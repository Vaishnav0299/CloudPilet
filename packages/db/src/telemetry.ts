import { mkdir, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export function monitoringEnabled() {
  return (
    process.env.MONITORING_ENABLED === 'true' ||
    (process.env.TEST_MONITORING === 'true' && !!process.env.CLOUDPILOT_E2E_ID)
  );
}
export type Service = 'inventory' | 'operations' | 'billing' | 'monitoring' | 'api';

// One fixed snapshot per local process type. Only the optional private bridge can scrape them.
export function startMetrics(service: Service, snapshot: () => Promise<Record<string, number>>) {
  if (!monitoringEnabled()) return () => {};
  const root = fileURLToPath(new URL('../../../build/monitoring/', import.meta.url));
  const path = join(root, service + '.json');
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const fields = await snapshot();
      const cpu = process.cpuUsage();
      const data = {
        ...fields,
        process_cpu_seconds_total: (cpu.user + cpu.system) / 1e6,
        process_resident_memory_bytes: process.memoryUsage().rss,
      };
      await mkdir(root, { recursive: true });
      const tmp = path + '.' + process.pid + '.tmp';
      await writeFile(tmp, JSON.stringify(data), { mode: 0o644 });
      await rename(tmp, path);
    } catch {
      console.warn('Monitoring snapshot unavailable');
    } finally {
      busy = false;
    }
  }
  void tick();
  const timer = setInterval(() => void tick(), 10000);
  timer.unref();
  return () => clearInterval(timer);
}
