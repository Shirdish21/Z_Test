import crypto from 'node:crypto';
import { workerConfig } from './config.ts';

export interface StoredArtifact {
  id: string;
  ownerId: string;
  projectId: string;
  runId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  data: Buffer;
}

class ArtifactStore {
  private items = new Map<string, StoredArtifact>();

  saveScreenshot(params: {
    ownerId: string;
    projectId: string;
    runId: string;
    label: string;
    data: Buffer;
  }): string | null {
    if (params.data.length === 0 || params.data.length > workerConfig.maxArtifactBytes) {
      return null;
    }

    // Evict oldest artifact when memory bound is reached
    if (this.items.size >= workerConfig.maxArtifactsInMemory) {
      const oldestKey = this.items.keys().next().value;
      if (oldestKey) this.items.delete(oldestKey);
    }

    const id = `art_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const safeLabel = params.label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'capture';
    this.items.set(id, {
      id,
      ownerId: params.ownerId,
      projectId: params.projectId,
      runId: params.runId,
      fileName: `${safeLabel}.png`,
      mimeType: 'image/png',
      sizeBytes: params.data.length,
      createdAt: new Date().toISOString(),
      data: params.data,
    });
    return id;
  }

  getOwned(id: string, ownerId: string): StoredArtifact | null {
    const item = this.items.get(id);
    if (!item || item.ownerId !== ownerId) return null;
    return item;
  }

  count(): number {
    return this.items.size;
  }
}

export const artifactStore = new ArtifactStore();
