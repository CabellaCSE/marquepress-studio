import React, { useState } from 'react';
import { Building2, ExternalLink, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { createVendor, deleteVendor, updateVendor } from '../services/firestoreService';
import type { ProductPage, Vendor } from '../types';

interface VendorsViewProps {
  uid: string;
  vendors: Vendor[];
  pages: ProductPage[];
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function VendorsView({ uid, vendors, pages, onNotify }: VendorsViewProps) {
  const [editing, setEditing] = useState<Vendor | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [stripTermsRaw, setStripTermsRaw] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setWebsiteUrl('');
    setNotes('');
    setStripTermsRaw('');
    setIsCreating(true);
  };

  const openEdit = (v: Vendor) => {
    setIsCreating(false);
    setEditing(v);
    setName(v.name);
    setWebsiteUrl(v.websiteUrl);
    setNotes(v.notes);
    setStripTermsRaw((v.defaultStripTerms || []).join(', '));
  };

  const closeForm = () => {
    setEditing(null);
    setIsCreating(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsSaving(true);
    const terms = stripTermsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 25);

    try {
      if (editing) {
        await updateVendor(editing.id, {
          name: name.trim(),
          websiteUrl: websiteUrl.trim(),
          notes: notes.trim(),
          defaultStripTerms: terms,
        });
        onNotify(`Updated vendor "${name.trim()}".`, 'success');
      } else {
        await createVendor(uid, {
          name: name.trim(),
          websiteUrl: websiteUrl.trim(),
          notes: notes.trim(),
          defaultStripTerms: terms.length ? terms : [name.trim()],
        });
        onNotify(`Added vendor "${name.trim()}" to your CRS directory.`, 'success');
      }
      closeForm();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save vendor.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (v: Vendor) => {
    try {
      await deleteVendor(v.id);
      onNotify(`Removed vendor "${v.name}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete vendor.', 'error');
    }
  };

  const showForm = isCreating || Boolean(editing);

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Vendor Directory
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Organize your product suppliers and auto-scrub brand terms today—structured cleanly to
            connect with quotes, clients, and orders in your future CRS.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Vendor
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {editing ? `Edit Vendor: ${editing.name}` : 'New Vendor Record'}
            </h2>
            <button
              type="button"
              onClick={closeForm}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">Vendor Name</label>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Atelier Supply Trade"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">Vendor Website URL</label>
              <input
                type="url"
                maxLength={300}
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://vendor-website.com"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">
              Default Terms / Watermarks to Strip (comma-separated)
            </label>
            <input
              type="text"
              value={stripTermsRaw}
              onChange={(e) => setStripTermsRaw(e.target.value)}
              placeholder="e.g. Atelier Supply, AS-, Dealer Net, Wholesale"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">
              Internal Trade / Lead Time Notes (Never Published)
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Account rep contact, wholesale margin notes, shipping lead times..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeForm}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editing ? 'Update Vendor' : 'Save Vendor'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {vendors.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Building2 className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-900">No vendors added yet</div>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Add your product suppliers here or let the Rebrand Studio create them automatically as
              you import vendor URLs.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Vendor</th>
                  <th className="py-2.5 px-4">Scrub Terms</th>
                  <th className="py-2.5 px-4 text-right">Pages</th>
                  <th className="py-2.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {vendors.map((v) => {
                  const linkedCount = pages.filter((p) => p.vendorId === v.id).length;
                  return (
                    <tr key={v.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900">{v.name}</div>
                        {v.websiteUrl && (
                          <a
                            href={v.websiteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-mono text-slate-500 hover:text-blue-700 mt-0.5"
                          >
                            {v.websiteUrl.replace(/^https?:\/\//, '')}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {v.defaultStripTerms?.length ? v.defaultStripTerms.join(' · ') : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {linkedCount}
                      </td>
                      <td className="py-3 px-6 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEdit(v)}
                            className="text-slate-500 hover:text-slate-900"
                            aria-label="Edit vendor"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(v)}
                            className="text-slate-400 hover:text-red-600"
                            aria-label="Delete vendor"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
