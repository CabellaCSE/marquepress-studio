import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreQuotaError,
  OperationType,
} from '../firebase';
import {
  isQuotaFallbackActive,
  setQuotaFallbackActive,
  updateLocalWorkspace,
} from './localFallback';
import {
  VOICE_TONES,
  type BrandProfile,
  type CollectionProductItem,
  type PageStatus,
  type PageType,
  type PricingMode,
  type ProductPage,
  type SpecRow,
  type Vendor,
  type VoiceTone,
  type WpConnection,
  type WpMediaAsset,
} from '../types';
import { decodeHtmlEntities } from '../utils/gutenberg';

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizeStringList(list: unknown, maxItems: number, maxItemLen = 120): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => clampString(item, maxItemLen))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function sanitizeSpecs(specs: unknown): SpecRow[] {
  if (!Array.isArray(specs)) return [];
  return specs
    .map((row) => ({
      label: clampString((row as SpecRow)?.label, 120),
      value: clampString((row as SpecRow)?.value, 400),
    }))
    .filter((row) => row.label.length > 0 || row.value.length > 0)
    .slice(0, 30);
}

function sanitizeMediaAssets(assets: unknown): WpMediaAsset[] {
  if (!Array.isArray(assets)) return [];
  return assets
    .map((m) => ({
      wpMediaId: Math.max(0, Math.floor(Number((m as WpMediaAsset)?.wpMediaId || 0))),
      wpSourceUrl: clampString((m as WpMediaAsset)?.wpSourceUrl, 500),
      altText: clampString((m as WpMediaAsset)?.altText, 200),
      caption: clampString((m as WpMediaAsset)?.caption, 250),
      cleaned: Boolean((m as WpMediaAsset)?.cleaned),
    }))
    .filter((m) => m.wpSourceUrl.length > 0 && !m.wpSourceUrl.startsWith('data:'))
    .slice(0, 30);
}

function sanitizeCollectionItems(items: unknown): CollectionProductItem[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 30).map((raw, idx) => {
    const it = (raw || {}) as Partial<CollectionProductItem>;
    const rawImg = clampString(it.imageUrl, 500);
    const rawWpUrl = clampString(it.wpSourceUrl, 500);
    const rawSecImg = clampString(it.secondaryImageUrl, 500);
    const rawSecWpUrl = clampString(it.secondaryWpSourceUrl, 500);
    const cleanGallery = Array.isArray(it.galleryImages)
      ? it.galleryImages
          .slice(0, 8)
          .map((g, gIdx) => {
            const gImg = clampString(g?.imageUrl, 500);
            const gWp = clampString(g?.wpSourceUrl, 500);
            return {
              id: clampString(g?.id, 64) || `gal_${idx + 1}_${gIdx + 1}`,
              imageUrl: gImg.startsWith('data:') ? '' : gImg,
              wpMediaId: Math.max(0, Math.floor(Number(g?.wpMediaId || 0))),
              wpSourceUrl: gWp.startsWith('data:') ? '' : gWp,
              cleaned: Boolean(g?.cleaned),
              included: g?.included !== false,
              caption: clampString(g?.caption, 120),
            };
          })
          .filter((g) => Boolean(g.imageUrl || g.wpSourceUrl))
      : [];
    return {
      id: clampString(it.id, 64) || `item_${idx + 1}`,
      included: it.included !== false,
      modelNumber: clampString(it.modelNumber, 80),
      originalName: clampString(it.originalName, 160),
      rebrandedName: clampString(it.rebrandedName, 160),
      description: clampString(it.description, 800),
      features: sanitizeStringList(it.features, 8, 160),
      price: clampString(it.price, 60),
      imageUrl: rawImg.startsWith('data:') ? '' : rawImg,
      wpMediaId: Math.max(0, Math.floor(Number(it.wpMediaId || 0))),
      wpSourceUrl: rawWpUrl.startsWith('data:') ? '' : rawWpUrl,
      cleaned: Boolean(it.cleaned),
      sourceProductUrl: clampString(it.sourceProductUrl, 500),
      secondaryImageUrl: rawSecImg.startsWith('data:') ? '' : rawSecImg,
      secondaryWpMediaId: Math.max(0, Math.floor(Number(it.secondaryWpMediaId || 0))),
      secondaryWpSourceUrl: rawSecWpUrl.startsWith('data:') ? '' : rawSecWpUrl,
      secondaryCleaned: Boolean(it.secondaryCleaned),
      showSecondaryImage: Boolean(it.showSecondaryImage),
      galleryImages: cleanGallery,
    };
  });
}

function normalizeColor(hex: string): string {
  const cleaned = clampString(hex, 7);
  return /^#[0-9A-Fa-f]{6}$/.test(cleaned) ? cleaned : '#1D4ED8';
}

function normalizeVoiceTone(tone: string): VoiceTone {
  return VOICE_TONES.includes(tone as VoiceTone) ? (tone as VoiceTone) : 'Luxury Editorial';
}

