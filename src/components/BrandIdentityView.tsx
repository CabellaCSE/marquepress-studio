import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Globe, Image as ImageIcon, Loader2, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { saveBrandProfile } from '../services/firestoreService';
import { VOICE_TONES, type BrandProfile, type VoiceTone, type WpConnection } from '../types';

interface BrandIdentityViewProps {
  uid: string;
  brandProfile: BrandProfile | null;
  wpConnection: WpConnection | null;
  sessionPassword: string;
  defaultBrandHint?: string;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function BrandIdentityView({
  uid,
  brandProfile,
  wpConnection,
  sessionPassword,
  defaultBrandHint,
  onNotify,
}: BrandIdentityViewProps) {
  const [brandName, setBrandName] = useState(
    brandProfile?.brandName || wpConnection?.siteName || defaultBrandHint || ''
  );
  const [tagline, setTagline] = useState(brandProfile?.tagline || '');
  const [voiceTone, setVoiceTone] = useState<VoiceTone>(
    brandProfile?.voiceTone || 'Luxury Editorial'
  );
  const [targetAudience, setTargetAudience] = useState(brandProfile?.targetAudience || '');
  const [valueProposition, setValueProposition] = useState(brandProfile?.valueProposition || '');
  const [primaryColor, setPrimaryColor] = useState(brandProfile?.primaryColor || '#1D4ED8');
  const [ctaLabel, setCtaLabel] = useState(brandProfile?.ctaLabel || 'Request a Showroom Quote');
  const [ctaUrl, setCtaUrl] = useState(brandProfile?.ctaUrl || '/contact');
  const [logoUrl, setLogoUrl] = useState(brandProfile?.logoUrl || '');
  const [logoWpMediaId, setLogoWpMediaId] = useState<number>(brandProfile?.logoWpMediaId || 0);
  const [forbiddenTerms, setForbiddenTerms] = useState<string[]>(
    brandProfile?.forbiddenTerms || []
  );
  const [termInput, setTermInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isFetchingLogo, setIsFetchingLogo] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const logoFileRef = useRef<HTMLInputElement | null>(null);

  const effectiveWpPassword = sessionPassword || wpConnection?.appPassword || '';
  const hasWpCredentials = Boolean(
    wpConnection?.siteUrl && wpConnection?.username && effectiveWpPassword
  );

  useEffect(() => {
    if (brandProfile) {
      setBrandName(brandProfile.brandName);
      setTagline(brandProfile.tagline);
      setVoiceTone(brandProfile.voiceTone);
      setTargetAudience(brandProfile.targetAudience);
      setValueProposition(brandProfile.valueProposition);
      setPrimaryColor(brandProfile.primaryColor);
      setCtaLabel(brandProfile.ctaLabel);
      setCtaUrl(brandProfile.ctaUrl);
      setLogoUrl(brandProfile.logoUrl || '');
      setLogoWpMediaId(brandProfile.logoWpMediaId || 0);
      setForbiddenTerms(brandProfile.forbiddenTerms || []);
    }
  }, [brandProfile]);

  const handlePullLogoFromWp = async () => {
    if (!wpConnection?.siteUrl) {
      onNotify('Connect your WordPress site under WP Permissions first.', 'error');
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
      setLogoUrl(data.logoUrl);
      setLogoWpMediaId(Number(data.logoWpMediaId || 0));
      if (!brandName && data.siteName) setBrandName(data.siteName);
      onNotify('Pulled your brand logo from WordPress. Click Save Brand Identity to keep it.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch logo from WordPress.', 'error');
    } finally {
      setIsFetchingLogo(false);
    }
  };

  const handleLogoFileUpload = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;

      if (!hasWpCredentials || !wpConnection) {
        onNotify(
          'Connect your WordPress site first so your logo uploads directly to your WordPress Media Library.',
          'error'
        );
        return;
      }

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
            filename: `${(brandName || 'company').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-logo.png`,
            altText: `${brandName || 'Company'} Logo`,
            caption: '',
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Logo upload to WordPress failed.');
        setLogoUrl(data.wpSourceUrl);
        setLogoWpMediaId(Number(data.wpMediaId || 0));
        onNotify('Uploaded your logo to WordPress Media Library. Click Save Brand Identity.', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Logo upload failed.', 'error');
      } finally {
        setIsUploadingLogo(false);
        if (logoFileRef.current) logoFileRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  const addTerm = () => {
    const cleaned = termInput.trim().slice(0, 120);
    if (!cleaned || forbiddenTerms.includes(cleaned) || forbiddenTerms.length >= 30) return;
    setForbiddenTerms((prev) => [...prev, cleaned]);
    setTermInput('');
  };

  const removeTerm = (term: string) => {
    setForbiddenTerms((prev) => prev.filter((t) => t !== term));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandName.trim()) {
      onNotify('Please enter your Brand Name.', 'error');
      return;
    }
    setIsSaving(true);
    try {
      await saveBrandProfile(
        uid,
        {
          brandName: brandName.trim(),
          tagline: tagline.trim(),
          voiceTone,
          targetAudience: targetAudience.trim(),
          valueProposition: valueProposition.trim(),
          primaryColor,
          ctaLabel: ctaLabel.trim() || 'Request a Quote',
          ctaUrl: ctaUrl.trim() || '#contact',
          logoUrl: logoUrl.trim(),
          logoWpMediaId,
          forbiddenTerms,
        },
        Boolean(brandProfile)
      );
      onNotify(`Brand Identity saved for ${brandName.trim()}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save brand profile.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-8">
      <div className="border-b border-slate-200 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Brand Identity &amp; Logo</h1>
        <p className="text-sm text-slate-600 mt-1 max-w-2xl">
          Set your company logo, brand name, voice, and showroom inquiry button. Every vendor page
          you clone will automatically strip vendor branding and publish with your logo and voice.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          {/* Company Logo Section */}
          <div className="pb-5 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">Your Company Logo</div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Placed cleanly at the top of the WordPress pages you build from vendor sites.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isFetchingLogo}
                  onClick={handlePullLogoFromWp}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {isFetchingLogo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Globe className="w-3.5 h-3.5" />
                  )}
                  Pull from WordPress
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
                  Upload Logo
                </button>
                <input
                  ref={logoFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleLogoFileUpload(e.target.files)}
                  className="hidden"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-40 h-16 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center p-2 shrink-0 overflow-hidden">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={`${brandName || 'Company'} logo`}
                    referrerPolicy="no-referrer"
                    className="max-h-12 max-w-full object-contain"
                  />
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <ImageIcon className="w-4 h-4" />
                    <span>No logo yet</span>
                  </div>
                )}
              </div>

              <div className="flex-1 w-full space-y-1">
                <label htmlFor="brand-logo-url" className="block text-xs font-medium text-slate-600">
                  Logo Image URL (WordPress Media URL)
                </label>
                <div className="flex gap-2">
                  <input
                    id="brand-logo-url"
                    type="url"
                    maxLength={500}
                    placeholder="https://cabellacollections.com/wp-content/uploads/..."
                    value={logoUrl}
                    onChange={(e) => {
                      setLogoUrl(e.target.value);
                      setLogoWpMediaId(0);
                    }}
                    className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogoUrl('');
                        setLogoWpMediaId(0);
                      }}
                      className="p-2 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                      aria-label="Clear logo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label htmlFor="brand-name" className="block text-xs font-medium text-slate-700">
                House Brand Name
              </label>
              <input
                id="brand-name"
                type="text"
                required
                maxLength={120}
                placeholder="e.g. Cabella Collections"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brand-tone" className="block text-xs font-medium text-slate-700">
                Editorial Voice &amp; Tone
              </label>
              <select
                id="brand-tone"
                value={voiceTone}
                onChange={(e) => setVoiceTone(e.target.value as VoiceTone)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                {VOICE_TONES.map((tone) => (
                  <option key={tone} value={tone}>
                    {tone}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="brand-tagline" className="block text-xs font-medium text-slate-700">
              Brand Tagline
            </label>
            <input
              id="brand-tagline"
              type="text"
              maxLength={200}
              placeholder="e.g. Cabinets, Stone, Flooring & Luxury Bath Fixtures"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="brand-audience" className="block text-xs font-medium text-slate-700">
              Target Customers
            </label>
            <input
              id="brand-audience"
              type="text"
              maxLength={300}
              placeholder="e.g. Homeowners, contractors, builders, and interior designers"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="brand-value" className="block text-xs font-medium text-slate-700">
              What Sets Your Business Apart
            </label>
            <textarea
              id="brand-value"
              rows={3}
              maxLength={600}
              placeholder="e.g. Curated showroom displays, expert product sourcing, contractor and homeowner pricing upon request."
              value={valueProposition}
              onChange={(e) => setValueProposition(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-2 border-t border-slate-200">
            <div className="space-y-1.5">
              <label htmlFor="brand-color" className="block text-xs font-medium text-slate-700">
                Button Accent Color
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="brand-color"
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="w-9 h-9 rounded border border-slate-300 cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  maxLength={7}
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cta-label" className="block text-xs font-medium text-slate-700">
                Default Page CTA Label
              </label>
              <input
                id="cta-label"
                type="text"
                maxLength={80}
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cta-url" className="block text-xs font-medium text-slate-700">
                Default CTA Link
              </label>
              <input
                id="cta-url"
                type="text"
                maxLength={300}
                placeholder="/contact or https://..."
                value={ctaUrl}
                onChange={(e) => setCtaUrl(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Global Forbidden Vendor Terms */}
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <label htmlFor="forbidden-term" className="block text-xs font-medium text-slate-700">
              Vendor Names &amp; Words to Always Scrub ({forbiddenTerms.length}/30)
            </label>
            <p className="text-xs text-slate-500">
              Add vendor names or wholesale terms that should never appear on your website.
            </p>
            <div className="flex gap-2">
              <input
                id="forbidden-term"
                type="text"
                maxLength={120}
                placeholder="e.g. Suneli, sfccenter, wholesale..."
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTerm();
                  }
                }}
                className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={addTerm}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>
            {forbiddenTerms.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {forbiddenTerms.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => removeTerm(term)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-red-50 hover:text-red-700 border border-slate-200 rounded-md transition-colors"
                  >
                    <span>{term}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              {brandProfile ? 'Brand profile saved' : 'Unsaved profile'}
            </span>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isSaving ? 'Saving...' : 'Save Brand Identity'}
            </button>
          </div>
        </form>

        {/* Right Column: Live WordPress Header Preview */}
        <aside className="lg:col-span-4 bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="text-xs font-medium text-slate-500">Live WordPress Page Header Preview</div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-center">
            {logoUrl && (
              <img
                src={logoUrl}
                alt={brandName || 'Brand Logo'}
                referrerPolicy="no-referrer"
                className="h-10 mx-auto object-contain"
              />
            )}
            <div className="text-xs tracking-wide text-slate-500 font-medium">
              {brandName || 'Your House Brand'}
            </div>
            <h3 className="text-lg font-semibold text-slate-900 leading-snug">
              Modern Smart &amp; One-Piece Toilets
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {tagline ||
                'Your logo, headline, and CTA appear automatically on every rebranded vendor page.'}
            </p>
            <div className="pt-2">
              <span
                className="inline-block px-4 py-2 text-xs font-medium text-white rounded-md"
                style={{
                  backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(primaryColor)
                    ? primaryColor
                    : '#1D4ED8',
                }}
              >
                {ctaLabel || 'Request a Quote'}
              </span>
            </div>
          </div>

          <div className="text-xs text-slate-600 space-y-1.5 pt-2 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Logo: {logoUrl ? 'Ready for WordPress' : 'Not set yet'}</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Voice: {voiceTone}</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Auto-scrubs {forbiddenTerms.length} vendor terms</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
