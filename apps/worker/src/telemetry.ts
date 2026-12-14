import { monitoringEnabled, startMetrics, type Service } from '@cloudpilot/db';
import type { Worker, Queue, Job } from 'bullmq';

export function observeWorker<T>(name: Exclude<Service, 'api'>, worker: Worker<T>, queue: Queue<T>) {
  if (!monitoringEnabled()) return () => {};
  let failed = 0,
    count = 0,
    seconds = 0;
  function track(job: Job<T> | undefined) {
    if (!job?.processedOn) return;
    seconds += Math.max(0, (job.finishedOn ?? Date.now()) - job.processedOn) / 1000;
    count++;
  }
  worker.on('completed', track);
  worker.on('failed', (job) => {
    failed++;
    track(job);
  });
  return startMetrics(name, async () => {
    const { waiting, delayed, active } = await queue.getJobCounts('waiting', 'delayed', 'active');
    return {
      queue_depth: waiting! + delayed! + active!,
      jobs_failed_total: failed,
      worker_up: Number(worker.isRunning() && !worker.isPaused()),
      job_duration_seconds_sum: seconds,
      job_duration_seconds_count: count,
    };
  });
}
