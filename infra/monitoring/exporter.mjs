import { createServer } from 'node:http';
import { open } from 'node:fs/promises';

const common = ['process_cpu_seconds_total', 'process_resident_memory_bytes'];
const api = [
  'api_requests_total',
  'api_request_duration_seconds_sum',
  'api_request_duration_seconds_count',
  'api_errors_total',
  'postgres_up',
  'redis_up',
  'openbao_ready',
];
const worker = [
  'queue_depth',
  'jobs_failed_total',
  'worker_up',
  'job_duration_seconds_sum',
  'job_duration_seconds_count',
];

async function snapshot(service) {
  const file = await open('/snapshots/' + service + '.json', 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4096 || Math.abs(Date.now() - stat.mtimeMs) > 45000) throw Error();
    const data = JSON.parse(await file.readFile('utf8'));
    const fields = [...common, ...(service === 'api' ? api : worker)];
    if (!fields.every((key) => Number.isFinite(data[key]) && data[key] >= 0)) throw Error();
    return fields
      .map((key) => 'cloudpilot_' + key + '{service="' + service + '"} ' + data[key] + '\n')
      .join('');
  } finally {
    await file.close();
  }
}
createServer(async (req, res) => {
  if (req.method !== 'GET' || req.url !== '/metrics') {
    res.writeHead(404).end();
    return;
  }
  const metrics = await Promise.all(
    ['api', 'inventory', 'operations', 'billing', 'monitoring'].map(async (service) => {
      try {
        return await snapshot(service);
      } catch {
        return service === 'api' ? '' : 'cloudpilot_worker_up{service="' + service + '"} 0\n';
      }
    }),
  );
  res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
  res.end(metrics.join(''));
}).listen(9200, '0.0.0.0');
