import type { BrandProfile, ProductPage, Vendor, WpConnection } from '../types';

export interface LocalWorkspaceState {
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  vendors: Vendor[];
  pages: ProductPage[];
}

const listeners = new Set<() => void>();
let quotaFallbackActive = false;

export function isQuotaFallbackActive(): boolean {
  return quotaFallbackActive;
}

export function setQuotaFallbackActive(active: boolean): void {
  if (quotaFallbackActive !== active) {
    quotaFallbackActive = active;
    listeners.forEach((fn) => fn());
  }
}

export function subscribeLocalWorkspace(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function storageKey(uid: string): string {
  return `marquepress_local_workspace_${uid}`;
}

export function loadLocalWorkspace(uid: string): LocalWorkspaceState {
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) {
      return { brandProfile: null, wpConnection: null, vendors: [], pages: [] };
    }
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceState>;
    return {
      brandProfile: parsed.brandProfile ?? null,
      wpConnection: parsed.wpConnection ?? null,
      vendors: Array.isArray(parsed.vendors) ? parsed.vendors : [],
      pages: Array.isArray(parsed.pages) ? parsed.pages : [],
    };
  } catch {
    return { brandProfile: null, wpConnection: null, vendors: [], pages: [] };
  }
}

export function updateLocalWorkspace(
  uid: string,
  updater: (prev: LocalWorkspaceState) => LocalWorkspaceState
): LocalWorkspaceState {
  const prev = loadLocalWorkspace(uid);
  const next = updater(prev);
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach((fn) => fn());
  return next;
}
