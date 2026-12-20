import { z } from 'zod';

/**
 * Shared validation constants synchronized verbatim with firebase-blueprint.json
 * and firestore.rules.
 */
export const LIMITS = {
  ID_MAX: 128,
  NAME_MIN: 2,
  NAME_MAX: 120,
  DISPLAY_NAME_MAX: 100,
  ORG_MAX: 120,
  EMAIL_MAX: 254,
  DESCRIPTION_MAX: 2000,
  URL_MAX: 2048,
  ENV_NAME_MAX: 60,
  NOTES_MAX: 1000,
  PRECONDITIONS_MAX: 2000,
  EXPECTED_RESULTS_MAX: 3000,
  STEP_ACTION_MAX: 500,
  STEP_EXPECTED_MAX: 500,
  STEP_SELECTOR_MAX: 300,
  STEPS_MAX: 50,
  PATH_ENTRY_MAX: 200,
  PATHS_LIST_MAX: 30,
  MAX_PAGES_MIN: 1,
  MAX_PAGES_MAX: 500,
  MAX_DEPTH_MIN: 0,
  MAX_DEPTH_MAX: 10,
  DEFECT_TITLE_MAX: 160,
  DEFECT_STEPS_MAX: 3000,
  AUDIT_SUMMARY_MAX: 300,
} as const;

export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const URL_PATH_REGEX = /^\/[^\s]*$/;

export const ENVIRONMENT_TYPES = ['development', 'staging', 'production'] as const;
export const BROWSER_TYPES = ['chromium', 'firefox', 'webkit'] as const;
export const VIEWPORT_PRESETS = ['desktop', 'tablet', 'mobile'] as const;
export const TEST_CATEGORIES = [
  'Functional',
  'UI',
  'API',
  'Accessibility',
  'Performance',
  'Security',
  'Regression',
  'Compatibility',
] as const;
export const TEST_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const DEFECT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const DEFECT_STATUSES = ['open', 'triaged', 'in_progress', 'resolved', 'closed'] as const;
export const AUTH_MODES = ['none', 'basic_ref', 'session_ref', 'oauth_ref'] as const;
export const STEP_ACTION_TYPES = [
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
] as const;
export const LOCATOR_STRATEGIES = [
  'auto',
  'role',
  'label',
  'placeholder',
  'text',
  'test_id',
  'css',
] as const;

/**
 * Validates HTTP/HTTPS URLs strictly (rejects javascript:, data:, file:, ftp:, credentials in URL).
 */
export function isValidHttpUrl(value: string): boolean {
  if (!value || value.length > LIMITS.URL_MAX) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (!parsed.hostname || parsed.hostname.length < 1) {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const httpUrlSchema = z
  .string()
  .trim()
  .min(1, 'URL is required')
  .max(LIMITS.URL_MAX, `URL must be ${LIMITS.URL_MAX} characters or fewer`)
  .refine(isValidHttpUrl, {
    message: 'Enter a valid http:// or https:// URL without embedded credentials',
  });

export const entityIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.ID_MAX)
  .regex(ID_REGEX, 'ID may contain only letters, numbers, underscores, and hyphens');

export const projectInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(LIMITS.NAME_MIN, `Project name must be at least ${LIMITS.NAME_MIN} characters`)
    .max(LIMITS.NAME_MAX, `Project name must be ${LIMITS.NAME_MAX} characters or fewer`),
  description: z
    .string()
    .trim()
    .max(LIMITS.DESCRIPTION_MAX, `Description must be ${LIMITS.DESCRIPTION_MAX} characters or fewer`)
    .default(''),
  baseUrl: httpUrlSchema,
  environmentName: z
    .string()
    .trim()
    .min(1, 'Environment name is required')
    .max(LIMITS.ENV_NAME_MAX, `Environment name must be ${LIMITS.ENV_NAME_MAX} characters or fewer`),
  environmentType: z.enum(ENVIRONMENT_TYPES),
  defaultBrowser: z.enum(BROWSER_TYPES),
  defaultViewport: z.enum(VIEWPORT_PRESETS),
});

