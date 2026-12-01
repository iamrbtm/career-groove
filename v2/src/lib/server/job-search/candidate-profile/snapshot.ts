/**
 * Profile snapshot versioning and management (Epic 11).
 *
 * Manages monotonic profile snapshots, content fingerprints for change
 * detection, and re-assessment triggers. Snapshots are immutable once
 * created; a new snapshot is created whenever evidence changes.
 */

import type { ProfileSnapshot, ProfileSnapshotVersion } from "../contracts/assessment";

export type SnapshotStore = {
  /** Current snapshot for the user. */
  current: ProfileSnapshot | null;
  /** All historical snapshots (most recent first). */
  history: ProfileSnapshot[];
};

/** In-memory snapshot store. Durable backing via job_search_candidate_profile_versions table. */
export class CandidateProfileManager {
  private readonly stores = new Map<string, SnapshotStore>();

  /** Get or create a store for a user. */
  private getStore(userId: string): SnapshotStore {
    const existing = this.stores.get(userId);
    if (existing) return existing;
    const store: SnapshotStore = { current: null, history: [] };
    this.stores.set(userId, store);
    return store;
  }

  /** Create a new snapshot if evidence changed. Returns the new snapshot or null if no change. */
  createSnapshotIfChanged(
    userId: string,
    newSnapshot: ProfileSnapshot
  ): ProfileSnapshot | null {
    const store = this.getStore(userId);
    const fingerprint = newSnapshot.skills
      .map((s) => `${s.id}:${s.evidenceStrength}`)
      .sort()
      .join(",");

    if (store.current && store.current.skills.map((s) => `${s.id}:${s.evidenceStrength}`).sort().join(",") === fingerprint) {
      return null; // no material change
    }

    const versioned = this.bumpVersion(newSnapshot);
    store.current = versioned;
    store.history.unshift(versioned);
    if (store.history.length > 50) store.history = store.history.slice(0, 50);
    return versioned;
  }

  private bumpVersion(snap: ProfileSnapshot): ProfileSnapshot {
    const prevVersion = snap.version;
    const newVersion: ProfileSnapshotVersion = {
      version: prevVersion + 1,
      createdAt: new Date().toISOString(),
      correlationId: snap.correlationId,
      fingerprint: snap.skills.map((s) => `${s.id}:${s.evidenceStrength}`).sort().join(","),
    };
    return { ...snap, version: newVersion.version, createdAt: newVersion.createdAt, correlationId: newVersion.correlationId };
  }

  getCurrent(userId: string): ProfileSnapshot | null {
    return this.getStore(userId).current ?? null;
  }

  getHistory(userId: string): ProfileSnapshot[] {
    return this.getStore(userId).history;
  }

  getVersion(userId: string, version: number): ProfileSnapshot | null {
    return this.getStore(userId).history.find((s) => s.version === version) ?? null;
  }

  clear(userId: string): void {
    this.stores.delete(userId);
  }

  clearAll(): void {
    this.stores.clear();
  }
}

export function createCandidateProfileManager(): CandidateProfileManager {
  return new CandidateProfileManager();
}

/** Check if a snapshot is stale (older than maxAgeDays). */
export function isSnapshotStale(snapshot: ProfileSnapshot, maxAgeDays = 30): boolean {
  const ageMs = Date.now() - new Date(snapshot.createdAt).getTime();
  return ageMs > maxAgeDays * 24 * 60 * 60 * 1000;
}