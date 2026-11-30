import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  FileEdit,
  Globe,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  BrandProfile,
  CollectionProductItem,
  PricingMode,
  WorkingCollectionItem,
  WpConnection,
  WpExistingPageSummary,
  WpUpgradeSeed,
} from '../types';
import { slugify } from '../utils/gutenberg';

interface UpgradeWordPressPagesViewProps {
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  sessionPassword: string;
  onStartUpgradeInStudio: (seed: WpUpgradeSeed) => void;
  onGoToWordPress: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type UpgradeMode = 'modernize' | 'full_rebuild' | 'remove_pricing' | 'manual_only';
type StatusFilter = 'all' | 'publish' | 'draft';

export function UpgradeWordPressPagesView({
  brandProfile,
  wpConnection,
  sessionPassword,
  onStartUpgradeInStudio,
  onGoToWordPress,
  onNotify,
}: UpgradeWordPressPagesViewProps) {
  const [wpPages, setWpPages] = useState<WpExistingPageSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [selectedPage, setSelectedPage] = useState<WpExistingPageSummary | null>(null);
  const [directPageUrl, setDirectPageUrl] = useState('');

  // Upgrade controls
  const [upgradeMode, setUpgradeMode] = useState<UpgradeMode>('modernize');
  const [upgradeInstructions, setUpgradeInstructions] = useState('');
  const [pricingMode, setPricingMode] = useState<PricingMode>('keep');
  const [keepModelNumbers, setKeepModelNumbers] = useState(true);
  const [keepDescriptions, setKeepDescriptions] = useState(true);
  const [showBrandLogo, setShowBrandLogo] = useState(false);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);

  const effectiveWpPassword = sessionPassword || wpConnection?.appPassword || '';
  const hasWpCredentials = Boolean(
    wpConnection?.siteUrl && wpConnection?.username && effectiveWpPassword
  );