export const environmentInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Environment name is required')
    .max(LIMITS.ENV_NAME_MAX, `Environment name must be ${LIMITS.ENV_NAME_MAX} characters or fewer`),
  type: z.enum(ENVIRONMENT_TYPES),
  baseUrl: httpUrlSchema,
  isDefault: z.boolean().default(false),
  notes: z.string().trim().max(LIMITS.NOTES_MAX).default(''),
});

const pathPatternSchema = z
  .string()
  .trim()
  .min(1, 'Path cannot be empty')
  .max(LIMITS.PATH_ENTRY_MAX, `Each path must be ${LIMITS.PATH_ENTRY_MAX} characters or fewer`)
  .regex(URL_PATH_REGEX, 'Paths must start with / and contain no whitespace');

export const discoveryConfigInputSchema = z.object({
  projectId: entityIdSchema,
  targetUrl: httpUrlSchema,
  maxPages: z.coerce
    .number()
    .int('Maximum page count must be a whole number')
    .min(LIMITS.MAX_PAGES_MIN, `Must be at least ${LIMITS.MAX_PAGES_MIN}`)
    .max(LIMITS.MAX_PAGES_MAX, `Cannot exceed ${LIMITS.MAX_PAGES_MAX}`),
  maxDepth: z.coerce
    .number()
    .int('Maximum crawl depth must be a whole number')
    .min(LIMITS.MAX_DEPTH_MIN, `Must be at least ${LIMITS.MAX_DEPTH_MIN}`)
    .max(LIMITS.MAX_DEPTH_MAX, `Cannot exceed ${LIMITS.MAX_DEPTH_MAX}`),
  allowedPaths: z
    .array(pathPatternSchema)
    .max(LIMITS.PATHS_LIST_MAX, `Maximum ${LIMITS.PATHS_LIST_MAX} allowed paths`)
    .default([]),
  excludedPaths: z
    .array(pathPatternSchema)
    .max(LIMITS.PATHS_LIST_MAX, `Maximum ${LIMITS.PATHS_LIST_MAX} excluded paths`)
    .default([]),
  followInternalLinks: z.boolean().default(true),
  includeSubdomains: z.boolean().default(false),
  requiresAuthentication: z.boolean().default(false),
  authMode: z.enum(AUTH_MODES).default('none'),
  browser: z.enum(BROWSER_TYPES).default('chromium'),
  viewport: z.enum(VIEWPORT_PRESETS).default('desktop'),
});

export const testSuiteInputSchema = z.object({
  projectId: entityIdSchema,
  name: z
    .string()
    .trim()
    .min(LIMITS.NAME_MIN, `Suite name must be at least ${LIMITS.NAME_MIN} characters`)
    .max(LIMITS.NAME_MAX, `Suite name must be ${LIMITS.NAME_MAX} characters or fewer`),
  description: z.string().trim().max(LIMITS.DESCRIPTION_MAX).default(''),
});

export const testStepSchema = z.object({
  order: z.number().int().min(1).max(LIMITS.STEPS_MAX),
  action: z
    .string()
    .trim()
    .min(1, 'Step action is required')
    .max(LIMITS.STEP_ACTION_MAX, `Step action must be ${LIMITS.STEP_ACTION_MAX} characters or fewer`),
  expectedResult: z
    .string()
    .trim()
    .min(1, 'Step expected result is required')
    .max(LIMITS.STEP_EXPECTED_MAX, `Expected result must be ${LIMITS.STEP_EXPECTED_MAX} characters or fewer`),
  selectorHint: z
    .string()
    .trim()
    .max(LIMITS.STEP_SELECTOR_MAX)
    .optional()
    .default(''),
  actionType: z.enum(STEP_ACTION_TYPES).optional(),
  locatorStrategy: z.enum(LOCATOR_STRATEGIES).optional(),
  value: z.string().max(1000).optional(),
});

