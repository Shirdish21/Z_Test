import fs from 'node:fs';

const PREINSTALLED_CANDIDATES = [
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chromium-headless-shell/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];

export function detectChromiumExecutable(): string | undefined {
  const configured = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (configured && fs.existsSync(configured)) {
    return configured;
  }
  for (const candidate of PREINSTALLED_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export const workerConfig = {
  port: Number.parseInt(process.env.PORT ?? '4001', 10) || 4001,
  secret: process.env.PLAYWRIGHT_WORKER_SECRET?.trim() ?? '',
  maxConcurrency: Math.max(1, Math.min(8, Number.parseInt(process.env.MAX_CONCURRENCY ?? '2', 10) || 2)),
  defaultJobTimeoutMs: Math.max(
    10_000,
    Math.min(300_000, Number.parseInt(process.env.DEFAULT_JOB_TIMEOUT_MS ?? '120000', 10) || 120_000)
  ),
  maxArtifactBytes: 5 * 1024 * 1024, // 5 MB per screenshot
  maxArtifactsInMemory: 150,
  allowLocalhostTargets: process.env.ALLOW_LOCALHOST_TARGETS === 'true',
  executablePath: detectChromiumExecutable(),
};