  const loadWpPages = useCallback(async () => {
    if (!hasWpCredentials || !wpConnection) return;
    setLoadingList(true);
    setListError(null);
    try {
      const resp = await fetch('/api/wp/pages/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username,
          appPassword: effectiveWpPassword,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not fetch pages from WordPress.');
      }
      const list = Array.isArray(data.pages) ? (data.pages as WpExistingPageSummary[]) : [];
      setWpPages(list);
      setSelectedPage((curr) =>
        curr && list.some((p) => p.id === curr.id) ? curr : list[0] || null
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load WordPress pages.';
      setListError(msg);
    } finally {
      setLoadingList(false);
    }
  }, [hasWpCredentials, wpConnection, effectiveWpPassword]);

  useEffect(() => {
    void loadWpPages();
  }, [loadWpPages]);

  const filteredPages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return wpPages.filter((p) => {
      if (statusFilter === 'publish' && p.status !== 'publish') return false;
      if (statusFilter === 'draft' && p.status === 'publish') return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        String(p.id).includes(q)
      );
    });
  }, [wpPages, search, statusFilter]);

  const handleRunLoadAndUpgrade = async (override?: { wpPageId?: number; pageUrl?: string }) => {
    if (!hasWpCredentials || !wpConnection) {
      onGoToWordPress();
      return;
    }

    const targetId = override?.wpPageId ?? selectedPage?.id;
    const targetUrl = override?.pageUrl?.trim() || '';

    if (!targetId && !targetUrl) {
      onNotify('Select an existing WordPress page or paste a page URL first.', 'error');
      return;
    }

    setUpgradeError(null);
    setBusyMessage('Loading existing page content and photos from WordPress...');

    try {
      const fetchResp = await fetch('/api/wp/pages/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: wpConnection.siteUrl,
          username: wpConnection.username,
          appPassword: effectiveWpPassword,
          wpPageId: targetId,
          pageUrl: targetUrl || undefined,
        }),
      });
      const fetched = await fetchResp.json();
      if (!fetchResp.ok) {
        throw new Error(fetched.error || 'Could not read that WordPress page.');
      }

      const rawItems: WorkingCollectionItem[] = (Array.isArray(fetched.items) ? fetched.items : []).map(
        (it: CollectionProductItem & { alternateImageUrls?: string[] }, idx: number) => ({
          id: it.id || `wp_sec_${idx + 1}`,
          included: true,
          modelNumber: it.modelNumber || '',
          originalName: it.originalName || `Section ${idx + 1}`,
          rebrandedName: it.rebrandedName || it.originalName || `Section ${idx + 1}`,
          description: it.description || '',
          features: Array.isArray(it.features) ? it.features : [],
          price: it.price || '',
          imageUrl: it.imageUrl || '',
          alternateImageUrls: Array.isArray(it.alternateImageUrls)
            ? it.alternateImageUrls.filter(Boolean)
            : it.imageUrl
              ? [it.imageUrl]
              : [],
          wpMediaId: it.wpMediaId || 0,
          wpSourceUrl: it.wpSourceUrl || '',
          cleaned: false,
          originalDataUrl: null,
          cleanedDataUrl: null,
          useCleaned: false,
        })
      );

      const effectivePricingMode: PricingMode =
        upgradeMode === 'remove_pricing' ? 'request_quote' : pricingMode;

      let finalTitle = String(fetched.title || 'Upgraded Page');
      let finalSlug = String(fetched.slug || slugify(finalTitle));
      let finalHeadline = finalTitle;
      let finalIntro = String(fetched.originalCopy || '').split('\n').slice(0, 2).join('\n\n').slice(0, 900);
      let finalCtaHeading = `Questions About ${finalTitle}? Visit Our Showroom`;
      let finalSummary = 'Imported existing WordPress page directly for manual editing.';
      let finalItems = rawItems;

      if (upgradeMode !== 'manual_only') {
        setBusyMessage(
          `Upgrading "${finalTitle}" (${rawItems.length} section${rawItems.length === 1 ? '' : 's'}) with AI...`
        );

        const aiResp = await fetch('/api/ai/upgrade-wp-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originalTitle: fetched.title,
            originalCopy: fetched.originalCopy,
            items: rawItems.map((it) => ({
              id: it.id,
              modelNumber: it.modelNumber,
              originalName: it.originalName,
              description: it.description,
              features: it.features,
              price: it.price,
              imageUrl: it.imageUrl,
              wpSourceUrl: it.wpSourceUrl,
            })),
            brandProfile: {
              brandName: brandProfile?.brandName || wpConnection.siteName || 'Cabella Collections',
              tagline: brandProfile?.tagline || '',
              voiceTone: brandProfile?.voiceTone || 'Luxury Editorial',
              targetAudience:
                brandProfile?.targetAudience || 'homeowners, builders, and interior designers',
              valueProposition: brandProfile?.valueProposition || '',
            },
            upgradeMode,
            upgradeInstructions: upgradeInstructions.trim(),
            pricingMode: effectivePricingMode,
            keepModelNumbers,
            keepDescriptions,
          }),
        });
        const aiData = await aiResp.json();
        if (!aiResp.ok) {
          throw new Error(aiData.error || 'AI page upgrade failed.');
        }

        finalTitle = aiData.rebrandedTitle || finalTitle;
        finalSlug = fetched.slug || slugify(aiData.slug || finalTitle);
        finalHeadline = aiData.heroHeadline || finalTitle;
        finalIntro = aiData.editorialIntro || finalIntro;
        finalCtaHeading = aiData.ctaHeading || finalCtaHeading;
        finalSummary = aiData.upgradeSummary || 'Upgraded copy and layout.';

        const aiMap = new Map<string, Record<string, unknown>>();
        if (Array.isArray(aiData.items)) {
          for (const item of aiData.items) {
            if (item && typeof item.id === 'string') {
              aiMap.set(item.id, item);
            }
          }
        }

        finalItems = rawItems.map((src) => {
          const upgraded = aiMap.get(src.id);
          if (!upgraded) return src;
          return {
            ...src,
            modelNumber: keepModelNumbers
              ? String(upgraded.modelNumber || src.modelNumber || '')
              : '',
            rebrandedName: String(upgraded.rebrandedName || src.rebrandedName),
            description: keepDescriptions
              ? String(upgraded.description || src.description || '')
              : '',
            features:
              keepDescriptions && Array.isArray(upgraded.features)
                ? upgraded.features.map(String).slice(0, 6)
                : [],
            price:
              effectivePricingMode === 'hide'
                ? ''
                : effectivePricingMode === 'request_quote'
                  ? 'Call / Request Pricing'
                  : String(upgraded.price || src.price || ''),
          };
        });
      }

      const seed: WpUpgradeSeed = {
        sourceWpPageId: Number(fetched.wpPageId),
        sourceWpStatus: String(fetched.status || 'publish'),
        sourceWpLink: String(fetched.link || ''),
        sourceWpEditUrl: String(fetched.editUrl || ''),
        builderHint: fetched.builderHint || 'Gutenberg',
        pageType: finalItems.length > 1 ? 'collection' : 'single',
        pricingMode: effectivePricingMode,
        keepModelNumbers,
        keepDescriptions,
        showBrandLogo,
        originalTitle: String(fetched.title || ''),
        originalCopy: String(fetched.originalCopy || ''),
        rebrandedTitle: finalTitle,
        slug: finalSlug,
        heroHeadline: finalHeadline,
        editorialIntro: finalIntro,
        ctaHeading: finalCtaHeading,
        upgradeGoalSummary: finalSummary,
        items: finalItems,
      };

      setBusyMessage(null);
      onNotify(
        `Loaded WordPress Page #${seed.sourceWpPageId} ("${seed.originalTitle}") into the editor. Review photos and copy before publishing.`,
        'success'
      );
      onStartUpgradeInStudio(seed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load WordPress page.';
      setUpgradeError(msg);
      onNotify(msg, 'error');
      setBusyMessage(null);
    }
  };

  if (!hasWpCredentials || !wpConnection) {
    return (
      <div className="max-w-3xl space-y-6">
        <div className="border-b border-slate-200 pb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Upgrade Existing WordPress Pages
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Load any existing page from your WordPress website to modernize its copy, edit photos, or rebuild its layout safely.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
          <ShieldCheck className="w-8 h-8 text-blue-700 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">Connect WordPress First</h2>
            <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
              Verify your WordPress connection under WP Permissions so MarquePress Studio can read your existing pages and place upgraded versions back onto your site.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToWordPress}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
          >
            Go to WP Permissions
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Upgrade &amp; Rebuild Existing WordPress Pages
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Pull any page from{' '}
            <span className="font-medium text-slate-900">
              {wpConnection.siteName || wpConnection.siteUrl}
            </span>
            , edit photos and copy, and either save as a safe preview draft or replace the existing page directly.
          </p>
        </div>
        <button
          type="button"
          disabled={loadingList}
          onClick={() => void loadWpPages()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          Refresh Site Pages
        </button>
      </div>

      {/* Quick Direct URL Bar */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-700 whitespace-nowrap">
          <Globe className="w-4 h-4 text-blue-700 shrink-0" />
          Or paste a page URL from your site:
        </div>
        <div className="flex-1 flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            placeholder={`${wpConnection.siteUrl.replace(/\/$/, '')}/your-existing-page/`}
            value={directPageUrl}
            onChange={(e) => setDirectPageUrl(e.target.value)}
            className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="button"
            disabled={!directPageUrl.trim() || Boolean(busyMessage)}
            onClick={() => void handleRunLoadAndUpgrade({ pageUrl: directPageUrl })}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            Load URL to Upgrade
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {upgradeError && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{upgradeError}</span>
        </div>
      )}

      {busyMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" />
          <span className="font-medium">{busyMessage}</span>
        </div>
      )}

      {/* Main Split: Page Directory (Left) + Upgrade Configuration Panel (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: Existing WordPress Pages Directory */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
              {(
                [
                  { id: 'all', label: `All (${wpPages.length})` },
                  {
                    id: 'publish',
                    label: `Live (${wpPages.filter((p) => p.status === 'publish').length})`,
                  },
                  {
                    id: 'draft',
                    label: `Drafts (${wpPages.filter((p) => p.status !== 'publish').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:max-w-[240px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                placeholder="Search pages..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {loadingList ? (
            <div className="p-12 text-center space-y-2">
              <Loader2 className="w-6 h-6 animate-spin text-blue-700 mx-auto" />
              <div className="text-xs text-slate-600">
                Loading pages from {wpConnection.siteUrl}...
              </div>
            </div>
          ) : listError ? (
            <div className="p-8 text-center space-y-3">
              <AlertCircle className="w-6 h-6 text-red-600 mx-auto" />
              <div className="text-xs text-red-700 max-w-md mx-auto">{listError}</div>
              <button
                type="button"
                onClick={() => void loadWpPages()}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Try Again
              </button>
            </div>
          ) : filteredPages.length === 0 ? (
            <div className="p-12 text-center space-y-1.5">
              <Layers className="w-6 h-6 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-900">No matching WordPress pages</div>
              <p className="text-xs text-slate-500">
                Try clearing the search box or switching status filters.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[620px] overflow-y-auto">
              {filteredPages.map((p) => {
                const isSelected = selectedPage?.id === p.id;
                const formattedDate = p.modified
                  ? new Date(p.modified).toLocaleDateString()
                  : '';
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPage(p)}
                    className={`px-5 py-3.5 cursor-pointer transition-colors flex items-start justify-between gap-4 ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-sm font-medium truncate ${
                            isSelected ? 'text-blue-900' : 'text-slate-900'
                          }`}
                        >
                          {p.title}
                        </span>
                        <span
                          className={`text-[11px] font-medium ${
                            p.status === 'publish' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {p.status === 'publish' ? 'Live' : p.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 flex-wrap">
                        <span>/{p.slug || `page-${p.id}`}</span>
                        <span>·</span>
                        <span>#{p.id}</span>
                        <span>·</span>
                        <span>{p.builderHint}</span>
                        {formattedDate && (
                          <>
                            <span>·</span>
                            <span>Updated {formattedDate}</span>
                          </>
                        )}
                      </div>
                      {p.excerpt && (
                        <p className="text-xs text-slate-500 line-clamp-1">{p.excerpt}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pt-0.5">
                      <a
                        href={p.link}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-white"
                        title="View page on website"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <span
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                          isSelected
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {isSelected ? 'Selected' : 'Select'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT: Upgrade & Rebuild Plan Panel */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5 lg:sticky lg:top-6">
          {selectedPage ? (
            <>
              <div className="pb-4 border-b border-slate-200 space-y-1.5">
                <div className="text-[11px] font-mono text-slate-500 uppercase tracking-wider">
                  Selected WordPress Page #{selectedPage.id}
                </div>
                <h2 className="text-base font-semibold text-slate-900">{selectedPage.title}</h2>
                <div className="flex items-center gap-3 text-xs">
                  <a
                    href={selectedPage.link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                  >
                    View Live
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={selectedPage.editUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"
                  >
                    Open WP Admin
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                {selectedPage.builderHint === 'Elementor' && (
                  <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                    This page currently uses <strong>Elementor</strong>. When you publish your rebuild, you can save it as a <strong>New Private Draft</strong> first so your live Elementor layout stays untouched until you&apos;re 100% happy.
                  </div>
                )}
              </div>

              {/* Upgrade Strategy */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-900">
                  How Do You Want to Upgrade This Page?
                </label>
                <div className="space-y-2">
                  {(
                    [
                      {
                        id: 'modernize',
                        title: 'Modernize Layout & Refresh Copy',
                        desc: 'Keeps your photos & products, upgrades copy & clean showroom layout',
                        icon: Sparkles,
                      },
                      {
                        id: 'full_rebuild',
                        title: 'Full Showroom Rebuild',
                        desc: 'Fresh luxury rewrite & polished multi-column product showcase',
                        icon: Wand2,
                      },
                      {
                        id: 'remove_pricing',
                        title: 'Strip Pricing & Add Request Quote',
                        desc: 'Removes dollar prices while keeping model numbers & descriptions',
                        icon: Layers,
                      },
                      {
                        id: 'manual_only',
                        title: 'Import As-Is (Manual Edit Only)',
                        desc: 'Pulls existing text & photos straight into editor with no AI rewrite',
                        icon: FileEdit,
                      },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = upgradeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setUpgradeMode(opt.id)}
                        className={`w-full flex items-start gap-2.5 p-3 text-left rounded-lg border transition-colors ${
                          active
                            ? 'bg-blue-50/70 border-blue-700 text-slate-900'
                            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            active ? 'text-blue-700' : 'text-slate-400'
                          }`}
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Specific Change Instructions */}
              {upgradeMode !== 'manual_only' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="wp-upgrade-notes"
                    className="block text-xs font-semibold text-slate-900"
                  >
                    Tell AI What You Want Changed (Optional)
                  </label>
                  <textarea
                    id="wp-upgrade-notes"
                    rows={3}
                    maxLength={600}
                    placeholder="e.g. Modernize the intro, remove outdated promotions, highlight our Las Vegas showroom, and keep all model numbers..."
                    value={upgradeInstructions}
                    onChange={(e) => setUpgradeInstructions(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 leading-relaxed"
                  />
                </div>
              )}

              {/* Rules */}
              <div className="space-y-3 pt-1">
                {upgradeMode !== 'remove_pricing' && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-slate-700">Pricing on Upgraded Page</div>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'keep', label: 'Keep' },
                          { id: 'hide', label: 'Hide' },
                          { id: 'request_quote', label: 'Quote CTA' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPricingMode(p.id)}
                          className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                            pricingMode === p.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepModelNumbers}
                      onChange={(e) => setKeepModelNumbers(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Keep Model #
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepDescriptions}
                      onChange={(e) => setKeepDescriptions(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Keep Descriptions
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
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

              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handleRunLoadAndUpgrade()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
              >
                {busyMessage ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                {upgradeMode === 'manual_only'
                  ? 'Load Page into Editor'
                  : 'Upgrade & Open in Editor'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Select any page from your WordPress site on the left to configure your upgrade.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
