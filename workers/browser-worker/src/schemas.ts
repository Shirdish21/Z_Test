import { z } from 'zod';

const idSchema = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
const httpUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(2048)
  .refine((val) => {
    try {
      const u = new URL(val);
      return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'Must be a valid http:// or https:// URL without embedded credentials');

export const stepActionEnum = z.enum([
  'navigate',
  'click',
  'fill',
  'clear',
  'select',
  'check',
  'uncheck',
  'submit',
  'wait_for',
  'screenshot',
  'assert_visible',
  'assert_text',
  'assert_url',
  'assert_count',
  'assert_enabled',
  'assert_disabled',
]);

export const locatorStrategyEnum = z.enum([
  'auto',
  'role',
  'label',
  'placeholder',
  'text',
  'test_id',
  'css',
]);

export const workerDiscoverySchema = z.object({
  jobId: idSchema.optional(),
  ownerId: idSchema,
  projectId: idSchema,
  targetUrl: httpUrlSchema,
  maxPages: z.number().int().min(1).max(100).default(20),
  maxDepth: z.number().int().min(0).max(6).default(3),
  allowedPaths: z.array(z.string().trim().min(1).max(200).regex(/^\/[^\s]*$/)).max(30).default([]),
  excludedPaths: z.array(z.string().trim().min(1).max(200).regex(/^\/[^\s]*$/)).max(30).default([]),
  followInternalLinks: z.boolean().default(true),
  includeSubdomains: z.boolean().default(false),
  browser: z.enum(['chromium', 'firefox', 'webkit']).default('chromium'),
  viewport: z.enum(['desktop', 'tablet', 'mobile']).default('desktop'),
  runBasicChecks: z.boolean().default(true),
  authorizationConfirmed: z.literal(true),
  timeoutMs: z.number().int().min(5_000).max(300_000).default(120_000),
});

export const workerStepSchema = z.object({
  order: z.number().int().min(1).max(50),
  action: z.string().trim().min(1).max(500),
  expectedResult: z.string().trim().min(1).max(500),
  selectorHint: z.string().trim().max(300).default(''),
  actionType: stepActionEnum.optional(),
  locatorStrategy: locatorStrategyEnum.optional(),
  value: z.string().max(1000).optional(),
});

export const workerRunSchema = z.object({
  runId: idSchema.optional(),
  ownerId: idSchema,
  projectId: idSchema,
  suiteId: idSchema.nullable().default(null),
  name: z.string().trim().min(1).max(120),
  baseUrl: httpUrlSchema,
  browser: z.enum(['chromium', 'firefox', 'webkit']).default('chromium'),
  viewport: z.enum(['desktop', 'tablet', 'mobile']).default('desktop'),
  authorizationConfirmed: z.literal(true),
  timeoutMs: z.number().int().min(5_000).max(300_000).default(120_000),
  testCases: z
    .array(
      z.object({
        id: idSchema,
        name: z.string().trim().min(1).max(120),
        steps: z.array(workerStepSchema).min(1).max(50),
      })
    )
    .min(1)
    .max(50),
});

export type WorkerDiscoveryInput = z.infer<typeof workerDiscoverySchema>;
export type WorkerRunInput = z.infer<typeof workerRunSchema>;
export type WorkerStepInput = z.infer<typeof workerStepSchema>;
