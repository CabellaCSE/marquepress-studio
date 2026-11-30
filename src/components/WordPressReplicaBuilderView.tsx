import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Columns,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Heading,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  BrandProfile,
  ProductPage,
  ReplicaGridItem,
  ReplicaPageDocument,
  ReplicaSection,
  ReplicaSectionType,
  WpConnection,
  WpSitePluginInfo,
  WpWooCategory,
  WpWooProduct,
} from '../types';
import {
  buildElementorTemplateJson,
  compileReplicaToWordPressHtml,
  resolveSectionGridItems,
} from '../utils/elementorExport';
import { decodeHtmlEntities, slugify } from '../utils/gutenberg';

interface WordPressReplicaBuilderViewProps {
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  sessionPassword: string;
  savedPages: ProductPage[];
  onGoToWordPress: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const DEFAULT_PLUGINS: WpSitePluginInfo[] = [
  {
    slug: 'elementor',
    name: 'Elementor',
    widgetHint: 'Section Headings, Hero Banners, Split Layouts & Native .json Templates',
    detected: true,
  },
  {
    slug: 'woolentor-addons',
    name: 'ShopLentor (WL: Product Grid - Luxury)',
    widgetHint: 'Luxury 3-column product cards with category badge, serif titles & View Details',
    detected: true,
  },
  {
    slug: 'woocommerce',
    name: 'WooCommerce',
    widgetHint: 'Live product catalog, categories, galleries & Add to Order',
    detected: true,
  },
  {
    slug: 'wpforms',
    name: 'WPForms',
    widgetHint: 'Showroom quote & contact inquiry forms',
    detected: true,
  },
  {
    slug: 'acf',
    name: 'Advanced Custom Fields PRO',
    widgetHint: 'Structured product specifications & custom fields',
    detected: true,
  },
  {
    slug: 'revslider',
    name: 'Slider Revolution',
    widgetHint: 'Hero visual showcases & showroom banners',
    detected: true,
  },
];

function makeSectionId(prefix = 'sec'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createDefaultSection(
  type: ReplicaSectionType,
  opts?: {
    heading?: string;
    wooCategoryId?: number;
    wooCategoryName?: string;
    savedPageId?: string;
    accentColor?: string;
  }
): ReplicaSection {
  const accent = opts?.accentColor || '#fd3f31';
  if (type === 'elementor_heading') {
    return {
      id: makeSectionId('head'),
      type: 'elementor_heading',
      pluginLabel: 'Elementor Heading',
      heading: opts?.heading || 'Framed Cabinets',
      subheading: '',
      headingColor: accent,
      align: 'center',
    };
  }
  if (type === 'woolentor_luxury_grid') {
    return {
      id: makeSectionId('grid'),
      type: 'woolentor_luxury_grid',
      pluginLabel: 'WL: Product Grid - Luxury',
      heading: opts?.heading || '',
      headingColor: accent,
      gridSource: opts?.savedPageId
        ? 'saved_draft'
        : opts?.wooCategoryId
          ? 'woo_category'
          : 'woo_category',
      wooCategoryId: opts?.wooCategoryId || 0,
      wooCategoryName: opts?.wooCategoryName || '',
      wooProductIds: [],
      savedPageId: opts?.savedPageId || '',
      columns: 3,
      categoryBadgeOverride: opts?.wooCategoryName || '',
      showTopBadge: true,
      showCenterBadge: true,
      showSubtitle: true,
      showPrice: true,
      showAddToOrder: true,
      addToOrderText: 'ADD TO ORDER',
      showViewDetails: true,
      viewDetailsText: 'View Details',
    };
  }
  if (type === 'hero_banner') {
    return {
      id: makeSectionId('hero'),
      type: 'hero_banner',
      pluginLabel: 'Elementor Hero Section',
      heading: opts?.heading || 'Showroom Collection',
      body: 'Explore architectural finishes curated for kitchens, baths, and luxury living spaces.',
      headingColor: accent,
      align: 'center',
      buttonLabel: 'Visit Showroom',
      buttonUrl: '/contact',
    };
  }
  if (type === 'feature_split') {
    return {
      id: makeSectionId('split'),
      type: 'feature_split',
      pluginLabel: 'Elementor Image + Text Split',
      heading: opts?.heading || 'Crafted for Lasting Performance',
      body: 'Every collection is selected for precision fit, durable finishes, and timeless architectural styling.',
      headingColor: accent,
      bullets: [
        'In-stock and custom showroom sizing available',
        'Expert measurement and installation guidance',
        'Trade and contractor pricing available on request',
      ],
      buttonLabel: 'Request Trade Pricing',
      buttonUrl: '/contact',
      imageUrl: '',
    };
  }
  return {
    id: makeSectionId('cta'),
    type: 'wpforms_cta',
    pluginLabel: 'WPForms Quote / Contact CTA',
    heading: opts?.heading || 'Need Help Choosing? Visit Our Showroom',
    body: 'Talk with a specialist for availability, samples, or project pricing.',
    headingColor: '#1a1a1a',
    buttonLabel: 'Request a Quote',
    buttonUrl: '/contact',
    wpFormShortcode: '',
  };
}

export const WordPressReplicaBuilderView: React.FC<WordPressReplicaBuilderViewProps> = ({
  brandProfile,
  wpConnection,
  sessionPassword,
  savedPages,
  onGoToWordPress,
  onNotify,
}) => {
  const effectiveBrandName = decodeHtmlEntities(
    brandProfile?.brandName || wpConnection?.siteName || 'Cabella Collections'
  );
  const effectiveAccent = '#fd3f31';
  const effectiveWpPassword = sessionPassword || wpConnection?.appPassword || '';
  const hasWpCredentials = Boolean(
    wpConnection?.siteUrl && wpConnection?.username && effectiveWpPassword
  );

  // Live WordPress inventory state
  const [isLoadingSite, setIsLoadingSite] = useState(false);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [plugins, setPlugins] = useState<WpSitePluginInfo[]>(DEFAULT_PLUGINS);
  const [wooCategories, setWooCategories] = useState<WpWooCategory[]>([]);
  const [wooProducts, setWooProducts] = useState<WpWooProduct[]>([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);

  // Studio Panels & Viewport
  const [leftTab, setLeftTab] = useState<'ai' | 'plugins' | 'catalog'>('ai');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');

  // AI "Tell or Show Me What You Want" state
  const [aiPrompt, setAiPrompt] = useState('');
  const [referenceScreenshot, setReferenceScreenshot] = useState<string | null>(null);
  const [referenceFilename, setReferenceFilename] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const refImgInputRef = useRef<HTMLInputElement | null>(null);

  // Interactive Quick View Modal (Toucan / ShopLentor style)
  const [quickViewItem, setQuickViewItem] = useState<ReplicaGridItem | null>(null);
  const [quickViewImgIdx, setQuickViewImgIdx] = useState(0);

  // Publish to WordPress state
  const [publishStatus, setPublishStatus] = useState<'draft' | 'publish'>('draft');
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishedWpInfo, setPublishedWpInfo] = useState<{
    wpPageId: number;
    wpPreviewUrl: string;
    wpEditUrl: string;
    status: string;
  } | null>(null);

  // Active Replica Page Document (starts pre-configured in the exact Cabella Cabinets/Flooring Luxury Grid layout!)
  const [doc, setDoc] = useState<ReplicaPageDocument>(() => {
    const firstGrid = createDefaultSection('woolentor_luxury_grid', {
      heading: 'Featured Collection',
      accentColor: effectiveAccent,
    });
    const bottomCta = createDefaultSection('wpforms_cta');
    return {
      title: 'Luxury Showroom Page',
      slug: 'luxury-showroom-page',
      accentColor: effectiveAccent,
      sections: [firstGrid, bottomCta],
    };
  });

  const selectedSection = useMemo(
    () => doc.sections.find((s) => s.id === selectedSectionId) || null,
    [doc.sections, selectedSectionId]
  );

  // Auto-load live WordPress inventory (WooCommerce categories, products, plugins)
  const loadLiveSiteInventory = async (silent = false) => {
    if (!wpConnection?.siteUrl) {
      if (!silent) onNotify('Connect your WordPress site under WP Permissions first.', 'info');
      return;
    }
    setIsLoadingSite(true);
    setSiteError(null);
    try {
      const resp = await fetch('/api/wp/site-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username || '',
          appPassword: effectiveWpPassword || '',
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || 'Failed to sync WordPress inventory.');
      }
      const nextCats: WpWooCategory[] = Array.isArray(json.categories) ? json.categories : [];
      const nextProds: WpWooProduct[] = Array.isArray(json.products) ? json.products : [];
      const nextPlugins: WpSitePluginInfo[] =
        Array.isArray(json.plugins) && json.plugins.length > 0 ? json.plugins : DEFAULT_PLUGINS;

      setWooCategories(nextCats);
      setWooProducts(nextProds);
      setPlugins(nextPlugins);
      setInventoryLoaded(true);

      // If the starter grid doesn't have a category yet, auto-pick the richest live category so the replica immediately mirrors the user's real store!
      if (nextCats.length > 0) {
        const bestCat =
          nextCats.find((c) => /framed|flooring|shower|cabinet|sink/i.test(c.name) && c.count >= 3) ||
          nextCats.find((c) => c.count >= 3) ||
          nextCats[0];
        if (bestCat) {
          setDoc((prev) => ({
            ...prev,
            sections: prev.sections.map((s) =>
              s.type === 'woolentor_luxury_grid' && !s.wooCategoryId && !s.savedPageId && (!s.wooProductIds || s.wooProductIds.length === 0)
                ? {
                    ...s,
                    heading: s.heading === 'Featured Collection' ? bestCat.name : s.heading,
                    wooCategoryId: bestCat.id,
                    wooCategoryName: bestCat.name,
                    categoryBadgeOverride: bestCat.name,
                  }
                : s
            ),
          }));
        }
      }

      if (!silent) {
        onNotify(
          `Synced ${nextProds.length} live WooCommerce products & ${nextCats.length} categories from your site.`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not sync live WordPress inventory.';
      setSiteError(msg);
      if (!silent) onNotify(msg, 'error');
    } finally {
      setIsLoadingSite(false);
    }
  };

  useEffect(() => {
    if (wpConnection?.siteUrl && !inventoryLoaded && !isLoadingSite) {
      void loadLiveSiteInventory(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wpConnection?.siteUrl]);

  const handleUploadReferenceImage = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('Please upload a PNG, JPG, or WebP screenshot.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReferenceScreenshot(reader.result);
        setReferenceFilename(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAiCompose = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? aiPrompt).trim();
    if (!promptText && !referenceScreenshot) {
      onNotify('Tell the builder what you want or upload a reference screenshot first.', 'error');
      return;
    }
    setIsComposing(true);
    setSiteError(null);
    try {
      const resp = await fetch('/api/ai/wp-replica-compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction:
            promptText ||
            'Replicate the layout, headings, product grid columns, badges, and styling shown in this screenshot using my WordPress plugins.',
          referenceImageDataUrl: referenceScreenshot || undefined,
          currentPage: doc,
          availableCategories: wooCategories,
          availableProducts: wooProducts.map((p) => ({
            id: p.id,
            name: p.name,
            categoryNames: p.categoryNames,
          })),
          installedPlugins: plugins,
          brandName: effectiveBrandName,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI Page Builder could not compose this layout.');
      }

      const validTypes: ReplicaSectionType[] = [
        'elementor_heading',
        'woolentor_luxury_grid',
        'hero_banner',
        'feature_split',
        'wpforms_cta',
      ];
      const normalizedSections: ReplicaSection[] = Array.isArray(data.sections)
        ? data.sections
            .filter((s: ReplicaSection) => validTypes.includes(s.type))
            .map((s: ReplicaSection) => ({
              ...s,
              id: s.id || makeSectionId(s.type),
              columns: s.columns === 2 ? 2 : s.columns === 4 ? 4 : 3,
              headingColor: s.headingColor || data.accentColor || effectiveAccent,
              showTopBadge: s.showTopBadge !== false,
              showCenterBadge: s.showCenterBadge !== false,
              showSubtitle: s.showSubtitle !== false,
              showPrice: s.showPrice !== false,
              showAddToOrder: s.showAddToOrder !== false,
              showViewDetails: s.showViewDetails !== false,
            }))
        : [];

      if (normalizedSections.length === 0) {
        throw new Error('No sections were generated. Try describing the sections or products you want.');
      }

      setDoc({
        title: data.title || doc.title,
        slug: slugify(data.slug || data.title || doc.slug),
        accentColor: /^#[0-9A-Fa-f]{6}$/.test(data.accentColor) ? data.accentColor : effectiveAccent,
        sections: normalizedSections,
      });
      setSelectedSectionId(normalizedSections[0]?.id || null);
      setAiSummary(data.summary || 'Updated your WordPress replica layout using your active plugins.');
      if (!overridePrompt) setAiPrompt('');
      onNotify(data.summary || 'Updated page layout!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build layout.';
      setSiteError(msg);
      onNotify(msg, 'error');
    } finally {
      setIsComposing(false);
    }
  };

  // Section manipulation helpers
  const updateSection = (id: string, patch: Partial<ReplicaSection>) => {
    setDoc((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const addSection = (section: ReplicaSection) => {
    setDoc((prev) => ({ ...prev, sections: [...prev.sections, section] }));
    setSelectedSectionId(section.id);
  };

  const moveSection = (id: string, dir: -1 | 1) => {
    setDoc((prev) => {
      const idx = prev.sections.findIndex((s) => s.id === id);
      if (idx < 0) return prev;
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.sections.length) return prev;
      const copy = [...prev.sections];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { ...prev, sections: copy };
    });
  };

  const duplicateSection = (id: string) => {
    setDoc((prev) => {
      const idx = prev.sections.findIndex((s) => s.id === id);
      if (idx < 0) return prev;
      const cloned: ReplicaSection = { ...prev.sections[idx], id: makeSectionId('copy') };
      const copy = [...prev.sections];
      copy.splice(idx + 1, 0, cloned);
      return { ...prev, sections: copy };
    });
  };

  const deleteSection = (id: string) => {
    setDoc((prev) => ({
      ...prev,
      sections: prev.sections.filter((s) => s.id !== id),
    }));
    if (selectedSectionId === id) setSelectedSectionId(null);
  };

  // Download Native Elementor Template (.json)
  const handleDownloadElementorJson = () => {
    const templateObj = buildElementorTemplateJson(doc, wooProducts, savedPages);
    const blob = new Blob([JSON.stringify(templateObj, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(doc.title || 'cabella-elementor-template')}-elementor.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(
      'Downloaded native Elementor Template (.json)! Import it in WordPress -> Elementor -> Templates -> Import Templates.',
      'success'
    );
  };

  // Publish directly to WordPress as a Cabella Luxury Page
  const handlePublishToWordPress = async () => {
    if (!hasWpCredentials || !wpConnection) {
      onNotify('Verify your WordPress credentials under WP Permissions first.', 'error');
      onGoToWordPress();
      return;
    }
    const finalTitle = doc.title.trim() || 'Luxury Collection Page';
    setIsPublishing(true);
    setSiteError(null);
    try {
      const compiledHtml = compileReplicaToWordPressHtml(doc, wooProducts, savedPages, {
        brandName: effectiveBrandName,
        contactUrl: brandProfile?.ctaUrl || '/contact',
      });

      const resp = await fetch('/api/wp/pages/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username,
          appPassword: effectiveWpPassword,
          wpPageId: publishedWpInfo?.wpPageId || 0,
          title: finalTitle,
          slug: slugify(doc.slug || finalTitle),
          content: compiledHtml,
          status: publishStatus,
          featuredMediaId: 0,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || 'Failed to publish page to WordPress.');
      }

      setPublishedWpInfo({
        wpPageId: json.wpPageId,
        wpPreviewUrl: json.wpPreviewUrl,
        wpEditUrl: json.wpEditUrl,
        status: json.wpStatus || publishStatus,
      });
      onNotify(
        `Placed "${finalTitle}" on ${wpConnection.siteName || wpConnection.siteUrl} (#${json.wpPageId})!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WordPress publish failed.';
      setSiteError(msg);
      onNotify(msg, 'error');
    } finally {
      setIsPublishing(false);
    }
  };

  const filteredCategories = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return wooCategories.slice(0, 40);
    return wooCategories.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 40);
  }, [wooCategories, catalogSearch]);

  const filteredManualProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return wooProducts.slice(0, 40);
    return wooProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.categoryNames.some((c) => c.toLowerCase().includes(q))
      )
      .slice(0, 40);
  }, [wooProducts, productSearch]);

  const canvasWidthClass =
    viewport === 'mobile' ? 'max-w-[390px]' : viewport === 'tablet' ? 'max-w-[780px]' : 'max-w-full';

  return (
    <div className="space-y-4">
      {/* Top Studio Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="min-w-0 flex-1 max-w-sm">
            <input
              type="text"
              value={doc.title}
              onChange={(e) =>
                setDoc((prev) => ({
                  ...prev,
                  title: e.target.value,
                  slug: slugify(e.target.value),
                }))
              }
              className="w-full text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:bg-white focus:border-blue-500"
              placeholder="Page Title (e.g. Shower Doors or Cabinets & Sinks)"
            />
          </div>

          <div className="hidden md:flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              className={`p-1.5 rounded-md transition-colors ${
                viewport === 'desktop' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Desktop View"
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport('tablet')}
              className={`p-1.5 rounded-md transition-colors ${
                viewport === 'tablet' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Tablet View"
            >
              <Tablet className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              className={`p-1.5 rounded-md transition-colors ${
                viewport === 'mobile' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Mobile View"
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={isLoadingSite}
            onClick={() => loadLiveSiteInventory(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            title="Refresh live WooCommerce products, categories, and plugins from WordPress"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSite ? 'animate-spin' : ''}`} />
            {isLoadingSite ? 'Syncing Site...' : 'Sync WP Site'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setPublishStatus('draft')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                publishStatus === 'draft' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Draft
            </button>
            <button
              type="button"
              onClick={() => setPublishStatus('publish')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                publishStatus === 'publish' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Publish Live
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadElementorJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            title="Download native Elementor Template (.json) wired to WL: Product Grid - Luxury & your real WooCommerce Product IDs"
          >
            <Download className="w-3.5 h-3.5" />
            Elementor Template (.json)
          </button>

          <button
            type="button"
            disabled={isPublishing}
            onClick={handlePublishToWordPress}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg whitespace-nowrap"
          >
            {isPublishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {publishedWpInfo
              ? `Update WP Page #${publishedWpInfo.wpPageId}`
              : publishStatus === 'publish'
                ? 'Publish Live to WordPress'
                : 'Push Draft to WordPress'}
          </button>
        </div>
      </div>

      {/* Error / Published Banners */}
      {siteError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{siteError}</span>
        </div>
      )}

      {publishedWpInfo && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Page placed on {wpConnection?.siteName || 'WordPress'} (#{publishedWpInfo.wpPageId} ·{' '}
              {publishedWpInfo.status}) using your Luxury Grid styling.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={publishedWpInfo.wpPreviewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
            >
              View on Website
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={publishedWpInfo.wpEditUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg whitespace-nowrap"
            >
              Edit in WP
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {/* Main 3-Pane WordPress Replica Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL: Tell/Show AI + Your WP Plugins + Live Catalog */}
        <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-2 border-b border-slate-200 bg-slate-50 grid grid-cols-3 gap-1">
            {(
              [
                { id: 'ai', label: 'Tell / Show' },
                { id: 'plugins', label: 'WP Plugins' },
                { id: 'catalog', label: 'Catalog' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setLeftTab(t.id)}
                className={`px-2 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  leftTab === t.id
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-4 space-y-4 max-h-[760px] overflow-y-auto">
            {leftTab === 'ai' && (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Tell or Show Me What You Want
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Describe the page you want — or drop a screenshot of an existing page — and I&apos;ll build it using your Elementor, ShopLentor (<code className="font-mono">WL: Product Grid - Luxury</code>), and WooCommerce catalog.
                  </p>
                </div>

                <textarea
                  rows={4}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder='Example: "Build a Framed & Frameless Cabinets page matching my live site with 3-column luxury grids, red section headings, and a showroom quote CTA at the bottom."'
                  className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500 resize-y"
                />

                {/* Reference Screenshot Uploader */}
                <div className="space-y-2">
                  <input
                    ref={refImgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => handleUploadReferenceImage(e.target.files)}
                    className="hidden"
                  />
                  {referenceScreenshot ? (
                    <div className="relative rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                      <img
                        src={referenceScreenshot}
                        alt="Reference layout screenshot"
                        className="w-full h-32 object-cover"
                      />
                      <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-white border-t border-slate-200 text-[11px]">
                        <span className="truncate text-slate-700 font-medium">{referenceFilename}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setReferenceScreenshot(null);
                            setReferenceFilename('');
                          }}
                          className="text-slate-500 hover:text-red-600"
                          aria-label="Remove screenshot"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => refImgInputRef.current?.click()}
                      className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded-lg transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 text-slate-500" />
                      Show Reference Screenshot (Optional)
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isComposing}
                  onClick={() => handleAiCompose()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {isComposing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  {isComposing ? 'Building With Your Plugins...' : 'Build Page With My WP Plugins'}
                </button>

                {aiSummary && (
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-950 leading-relaxed">
                    {aiSummary}
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-700">Quick Site Blueprints</div>
                  {[
                    {
                      label: 'Match Cabinets / Sinks Page',
                      prompt:
                        'Replicate my exact Cabinets / Sinks layout: centered red Elementor section headings above 3-column WL: Product Grid - Luxury sections using my top live WooCommerce categories, plus a showroom quote CTA at the bottom.',
                    },
                    {
                      label: 'Match Flooring Luxury Showcase',
                      prompt:
                        'Build a clean Flooring showcase page matching my Flooring page: red centered heading, 3-column WL: Product Grid - Luxury with category badges, 1-line specs preview, Add to Order button, and View Details.',
                    },
                    {
                      label: 'Hero + Luxury Grid + Feature Split',
                      prompt:
                        'Build a full showroom page with a clean Hero Intro Banner, a 3-column WL: Product Grid - Luxury section, a 2-column Image + Feature Split highlighting installation quality, and a WPForms Quote CTA.',
                    },
                  ].map((bp) => (
                    <button
                      key={bp.label}
                      type="button"
                      disabled={isComposing}
                      onClick={() => handleAiCompose(bp.prompt)}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{bp.label}</span>
                      <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>
              </>
            )}

            {leftTab === 'plugins' && (
              <>
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-900">Add Plugin Widget to Page</div>
                  <p className="text-[11px] text-slate-500">
                    Click any widget to insert it onto the live canvas.
                  </p>
                  <div className="space-y-1.5">
                    {(
                      [
                        {
                          type: 'woolentor_luxury_grid',
                          name: 'WL: Product Grid - Luxury',
                          plugin: 'ShopLentor + WooCommerce',
                          icon: LayoutGrid,
                        },
                        {
                          type: 'elementor_heading',
                          name: 'Red Section Heading',
                          plugin: 'Elementor Heading',
                          icon: Heading,
                        },
                        {
                          type: 'hero_banner',
                          name: 'Hero Intro Banner',
                          plugin: 'Elementor Container',
                          icon: Sparkles,
                        },
                        {
                          type: 'feature_split',
                          name: 'Image + Specs Split',
                          plugin: 'Elementor 2-Column',
                          icon: Columns,
                        },
                        {
                          type: 'wpforms_cta',
                          name: 'Showroom Quote / WPForms',
                          plugin: 'WPForms / CTA',
                          icon: MessageSquare,
                        },
                      ] as const
                    ).map((w) => {
                      const Icon = w.icon;
                      return (
                        <button
                          key={w.type}
                          type="button"
                          onClick={() =>
                            addSection(
                              createDefaultSection(w.type, {
                                accentColor: doc.accentColor,
                                wooCategoryId: wooCategories[0]?.id,
                                wooCategoryName: wooCategories[0]?.name,
                              })
                            )
                          }
                          className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition-colors flex items-center gap-2.5"
                        >
                          <Icon className="w-4 h-4 text-slate-600 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-900 truncate">{w.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">{w.plugin}</div>
                          </div>
                          <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="text-xs font-semibold text-slate-900">Your WordPress Plugins</div>
                  <div className="divide-y divide-slate-100">
                    {plugins.map((pl) => (
                      <div key={pl.slug} className="py-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 truncate">{pl.name}</span>
                          <span className="text-[11px] text-emerald-700 font-medium shrink-0">
                            {pl.detected ? 'Active' : 'Ready'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{pl.widgetHint}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {leftTab === 'catalog' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Live WooCommerce Categories</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {wooCategories.length}
                    </span>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Filter categories..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500"
                    />
                  </div>
                  {filteredCategories.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3">
                      {isLoadingSite
                        ? 'Loading live WooCommerce categories...'
                        : 'Click "Sync WP Site" above to load your live WooCommerce categories.'}
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-64 overflow-y-auto pr-1">
                      {filteredCategories.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            addSection(
                              createDefaultSection('woolentor_luxury_grid', {
                                heading: cat.name,
                                wooCategoryId: cat.id,
                                wooCategoryName: cat.name,
                                accentColor: doc.accentColor,
                              })
                            );
                            onNotify(`Added "${cat.name}" Luxury Grid section!`, 'success');
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 text-xs flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-slate-800 font-medium">{cat.name}</span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {cat.count}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Saved MarquePress Drafts</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {savedPages.length}
                    </span>
                  </div>
                  {savedPages.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Clone any vendor page (like Suneli or Toucan) and save it to drop it directly into a Luxury Grid here.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {savedPages.map((pg) => (
                        <button
                          key={pg.id}
                          type="button"
                          onClick={() => {
                            addSection(
                              createDefaultSection('woolentor_luxury_grid', {
                                heading: pg.rebrandedTitle || pg.originalTitle,
                                savedPageId: pg.id,
                                wooCategoryName: pg.rebrandedTitle || pg.originalTitle,
                                accentColor: doc.accentColor,
                              })
                            );
                            onNotify(
                              `Added "${pg.rebrandedTitle || pg.originalTitle}" as a Luxury Product Grid!`,
                              'success'
                            );
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 text-xs flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-slate-800 font-medium">
                            {pg.rebrandedTitle || pg.originalTitle}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {pg.collectionItems?.length || 0} items
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* CENTER CANVAS: Exact 1:1 Cabella WordPress + WL: Product Grid - Luxury Replica */}
        <div
          className={`${
            selectedSection ? 'xl:col-span-6' : 'xl:col-span-9'
          } bg-slate-100/80 border border-slate-200 rounded-xl p-4 sm:p-6 overflow-x-auto`}
        >
          <div
            className={`${canvasWidthClass} mx-auto bg-white border border-slate-200 shadow-sm rounded-lg overflow-hidden transition-all`}
          >
            {/* Replicated Cabella Collections Top Site Chrome */}
            <div className="bg-[#1d2327] text-white px-4 py-2 flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-bold tracking-wider uppercase text-[#fd3f31] shrink-0">
                  {effectiveBrandName.split(' ')[0]}
                </span>
                <span className="text-slate-300 truncate">{effectiveBrandName}</span>
                <span className="text-slate-500 hidden sm:inline">·</span>
                <span className="text-slate-400 hidden sm:inline truncate">
                  Elementor + ShopLentor Replica Preview
                </span>
              </div>
              <span className="text-slate-400 font-mono text-[10px] shrink-0">
                /{doc.slug || 'page'}
              </span>
            </div>

            {/* Page Sections Canvas */}
            <div className="px-6 sm:px-10 py-8 space-y-8 min-h-[560px]">
              {doc.sections.length === 0 ? (
                <div className="py-20 text-center space-y-3 border border-dashed border-slate-300 rounded-xl">
                  <div className="text-sm font-medium text-slate-800">Your WordPress canvas is empty</div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Use <strong>Tell / Show</strong> on the left to describe your page or upload a screenshot, or pick a category under <strong>Catalog</strong>.
                  </p>
                </div>
              ) : (
                doc.sections.map((sec, idx) => {
                  const isSelected = sec.id === selectedSectionId;
                  const gridItems =
                    sec.type === 'woolentor_luxury_grid'
                      ? resolveSectionGridItems(sec, wooProducts, savedPages)
                      : [];
                  const colsClass =
                    viewport === 'mobile'
                      ? 'grid-cols-1'
                      : sec.columns === 2
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : sec.columns === 4
                          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

                  return (
                    <div
                      key={sec.id}
                      onClick={() => setSelectedSectionId(sec.id)}
                      className={`group relative rounded-lg p-3 -mx-3 transition-all cursor-pointer ${
                        isSelected
                          ? 'ring-2 ring-blue-500 bg-blue-50/10'
                          : 'hover:ring-1 hover:ring-blue-300/80'
                      }`}
                    >
                      {/* Elementor-style Floating Section Handle */}
                      <div
                        className={`absolute -top-3 left-3 z-20 flex items-center gap-1 bg-blue-600 text-white text-[10px] font-medium px-2 py-0.5 rounded shadow-sm transition-opacity ${
                          isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <span>{sec.pluginLabel}</span>
                        <span className="mx-1 opacity-50">|</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveSection(sec.id, -1);
                          }}
                          disabled={idx === 0}
                          className="hover:text-blue-200 disabled:opacity-40"
                          title="Move Up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveSection(sec.id, 1);
                          }}
                          disabled={idx === doc.sections.length - 1}
                          className="hover:text-blue-200 disabled:opacity-40"
                          title="Move Down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            duplicateSection(sec.id);
                          }}
                          className="hover:text-blue-200"
                          title="Duplicate Section"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSection(sec.id);
                          }}
                          className="hover:text-red-200"
                          title="Delete Section"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      {/* 1. Elementor Red Section Heading */}
                      {sec.type === 'elementor_heading' && (
                        <div className={sec.align === 'left' ? 'text-left py-2' : 'text-center py-2'}>
                          <h2
                            className="text-2xl sm:text-3xl font-medium tracking-tight"
                            style={{ color: sec.headingColor || doc.accentColor || '#fd3f31' }}
                          >
                            {sec.heading || 'Section Heading'}
                          </h2>
                          {sec.subheading && (
                            <p className="text-sm text-slate-500 mt-2 max-w-2xl mx-auto">
                              {sec.subheading}
                            </p>
                          )}
                        </div>
                      )}

                      {/* 2. Hero Intro Banner */}
                      {sec.type === 'hero_banner' && (
                        <div
                          className={`py-6 px-4 ${
                            sec.align === 'left' ? 'text-left' : 'text-center max-w-2xl mx-auto'
                          }`}
                        >
                          <h1
                            className="text-3xl sm:text-4xl font-medium tracking-tight"
                            style={{ color: sec.headingColor || doc.accentColor || '#fd3f31' }}
                          >
                            {sec.heading || doc.title}
                          </h1>
                          {sec.body && (
                            <p className="text-sm text-slate-600 mt-3 leading-relaxed">{sec.body}</p>
                          )}
                          {sec.buttonLabel && (
                            <div className="mt-5">
                              <span
                                className="inline-block px-6 py-2.5 text-xs font-semibold uppercase tracking-widest text-white rounded-md"
                                style={{ backgroundColor: doc.accentColor || '#fd3f31' }}
                              >
                                {sec.buttonLabel}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 3. EXACT ShopLentor "WL: Product Grid - Luxury" Replica */}
                      {sec.type === 'woolentor_luxury_grid' && (
                        <div className="space-y-7 py-2">
                          {sec.heading && (
                            <h2
                              className="text-center text-2xl sm:text-3xl font-medium tracking-tight"
                              style={{ color: sec.headingColor || doc.accentColor || '#fd3f31' }}
                            >
                              {sec.heading}
                            </h2>
                          )}

                          {gridItems.length === 0 ? (
                            <div className="py-12 px-4 text-center border border-dashed border-slate-300 rounded-lg bg-slate-50">
                              <p className="text-xs font-medium text-slate-700">
                                No products selected in this WL: Product Grid - Luxury widget yet.
                              </p>
                              <p className="text-[11px] text-slate-500 mt-1">
                                Click this section and choose a live WooCommerce Category, pick Manual Products, or connect a Saved MarquePress Draft on the right.
                              </p>
                            </div>
                          ) : (
                            <div className={`grid ${colsClass} gap-x-8 gap-y-12`}>
                              {gridItems.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex flex-col items-center text-center group/card"
                                >
                                  {/* Portrait 4:5 Image Frame matching cabellacollections.com luxury.css */}
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setQuickViewItem(item);
                                      setQuickViewImgIdx(0);
                                    }}
                                    className="relative w-full aspect-[4/5] bg-[#f7f5f2] overflow-hidden mb-6 cursor-pointer"
                                  >
                                    {item.imageUrl ? (
                                      <img
                                        src={item.imageUrl}
                                        alt={item.title}
                                        referrerPolicy="no-referrer"
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover/card:scale-105"
                                      />
                                    ) : (
                                      <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-1.5">
                                        <ImageIcon className="w-6 h-6" />
                                        <span className="text-[11px]">No Photo</span>
                                      </div>
                                    )}
                                    {sec.showTopBadge !== false && item.categoryBadge && (
                                      <span
                                        className="absolute top-4 left-4 px-3.5 py-1 rounded-full text-[10px] uppercase tracking-[1.4px] font-medium"
                                        style={{
                                          backgroundColor: 'rgba(236, 232, 225, 0.95)',
                                          color: '#6b6b6b',
                                        }}
                                      >
                                        {item.categoryBadge}
                                      </span>
                                    )}
                                    {item.galleryUrls.length > 1 && (
                                      <span className="absolute bottom-3 right-3 px-2 py-0.5 rounded bg-black/65 text-white text-[10px] font-medium">
                                        {item.galleryUrls.length} photos
                                      </span>
                                    )}
                                  </div>

                                  {/* Centered Warm-Taupe Category Tag (matching Screenshot 1 FRAMED / SGG FLOORING) */}
                                  {sec.showCenterBadge !== false && item.categoryBadge && (
                                    <span
                                      className="inline-block px-3.5 py-1 rounded-full text-[10px] uppercase tracking-[1.2px] mb-3.5"
                                      style={{
                                        backgroundColor: '#f0ebe5',
                                        color: '#7a7a7a',
                                      }}
                                    >
                                      {item.categoryBadge}
                                    </span>
                                  )}

                                  {/* Georgia Serif Title (matching Taupe Shaker, Dark Gray, GH 808 Flooring) */}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setQuickViewItem(item);
                                      setQuickViewImgIdx(0);
                                    }}
                                    className="text-[22px] leading-snug text-[#1a1a1a] hover:text-[#4a4a4a] mb-2 transition-colors"
                                    style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
                                  >
                                    {item.title}
                                  </button>

                                  {/* 1-Line Truncated Subtitle */}
                                  {sec.showSubtitle !== false && item.subtitle && (
                                    <p className="text-[13px] text-[#999999] font-light max-w-[240px] truncate mb-3.5">
                                      {item.subtitle}
                                    </p>
                                  )}

                                  {/* Price */}
                                  {sec.showPrice !== false && item.price && (
                                    <div className="text-[17px] text-[#2c2c2c] font-normal mb-4 tabular-nums">
                                      {item.price}
                                    </div>
                                  )}

                                  {/* Outlined ADD TO ORDER -> Button */}
                                  {sec.showAddToOrder !== false && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setQuickViewItem(item);
                                        setQuickViewImgIdx(0);
                                      }}
                                      className="inline-flex items-center justify-center gap-2 px-7 py-2.5 border border-[#2c2c2c] rounded-md text-[11px] uppercase tracking-[1.5px] font-medium text-[#2c2c2c] hover:bg-[#2c2c2c] hover:text-white transition-colors mb-2.5"
                                    >
                                      {sec.addToOrderText || 'ADD TO ORDER'} &rarr;
                                    </button>
                                  )}

                                  {/* View Details Link */}
                                  {sec.showViewDetails !== false && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setQuickViewItem(item);
                                        setQuickViewImgIdx(0);
                                      }}
                                      className="text-xs text-[#7a7a7a] hover:text-[#1a1a1a] transition-colors"
                                    >
                                      {sec.viewDetailsText || 'View Details'}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* 4. Image + Feature Split */}
                      {sec.type === 'feature_split' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center py-4">
                          <div className="aspect-[4/3] bg-slate-100 overflow-hidden flex items-center justify-center">
                            {sec.imageUrl ? (
                              <img
                                src={sec.imageUrl}
                                alt={sec.heading || 'Feature'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="text-xs text-slate-400">
                                Add an image URL in the inspector
                              </span>
                            )}
                          </div>
                          <div className="space-y-3">
                            <h3
                              className="text-2xl font-medium"
                              style={{ color: sec.headingColor || doc.accentColor || '#fd3f31' }}
                            >
                              {sec.heading || 'Showroom Quality'}
                            </h3>
                            {sec.body && <p className="text-sm text-slate-600 leading-relaxed">{sec.body}</p>}
                            {Array.isArray(sec.bullets) && sec.bullets.length > 0 && (
                              <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1.5">
                                {sec.bullets.map((b, bi) => (
                                  <li key={bi}>{b}</li>
                                ))}
                              </ul>
                            )}
                            {sec.buttonLabel && (
                              <div className="pt-2">
                                <span className="inline-block px-5 py-2 border border-[#2c2c2c] rounded-md text-[11px] uppercase tracking-[1.4px] font-medium text-[#2c2c2c]">
                                  {sec.buttonLabel} &rarr;
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* 5. WPForms / Showroom Quote CTA */}
                      {sec.type === 'wpforms_cta' && (
                        <div className="bg-[#f8f7f4] rounded-lg px-6 py-10 text-center space-y-3">
                          <h3
                            className="text-2xl text-[#1a1a1a]"
                            style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
                          >
                            {sec.heading || 'Need Help Choosing? Visit Our Showroom'}
                          </h3>
                          {sec.body && (
                            <p className="text-sm text-slate-600 max-w-xl mx-auto">{sec.body}</p>
                          )}
                          {sec.wpFormShortcode ? (
                            <div className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 rounded-md text-xs font-mono text-slate-700 mt-2">
                              <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                              {sec.wpFormShortcode}
                            </div>
                          ) : (
                            <div className="pt-2">
                              <span
                                className="inline-block px-7 py-2.5 text-xs font-semibold uppercase tracking-[1.4px] text-white rounded-md"
                                style={{ backgroundColor: doc.accentColor || '#fd3f31' }}
                              >
                                {sec.buttonLabel || 'Request a Quote'}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* RIGHT INSPECTOR: Elementor-style Widget Settings for Selected Section */}
        {selectedSection && (
          <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  Edit {selectedSection.pluginLabel}
                </div>
                <div className="text-[11px] text-slate-500">Section settings</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSectionId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label="Close inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 max-h-[740px] overflow-y-auto text-xs">
              {/* Common Heading field */}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Section Heading
                </label>
                <input
                  type="text"
                  value={selectedSection.heading || ''}
                  onChange={(e) => updateSection(selectedSection.id, { heading: e.target.value })}
                  placeholder="e.g. Framed Cabinets"
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Heading Color
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={selectedSection.headingColor || doc.accentColor || '#fd3f31'}
                      onChange={(e) =>
                        updateSection(selectedSection.id, { headingColor: e.target.value })
                      }
                      className="w-7 h-7 rounded border border-slate-200 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={selectedSection.headingColor || doc.accentColor || '#fd3f31'}
                      onChange={(e) =>
                        updateSection(selectedSection.id, { headingColor: e.target.value })
                      }
                      className="w-full px-2 py-1 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded"
                    />
                  </div>
                </div>
                {selectedSection.type !== 'woolentor_luxury_grid' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Alignment
                    </label>
                    <select
                      value={selectedSection.align || 'center'}
                      onChange={(e) =>
                        updateSection(selectedSection.id, {
                          align: e.target.value as 'center' | 'left',
                        })
                      }
                      className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      <option value="center">Center</option>
                      <option value="left">Left</option>
                    </select>
                  </div>
                )}
              </div>

              {/* WL: Product Grid - Luxury Inspector */}
              {selectedSection.type === 'woolentor_luxury_grid' && (
                <>
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-800">
                      Query Source
                    </label>
                    <select
                      value={selectedSection.gridSource || 'woo_category'}
                      onChange={(e) =>
                        updateSection(selectedSection.id, {
                          gridSource: e.target.value as ReplicaSection['gridSource'],
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      <option value="woo_category">WooCommerce Category</option>
                      <option value="woo_manual">Manual Selection (Pick Products)</option>
                      <option value="saved_draft">Saved MarquePress Draft</option>
                    </select>

                    {selectedSection.gridSource === 'woo_category' && (
                      <select
                        value={selectedSection.wooCategoryId || 0}
                        onChange={(e) => {
                          const catId = Number(e.target.value);
                          const found = wooCategories.find((c) => c.id === catId);
                          updateSection(selectedSection.id, {
                            wooCategoryId: catId,
                            wooCategoryName: found?.name || '',
                            categoryBadgeOverride: found?.name || '',
                          });
                        }}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value={0}>Select a WooCommerce Category...</option>
                        {wooCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.count})
                          </option>
                        ))}
                      </select>
                    )}

                    {selectedSection.gridSource === 'saved_draft' && (
                      <select
                        value={selectedSection.savedPageId || ''}
                        onChange={(e) => {
                          const pg = savedPages.find((p) => p.id === e.target.value);
                          updateSection(selectedSection.id, {
                            savedPageId: e.target.value,
                            categoryBadgeOverride: pg?.rebrandedTitle || '',
                          });
                        }}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value="">Choose a Saved MarquePress Draft...</option>
                        {savedPages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.rebrandedTitle || p.originalTitle} ({p.collectionItems?.length || 0})
                          </option>
                        ))}
                      </select>
                    )}

                    {selectedSection.gridSource === 'woo_manual' && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Search WooCommerce products..."
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                        />
                        <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                          {filteredManualProducts.map((p) => {
                            const checked = (selectedSection.wooProductIds || []).includes(p.id);
                            return (
                              <label
                                key={p.id}
                                className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-slate-50 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const curr = selectedSection.wooProductIds || [];
                                    const next = checked
                                      ? curr.filter((x) => x !== p.id)
                                      : [...curr, p.id];
                                    updateSection(selectedSection.id, { wooProductIds: next });
                                  }}
                                />
                                <span className="truncate text-[11px] text-slate-800">{p.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Columns
                      </label>
                      <select
                        value={selectedSection.columns || 3}
                        onChange={(e) =>
                          updateSection(selectedSection.id, {
                            columns: Number(e.target.value) as 2 | 3 | 4,
                          })
                        }
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value={2}>2 Columns</option>
                        <option value={3}>3 Columns</option>
                        <option value={4}>4 Columns</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Badge Label
                      </label>
                      <input
                        type="text"
                        value={selectedSection.categoryBadgeOverride || ''}
                        onChange={(e) =>
                          updateSection(selectedSection.id, {
                            categoryBadgeOverride: e.target.value,
                          })
                        }
                        placeholder="e.g. FRAMED"
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-800">Card Elements</div>
                    {(
                      [
                        { key: 'showTopBadge', label: 'Top-Left Photo Badge' },
                        { key: 'showCenterBadge', label: 'Centered Category Tag' },
                        { key: 'showSubtitle', label: '1-Line Specs Preview' },
                        { key: 'showPrice', label: 'Show Price' },
                        { key: 'showAddToOrder', label: 'Add to Order Button' },
                        { key: 'showViewDetails', label: 'View Details Link' },
                      ] as const
                    ).map((opt) => (
                      <label key={opt.key} className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="text-slate-700">{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={selectedSection[opt.key] !== false}
                          onChange={(e) =>
                            updateSection(selectedSection.id, { [opt.key]: e.target.checked })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}

              {/* Body / Button / Shortcode for non-grid sections */}
              {selectedSection.type !== 'woolentor_luxury_grid' && (
                <>
                  {selectedSection.type === 'elementor_heading' ? (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Optional Subtitle
                      </label>
                      <input
                        type="text"
                        value={selectedSection.subheading || ''}
                        onChange={(e) =>
                          updateSection(selectedSection.id, { subheading: e.target.value })
                        }
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Body Text
                      </label>
                      <textarea
                        rows={3}
                        value={selectedSection.body || ''}
                        onChange={(e) => updateSection(selectedSection.id, { body: e.target.value })}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}

                  {selectedSection.type === 'feature_split' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Photo URL
                      </label>
                      <input
                        type="text"
                        value={selectedSection.imageUrl || ''}
                        onChange={(e) =>
                          updateSection(selectedSection.id, { imageUrl: e.target.value })
                        }
                        placeholder="https://cabellacollections.com/wp-content/uploads/..."
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}

                  {selectedSection.type === 'wpforms_cta' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        WPForms Shortcode (Optional)
                      </label>
                      <input
                        type="text"
                        value={selectedSection.wpFormShortcode || ''}
                        onChange={(e) =>
                          updateSection(selectedSection.id, { wpFormShortcode: e.target.value })
                        }
                        placeholder='[wpforms id="123"]'
                        className="w-full px-3 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}

                  {selectedSection.type !== 'elementor_heading' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Button Text
                        </label>
                        <input
                          type="text"
                          value={selectedSection.buttonLabel || ''}
                          onChange={(e) =>
                            updateSection(selectedSection.id, { buttonLabel: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Button Link
                        </label>
                        <input
                          type="text"
                          value={selectedSection.buttonUrl || ''}
                          onChange={(e) =>
                            updateSection(selectedSection.id, { buttonUrl: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Interactive Product Quick View Modal (Toucan / ShopLentor Style) */}
      {quickViewItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
          onClick={() => setQuickViewItem(null)}
        >
          <div
            className="bg-white rounded-xl max-w-4xl w-full max-h-[88vh] overflow-y-auto p-6 sm:p-8 relative shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setQuickViewItem(null)}
              className="absolute top-4 right-4 p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100"
              aria-label="Close product preview"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
              {/* Main Photo + Clickable Gallery Thumbnails (Just like Toucan) */}
              <div className="space-y-3">
                <div className="aspect-[4/5] bg-[#f7f5f2] overflow-hidden">
                  {(quickViewItem.galleryUrls[quickViewImgIdx] || quickViewItem.imageUrl) && (
                    <img
                      src={quickViewItem.galleryUrls[quickViewImgIdx] || quickViewItem.imageUrl}
                      alt={quickViewItem.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain bg-white"
                    />
                  )}
                </div>
                {quickViewItem.galleryUrls.length > 1 && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {quickViewItem.galleryUrls.map((gUrl, gi) => (
                      <button
                        key={gUrl + gi}
                        type="button"
                        onClick={() => setQuickViewImgIdx(gi)}
                        className={`w-16 h-16 overflow-hidden border-2 transition-colors ${
                          gi === quickViewImgIdx
                            ? 'border-[#fd3f31]'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <img
                          src={gUrl}
                          alt={`${quickViewItem.title} view ${gi + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Specs & Details */}
              <div className="space-y-4">
                <span
                  className="inline-block px-3.5 py-1 rounded-full text-[10px] uppercase tracking-[1.2px]"
                  style={{ backgroundColor: '#f0ebe5', color: '#7a7a7a' }}
                >
                  {quickViewItem.categoryBadge}
                </span>
                <h2
                  className="text-3xl text-[#1a1a1a]"
                  style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
                >
                  {quickViewItem.title}
                </h2>
                {quickViewItem.price && (
                  <div className="text-xl text-[#2c2c2c] tabular-nums">{quickViewItem.price}</div>
                )}
                {quickViewItem.description && (
                  <p className="text-sm text-slate-600 leading-relaxed">{quickViewItem.description}</p>
                )}
                {quickViewItem.features.length > 0 && (
                  <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1.5">
                    {quickViewItem.features.map((f, fi) => (
                      <li key={fi}>{f}</li>
                    ))}
                  </ul>
                )}

                <div className="pt-4 flex flex-wrap items-center gap-3">
                  {quickViewItem.productUrl && quickViewItem.productUrl !== '#details' && (
                    <a
                      href={quickViewItem.productUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#2c2c2c] text-white text-xs uppercase tracking-[1.4px] font-medium rounded-md hover:bg-black"
                    >
                      Open Live Product Page
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setQuickViewItem(null)}
                    className="px-5 py-2.5 border border-slate-300 text-xs font-medium text-slate-700 rounded-md hover:bg-slate-50"
                  >
                    Close Preview
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
