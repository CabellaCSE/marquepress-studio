import React, { useMemo, useState } from 'react';
import { Archive, ExternalLink, FileText, Plus, Search, Trash2 } from 'lucide-react';
import { archiveProductPage, deleteProductPage } from '../services/firestoreService';
import type { PageStatus, ProductPage } from '../types';

interface DraftPagesViewProps {
  pages: ProductPage[];
  onStartNewPage: () => void;
  onOpenPage: (page: ProductPage) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type FilterStatus = 'all' | PageStatus;

export function DraftPagesView({
  pages,
  onStartNewPage,
  onOpenPage,
  onNotify,
}: DraftPagesViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pages.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.rebrandedTitle.toLowerCase().includes(q) ||
        p.vendorName.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q)
      );
    });
  }, [pages, search, statusFilter]);

  const handleArchive = async (page: ProductPage) => {
    try {
      await archiveProductPage(page.id);
      onNotify(`Archived "${page.rebrandedTitle}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to archive page.', 'error');
    }
  };

  const handleDelete = async (page: ProductPage) => {
    try {
      await deleteProductPage(page.id);
      setConfirmDeleteId(null);
      onNotify(`Removed "${page.rebrandedTitle}" from your workspace.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete page.', 'error');
    }
  };

  const filters: Array<{ id: FilterStatus; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'local_draft', label: 'Local Drafts' },
    { id: 'wp_draft', label: 'WP Drafts' },
    { id: 'wp_published', label: 'Published' },
    { id: 'archived', label: 'Archived' },
  ];

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Product Pages</h1>
          <p className="text-sm text-slate-600 mt-1">
            Track every white-labeled product page across local drafts and live WordPress syncs.
          </p>
        </div>
        <button
          type="button"
          onClick={onStartNewPage}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Product Page
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === f.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            placeholder="Filter by title, vendor, slug..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FileText className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-900">
              {pages.length === 0 ? 'No product pages yet' : 'No matching product pages'}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {pages.length === 0
                ? 'Import your first vendor product to generate a clean, white-labeled WordPress draft.'
                : 'Try clearing your search term or switching status tabs.'}
            </p>
            {pages.length === 0 && (
              <button
                type="button"
                onClick={onStartNewPage}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Create First Product Page
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Title &amp; Slug</th>
                  <th className="py-2.5 px-4">Vendor</th>
                  <th className="py-2.5 px-4">Media</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">WP ID</th>
                  <th className="py-2.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-6">
                      <div className="font-medium text-slate-900">{p.rebrandedTitle}</div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">/{p.slug || '—'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{p.vendorName || '—'}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums">
                      {p.wpMediaAssets?.length || 0} WP
                    </td>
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
                          ? 'Published'
                          : p.status === 'wp_draft'
                            ? 'WP Draft'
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
                        {p.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => onOpenPage(p)}
                            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            Edit
                          </button>
                        )}
                        {p.wpEditUrl && (
                          <a
                            href={p.wpEditUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap"
                          >
                            WordPress
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {p.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => handleArchive(p)}
                            className="text-slate-400 hover:text-slate-700"
                            title="Archive page"
                            aria-label="Archive page"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {confirmDeleteId === p.id ? (
                          <span className="inline-flex items-center gap-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => handleDelete(p)}
                              className="font-medium text-red-700 hover:underline"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-slate-500 hover:underline"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(p.id)}
                            className="text-slate-400 hover:text-red-600"
                            title="Delete record"
                            aria-label="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