function normalizePageType(t: unknown): PageType {
  return t === 'collection' ? 'collection' : 'single';
}

function normalizePricingMode(m: unknown): PricingMode {
  if (m === 'request_quote' || m === 'keep') return m;
  return 'hide';
}

function activeUid(explicitUid?: string): string {
  return explicitUid || auth.currentUser?.uid || '';
}

function localDocId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================================
// Brand Profile
// ============================================================================

export async function saveBrandProfile(
  uid: string,
  input: Omit<BrandProfile, 'ownerUid' | 'createdAt' | 'updatedAt'>,
  existsAlready: boolean
): Promise<void> {
  const path = `brandProfiles/${uid}`;
  const ref = doc(db, 'brandProfiles', uid);
  const rawLogoUrl = clampString(input.logoUrl, 500);
  const cleanData = {
    brandName: clampString(decodeHtmlEntities(input.brandName), 120) || 'My Brand',
    tagline: clampString(input.tagline, 200),
    voiceTone: normalizeVoiceTone(input.voiceTone),
    targetAudience: clampString(input.targetAudience, 300),
    valueProposition: clampString(input.valueProposition, 600),
    primaryColor: normalizeColor(input.primaryColor),
    ctaLabel: clampString(input.ctaLabel, 80) || 'Request a Quote',
    ctaUrl: clampString(input.ctaUrl, 300),
    logoUrl: rawLogoUrl.startsWith('data:') ? '' : rawLogoUrl,
    logoWpMediaId: Math.max(0, Math.floor(Number(input.logoWpMediaId || 0))),
    forbiddenTerms: sanitizeStringList(input.forbiddenTerms, 30),
  };

  const persistLocal = () => {
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      brandProfile: { ownerUid: uid, ...cleanData },
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    if (existsAlready) {
      await updateDoc(ref, { ...cleanData, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        ...cleanData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, existsAlready ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

// ============================================================================
// WordPress Connection
// ============================================================================

export async function saveWpConnection(
  uid: string,
  input: Omit<WpConnection, 'ownerUid' | 'createdAt' | 'updatedAt'>,
  existsAlready: boolean
): Promise<void> {
  const path = `wpConnections/${uid}`;
  const ref = doc(db, 'wpConnections', uid);
  const savePass = Boolean(input.savePasswordInCloud);
  const cleanData = {
    siteUrl: clampString(input.siteUrl, 300),
    username: clampString(input.username, 120),
    savePasswordInCloud: savePass,
    appPassword: savePass ? clampString(input.appPassword, 200) : '',
    siteName: clampString(decodeHtmlEntities(input.siteName), 150),
    restApiVerified: Boolean(input.restApiVerified),
    canEditPages: Boolean(input.canEditPages),
    canUploadMedia: Boolean(input.canUploadMedia),
    lastVerifiedAt: clampString(input.lastVerifiedAt, 40),
  };

  const persistLocal = () => {
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      wpConnection: { ownerUid: uid, ...cleanData },
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    if (existsAlready) {
      await updateDoc(ref, { ...cleanData, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        ...cleanData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, existsAlready ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

// ============================================================================
// Vendors (CRS Foundation)
// ============================================================================

export async function createVendor(
  uid: string,
  input: Omit<Vendor, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const path = 'vendors';
  const cleanData = {
    ownerUid: uid,
    name: clampString(input.name, 120) || 'Unnamed Vendor',
    websiteUrl: clampString(input.websiteUrl, 300),
    notes: clampString(input.notes, 1000),
    defaultStripTerms: sanitizeStringList(input.defaultStripTerms, 25),
  };

  const persistLocal = (id: string) => {
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      vendors: [{ id, ...cleanData }, ...prev.vendors.filter((v) => v.id !== id)],
    }));
  };

  if (isQuotaFallbackActive()) {
    const id = localDocId('vendor');
    persistLocal(id);
    return id;
  }

  try {
    const docRef = await addDoc(collection(db, path), {
      ...cleanData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    persistLocal(docRef.id);
    return docRef.id;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      const id = localDocId('vendor');
      persistLocal(id);
      return id;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVendor(
  vendorId: string,
  input: Omit<Vendor, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `vendors/${vendorId}`;
  const uid = activeUid();
  const cleanData = {
    name: clampString(input.name, 120) || 'Unnamed Vendor',
    websiteUrl: clampString(input.websiteUrl, 300),
    notes: clampString(input.notes, 1000),
    defaultStripTerms: sanitizeStringList(input.defaultStripTerms, 25),
  };

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      vendors: prev.vendors.map((v) => (v.id === vendorId ? { ...v, ...cleanData } : v)),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await updateDoc(doc(db, 'vendors', vendorId), {
      ...cleanData,
      updatedAt: serverTimestamp(),
    });
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVendor(vendorId: string): Promise<void> {
  const path = `vendors/${vendorId}`;
  const uid = activeUid();

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      vendors: prev.vendors.filter((v) => v.id !== vendorId),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await deleteDoc(doc(db, 'vendors', vendorId));
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Product & Collection Pages
// ============================================================================

export type ProductPagePayload = Omit<ProductPage, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>;

function cleanProductPageFields(input: Partial<ProductPagePayload>) {
  return {
    vendorId: clampString(input.vendorId, 128),
    vendorName: clampString(input.vendorName, 120),
    pageType: normalizePageType(input.pageType),
    pricingMode: normalizePricingMode(input.pricingMode),
    keepModelNumbers: input.keepModelNumbers !== false,
    sourceUrl: clampString(input.sourceUrl, 500),
    originalTitle: clampString(input.originalTitle, 200),
    originalCopy: clampString(input.originalCopy, 12000),
    rebrandedTitle: clampString(input.rebrandedTitle, 200) || 'Untitled Page',
    slug: clampString(input.slug, 160),
    heroHeadline: clampString(input.heroHeadline, 220),
    editorialIntro: clampString(input.editorialIntro, 4000),
    highlights: sanitizeStringList(input.highlights, 12),
    specifications: sanitizeSpecs(input.specifications),
    collectionItems: sanitizeCollectionItems(input.collectionItems),
    ctaHeading: clampString(input.ctaHeading, 180),
    ctaButtonLabel: clampString(input.ctaButtonLabel, 80),
    ctaButtonUrl: clampString(input.ctaButtonUrl, 300),
    wpMediaAssets: sanitizeMediaAssets(input.wpMediaAssets),
    gutenbergMarkup: clampString(input.gutenbergMarkup, 60000),
  };
}

export async function createProductPage(uid: string, input: ProductPagePayload): Promise<string> {
  const path = 'productPages';
  const safeStatus: PageStatus =
    input.status === 'wp_draft' || input.status === 'wp_published' ? input.status : 'local_draft';
  const cleanData = {
    ownerUid: uid,
    ...cleanProductPageFields(input),
    wpPageId: Math.max(0, Math.floor(Number(input.wpPageId || 0))),
    wpEditUrl: clampString(input.wpEditUrl, 500),
    wpPreviewUrl: clampString(input.wpPreviewUrl, 500),
    status: safeStatus,
  };

  const persistLocal = (id: string) => {
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      pages: [{ id, ...cleanData }, ...prev.pages.filter((p) => p.id !== id)],
    }));
  };

  if (isQuotaFallbackActive()) {
    const id = localDocId('page');
    persistLocal(id);
    return id;
  }

  try {
    const docRef = await addDoc(collection(db, path), {
      ...cleanData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    persistLocal(docRef.id);
    return docRef.id;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      const id = localDocId('page');
      persistLocal(id);
      return id;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProductPageDraft(
  pageId: string,
  input: Omit<ProductPagePayload, 'wpPageId' | 'wpEditUrl' | 'wpPreviewUrl' | 'status'>
): Promise<void> {
  const path = `productPages/${pageId}`;
  const uid = activeUid();
  const cleanData = cleanProductPageFields(input);

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === pageId ? { ...p, ...cleanData } : p)),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await updateDoc(doc(db, 'productPages', pageId), {
      ...cleanData,
      updatedAt: serverTimestamp(),
    });
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncProductPageWordPress(
  pageId: string,
  input: ProductPagePayload & { status: 'wp_draft' | 'wp_published' }
): Promise<void> {
  const path = `productPages/${pageId}`;
  const uid = activeUid();
  const cleanData = {
    ...cleanProductPageFields(input),
    wpPageId: Math.max(0, Math.floor(Number(input.wpPageId || 0))),
    wpEditUrl: clampString(input.wpEditUrl, 500),
    wpPreviewUrl: clampString(input.wpPreviewUrl, 500),
    status: input.status,
  };

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === pageId ? { ...p, ...cleanData } : p)),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await updateDoc(doc(db, 'productPages', pageId), {
      ...cleanData,
      updatedAt: serverTimestamp(),
    });
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveProductPage(pageId: string): Promise<void> {
  const path = `productPages/${pageId}`;
  const uid = activeUid();

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === pageId ? { ...p, status: 'archived' } : p)),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await updateDoc(doc(db, 'productPages', pageId), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductPage(pageId: string): Promise<void> {
  const path = `productPages/${pageId}`;
  const uid = activeUid();

  const persistLocal = () => {
    if (!uid) return;
    updateLocalWorkspace(uid, (prev) => ({
      ...prev,
      pages: prev.pages.filter((p) => p.id !== pageId),
    }));
  };

  if (isQuotaFallbackActive()) {
    persistLocal();
    return;
  }

  try {
    await deleteDoc(doc(db, 'productPages', pageId));
    persistLocal();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      setQuotaFallbackActive(true);
      persistLocal();
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
