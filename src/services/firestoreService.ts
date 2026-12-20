import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import type {
  AuditAction,
  AuditLogRecord,
  DashboardStats,
  DefectRecord,
  DiscoveryConfig,
  ProjectEnvironment,
  ProjectRecord,
  TestCase,
  TestResult,
  TestRun,
  TestSuite,
  UserProfile,
} from '../../shared/types.ts';
import type {
  DefectInput,
  DiscoveryConfigInput,
  EnvironmentInput,
  ProjectInput,
  TestCaseInput,
  TestSuiteInput,
  UserProfileUpdateInput,
} from '../../shared/schemas.ts';
import { auth, db } from '../lib/firebase.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';

function requireDbAndUid(): { firestore: NonNullable<typeof db>; uid: string } {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const uid = auth?.currentUser?.uid;
  if (!uid) {
    throw new Error('You must be signed in to access Z-Test data.');
  }
  return { firestore: db, uid };
}

function toIso(value: unknown): string | null {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return null;
}

function generateDocId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `z_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function appendAuditLog(params: {
  action: AuditAction;
  entityType: string;
  entityId: string;
  projectId: string | null;
  summary: string;
}): Promise<void> {
  const { firestore, uid } = requireDbAndUid();
  const logId = generateDocId();
  const safeSummary = params.summary.slice(0, 300);
  try {
    await setDoc(doc(firestore, 'auditLogs', logId), {
      ownerId: uid,
      projectId: params.projectId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: safeSummary,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit write so primary user action result stays accurate
    console.warn('Failed to append audit log entry.');
  }
}

function mapUserProfile(id: string, data: DocumentData): UserProfile {
  return {
    id,
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    role: 'user',
    organization: String(data.organization ?? ''),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapProject(id: string, data: DocumentData): ProjectRecord {
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    name: String(data.name ?? ''),
    description: String(data.description ?? ''),
    baseUrl: String(data.baseUrl ?? ''),
    environmentName: String(data.environmentName ?? ''),
    environmentType: data.environmentType,
    defaultBrowser: data.defaultBrowser,
    defaultViewport: data.defaultViewport,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapEnvironment(id: string, data: DocumentData): ProjectEnvironment {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    ownerId: String(data.ownerId ?? ''),
    name: String(data.name ?? ''),
    type: data.type,
    baseUrl: String(data.baseUrl ?? ''),
    isDefault: Boolean(data.isDefault),
    notes: String(data.notes ?? ''),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapDiscoveryConfig(id: string, data: DocumentData): DiscoveryConfig {
  return {
    id,
    projectId: String(data.projectId ?? id),
    ownerId: String(data.ownerId ?? ''),
    targetUrl: String(data.targetUrl ?? ''),
    maxPages: Number(data.maxPages ?? 25),
    maxDepth: Number(data.maxDepth ?? 3),
    allowedPaths: Array.isArray(data.allowedPaths) ? data.allowedPaths.map(String) : [],
    excludedPaths: Array.isArray(data.excludedPaths) ? data.excludedPaths.map(String) : [],
    followInternalLinks: Boolean(data.followInternalLinks),
    includeSubdomains: Boolean(data.includeSubdomains),
    requiresAuthentication: Boolean(data.requiresAuthentication),
    authMode: data.authMode ?? 'none',
    browser: data.browser ?? 'chromium',
    viewport: data.viewport ?? 'desktop',
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapSuite(id: string, data: DocumentData): TestSuite {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    ownerId: String(data.ownerId ?? ''),
    name: String(data.name ?? ''),
    description: String(data.description ?? ''),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapTestCase(id: string, data: DocumentData): TestCase {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    suiteId: String(data.suiteId ?? ''),
    ownerId: String(data.ownerId ?? ''),
    name: String(data.name ?? ''),
    description: String(data.description ?? ''),
    category: data.category,
    priority: data.priority,
    preconditions: String(data.preconditions ?? ''),
    steps: Array.isArray(data.steps)
      ? data.steps.map((s: DocumentData, idx: number) => ({
          order: typeof s.order === 'number' ? s.order : idx + 1,
          action: String(s.action ?? ''),
          expectedResult: String(s.expectedResult ?? ''),
          selectorHint: typeof s.selectorHint === 'string' ? s.selectorHint : '',
        }))
      : [],
    expectedResults: String(data.expectedResults ?? ''),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapTestRun(id: string, data: DocumentData): TestRun {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    ownerId: String(data.ownerId ?? ''),
    suiteId: data.suiteId ? String(data.suiteId) : null,
    environmentId: data.environmentId ? String(data.environmentId) : null,
    name: String(data.name ?? ''),
    status: data.status,
    browser: data.browser ?? 'chromium',
    viewport: data.viewport ?? 'desktop',
    totalCases: Number(data.totalCases ?? 0),
    passedCount: Number(data.passedCount ?? 0),
    failedCount: Number(data.failedCount ?? 0),
    skippedCount: Number(data.skippedCount ?? 0),
    durationMs: Number(data.durationMs ?? 0),
    startedAt: toIso(data.startedAt),
    completedAt: toIso(data.completedAt),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapTestResult(id: string, data: DocumentData): TestResult {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    runId: String(data.runId ?? ''),
    testCaseId: String(data.testCaseId ?? ''),
    ownerId: String(data.ownerId ?? ''),
    status: data.status,
    durationMs: Number(data.durationMs ?? 0),
    errorMessage: String(data.errorMessage ?? ''),
    createdAt: toIso(data.createdAt),
  };
}

function mapDefect(id: string, data: DocumentData): DefectRecord {
  return {
    id,
    projectId: String(data.projectId ?? ''),
    testCaseId: data.testCaseId ? String(data.testCaseId) : null,
    testRunId: data.testRunId ? String(data.testRunId) : null,
    ownerId: String(data.ownerId ?? ''),
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    severity: data.severity,
    status: data.status,
    category: data.category,
    stepsToReproduce: String(data.stepsToReproduce ?? ''),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapAuditLog(id: string, data: DocumentData): AuditLogRecord {
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    projectId: data.projectId ? String(data.projectId) : null,
    action: data.action,
    entityType: String(data.entityType ?? ''),
    entityId: String(data.entityId ?? ''),
    summary: String(data.summary ?? ''),
    createdAt: toIso(data.createdAt),
  };
}

function sortByDateDesc<T extends { updatedAt?: string | null; createdAt?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.updatedAt ?? a.createdAt ?? 0).getTime();
    const tB = new Date(b.updatedAt ?? b.createdAt ?? 0).getTime();
    return tB - tA;
  });
}

export const firestoreService = {
  // ---------- User Profiles ----------
  async ensureUserProfile(user: { uid: string; email: string; displayName: string }): Promise<UserProfile> {
    if (!db) throw new Error('Firebase Firestore is not configured.');
    const path = `users/${user.uid}`;
    try {
      const ref = doc(db, 'users', user.uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        return mapUserProfile(snap.id, snap.data());
      }
      await setDoc(ref, {
        email: user.email.slice(0, 254),
        displayName: (user.displayName || user.email.split('@')[0] || 'User').slice(0, 100),
        role: 'user',
        organization: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const created = await getDoc(ref);
      return mapUserProfile(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async updateUserProfile(input: UserProfileUpdateInput): Promise<UserProfile> {
    const { firestore, uid } = requireDbAndUid();
    const path = `users/${uid}`;
    try {
      const ref = doc(firestore, 'users', uid);
      await updateDoc(ref, {
        displayName: input.displayName.trim(),
        organization: input.organization.trim(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'profile.updated',
        entityType: 'user',
        entityId: uid,
        projectId: null,
        summary: `Updated account profile (${input.displayName.trim()})`,
      });
      const snap = await getDoc(ref);
      return mapUserProfile(snap.id, snap.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  // ---------- Projects ----------
  async listProjects(): Promise<ProjectRecord[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const q = query(collection(firestore, 'projects'), where('ownerId', '==', uid), limit(100));
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapProject(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'projects');
    }
  },

  async getProject(projectId: string): Promise<ProjectRecord | null> {
    const { firestore } = requireDbAndUid();
    const path = `projects/${projectId}`;
    try {
      const snap = await getDoc(doc(firestore, 'projects', projectId));
      return snap.exists() ? mapProject(snap.id, snap.data()) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async createProject(input: ProjectInput): Promise<ProjectRecord> {
    const { firestore, uid } = requireDbAndUid();
    const projectId = generateDocId();
    const path = `projects/${projectId}`;
    try {
      await setDoc(doc(firestore, 'projects', projectId), {
        ownerId: uid,
        name: input.name,
        description: input.description,
        baseUrl: input.baseUrl,
        environmentName: input.environmentName,
        environmentType: input.environmentType,
        defaultBrowser: input.defaultBrowser,
        defaultViewport: input.defaultViewport,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Seed default environment record linked to this project
      const envId = generateDocId();
      await setDoc(doc(firestore, 'environments', envId), {
        projectId,
        ownerId: uid,
        name: input.environmentName,
        type: input.environmentType,
        baseUrl: input.baseUrl,
        isDefault: true,
        notes: 'Created automatically with project.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'project.created',
        entityType: 'project',
        entityId: projectId,
        projectId,
        summary: `Created project "${input.name}"`,
      });
      const created = await getDoc(doc(firestore, 'projects', projectId));
      return mapProject(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async updateProject(projectId: string, input: ProjectInput): Promise<ProjectRecord> {
    const { firestore } = requireDbAndUid();
    const path = `projects/${projectId}`;
    try {
      await updateDoc(doc(firestore, 'projects', projectId), {
        name: input.name,
        description: input.description,
        baseUrl: input.baseUrl,
        environmentName: input.environmentName,
        environmentType: input.environmentType,
        defaultBrowser: input.defaultBrowser,
        defaultViewport: input.defaultViewport,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'project.updated',
        entityType: 'project',
        entityId: projectId,
        projectId,
        summary: `Updated project "${input.name}"`,
      });
      const updated = await getDoc(doc(firestore, 'projects', projectId));
      return mapProject(updated.id, updated.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  /**
   * Cascade-deletes related project resources in batched chunks before removing
   * the parent project document so no orphaned records remain.
   */
  async deleteProjectCascade(projectId: string, projectName: string): Promise<void> {
    const { firestore, uid } = requireDbAndUid();
    const relatedCollections = ['environments', 'testCases', 'testSuites', 'defects'];

    try {
      const refsToDelete = [];

      for (const colName of relatedCollections) {
        const q = query(
          collection(firestore, colName),
          where('ownerId', '==', uid),
          where('projectId', '==', projectId),
          limit(200)
        );
        const snap = await getDocs(q);
        for (const d of snap.docs) {
          refsToDelete.push(d.ref);
        }
      }

      const discoveryRef = doc(firestore, 'discoveryConfigs', projectId);
      const discoverySnap = await getDoc(discoveryRef);
      if (discoverySnap.exists()) {
        refsToDelete.push(discoveryRef);
      }

      // Delete children in safe batches of <= 400
      for (let i = 0; i < refsToDelete.length; i += 400) {
        const batch = writeBatch(firestore);
        for (const ref of refsToDelete.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      await deleteDoc(doc(firestore, 'projects', projectId));

      await appendAuditLog({
        action: 'project.deleted',
        entityType: 'project',
        entityId: projectId,
        projectId: null,
        summary: `Deleted project "${projectName}" and ${refsToDelete.length} related records`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
    }
  },

  // ---------- Environments ----------
  async listEnvironments(projectId: string): Promise<ProjectEnvironment[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const q = query(
        collection(firestore, 'environments'),
        where('ownerId', '==', uid),
        where('projectId', '==', projectId),
        limit(50)
      );
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapEnvironment(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'environments');
    }
  },

  async createEnvironment(projectId: string, input: EnvironmentInput): Promise<ProjectEnvironment> {
    const { firestore, uid } = requireDbAndUid();
    const envId = generateDocId();
    try {
      await setDoc(doc(firestore, 'environments', envId), {
        projectId,
        ownerId: uid,
        name: input.name,
        type: input.type,
        baseUrl: input.baseUrl,
        isDefault: input.isDefault,
        notes: input.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'environment.created',
        entityType: 'environment',
        entityId: envId,
        projectId,
        summary: `Added environment "${input.name}" (${input.type})`,
      });
      const created = await getDoc(doc(firestore, 'environments', envId));
      return mapEnvironment(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `environments/${envId}`);
    }
  },

  async updateEnvironment(envId: string, projectId: string, input: EnvironmentInput): Promise<ProjectEnvironment> {
    const { firestore } = requireDbAndUid();
    try {
      await updateDoc(doc(firestore, 'environments', envId), {
        name: input.name,
        type: input.type,
        baseUrl: input.baseUrl,
        isDefault: input.isDefault,
        notes: input.notes,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'environment.updated',
        entityType: 'environment',
        entityId: envId,
        projectId,
        summary: `Updated environment "${input.name}"`,
      });
      const updated = await getDoc(doc(firestore, 'environments', envId));
      return mapEnvironment(updated.id, updated.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `environments/${envId}`);
    }
  },

  async deleteEnvironment(envId: string, projectId: string, envName: string): Promise<void> {
    const { firestore } = requireDbAndUid();
    try {
      await deleteDoc(doc(firestore, 'environments', envId));
      await appendAuditLog({
        action: 'environment.deleted',
        entityType: 'environment',
        entityId: envId,
        projectId,
        summary: `Removed environment "${envName}"`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `environments/${envId}`);
    }
  },

  // ---------- Discovery Config ----------
  async getDiscoveryConfig(projectId: string): Promise<DiscoveryConfig | null> {
    const { firestore } = requireDbAndUid();
    const path = `discoveryConfigs/${projectId}`;
    try {
      const snap = await getDoc(doc(firestore, 'discoveryConfigs', projectId));
      return snap.exists() ? mapDiscoveryConfig(snap.id, snap.data()) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async saveDiscoveryConfig(input: DiscoveryConfigInput): Promise<DiscoveryConfig> {
    const { firestore, uid } = requireDbAndUid();
    const path = `discoveryConfigs/${input.projectId}`;
    try {
      const ref = doc(firestore, 'discoveryConfigs', input.projectId);
      const existing = await getDoc(ref);
      if (existing.exists()) {
        await updateDoc(ref, {
          targetUrl: input.targetUrl,
          maxPages: input.maxPages,
          maxDepth: input.maxDepth,
          allowedPaths: input.allowedPaths,
          excludedPaths: input.excludedPaths,
          followInternalLinks: input.followInternalLinks,
          includeSubdomains: input.includeSubdomains,
          requiresAuthentication: input.requiresAuthentication,
          authMode: input.authMode,
          browser: input.browser,
          viewport: input.viewport,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          projectId: input.projectId,
          ownerId: uid,
          targetUrl: input.targetUrl,
          maxPages: input.maxPages,
          maxDepth: input.maxDepth,
          allowedPaths: input.allowedPaths,
          excludedPaths: input.excludedPaths,
          followInternalLinks: input.followInternalLinks,
          includeSubdomains: input.includeSubdomains,
          requiresAuthentication: input.requiresAuthentication,
          authMode: input.authMode,
          browser: input.browser,
          viewport: input.viewport,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await appendAuditLog({
        action: 'discovery.saved',
        entityType: 'discoveryConfig',
        entityId: input.projectId,
        projectId: input.projectId,
        summary: `Saved discovery configuration for ${input.targetUrl}`,
      });
      const saved = await getDoc(ref);
      return mapDiscoveryConfig(saved.id, saved.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  // ---------- Test Suites ----------
  async listTestSuites(projectId?: string): Promise<TestSuite[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const constraints = [where('ownerId', '==', uid)];
      if (projectId) constraints.push(where('projectId', '==', projectId));
      const q = query(collection(firestore, 'testSuites'), ...constraints, limit(200));
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapSuite(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'testSuites');
    }
  },

  async createTestSuite(input: TestSuiteInput): Promise<TestSuite> {
    const { firestore, uid } = requireDbAndUid();
    const suiteId = generateDocId();
    try {
      await setDoc(doc(firestore, 'testSuites', suiteId), {
        projectId: input.projectId,
        ownerId: uid,
        name: input.name,
        description: input.description,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'suite.created',
        entityType: 'testSuite',
        entityId: suiteId,
        projectId: input.projectId,
        summary: `Created test suite "${input.name}"`,
      });
      const created = await getDoc(doc(firestore, 'testSuites', suiteId));
      return mapSuite(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `testSuites/${suiteId}`);
    }
  },

  async updateTestSuite(suiteId: string, projectId: string, input: Pick<TestSuiteInput, 'name' | 'description'>): Promise<TestSuite> {
    const { firestore } = requireDbAndUid();
    try {
      await updateDoc(doc(firestore, 'testSuites', suiteId), {
        name: input.name,
        description: input.description,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'suite.updated',
        entityType: 'testSuite',
        entityId: suiteId,
        projectId,
        summary: `Updated test suite "${input.name}"`,
      });
      const updated = await getDoc(doc(firestore, 'testSuites', suiteId));
      return mapSuite(updated.id, updated.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `testSuites/${suiteId}`);
    }
  },

  async deleteTestSuiteCascade(suiteId: string, projectId: string, suiteName: string): Promise<void> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const q = query(
        collection(firestore, 'testCases'),
        where('ownerId', '==', uid),
        where('suiteId', '==', suiteId),
        limit(200)
      );
      const snap = await getDocs(q);
      const batch = writeBatch(firestore);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      batch.delete(doc(firestore, 'testSuites', suiteId));
      await batch.commit();
      await appendAuditLog({
        action: 'suite.deleted',
        entityType: 'testSuite',
        entityId: suiteId,
        projectId,
        summary: `Deleted test suite "${suiteName}" and ${snap.size} cases`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `testSuites/${suiteId}`);
    }
  },

  // ---------- Test Cases ----------
  async listTestCases(projectId?: string): Promise<TestCase[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const constraints = [where('ownerId', '==', uid)];
      if (projectId) constraints.push(where('projectId', '==', projectId));
      const q = query(collection(firestore, 'testCases'), ...constraints, limit(250));
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapTestCase(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'testCases');
    }
  },

  async createTestCase(input: TestCaseInput): Promise<TestCase> {
    const { firestore, uid } = requireDbAndUid();
    const caseId = generateDocId();
    const orderedSteps = input.steps.map((step, i) => ({
      order: i + 1,
      action: step.action,
      expectedResult: step.expectedResult,
      selectorHint: step.selectorHint ?? '',
    }));
    try {
      await setDoc(doc(firestore, 'testCases', caseId), {
        projectId: input.projectId,
        suiteId: input.suiteId,
        ownerId: uid,
        name: input.name,
        description: input.description,
        category: input.category,
        priority: input.priority,
        preconditions: input.preconditions,
        steps: orderedSteps,
        expectedResults: input.expectedResults,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'test_case.created',
        entityType: 'testCase',
        entityId: caseId,
        projectId: input.projectId,
        summary: `Created test case "${input.name}" (${input.category})`,
      });
      const created = await getDoc(doc(firestore, 'testCases', caseId));
      return mapTestCase(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `testCases/${caseId}`);
    }
  },

  async updateTestCase(caseId: string, input: TestCaseInput): Promise<TestCase> {
    const { firestore } = requireDbAndUid();
    const orderedSteps = input.steps.map((step, i) => ({
      order: i + 1,
      action: step.action,
      expectedResult: step.expectedResult,
      selectorHint: step.selectorHint ?? '',
    }));
    try {
      await updateDoc(doc(firestore, 'testCases', caseId), {
        suiteId: input.suiteId,
        name: input.name,
        description: input.description,
        category: input.category,
        priority: input.priority,
        preconditions: input.preconditions,
        steps: orderedSteps,
        expectedResults: input.expectedResults,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'test_case.updated',
        entityType: 'testCase',
        entityId: caseId,
        projectId: input.projectId,
        summary: `Updated test case "${input.name}"`,
      });
      const updated = await getDoc(doc(firestore, 'testCases', caseId));
      return mapTestCase(updated.id, updated.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `testCases/${caseId}`);
    }
  },

  async deleteTestCase(caseId: string, projectId: string, name: string): Promise<void> {
    const { firestore } = requireDbAndUid();
    try {
      await deleteDoc(doc(firestore, 'testCases', caseId));
      await appendAuditLog({
        action: 'test_case.deleted',
        entityType: 'testCase',
        entityId: caseId,
        projectId,
        summary: `Deleted test case "${name}"`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `testCases/${caseId}`);
    }
  },

  // ---------- Test Runs & Results (read-only) ----------
  async listTestRuns(projectId?: string): Promise<TestRun[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const constraints = [where('ownerId', '==', uid)];
      if (projectId) constraints.push(where('projectId', '==', projectId));
      const q = query(collection(firestore, 'testRuns'), ...constraints, limit(100));
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapTestRun(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'testRuns');
    }
  },

  async listTestResults(runId: string): Promise<TestResult[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const q = query(
        collection(firestore, 'testResults'),
        where('ownerId', '==', uid),
        where('runId', '==', runId),
        limit(200)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => mapTestResult(d.id, d.data()));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'testResults');
    }
  },

  // ---------- Defects ----------
  async listDefects(projectId?: string): Promise<DefectRecord[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const constraints = [where('ownerId', '==', uid)];
      if (projectId) constraints.push(where('projectId', '==', projectId));
      const q = query(collection(firestore, 'defects'), ...constraints, limit(200));
      const snap = await getDocs(q);
      return sortByDateDesc(snap.docs.map((d) => mapDefect(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'defects');
    }
  },

  async createDefect(input: DefectInput): Promise<DefectRecord> {
    const { firestore, uid } = requireDbAndUid();
    const defectId = generateDocId();
    try {
      await setDoc(doc(firestore, 'defects', defectId), {
        projectId: input.projectId,
        testCaseId: input.testCaseId ?? null,
        testRunId: input.testRunId ?? null,
        ownerId: uid,
        title: input.title,
        description: input.description,
        severity: input.severity,
        status: input.status,
        category: input.category,
        stepsToReproduce: input.stepsToReproduce,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'defect.created',
        entityType: 'defect',
        entityId: defectId,
        projectId: input.projectId,
        summary: `Logged ${input.severity} defect "${input.title}"`,
      });
      const created = await getDoc(doc(firestore, 'defects', defectId));
      return mapDefect(created.id, created.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `defects/${defectId}`);
    }
  },

  async updateDefect(defectId: string, input: DefectInput): Promise<DefectRecord> {
    const { firestore } = requireDbAndUid();
    try {
      await updateDoc(doc(firestore, 'defects', defectId), {
        testCaseId: input.testCaseId ?? null,
        testRunId: input.testRunId ?? null,
        title: input.title,
        description: input.description,
        severity: input.severity,
        status: input.status,
        category: input.category,
        stepsToReproduce: input.stepsToReproduce,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        action: 'defect.updated',
        entityType: 'defect',
        entityId: defectId,
        projectId: input.projectId,
        summary: `Updated defect "${input.title}" (${input.status})`,
      });
      const updated = await getDoc(doc(firestore, 'defects', defectId));
      return mapDefect(updated.id, updated.data() ?? {});
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `defects/${defectId}`);
    }
  },

  async deleteDefect(defectId: string, projectId: string, title: string): Promise<void> {
    const { firestore } = requireDbAndUid();
    try {
      await deleteDoc(doc(firestore, 'defects', defectId));
      await appendAuditLog({
        action: 'defect.deleted',
        entityType: 'defect',
        entityId: defectId,
        projectId,
        summary: `Deleted defect "${title}"`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `defects/${defectId}`);
    }
  },

  // ---------- Audit Logs ----------
  async listAuditLogs(): Promise<AuditLogRecord[]> {
    const { firestore, uid } = requireDbAndUid();
    try {
      const q = query(
        collection(firestore, 'auditLogs'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => mapAuditLog(d.id, d.data()));
    } catch {
      // Fallback query without composite index requirement if index is not yet created
      try {
        const fallback = query(collection(firestore, 'auditLogs'), where('ownerId', '==', uid), limit(50));
        const snap = await getDocs(fallback);
        return sortByDateDesc(snap.docs.map((d) => mapAuditLog(d.id, d.data())));
      } catch (innerError) {
        handleFirestoreError(innerError, OperationType.LIST, 'auditLogs');
      }
    }
  },

  // ---------- Real Dashboard Aggregation ----------
  async getDashboardStats(): Promise<DashboardStats> {
    const [projects, suites, cases, runs, defects] = await Promise.all([
      this.listProjects(),
      this.listTestSuites(),
      this.listTestCases(),
      this.listTestRuns(),
      this.listDefects(),
    ]);

    const completedRuns = runs.filter((r) => r.status === 'completed');
    const passedResults = completedRuns.reduce((sum, r) => sum + r.passedCount, 0);
    const failedResults = completedRuns.reduce((sum, r) => sum + r.failedCount, 0);
    const totalDecisive = passedResults + failedResults;

    // Never return 100% pass rate when no completed decisive results exist
    const passRate = totalDecisive > 0 ? Math.round((passedResults / totalDecisive) * 1000) / 10 : null;

    const openDefects = defects.filter((d) => d.status !== 'resolved' && d.status !== 'closed').length;
    const criticalDefects = defects.filter(
      (d) => d.severity === 'critical' && d.status !== 'resolved' && d.status !== 'closed'
    ).length;

    // Aggregate execution trends strictly from real completed runs
    const trendMap = new Map<string, { passed: number; failed: number; skipped: number }>();
    for (const run of completedRuns) {
      const dateStr = (run.completedAt ?? run.createdAt ?? '').slice(0, 10);
      if (!dateStr) continue;
      const existing = trendMap.get(dateStr) ?? { passed: 0, failed: 0, skipped: 0 };
      existing.passed += run.passedCount;
      existing.failed += run.failedCount;
      existing.skipped += run.skippedCount;
      trendMap.set(dateStr, existing);
    }

    const executionTrends = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, counts]) => ({ date, ...counts }));

    return {
      totalProjects: projects.length,
      totalTestSuites: suites.length,
      totalTestCases: cases.length,
      totalExecutions: runs.length,
      completedExecutions: completedRuns.length,
      passedResults,
      failedResults,
      passRate,
      openDefects,
      criticalDefects,
      recentProjects: projects.slice(0, 5),
      recentExecutions: runs.slice(0, 5),
      recentDefects: defects.slice(0, 5),
      executionTrends,
    };
  },
};
