import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Code2,
  Copy,
  Crop,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanEye,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  createProductPage,
  createVendor,
  saveBrandProfile,
  syncProductPageWordPress,
  updateProductPageDraft,
} from '../services/firestoreService';
import {
  buildItemImageStorageKeys,
  loadLocalImage,
  saveLocalImage,
} from '../services/localImageStore';
import type {
  BrandProfile,
  CollectionProductItem,
  PageType,
  PricingMode,
  ProductPage,
  Vendor,
  WorkingCollectionItem,
  WorkingProductExtraImage,
  WpConnection,
  WpMediaAsset,
  WpUpgradeSeed,
} from '../types';
import {
  compileCollectionGutenbergBlocks,
  compileGutenbergBlocks,
  decodeHtmlEntities,
  slugify,
  type PageDesignTheme,
  type PhotoFrameMode,
  type SiteStyleTokens,
  type SpecSheetDisplayMode,
} from '../utils/gutenberg';
import { ManualImageCleanerModal } from './ManualImageCleanerModal';

interface RebrandStudioViewProps {
  uid: string;
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  sessionPassword: string;
  vendors: Vendor[];
  editingPage: ProductPage | null;
  upgradeSeed?: WpUpgradeSeed | null;
  onPageSaved: (pageId: string) => void;
  onGoToWordPress: () => void;
  onGoToBrand: () => void;
  onGoToUpgradeWp?: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type BuilderStep = 1 | 2 | 3;

function createItemId() {
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizePhotoUrlKey(url: string): string {
  return (url || '').split('?')[0].trim().toLowerCase();
}

function getDisplayGalleryImageUrl(g: WorkingProductExtraImage): string {
  if (g.useCleaned && g.cleanedDataUrl) return g.cleanedDataUrl;
  if (g.wpSourceUrl) return g.wpSourceUrl;
  if (g.originalDataUrl) return g.originalDataUrl;
  return g.imageUrl || '';
}

function buildInitialGalleryImages(
  itemId: string,
  primaryUrl: string,
  secondaryUrl?: string,
  alternateUrls?: string[],
  existingGallery?: WorkingProductExtraImage[] | CollectionProductItem['galleryImages']
): WorkingProductExtraImage[] {
  const primaryKey = normalizePhotoUrlKey(primaryUrl);
  const seen = new Set<string>(primaryKey ? [primaryKey] : []);

  if (Array.isArray(existingGallery) && existingGallery.length > 0) {
    const hydrated: WorkingProductExtraImage[] = [];
    for (let i = 0; i < existingGallery.length && hydrated.length < 7; i++) {
      const raw = existingGallery[i] as WorkingProductExtraImage;
      const src = raw.wpSourceUrl || raw.imageUrl || raw.cleanedDataUrl || raw.originalDataUrl || '';
      const key = normalizePhotoUrlKey(src);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      hydrated.push({
        id: raw.id || `${itemId}_img_${i + 2}`,
        imageUrl: raw.imageUrl || raw.wpSourceUrl || '',
        wpMediaId: raw.wpMediaId || 0,
        wpSourceUrl: raw.wpSourceUrl || '',
        cleaned: Boolean(raw.cleaned),
        included: raw.included !== false,
        caption: raw.caption || '',
        originalDataUrl: raw.originalDataUrl || null,
        cleanedDataUrl: raw.cleanedDataUrl || null,
        useCleaned: Boolean(raw.useCleaned || raw.cleaned),
        isCleaning: false,
      });
    }
    return hydrated;
  }

  const candidateUrls: string[] = [];
  if (secondaryUrl && secondaryUrl.trim()) candidateUrls.push(secondaryUrl.trim());
  if (Array.isArray(alternateUrls)) {
    for (const u of alternateUrls) {
      if (typeof u === 'string' && u.trim()) candidateUrls.push(u.trim());
    }
  }

  const built: WorkingProductExtraImage[] = [];
  for (const u of candidateUrls) {
    if (built.length >= 7) break;
    const key = normalizePhotoUrlKey(u);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    built.push({
      id: `${itemId}_img_${built.length + 2}`,
      imageUrl: u,
      wpMediaId: 0,
      wpSourceUrl: '',
      cleaned: false,
      included: true,
      caption: '',
      originalDataUrl: null,
      cleanedDataUrl: null,
      useCleaned: false,
      isCleaning: false,
    });
  }
  return built;
}

function hydrateWorkingItems(page: ProductPage | null): WorkingCollectionItem[] {
  if (!page) return [];
  if (Array.isArray(page.collectionItems) && page.collectionItems.length > 0) {
    return page.collectionItems.map((it) => {
      const primaryRef = it.wpSourceUrl || it.imageUrl || '';
      const gallery = buildInitialGalleryImages(
        it.id,
        primaryRef,
        it.secondaryWpSourceUrl || it.secondaryImageUrl,
        undefined,
        it.galleryImages
      );
      return {
        ...it,
        showSecondaryImage: Boolean(
          it.showSecondaryImage ||
            it.secondaryWpSourceUrl ||
            it.secondaryImageUrl ||
            gallery.some((g) => g.included !== false)
        ),
        galleryImages: gallery,
        originalDataUrl: null,
        cleanedDataUrl: null,
        useCleaned: Boolean(it.cleaned),
        secondaryOriginalDataUrl: null,
        secondaryCleanedDataUrl: null,
        secondaryUseCleaned: Boolean(it.secondaryCleaned),
      };
    });
  }
  if (page.rebrandedTitle || page.originalTitle) {
    const heroMedia = page.wpMediaAssets?.[0];
    const extraMedia = (page.wpMediaAssets || []).slice(1, 8).map((m, idx) => ({
      id: `item_1_img_${idx + 2}`,
      imageUrl: m.wpSourceUrl || '',
      wpMediaId: m.wpMediaId || 0,
      wpSourceUrl: m.wpSourceUrl || '',
      cleaned: Boolean(m.cleaned),
      included: true,
      caption: m.caption || '',
      originalDataUrl: null,
      cleanedDataUrl: null,
      useCleaned: Boolean(m.cleaned),
      isCleaning: false,
    }));
    return [
      {
        id: 'item_1',
        included: true,
        modelNumber:
          page.specifications?.find((s) => /model|sku/i.test(s.label))?.value || '',
        originalName: page.originalTitle || page.rebrandedTitle,
        rebrandedName: page.rebrandedTitle || page.originalTitle,
        description: page.editorialIntro || '',
        features: page.highlights || [],
        price: '',
        imageUrl: heroMedia?.wpSourceUrl || '',
        wpMediaId: heroMedia?.wpMediaId || 0,
        wpSourceUrl: heroMedia?.wpSourceUrl || '',
        cleaned: Boolean(heroMedia?.cleaned),
        showSecondaryImage: extraMedia.length > 0,
        galleryImages: extraMedia,
        originalDataUrl: null,
        cleanedDataUrl: null,
        useCleaned: Boolean(heroMedia?.cleaned),
      },
    ];
  }
  return [];
}

export function RebrandStudioView({
  uid,
  brandProfile,
  wpConnection,
  sessionPassword,
  vendors,
  editingPage,
  upgradeSeed,
  onPageSaved,
  onGoToWordPress,
  onGoToBrand,
  onGoToUpgradeWp,
  onNotify,
}: RebrandStudioViewProps) {
  const [step, setStep] = useState<BuilderStep>(editingPage || upgradeSeed ? 2 : 1);
  const [pageDocId, setPageDocId] = useState<string | null>(editingPage?.id ?? null);

  // Existing WordPress Page Upgrade Context (when rebuilding/upgrading an existing site page)
  const [upgradeSource] = useState<{
    id: number;
    status: string;
    link: string;
    editUrl: string;
    builderHint: 'Elementor' | 'Gutenberg' | 'Classic';
    summary: string;
  } | null>(() =>
    upgradeSeed
      ? {
          id: upgradeSeed.sourceWpPageId,
          status: upgradeSeed.sourceWpStatus,
          link: upgradeSeed.sourceWpLink,
          editUrl: upgradeSeed.sourceWpEditUrl,
          builderHint: upgradeSeed.builderHint,
          summary: upgradeSeed.upgradeGoalSummary,
        }
      : null
  );
  const [upgradeTargetMode, setUpgradeTargetMode] = useState<'new_draft' | 'replace_existing'>(
    () => (upgradeSeed && upgradeSeed.sourceWpStatus === 'publish' ? 'new_draft' : 'replace_existing')
  );
  const [upgradeRefinementPrompt, setUpgradeRefinementPrompt] = useState('');

  // Step 1: Vendor URL & Plain-English Rebrand Rules
  const [sourceUrl, setSourceUrl] = useState(
    upgradeSeed?.sourceWpLink || editingPage?.sourceUrl || ''
  );
  const [vendorName, setVendorName] = useState(
    upgradeSeed ? '' : editingPage?.vendorName || ''
  );
  const [selectedVendorId, setSelectedVendorId] = useState(editingPage?.vendorId || '');
  const [vendorStripTerms, setVendorStripTerms] = useState<string[]>([]);
  const [pageType, setPageType] = useState<PageType>(
    upgradeSeed?.pageType || editingPage?.pageType || 'collection'
  );
  const [pricingMode, setPricingMode] = useState<PricingMode>(
    upgradeSeed?.pricingMode || editingPage?.pricingMode || 'hide'
  );
  const [keepModelNumbers, setKeepModelNumbers] = useState<boolean>(
    upgradeSeed ? upgradeSeed.keepModelNumbers : editingPage?.keepModelNumbers !== false
  );
  const [keepDescriptions, setKeepDescriptions] = useState<boolean>(
    upgradeSeed ? upgradeSeed.keepDescriptions : true
  );
  const [showBrandLogo, setShowBrandLogo] = useState<boolean>(
    upgradeSeed ? upgradeSeed.showBrandLogo : false
  );
  const [showPageHeader, setShowPageHeader] = useState<boolean>(true);
  const [pageTheme, setPageTheme] = useState<PageDesignTheme>('site_match');
  const [photoFit, setPhotoFit] = useState<PhotoFrameMode>('contain');
  const [specSheetDisplay, setSpecSheetDisplay] = useState<SpecSheetDisplayMode>('popup_specs');
  const [columnsPerRow, setColumnsPerRow] = useState<2 | 3>(3);
  const [siteStyle, setSiteStyle] = useState<SiteStyleTokens | null>(null);
  const [isAnalyzingSite, setIsAnalyzingSite] = useState(false);
  const [customInstructions, setCustomInstructions] = useState('');
  const [logoCleanHint, setLogoCleanHint] = useState('');

  // Inline brand logo helper state (syncs with BrandProfile)
  const [localLogoUrl, setLocalLogoUrl] = useState(brandProfile?.logoUrl || '');
  const [localLogoWpId, setLocalLogoWpId] = useState(brandProfile?.logoWpMediaId || 0);
  const [isFetchingLogo, setIsFetchingLogo] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const logoFileRef = useRef<HTMLInputElement | null>(null);

  // Page Copy & Items
  const [originalTitle, setOriginalTitle] = useState(
    upgradeSeed?.originalTitle || editingPage?.originalTitle || ''
  );
  const [originalCopy, setOriginalCopy] = useState(
    upgradeSeed?.originalCopy || editingPage?.originalCopy || ''
  );
  const [rebrandedTitle, setRebrandedTitle] = useState(
    upgradeSeed?.rebrandedTitle || editingPage?.rebrandedTitle || ''
  );
  const [slug, setSlug] = useState(upgradeSeed?.slug || editingPage?.slug || '');
  const [heroHeadline, setHeroHeadline] = useState(
    upgradeSeed?.heroHeadline || editingPage?.heroHeadline || ''
  );
  const [editorialIntro, setEditorialIntro] = useState(
    upgradeSeed?.editorialIntro || editingPage?.editorialIntro || ''
  );
  const [ctaHeading, setCtaHeading] = useState(
    upgradeSeed?.ctaHeading || editingPage?.ctaHeading || ''
  );
  const [ctaButtonLabel, setCtaButtonLabel] = useState(
    editingPage?.ctaButtonLabel || brandProfile?.ctaLabel || 'Request a Showroom Quote'
  );
  const [ctaButtonUrl, setCtaButtonUrl] = useState(
    editingPage?.ctaButtonUrl || brandProfile?.ctaUrl || '/contact'
  );
  const [removedVendorTerms, setRemovedVendorTerms] = useState<string[]>([]);
  const [items, setItems] = useState<WorkingCollectionItem[]>(() =>
    upgradeSeed ? upgradeSeed.items : hydrateWorkingItems(editingPage)
  );
  // Active thumbnail preview override & Specs Popup state in Step 3 Live Page Preview
  const [previewActiveImgByItem, setPreviewActiveImgByItem] = useState<Record<string, string>>({});
  const [previewModalItemId, setPreviewModalItemId] = useState<string | null>(null);
  const [previewModalPhotoIdx, setPreviewModalPhotoIdx] = useState<number>(0);

  // Processing & Modal states
  const [autoCleanOnImport, setAutoCleanOnImport] = useState(true);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [isRebranding, setIsRebranding] = useState(false);
  const [batchCleanProgress, setBatchCleanProgress] = useState<{
    current: number;
    total: number;
    label?: string;
  } | null>(null);
  const batchCancelRef = useRef(false);
  const [manualCleanItem, setManualCleanItem] = useState<{
    itemId: string;
    targetSlot: 'primary' | 'secondary' | 'gallery';
    galleryImageId?: string;
    filename: string;
    dataUrl: string;
    originalDataUrl: string;
  } | null>(null);
  const [loadingManualId, setLoadingManualId] = useState<string | null>(null);
  const itemFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadTargetItemId, setUploadTargetItemId] = useState<string | null>(null);
  const secondaryFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadSecondaryTargetId, setUploadSecondaryTargetId] = useState<string | null>(null);
  const galleryFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadGalleryTargetId, setUploadGalleryTargetId] = useState<string | null>(null);

  // "Missing Something? Tell the App" Interactive Revision & Vision Spec Extraction State
  const [revisionPrompt, setRevisionPrompt] = useState('');
  const [revisionInspectImages, setRevisionInspectImages] = useState(true);
  const [isRevisingPage, setIsRevisingPage] = useState(false);
  const [isExtractingAllSpecs, setIsExtractingAllSpecs] = useState(false);
  const [lastRevisionSummary, setLastRevisionSummary] = useState<string | null>(null);
  const [revisionUndoSnapshot, setRevisionUndoSnapshot] = useState<{
    rebrandedTitle: string;
    heroHeadline: string;
    editorialIntro: string;
    ctaHeading: string;
    items: WorkingCollectionItem[];
  } | null>(null);

  // Step 3: Preview & WordPress Push
  const [previewTab, setPreviewTab] = useState<'visual' | 'code'>('visual');
  const [publishMode, setPublishMode] = useState<'draft' | 'publish'>('draft');
  const [wpPageId, setWpPageId] = useState<number>(editingPage?.wpPageId || 0);
  const [wpEditUrl, setWpEditUrl] = useState<string>(editingPage?.wpEditUrl || '');
  const [wpPreviewUrl, setWpPreviewUrl] = useState<string>(editingPage?.wpPreviewUrl || '');
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [pushStep, setPushStep] = useState<string | null>(null);
  const [wooCategoryName, setWooCategoryName] = useState<string>('');
  const [wooPushProgress, setWooPushProgress] = useState<string | null>(null);
  const [wooPushResult, setWooPushResult] = useState<{
    count: number;
    categoryName: string;
    mode: 'wc_v3' | 'wp_v2';
    productsUrl: string;
    sampleUrl?: string;
    sampleEditUrl?: string;
    totalPhotos: number;
    galleryNativeAttached: boolean;
  } | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);

  const cleanSiteName = decodeHtmlEntities(
    siteStyle?.siteName || wpConnection?.siteName || wpConnection?.siteUrl || 'WordPress'
  );
  const effectiveBrandName = decodeHtmlEntities(
    brandProfile?.brandName || siteStyle?.siteName || wpConnection?.siteName || 'Cabella Collections'
  );
  const effectiveBrandColor =
    pageTheme === 'site_match' && siteStyle?.accentColor
      ? siteStyle.accentColor
      : brandProfile?.primaryColor || siteStyle?.accentColor || '#fd3f31';
  const effectiveLogoUrl = localLogoUrl || brandProfile?.logoUrl || '';
  const effectiveLogoWpId = localLogoWpId || brandProfile?.logoWpMediaId || 0;

  const effectiveWpPassword = sessionPassword || wpConnection?.appPassword || '';
  const hasWpCredentials = Boolean(
    wpConnection?.siteUrl && wpConnection?.username && effectiveWpPassword
  );

  // Automatically inspect the connected WordPress site (homepage + existing product pages)
  // so generated pages match its exact accent color, transparent header behavior, and layout template.
  const analyzeConnectedWebsite = async (forceRefresh = false) => {
    const targetUrl = wpConnection?.siteUrl?.trim();
    if (!targetUrl) return;
    const cacheKey = `mp_site_style_v1:${targetUrl.toLowerCase()}`;
    if (!forceRefresh) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as SiteStyleTokens & { cachedAt?: number };
          if (parsed && parsed.accentColor && Date.now() - (parsed.cachedAt || 0) < 1000 * 60 * 60 * 12) {
            setSiteStyle(parsed);
            return;
          }
        }
      } catch {
        // ignore storage parse failure
      }
    }
    setIsAnalyzingSite(true);
    try {
      const resp = await fetch('/api/wp/analyze-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteUrl: targetUrl }),
      });
      const data = await resp.json();
      if (resp.ok && data) {
        const tokens: SiteStyleTokens = {
          siteName: data.siteName || '',
          accentColor: data.accentColor || '#fd3f31',
          headingColor: data.headingColor || '#1e293b',
          bodyColor: data.bodyColor || '#334155',
          surfaceColor: data.surfaceColor || '#f8f7f4',
          hasTransparentHeader: Boolean(data.hasTransparentHeader),
          usesAstra: Boolean(data.usesAstra),
          usesElementor: Boolean(data.usesElementor),
          recommendedTemplate: data.recommendedTemplate || '',
          summary: data.summary || '',
        };
        setSiteStyle(tokens);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ...tokens, cachedAt: Date.now() }));
        } catch {
          // ignore storage quota error
        }
        if (forceRefresh) {
          onNotify(`Matched your live website style (${tokens.summary || targetUrl}).`, 'success');
        }
      }
    } catch {
      if (forceRefresh) {
        onNotify('Could not scan your live website style right now.', 'error');
      }
    } finally {
      setIsAnalyzingSite(false);
    }
  };

  useEffect(() => {
    if (wpConnection?.siteUrl) {
      void analyzeConnectedWebsite(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wpConnection?.siteUrl]);

  const includedItems = useMemo(() => items.filter((it) => it.included), [items]);
  const cleanedCount = useMemo(
    () => includedItems.filter((it) => (it.useCleaned && it.cleanedDataUrl) || it.cleaned).length,
    [includedItems]
  );
  const itemsWithSecondaryCount = useMemo(
    () =>
      includedItems.filter((it) =>
        Boolean(
          (Array.isArray(it.galleryImages) && it.galleryImages.length > 0) ||
            it.secondaryCleanedDataUrl ||
            it.secondaryOriginalDataUrl ||
            it.secondaryWpSourceUrl ||
            it.secondaryImageUrl ||
            (Array.isArray(it.alternateImageUrls) && it.alternateImageUrls.length > 1)
        )
      ).length,
    [includedItems]
  );
  const totalExtraGalleryPhotosCount = useMemo(
    () =>
      includedItems.reduce((acc, it) => {
        const gal = getItemGalleryList(it);
        return acc + gal.filter((g) => g.included !== false).length;
      }, 0),
    [includedItems]
  );
  const shownSecondaryCount = useMemo(
    () =>
      includedItems.filter(
        (it) =>
          it.showSecondaryImage ||
          (Array.isArray(it.galleryImages) && it.galleryImages.some((g) => g.included !== false))
      ).length,
    [includedItems]
  );

  // Persist any recreated or edited photo to IndexedDB immediately so it NEVER reverts to the vendor logo
  const persistEditedPhotoLocally = (
    item: { id: string; imageUrl: string; secondaryImageUrl?: string },
    slot: 'primary' | 'secondary',
    dataUrl: string,
    cleanNote?: string
  ) => {
    const srcUrl = slot === 'secondary' ? item.secondaryImageUrl || '' : item.imageUrl || '';
    const keys = buildItemImageStorageKeys(pageDocId, item.id, srcUrl, slot);
    for (const k of keys) {
      void saveLocalImage(k, dataUrl, cleanNote);
    }
  };

  const persistGalleryPhotoLocally = (
    itemId: string,
    galleryId: string,
    srcUrl: string,
    dataUrl: string,
    cleanNote = 'Extra Photo Cleaned'
  ) => {
    const keys: string[] = [];
    if (srcUrl && !srcUrl.startsWith('data:')) {
      keys.push(`src:${srcUrl.trim()}:gallery`);
    }
    if (pageDocId) {
      keys.push(`page:${pageDocId}:${itemId}:${galleryId}`);
    }
    keys.push(`gal:${itemId}:${galleryId}`);
    for (const k of keys) {
      void saveLocalImage(k, dataUrl, cleanNote);
    }
  };

  // Auto-rehydrate any recreated/edited photos from IndexedDB whenever a saved draft or vendor collection loads
  const hydratedOnceRef = useRef<string>('');
  useEffect(() => {
    if (items.length === 0) return;
    const signature = `${pageDocId || 'new'}:${items
      .map((it) => `${it.id}|${it.imageUrl}|${(it.galleryImages || []).length}`)
      .join(',')}`;
    if (hydratedOnceRef.current === signature) return;
    hydratedOnceRef.current = signature;

    let cancelled = false;
    (async () => {
      const patches = new Map<
        string,
        {
          cleanedDataUrl?: string;
          cleanNote?: string;
          secondaryCleanedDataUrl?: string;
          galleryCleanedById?: Record<string, string>;
        }
      >();

      for (const it of items) {
        // Restore primary recreated photo if not already hosted on WordPress or in memory
        if (!it.cleanedDataUrl && !it.wpSourceUrl) {
          const pKeys = buildItemImageStorageKeys(pageDocId, it.id, it.imageUrl, 'primary');
          for (const k of pKeys) {
            const rec = await loadLocalImage(k);
            // Guard: NEVER hijack a product's main showroom photo with a cached spec-sheet image
            if (
              rec?.dataUrl &&
              !(rec.cleanNote === 'Spec Sheet Cleaned' && it.imageUrl !== it.secondaryImageUrl)
            ) {
              patches.set(it.id, {
                ...(patches.get(it.id) || {}),
                cleanedDataUrl: rec.dataUrl,
                cleanNote: rec.cleanNote || 'Recreated Photo',
              });
              break;
            }
          }
        }
        // Restore cleaned secondary / spec-sheet photo if not already hosted on WordPress or in memory
        if (!it.secondaryCleanedDataUrl && !it.secondaryWpSourceUrl) {
          const secSrc =
            it.secondaryImageUrl ||
            (Array.isArray(it.alternateImageUrls) ? it.alternateImageUrls[1] || '' : '');
          const sKeys = buildItemImageStorageKeys(pageDocId, it.id, secSrc, 'secondary');
          for (const k of sKeys) {
            const rec = await loadLocalImage(k);
            if (rec?.dataUrl) {
              patches.set(it.id, {
                ...(patches.get(it.id) || {}),
                secondaryCleanedDataUrl: rec.dataUrl,
              });
              break;
            }
          }
        }
        // Restore cleaned extra gallery photos
        if (Array.isArray(it.galleryImages) && it.galleryImages.length > 0) {
          const galPatch: Record<string, string> = {};
          for (const g of it.galleryImages) {
            if (g.cleanedDataUrl || g.wpSourceUrl) continue;
            const gKeys: string[] = [];
            if (g.imageUrl && !g.imageUrl.startsWith('data:')) {
              gKeys.push(`src:${g.imageUrl.trim()}:gallery`);
              gKeys.push(`src:${g.imageUrl.trim()}:secondary`);
            }
            if (pageDocId) gKeys.push(`page:${pageDocId}:${it.id}:${g.id}`);
            gKeys.push(`gal:${it.id}:${g.id}`);
            for (const k of gKeys) {
              const rec = await loadLocalImage(k);
              if (rec?.dataUrl) {
                galPatch[g.id] = rec.dataUrl;
                break;
              }
            }
          }
          if (Object.keys(galPatch).length > 0) {
            patches.set(it.id, {
              ...(patches.get(it.id) || {}),
              galleryCleanedById: galPatch,
            });
          }
        }
      }

      if (cancelled || patches.size === 0) return;
      setItems((prev) =>
        prev.map((it) => {
          const p = patches.get(it.id);
          if (!p) return it;
          const nextGallery =
            p.galleryCleanedById && Array.isArray(it.galleryImages)
              ? it.galleryImages.map((g) => {
                  const restored = p.galleryCleanedById?.[g.id];
                  if (!restored || g.cleanedDataUrl) return g;
                  return {
                    ...g,
                    cleanedDataUrl: restored,
                    useCleaned: true,
                    cleaned: true,
                  };
                })
              : it.galleryImages;
          return {
            ...it,
            ...(p.cleanedDataUrl && !it.cleanedDataUrl
              ? {
                  cleanedDataUrl: p.cleanedDataUrl,
                  useCleaned: true,
                  cleaned: true,
                  cleanNote: p.cleanNote || it.cleanNote || 'Recreated Photo',
                }
              : {}),
            ...(p.secondaryCleanedDataUrl && !it.secondaryCleanedDataUrl
              ? {
                  secondaryCleanedDataUrl: p.secondaryCleanedDataUrl,
                  secondaryUseCleaned: true,
                  secondaryCleaned: true,
                }
              : {}),
            galleryImages: nextGallery,
          };
        })
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [items, pageDocId]);

  function getDisplayImageForItem(item: WorkingCollectionItem): string {
    if (item.useCleaned && item.cleanedDataUrl) return item.cleanedDataUrl;
    if (item.wpSourceUrl) return item.wpSourceUrl;
    if (item.originalDataUrl) return item.originalDataUrl;
    return item.imageUrl;
  }

  function getItemGalleryList(item: WorkingCollectionItem): WorkingProductExtraImage[] {
    if (Array.isArray(item.galleryImages) && item.galleryImages.length > 0) {
      return item.galleryImages;
    }
    return buildInitialGalleryImages(
      item.id,
      item.wpSourceUrl || item.imageUrl || '',
      item.secondaryWpSourceUrl || item.secondaryImageUrl,
      item.alternateImageUrls
    );
  }

  function getDisplaySecondaryImageForItem(item: WorkingCollectionItem): string {
    if (item.secondaryUseCleaned && item.secondaryCleanedDataUrl) return item.secondaryCleanedDataUrl;
    if (item.secondaryWpSourceUrl) return item.secondaryWpSourceUrl;
    if (item.secondaryOriginalDataUrl) return item.secondaryOriginalDataUrl;
    if (item.secondaryImageUrl) return item.secondaryImageUrl;
    if (Array.isArray(item.galleryImages) && item.galleryImages.length > 0) {
      const firstInc = item.galleryImages.find((g) => g.included !== false) || item.galleryImages[0];
      if (firstInc) return getDisplayGalleryImageUrl(firstInc);
    }
    if (Array.isArray(item.alternateImageUrls) && item.alternateImageUrls.length > 1) {
      return item.alternateImageUrls[1] || '';
    }
    return '';
  }

  // Live Gutenberg compilation for Step 3 Preview & Code tab
  const compiledGutenberg = useMemo(() => {
    const finalTitle = rebrandedTitle || originalTitle || 'Curated Collection';
    const previewItems: CollectionProductItem[] = includedItems.map((it, idx) => {
      const secPreviewSrc = getDisplaySecondaryImageForItem(it);
      const galList = getItemGalleryList(it);
      const itemBaseSlug = slugify(it.modelNumber || it.rebrandedName || `item-${idx + 1}`);
      return {
        id: it.id,
        included: true,
        modelNumber: it.modelNumber,
        originalName: it.originalName,
        rebrandedName: it.rebrandedName || it.originalName,
        description: keepDescriptions ? it.description : '',
        features: keepDescriptions ? it.features : [],
        price: it.price,
        imageUrl: it.wpSourceUrl || it.imageUrl || `[upload-to-wp]/${slugify(finalTitle)}-${idx + 1}.jpg`,
        wpMediaId: it.wpMediaId,
        wpSourceUrl:
          it.wpSourceUrl ||
          (it.cleanedDataUrl || it.originalDataUrl
            ? `[will-upload-to-wordpress-media]/${itemBaseSlug}.jpg`
            : it.imageUrl),
        cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
        sourceProductUrl: it.sourceProductUrl || '',
        secondaryImageUrl: secPreviewSrc,
        secondaryWpMediaId: it.secondaryWpMediaId || 0,
        secondaryWpSourceUrl:
          it.secondaryWpSourceUrl ||
          (it.secondaryCleanedDataUrl || it.secondaryOriginalDataUrl
            ? `[will-upload-to-wordpress-media]/${itemBaseSlug}-specs.jpg`
            : secPreviewSrc),
        secondaryCleaned: Boolean((it.secondaryUseCleaned && it.secondaryCleanedDataUrl) || it.secondaryCleaned),
        showSecondaryImage: Boolean(it.showSecondaryImage && secPreviewSrc),
        galleryImages: galList.map((g, gIdx) => ({
          id: g.id,
          imageUrl: g.wpSourceUrl || g.imageUrl || '',
          wpMediaId: g.wpMediaId || 0,
          wpSourceUrl:
            g.wpSourceUrl ||
            (g.cleanedDataUrl || g.originalDataUrl
              ? `[will-upload-to-wordpress-media]/${itemBaseSlug}-view-${gIdx + 2}.jpg`
              : g.imageUrl || ''),
          cleaned: Boolean((g.useCleaned && g.cleanedDataUrl) || g.cleaned),
          included: g.included !== false,
          caption: g.caption || '',
        })),
      };
    });

    if (pageType === 'single' && previewItems.length === 1) {
      const single = previewItems[0];
      return compileGutenbergBlocks({
        brandName: effectiveBrandName,
        brandLogoUrl: effectiveLogoUrl,
        brandLogoWpMediaId: effectiveLogoWpId,
        showBrandLogo,
        showPageHeader,
        pageTheme,
        photoFit,
        siteStyle: siteStyle || undefined,
        primaryColor: effectiveBrandColor,
        rebrandedTitle: finalTitle,
        heroHeadline: heroHeadline || finalTitle,
        editorialIntro: editorialIntro || single.description,
        highlights: single.features,
        specifications: [
          ...(keepModelNumbers && single.modelNumber
            ? [{ label: 'Model Number', value: single.modelNumber }]
            : []),
          ...(pricingMode === 'keep' && single.price
            ? [{ label: 'Price', value: single.price }]
            : pricingMode === 'request_quote'
              ? [{ label: 'Pricing', value: 'Call / Request Pricing' }]
              : []),
        ],
        ctaHeading: ctaHeading || `Inquire with ${effectiveBrandName}`,
        ctaButtonLabel: ctaButtonLabel || 'Request a Quote',
        ctaButtonUrl: ctaButtonUrl || '/contact',
        mediaAssets: single.wpSourceUrl
          ? [
              {
                wpMediaId: single.wpMediaId || 1,
                wpSourceUrl: single.wpSourceUrl,
                altText: single.rebrandedName || finalTitle,
                caption: keepModelNumbers && single.modelNumber ? `Model #: ${single.modelNumber}` : '',
                cleaned: single.cleaned,
              },
            ]
          : [],
      });
    }

    return compileCollectionGutenbergBlocks({
      brandName: effectiveBrandName,
      brandLogoUrl: effectiveLogoUrl,
      brandLogoWpMediaId: effectiveLogoWpId,
      showBrandLogo,
      showPageHeader,
      pageTheme,
      photoFit,
      specSheetDisplay,
      siteStyle: siteStyle || undefined,
      primaryColor: effectiveBrandColor,
      rebrandedTitle: finalTitle,
      heroHeadline: heroHeadline || finalTitle,
      editorialIntro,
      items: previewItems,
      pricingMode,
      keepModelNumbers,
      columnsPerRow,
      ctaHeading: ctaHeading || `Visit ${effectiveBrandName} or Request a Quote`,
      ctaButtonLabel: ctaButtonLabel || 'Request a Quote',
      ctaButtonUrl: ctaButtonUrl || '/contact',
    });
  }, [
    effectiveBrandName,
    effectiveBrandColor,
    effectiveLogoUrl,
    effectiveLogoWpId,
    showBrandLogo,
    showPageHeader,
    pageTheme,
    photoFit,
    specSheetDisplay,
    siteStyle,
    rebrandedTitle,
    originalTitle,
    heroHeadline,
    editorialIntro,
    includedItems,
    keepDescriptions,
    keepModelNumbers,
    pricingMode,
    columnsPerRow,
    pageType,
    ctaHeading,
    ctaButtonLabel,
    ctaButtonUrl,
  ]);

  // =========================================================================
  // Brand Logo Quick Helpers (Inline right inside Step 1)
  // =========================================================================

  const persistLogoToBrandProfile = async (newLogoUrl: string, newMediaId: number, siteNameHint?: string) => {
    setLocalLogoUrl(newLogoUrl);
    setLocalLogoWpId(newMediaId);
    try {
      await saveBrandProfile(
        uid,
        {
          brandName: brandProfile?.brandName || siteNameHint || wpConnection?.siteName || 'Cabella Collections',
          tagline: brandProfile?.tagline || '',
          voiceTone: brandProfile?.voiceTone || 'Luxury Editorial',
          targetAudience: brandProfile?.targetAudience || '',
          valueProposition: brandProfile?.valueProposition || '',
          primaryColor: brandProfile?.primaryColor || '#1D4ED8',
          ctaLabel: brandProfile?.ctaLabel || 'Request a Showroom Quote',
          ctaUrl: brandProfile?.ctaUrl || '/contact',
          logoUrl: newLogoUrl,
          logoWpMediaId: newMediaId,
          forbiddenTerms: brandProfile?.forbiddenTerms || [],
        },
        Boolean(brandProfile)
      );
    } catch {
      // Non-fatal: still usable in current page builder session
    }
  };

  const handlePullLogoFromWp = async () => {
    if (!wpConnection?.siteUrl) {
      onNotify('Verify your WordPress connection under WP Permissions first.', 'error');
      onGoToWordPress();
      return;
    }
    setIsFetchingLogo(true);
    try {
      const resp = await fetch('/api/wp/fetch-logo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username,
          appPassword: effectiveWpPassword,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not detect WordPress site logo.');
      await persistLogoToBrandProfile(data.logoUrl, Number(data.logoWpMediaId || 0), data.siteName);
      setShowBrandLogo(true);
      onNotify('Pulled your company logo from WordPress and saved it to Brand & Logo.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch logo from WordPress.', 'error');
    } finally {
      setIsFetchingLogo(false);
    }
  };

  const handleUploadLogoFile = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    if (!hasWpCredentials || !wpConnection) {
      onNotify('Connect WordPress under WP Permissions first so your logo uploads to WordPress.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      setIsUploadingLogo(true);
      try {
        const resp = await fetch('/api/wp/media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteUrl: wpConnection.siteUrl,
            username: wpConnection.username,
            appPassword: effectiveWpPassword,
            dataUrl,
            filename: `${slugify(effectiveBrandName)}-logo.png`,
            altText: `${effectiveBrandName} Logo`,
            caption: '',
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Logo upload failed.');
        await persistLogoToBrandProfile(data.wpSourceUrl, Number(data.wpMediaId || 0));
        setShowBrandLogo(true);
        onNotify('Uploaded your logo to WordPress Media Library.', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Logo upload failed.', 'error');
      } finally {
        setIsUploadingLogo(false);
        if (logoFileRef.current) logoFileRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  // =========================================================================
  // Step 1: One-Click Import + AI Rebrand of Vendor Page
  // =========================================================================

  const runAiRebrandOnItems = async (params: {
    pageTitle: string;
    pageIntro: string;
    detectedVendor: string;
    stripTerms: string[];
    sourceItems: WorkingCollectionItem[];
    detectedPageType: PageType;
  }) => {
    setIsRebranding(true);
    try {
      const linkedVendor = vendors.find((v) => v.id === selectedVendorId);
      const allStripTerms = Array.from(
        new Set([...params.stripTerms, ...(linkedVendor?.defaultStripTerms || [])])
      );

      const resp = await fetch('/api/ai/rebrand-collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalTitle: params.pageTitle,
          originalCopy: params.pageIntro,
          vendorName: params.detectedVendor,
          vendorStripTerms: allStripTerms,
          brandProfile: brandProfile || {
            brandName: effectiveBrandName,
            voiceTone: 'Luxury Editorial',
            primaryColor: effectiveBrandColor,
            ctaLabel: ctaButtonLabel,
            ctaUrl: ctaButtonUrl,
          },
          items: params.sourceItems.map((it) => ({
            id: it.id,
            modelNumber: it.modelNumber,
            originalName: it.originalName,
            description: it.description,
            features: it.features,
            price: it.price,
          })),
          options: {
            pricingMode,
            keepModelNumbers,
            keepDescriptions,
            customInstructions: customInstructions.trim(),
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI rebranding failed.');

      setRebrandedTitle(data.rebrandedTitle || params.pageTitle);
      setSlug(slugify(data.slug || data.rebrandedTitle || params.pageTitle));
      setHeroHeadline(data.heroHeadline || data.rebrandedTitle || params.pageTitle);
      setEditorialIntro(data.editorialIntro || '');
      setCtaHeading(
        data.ctaHeading || `Visit ${effectiveBrandName} or Request Pricing Today`
      );
      setRemovedVendorTerms(
        Array.isArray(data.detectedVendorTermsRemoved) ? data.detectedVendorTermsRemoved : []
      );

      const aiItemsMap = new Map<
        string,
        {
          modelNumber?: string;
          rebrandedName?: string;
          description?: string;
          features?: string[];
          price?: string;
        }
      >();
      if (Array.isArray(data.items)) {
        for (const aiItem of data.items) {
          if (aiItem?.id) aiItemsMap.set(String(aiItem.id), aiItem);
        }
      }

      const merged: WorkingCollectionItem[] = params.sourceItems.map((src) => {
        const ai = aiItemsMap.get(src.id);
        if (!ai) return src;
        return {
          ...src,
          modelNumber: keepModelNumbers ? ai.modelNumber || src.modelNumber : '',
          rebrandedName: ai.rebrandedName || src.originalName,
          description: keepDescriptions ? ai.description || '' : '',
          features: keepDescriptions && Array.isArray(ai.features) ? ai.features.slice(0, 10) : [],
          price:
            pricingMode === 'hide'
              ? ''
              : pricingMode === 'request_quote'
                ? 'Call / Request Pricing'
                : ai.price || src.price,
        };
      });

      setItems(merged);
      setPageType(params.detectedPageType);
      return merged;
    } finally {
      setIsRebranding(false);
    }
  };

  const handleImportAndRebrandUrl = async (overrideUrl?: string) => {
    const target = (overrideUrl ?? sourceUrl).trim();
    if (!target) {
      onNotify('Paste a vendor webpage URL first (for example: https://suneli.com/collections/toilets).', 'error');
      return;
    }
    if (overrideUrl) setSourceUrl(overrideUrl);

    setStudioError(null);
    setImportProgress('Reading vendor webpage and extracting products...');

    try {
      const scrapeResp = await fetch('/api/vendor/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const scraped = await scrapeResp.json();
      if (!scrapeResp.ok) {
        throw new Error(scraped.error || 'Could not read vendor webpage.');
      }

      const detectedType: PageType =
        scraped.pageType === 'collection' || (Array.isArray(scraped.items) && scraped.items.length > 1)
          ? 'collection'
          : 'single';
      const detectedVendor = String(scraped.detectedVendor || '').trim();
      const detectedTerms: string[] = Array.isArray(scraped.detectedVendorTerms)
        ? scraped.detectedVendorTerms
        : detectedVendor
          ? [detectedVendor]
          : [];

      const rawItems: WorkingCollectionItem[] = (Array.isArray(scraped.items) ? scraped.items : []).map(
        (it: CollectionProductItem & { alternateImageUrls?: string[] }, idx: number) => {
          const itemId = it.id || `item_${idx + 1}`;
          const altUrls = Array.isArray(it.alternateImageUrls)
            ? it.alternateImageUrls.filter(Boolean)
            : it.imageUrl
              ? [it.imageUrl]
              : [];
          const primaryImg = it.imageUrl || altUrls[0] || '';
          const galleryImages = buildInitialGalleryImages(
            itemId,
            primaryImg,
            it.secondaryImageUrl || altUrls[1] || '',
            altUrls
          );
          const firstExtraUrl = galleryImages[0]?.imageUrl || it.secondaryImageUrl || altUrls[1] || '';
          return {
            id: itemId,
            included: true,
            modelNumber: it.modelNumber || '',
            originalName: it.originalName || `Product ${idx + 1}`,
            rebrandedName: it.rebrandedName || it.originalName || `Product ${idx + 1}`,
            description: it.description || '',
            features: Array.isArray(it.features) ? it.features : [],
            price: it.price || '',
            imageUrl: primaryImg,
            alternateImageUrls: altUrls,
            sourceProductUrl: it.sourceProductUrl || '',
            secondaryImageUrl: firstExtraUrl,
            secondaryWpMediaId: 0,
            secondaryWpSourceUrl: '',
            secondaryCleaned: false,
            showSecondaryImage: Boolean(it.showSecondaryImage || firstExtraUrl || galleryImages.length > 0),
            secondaryOriginalDataUrl: null,
            secondaryCleanedDataUrl: null,
            secondaryUseCleaned: false,
            galleryImages,
            wpMediaId: 0,
            wpSourceUrl: '',
            cleaned: false,
            originalDataUrl: null,
            cleanedDataUrl: null,
            useCleaned: false,
          };
        }
      );

      // Default to "Click Photo → Specs Popup" so product cards stay clean & uncluttered
      // (clicking any product image opens all photos + full details & specs in a popup!)
      setSpecSheetDisplay('popup_specs');
      setPreviewActiveImgByItem({});
      setPreviewModalItemId(null);

      // Reset any previous WordPress page ID so importing a new vendor URL always starts as a clean page
      setWpPageId(0);
      setWpEditUrl('');
      setWpPreviewUrl('');
      setPageDocId('');

      setSourceUrl(scraped.sourceUrl || target);
      setVendorName(detectedVendor);
      setVendorStripTerms(detectedTerms);
      setOriginalTitle(scraped.originalTitle || '');
      setOriginalCopy(scraped.originalCopy || '');
      setItems(rawItems);
      setPageType(detectedType);

      if (rawItems.length === 0) {
        setImportProgress(null);
        setStudioError(
          'No product cards were detected on that URL. You can add product items manually in Step 2.'
        );
        setStep(2);
        return;
      }

      setImportProgress(
        `Found ${rawItems.length} product${rawItems.length === 1 ? '' : 's'} — rebranding copy for ${effectiveBrandName}...`
      );

      const mergedItems = await runAiRebrandOnItems({
        pageTitle: scraped.originalTitle || 'Curated Collection',
        pageIntro: scraped.originalCopy || '',
        detectedVendor,
        stripTerms: detectedTerms,
        sourceItems: rawItems,
        detectedPageType: detectedType,
      });

      setImportProgress(null);
      setStep(2);

      if (autoCleanOnImport && mergedItems.length > 0) {
        const extraTotal = mergedItems.reduce(
          (acc, it) => acc + (it.galleryImages?.filter((g) => g.included !== false).length || 0),
          0
        );
        onNotify(
          `Imported ${mergedItems.length} products (${extraTotal} extra photo${extraTotal === 1 ? '' : 's'}) — automatically recreating main photos & cleaning all extra photos...`,
          'info'
        );
        void handleCleanAllPhotos('recreate_showroom', mergedItems, detectedVendor);
      } else {
        onNotify(
          `Imported and rebranded ${rawItems.length} product${rawItems.length === 1 ? '' : 's'} from ${detectedVendor || 'vendor page'}.`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import vendor page.';
      setStudioError(msg);
      onNotify(msg, 'error');
      setImportProgress(null);
    }
  };

  const handleStartManualPage = () => {
    setPageType('collection');
    if (items.length === 0) {
      setItems([
        {
          id: createItemId(),
          included: true,
          modelNumber: '',
          originalName: 'New Product Item',
          rebrandedName: '',
          description: '',
          features: [],
          price: '',
          imageUrl: '',
          wpMediaId: 0,
          wpSourceUrl: '',
          cleaned: false,
          originalDataUrl: null,
          cleanedDataUrl: null,
          useCleaned: false,
        },
      ]);
    }
    setStep(2);
  };

  // =========================================================================
  // Step 2: Image Proxy, AI Logo Removal (Single + Batch), Manual Edit
  // =========================================================================

  const ensureItemOriginalDataUrl = async (item: WorkingCollectionItem): Promise<string> => {
    if (item.originalDataUrl && item.originalDataUrl.startsWith('data:')) {
      return item.originalDataUrl;
    }
    const remoteUrl = item.wpSourceUrl || item.imageUrl;
    if (!remoteUrl) {
      throw new Error('This product does not have a photo yet. Upload a photo first.');
    }
    const resp = await fetch('/api/vendor/fetch-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: remoteUrl }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.dataUrl) {
      throw new Error(data.error || 'Could not download product photo for editing.');
    }
    setItems((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, originalDataUrl: data.dataUrl } : it))
    );
    return data.dataUrl as string;
  };

  const handleCleanSingleItem = async (
    item: WorkingCollectionItem,
    mode:
      | 'remove_logo'
      | 'remove_logo_spec_sheet'
      | 'recreate_showroom'
      | 'recreate_studio_white'
      | 'white_background'
      | 'studio_enhance'
      | 'custom' = 'recreate_showroom',
    instructionOverride?: string,
    vendorNameOverride?: string
  ): Promise<boolean> => {
    const isCurrentlySpecSheet =
      Boolean(item.secondaryImageUrl) && item.imageUrl === item.secondaryImageUrl;
    const effectiveMode =
      (mode === 'remove_logo' || mode === 'recreate_showroom') && isCurrentlySpecSheet
        ? 'remove_logo_spec_sheet'
        : mode === 'remove_logo'
          ? 'recreate_showroom'
          : mode === 'white_background'
            ? 'recreate_studio_white'
            : mode;

    const workingLabel =
      effectiveMode === 'recreate_showroom'
        ? 'Recreating original showroom photo...'
        : effectiveMode === 'recreate_studio_white'
          ? 'Recreating pure white studio photo...'
          : effectiveMode === 'remove_logo_spec_sheet'
            ? 'Cleaning corner logo off spec sheet...'
            : 'Updating photo...';

    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? {
              ...it,
              isCleaning: true,
              cleanNote: workingLabel,
            }
          : it
      )
    );
    try {
      const dataUrl = await ensureItemOriginalDataUrl(item);
      const resp = await fetch('/api/ai/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl,
          mode: effectiveMode,
          vendorName: (vendorNameOverride ?? vendorName).trim(),
          instruction: (instructionOverride ?? logoCleanHint).trim(),
          productContext: {
            productName: item.rebrandedName || item.originalName,
            modelNumber: item.modelNumber,
            description: item.description,
            features: item.features,
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.editedDataUrl) {
        throw new Error(data.error || 'AI photo recreation failed.');
      }
      const badgeLabel =
        effectiveMode === 'recreate_studio_white'
          ? 'Studio White Copy'
          : effectiveMode === 'recreate_showroom' || data.recreated
            ? 'Recreated Photo'
            : effectiveMode === 'remove_logo_spec_sheet'
              ? 'Spec Sheet Cleaned'
              : 'Edited Photo';

      persistEditedPhotoLocally(item, 'primary', data.editedDataUrl, badgeLabel);

      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                originalDataUrl: dataUrl,
                cleanedDataUrl: data.editedDataUrl,
                useCleaned: true,
                cleaned: true,
                wpMediaId: 0,
                wpSourceUrl: '',
                isCleaning: false,
                cleanNote: badgeLabel,
              }
            : it
        )
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Photo update failed.';
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, isCleaning: false, cleanNote: undefined } : it
        )
      );
      onNotify(`${item.modelNumber || item.rebrandedName}: ${msg}`, 'error');
      return false;
    }
  };

  const handleCleanAllPhotos = async (
    mode: 'remove_logo' | 'white_background' | 'recreate_showroom' | 'recreate_studio_white' = 'recreate_showroom',
    itemsOverride?: WorkingCollectionItem[],
    vendorNameOverride?: string
  ) => {
    const normalizedMode =
      mode === 'white_background'
        ? 'recreate_studio_white'
        : mode === 'remove_logo'
          ? 'recreate_showroom'
          : mode;
    const sourceList = itemsOverride ?? items;

    // Pair every included item's main photo AND ALL of its extra gallery / spec-sheet photos
    // so every single image on every card is recreated & logo-cleaned together!
    type CleanTask =
      | { item: WorkingCollectionItem; slot: 'primary' }
      | { item: WorkingCollectionItem; slot: 'secondary' }
      | { item: WorkingCollectionItem; slot: 'gallery'; galleryId: string; indexLabel: number };

    const tasks: CleanTask[] = [];
    for (const it of sourceList) {
      if (!it.included) continue;
      const hasPrimary = Boolean(it.imageUrl || it.originalDataUrl || it.wpSourceUrl);
      const needsPrimary =
        hasPrimary && (normalizedMode === 'recreate_showroom' ? !it.cleanedDataUrl : true);
      if (needsPrimary) {
        tasks.push({ item: it, slot: 'primary' });
      }

      if (specSheetDisplay !== 'hidden') {
        const primaryKey = normalizePhotoUrlKey(it.wpSourceUrl || it.imageUrl || '');
        const galList = getItemGalleryList(it);
        if (galList.length > 0) {
          galList.forEach((g, gIdx) => {
            if (g.included === false) return;
            const gSrc = getDisplayGalleryImageUrl(g);
            if (!gSrc) return;
            if (primaryKey && normalizePhotoUrlKey(gSrc) === primaryKey) return;
            const needsClean = normalizedMode === 'recreate_showroom' ? !g.cleanedDataUrl && !g.cleaned : true;
            if (needsClean) {
              tasks.push({ item: it, slot: 'gallery', galleryId: g.id, indexLabel: gIdx + 2 });
            }
          });
        } else {
          const secUrl = getDisplaySecondaryImageForItem(it);
          const hasDistinctSpec =
            Boolean(secUrl) && (!primaryKey || normalizePhotoUrlKey(secUrl) !== primaryKey);
          const needsSecondary =
            hasDistinctSpec && (normalizedMode === 'recreate_showroom' ? !it.secondaryCleanedDataUrl : true);
          if (needsSecondary) {
            tasks.push({ item: it, slot: 'secondary' });
          }
        }
      }
    }

    const totalCount = tasks.length;
    if (totalCount === 0) {
      onNotify('All included product photos & extra gallery images are already recreated and clean!', 'info');
      return;
    }
    batchCancelRef.current = false;
    setBatchCleanProgress({ current: 0, total: totalCount, label: 'Starting...' });
    let primaryOk = 0;
    let extraOk = 0;

    for (let i = 0; i < tasks.length; i++) {
      if (batchCancelRef.current) break;
      const t = tasks[i];
      const tag = t.item.modelNumber || t.item.rebrandedName || `Item ${i + 1}`;
      setBatchCleanProgress({
        current: i + 1,
        total: totalCount,
        label:
          t.slot === 'primary'
            ? `Main photo: ${tag}`
            : t.slot === 'gallery'
              ? `Photo #${t.indexLabel}: ${tag}`
              : `Spec sheet: ${tag}`,
      });
      if (t.slot === 'primary') {
        const ok = await handleCleanSingleItem(t.item, normalizedMode, undefined, vendorNameOverride);
        if (ok) primaryOk++;
      } else if (t.slot === 'gallery') {
        const ok = await handleCleanGalleryImage(
          t.item,
          t.galleryId,
          'remove_logo_spec_sheet',
          undefined,
          vendorNameOverride
        );
        if (ok) extraOk++;
      } else {
        const ok = await handleCleanSecondaryItem(
          t.item,
          'remove_logo_spec_sheet',
          undefined,
          vendorNameOverride
        );
        if (ok) extraOk++;
      }
    }

    setBatchCleanProgress(null);
    const totalOk = primaryOk + extraOk;
    onNotify(
      batchCancelRef.current
        ? `Stopped after updating ${primaryOk} main photo${primaryOk === 1 ? '' : 's'} and ${extraOk} extra photo${extraOk === 1 ? '' : 's'}.`
        : `Done! Recreated ${primaryOk} main photo${primaryOk === 1 ? '' : 's'} and cleaned ${extraOk} extra photo${extraOk === 1 ? '' : 's'} / spec sheet${extraOk === 1 ? '' : 's'} (zero vendor logos).`,
      totalOk > 0 ? 'success' : 'info'
    );
  };

  const handleRecreateItemAndSpec = async (
    item: WorkingCollectionItem,
    mode: 'recreate_showroom' | 'recreate_studio_white' = 'recreate_showroom'
  ) => {
    await handleCleanSingleItem(item, mode);
    const primaryKey = normalizePhotoUrlKey(item.wpSourceUrl || item.imageUrl || '');
    const galList = getItemGalleryList(item);
    if (galList.length > 0) {
      for (const g of galList) {
        if (g.included === false) continue;
        const gSrc = getDisplayGalleryImageUrl(g);
        if (!gSrc) continue;
        if (primaryKey && normalizePhotoUrlKey(gSrc) === primaryKey) continue;
        if (!g.cleanedDataUrl && !g.cleaned) {
          await handleCleanGalleryImage(item, g.id, 'remove_logo_spec_sheet');
        }
      }
      return;
    }
    const secUrl = getDisplaySecondaryImageForItem(item);
    const hasDistinctSpec =
      Boolean(secUrl) && (!primaryKey || normalizePhotoUrlKey(secUrl) !== primaryKey);
    if (hasDistinctSpec && !item.secondaryCleanedDataUrl) {
      await handleCleanSecondaryItem(item, 'remove_logo_spec_sheet');
    }
  };

  const ensureGalleryImageOriginalDataUrl = async (
    item: WorkingCollectionItem,
    galleryId: string
  ): Promise<{ dataUrl: string; entry: WorkingProductExtraImage }> => {
    const galList = getItemGalleryList(item);
    const entry = galList.find((g) => g.id === galleryId);
    if (!entry) {
      throw new Error('Extra product photo not found.');
    }
    if (entry.originalDataUrl && entry.originalDataUrl.startsWith('data:')) {
      return { dataUrl: entry.originalDataUrl, entry };
    }
    const remoteUrl = entry.wpSourceUrl || entry.imageUrl || '';
    if (!remoteUrl) {
      throw new Error('This extra photo does not have a source image.');
    }
    if (remoteUrl.startsWith('data:')) {
      return { dataUrl: remoteUrl, entry };
    }
    const resp = await fetch('/api/vendor/fetch-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: remoteUrl }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.dataUrl) {
      throw new Error(data.error || 'Could not download extra product photo for editing.');
    }
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== item.id) return it;
        const currentGal = getItemGalleryList(it);
        return {
          ...it,
          galleryImages: currentGal.map((g) =>
            g.id === galleryId ? { ...g, originalDataUrl: data.dataUrl } : g
          ),
        };
      })
    );
    return { dataUrl: data.dataUrl as string, entry: { ...entry, originalDataUrl: data.dataUrl } };
  };

  const handleCleanGalleryImage = async (
    item: WorkingCollectionItem,
    galleryId: string,
    modeOverride:
      | 'remove_logo_spec_sheet'
      | 'remove_logo'
      | 'recreate_showroom'
      | 'white_background'
      | 'studio_enhance'
      | 'custom' = 'remove_logo_spec_sheet',
    instructionOverride?: string,
    vendorNameOverride?: string
  ): Promise<boolean> => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== item.id) return it;
        const currentGal = getItemGalleryList(it);
        return {
          ...it,
          galleryImages: currentGal.map((g) =>
            g.id === galleryId ? { ...g, isCleaning: true } : g
          ),
        };
      })
    );
    try {
      const { dataUrl, entry } = await ensureGalleryImageOriginalDataUrl(item, galleryId);
      const resp = await fetch('/api/ai/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl,
          mode: modeOverride,
          vendorName: (vendorNameOverride ?? vendorName).trim(),
          instruction: (instructionOverride ?? logoCleanHint).trim(),
          productContext: {
            productName: item.rebrandedName || item.originalName,
            modelNumber: item.modelNumber,
            description: item.description,
            features: item.features,
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.editedDataUrl) {
        throw new Error(data.error || 'AI logo cleanup failed on extra photo.');
      }
      persistGalleryPhotoLocally(item.id, galleryId, entry.imageUrl || '', data.editedDataUrl, 'Extra Photo Cleaned');

      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== item.id) return it;
          const currentGal = getItemGalleryList(it);
          const nextGal = currentGal.map((g) =>
            g.id === galleryId
              ? {
                  ...g,
                  originalDataUrl: dataUrl,
                  cleanedDataUrl: data.editedDataUrl,
                  useCleaned: true,
                  cleaned: true,
                  wpMediaId: 0,
                  wpSourceUrl: '',
                  isCleaning: false,
                }
              : g
          );
          const matchesSecondary =
            currentGal[0]?.id === galleryId ||
            (Boolean(it.secondaryImageUrl) &&
              normalizePhotoUrlKey(it.secondaryImageUrl || '') === normalizePhotoUrlKey(entry.imageUrl || ''));
          return {
            ...it,
            galleryImages: nextGal,
            ...(matchesSecondary
              ? {
                  secondaryOriginalDataUrl: dataUrl,
                  secondaryCleanedDataUrl: data.editedDataUrl,
                  secondaryUseCleaned: true,
                  secondaryCleaned: true,
                  secondaryWpMediaId: 0,
                  secondaryWpSourceUrl: '',
                  showSecondaryImage: true,
                }
              : {}),
          };
        })
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Extra photo cleanup failed.';
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== item.id) return it;
          const currentGal = getItemGalleryList(it);
          return {
            ...it,
            galleryImages: currentGal.map((g) =>
              g.id === galleryId ? { ...g, isCleaning: false } : g
            ),
          };
        })
      );
      onNotify(`${item.modelNumber || item.rebrandedName} extra photo: ${msg}`, 'error');
      return false;
    }
  };

  const handleToggleGalleryImage = (itemId: string, galleryId: string, included: boolean) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const currentGal = getItemGalleryList(it);
        const nextGal = currentGal.map((g) => (g.id === galleryId ? { ...g, included } : g));
        const anyIncluded = nextGal.some((g) => g.included !== false);
        return {
          ...it,
          galleryImages: nextGal,
          showSecondaryImage: anyIncluded,
        };
      })
    );
  };

  const handleRemoveGalleryImage = (itemId: string, galleryId: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const currentGal = getItemGalleryList(it);
        const nextGal = currentGal.filter((g) => g.id !== galleryId);
        const firstNext = nextGal.find((g) => g.included !== false) || nextGal[0];
        return {
          ...it,
          galleryImages: nextGal,
          secondaryImageUrl: firstNext?.imageUrl || '',
          secondaryWpMediaId: firstNext?.wpMediaId || 0,
          secondaryWpSourceUrl: firstNext?.wpSourceUrl || '',
          secondaryOriginalDataUrl: firstNext?.originalDataUrl || null,
          secondaryCleanedDataUrl: firstNext?.cleanedDataUrl || null,
          secondaryUseCleaned: Boolean(firstNext?.useCleaned),
          secondaryCleaned: Boolean(firstNext?.cleaned),
          showSecondaryImage: nextGal.some((g) => g.included !== false),
        };
      })
    );
  };

  const handlePromoteGalleryImageToMain = (itemId: string, galleryId: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const currentGal = getItemGalleryList(it);
        const idx = currentGal.findIndex((g) => g.id === galleryId);
        if (idx < 0) return it;
        const chosen = currentGal[idx];
        const prevMainAsGallery: WorkingProductExtraImage = {
          id: chosen.id,
          imageUrl: it.imageUrl || it.wpSourceUrl || '',
          wpMediaId: it.wpMediaId || 0,
          wpSourceUrl: it.wpSourceUrl || '',
          cleaned: Boolean(it.cleaned),
          included: true,
          caption: '',
          originalDataUrl: it.originalDataUrl || null,
          cleanedDataUrl: it.cleanedDataUrl || null,
          useCleaned: Boolean(it.useCleaned && it.cleanedDataUrl),
          isCleaning: false,
        };
        const nextGal = currentGal.map((g, i) => (i === idx ? prevMainAsGallery : g));
        const firstGal = nextGal[0];
        return {
          ...it,
          imageUrl: chosen.imageUrl || chosen.wpSourceUrl || it.imageUrl,
          wpMediaId: chosen.wpMediaId || 0,
          wpSourceUrl: chosen.wpSourceUrl || '',
          originalDataUrl: chosen.originalDataUrl || null,
          cleanedDataUrl: chosen.cleanedDataUrl || null,
          useCleaned: Boolean(chosen.useCleaned && chosen.cleanedDataUrl),
          cleaned: Boolean(chosen.cleaned),
          cleanNote: chosen.cleaned ? 'Recreated Photo' : undefined,
          galleryImages: nextGal,
          secondaryImageUrl: firstGal?.imageUrl || '',
          secondaryWpMediaId: firstGal?.wpMediaId || 0,
          secondaryWpSourceUrl: firstGal?.wpSourceUrl || '',
          secondaryOriginalDataUrl: firstGal?.originalDataUrl || null,
          secondaryCleanedDataUrl: firstGal?.cleanedDataUrl || null,
          secondaryUseCleaned: Boolean(firstGal?.useCleaned && firstGal?.cleanedDataUrl),
          secondaryCleaned: Boolean(firstGal?.cleaned),
          showSecondaryImage: nextGal.some((g) => g.included !== false),
        };
      })
    );
    onNotify('Moved that photo to the Main Product Photo slot (previous main moved underneath).', 'info');
  };

  const ensureItemSecondaryOriginalDataUrl = async (item: WorkingCollectionItem): Promise<string> => {
    if (item.secondaryOriginalDataUrl && item.secondaryOriginalDataUrl.startsWith('data:')) {
      return item.secondaryOriginalDataUrl;
    }
    const remoteUrl =
      item.secondaryWpSourceUrl ||
      item.secondaryImageUrl ||
      (Array.isArray(item.alternateImageUrls) && item.alternateImageUrls[1]) ||
      '';
    if (!remoteUrl) {
      throw new Error('This product does not have a 2nd / spec sheet photo yet.');
    }
    if (remoteUrl.startsWith('data:')) return remoteUrl;
    const resp = await fetch('/api/vendor/fetch-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: remoteUrl }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.dataUrl) {
      throw new Error(data.error || 'Could not download spec sheet photo for editing.');
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? { ...it, secondaryOriginalDataUrl: data.dataUrl, secondaryImageUrl: it.secondaryImageUrl || remoteUrl }
          : it
      )
    );
    return data.dataUrl as string;
  };

  const handleCleanSecondaryItem = async (
    item: WorkingCollectionItem,
    modeOverride:
      | 'remove_logo_spec_sheet'
      | 'remove_logo'
      | 'white_background'
      | 'studio_enhance'
      | 'custom' = 'remove_logo_spec_sheet',
    instructionOverride?: string,
    vendorNameOverride?: string
  ): Promise<boolean> => {
    setItems((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, isCleaningSecondary: true } : it))
    );
    try {
      const dataUrl = await ensureItemSecondaryOriginalDataUrl(item);
      const resp = await fetch('/api/ai/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl,
          mode: modeOverride,
          vendorName: (vendorNameOverride ?? vendorName).trim(),
          instruction: (instructionOverride ?? logoCleanHint).trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.editedDataUrl) {
        throw new Error(data.error || 'AI logo removal failed on spec sheet.');
      }
      persistEditedPhotoLocally(item, 'secondary', data.editedDataUrl, 'Spec Sheet Cleaned');
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== item.id) return it;
          const secKey = normalizePhotoUrlKey(it.secondaryImageUrl || '');
          const syncedGallery = Array.isArray(it.galleryImages)
            ? it.galleryImages.map((g, gIdx) =>
                gIdx === 0 || (secKey && normalizePhotoUrlKey(g.imageUrl) === secKey)
                  ? {
                      ...g,
                      originalDataUrl: dataUrl,
                      cleanedDataUrl: data.editedDataUrl,
                      useCleaned: true,
                      cleaned: true,
                      wpMediaId: 0,
                      wpSourceUrl: '',
                    }
                  : g
              )
            : it.galleryImages;
          return {
            ...it,
            secondaryOriginalDataUrl: dataUrl,
            secondaryCleanedDataUrl: data.editedDataUrl,
            secondaryUseCleaned: true,
            secondaryCleaned: true,
            secondaryWpMediaId: 0,
            secondaryWpSourceUrl: '',
            showSecondaryImage: true,
            isCleaningSecondary: false,
            galleryImages: syncedGallery,
          };
        })
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Spec sheet logo removal failed.';
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, isCleaningSecondary: false } : it))
      );
      onNotify(`${item.modelNumber || item.rebrandedName} spec sheet: ${msg}`, 'error');
      return false;
    }
  };

  const handleCleanAllSecondaryPhotos = async (instructionOverride?: string, forceAll = false) => {
    type ExtraTask =
      | { item: WorkingCollectionItem; kind: 'gallery'; galleryId: string; indexLabel: number }
      | { item: WorkingCollectionItem; kind: 'secondary' };
    const tasks: ExtraTask[] = [];

    for (const it of items) {
      if (!it.included) continue;
      const primaryKey = normalizePhotoUrlKey(it.wpSourceUrl || it.imageUrl || '');
      const galList = getItemGalleryList(it);
      if (galList.length > 0) {
        galList.forEach((g, gIdx) => {
          if (g.included === false) return;
          const gSrc = getDisplayGalleryImageUrl(g);
          if (!gSrc) return;
          if (primaryKey && normalizePhotoUrlKey(gSrc) === primaryKey) return;
          if (forceAll || (!g.cleanedDataUrl && !g.cleaned)) {
            tasks.push({ item: it, kind: 'gallery', galleryId: g.id, indexLabel: gIdx + 2 });
          }
        });
      } else {
        const sec = getDisplaySecondaryImageForItem(it);
        const isDistinct = Boolean(sec) && (!primaryKey || normalizePhotoUrlKey(sec) !== primaryKey);
        if (isDistinct && (forceAll || !it.secondaryCleanedDataUrl)) {
          tasks.push({ item: it, kind: 'secondary' });
        }
      }
    }

    if (tasks.length === 0) {
      onNotify('All included extra photos & spec sheets are already cleaned!', 'info');
      return;
    }
    batchCancelRef.current = false;
    setBatchCleanProgress({ current: 0, total: tasks.length, label: 'Cleaning extra photos...' });
    let cleanedOk = 0;
    for (let i = 0; i < tasks.length; i++) {
      if (batchCancelRef.current) break;
      const t = tasks[i];
      const tag = t.item.modelNumber || t.item.rebrandedName || `Item ${i + 1}`;
      setBatchCleanProgress({
        current: i + 1,
        total: tasks.length,
        label: t.kind === 'gallery' ? `Photo #${t.indexLabel}: ${tag}` : `Spec sheet: ${tag}`,
      });
      const ok =
        t.kind === 'gallery'
          ? await handleCleanGalleryImage(t.item, t.galleryId, 'remove_logo_spec_sheet', instructionOverride)
          : await handleCleanSecondaryItem(t.item, 'remove_logo_spec_sheet', instructionOverride);
      if (ok) cleanedOk++;
    }
    setBatchCleanProgress(null);
    onNotify(
      `Removed vendor logos & headers from ${cleanedOk} of ${tasks.length} extra photos / spec sheets.`,
      cleanedOk > 0 ? 'success' : 'info'
    );
  };

  const handleToggleAllSecondaryImages = (show: boolean) => {
    setItems((prev) =>
      prev.map((it) => {
        const galList = getItemGalleryList(it);
        const hasAny = galList.length > 0 || Boolean(getDisplaySecondaryImageForItem(it));
        if (!hasAny) return it;
        return {
          ...it,
          secondaryImageUrl:
            it.secondaryImageUrl ||
            galList[0]?.imageUrl ||
            (Array.isArray(it.alternateImageUrls) ? it.alternateImageUrls[1] || '' : ''),
          showSecondaryImage: show,
          galleryImages: galList.map((g) => ({ ...g, included: show })),
        };
      })
    );
    onNotify(
      show
        ? specSheetDisplay === 'hover'
          ? 'Turned ON Hover-to-Reveal Spec Sheet behind every product photo.'
          : specSheetDisplay === 'gallery_below'
            ? 'Turned ON Extra Photos underneath every main product photo.'
            : 'Turned ON Extra Photos / Spec Sheets below every product card.'
        : 'Hid extra photos / spec sheets from product cards.',
      'info'
    );
  };

  const handleSelectSpecSheetDisplay = (mode: SpecSheetDisplayMode) => {
    setSpecSheetDisplay(mode);
    if (mode !== 'hidden') {
      setItems((prev) => {
        const anyEnabled = prev.some(
          (it) =>
            it.showSecondaryImage ||
            (Array.isArray(it.galleryImages) && it.galleryImages.some((g) => g.included !== false))
        );
        if (anyEnabled) return prev;
        return prev.map((it) => {
          const galList = getItemGalleryList(it);
          const sec = getDisplaySecondaryImageForItem(it);
          if (!sec && galList.length === 0) return it;
          return {
            ...it,
            secondaryImageUrl: it.secondaryImageUrl || sec,
            showSecondaryImage: true,
            galleryImages: galList.map((g) => ({ ...g, included: true })),
          };
        });
      });
    }
  };

  const handleOpenManualCleaner = async (
    item: WorkingCollectionItem,
    targetSlot: 'primary' | 'secondary' | 'gallery' = 'primary',
    galleryImageId?: string
  ) => {
    const loadKey =
      targetSlot === 'gallery' && galleryImageId
        ? `${item.id}:gallery:${galleryImageId}`
        : targetSlot === 'secondary'
          ? `${item.id}:secondary`
          : item.id;
    setLoadingManualId(loadKey);
    try {
      if (targetSlot === 'gallery' && galleryImageId) {
        const { dataUrl: origDataUrl, entry } = await ensureGalleryImageOriginalDataUrl(
          item,
          galleryImageId
        );
        const activeDataUrl =
          entry.useCleaned && entry.cleanedDataUrl ? entry.cleanedDataUrl : origDataUrl;
        setManualCleanItem({
          itemId: item.id,
          targetSlot: 'gallery',
          galleryImageId,
          filename: `${slugify(item.modelNumber || item.rebrandedName || 'product')}-photo.jpg`,
          dataUrl: activeDataUrl,
          originalDataUrl: origDataUrl,
        });
      } else if (targetSlot === 'secondary') {
        const origDataUrl = await ensureItemSecondaryOriginalDataUrl(item);
        const activeDataUrl =
          item.secondaryUseCleaned && item.secondaryCleanedDataUrl
            ? item.secondaryCleanedDataUrl
            : origDataUrl;
        setManualCleanItem({
          itemId: item.id,
          targetSlot: 'secondary',
          filename: `${slugify(item.modelNumber || item.rebrandedName || 'product')}-specs.jpg`,
          dataUrl: activeDataUrl,
          originalDataUrl: origDataUrl,
        });
      } else {
        const origDataUrl = await ensureItemOriginalDataUrl(item);
        const activeDataUrl =
          item.useCleaned && item.cleanedDataUrl ? item.cleanedDataUrl : origDataUrl;
        setManualCleanItem({
          itemId: item.id,
          targetSlot: 'primary',
          filename: `${slugify(item.modelNumber || item.rebrandedName || 'product')}.jpg`,
          dataUrl: activeDataUrl,
          originalDataUrl: origDataUrl,
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not open photo editor.', 'error');
    } finally {
      setLoadingManualId(null);
    }
  };

  const handleApplyManualClean = (
    editedDataUrl: string,
    options?: { advance?: 'next' | 'prev' }
  ) => {
    if (!manualCleanItem) return;
    const savedItemId = manualCleanItem.itemId;
    const slot = manualCleanItem.targetSlot;
    const galleryId = manualCleanItem.galleryImageId;
    const targetItemObj = items.find((it) => it.id === savedItemId);

    if (targetItemObj) {
      if (slot === 'gallery' && galleryId) {
        const entry = getItemGalleryList(targetItemObj).find((g) => g.id === galleryId);
        persistGalleryPhotoLocally(
          savedItemId,
          galleryId,
          entry?.imageUrl || '',
          editedDataUrl,
          'Extra Photo Cleaned'
        );
      } else {
        persistEditedPhotoLocally(
          targetItemObj,
          slot === 'secondary' ? 'secondary' : 'primary',
          editedDataUrl,
          slot === 'secondary' ? 'Spec Sheet Cleaned' : 'Recreated Photo'
        );
      }
    }

    const updatedItems = items.map((it) => {
      if (it.id !== savedItemId) return it;
      if (slot === 'gallery' && galleryId) {
        const currentGal = getItemGalleryList(it);
        const targetEntry = currentGal.find((g) => g.id === galleryId);
        const nextGal = currentGal.map((g) =>
          g.id === galleryId
            ? {
                ...g,
                cleanedDataUrl: editedDataUrl,
                useCleaned: true,
                cleaned: true,
                wpMediaId: 0,
                wpSourceUrl: '',
              }
            : g
        );
        const matchesSecondary =
          currentGal[0]?.id === galleryId ||
          (Boolean(it.secondaryImageUrl) &&
            normalizePhotoUrlKey(it.secondaryImageUrl || '') ===
              normalizePhotoUrlKey(targetEntry?.imageUrl || ''));
        return {
          ...it,
          galleryImages: nextGal,
          ...(matchesSecondary
            ? {
                secondaryCleanedDataUrl: editedDataUrl,
                secondaryUseCleaned: true,
                secondaryCleaned: true,
                secondaryWpMediaId: 0,
                secondaryWpSourceUrl: '',
                showSecondaryImage: true,
              }
            : {}),
        };
      }
      if (slot === 'secondary') {
        const secKey = normalizePhotoUrlKey(it.secondaryImageUrl || '');
        const syncedGal = Array.isArray(it.galleryImages)
          ? it.galleryImages.map((g, gIdx) =>
              gIdx === 0 || (secKey && normalizePhotoUrlKey(g.imageUrl) === secKey)
                ? {
                    ...g,
                    cleanedDataUrl: editedDataUrl,
                    useCleaned: true,
                    cleaned: true,
                    wpMediaId: 0,
                    wpSourceUrl: '',
                  }
                : g
            )
          : it.galleryImages;
        return {
          ...it,
          secondaryCleanedDataUrl: editedDataUrl,
          secondaryUseCleaned: true,
          secondaryCleaned: true,
          secondaryWpMediaId: 0,
          secondaryWpSourceUrl: '',
          showSecondaryImage: true,
          galleryImages: syncedGal,
        };
      }
      return {
        ...it,
        cleanedDataUrl: editedDataUrl,
        useCleaned: true,
        cleaned: true,
        wpMediaId: 0,
        wpSourceUrl: '',
        cleanNote: 'Recreated Photo',
      };
    });
    setItems(updatedItems);

    if (options?.advance && slot === 'primary') {
      const editableList = updatedItems.filter(
        (it) => it.included && Boolean(it.cleanedDataUrl || it.originalDataUrl || it.wpSourceUrl || it.imageUrl)
      );
      const currIdx = editableList.findIndex((it) => it.id === savedItemId);
      const nextIdx = options.advance === 'next' ? currIdx + 1 : currIdx - 1;
      const targetItem = editableList[nextIdx];
      if (targetItem) {
        onNotify('Saved photo changes — loading next product photo...', 'success');
        void handleOpenManualCleaner(targetItem, 'primary');
        return;
      }
    }

    setManualCleanItem(null);
    onNotify(
      slot === 'gallery'
        ? 'Saved your extra product photo changes.'
        : slot === 'secondary'
          ? 'Saved your spec sheet photo changes.'
          : 'Saved your photo changes.',
      'success'
    );
  };

  const handleSwapPrimaryAndSecondary = (itemId: string) => {
    const target = items.find((it) => it.id === itemId);
    if (target) {
      const galList = getItemGalleryList(target);
      if (galList.length > 0) {
        handlePromoteGalleryImageToMain(itemId, galList[0].id);
        return;
      }
    }
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const currSecUrl =
          it.secondaryImageUrl ||
          (Array.isArray(it.alternateImageUrls) ? it.alternateImageUrls[1] || '' : '');
        if (!currSecUrl) return it;
        return {
          ...it,
          imageUrl: currSecUrl,
          originalDataUrl: it.secondaryOriginalDataUrl || null,
          cleanedDataUrl: it.secondaryCleanedDataUrl || null,
          useCleaned: Boolean(it.secondaryUseCleaned && it.secondaryCleanedDataUrl),
          cleaned: Boolean(it.secondaryCleaned),
          wpMediaId: it.secondaryWpMediaId || 0,
          wpSourceUrl: it.secondaryWpSourceUrl || '',
          cleanNote: it.secondaryCleaned ? 'Recreated Photo' : undefined,
          secondaryImageUrl: it.imageUrl,
          secondaryOriginalDataUrl: it.originalDataUrl || null,
          secondaryCleanedDataUrl: it.cleanedDataUrl || null,
          secondaryUseCleaned: Boolean(it.useCleaned && it.cleanedDataUrl),
          secondaryCleaned: Boolean(it.cleaned),
          secondaryWpMediaId: it.wpMediaId || 0,
          secondaryWpSourceUrl: it.wpSourceUrl || '',
          showSecondaryImage: true,
        };
      })
    );
    onNotify('Swapped Main Photo and Spec Sheet / 2nd Photo.', 'info');
  };

  const handleSelectVendorAngle = (itemId: string, newUrl: string) => {
    const target = items.find((it) => it.id === itemId);
    if (target && target.imageUrl === newUrl && target.cleanedDataUrl) {
      // Already on this angle with a recreated/edited photo — keep it intact!
      handleUpdateItem(itemId, { useCleaned: true });
      return;
    }
    // If clicking an angle that is currently in the extra gallery, promote it cleanly so zero photos are duplicated or lost!
    const normNew = normalizePhotoUrlKey(newUrl);
    if (target) {
      const galList = getItemGalleryList(target);
      const matchingGal = galList.find((g) => normalizePhotoUrlKey(g.imageUrl) === normNew);
      if (matchingGal) {
        handlePromoteGalleryImageToMain(itemId, matchingGal.id);
        return;
      }
      if (target.secondaryImageUrl && normalizePhotoUrlKey(target.secondaryImageUrl) === normNew) {
        handleSwapPrimaryAndSecondary(itemId);
        return;
      }
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              imageUrl: newUrl,
              originalDataUrl: null,
              cleanedDataUrl: null,
              useCleaned: false,
              cleaned: false,
              wpMediaId: 0,
              wpSourceUrl: '',
              cleanNote: undefined,
            }
          : it
      )
    );
    // If this angle URL was previously recreated/cleaned, restore that clean version automatically
    const angleKey = `src:${newUrl.trim()}:primary`;
    void loadLocalImage(angleKey).then((rec) => {
      if (!rec?.dataUrl || rec.cleanNote === 'Spec Sheet Cleaned') return;
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId && it.imageUrl === newUrl
            ? {
                ...it,
                cleanedDataUrl: rec.dataUrl,
                useCleaned: true,
                cleaned: true,
                cleanNote: rec.cleanNote || 'Recreated Photo',
              }
            : it
        )
      );
    });
  };

  const handleUploadItemPhoto = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/') || !uploadTargetItemId) return;
    const targetId = uploadTargetItemId;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      const targetItemObj = items.find((it) => it.id === targetId);
      if (targetItemObj) {
        persistEditedPhotoLocally(targetItemObj, 'primary', dataUrl, 'Uploaded Photo');
      }
      setItems((prev) =>
        prev.map((it) =>
          it.id === targetId
            ? {
                ...it,
                originalDataUrl: dataUrl,
                cleanedDataUrl: dataUrl,
                useCleaned: true,
                cleaned: true,
                wpMediaId: 0,
                wpSourceUrl: '',
                cleanNote: 'Uploaded Photo',
              }
            : it
        )
      );
      if (itemFileInputRef.current) itemFileInputRef.current.value = '';
      setUploadTargetItemId(null);
    };
    reader.readAsDataURL(file);
  };

  const handleUploadSecondaryPhoto = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/') || !uploadSecondaryTargetId) return;
    const targetId = uploadSecondaryTargetId;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== targetId) return it;
          const currentGal = getItemGalleryList(it);
          const newEntry: WorkingProductExtraImage = {
            id: `${targetId}_up_${Date.now()}`,
            imageUrl: '',
            wpMediaId: 0,
            wpSourceUrl: '',
            cleaned: false,
            included: true,
            caption: file.name.replace(/\.[^.]+$/, ''),
            originalDataUrl: dataUrl,
            cleanedDataUrl: null,
            useCleaned: false,
            isCleaning: false,
          };
          const nextGal =
            currentGal.length > 0 ? [newEntry, ...currentGal.slice(1)].slice(0, 7) : [newEntry];
          return {
            ...it,
            secondaryOriginalDataUrl: dataUrl,
            secondaryCleanedDataUrl: null,
            secondaryUseCleaned: false,
            secondaryCleaned: false,
            secondaryWpMediaId: 0,
            secondaryWpSourceUrl: '',
            showSecondaryImage: true,
            galleryImages: nextGal,
          };
        })
      );
      if (secondaryFileInputRef.current) secondaryFileInputRef.current.value = '';
      setUploadSecondaryTargetId(null);
      onNotify('Attached 2nd / spec sheet photo to product.', 'success');
    };
    reader.readAsDataURL(file);
  };

  const handleUploadGalleryPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0 || !uploadGalleryTargetId) return;
    const targetId = uploadGalleryTargetId;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;

    const readFileAsDataUrl = (f: File) =>
      new Promise<{ dataUrl: string; name: string }>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve({ dataUrl: String(r.result || ''), name: f.name });
        r.onerror = () => reject(new Error('File read failed'));
        r.readAsDataURL(f);
      });

    try {
      const results = await Promise.all(imageFiles.slice(0, 7).map(readFileAsDataUrl));
      const addedEntries: WorkingProductExtraImage[] = results
        .filter((r) => Boolean(r.dataUrl))
        .map((r, idx) => ({
          id: `${targetId}_gal_${Date.now()}_${idx}`,
          imageUrl: '',
          wpMediaId: 0,
          wpSourceUrl: '',
          cleaned: false,
          included: true,
          caption: r.name.replace(/\.[^.]+$/, ''),
          originalDataUrl: r.dataUrl,
          cleanedDataUrl: null,
          useCleaned: false,
          isCleaning: false,
        }));

      if (addedEntries.length > 0) {
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== targetId) return it;
            const currentGal = getItemGalleryList(it);
            const mergedGal = [...currentGal, ...addedEntries].slice(0, 7);
            return {
              ...it,
              galleryImages: mergedGal,
              showSecondaryImage: true,
            };
          })
        );
        if (specSheetDisplay === 'hidden') {
          setSpecSheetDisplay('gallery_below');
        }
        onNotify(
          `Added ${addedEntries.length} extra photo${addedEntries.length === 1 ? '' : 's'} under product.`,
          'success'
        );
      }
    } catch {
      onNotify('Could not read one or more uploaded images.', 'error');
    } finally {
      if (galleryFileInputRef.current) galleryFileInputRef.current.value = '';
      setUploadGalleryTargetId(null);
    }
  };

  // Extract specs/dimensions/finishes directly from product & spec-sheet photos using Gemini Vision
  const handleExtractSpecsFromPhotos = async (singleItemId?: string) => {
    const targets = singleItemId
      ? items.filter((it) => it.id === singleItemId)
      : items.filter((it) => it.included);
    if (targets.length === 0) return;

    setStudioError(null);
    if (singleItemId) {
      setItems((prev) =>
        prev.map((it) => (it.id === singleItemId ? { ...it, isExtractingSpecs: true } : it))
      );
    } else {
      setIsExtractingAllSpecs(true);
    }

    // Save undo snapshot before mutating specs
    setRevisionUndoSnapshot({
      rebrandedTitle,
      heroHeadline,
      editorialIntro,
      ctaHeading,
      items: items.map((it) => ({ ...it, features: [...it.features] })),
    });

    try {
      const linkedVendor = vendors.find((v) => v.id === selectedVendorId);
      const allStripTerms = Array.from(
        new Set([...vendorStripTerms, ...(linkedVendor?.defaultStripTerms || [])])
      );
      const resp = await fetch('/api/ai/extract-specs-from-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: targets.map((it) => ({
            id: it.id,
            modelNumber: it.modelNumber,
            originalName: it.originalName,
            rebrandedName: it.rebrandedName,
            description: it.description,
            features: it.features,
            imageUrl: it.wpSourceUrl || it.imageUrl,
            secondaryImageUrl: getDisplaySecondaryImageForItem(it),
            alternateImageUrls: it.alternateImageUrls || [],
          })),
          vendorName: vendorName.trim(),
          vendorStripTerms: allStripTerms,
          brandProfile: {
            brandName: effectiveBrandName,
            voiceTone: brandProfile?.voiceTone || 'Luxury Editorial',
            forbiddenTerms: brandProfile?.forbiddenTerms || [],
          },
          customRequest: revisionPrompt.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not read specs from product photos.');

      const resultMap = new Map<
        string,
        { description: string; features: string[]; specSheetImageIndex: number; summaryNote: string }
      >();
      if (Array.isArray(data.results)) {
        for (const r of data.results) {
          if (r?.id) resultMap.set(String(r.id), r);
        }
      }

      setKeepDescriptions(true);
      setItems((prev) =>
        prev.map((it) => {
          const r = resultMap.get(it.id);
          if (!r) return it.id === singleItemId ? { ...it, isExtractingSpecs: false } : it;
          const detectedSecUrl =
            r.specSheetImageIndex >= 0 && Array.isArray(it.alternateImageUrls)
              ? it.alternateImageUrls[r.specSheetImageIndex] || it.secondaryImageUrl || ''
              : it.secondaryImageUrl || '';
          return {
            ...it,
            description: r.description || it.description,
            features: r.features.length > 0 ? r.features.slice(0, 12) : it.features,
            secondaryImageUrl: detectedSecUrl || it.secondaryImageUrl,
            isExtractingSpecs: false,
          };
        })
      );

      const summary =
        singleItemId && resultMap.get(singleItemId)?.summaryNote
          ? resultMap.get(singleItemId)!.summaryNote
          : `Read specs, finishes, and dimensions from product & spec-sheet photos across ${resultMap.size} item${resultMap.size === 1 ? '' : 's'}.`;
      setLastRevisionSummary(summary);
      onNotify(summary, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI vision spec scan failed.';
      setStudioError(msg);
      onNotify(msg, 'error');
      if (singleItemId) {
        setItems((prev) =>
          prev.map((it) => (it.id === singleItemId ? { ...it, isExtractingSpecs: false } : it))
        );
      }
    } finally {
      setIsExtractingAllSpecs(false);
    }
  };

  // "Missing Something? Tell the App" — Apply natural-language page feedback with optional Vision scan
  const handleApplyPageRevision = async (overrideFeedback?: string) => {
    const feedback = (overrideFeedback ?? revisionPrompt).trim();
    if (!feedback) {
      onNotify('Tell the app what is missing or what you want fixed first.', 'info');
      return;
    }

    setStudioError(null);
    setIsRevisingPage(true);

    // Save undo snapshot
    setRevisionUndoSnapshot({
      rebrandedTitle,
      heroHeadline,
      editorialIntro,
      ctaHeading,
      items: items.map((it) => ({ ...it, features: [...it.features] })),
    });

    try {
      const linkedVendor = vendors.find((v) => v.id === selectedVendorId);
      const allStripTerms = Array.from(
        new Set([...vendorStripTerms, ...(linkedVendor?.defaultStripTerms || [])])
      );
      const resp = await fetch('/api/ai/revise-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedback,
          inspectImages: revisionInspectImages,
          vendorName: vendorName.trim(),
          vendorStripTerms: allStripTerms,
          brandProfile: {
            brandName: effectiveBrandName,
            voiceTone: brandProfile?.voiceTone || 'Luxury Editorial',
            forbiddenTerms: brandProfile?.forbiddenTerms || [],
          },
          pageState: {
            rebrandedTitle,
            heroHeadline,
            editorialIntro,
            ctaHeading,
            pricingMode,
            keepModelNumbers,
            keepDescriptions,
            items: items.map((it) => ({
              id: it.id,
              modelNumber: it.modelNumber,
              originalName: it.originalName,
              rebrandedName: it.rebrandedName,
              description: it.description,
              features: it.features,
              price: it.price,
              imageUrl: it.wpSourceUrl || it.imageUrl,
              secondaryImageUrl: getDisplaySecondaryImageForItem(it),
              alternateImageUrls: it.alternateImageUrls || [],
              sourceProductUrl: it.sourceProductUrl || '',
              showSecondaryImage: Boolean(it.showSecondaryImage),
            })),
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not apply your requested changes.');

      if (data.rebrandedTitle) setRebrandedTitle(String(data.rebrandedTitle));
      if (data.heroHeadline) setHeroHeadline(String(data.heroHeadline));
      if (typeof data.editorialIntro === 'string' && data.editorialIntro.trim()) {
        setEditorialIntro(data.editorialIntro);
      }
      if (data.ctaHeading) setCtaHeading(String(data.ctaHeading));

      const enableSecGlobal = Boolean(data.enableSecondaryImages);
      const aiList = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
      const aiMap = new Map<string, Record<string, unknown>>();
      for (const a of aiList) {
        if (a && typeof a.id === 'string') aiMap.set(a.id, a);
      }

      if (aiList.some((a) => Array.isArray(a.features) && a.features.length > 0)) {
        setKeepDescriptions(true);
      }

      const existingIds = new Set(items.map((p) => p.id));
      const updatedExisting: WorkingCollectionItem[] = items.map((src) => {
        const rev = aiMap.get(src.id);
        if (!rev) return src;
        const hasSecPhoto = Boolean(getDisplaySecondaryImageForItem(src));
        return {
          ...src,
          modelNumber: String(rev.modelNumber ?? src.modelNumber),
          rebrandedName: String(rev.rebrandedName || src.rebrandedName),
          description: String(rev.description ?? src.description),
          features: Array.isArray(rev.features)
            ? rev.features.map(String).filter(Boolean).slice(0, 12)
            : src.features,
          price: String(rev.price ?? src.price),
          showSecondaryImage:
            typeof rev.showSecondaryImage === 'boolean'
              ? rev.showSecondaryImage && hasSecPhoto
              : enableSecGlobal
                ? hasSecPhoto
                : src.showSecondaryImage,
        };
      });

      const addedItems: WorkingCollectionItem[] = aiList
        .filter((a) => typeof a.id === 'string' && !existingIds.has(a.id))
        .map((a) => ({
          id: String(a.id || createItemId()),
          included: true,
          modelNumber: String(a.modelNumber || ''),
          originalName: String(a.rebrandedName || 'Added Product'),
          rebrandedName: String(a.rebrandedName || 'Added Product'),
          description: String(a.description || ''),
          features: Array.isArray(a.features) ? a.features.map(String).slice(0, 12) : [],
          price: String(a.price || ''),
          imageUrl: '',
          wpMediaId: 0,
          wpSourceUrl: '',
          cleaned: false,
          originalDataUrl: null,
          cleanedDataUrl: null,
          useCleaned: false,
        }));

      const nextItemsList = [...updatedExisting, ...addedItems];
      setItems(nextItemsList);

      // Check if AI (or user's explicit request) asked to edit/clean photos or remove logos!
      const rawImgAction = (data.imageAction || {}) as {
        shouldEditImages?: boolean;
        target?: string;
        mode?: string;
        instruction?: string;
      };
      const userExplicitlyAskedRecreate =
        /\b(exact copy|duplicate|recreate|fresh showroom|make .* mine|own photo|new photo|generate .* photo)\b/i.test(
          feedback
        );
      const userExplicitlyAskedPhotoEdit =
        userExplicitlyAskedRecreate ||
        /\b(remove|erase|strip|delete|clean|retouch|brighten|white background)\b.*\b(logo|logos|watermark|watermarks|circle|badge|emblem|photo|photos|picture|pictures|image|images|spec sheet)\b/i.test(
          feedback
        ) ||
        /\b(logo|logos|watermark|watermarks)\b.*\b(photo|photos|picture|pictures|image|images|spec)\b/i.test(
          feedback
        );

      const shouldRunImageEdit = Boolean(rawImgAction.shouldEditImages || userExplicitlyAskedPhotoEdit);

      if (shouldRunImageEdit) {
        const wantsSpecOnly =
          rawImgAction.target === 'secondary' ||
          (/spec[\s-]*sheet|2nd\s+photo/i.test(feedback) &&
            !/all\s+photo|main\s+photo|product\s+photo|both/i.test(feedback));
        const targetScope: 'primary' | 'secondary' | 'both' =
          rawImgAction.target === 'primary' ||
          rawImgAction.target === 'secondary' ||
          rawImgAction.target === 'both'
            ? rawImgAction.target
            : userExplicitlyAskedRecreate
              ? 'primary'
              : wantsSpecOnly
                ? 'secondary'
                : 'both';

        const editMode = (
          [
            'recreate_showroom',
            'recreate_studio_white',
            'remove_logo',
            'remove_logo_spec_sheet',
            'white_background',
            'studio_enhance',
            'custom',
          ].includes(String(rawImgAction.mode || ''))
            ? rawImgAction.mode
            : userExplicitlyAskedRecreate
              ? /white\s*background|studio\s*white/i.test(feedback)
                ? 'recreate_studio_white'
                : 'recreate_showroom'
              : /white\s*background/i.test(feedback)
                ? 'white_background'
                : /brighten|enhance/i.test(feedback)
                  ? 'studio_enhance'
                  : 'remove_logo'
        ) as
          | 'recreate_showroom'
          | 'recreate_studio_white'
          | 'remove_logo'
          | 'remove_logo_spec_sheet'
          | 'white_background'
          | 'studio_enhance'
          | 'custom';

        const editInstruction = String(rawImgAction.instruction || feedback).trim();

        const includedNext = nextItemsList.filter((it) => it.included);
        const primaryTargets =
          targetScope === 'primary' || targetScope === 'both'
            ? includedNext.filter((it) => Boolean(it.imageUrl || it.originalDataUrl || it.wpSourceUrl))
            : // Also catch any card where user switched the primary angle to the spec sheet!
              includedNext.filter(
                (it) => Boolean(it.secondaryImageUrl) && it.imageUrl === it.secondaryImageUrl
              );
        const secondaryTargets =
          (targetScope === 'secondary' || targetScope === 'both') &&
          editMode !== 'recreate_showroom' &&
          editMode !== 'recreate_studio_white'
            ? includedNext.filter((it) => Boolean(getDisplaySecondaryImageForItem(it)))
            : [];

        const totalImgJobs = primaryTargets.length + secondaryTargets.length;
        if (totalImgJobs > 0) {
          setRevisionPrompt('');
          batchCancelRef.current = false;
          setBatchCleanProgress({ current: 0, total: totalImgJobs });
          let doneJobs = 0;
          let successJobs = 0;

          for (const itemTarget of primaryTargets) {
            if (batchCancelRef.current) break;
            doneJobs++;
            setBatchCleanProgress({ current: doneJobs, total: totalImgJobs });
            const ok = await handleCleanSingleItem(itemTarget, editMode, editInstruction);
            if (ok) successJobs++;
          }

          for (const itemTarget of secondaryTargets) {
            if (batchCancelRef.current) break;
            doneJobs++;
            setBatchCleanProgress({ current: doneJobs, total: totalImgJobs });
            const secMode =
              editMode === 'remove_logo'
                ? 'remove_logo_spec_sheet'
                : editMode === 'recreate_showroom' || editMode === 'recreate_studio_white'
                  ? 'remove_logo_spec_sheet'
                  : editMode;
            const ok = await handleCleanSecondaryItem(itemTarget, secMode, editInstruction);
            if (ok) successJobs++;
          }

          setBatchCleanProgress(null);
          const finalMsg =
            successJobs > 0
              ? editMode === 'recreate_showroom' || editMode === 'recreate_studio_white'
                ? `Done! Created ${successJobs} of ${totalImgJobs} brand-new original showroom photo${totalImgJobs === 1 ? '' : 's'} matching your products.`
                : `Done! Updated ${successJobs} of ${totalImgJobs} photo${totalImgJobs === 1 ? '' : 's'} with the AI Photo Engine (zero vendor logos).`
              : 'AI Photo Engine could not process those photos — try Fresh Copy (AI) or Edit Photo on an individual card.';
          setLastRevisionSummary(finalMsg);
          onNotify(finalMsg, successJobs > 0 ? 'success' : 'error');
          return;
        }
      }

      const summary = String(data.assistantSummary || 'Updated the page based on your feedback.');
      setLastRevisionSummary(summary);
      setRevisionPrompt('');
      onNotify(summary, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply your feedback.';
      setStudioError(msg);
      onNotify(msg, 'error');
    } finally {
      setIsRevisingPage(false);
    }
  };

  const handleUndoLastRevision = () => {
    if (!revisionUndoSnapshot) return;
    setRebrandedTitle(revisionUndoSnapshot.rebrandedTitle);
    setHeroHeadline(revisionUndoSnapshot.heroHeadline);
    setEditorialIntro(revisionUndoSnapshot.editorialIntro);
    setCtaHeading(revisionUndoSnapshot.ctaHeading);
    setItems(revisionUndoSnapshot.items);
    setRevisionUndoSnapshot(null);
    setLastRevisionSummary(null);
    onNotify('Undid the last AI revision.', 'info');
  };

  const handleUpdateItem = (id: string, patch: Partial<WorkingCollectionItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const handleAddBlankItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: createItemId(),
        included: true,
        modelNumber: '',
        originalName: 'New Item',
        rebrandedName: 'New Item',
        description: '',
        features: [],
        price: '',
        imageUrl: '',
        wpMediaId: 0,
        wpSourceUrl: '',
        cleaned: false,
        originalDataUrl: null,
        cleanedDataUrl: null,
        useCleaned: false,
      },
    ]);
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleRerunAiCopy = async () => {
    if (items.length === 0) return;
    setStudioError(null);
    try {
      if (upgradeSource) {
        setIsRebranding(true);
        const resp = await fetch('/api/ai/upgrade-wp-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originalTitle: originalTitle || rebrandedTitle,
            originalCopy: originalCopy || editorialIntro,
            items: items.map((it) => ({
              id: it.id,
              modelNumber: it.modelNumber,
              originalName: it.rebrandedName || it.originalName,
              description: it.description,
              features: it.features,
              price: it.price,
              imageUrl: it.imageUrl,
              wpSourceUrl: it.wpSourceUrl,
            })),
            brandProfile: {
              brandName: effectiveBrandName,
              tagline: brandProfile?.tagline || '',
              voiceTone: brandProfile?.voiceTone || 'Luxury Editorial',
              targetAudience:
                brandProfile?.targetAudience || 'homeowners, builders, and interior designers',
              valueProposition: brandProfile?.valueProposition || '',
            },
            upgradeMode: 'modernize',
            upgradeInstructions: upgradeRefinementPrompt.trim() || customInstructions.trim(),
            pricingMode,
            keepModelNumbers,
            keepDescriptions,
          }),
        });
        const aiData = await resp.json();
        if (!resp.ok) throw new Error(aiData.error || 'AI page upgrade failed.');

        setRebrandedTitle(aiData.rebrandedTitle || rebrandedTitle);
        setHeroHeadline(aiData.heroHeadline || heroHeadline);
        setEditorialIntro(aiData.editorialIntro || editorialIntro);
        setCtaHeading(aiData.ctaHeading || ctaHeading);

        const aiMap = new Map<string, Record<string, unknown>>();
        if (Array.isArray(aiData.items)) {
          for (const item of aiData.items) {
            if (item && typeof item.id === 'string') aiMap.set(item.id, item);
          }
        }
        setItems((prev) =>
          prev.map((src) => {
            const up = aiMap.get(src.id);
            if (!up) return src;
            return {
              ...src,
              modelNumber: keepModelNumbers ? String(up.modelNumber || src.modelNumber || '') : '',
              rebrandedName: String(up.rebrandedName || src.rebrandedName),
              description: keepDescriptions ? String(up.description || src.description || '') : '',
              features:
                keepDescriptions && Array.isArray(up.features)
                  ? up.features.map(String).slice(0, 6)
                  : [],
              price:
                pricingMode === 'hide'
                  ? ''
                  : pricingMode === 'request_quote'
                    ? 'Call / Request Pricing'
                    : String(up.price || src.price || ''),
            };
          })
        );
        setUpgradeRefinementPrompt('');
        setIsRebranding(false);
        onNotify('Applied your AI upgrade changes to the page.', 'success');
        return;
      }

      await runAiRebrandOnItems({
        pageTitle: originalTitle || rebrandedTitle || 'Curated Collection',
        pageIntro: originalCopy || editorialIntro,
        detectedVendor: vendorName,
        stripTerms: vendorStripTerms,
        sourceItems: items,
        detectedPageType: pageType,
      });
      onNotify('Updated rebranded copy using your latest settings.', 'success');
    } catch (err) {
      setIsRebranding(false);
      const msg = err instanceof Error ? err.message : 'AI rebrand failed.';
      setStudioError(msg);
      onNotify(msg, 'error');
    }
  };

  // =========================================================================
  // Step 3: Save Local Draft & Build/Place Page on WordPress
  // =========================================================================

  const ensureVendorLinked = async (): Promise<string> => {
    if (selectedVendorId) return selectedVendorId;
    const trimmedName = vendorName.trim();
    if (!trimmedName) return '';
    const existing = vendors.find((v) => v.name.toLowerCase() === trimmedName.toLowerCase());
    if (existing) {
      setSelectedVendorId(existing.id);
      return existing.id;
    }
    const newId = await createVendor(uid, {
      name: trimmedName,
      websiteUrl: sourceUrl
        ? (() => {
            try {
              return new URL(sourceUrl).origin;
            } catch {
              return '';
            }
          })()
        : '',
      notes: 'Added automatically when cloning a vendor page.',
      defaultStripTerms: vendorStripTerms.length ? vendorStripTerms : [trimmedName],
    });
    setSelectedVendorId(newId);
    return newId;
  };

  const serializeCollectionItems = (sourceList: WorkingCollectionItem[]): CollectionProductItem[] =>
    sourceList.map((it) => {
      const galList = getItemGalleryList(it);
      return {
        id: it.id,
        included: it.included,
        modelNumber: it.modelNumber,
        originalName: it.originalName,
        rebrandedName: it.rebrandedName,
        description: it.description,
        features: it.features,
        price: it.price,
        imageUrl: it.imageUrl,
        wpMediaId: it.wpMediaId,
        wpSourceUrl: it.wpSourceUrl,
        cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
        sourceProductUrl: it.sourceProductUrl || '',
        secondaryImageUrl: it.secondaryImageUrl || '',
        secondaryWpMediaId: it.secondaryWpMediaId || 0,
        secondaryWpSourceUrl: it.secondaryWpSourceUrl || '',
        secondaryCleaned: Boolean((it.secondaryUseCleaned && it.secondaryCleanedDataUrl) || it.secondaryCleaned),
        showSecondaryImage: Boolean(it.showSecondaryImage),
        galleryImages: galList.slice(0, 7).map((g) => ({
          id: g.id,
          imageUrl: g.imageUrl && !g.imageUrl.startsWith('data:') ? g.imageUrl : '',
          wpMediaId: g.wpMediaId || 0,
          wpSourceUrl: g.wpSourceUrl && !g.wpSourceUrl.startsWith('data:') ? g.wpSourceUrl : '',
          cleaned: Boolean((g.useCleaned && g.cleanedDataUrl) || g.cleaned),
          included: g.included !== false,
          caption: g.caption || '',
        })),
      };
    });

  const handleSaveLocalDraft = async () => {
    setStudioError(null);
    setIsSavingDraft(true);
    try {
      const finalVendorId = await ensureVendorLinked();
      const finalTitle = rebrandedTitle.trim() || originalTitle.trim() || 'Untitled Vendor Page';
      const workingCopy = [...items];

      // If WordPress is connected, upload any locally recreated/edited photos to WordPress Media Library
      // right away so they are permanently saved on your site and NEVER revert to vendor URLs!
      if (hasWpCredentials && wpConnection) {
        for (let idx = 0; idx < workingCopy.length; idx++) {
          const it = workingCopy[idx];
          if (it.useCleaned && it.cleanedDataUrl && !it.wpSourceUrl) {
            try {
              const fileSlug = slugify(
                `${effectiveBrandName}-${it.modelNumber || it.rebrandedName || `item-${idx + 1}`}`
              );
              const mediaResp = await fetch('/api/wp/media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  siteUrl: wpConnection.siteUrl,
                  username: wpConnection.username,
                  appPassword: effectiveWpPassword,
                  dataUrl: it.cleanedDataUrl,
                  filename: `${fileSlug}.jpg`,
                  altText: `${it.rebrandedName || finalTitle} — ${effectiveBrandName}`,
                  caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
                }),
              });
              const mediaJson = await mediaResp.json();
              if (mediaResp.ok && mediaJson.wpSourceUrl) {
                workingCopy[idx] = {
                  ...workingCopy[idx],
                  wpMediaId: mediaJson.wpMediaId,
                  wpSourceUrl: mediaJson.wpSourceUrl,
                  cleaned: true,
                };
              }
            } catch {
              // Keep local IndexedDB persistence if WP media upload is momentarily unavailable
            }
          }
          // Also upload any cleaned hover/spec-sheet photo to WordPress Media Library
          const updatedIt = workingCopy[idx];
          if (
            updatedIt.secondaryUseCleaned &&
            updatedIt.secondaryCleanedDataUrl &&
            !updatedIt.secondaryWpSourceUrl
          ) {
            try {
              const secSlug = slugify(
                `${effectiveBrandName}-${updatedIt.modelNumber || updatedIt.rebrandedName || `item-${idx + 1}`}-specs`
              );
              const secResp = await fetch('/api/wp/media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  siteUrl: wpConnection.siteUrl,
                  username: wpConnection.username,
                  appPassword: effectiveWpPassword,
                  dataUrl: updatedIt.secondaryCleanedDataUrl,
                  filename: `${secSlug}.jpg`,
                  altText: `${updatedIt.rebrandedName || finalTitle} Specifications — ${effectiveBrandName}`,
                  caption: keepModelNumbers && updatedIt.modelNumber ? `Model #: ${updatedIt.modelNumber} Specifications` : '',
                }),
              });
              const secJson = await secResp.json();
              if (secResp.ok && secJson.wpSourceUrl) {
                workingCopy[idx] = {
                  ...workingCopy[idx],
                  secondaryWpMediaId: secJson.wpMediaId,
                  secondaryWpSourceUrl: secJson.wpSourceUrl,
                  secondaryCleaned: true,
                };
              }
            } catch {
              // Keep local IndexedDB persistence
            }
          }
          // Also upload any cleaned extra gallery photos to WordPress Media Library
          const afterSecIt = workingCopy[idx];
          if (Array.isArray(afterSecIt.galleryImages) && afterSecIt.galleryImages.length > 0) {
            let galMutated = false;
            const nextGal = [...afterSecIt.galleryImages];
            for (let gIdx = 0; gIdx < nextGal.length; gIdx++) {
              const g = nextGal[gIdx];
              if (g.useCleaned && g.cleanedDataUrl && !g.wpSourceUrl) {
                try {
                  const gSlug = slugify(
                    `${effectiveBrandName}-${afterSecIt.modelNumber || afterSecIt.rebrandedName || `item-${idx + 1}`}-view-${gIdx + 2}`
                  );
                  const gResp = await fetch('/api/wp/media', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      siteUrl: wpConnection.siteUrl,
                      username: wpConnection.username,
                      appPassword: effectiveWpPassword,
                      dataUrl: g.cleanedDataUrl,
                      filename: `${gSlug}.jpg`,
                      altText: `${afterSecIt.rebrandedName || finalTitle} View ${gIdx + 2} — ${effectiveBrandName}`,
                      caption: g.caption || '',
                    }),
                  });
                  const gJson = await gResp.json();
                  if (gResp.ok && gJson.wpSourceUrl) {
                    nextGal[gIdx] = {
                      ...g,
                      wpMediaId: gJson.wpMediaId,
                      wpSourceUrl: gJson.wpSourceUrl,
                      cleaned: true,
                    };
                    galMutated = true;
                  }
                } catch {
                  // Keep local IndexedDB persistence
                }
              }
            }
            if (galMutated) {
              workingCopy[idx] = { ...workingCopy[idx], galleryImages: nextGal };
            }
          }
        }
        setItems(workingCopy);
      }

      // Also persist every local edited/recreated photo to IndexedDB for instant offline restore
      const uploadedOnlyAssets: WpMediaAsset[] = workingCopy
        .filter((it) => it.wpMediaId > 0 && it.wpSourceUrl)
        .map((it) => ({
          wpMediaId: it.wpMediaId,
          wpSourceUrl: it.wpSourceUrl,
          altText: it.rebrandedName || finalTitle,
          caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
          cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
        }));

      const payload = {
        vendorId: finalVendorId,
        vendorName: vendorName.trim(),
        pageType,
        pricingMode,
        keepModelNumbers,
        sourceUrl: sourceUrl.trim(),
        originalTitle: originalTitle.trim(),
        originalCopy: originalCopy.trim(),
        rebrandedTitle: finalTitle,
        slug: slugify(slug || finalTitle),
        heroHeadline: heroHeadline.trim() || finalTitle,
        editorialIntro: editorialIntro.trim(),
        highlights: [],
        specifications: [],
        collectionItems: serializeCollectionItems(workingCopy),
        ctaHeading: ctaHeading.trim(),
        ctaButtonLabel: ctaButtonLabel.trim() || 'Request a Quote',
        ctaButtonUrl: ctaButtonUrl.trim() || '/contact',
        wpMediaAssets: uploadedOnlyAssets,
        gutenbergMarkup: compiledGutenberg,
        wpPageId,
        wpEditUrl,
        wpPreviewUrl,
        status: (wpPageId > 0 ? 'wp_draft' : 'local_draft') as 'local_draft' | 'wp_draft',
      };

      let savedId = pageDocId;
      if (pageDocId) {
        await updateProductPageDraft(pageDocId, payload);
        onNotify('Saved draft and preserved all recreated photos.', 'success');
      } else {
        savedId = await createProductPage(uid, payload);
        setPageDocId(savedId);
        onPageSaved(savedId);
        onNotify('Saved draft page and preserved all recreated photos.', 'success');
      }

      if (savedId) {
        for (const it of workingCopy) {
          if (it.useCleaned && it.cleanedDataUrl) {
            for (const k of buildItemImageStorageKeys(savedId, it.id, it.imageUrl, 'primary')) {
              void saveLocalImage(k, it.cleanedDataUrl, it.cleanNote || 'Recreated Photo');
            }
          }
          if (it.secondaryUseCleaned && it.secondaryCleanedDataUrl) {
            for (const k of buildItemImageStorageKeys(
              savedId,
              it.id,
              it.secondaryImageUrl || '',
              'secondary'
            )) {
              void saveLocalImage(k, it.secondaryCleanedDataUrl, 'Spec Sheet Cleaned');
            }
          }
          if (Array.isArray(it.galleryImages)) {
            for (const g of it.galleryImages) {
              if (g.useCleaned && g.cleanedDataUrl) {
                void saveLocalImage(`page:${savedId}:${it.id}:${g.id}`, g.cleanedDataUrl, 'Extra Photo Cleaned');
                if (g.imageUrl && !g.imageUrl.startsWith('data:')) {
                  void saveLocalImage(`src:${g.imageUrl.trim()}:gallery`, g.cleanedDataUrl, 'Extra Photo Cleaned');
                }
              }
            }
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save draft.';
      setStudioError(msg);
      onNotify(msg, 'error');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handlePlaceOnWordPress = async (forceNewPage = false) => {
    if (!hasWpCredentials || !wpConnection) {
      onNotify('Verify your WordPress connection under WP Permissions first.', 'error');
      onGoToWordPress();
      return;
    }
    const finalTitle = rebrandedTitle.trim() || originalTitle.trim();
    if (!finalTitle) {
      onNotify('Give your page a title before placing it on WordPress.', 'error');
      return;
    }
    if (includedItems.length === 0) {
      onNotify('Select at least one product to include on the page.', 'error');
      return;
    }

    setStudioError(null);
    setPushStep('Preparing your page and product photos...');

    try {
      const finalVendorId = await ensureVendorLinked();
      const updatedItems = [...items];
      const uploadedAssets: WpMediaAsset[] = [];

      // 1. Upload every included product's photo directly to cabellacollections.com Media Library
      const includedIndices = updatedItems
        .map((it, idx) => (it.included ? idx : -1))
        .filter((idx) => idx >= 0);

      for (let pos = 0; pos < includedIndices.length; pos++) {
        const idx = includedIndices[pos];
        const it = updatedItems[idx];

        // Reuse photos already hosted on the user's own WordPress site if they weren't locally modified
        const alreadyHostedOnWp =
          Boolean(it.wpSourceUrl) &&
          !(it.useCleaned && it.cleanedDataUrl) &&
          !it.originalDataUrl;

        if ((it.wpMediaId > 0 && it.wpSourceUrl) || alreadyHostedOnWp) {
          uploadedAssets.push({
            wpMediaId: it.wpMediaId,
            wpSourceUrl: it.wpSourceUrl,
            altText: it.rebrandedName || finalTitle,
            caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
            cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
          });
          continue;
        }

        let dataToUpload =
          it.useCleaned && it.cleanedDataUrl ? it.cleanedDataUrl : it.originalDataUrl || '';

        // If the photo is still a remote vendor URL, fetch it server-side so we host it cleanly on WordPress
        if (!dataToUpload && it.imageUrl) {
          setPushStep(
            `Downloading photo ${pos + 1} of ${includedIndices.length} from vendor for WordPress upload...`
          );
          const fetchResp = await fetch('/api/vendor/fetch-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageUrl: it.imageUrl }),
          });
          const fetchData = await fetchResp.json();
          if (fetchResp.ok && fetchData.dataUrl) {
            dataToUpload = fetchData.dataUrl;
          }
        }

        if (!dataToUpload || !dataToUpload.startsWith('data:')) continue;

        setPushStep(
          `Uploading photo ${pos + 1} of ${includedIndices.length} to ${cleanSiteName} Media Library...`
        );
        const fileSlug = slugify(
          `${effectiveBrandName}-${it.modelNumber || it.rebrandedName || `item-${pos + 1}`}`
        );
        const mediaResp = await fetch('/api/wp/media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteUrl: wpConnection.siteUrl,
            username: wpConnection.username,
            appPassword: effectiveWpPassword,
            dataUrl: dataToUpload,
            filename: `${fileSlug}.jpg`,
            altText: `${it.rebrandedName || finalTitle}${
              keepModelNumbers && it.modelNumber ? ` (${it.modelNumber})` : ''
            } — ${effectiveBrandName}`,
            caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
          }),
        });
        const mediaJson = await mediaResp.json();
        if (!mediaResp.ok) {
          throw new Error(mediaJson.error || `Failed to upload photo ${pos + 1} to WordPress.`);
        }

        updatedItems[idx] = {
          ...it,
          wpMediaId: mediaJson.wpMediaId,
          wpSourceUrl: mediaJson.wpSourceUrl,
          cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
        };
        uploadedAssets.push({
          wpMediaId: mediaJson.wpMediaId,
          wpSourceUrl: mediaJson.wpSourceUrl,
          altText: it.rebrandedName || finalTitle,
          caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
          cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
        });
      }

      // 1b. Upload any enabled 2nd / Hover Spec-Sheet photos cleanly to WordPress Media Library
      for (let pos = 0; pos < includedIndices.length; pos++) {
        const idx = includedIndices[pos];
        const it = updatedItems[idx];
        if (specSheetDisplay === 'hidden' || !it.showSecondaryImage) continue;

        const secAlreadyHosted =
          Boolean(it.secondaryWpSourceUrl) &&
          !(it.secondaryUseCleaned && it.secondaryCleanedDataUrl) &&
          !it.secondaryOriginalDataUrl;
        if ((it.secondaryWpMediaId && it.secondaryWpMediaId > 0 && it.secondaryWpSourceUrl) || secAlreadyHosted) {
          continue;
        }

        let secDataToUpload =
          it.secondaryUseCleaned && it.secondaryCleanedDataUrl
            ? it.secondaryCleanedDataUrl
            : it.secondaryOriginalDataUrl || '';

        const remoteSecUrl =
          it.secondaryImageUrl ||
          (Array.isArray(it.alternateImageUrls) ? it.alternateImageUrls[1] || '' : '');

        if (!secDataToUpload && remoteSecUrl) {
          setPushStep(
            `Downloading spec sheet ${pos + 1} of ${includedIndices.length} for WordPress upload...`
          );
          const fetchResp = await fetch('/api/vendor/fetch-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageUrl: remoteSecUrl }),
          });
          const fetchData = await fetchResp.json();
          if (fetchResp.ok && fetchData.dataUrl) {
            secDataToUpload = fetchData.dataUrl;
          }
        }

        if (!secDataToUpload || !secDataToUpload.startsWith('data:')) continue;

        setPushStep(
          `Uploading spec sheet ${pos + 1} of ${includedIndices.length} to ${cleanSiteName} Media Library...`
        );
        const secSlug = slugify(
          `${effectiveBrandName}-${it.modelNumber || it.rebrandedName || `item-${pos + 1}`}-specs`
        );
        const secMediaResp = await fetch('/api/wp/media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteUrl: wpConnection.siteUrl,
            username: wpConnection.username,
            appPassword: effectiveWpPassword,
            dataUrl: secDataToUpload,
            filename: `${secSlug}.jpg`,
            altText: `${it.rebrandedName || finalTitle} Specifications — ${effectiveBrandName}`,
            caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber} Specifications` : '',
          }),
        });
        const secMediaJson = await secMediaResp.json();
        if (!secMediaResp.ok) {
          throw new Error(secMediaJson.error || `Failed to upload spec sheet ${pos + 1} to WordPress.`);
        }

        updatedItems[idx] = {
          ...updatedItems[idx],
          secondaryWpMediaId: secMediaJson.wpMediaId,
          secondaryWpSourceUrl: secMediaJson.wpSourceUrl,
          secondaryCleaned: Boolean(
            (it.secondaryUseCleaned && it.secondaryCleanedDataUrl) || it.secondaryCleaned
          ),
        };
      }

      // 1c. Upload EVERY included extra gallery photo (2nd, 3rd, 4th, 5th+) cleanly to WordPress Media Library
      if (specSheetDisplay !== 'hidden') {
        for (let pos = 0; pos < includedIndices.length; pos++) {
          const idx = includedIndices[pos];
          const it = updatedItems[idx];
          const galList = getItemGalleryList(it);
          if (galList.length === 0) continue;

          const primaryKey = normalizePhotoUrlKey(it.wpSourceUrl || it.imageUrl || '');
          const secKey = normalizePhotoUrlKey(it.secondaryImageUrl || '');
          let galleryChanged = false;
          const nextGal = [...galList];

          for (let gIdx = 0; gIdx < nextGal.length; gIdx++) {
            const g = nextGal[gIdx];
            if (g.included === false) continue;

            const gUrlKey = normalizePhotoUrlKey(g.wpSourceUrl || g.imageUrl || '');
            if (primaryKey && gUrlKey && gUrlKey === primaryKey && !g.cleanedDataUrl && !g.originalDataUrl) {
              continue;
            }

            // Reuse already-uploaded secondary WordPress asset if this gallery item is the exact same photo
            if (
              !g.wpSourceUrl &&
              it.secondaryWpSourceUrl &&
              ((gIdx === 0 && !g.cleanedDataUrl && !g.originalDataUrl) ||
                (secKey && gUrlKey === secKey && !g.cleanedDataUrl))
            ) {
              nextGal[gIdx] = {
                ...g,
                wpMediaId: it.secondaryWpMediaId || 0,
                wpSourceUrl: it.secondaryWpSourceUrl,
                cleaned: Boolean(g.cleaned || it.secondaryCleaned),
              };
              galleryChanged = true;
              continue;
            }

            const gAlreadyHosted =
              Boolean(g.wpSourceUrl) && !(g.useCleaned && g.cleanedDataUrl) && !g.originalDataUrl;
            if ((g.wpMediaId && g.wpMediaId > 0 && g.wpSourceUrl) || gAlreadyHosted) {
              continue;
            }

            let gDataToUpload =
              g.useCleaned && g.cleanedDataUrl ? g.cleanedDataUrl : g.originalDataUrl || '';

            if (!gDataToUpload && g.imageUrl && !g.imageUrl.startsWith('data:')) {
              setPushStep(
                `Downloading extra photo ${gIdx + 2} for product ${pos + 1} of ${includedIndices.length}...`
              );
              const fetchResp = await fetch('/api/vendor/fetch-image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imageUrl: g.imageUrl }),
              });
              const fetchData = await fetchResp.json();
              if (fetchResp.ok && fetchData.dataUrl) {
                gDataToUpload = fetchData.dataUrl;
              }
            }

            if (!gDataToUpload || !gDataToUpload.startsWith('data:')) continue;

            setPushStep(
              `Uploading extra photo ${gIdx + 2} for product ${pos + 1} of ${includedIndices.length} to ${cleanSiteName}...`
            );
            const gSlug = slugify(
              `${effectiveBrandName}-${it.modelNumber || it.rebrandedName || `item-${pos + 1}`}-view-${gIdx + 2}`
            );
            const gMediaResp = await fetch('/api/wp/media', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                siteUrl: wpConnection.siteUrl,
                username: wpConnection.username,
                appPassword: effectiveWpPassword,
                dataUrl: gDataToUpload,
                filename: `${gSlug}.jpg`,
                altText: `${it.rebrandedName || finalTitle} View ${gIdx + 2} — ${effectiveBrandName}`,
                caption: g.caption || (keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber} — View ${gIdx + 2}` : ''),
              }),
            });
            const gMediaJson = await gMediaResp.json();
            if (!gMediaResp.ok) {
              throw new Error(
                gMediaJson.error || `Failed to upload extra photo ${gIdx + 2} for product ${pos + 1}.`
              );
            }

            nextGal[gIdx] = {
              ...g,
              wpMediaId: gMediaJson.wpMediaId,
              wpSourceUrl: gMediaJson.wpSourceUrl,
              cleaned: Boolean((g.useCleaned && g.cleanedDataUrl) || g.cleaned),
            };
            galleryChanged = true;
          }

          if (galleryChanged) {
            const firstUploaded = nextGal.find((g) => g.included !== false && g.wpSourceUrl);
            updatedItems[idx] = {
              ...updatedItems[idx],
              galleryImages: nextGal,
              ...(firstUploaded && !updatedItems[idx].secondaryWpSourceUrl
                ? {
                    secondaryWpMediaId: firstUploaded.wpMediaId || 0,
                    secondaryWpSourceUrl: firstUploaded.wpSourceUrl || '',
                    secondaryCleaned: Boolean(firstUploaded.cleaned),
                  }
                : {}),
            };
          }
        }
      }

      setItems(updatedItems);

      // 2. Compile final Gutenberg blocks with permanent WordPress-hosted image URLs + Cabella Logo
      setPushStep('Building WordPress Gutenberg blocks...');
      const finalSlug = slugify(slug || finalTitle);
      const finalSerialized = serializeCollectionItems(updatedItems);
      const finalActiveItems = finalSerialized.filter((it) => it.included).map((it) => ({
        ...it,
        description: keepDescriptions ? it.description : '',
        features: keepDescriptions ? it.features : [],
      }));

      const finalMarkup =
        pageType === 'single' && finalActiveItems.length === 1
          ? compileGutenbergBlocks({
              brandName: effectiveBrandName,
              brandLogoUrl: effectiveLogoUrl,
              brandLogoWpMediaId: effectiveLogoWpId,
              showBrandLogo,
              showPageHeader,
              pageTheme,
              photoFit,
              siteStyle: siteStyle || undefined,
              primaryColor: effectiveBrandColor,
              rebrandedTitle: finalTitle,
              heroHeadline: heroHeadline.trim() || finalTitle,
              editorialIntro: editorialIntro.trim() || finalActiveItems[0].description,
              highlights: finalActiveItems[0].features,
              specifications: [
                ...(keepModelNumbers && finalActiveItems[0].modelNumber
                  ? [{ label: 'Model Number', value: finalActiveItems[0].modelNumber }]
                  : []),
                ...(pricingMode === 'keep' && finalActiveItems[0].price
                  ? [{ label: 'Price', value: finalActiveItems[0].price }]
                  : pricingMode === 'request_quote'
                    ? [{ label: 'Pricing', value: 'Call / Request Pricing' }]
                    : []),
              ],
              ctaHeading: ctaHeading.trim() || `Inquire with ${effectiveBrandName}`,
              ctaButtonLabel: ctaButtonLabel.trim() || 'Request a Quote',
              ctaButtonUrl: ctaButtonUrl.trim() || '/contact',
              mediaAssets: uploadedAssets,
            })
          : compileCollectionGutenbergBlocks({
              brandName: effectiveBrandName,
              brandLogoUrl: effectiveLogoUrl,
              brandLogoWpMediaId: effectiveLogoWpId,
              showBrandLogo,
              showPageHeader,
              pageTheme,
              photoFit,
              specSheetDisplay,
              siteStyle: siteStyle || undefined,
              primaryColor: effectiveBrandColor,
              rebrandedTitle: finalTitle,
              heroHeadline: heroHeadline.trim() || finalTitle,
              editorialIntro: editorialIntro.trim(),
              items: finalActiveItems,
              pricingMode,
              keepModelNumbers,
              columnsPerRow,
              ctaHeading: ctaHeading.trim() || `Visit ${effectiveBrandName} or Request a Quote`,
              ctaButtonLabel: ctaButtonLabel.trim() || 'Request a Quote',
              ctaButtonUrl: ctaButtonUrl.trim() || '/contact',
            });

      // 3. Create/Update the real WordPress page (honoring Safe New Draft vs Replace Existing Page vs Force New Page)
      const targetWpId = forceNewPage
        ? 0
        : upgradeSource
          ? upgradeTargetMode === 'replace_existing'
            ? upgradeSource.id
            : wpPageId > 0 && wpPageId !== upgradeSource.id
              ? wpPageId
              : 0
          : wpPageId;

      const targetSlug =
        upgradeSource && upgradeTargetMode === 'new_draft' && targetWpId === 0
          ? slugify(finalSlug.endsWith('-upgraded') ? finalSlug : `${finalSlug}-upgraded`)
          : finalSlug;

      const targetStatus: 'draft' | 'publish' =
        upgradeSource && upgradeTargetMode === 'new_draft' ? 'draft' : publishMode;

      setPushStep(
        targetWpId > 0
          ? `Updating WordPress page #${targetWpId}...`
          : `Creating WordPress ${targetStatus === 'publish' ? 'Live Page' : 'Draft Page'}...`
      );
      const safeTemplate =
        siteStyle?.recommendedTemplate &&
        !/^elementor_(header_footer|canvas)$/i.test(siteStyle.recommendedTemplate)
          ? siteStyle.recommendedTemplate
          : '';
      const pageResp = await fetch('/api/wp/pages/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username,
          appPassword: effectiveWpPassword,
          wpPageId: targetWpId,
          title: finalTitle,
          slug: targetSlug,
          content: finalMarkup,
          status: targetStatus,
          // Keep native theme centered template (avoid Elementor's 100%-bleed template on Gutenberg pages)
          template: safeTemplate,
          // Always pass 0 so WordPress themes like Astra never inject a giant un-editable Featured Image banner above the page header
          featuredMediaId: 0,
        }),
      });
      const pageJson = await pageResp.json();
      if (!pageResp.ok) {
        throw new Error(pageJson.error || 'Failed to place page on WordPress.');
      }

      setWpPageId(pageJson.wpPageId);
      setWpEditUrl(pageJson.wpEditUrl);
      setWpPreviewUrl(pageJson.wpPreviewUrl);

      // 4. Persist page record
      setPushStep('Saving page record...');
      const syncStatus: 'wp_draft' | 'wp_published' =
        pageJson.wpStatus === 'publish' ? 'wp_published' : 'wp_draft';
      const syncPayload = {
        vendorId: finalVendorId,
        vendorName: vendorName.trim(),
        pageType,
        pricingMode,
        keepModelNumbers,
        sourceUrl: sourceUrl.trim(),
        originalTitle: originalTitle.trim(),
        originalCopy: originalCopy.trim(),
        rebrandedTitle: finalTitle,
        slug: pageJson.wpSlug || finalSlug,
        heroHeadline: heroHeadline.trim() || finalTitle,
        editorialIntro: editorialIntro.trim(),
        highlights: [],
        specifications: [],
        collectionItems: finalSerialized,
        ctaHeading: ctaHeading.trim(),
        ctaButtonLabel: ctaButtonLabel.trim() || 'Request a Quote',
        ctaButtonUrl: ctaButtonUrl.trim() || '/contact',
        wpMediaAssets: uploadedAssets.slice(0, 30),
        gutenbergMarkup: finalMarkup,
        wpPageId: pageJson.wpPageId,
        wpEditUrl: pageJson.wpEditUrl,
        wpPreviewUrl: pageJson.wpPreviewUrl,
        status: syncStatus,
      };

      if (pageDocId) {
        await syncProductPageWordPress(pageDocId, syncPayload);
      } else {
        const newDocId = await createProductPage(uid, syncPayload);
        setPageDocId(newDocId);
        onPageSaved(newDocId);
      }

      onNotify(
        pageJson.createdFreshReason
          ? `${pageJson.createdFreshReason} Placed "${finalTitle}" as #${pageJson.wpPageId}!`
          : `Placed "${finalTitle}" on ${cleanSiteName} as ${
              syncStatus === 'wp_published' ? 'Published' : 'Draft'
            } (#${pageJson.wpPageId})!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WordPress upload failed.';
      setStudioError(msg);
      onNotify(msg, 'error');
    } finally {
      setPushStep(null);
    }
  };

  const escapeHtmlInline = (raw: string) =>
    String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const handlePushToWooCommerce = async () => {
    if (!hasWpCredentials || !wpConnection) {
      onNotify('Verify your WordPress connection under WP Permissions first.', 'error');
      onGoToWordPress();
      return;
    }
    if (includedItems.length === 0) {
      onNotify('Select at least one product to push to WooCommerce.', 'error');
      return;
    }

    const finalCatName =
      wooCategoryName.trim() ||
      rebrandedTitle.trim() ||
      originalTitle.trim() ||
      'Featured Collection';

    setStudioError(null);
    setWooPushResult(null);
    setWooPushProgress(`Preparing ${includedItems.length} WooCommerce products...`);

    try {
      const updatedItems = [...items];
      const includedIndices = updatedItems
        .map((it, idx) => (it.included ? idx : -1))
        .filter((idx) => idx >= 0);

      let createdCount = 0;
      let totalPhotosAttached = 0;
      let lastMode: 'wc_v3' | 'wp_v2' = 'wc_v3';
      let anyNativeGallery = false;
      let sampleUrl = '';
      let sampleEditUrl = '';

      for (let pos = 0; pos < includedIndices.length; pos++) {
        const idx = includedIndices[pos];
        let it = updatedItems[idx];
        const productName = (it.rebrandedName || it.originalName || `Product ${pos + 1}`).trim();

        // 1. Ensure Main Product Image is uploaded to WordPress Media Library
        let mainMediaId = it.wpMediaId || 0;
        if (!(mainMediaId > 0 && it.wpSourceUrl)) {
          let dataToUpload =
            it.useCleaned && it.cleanedDataUrl ? it.cleanedDataUrl : it.originalDataUrl || '';
          if (!dataToUpload && it.imageUrl) {
            setWooPushProgress(
              `Product ${pos + 1}/${includedIndices.length} (${productName}): Downloading main photo...`
            );
            const fetchResp = await fetch('/api/vendor/fetch-image', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageUrl: it.imageUrl }),
            });
            const fetchData = await fetchResp.json();
            if (fetchResp.ok && fetchData.dataUrl) {
              dataToUpload = fetchData.dataUrl;
            }
          }

          if (dataToUpload && dataToUpload.startsWith('data:')) {
            setWooPushProgress(
              `Product ${pos + 1}/${includedIndices.length} (${productName}): Uploading main photo...`
            );
            const fileSlug = slugify(
              `${effectiveBrandName}-${it.modelNumber || productName || `product-${pos + 1}`}`
            );
            const mediaResp = await fetch('/api/wp/media', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                siteUrl: wpConnection.siteUrl,
                username: wpConnection.username,
                appPassword: effectiveWpPassword,
                dataUrl: dataToUpload,
                filename: `${fileSlug}.jpg`,
                altText: `${productName}${
                  keepModelNumbers && it.modelNumber ? ` (${it.modelNumber})` : ''
                } — ${effectiveBrandName}`,
                caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
              }),
            });
            const mediaJson = await mediaResp.json();
            if (!mediaResp.ok) {
              throw new Error(mediaJson.error || `Failed to upload main photo for ${productName}.`);
            }
            mainMediaId = mediaJson.wpMediaId;
            it = {
              ...it,
              wpMediaId: mediaJson.wpMediaId,
              wpSourceUrl: mediaJson.wpSourceUrl,
              cleaned: Boolean((it.useCleaned && it.cleanedDataUrl) || it.cleaned),
            };
            updatedItems[idx] = it;
          }
        }

        // 2. Upload secondary spec/extra photo if enabled and not yet uploaded
        const galleryMediaIds: number[] = [];
        const addGalleryId = (id?: number) => {
          if (typeof id === 'number' && id > 0 && id !== mainMediaId && !galleryMediaIds.includes(id)) {
            galleryMediaIds.push(id);
          }
        };

        if (it.showSecondaryImage) {
          let secId = it.secondaryWpMediaId || 0;
          if (!(secId > 0 && it.secondaryWpSourceUrl)) {
            let secData =
              it.secondaryUseCleaned && it.secondaryCleanedDataUrl
                ? it.secondaryCleanedDataUrl
                : it.secondaryOriginalDataUrl || '';
            const remoteSecUrl =
              it.secondaryImageUrl ||
              (Array.isArray(it.alternateImageUrls) ? it.alternateImageUrls[1] || '' : '');
            if (!secData && remoteSecUrl) {
              const fetchResp = await fetch('/api/vendor/fetch-image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imageUrl: remoteSecUrl }),
              });
              const fetchData = await fetchResp.json();
              if (fetchResp.ok && fetchData.dataUrl) {
                secData = fetchData.dataUrl;
              }
            }
            if (secData && secData.startsWith('data:')) {
              setWooPushProgress(
                `Product ${pos + 1}/${includedIndices.length} (${productName}): Uploading spec/view photo...`
              );
              const secSlug = slugify(
                `${effectiveBrandName}-${it.modelNumber || productName}-specs`
              );
              const secMediaResp = await fetch('/api/wp/media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  siteUrl: wpConnection.siteUrl,
                  username: wpConnection.username,
                  appPassword: effectiveWpPassword,
                  dataUrl: secData,
                  filename: `${secSlug}.jpg`,
                  altText: `${productName} Specifications — ${effectiveBrandName}`,
                  caption: keepModelNumbers && it.modelNumber ? `Model #: ${it.modelNumber}` : '',
                }),
              });
              const secMediaJson = await secMediaResp.json();
              if (secMediaResp.ok && secMediaJson.wpMediaId) {
                secId = secMediaJson.wpMediaId;
                it = {
                  ...it,
                  secondaryWpMediaId: secMediaJson.wpMediaId,
                  secondaryWpSourceUrl: secMediaJson.wpSourceUrl,
                  secondaryCleaned: Boolean(
                    (it.secondaryUseCleaned && it.secondaryCleanedDataUrl) || it.secondaryCleaned
                  ),
                };
                updatedItems[idx] = it;
              }
            }
          }
          addGalleryId(secId);
        }

        // 3. Upload ALL included extra gallery photos (2nd, 3rd, 4th, 5th+)
        const galList = getItemGalleryList(it);
        if (galList.length > 0) {
          const primaryKey = normalizePhotoUrlKey(it.wpSourceUrl || it.imageUrl || '');
          const secKey = normalizePhotoUrlKey(it.secondaryImageUrl || '');
          const nextGal = [...galList];
          let galChanged = false;

          for (let gIdx = 0; gIdx < nextGal.length; gIdx++) {
            const g = nextGal[gIdx];
            if (g.included === false) continue;

            const gUrlKey = normalizePhotoUrlKey(g.wpSourceUrl || g.imageUrl || '');
            if (primaryKey && gUrlKey && gUrlKey === primaryKey && !g.cleanedDataUrl && !g.originalDataUrl) {
              continue;
            }

            if (g.wpMediaId && g.wpMediaId > 0) {
              addGalleryId(g.wpMediaId);
              continue;
            }

            // Reuse secondary Media ID if this gallery photo matches the secondary image
            if (
              it.secondaryWpMediaId &&
              it.secondaryWpMediaId > 0 &&
              ((gIdx === 0 && !g.cleanedDataUrl && !g.originalDataUrl) ||
                (secKey && gUrlKey === secKey && !g.cleanedDataUrl))
            ) {
              nextGal[gIdx] = {
                ...g,
                wpMediaId: it.secondaryWpMediaId,
                wpSourceUrl: it.secondaryWpSourceUrl || g.wpSourceUrl,
              };
              galChanged = true;
              addGalleryId(it.secondaryWpMediaId);
              continue;
            }

            let gData = g.useCleaned && g.cleanedDataUrl ? g.cleanedDataUrl : g.originalDataUrl || '';
            if (!gData && g.imageUrl && !g.imageUrl.startsWith('data:')) {
              setWooPushProgress(
                `Product ${pos + 1}/${includedIndices.length} (${productName}): Downloading photo ${gIdx + 2}...`
              );
              const fetchResp = await fetch('/api/vendor/fetch-image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imageUrl: g.imageUrl }),
              });
              const fetchData = await fetchResp.json();
              if (fetchResp.ok && fetchData.dataUrl) {
                gData = fetchData.dataUrl;
              }
            }

            if (!gData || !gData.startsWith('data:')) continue;

            setWooPushProgress(
              `Product ${pos + 1}/${includedIndices.length} (${productName}): Uploading photo ${gIdx + 2}...`
            );
            const gSlug = slugify(
              `${effectiveBrandName}-${it.modelNumber || productName}-view-${gIdx + 2}`
            );
            const gMediaResp = await fetch('/api/wp/media', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                siteUrl: wpConnection.siteUrl,
                username: wpConnection.username,
                appPassword: effectiveWpPassword,
                dataUrl: gData,
                filename: `${gSlug}.jpg`,
                altText: `${productName} View ${gIdx + 2} — ${effectiveBrandName}`,
                caption: g.caption || '',
              }),
            });
            const gMediaJson = await gMediaResp.json();
            if (gMediaResp.ok && gMediaJson.wpMediaId) {
              nextGal[gIdx] = {
                ...g,
                wpMediaId: gMediaJson.wpMediaId,
                wpSourceUrl: gMediaJson.wpSourceUrl,
                cleaned: Boolean((g.useCleaned && g.cleanedDataUrl) || g.cleaned),
              };
              galChanged = true;
              addGalleryId(gMediaJson.wpMediaId);
            }
          }

          if (galChanged) {
            it = { ...it, galleryImages: nextGal };
            updatedItems[idx] = it;
          }
        }

        // 4. Build concise 1-line Short Description (matches GH 808 Flooring card excerpt) + full HTML Specs
        const cleanFeatures = (it.features || []).map((f) => f.trim()).filter(Boolean);
        const cleanDesc = (it.description || '').trim();
        const shortDescription =
          cleanFeatures.length > 0
            ? cleanFeatures.slice(0, 3).join(' · ').slice(0, 180)
            : cleanDesc.slice(0, 180);

        const descParts: string[] = [];
        if (keepModelNumbers && it.modelNumber?.trim()) {
          descParts.push(`<p><strong>Model #:</strong> ${escapeHtmlInline(it.modelNumber.trim())}</p>`);
        }
        if (cleanDesc) {
          cleanDesc
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean)
            .forEach((para) => {
              descParts.push(`<p>${escapeHtmlInline(para)}</p>`);
            });
        }
        if (cleanFeatures.length > 0) {
          descParts.push(
            `<h4>Specifications &amp; Features</h4><ul>${cleanFeatures
              .map((f) => `<li>${escapeHtmlInline(f)}</li>`)
              .join('')}</ul>`
          );
        }

        // 5. Create native WooCommerce Product on WordPress
        setWooPushProgress(
          `Creating WooCommerce product ${pos + 1} of ${includedIndices.length}: ${productName}...`
        );
        const wooResp = await fetch('/api/wp/woo-products/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteUrl: wpConnection.siteUrl,
            username: wpConnection.username,
            appPassword: effectiveWpPassword,
            categoryName: finalCatName,
            status: publishMode,
            product: {
              name: productName,
              sku: keepModelNumbers ? it.modelNumber || '' : '',
              shortDescription,
              description: descParts.join('\n'),
              price: pricingMode === 'keep' ? it.price || '' : '',
              mainMediaId,
              galleryMediaIds,
            },
          }),
        });
        const wooJson = await wooResp.json();
        if (!wooResp.ok) {
          throw new Error(wooJson.error || `Failed to create WooCommerce product "${productName}".`);
        }

        createdCount += 1;
        totalPhotosAttached += (mainMediaId > 0 ? 1 : 0) + galleryMediaIds.length;
        if (wooJson.mode === 'wp_v2' || wooJson.mode === 'wc_v3') {
          lastMode = wooJson.mode;
        }
        if (wooJson.galleryNativeAttached) {
          anyNativeGallery = true;
        }
        if (!sampleUrl && wooJson.wpProductUrl) {
          sampleUrl = wooJson.wpProductUrl;
          sampleEditUrl = wooJson.wpEditUrl || '';
        }
      }

      setItems(updatedItems);
      const baseSite = wpConnection.siteUrl.replace(/\/+$/, '');
      const productsUrl = `${baseSite}/wp-admin/edit.php?post_type=product`;

      setWooPushResult({
        count: createdCount,
        categoryName: finalCatName,
        mode: lastMode,
        productsUrl,
        sampleUrl,
        sampleEditUrl,
        totalPhotos: totalPhotosAttached,
        galleryNativeAttached: anyNativeGallery,
      });

      onNotify(
        `Created ${createdCount} WooCommerce ${
          createdCount === 1 ? 'product' : 'products'
        } in category "${finalCatName}" (${totalPhotosAttached} photos uploaded)!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WooCommerce product push failed.';
      setStudioError(msg);
      onNotify(msg, 'error');
    } finally {
      setWooPushProgress(null);
    }
  };

  const handleCopyGutenberg = async () => {
    try {
      await navigator.clipboard.writeText(compiledGutenberg);
      onNotify('Copied WordPress Gutenberg block code.', 'info');
    } catch {
      onNotify('Could not copy automatically — copy directly from the box.', 'error');
    }
  };

  const steps: Array<{ id: BuilderStep; label: string }> = [
    { id: 1, label: '1. Paste Vendor URL' },
    { id: 2, label: `2. Review & Remove Logos${items.length ? ` (${includedItems.length})` : ''}` },
    { id: 3, label: '3. Preview & Place on WordPress' },
  ];

  return (
    <div className="max-w-6xl space-y-6">
      {/* Hidden inputs for uploading replacement photos, spec sheets, and company logo */}
      <input
        ref={itemFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => handleUploadItemPhoto(e.target.files)}
        className="hidden"
      />
      <input
        ref={secondaryFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => handleUploadSecondaryPhoto(e.target.files)}
        className="hidden"
      />
      <input
        ref={galleryFileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => void handleUploadGalleryPhotos(e.target.files)}
        className="hidden"
      />
      <input
        ref={logoFileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => handleUploadLogoFile(e.target.files)}
        className="hidden"
      />

      {/* Header & Clean 3-Step Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Clone &amp; Rebrand Vendor Page
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Your Brand: <strong className="text-slate-700">{effectiveBrandName}</strong>
            <span className="mx-2">·</span>
            WordPress:{' '}
            <strong className="text-slate-700">
              {wpConnection?.siteUrl ? cleanSiteName : 'Not connected'}
            </strong>
            {wpPageId > 0 && (
              <>
                <span className="mx-2">·</span>
                <span className="font-mono">WP Page #{wpPageId}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                step === s.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {studioError && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span className="flex-1">{studioError}</span>
          <button
            type="button"
            onClick={() => setStudioError(null)}
            className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* STEP 1: PASTE VENDOR URL & PICK YOUR RULES                          */}
      {/* =================================================================== */}
      {step === 1 && (
        <div className="space-y-6">
          {onGoToUpgradeWp && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                <strong className="text-slate-900">Want to upgrade or rebuild an existing page on your site?</strong>{' '}
                Load any live or draft page directly from{' '}
                <span className="font-mono">{wpConnection?.siteUrl || 'WordPress'}</span> to modernize its copy, edit photos, or redesign its layout.
              </div>
              <button
                type="button"
                onClick={onGoToUpgradeWp}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Browse Existing WP Pages
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Paste any vendor webpage to turn it into your own WordPress page
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Paste a full vendor collection page (like all toilets on Suneli) or a single product
                page. We&apos;ll pull every item, strip vendor branding, apply your pricing &amp; model
                number rules, and let you remove vendor logos before placing it on{' '}
                <strong className="text-slate-800">{wpConnection?.siteUrl || 'your WordPress site'}</strong>.
              </p>
            </div>

            {/* Prominent URL Bar */}
            <div className="space-y-2">
              <label htmlFor="vendor-page-url" className="block text-xs font-semibold text-slate-800">
                Vendor Webpage URL
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  id="vendor-page-url"
                  type="url"
                  placeholder="https://suneli.com/collections/toilets"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleImportAndRebrandUrl();
                    }
                  }}
                  className="flex-1 px-4 py-3 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <button
                  type="button"
                  disabled={Boolean(importProgress) || isRebranding}
                  onClick={() => handleImportAndRebrandUrl()}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {importProgress || isRebranding ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Wand2 className="w-4 h-4" />
                  )}
                  {importProgress ? 'Importing & Rebranding...' : 'Import & Rebrand Page'}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Supports Shopify collections, WooCommerce catalogs, and single product pages.</span>
                <button
                  type="button"
                  disabled={Boolean(importProgress)}
                  onClick={() => handleImportAndRebrandUrl('https://suneli.com/collections/toilets')}
                  className="text-blue-700 font-medium hover:underline whitespace-nowrap"
                >
                  Try with https://suneli.com/collections/toilets
                </button>
              </div>
            </div>

            {importProgress && (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-900">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" />
                <span>{importProgress}</span>
              </div>
            )}

            {/* Plain-English Rules Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-5 border-t border-slate-200">
              {/* Left: Pricing & Content Rules */}
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    What should we do with vendor pricing?
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'hide', label: 'Hide Pricing' },
                        { id: 'request_quote', label: 'Request Quote' },
                        { id: 'keep', label: 'Keep Pricing' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPricingMode(opt.id)}
                        className={`px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          pricingMode === opt.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepModelNumbers}
                      onChange={(e) => setKeepModelNumbers(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900">Keep Model / Item Numbers</strong> (e.g.{' '}
                      <span className="font-mono">CT-V8700</span>) so customers and staff can reference exact products
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepDescriptions}
                      onChange={(e) => setKeepDescriptions(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900">Keep Descriptions &amp; Specs</strong>{' '}
                      (rewritten in {effectiveBrandName}&apos;s voice with vendor names removed)
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCleanOnImport}
                      onChange={(e) => setAutoCleanOnImport(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900">
                        Auto-Recreate All Photos &amp; Clean All Spec Sheets
                      </strong>{' '}
                      (automatically remakes every main product photo and removes logos/vendor text from every spec sheet underneath right on import)
                    </span>
                  </label>
                </div>

                <div className="space-y-1.5 pt-1">
                  <label htmlFor="custom-instructions" className="block text-xs font-medium text-slate-700">
                    Extra Instructions (Optional)
                  </label>
                  <input
                    id="custom-instructions"
                    type="text"
                    maxLength={400}
                    placeholder="e.g. Emphasize showroom availability, leave out prices, keep all specs"
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Right: Your Company Logo Placement */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showBrandLogo}
                        onChange={(e) => setShowBrandLogo(e.target.checked)}
                        className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                      <span className="text-xs font-semibold text-slate-900">
                        Repeat Logo Inside Page Body (Optional)
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={onGoToBrand}
                      className="text-xs text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Edit Brand
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Off by default because your WordPress site header already displays your logo. Pull or upload your logo below to stamp it on product photos or enable it inside the intro banner.
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4 flex items-center justify-center min-h-[76px]">
                  {effectiveLogoUrl ? (
                    <img
                      src={effectiveLogoUrl}
                      alt={`${effectiveBrandName} Logo`}
                      referrerPolicy="no-referrer"
                      className="max-h-12 max-w-[200px] object-contain"
                    />
                  ) : (
                    <div className="text-center text-xs text-slate-500">
                      No company logo loaded yet — pull it from WordPress or upload a PNG/JPG below.
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isFetchingLogo}
                    onClick={handlePullLogoFromWp}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isFetchingLogo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Globe className="w-3.5 h-3.5" />
                    )}
                    Pull Logo from WordPress
                  </button>
                  <button
                    type="button"
                    disabled={isUploadingLogo}
                    onClick={() => logoFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isUploadingLogo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Upload Logo File
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
              <span>
                Vendor blocking automated scraping?{' '}
                <button
                  type="button"
                  onClick={handleStartManualPage}
                  className="text-slate-800 font-medium underline hover:text-blue-700"
                >
                  Build a page manually with uploaded photos
                </button>
              </span>
              {!hasWpCredentials && (
                <button
                  type="button"
                  onClick={onGoToWordPress}
                  className="text-amber-700 font-medium hover:underline whitespace-nowrap"
                >
                  WordPress not connected yet → Verify Permissions
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* STEP 2: REVIEW PRODUCTS, REMOVE VENDOR LOGOS & CUSTOMIZE            */}
      {/* =================================================================== */}
      {step === 2 && (
        <div className="space-y-6">
          {/* Existing WordPress Page Upgrade Context Banner */}
          {upgradeSource && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-blue-950">
                    Upgrading Existing WordPress Page #{upgradeSource.id} ({upgradeSource.builderHint})
                  </div>
                  <div className="text-xs text-blue-900/80">{upgradeSource.summary}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {upgradeSource.link && (
                    <a
                      href={upgradeSource.link}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-800 bg-white border border-blue-200 hover:bg-blue-50 rounded-md whitespace-nowrap"
                    >
                      View Original Page
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {onGoToUpgradeWp && (
                    <button
                      type="button"
                      onClick={onGoToUpgradeWp}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                    >
                      Pick Another Page
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={400}
                  placeholder="Ask AI for another change to this page (e.g. 'Shorten descriptions, emphasize our Las Vegas showroom')..."
                  value={upgradeRefinementPrompt}
                  onChange={(e) => setUpgradeRefinementPrompt(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-xs bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  disabled={isRebranding || !upgradeRefinementPrompt.trim()}
                  onClick={handleRerunAiCopy}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {isRebranding ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  Apply AI Page Change
                </button>
              </div>
            </div>
          )}

          {/* Always-Available "Missing Something? Tell the App" Interactive Revision Bar */}
          <div className="bg-white border border-blue-200 rounded-xl p-5 shadow-xs space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-blue-700 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Missing Something? Tell the App What to Pull or Fix
                  </h2>
                  <p className="text-xs text-slate-600">
                    Notice missing specs, size charts hidden in a 2nd/hover photo, wrong finishes, or anything else? Describe it below — the app can read the vendor&apos;s spec-sheet photos and update every card automatically.
                  </p>
                </div>
              </div>
              {revisionUndoSnapshot && (
                <button
                  type="button"
                  onClick={handleUndoLastRevision}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap self-start sm:self-center shrink-0"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Undo Last Fix
                </button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                maxLength={500}
                placeholder="e.g. 'Pull the shower door specs & size chart from the 2nd photo under each picture' or 'Include the spec sheet diagram on every card'"
                value={revisionPrompt}
                onChange={(e) => setRevisionPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isRevisingPage && revisionPrompt.trim()) {
                    e.preventDefault();
                    void handleApplyPageRevision();
                  }
                }}
                className="flex-1 px-3.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                disabled={isRevisingPage || !revisionPrompt.trim()}
                onClick={() => void handleApplyPageRevision()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {isRevisingPage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {isRevisingPage ? 'Scanning & Fixing...' : 'Tell App & Fix Page'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isExtractingAllSpecs || isRevisingPage || includedItems.length === 0}
                  onClick={() => void handleExtractSpecsFromPhotos()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  {isExtractingAllSpecs ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanEye className="w-3.5 h-3.5" />
                  )}
                  Read Missing Specs from Photos (AI Vision)
                </button>

                {itemsWithSecondaryCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleToggleAllSecondaryImages(shownSecondaryCount === 0)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      shownSecondaryCount > 0
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                        : 'text-slate-700 bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {shownSecondaryCount > 0
                      ? `Showing 2nd Photo / Spec Sheet (${shownSecondaryCount}/${itemsWithSecondaryCount}) — Hide`
                      : `Show 2nd Photo / Spec Sheet on Cards (${itemsWithSecondaryCount})`}
                  </button>
                )}

                {shownSecondaryCount > 0 && !batchCleanProgress && (
                  <button
                    type="button"
                    onClick={() => void handleCleanAllSecondaryPhotos()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                    Remove Logos Off Spec Sheets (AI)
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={revisionInspectImages}
                  onChange={(e) => setRevisionInspectImages(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                Also scan 2nd/spec-sheet photos with AI Vision
              </label>
            </div>

            {lastRevisionSummary && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold">Updated:</strong> {lastRevisionSummary}
                </span>
              </div>
            )}
          </div>

          {/* Top Action & Quick Settings Toolbar */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900 tabular-nums">
                {includedItems.length} of {items.length} products selected · {cleanedCount} photos
                logo-cleaned
              </div>
              <div className="text-xs text-slate-600">
                {removedVendorTerms.length > 0 ? (
                  <>
                    Vendor branding stripped:{' '}
                    <span className="font-mono text-slate-800">{removedVendorTerms.join(', ')}</span>
                  </>
                ) : (
                  <>Review your products, remove any vendor logos from photos, then preview your WordPress page.</>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {batchCleanProgress ? (
                <button
                  type="button"
                  onClick={() => {
                    batchCancelRef.current = true;
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-amber-950 bg-amber-100 border border-amber-300 rounded-lg whitespace-nowrap"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {batchCleanProgress.current}/{batchCleanProgress.total}
                  {batchCleanProgress.label ? ` · ${batchCleanProgress.label}` : ''} (Stop)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={includedItems.length === 0}
                    onClick={() => handleCleanAllPhotos('recreate_showroom')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    title="Recreates every main photo AND removes vendor logos from every extra gallery photo & spec sheet"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Recreate All Photos &amp; Gallery
                  </button>
                  <button
                    type="button"
                    disabled={includedItems.length === 0}
                    onClick={() => handleCleanAllSecondaryPhotos(undefined, true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    title="Removes vendor logos and headers from all extra photos & spec sheets underneath"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Clean All Extra Photos{totalExtraGalleryPhotosCount > 0 ? ` (${totalExtraGalleryPhotosCount})` : ''}
                  </button>
                  <button
                    type="button"
                    disabled={includedItems.length === 0}
                    onClick={() => handleCleanAllPhotos('recreate_studio_white')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    title="Recreates every main photo as pure white #FFFFFF studio catalog AND cleans all extra photos"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-slate-700" />
                    Pure White Studio + Extra
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={isRebranding || items.length === 0}
                onClick={handleRerunAiCopy}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {isRebranding ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Re-run Copy
              </button>

              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
              >
                Preview &amp; Place on WordPress
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Live Display Controls, Showroom Design Theme & Page Header Settings */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'hide', label: 'Hide Pricing' },
                      { id: 'request_quote', label: 'Request Pricing' },
                      { id: 'keep', label: 'Show Pricing' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPricingMode(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        pricingMode === opt.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={keepModelNumbers}
                    onChange={(e) => setKeepModelNumbers(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Show Model #
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={keepDescriptions}
                    onChange={(e) => setKeepDescriptions(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Show Descriptions
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showPageHeader}
                    onChange={(e) => setShowPageHeader(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Editable Intro Banner
                </label>

                <label
                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap"
                  title="Your WordPress site header already shows your logo; check this only if you also want it repeated inside the page body."
                >
                  <input
                    type="checkbox"
                    checked={showBrandLogo}
                    onChange={(e) => setShowBrandLogo(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Repeat Logo in Body
                </label>
              </div>
            </div>

            {/* Live Website Style Match Banner */}
            {wpConnection?.siteUrl && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-2.5 text-xs text-slate-700">
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-slate-300 shrink-0"
                    style={{ backgroundColor: siteStyle?.accentColor || effectiveBrandColor }}
                  />
                  <span>
                    <strong className="text-slate-900">Website Style Match:</strong>{' '}
                    {isAnalyzingSite
                      ? `Inspecting ${wpConnection.siteUrl}...`
                      : siteStyle?.summary || `Connected to ${cleanSiteName}`}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isAnalyzingSite}
                  onClick={() => void analyzeConnectedWebsite(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                >
                  {isAnalyzingSite ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Globe className="w-3 h-3" />
                  )}
                  Re-Scan My Website
                </button>
              </div>
            )}

            {/* Design Style, Spec Sheet Hover Mode, Photo Framing & Grid Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600">Page Design:</span>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'site_match', label: 'Match My Website' },
                      { id: 'showroom_light', label: 'Showroom Stone' },
                      { id: 'minimal_editorial', label: 'Minimal Editorial' },
                      { id: 'dark_header', label: 'Dark Header' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setPageTheme(t.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        pageTheme === t.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Specs &amp; Extra Photos:</span>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg flex-wrap">
                    {(
                      [
                        { id: 'popup_specs', label: 'Click Photo → Specs Popup' },
                        { id: 'gallery_below', label: 'Photos Under Photo' },
                        { id: 'hover', label: 'Hover Behind Photo' },
                        { id: 'below', label: 'Below Card' },
                        { id: 'hidden', label: 'Hide' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSelectSpecSheetDisplay(m.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                          specSheetDisplay === m.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Photos:</span>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPhotoFit('contain')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                        photoFit === 'contain'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Fit Whole (4:3)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoFit('cover')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                        photoFit === 'cover'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Fill Frame (4:3)
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Grid:</span>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setColumnsPerRow(2)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                        columnsPerRow === 2 ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      2 Col
                    </button>
                    <button
                      type="button"
                      onClick={() => setColumnsPerRow(3)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                        columnsPerRow === 3 ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      3 Col
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Your WordPress Page Title
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={rebrandedTitle}
                  onChange={(e) => {
                    setRebrandedTitle(e.target.value);
                    if (!wpPageId) setSlug(slugify(e.target.value));
                  }}
                  placeholder="e.g. Modern Smart & One-Piece Toilets"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  WordPress Page URL Slug
                </label>
                <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden">
                  <span className="px-3 py-2 text-xs font-mono text-slate-500 bg-slate-50 border-r border-slate-200 whitespace-nowrap">
                    /
                  </span>
                  <input
                    type="text"
                    maxLength={160}
                    value={slug}
                    onChange={(e) => setSlug(slugify(e.target.value))}
                    className="flex-1 px-3 py-2 text-sm font-mono focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Top Intro Copy (Your Brand Voice)
                </label>
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={editorialIntro}
                  onChange={(e) => setEditorialIntro(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed"
                />
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Optional Logo Cleanup Hint (for AI Photo Cleaner)
                  </label>
                  <input
                    type="text"
                    maxLength={250}
                    placeholder="e.g. Remove Suneli logo in top-left corner and any text watermarks"
                    value={logoCleanHint}
                    onChange={(e) => setLogoCleanHint(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">CTA Button Text</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={ctaButtonLabel}
                      onChange={(e) => setCtaButtonLabel(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">CTA Link</label>
                    <input
                      type="text"
                      maxLength={300}
                      value={ctaButtonUrl}
                      onChange={(e) => setCtaButtonUrl(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Product Cards Editor Grid */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Imported Products ({items.length})
              </h2>
              <button
                type="button"
                onClick={handleAddBlankItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Product Manually
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {items.map((item) => {
                const displayImg = getDisplayImageForItem(item);
                const isCleaned = Boolean((item.useCleaned && item.cleanedDataUrl) || item.cleaned);

                return (
                  <div
                    key={item.id}
                    className={`bg-white border rounded-xl overflow-hidden flex flex-col transition-opacity ${
                      item.included ? 'border-slate-200' : 'border-slate-200 opacity-55'
                    }`}
                  >
                    {/* Card Header Bar */}
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.included}
                          onChange={(e) =>
                            handleUpdateItem(item.id, { included: e.target.checked })
                          }
                          className="rounded border-slate-300 text-blue-700"
                        />
                        Include on page
                      </label>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-medium ${
                            isCleaned ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {item.isCleaning
                            ? item.cleanNote || 'Working...'
                            : isCleaned
                              ? item.cleanNote || 'Logo Removed'
                              : 'Original Photo'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          className="text-slate-400 hover:text-red-600 p-0.5"
                          aria-label="Remove product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Product Photo (Clickable to open full Photo Editor) */}
                    <div
                      onClick={() => {
                        if (displayImg && !item.isCleaning && loadingManualId !== item.id) {
                          void handleOpenManualCleaner(item);
                        }
                      }}
                      className={`group relative aspect-[4/3] bg-slate-100 border-b border-slate-200 flex items-center justify-center overflow-hidden ${
                        displayImg ? 'cursor-pointer' : ''
                      }`}
                      title={displayImg ? 'Click to open full Photo Editor' : undefined}
                    >
                      {displayImg ? (
                        <>
                          <img
                            src={displayImg}
                            alt={item.rebrandedName || item.modelNumber}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain bg-white"
                          />
                          {!item.isCleaning && loadingManualId !== item.id && (
                            <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition-colors flex items-center justify-center">
                              <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-900 text-xs font-medium rounded-lg shadow-sm">
                                <Crop className="w-3.5 h-3.5 text-blue-700" />
                                Edit Photo
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-center p-4">
                          <ImageIcon className="w-6 h-6 text-slate-300 mx-auto mb-1" />
                          <span className="text-xs text-slate-400">No photo</span>
                        </div>
                      )}
                      {(item.isCleaning || loadingManualId === item.id) && (
                        <div className="absolute inset-0 bg-slate-900/50 flex flex-col items-center justify-center text-white text-xs gap-2 px-4 text-center">
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>
                            {loadingManualId === item.id
                              ? 'Opening Photo Editor...'
                              : item.cleanNote || 'Generating clean showroom photo...'}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Alternate Vendor Photo Picker (when vendor page had multiple angles) */}
                    {Array.isArray(item.alternateImageUrls) && item.alternateImageUrls.length > 1 && (
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
                        <span className="text-[11px] text-slate-500 whitespace-nowrap mr-1">
                          Angles:
                        </span>
                        {item.alternateImageUrls.slice(0, 6).map((altUrl, idx) => {
                          const isSelected = !item.useCleaned && item.imageUrl === altUrl;
                          return (
                            <button
                              key={altUrl}
                              type="button"
                              onClick={() => handleSelectVendorAngle(item.id, altUrl)}
                              className={`w-9 h-9 rounded border overflow-hidden bg-white shrink-0 transition-all ${
                                isSelected
                                  ? 'border-blue-700 ring-2 ring-blue-600/25'
                                  : 'border-slate-200 hover:border-slate-400'
                              }`}
                              title={`Use vendor photo ${idx + 1}`}
                            >
                              <img
                                src={altUrl}
                                alt={`Angle ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Per-Photo Action Row */}
                    <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={loadingManualId === item.id || item.isCleaning || !displayImg}
                        onClick={() => handleOpenManualCleaner(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                      >
                        {loadingManualId === item.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Crop className="w-3 h-3" />
                        )}
                        Edit Photo
                      </button>

                      <button
                        type="button"
                        disabled={item.isCleaning || item.isCleaningSecondary || !displayImg}
                        onClick={() => void handleRecreateItemAndSpec(item, 'recreate_showroom')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                        title="Recreates a brand-new original showroom photo AND automatically removes vendor logos from the spec sheet underneath"
                      >
                        <Sparkles className="w-3 h-3" />
                        Recreate Photo + Spec
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setUploadTargetItemId(item.id);
                          itemFileInputRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md whitespace-nowrap"
                        title="Replace with uploaded photo from computer"
                      >
                        <Upload className="w-3 h-3" />
                        Replace
                      </button>

                      {item.cleanedDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateItem(item.id, { useCleaned: !item.useCleaned })
                          }
                          className="ml-auto inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {item.useCleaned ? 'Original' : 'Edited'}
                        </button>
                      )}
                    </div>

                    {/* Editable Product Fields */}
                    <div className="p-4 space-y-3 flex-1">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Model #
                          </label>
                          <input
                            type="text"
                            maxLength={80}
                            placeholder="e.g. CT-V8700"
                            value={item.modelNumber}
                            onChange={(e) =>
                              handleUpdateItem(item.id, { modelNumber: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Price ({pricingMode === 'hide' ? 'Hidden' : pricingMode === 'request_quote' ? 'Quote' : 'Shown'})
                          </label>
                          <input
                            type="text"
                            maxLength={60}
                            disabled={pricingMode !== 'keep'}
                            placeholder={pricingMode === 'hide' ? 'Hidden' : '$0.00'}
                            value={
                              pricingMode === 'hide'
                                ? ''
                                : pricingMode === 'request_quote'
                                  ? 'Call / Request Pricing'
                                  : item.price
                            }
                            onChange={(e) => handleUpdateItem(item.id, { price: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md disabled:bg-slate-50 disabled:text-slate-400"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Rebranded Product Name
                        </label>
                        <input
                          type="text"
                          maxLength={160}
                          value={item.rebrandedName}
                          onChange={(e) =>
                            handleUpdateItem(item.id, { rebrandedName: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md"
                        />
                      </div>

                      {/* Additional Photos & Spec Sheets Manager (Supports 2–8 Photos per Product) */}
                      {(() => {
                        const galList = getItemGalleryList(item);
                        const includedGalCount = galList.filter((g) => g.included !== false).length;
                        return (
                          <div className="pt-2 border-t border-slate-100 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-700">
                                Extra Photos / Spec Sheets ({includedGalCount} included)
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setUploadGalleryTargetId(item.id);
                                  galleryFileInputRef.current?.click();
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                              >
                                <Plus className="w-3 h-3" />
                                Add Photos
                              </button>
                            </div>

                            {galList.length > 0 ? (
                              <div className="space-y-1.5">
                                {galList.map((g, gIdx) => {
                                  const gDisplay = getDisplayGalleryImageUrl(g);
                                  const gCleaned = Boolean((g.useCleaned && g.cleanedDataUrl) || g.cleaned);
                                  const gLoadKey = `${item.id}:gallery:${g.id}`;
                                  return (
                                    <div
                                      key={g.id}
                                      className={`flex items-center gap-2 p-1.5 rounded-lg border transition-opacity ${
                                        g.included === false
                                          ? 'bg-slate-50/60 border-slate-200/70 opacity-55'
                                          : 'bg-slate-50 border-slate-200'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={g.included !== false}
                                        onChange={(e) =>
                                          handleToggleGalleryImage(item.id, g.id, e.target.checked)
                                        }
                                        title="Include this extra photo under the main product photo"
                                        className="rounded border-slate-300 text-blue-700 shrink-0"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleOpenManualCleaner(item, 'gallery', g.id)
                                        }
                                        className="w-11 h-10 rounded border border-slate-200 bg-white overflow-hidden shrink-0 hover:border-blue-600 transition-colors"
                                        title="Click to open full Photo Editor"
                                      >
                                        {gDisplay ? (
                                          <img
                                            src={gDisplay}
                                            alt={`Photo ${gIdx + 2}`}
                                            referrerPolicy="no-referrer"
                                            className="w-full h-full object-contain"
                                          />
                                        ) : (
                                          <ImageIcon className="w-4 h-4 text-slate-300 mx-auto" />
                                        )}
                                      </button>
                                      <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-700">
                                          <span className="truncate">
                                            Photo #{gIdx + 2}
                                            {gCleaned && (
                                              <span className="text-[10px] text-emerald-700 font-semibold ml-1">
                                                · Cleaned
                                              </span>
                                            )}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveGalleryImage(item.id, g.id)}
                                            className="text-slate-400 hover:text-red-600 p-0.5 shrink-0"
                                            title="Remove extra photo"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={loadingManualId === gLoadKey || g.isCleaning}
                                            onClick={() =>
                                              void handleOpenManualCleaner(item, 'gallery', g.id)
                                            }
                                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap"
                                          >
                                            {loadingManualId === gLoadKey ? (
                                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                            ) : (
                                              <Crop className="w-2.5 h-2.5" />
                                            )}
                                            Edit
                                          </button>
                                          <button
                                            type="button"
                                            disabled={g.isCleaning}
                                            onClick={() => void handleCleanGalleryImage(item, g.id)}
                                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap"
                                          >
                                            {g.isCleaning ? (
                                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                            ) : (
                                              <Sparkles className="w-2.5 h-2.5" />
                                            )}
                                            Clean
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handlePromoteGalleryImageToMain(item.id, g.id)
                                            }
                                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap"
                                            title="Make this the Main Photo and move current Main Photo underneath"
                                          >
                                            <RefreshCw className="w-2.5 h-2.5" />
                                            Make Main
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-400 italic">
                                No extra photos yet — click &ldquo;+ Add Photos&rdquo; to attach room scenes, angles, or spec sheets.
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {keepDescriptions && (
                        <>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 mb-1">
                              Description
                            </label>
                            <textarea
                              rows={2}
                              maxLength={800}
                              value={item.description}
                              onChange={(e) =>
                                handleUpdateItem(item.id, { description: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md leading-relaxed"
                            />
                          </div>

                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="block text-[11px] font-medium text-slate-500">
                                Specs &amp; Key Features (1 per line)
                              </label>
                              <button
                                type="button"
                                disabled={item.isExtractingSpecs || !displayImg}
                                onClick={() => void handleExtractSpecsFromPhotos(item.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-40 whitespace-nowrap"
                                title="Use AI Vision to read specs, dimensions, finishes, and size tables directly from this product's photos"
                              >
                                {item.isExtractingSpecs ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <ScanEye className="w-3 h-3" />
                                )}
                                Read from Photos
                              </button>
                            </div>
                            <textarea
                              rows={4}
                              value={item.features.join('\n')}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  features: e.target.value
                                    .split('\n')
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                    .slice(0, 12),
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md leading-relaxed"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Step 2 Footer */}
          <div className="flex items-center justify-between pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Vendor URL
            </button>
            <button
              type="button"
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              Preview Finished Page
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* STEP 3: VISUAL PREVIEW & PLACE ON WORDPRESS                         */}
      {/* =================================================================== */}
      {step === 3 && (
        <div className="space-y-6">
          {/* Quick "Missing Something? Tell the App" Bar right in Preview too */}
          <div className="bg-white border border-blue-200 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <MessageSquarePlus className="w-4 h-4 text-blue-700 shrink-0" />
                Spot something missing in the preview? Tell the app and it will update the page live:
              </div>
              {revisionUndoSnapshot && (
                <button
                  type="button"
                  onClick={handleUndoLastRevision}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap self-start sm:self-center"
                >
                  <Undo2 className="w-3 h-3" />
                  Undo Last Fix
                </button>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                maxLength={500}
                placeholder="e.g. 'Pull missing specs & size chart from the hover photo' or 'Show the cleaned spec sheet under each door'..."
                value={revisionPrompt}
                onChange={(e) => setRevisionPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isRevisingPage && revisionPrompt.trim()) {
                    e.preventDefault();
                    void handleApplyPageRevision();
                  }
                }}
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                disabled={isRevisingPage || !revisionPrompt.trim()}
                onClick={() => void handleApplyPageRevision()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                {isRevisingPage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {isRevisingPage ? 'Updating...' : 'Fix Page'}
              </button>
            </div>
            {lastRevisionSummary && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                <strong>Updated:</strong> {lastRevisionSummary}
              </div>
            )}
          </div>

          {/* Publish Controls & Action Banner */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            {/* Safe Target Choice when Upgrading an Existing WordPress Page */}
            {upgradeSource && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="text-xs font-semibold text-slate-900">
                  Where Should We Place This Upgraded Page on WordPress?
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setUpgradeTargetMode('new_draft');
                      setPublishMode('draft');
                    }}
                    className={`p-3 text-left rounded-lg border transition-colors ${
                      upgradeTargetMode === 'new_draft'
                        ? 'bg-white border-blue-700 ring-2 ring-blue-600/15'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Save as New Private Draft (Safest)
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Keeps original Page #{upgradeSource.id} 100% untouched while creating a private preview draft you can inspect side-by-side.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setUpgradeTargetMode('replace_existing')}
                    className={`p-3 text-left rounded-lg border transition-colors ${
                      upgradeTargetMode === 'replace_existing'
                        ? 'bg-white border-amber-600 ring-2 ring-amber-500/15'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Replace / Update Existing Page #{upgradeSource.id} Directly
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Updates Page #{upgradeSource.id} in place on WordPress. WordPress automatically keeps a Revision backup in case you ever want to roll back.
                    </div>
                  </button>
                </div>

                {upgradeTargetMode === 'replace_existing' && upgradeSource.builderHint === 'Elementor' && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Heads up: Original Page #{upgradeSource.id} used Elementor. Replacing it directly switches its content to clean native WordPress Gutenberg blocks. Use <strong>Save as New Private Draft</strong> first if you want to compare before replacing.
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Ready to Place on {cleanSiteName}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  {includedItems.length} item{includedItems.length === 1 ? '' : 's'} ·{' '}
                  {cleanedCount} main photo{cleanedCount === 1 ? '' : 's'} recreated
                  {totalExtraGalleryPhotosCount > 0 ? ` · ${totalExtraGalleryPhotosCount} extra photos` : ''} · Display:{' '}
                  {specSheetDisplay === 'popup_specs'
                    ? 'Click Photo → Specs Popup'
                    : specSheetDisplay === 'gallery_below'
                      ? 'Photos Under Photo'
                      : specSheetDisplay === 'hover'
                        ? 'Hover Behind Photo'
                        : specSheetDisplay === 'below'
                          ? 'Below Card'
                          : 'Hidden'}{' '}
                  · Pricing:{' '}
                  {pricingMode === 'hide'
                    ? 'Hidden'
                    : pricingMode === 'request_quote'
                      ? 'Call / Request Pricing'
                      : 'Shown'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {(!upgradeSource || upgradeTargetMode === 'replace_existing') && (
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPublishMode('draft')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        publishMode === 'draft'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Private Draft (Recommended)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPublishMode('publish')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        publishMode === 'publish'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Publish Live
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSavingDraft}
                  onClick={handleSaveLocalDraft}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg whitespace-nowrap"
                >
                  {isSavingDraft ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Draft
                </button>

                {wpPageId > 0 && !upgradeSource && (
                  <button
                    type="button"
                    disabled={Boolean(pushStep)}
                    onClick={() => handlePlaceOnWordPress(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                    title="Create a completely fresh new WordPress page instead of updating the previous page ID"
                  >
                    Push as Brand-New Page
                  </button>
                )}

                <button
                  type="button"
                  disabled={Boolean(pushStep)}
                  onClick={() => handlePlaceOnWordPress(false)}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {pushStep ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {upgradeSource
                    ? upgradeTargetMode === 'replace_existing'
                      ? `Update Existing Page #${upgradeSource.id}`
                      : 'Place Upgraded Copy as New Draft'
                    : wpPageId > 0
                      ? `Update WordPress Page #${wpPageId}`
                      : publishMode === 'publish'
                        ? 'Publish Live to WordPress'
                        : 'Build & Place Draft on WordPress'}
                </button>
              </div>
            </div>

            {pushStep && (
              <div className="flex items-center gap-2.5 p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" />
                <span>{pushStep}</span>
              </div>
            )}

            {wpPageId > 0 && (
              <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm text-emerald-900 font-medium">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>
                      Page placed on {cleanSiteName} (Page #{wpPageId})!
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {wpPreviewUrl && (
                      <a
                        href={wpPreviewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        Preview on Your Website
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {wpEditUrl && (
                      <a
                        href={wpEditUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg whitespace-nowrap"
                      >
                        Edit in WordPress (Block Editor)
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                <p className="text-[11px] text-emerald-900/85 leading-relaxed">
                  Click <strong>Preview on Your Website</strong> to test clicking any product photo (all specs &amp; extra photos pop up right inside your WordPress page with zero extra plugins!). To edit individual blocks later, open in the WordPress <strong>Block Editor</strong> rather than Elementor.
                </p>
              </div>
            )}

            {/* Native WooCommerce Products Push — built directly for Elementor WL: Product Grid - Luxury */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-indigo-700 shrink-0" />
                    <h3 className="text-sm font-semibold text-slate-900">
                      Or Push Directly to WooCommerce Products (For Elementor &ldquo;WL: Product Grid - Luxury&rdquo;)
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Creates native WooCommerce products with your cleaned main photo, all extra photo choices, specs, and category badge — ready to pick inside your <strong>WL: Product Grid - Luxury</strong> widget (just like your Flooring page &amp; Toucan!).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={wooCategoryName}
                    onChange={(e) => setWooCategoryName(e.target.value)}
                    placeholder={rebrandedTitle || 'Category badge (e.g. Toucan Flooring)'}
                    className="w-56 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                    title="WooCommerce Product Category badge shown on cards (like SGG FLOORING)"
                  />
                  <button
                    type="button"
                    disabled={Boolean(wooPushProgress) || Boolean(pushStep) || includedItems.length === 0}
                    onClick={handlePushToWooCommerce}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {wooPushProgress ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShoppingBag className="w-3.5 h-3.5" />
                    )}
                    Push {includedItems.length} {includedItems.length === 1 ? 'Product' : 'Products'} to WooCommerce
                  </button>
                </div>
              </div>

              {wooPushProgress && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-700" />
                  <span>{wooPushProgress}</span>
                </div>
              )}

              {wooPushResult && (
                <div className="p-4 rounded-lg bg-indigo-50 border border-indigo-200 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm text-indigo-950 font-medium">
                      <CheckCircle2 className="w-5 h-5 text-indigo-600 shrink-0" />
                      <span>
                        Created {wooPushResult.count} WooCommerce{' '}
                        {wooPushResult.count === 1 ? 'product' : 'products'} in category &ldquo;
                        {wooPushResult.categoryName}&rdquo; ({wooPushResult.totalPhotos} photos uploaded)
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={wooPushResult.productsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg whitespace-nowrap"
                      >
                        Open Products in WordPress
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      {wooPushResult.sampleUrl && (
                        <a
                          href={wooPushResult.sampleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-indigo-900 bg-white border border-indigo-300 hover:bg-indigo-100 rounded-lg whitespace-nowrap"
                        >
                          View First Product
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] text-indigo-950/85 leading-relaxed">
                    <strong>Next step in Elementor:</strong> Open your page in Elementor, click your{' '}
                    <strong>WL: Product Grid - Luxury</strong> widget, and select these new products (or filter by category{' '}
                    <strong>{wooPushResult.categoryName}</strong>). Clicking any card opens the main photo, clickable extra photo choices, and full specs just like Toucan!
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Preview Switcher: Visual Page Preview vs Gutenberg Code */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPreviewTab('visual')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    previewTab === 'visual'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Live Page Preview
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('code')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    previewTab === 'code'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  WordPress Block Code
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {previewTab === 'visual' && (
                  <>
                    <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {(
                        [
                          { id: 'site_match', label: 'Match Website' },
                          { id: 'showroom_light', label: 'Showroom Stone' },
                          { id: 'minimal_editorial', label: 'Minimal' },
                          { id: 'dark_header', label: 'Dark Header' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setPageTheme(t.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            pageTheme === t.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg flex-wrap">
                      {(
                        [
                          { id: 'popup_specs', label: 'Click → Specs Popup' },
                          { id: 'gallery_below', label: 'Photos Under' },
                          { id: 'hover', label: 'Hover Specs' },
                          { id: 'below', label: 'Below Card' },
                          { id: 'hidden', label: 'Hide Extra' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleSelectSpecSheetDisplay(m.id)}
                          className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            specSheetDisplay === m.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {previewTab === 'code' && (
                  <button
                    type="button"
                    onClick={handleCopyGutenberg}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Code
                  </button>
                )}
              </div>
            </div>

            {previewTab === 'visual' ? (
              <div className="p-6 sm:p-10 space-y-8 bg-white">
                {/* Editable Showroom Intro Header Block (Zero Giant Featured Banner, Zero Header Overlap) */}
                {showPageHeader && (
                  <div
                    className={`rounded-xl text-center space-y-3.5 ${
                      pageTheme === 'dark_header'
                        ? 'bg-slate-900 text-white px-8 py-12'
                        : pageTheme === 'site_match' || pageTheme === 'minimal_editorial'
                          ? 'bg-white px-4 py-4'
                          : 'bg-[#F8F7F4] border border-stone-200 px-8 py-12'
                    }`}
                  >
                    {showBrandLogo && effectiveLogoUrl && (
                      <img
                        src={effectiveLogoUrl}
                        alt={effectiveBrandName}
                        referrerPolicy="no-referrer"
                        className="h-10 mx-auto object-contain mb-1"
                      />
                    )}
                    <div
                      className={`text-[11px] font-semibold tracking-[0.14em] uppercase ${
                        pageTheme === 'dark_header' ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {effectiveBrandName}
                    </div>
                    <h2
                      className="text-2xl sm:text-3xl font-bold tracking-tight max-w-3xl mx-auto"
                      style={{
                        color:
                          pageTheme === 'dark_header'
                            ? '#ffffff'
                            : pageTheme === 'site_match'
                              ? effectiveBrandColor
                              : siteStyle?.headingColor || '#0f172a',
                      }}
                    >
                      {heroHeadline || rebrandedTitle || 'Curated Collection'}
                    </h2>
                    {editorialIntro && (
                      <p
                        className={`text-sm leading-relaxed max-w-2xl mx-auto whitespace-pre-line ${
                          pageTheme === 'dark_header' ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {editorialIntro}
                      </p>
                    )}
                  </div>
                )}

                {/* Uniform 4:3 Showroom Product Grid with Interactive Hover-to-Reveal Spec Sheet */}
                <div
                  className={`grid grid-cols-1 gap-7 ${
                    columnsPerRow === 2 ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'
                  }`}
                >
                  {includedItems.map((it) => {
                    const img = getDisplayImageForItem(it);
                    const primaryKey = normalizePhotoUrlKey(img);
                    const rawGal =
                      specSheetDisplay !== 'hidden'
                        ? getItemGalleryList(it)
                            .filter((g) => g.included !== false)
                            .map((g) => ({
                              id: g.id,
                              url: getDisplayGalleryImageUrl(g),
                              caption: g.caption || '',
                            }))
                            .filter(
                              (g) => Boolean(g.url) && (!primaryKey || normalizePhotoUrlKey(g.url) !== primaryKey)
                            )
                        : [];
                    const fallbackSec =
                      specSheetDisplay !== 'hidden' && it.showSecondaryImage && rawGal.length === 0
                        ? getDisplaySecondaryImageForItem(it)
                        : '';
                    const allExtraPhotos =
                      rawGal.length > 0
                        ? rawGal
                        : fallbackSec && (!primaryKey || normalizePhotoUrlKey(fallbackSec) !== primaryKey)
                          ? [{ id: `${it.id}_sec`, url: fallbackSec, caption: 'Specifications' }]
                          : [];
                    const hoverSecImg = specSheetDisplay === 'hover' ? allExtraPhotos[0]?.url || '' : '';
                    const hasHoverSpec = Boolean(hoverSecImg);
                    const isPopupMode = specSheetDisplay === 'popup_specs';
                    const totalModalPhotosCount = (img ? 1 : 0) + allExtraPhotos.length;
                    const underPhotoThumbs =
                      specSheetDisplay === 'gallery_below'
                        ? allExtraPhotos
                        : specSheetDisplay === 'hover' && allExtraPhotos.length > 1
                          ? allExtraPhotos.slice(1)
                          : [];
                    const activeOverride = previewActiveImgByItem[it.id] || '';
                    const mainPreviewSrc = activeOverride || img;
                    const isMinimal = pageTheme === 'minimal_editorial';
                    const isLuxuryMatch = pageTheme === 'site_match';
                    const openItemPopup = () => {
                      setPreviewModalItemId(it.id);
                      setPreviewModalPhotoIdx(0);
                    };
                    return (
                      <article
                        key={it.id}
                        className={`flex flex-col gap-3 ${
                          isLuxuryMatch
                            ? 'bg-transparent items-center text-center pb-4'
                            : isMinimal
                              ? 'bg-white'
                              : 'border border-slate-200 rounded-xl p-5 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]'
                        }`}
                      >
                        <div
                          onClick={isPopupMode ? openItemPopup : undefined}
                          className={`group/photo relative w-full overflow-hidden flex items-center justify-center ${
                            isLuxuryMatch
                              ? 'aspect-[4/5] bg-[#f7f5f2] mb-2'
                              : isMinimal
                                ? 'aspect-[4/3] rounded-lg bg-[#F8F7F4] p-3'
                                : 'aspect-[4/3] rounded-lg bg-white border border-slate-100'
                          } ${isPopupMode ? 'cursor-pointer hover:shadow-md transition-shadow' : ''}`}
                          title={isPopupMode ? 'Click to open full Specs & Photo Gallery popup' : undefined}
                        >
                          {mainPreviewSrc ? (
                            <>
                              <img
                                src={mainPreviewSrc}
                                alt={it.rebrandedName || it.modelNumber}
                                referrerPolicy="no-referrer"
                                className={`w-full h-full transition-transform duration-500 ${
                                  isLuxuryMatch ? 'group-hover/photo:scale-105' : 'rounded-md'
                                } ${
                                  photoFit === 'cover' || isLuxuryMatch
                                    ? 'object-cover'
                                    : 'object-contain bg-white'
                                }`}
                              />

                              {isPopupMode && (
                                <span className="absolute right-2.5 bottom-2.5 z-20 px-2.5 py-1 rounded-full bg-slate-900/80 text-white text-[10px] font-semibold tracking-wide opacity-0 group-hover/photo:opacity-100 transition-opacity pointer-events-none">
                                  Click for Specs{totalModalPhotosCount > 1 ? ` · ${totalModalPhotosCount} Photos` : ''}
                                </span>
                              )}

                              {/* Hover-to-Reveal Spec Sheet Layer behind the Product Photo */}
                              {hasHoverSpec && !activeOverride && (
                                <>
                                  <div className="absolute inset-0 bg-white p-1.5 flex items-center justify-center opacity-0 group-hover/photo:opacity-100 transition-opacity duration-300 z-10 pointer-events-none">
                                    <img
                                      src={hoverSecImg}
                                      alt={`${it.rebrandedName || it.modelNumber} Specifications`}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-contain"
                                    />
                                  </div>
                                  <span className="absolute right-2.5 bottom-2.5 z-20 px-2.5 py-1 rounded-full bg-slate-900/80 text-white text-[10px] font-semibold tracking-wide group-hover/photo:opacity-0 transition-opacity pointer-events-none">
                                    Hover for Specs
                                  </span>
                                </>
                              )}

                              <div
                                className="absolute top-2.5 right-2.5 z-30 opacity-0 group-hover/photo:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  disabled={loadingManualId === it.id}
                                  onClick={() => handleOpenManualCleaner(it)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 bg-white/95 border border-slate-200 hover:bg-slate-50 rounded-md shadow-sm whitespace-nowrap"
                                >
                                  {loadingManualId === it.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Crop className="w-3 h-3 text-blue-700" />
                                  )}
                                  Edit Photo
                                </button>
                                {hasHoverSpec && (
                                  <button
                                    type="button"
                                    disabled={loadingManualId === `${it.id}:secondary`}
                                    onClick={() => void handleOpenManualCleaner(it, 'secondary')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 bg-white/95 border border-slate-200 hover:bg-slate-50 rounded-md shadow-sm whitespace-nowrap"
                                  >
                                    <FileText className="w-3 h-3 text-blue-700" />
                                    Edit Spec
                                  </button>
                                )}
                              </div>
                            </>
                          ) : (
                            <ImageIcon className="w-7 h-7 text-slate-300" />
                          )}
                        </div>

                        {/* Additional Product Photos Strip Right Under Main Photo (non-popup modes) */}
                        {underPhotoThumbs.length > 0 && (
                          <div
                            className={`w-full grid gap-2 ${
                              underPhotoThumbs.length === 1
                                ? 'grid-cols-2'
                                : underPhotoThumbs.length === 2
                                  ? 'grid-cols-2'
                                  : underPhotoThumbs.length === 3
                                    ? 'grid-cols-3'
                                    : 'grid-cols-4'
                            }`}
                          >
                            {underPhotoThumbs.map((thumb, tIdx) => {
                              const isPreviewing = activeOverride === thumb.url;
                              return (
                                <button
                                  key={thumb.id}
                                  type="button"
                                  onClick={() =>
                                    setPreviewActiveImgByItem((prev) => ({
                                      ...prev,
                                      [it.id]: prev[it.id] === thumb.url ? '' : thumb.url,
                                    }))
                                  }
                                  className={`aspect-[4/3] rounded-md overflow-hidden border bg-white p-0.5 transition-all ${
                                    isPreviewing
                                      ? 'border-blue-600 ring-2 ring-blue-500/25'
                                      : 'border-slate-200 hover:border-slate-400'
                                  }`}
                                  title={
                                    isPreviewing
                                      ? 'Click to return to main photo'
                                      : `Click to preview view #${tIdx + 2} (opens full-size on WordPress)`
                                  }
                                >
                                  <img
                                    src={thumb.url}
                                    alt={`${it.rebrandedName || it.modelNumber} view ${tIdx + 2}`}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover rounded-[4px]"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {keepModelNumbers && it.modelNumber && (
                          <div>
                            <span
                              className={
                                isLuxuryMatch
                                  ? 'inline-block px-3.5 py-1 rounded-full bg-[#f0ebe5] text-[#7a7a7a] text-[10px] uppercase tracking-[1.2px]'
                                  : 'inline-block px-2.5 py-0.5 rounded-full bg-slate-100 text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-600'
                              }
                            >
                              {isLuxuryMatch ? it.modelNumber : `Model ${it.modelNumber}`}
                            </span>
                          </div>
                        )}

                        {isPopupMode ? (
                          <>
                            <button
                              type="button"
                              onClick={openItemPopup}
                              className={
                                isLuxuryMatch
                                  ? 'text-center text-[22px] font-normal text-[#1a1a1a] hover:text-[#4a4a4a] leading-snug transition-colors'
                                  : 'text-left text-base font-bold text-slate-900 hover:text-blue-700 leading-snug transition-colors'
                              }
                              style={
                                isLuxuryMatch
                                  ? { fontFamily: "'Georgia', 'Times New Roman', serif" }
                                  : undefined
                              }
                            >
                              {it.rebrandedName || it.originalName}
                            </button>

                            {pricingMode === 'keep' && it.price && (
                              <div className="text-base text-[#2c2c2c] tabular-nums">
                                {it.price}
                              </div>
                            )}

                            {isLuxuryMatch ? (
                              <div className="mt-1 flex flex-col items-center gap-2">
                                <button
                                  type="button"
                                  onClick={openItemPopup}
                                  className="inline-flex items-center justify-center gap-2 px-6 py-2 border border-[#2c2c2c] rounded-md text-[11px] uppercase tracking-[1.4px] font-medium text-[#2c2c2c] hover:bg-[#2c2c2c] hover:text-white transition-colors"
                                >
                                  {totalModalPhotosCount > 1
                                    ? `VIEW SPECS & ${totalModalPhotosCount} PHOTOS →`
                                    : 'VIEW SPECS →'}
                                </button>
                                <button
                                  type="button"
                                  onClick={openItemPopup}
                                  className="text-xs text-[#7a7a7a] hover:text-[#1a1a1a]"
                                >
                                  View Details
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={openItemPopup}
                                className="mt-auto pt-1 text-left text-xs font-semibold hover:underline"
                                style={{ color: effectiveBrandColor }}
                              >
                                {totalModalPhotosCount > 1
                                  ? `View Specs & ${totalModalPhotosCount} Photos →`
                                  : 'View Specifications →'}
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <h3 className="text-base font-bold text-slate-900 leading-snug">
                              {it.rebrandedName || it.originalName}
                            </h3>

                            {keepDescriptions && it.description && (
                              <p className="text-xs text-slate-600 leading-relaxed">{it.description}</p>
                            )}

                            {keepDescriptions && it.features.length > 0 && (
                              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
                                {it.features.slice(0, 10).map((f, idx) => (
                                  <li key={idx}>{f}</li>
                                ))}
                              </ul>
                            )}

                            {specSheetDisplay === 'below' && allExtraPhotos.length > 0 && (
                              <div className="mt-1 p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                  Additional Photos &amp; Specifications ({allExtraPhotos.length})
                                </span>
                                <div
                                  className={`grid gap-2 ${
                                    allExtraPhotos.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                                  }`}
                                >
                                  {allExtraPhotos.map((extra, eIdx) => (
                                    <img
                                      key={extra.id}
                                      src={extra.url}
                                      alt={`${it.rebrandedName || it.modelNumber} view ${eIdx + 2}`}
                                      referrerPolicy="no-referrer"
                                      className="w-full max-h-56 object-contain bg-white rounded border border-slate-100"
                                    />
                                  ))}
                                </div>
                              </div>
                            )}

                            {pricingMode === 'keep' && it.price && (
                              <div className="mt-auto pt-2 text-sm font-semibold font-mono text-slate-900">
                                {it.price}
                              </div>
                            )}
                            {pricingMode === 'request_quote' && (
                              <div
                                className="mt-auto pt-2 text-xs font-semibold"
                                style={{ color: effectiveBrandColor }}
                              >
                                Request Showroom Pricing →
                              </div>
                            )}
                          </>
                        )}
                      </article>
                    );
                  })}
                </div>

                {/* Closing Showroom CTA */}
                <div
                  className={`rounded-xl px-8 py-10 text-center space-y-4 ${
                    pageTheme === 'dark_header'
                      ? 'bg-slate-900 text-white'
                      : 'bg-[#F8F7F4] border border-stone-200 text-slate-900'
                  }`}
                >
                  <h3 className="text-lg font-bold">
                    {ctaHeading || `Visit ${effectiveBrandName} or Request a Quote`}
                  </h3>
                  <div>
                    <span
                      className="inline-block px-7 py-2.5 text-sm font-semibold text-white rounded-full"
                      style={{ backgroundColor: effectiveBrandColor }}
                    >
                      {ctaButtonLabel || 'Request a Showroom Quote'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-6 bg-slate-950 text-slate-100 overflow-x-auto">
                <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap">
                  {compiledGutenberg}
                </pre>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Products &amp; Logo Removal
            </button>
          </div>
        </div>
      )}

      {/* Interactive Specs & Multi-Photo Popup Preview (Matches Live WordPress Lightbox) */}
      {previewModalItemId && (() => {
        const modalItem = includedItems.find((it) => it.id === previewModalItemId);
        if (!modalItem) return null;
        const mainUrl = getDisplayImageForItem(modalItem);
        const primaryKey = normalizePhotoUrlKey(mainUrl);
        const extraList = getItemGalleryList(modalItem)
          .filter((g) => g.included !== false)
          .map((g) => ({ id: g.id, url: getDisplayGalleryImageUrl(g), slot: 'gallery' as const }))
          .filter((g) => Boolean(g.url) && (!primaryKey || normalizePhotoUrlKey(g.url) !== primaryKey));
        const modalPhotos: Array<{ id: string; url: string; slot: 'primary' | 'gallery' }> = [
          ...(mainUrl ? [{ id: 'primary', url: mainUrl, slot: 'primary' as const }] : []),
          ...extraList,
        ].slice(0, 8);
        const safeIdx = Math.min(previewModalPhotoIdx, Math.max(0, modalPhotos.length - 1));
        const activePhoto = modalPhotos[safeIdx];
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/70 backdrop-blur-[2px]"
            onClick={() => setPreviewModalItemId(null)}
          >
            <div
              className="relative bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 sm:p-8 grid grid-cols-1 md:grid-cols-2 gap-7 items-start"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setPreviewModalItemId(null)}
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors"
                aria-label="Close specifications"
              >
                <X className="w-4 h-4" />
              </button>

              {/* Left Column: Large Showcase Photo + Clickable Thumbnail Gallery */}
              <div className="space-y-3">
                <div className="relative aspect-[4/3] rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center">
                  {activePhoto ? (
                    <img
                      src={activePhoto.url}
                      alt={modalItem.rebrandedName || modalItem.modelNumber}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain bg-white"
                    />
                  ) : (
                    <ImageIcon className="w-8 h-8 text-slate-300" />
                  )}
                  {activePhoto && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewModalItemId(null);
                        if (activePhoto.slot === 'gallery') {
                          void handleOpenManualCleaner(modalItem, 'gallery', activePhoto.id);
                        } else {
                          void handleOpenManualCleaner(modalItem, 'primary');
                        }
                      }}
                      className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 bg-white/95 border border-slate-200 hover:bg-slate-50 rounded-md shadow-sm"
                    >
                      <Crop className="w-3 h-3 text-blue-700" />
                      Edit Photo
                    </button>
                  )}
                </div>

                {modalPhotos.length > 1 && (
                  <div className="flex flex-wrap justify-center gap-2">
                    {modalPhotos.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPreviewModalPhotoIdx(idx)}
                        className={`w-16 h-13 rounded-md overflow-hidden border-2 bg-white p-0.5 transition-all ${
                          idx === safeIdx
                            ? 'border-blue-600 ring-2 ring-blue-500/20'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <img
                          src={p.url}
                          alt={`View ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover rounded-[3px]"
                        />
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-slate-400 text-center">
                  Live WordPress preview — visitors click any thumbnail to switch views
                </p>
              </div>

              {/* Right Column: Title, SKU, Details, Features & Specifications, CTA */}
              <div className="space-y-3.5 pr-4">
                <div>
                  <h3 className="text-2xl font-bold text-slate-900 leading-tight">
                    {modalItem.rebrandedName || modalItem.originalName}
                  </h3>
                  {keepModelNumbers && modalItem.modelNumber && (
                    <div className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-500 mt-1">
                      SKU / Model: {modalItem.modelNumber}
                    </div>
                  )}
                </div>

                {keepDescriptions && modalItem.description && (
                  <div className="pt-3 border-t border-slate-200 space-y-1.5">
                    <div className="text-sm font-bold text-slate-900">Details</div>
                    <p className="text-sm text-slate-600 leading-relaxed">{modalItem.description}</p>
                  </div>
                )}

                {keepDescriptions && modalItem.features.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-1.5">
                    <div className="text-sm font-bold text-slate-900">
                      Features &amp; Specifications
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600">
                      {modalItem.features.slice(0, 12).map((f, idx) => (
                        <li key={idx}>{f}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {pricingMode === 'keep' && modalItem.price && (
                  <div className="text-lg font-bold font-mono text-slate-900 pt-1">
                    {modalItem.price}
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200">
                  <span
                    className="inline-flex items-center justify-center px-6 py-2.5 rounded-full text-sm font-semibold text-white"
                    style={{ backgroundColor: effectiveBrandColor }}
                  >
                    {ctaButtonLabel || 'Request a Showroom Quote'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full Interactive Photo Editor Modal */}
      {manualCleanItem && (() => {
        const activeItem = items.find((it) => it.id === manualCleanItem.itemId);
        const editableList = items.filter(
          (it) => it.included && Boolean(it.cleanedDataUrl || it.originalDataUrl || it.wpSourceUrl || it.imageUrl)
        );
        const currIdx = editableList.findIndex((it) => it.id === manualCleanItem.itemId);
        return (
          <ManualImageCleanerModal
            imageDataUrl={manualCleanItem.dataUrl}
            originalDataUrl={manualCleanItem.originalDataUrl}
            filename={manualCleanItem.filename}
            targetSlot={manualCleanItem.targetSlot === 'primary' ? 'primary' : 'secondary'}
            productLabel={
              activeItem
                ? [
                    manualCleanItem.targetSlot === 'gallery'
                      ? 'Extra Photo'
                      : manualCleanItem.targetSlot === 'secondary'
                        ? 'Spec Sheet'
                        : '',
                    activeItem.modelNumber,
                    activeItem.rebrandedName || activeItem.originalName,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : undefined
            }
            productContext={
              activeItem
                ? {
                    productName: activeItem.rebrandedName || activeItem.originalName,
                    modelNumber: activeItem.modelNumber,
                    description: activeItem.description,
                    features: activeItem.features,
                  }
                : undefined
            }
            vendorName={vendorName}
            brandLogoUrl={effectiveLogoUrl}
            alternateImageUrls={
              manualCleanItem.targetSlot === 'primary' ? activeItem?.alternateImageUrls || [] : []
            }
            currentIndex={
              manualCleanItem.targetSlot === 'primary' && currIdx >= 0 ? currIdx : undefined
            }
            totalCount={
              manualCleanItem.targetSlot === 'primary' && editableList.length > 0
                ? editableList.length
                : undefined
            }
            hasPrev={manualCleanItem.targetSlot === 'primary' && currIdx > 0}
            hasNext={
              manualCleanItem.targetSlot === 'primary' &&
              currIdx >= 0 &&
              currIdx < editableList.length - 1
            }
            onApply={handleApplyManualClean}
            onClose={() => setManualCleanItem(null)}
          />
        );
      })()}
    </div>
  );
}