export const testCaseInputSchema = z.object({
  projectId: entityIdSchema,
  suiteId: entityIdSchema,
  name: z
    .string()
    .trim()
    .min(LIMITS.NAME_MIN, `Test case name must be at least ${LIMITS.NAME_MIN} characters`)
    .max(LIMITS.NAME_MAX, `Test case name must be ${LIMITS.NAME_MAX} characters or fewer`),
  description: z.string().trim().max(LIMITS.DESCRIPTION_MAX).default(''),
  category: z.enum(TEST_CATEGORIES),
  priority: z.enum(TEST_PRIORITIES),
  preconditions: z.string().trim().max(LIMITS.PRECONDITIONS_MAX).default(''),
  steps: z
    .array(testStepSchema)
    .min(1, 'Add at least one test step')
    .max(LIMITS.STEPS_MAX, `Maximum ${LIMITS.STEPS_MAX} steps per test case`),
  expectedResults: z
    .string()
    .trim()
    .min(1, 'Overall expected result is required')
    .max(LIMITS.EXPECTED_RESULTS_MAX, `Expected results must be ${LIMITS.EXPECTED_RESULTS_MAX} characters or fewer`),
});

export const defectInputSchema = z.object({
  projectId: entityIdSchema,
  testCaseId: entityIdSchema.nullable().default(null),
  testRunId: entityIdSchema.nullable().default(null),
  title: z
    .string()
    .trim()
    .min(LIMITS.NAME_MIN, `Title must be at least ${LIMITS.NAME_MIN} characters`)
    .max(LIMITS.DEFECT_TITLE_MAX, `Title must be ${LIMITS.DEFECT_TITLE_MAX} characters or fewer`),
  description: z.string().trim().max(LIMITS.DESCRIPTION_MAX).default(''),
  severity: z.enum(DEFECT_SEVERITIES),
  status: z.enum(DEFECT_STATUSES).default('open'),
  category: z.enum(TEST_CATEGORIES),
  stepsToReproduce: z.string().trim().max(LIMITS.DEFECT_STEPS_MAX).default(''),
});

export const userProfileUpdateSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name is required')
    .max(LIMITS.DISPLAY_NAME_MAX, `Display name must be ${LIMITS.DISPLAY_NAME_MAX} characters or fewer`),
  organization: z
    .string()
    .trim()
    .max(LIMITS.ORG_MAX, `Organization must be ${LIMITS.ORG_MAX} characters or fewer`)
    .default(''),
});

export const urlValidationRequestSchema = z.object({
  url: httpUrlSchema,
});

export const startDiscoveryRequestSchema = discoveryConfigInputSchema.extend({
  authorizationConfirmed: z.literal(true, {
    message: 'Confirm you are authorized to run automated discovery against this target.',
  }),
  runBasicChecks: z.boolean().default(true),
  timeoutMs: z.number().int().min(10_000).max(300_000).default(120_000),
});

export const startExecutionRequestSchema = z.object({
  projectId: entityIdSchema,
  suiteId: entityIdSchema.nullable().default(null),
  name: z.string().trim().min(2).max(LIMITS.NAME_MAX),
  baseUrl: httpUrlSchema,
  browser: z.enum(BROWSER_TYPES).default('chromium'),
  viewport: z.enum(VIEWPORT_PRESETS).default('desktop'),
  authorizationConfirmed: z.literal(true, {
    message: 'Confirm you are authorized to execute automated tests against this target.',
  }),
  timeoutMs: z.number().int().min(10_000).max(300_000).default(120_000),
  testCases: z
    .array(
      z.object({
        id: entityIdSchema,
        name: z.string().trim().min(1).max(LIMITS.NAME_MAX),
        steps: z.array(testStepSchema).min(1).max(LIMITS.STEPS_MAX),
      })
    )
    .min(1, 'Select at least one test case to execute.')
    .max(50, 'Maximum 50 test cases per execution batch.'),
});

export type ProjectInput = z.infer<typeof projectInputSchema>;
export type EnvironmentInput = z.infer<typeof environmentInputSchema>;
export type DiscoveryConfigInput = z.infer<typeof discoveryConfigInputSchema>;
export type TestSuiteInput = z.infer<typeof testSuiteInputSchema>;
export type TestCaseInput = z.infer<typeof testCaseInputSchema>;
export type DefectInput = z.infer<typeof defectInputSchema>;
export type UserProfileUpdateInput = z.infer<typeof userProfileUpdateSchema>;
export type StartDiscoveryRequest = z.infer<typeof startDiscoveryRequestSchema>;
export type StartExecutionRequest = z.infer<typeof startExecutionRequestSchema>;
