import crypto from 'node:crypto';
import { workerConfig } from './config.ts';
import { BrowserLaunchError, runDiscoveryJob } from './discoveryEngine.ts';
import { runExecutionJob } from './executionEngine.ts';
import type { WorkerDiscoveryInput, WorkerRunInput } from './schemas.ts';
import type { DiscoveryJob, ExecutionRunJob } from './types.ts';

interface QueuedTask {
  id: string;
  timeoutMs: number;
  controller: AbortController;
  execute: (signal: AbortSignal) => Promise<void>;
  onCancel: () => void;
}

const MAX_RETAINED_JOBS = 50;

class WorkerJobManager {
  private discoveryJobs = new Map<string, DiscoveryJob>();
  private runJobs = new Map<string, ExecutionRunJob>();
  private controllers = new Map<string, AbortController>();
  private queue: QueuedTask[] = [];
  private activeCount = 0;

  activeJobs(): number {
    return this.activeCount;
  }

  queuedJobs(): number {
    return this.queue.length;
  }

  enqueueDiscovery(input: WorkerDiscoveryInput): DiscoveryJob {
    const jobId = input.jobId ?? `disc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const job: DiscoveryJob = {
      jobId,
      ownerId: input.ownerId,
      projectId: input.projectId,
      targetUrl: input.targetUrl,
      status: 'queued',
      browser: input.browser,
      viewport: input.viewport,
      maxPages: input.maxPages,
      maxDepth: input.maxDepth,
      pagesVisited: 0,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      durationMs: 0,
      errorMessage: null,
      pages: [],
      findings: [],
      skippedUrls: [],
    };

    this.pruneMap(this.discoveryJobs);
    this.discoveryJobs.set(jobId, job);

    const controller = new AbortController();
    this.controllers.set(jobId, controller);

    this.enqueueTask({
      id: jobId,
      timeoutMs: input.timeoutMs ?? workerConfig.defaultJobTimeoutMs,
      controller,
      execute: async (signal) => {
        // Retry ONLY transient browser launch failure once; never retry crawl findings
        try {
          await runDiscoveryJob(job, input, signal);
        } catch (err) {
          if (err instanceof BrowserLaunchError && !signal.aborted) {
            await runDiscoveryJob(job, input, signal);
          } else {
            job.status = signal.aborted ? 'cancelled' : 'failed';
            job.errorMessage = err instanceof Error ? err.message : 'Discovery worker failure.';
            job.completedAt = new Date().toISOString();
          }
        }
      },
      onCancel: () => {
        job.status = 'cancelled';
        job.errorMessage = 'Discovery job cancelled before execution started.';
        job.completedAt = new Date().toISOString();
      },
    });

    return job;
  }

  enqueueRun(input: WorkerRunInput): ExecutionRunJob {
    const runId = input.runId ?? `run_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const job: ExecutionRunJob = {
      runId,
      ownerId: input.ownerId,
      projectId: input.projectId,
      suiteId: input.suiteId ?? null,
      name: input.name,
      baseUrl: input.baseUrl,
      status: 'queued',
      browser: input.browser,
      viewport: input.viewport,
      totalCases: input.testCases.length,
      passedCount: 0,
      failedCount: 0,
      blockedCount: 0,
      skippedCount: 0,
      durationMs: 0,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      results: [],
    };

    this.pruneMap(this.runJobs);
    this.runJobs.set(runId, job);

    const controller = new AbortController();
    this.controllers.set(runId, controller);

    this.enqueueTask({
      id: runId,
      timeoutMs: input.timeoutMs ?? workerConfig.defaultJobTimeoutMs,
      controller,
      execute: async (signal) => {
        // Retry ONLY transient browser launch failure once; never retry assertion failures
        try {
          await runExecutionJob(job, input, signal);
        } catch (err) {
          if (err instanceof BrowserLaunchError && !signal.aborted) {
            await runExecutionJob(job, input, signal);
          } else {
            job.status = signal.aborted ? 'cancelled' : 'failed';
            job.errorMessage = err instanceof Error ? err.message : 'Execution worker failure.';
            job.completedAt = new Date().toISOString();
          }
        }
      },
      onCancel: () => {
        job.status = 'cancelled';
        job.errorMessage = 'Execution run cancelled before starting.';
        job.completedAt = new Date().toISOString();
      },
    });

    return job;
  }

  getDiscoveryOwned(jobId: string, ownerId: string): DiscoveryJob | null {
    const job = this.discoveryJobs.get(jobId);
    if (!job || job.ownerId !== ownerId) return null;
    return job;
  }

  listDiscoveryOwned(ownerId: string, projectId?: string): DiscoveryJob[] {
    return Array.from(this.discoveryJobs.values())
      .filter((j) => j.ownerId === ownerId && (!projectId || j.projectId === projectId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getRunOwned(runId: string, ownerId: string): ExecutionRunJob | null {
    const job = this.runJobs.get(runId);
    if (!job || job.ownerId !== ownerId) return null;
    return job;
  }

  listRunsOwned(ownerId: string, projectId?: string): ExecutionRunJob[] {
    return Array.from(this.runJobs.values())
      .filter((j) => j.ownerId === ownerId && (!projectId || j.projectId === projectId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  cancelDiscoveryOwned(jobId: string, ownerId: string): DiscoveryJob | null {
    const job = this.getDiscoveryOwned(jobId, ownerId);
    if (!job) return null;
    if (job.status === 'queued' || job.status === 'running') {
      this.cancelTask(jobId);
    }
    return job;
  }

  cancelRunOwned(runId: string, ownerId: string): ExecutionRunJob | null {
    const job = this.getRunOwned(runId, ownerId);
    if (!job) return null;
    if (job.status === 'queued' || job.status === 'running') {
      this.cancelTask(runId);
    }
    return job;
  }

  private cancelTask(id: string): void {
    const controller = this.controllers.get(id);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    const idx = this.queue.findIndex((t) => t.id === id);
    if (idx !== -1) {
      const [task] = this.queue.splice(idx, 1);
      task.onCancel();
      this.controllers.delete(id);
    }
  }

  private enqueueTask(task: QueuedTask): void {
    this.queue.push(task);
    this.drain();
  }

  private drain(): void {
    while (this.activeCount < workerConfig.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeCount += 1;
      const timer = setTimeout(() => {
        if (!task.controller.signal.aborted) {
          task.controller.abort();
        }
      }, task.timeoutMs);

      task
        .execute(task.controller.signal)
        .catch(() => {
          // Errors already recorded on job object inside execute wrapper
        })
        .finally(() => {
          clearTimeout(timer);
          this.controllers.delete(task.id);
          this.activeCount -= 1;
          this.drain();
        });
    }
  }

  private pruneMap<T extends { status: string }>(map: Map<string, T>): void {
    if (map.size < MAX_RETAINED_JOBS) return;
    for (const [key, val] of map.entries()) {
      if (val.status !== 'queued' && val.status !== 'running') {
        map.delete(key);
        if (map.size < MAX_RETAINED_JOBS) break;
      }
    }
  }
}

export const jobManager = new WorkerJobManager();
