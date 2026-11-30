import React from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  Palette,
  ShieldCheck,
} from 'lucide-react';
import type { BrandProfile, ProductPage, Vendor, WorkspaceSection, WpConnection } from '../types';

interface OverviewViewProps {
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  pages: ProductPage[];
  vendors: Vendor[];
  onNavigate: (section: WorkspaceSection) => void;
  onStartNewPage: () => void;
  onOpenPage: (page: ProductPage) => void;
}

export function OverviewView({
  brandProfile,
  wpConnection,
  pages,
  vendors,
  onNavigate,
  onStartNewPage,
  onOpenPage,
}: OverviewViewProps) {
  const wpVerified = Boolean(
    wpConnection?.restApiVerified && wpConnection?.canEditPages && wpConnection?.canUploadMedia
  );
  const brandConfigured = Boolean(brandProfile?.brandName);
  const syncedPagesCount = pages.filter(
    (p) => p.status === 'wp_draft' || p.status === 'wp_published'
  ).length;

  const checklist = [
    {
      id: 'wp',
      done: wpVerified,
      title: '1. Verify WordPress REST API Permissions',
      detail: wpVerified
        ? `Verified on ${wpConnection?.siteName || wpConnection?.siteUrl} (edit_pages & upload_files).`
        : 'Connect an Application Password and confirm page + media upload access.',
      actionLabel: wpVerified ? 'Manage Connection' : 'Verify Permissions',
      onClick: () => onNavigate('wordpress'),
      icon: ShieldCheck,
    },
    {
      id: 'brand',
      done: brandConfigured,
      title: '2. Configure Your Brand Identity',
      detail: brandConfigured
        ? `Rebranding as "${brandProfile?.brandName}" in ${brandProfile?.voiceTone} tone.`
        : 'Set your house brand name, editorial voice, CTA button, and vendor scrub list.',
      actionLabel: brandConfigured ? 'Edit Brand' : 'Set Brand Identity',
      onClick: () => onNavigate('brand'),
      icon: Palette,
    },
    {
      id: 'first-page',
      done: syncedPagesCount > 0,
      title: '3. Rebrand & Push Your First Draft Pages',
      detail:
        syncedPagesCount > 0
          ? `${syncedPagesCount} page${syncedPagesCount === 1 ? '' : 's'} synced to WordPress.`
          : 'Import a vendor product URL or sample, strip vendor logos, and push a Gutenberg draft.',
      actionLabel: 'Open Rebrand Studio',
      onClick: onStartNewPage,
      icon: FileText,
    },
  ];

  const recentPages = pages.slice(0, 6);

  return (
    <div className="max-w-6xl space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Workspace Overview
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Verify your WordPress permissions, white-label vendor products into your brand, and
            publish Gutenberg draft pages.
          </p>
        </div>
        <button
          type="button"
          onClick={wpVerified ? onStartNewPage : () => onNavigate('wordpress')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {wpVerified ? 'Create Rebranded Page' : 'Verify WordPress Permissions'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Key Metrics Strip (Flat Single-Elevation, Tabular Numerals) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">WordPress Permissions</div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900">
            {wpVerified ? 'Verified' : 'Setup Needed'}
          </div>
          <div className="mt-1 text-xs text-slate-500 truncate">
            {wpConnection?.siteName || wpConnection?.siteUrl || 'No site connected yet'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Product Pages</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {pages.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {syncedPagesCount} synced to WordPress
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Vendors Cataloged</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {vendors.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Ready for future CRS expansion</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">House Brand</div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900 truncate">
            {brandProfile?.brandName || 'Unconfigured'}
          </div>
          <div className="mt-1 text-xs text-slate-500 truncate">
            {brandProfile?.voiceTone || 'Set voice & CTA in Brand Identity'}
          </div>
        </div>
      </section>

      {/* Launch Readiness Checklist */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Launch Checklist</h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {checklist.filter((c) => c.done).length}/{checklist.length} Complete
          </span>
        </div>
        <div className="divide-y divide-slate-200">
          {checklist.map((item) => (
            <div
              key={item.id}
              className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                {item.done ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="text-sm font-medium text-slate-900">{item.title}</div>
                  <p className="text-xs text-slate-600 mt-0.5">{item.detail}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={item.onClick}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {item.actionLabel}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Recent Rebranded Pages */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Product Pages</h2>
          {pages.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('pages')}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              View All Pages
            </button>
          )}
        </div>

        {recentPages.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <Building2 className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-900">No product pages drafted yet</div>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Start by verifying your WordPress permissions, then build your first couple of
              white-labeled vendor product pages in the studio.
            </p>
            <button
              type="button"
              onClick={onStartNewPage}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
            >
              Start First Product Page
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Rebranded Page</th>
                  <th className="py-2.5 px-4">Source Vendor</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">WP Page ID</th>
                  <th className="py-2.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {recentPages.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-6 font-medium text-slate-900">{p.rebrandedTitle}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{p.vendorName || '—'}</td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          p.status === 'wp_published'
                            ? 'text-emerald-700'
                            : p.status === 'wp_draft'
                              ? 'text-blue-700'
                              : p.status === 'archived'
                                ? 'text-slate-400'
                                : 'text-amber-700'
                        }
                      >
                        {p.status === 'wp_published'
                          ? 'Published on WP'
                          : p.status === 'wp_draft'
                            ? 'WP Draft Synced'
                            : p.status === 'archived'
                              ? 'Archived'
                              : 'Local Draft'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                      {p.wpPageId > 0 ? `#${p.wpPageId}` : '—'}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenPage(p)}
                          className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                        >
                          Open Studio
                        </button>
                        {p.wpEditUrl && (
                          <a
                            href={p.wpEditUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap"
                          >
                            WP
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
