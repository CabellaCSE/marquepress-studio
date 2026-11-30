// Persistent browser-side IndexedDB store for recreated/edited product photos.
// Ensures cleaned or recreated showroom images survive page navigation, draft reloads,
// and browser refreshes even before uploading to WordPress Media Library.

const DB_NAME = 'marquepress_studio_media_v1';
const STORE_NAME = 'images';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local image store'));
  });
}

export interface StoredImageRecord {
  dataUrl: string;
  cleanNote?: string;
  savedAt: number;
}

export async function saveLocalImage(
  key: string,
  dataUrl: string,
  cleanNote?: string
): Promise<void> {
  if (!key || !dataUrl) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(
        { dataUrl, cleanNote, savedAt: Date.now() } satisfies StoredImageRecord,
        key
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal if browser blocks IndexedDB in private mode
  }
}

export async function loadLocalImage(key: string): Promise<StoredImageRecord | null> {
  if (!key) return null;
  try {
    const db = await openDb();
    return await new Promise<StoredImageRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredImageRecord | undefined) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function removeLocalImage(key: string): Promise<void> {
  if (!key) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}

export function buildItemImageStorageKeys(
  pageId: string | null | undefined,
  itemId: string,
  sourceUrl: string,
  slot: 'primary' | 'secondary'
): string[] {
  const keys: string[] = [];
  if (pageId && itemId) keys.push(`page:${pageId}:item:${itemId}:${slot}`);
  const cleanUrl = (sourceUrl || '').trim();
  if (cleanUrl && !cleanUrl.startsWith('data:')) {
    keys.push(`src:${cleanUrl}:${slot}`);
  }
  return keys;
}
