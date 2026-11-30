import type { CollectionProductItem, PricingMode, SpecRow, WpMediaAsset } from '../types';

export type PageDesignTheme = 'site_match' | 'showroom_light' | 'minimal_editorial' | 'dark_header';
export type PhotoFrameMode = 'contain' | 'cover';
export type SpecSheetDisplayMode = 'popup_specs' | 'hover' | 'gallery_below' | 'below' | 'hidden';

export interface SiteStyleTokens {
  siteName?: string;
  accentColor?: string;
  headingColor?: string;
  bodyColor?: string;
  surfaceColor?: string;
  hasTransparentHeader?: boolean;
  usesAstra?: boolean;
  usesElementor?: boolean;
  recommendedTemplate?: string;
  summary?: string;
}

/**
 * Decodes common HTML entities (including double-encoded &amp;amp;) so WordPress site names
 * like "Cabella Cabinets Stone &amp; Flooring" NEVER render with literal "&AMP;".
 */
export function decodeHtmlEntities(text: string): string {
  let out = String(text || '');
  for (let pass = 0; pass < 3; pass++) {
    const next = out
      .replace(/&amp;/gi, '&')
      .replace(/&#0*38;/g, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#0*34;/g, '"')
      .replace(/&#0*39;/g, "'")
      .replace(/&apos;/gi, "'")
      .replace(/&#8217;/g, "'")
      .replace(/&#8216;/g, "'")
      .replace(/&#8220;/g, '"')
      .replace(/&#8221;/g, '"')
      .replace(/&#8211;/g, '–')
      .replace(/&#8212;/g, '—')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>');
    if (next === out) break;
    out = next;
  }
  return out;
}

function escapeHtml(text: string): string {
  return decodeHtmlEntities(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function slugify(input: string): string {
  return decodeHtmlEntities(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function buildBrandLogoBlock(logoUrl?: string, logoWpMediaId?: number, brandName?: string): string {
  const cleanUrl = (logoUrl || '').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl) || /[<>"']/.test(cleanUrl)) return '';
  const idAttr = logoWpMediaId && logoWpMediaId > 0 ? `"id":${logoWpMediaId},` : '';
  const imgClass = logoWpMediaId && logoWpMediaId > 0 ? ` class="wp-image-${logoWpMediaId}"` : '';
  return `<!-- wp:image {${idAttr}"sizeSlug":"medium","linkDestination":"none","align":"center","className":"mp-brand-logo"} -->
<figure class="wp-block-image aligncenter size-medium mp-brand-logo"><img src="${escapeHtml(
    cleanUrl
  )}" alt="${escapeHtml(brandName || 'Brand Logo')}"${imgClass}/></figure>
<!-- /wp:image -->`;
}

/**
 * Generates a single lightweight scoped CSS block placed at the top of the page.
 * ALL visible page elements below remain 100% pure canonical WordPress 6.x native blocks
 * (wp:group, wp:columns, wp:column, wp:image, wp:heading, wp:paragraph, wp:list, wp:button)
 * so every image can be clicked, replaced, cropped, or moved cleanly inside the WordPress Editor
 * without ANY "Attempt Block Recovery" errors!
 */
function buildShowroomScopedCss(opts: {
  accentColor: string;
  headingColor: string;
  bodyColor: string;
  surfaceColor: string;
  theme: PageDesignTheme;
  photoFit: PhotoFrameMode;
  columnsPerRow?: 2 | 3;
  fixTransparentHeader: boolean;
  hasHoverSpecs: boolean;
  hasPopupSpecs?: boolean;
}): string {
  const isDark = opts.theme === 'dark_header';
  const isSiteMatch = opts.theme === 'site_match';
  const isMinimal = opts.theme === 'minimal_editorial';

  const heroBg = isDark
    ? '#111827'
    : isSiteMatch || isMinimal
      ? 'transparent'
      : '#f8f7f4';
  const heroBorder = isDark || isSiteMatch || isMinimal ? 'none' : '1px solid #e7e5e4';
  const heroTitleColor = isDark
    ? '#ffffff'
    : isSiteMatch
      ? opts.accentColor
      : opts.headingColor;
  const heroEyebrowColor = isDark ? '#94a3b8' : '#64748b';
  const heroIntroColor = isDark ? '#cbd5e1' : opts.bodyColor;
  const cardBg = isMinimal || isSiteMatch ? 'transparent' : '#ffffff';
  const cardBorder = isMinimal || isSiteMatch ? 'none' : '1px solid #e5e7eb';
  const cardShadow = isMinimal || isSiteMatch ? 'none' : '0 1px 3px rgba(15,23,42,0.04)';
  const ctaBg = isDark ? '#111827' : '#f8f7f4';
  const ctaTitleColor = isDark ? '#ffffff' : opts.headingColor;

  const headerFixCss = opts.fixTransparentHeader
    ? `
.ast-theme-transparent-header #masthead,
.ast-theme-transparent-header .site-header,
body.ast-theme-transparent-header header#masthead {
  position: relative !important;
  z-index: 99 !important;
  background-color: #ffffff !important;
  border-bottom: 1px solid #e5e7eb !important;
}
.ast-theme-transparent-header #masthead .main-header-bar,
.ast-theme-transparent-header #masthead .ast-primary-header-bar,
.ast-theme-transparent-header #masthead .ast-below-header-bar,
.ast-theme-transparent-header #masthead .ast-above-header-bar {
  background-color: #ffffff !important;
}
.entry-header,
.ast-single-post-order .entry-header {
  display: none !important;
}
`
    : `
.entry-header,
.ast-single-post-order .entry-header {
  display: none !important;
}
`;

  const cols = opts.columnsPerRow === 2 ? 2 : 3;
  const hoverCss = opts.hasHoverSpecs
    ? `
.mp-page-wrap .mp-photo-swap {
  position: relative !important;
  display: block !important;
  width: 100% !important;
  aspect-ratio: 4 / 3 !important;
  max-height: 280px !important;
  overflow: hidden !important;
  border-radius: 10px !important;
  background-color: #ffffff !important;
  border: 1px solid #f1f5f9 !important;
  cursor: pointer !important;
  margin: 0 0 14px !important;
  padding: 0 !important;
}
.mp-page-wrap .mp-photo-swap > * {
  margin: 0 !important;
  margin-block-start: 0 !important;
  margin-block-end: 0 !important;
}
.mp-page-wrap .mp-photo-swap .mp-photo-primary,
.mp-page-wrap .mp-photo-swap .mp-photo-specs {
  margin: 0 !important;
  margin-block-start: 0 !important;
  padding: 0 !important;
  position: absolute !important;
  top: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  left: 0 !important;
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
}
.mp-page-wrap .mp-photo-swap .mp-photo-primary {
  z-index: 1 !important;
  opacity: 1 !important;
  transition: opacity 0.25s ease !important;
}
.mp-page-wrap .mp-photo-swap .mp-photo-primary img {
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  object-fit: ${opts.photoFit} !important;
  display: block !important;
  margin: 0 auto !important;
}
.mp-page-wrap .mp-photo-swap .mp-photo-specs {
  opacity: 0 !important;
  visibility: hidden !important;
  background-color: #ffffff !important;
  transition: opacity 0.25s ease, visibility 0.25s ease !important;
  z-index: 2 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 6px !important;
  box-sizing: border-box !important;
  pointer-events: none !important;
}
.mp-page-wrap .mp-photo-swap .mp-photo-specs img {
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  object-fit: contain !important;
  display: block !important;
  margin: 0 auto !important;
}
.mp-page-wrap .mp-photo-swap:hover .mp-photo-primary,
.mp-page-wrap .mp-photo-swap:focus-within .mp-photo-primary {
  opacity: 0 !important;
}
.mp-page-wrap .mp-photo-swap:hover .mp-photo-specs,
.mp-page-wrap .mp-photo-swap:focus-within .mp-photo-specs,
.mp-page-wrap .mp-photo-swap.is-showing-specs .mp-photo-specs {
  opacity: 1 !important;
  visibility: visible !important;
}
.mp-page-wrap .mp-photo-swap::after {
  content: 'Hover for Specs';
  position: absolute !important;
  right: 10px !important;
  bottom: 10px !important;
  z-index: 3 !important;
  background: rgba(15, 23, 42, 0.78) !important;
  color: #ffffff !important;
  font-size: 11px !important;
  font-weight: 600 !important;
  letter-spacing: 0.04em !important;
  padding: 4px 10px !important;
  border-radius: 999px !important;
  pointer-events: none !important;
  transition: opacity 0.2s ease !important;
}
.mp-page-wrap .mp-photo-swap:hover::after,
.mp-page-wrap .mp-photo-swap:focus-within::after,
.mp-page-wrap .mp-photo-swap.is-showing-specs::after {
  opacity: 0 !important;
}
.editor-styles-wrapper .mp-page-wrap .mp-photo-swap,
.block-editor-block-list__layout .mp-page-wrap .mp-photo-swap {
  aspect-ratio: auto !important;
  max-height: none !important;
  overflow: visible !important;
  padding: 8px !important;
}
.editor-styles-wrapper .mp-page-wrap .mp-photo-swap .mp-photo-primary,
.editor-styles-wrapper .mp-page-wrap .mp-photo-swap .mp-photo-specs,
.block-editor-block-list__layout .mp-page-wrap .mp-photo-swap .mp-photo-primary,
.block-editor-block-list__layout .mp-page-wrap .mp-photo-swap .mp-photo-specs {
  position: relative !important;
  inset: auto !important;
  height: auto !important;
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: auto !important;
  margin-bottom: 8px !important;
}
.editor-styles-wrapper .mp-page-wrap .mp-photo-swap::after,
.block-editor-block-list__layout .mp-page-wrap .mp-photo-swap::after {
  display: none !important;
}
`
    : '';

  const popupCss = opts.hasPopupSpecs
    ? `
.mp-va { position: fixed !important; top: 50% !important; left: 0 !important; width: 0 !important; height: 0 !important; overflow: hidden !important; pointer-events: none !important; opacity: 0 !important; }
.mp-page-wrap .mp-photo-popup-trigger { position: relative !important; cursor: pointer !important; transition: transform 0.22s ease, box-shadow 0.22s ease !important; }
.mp-page-wrap .mp-photo-popup-trigger a { display: block !important; width: 100% !important; height: 100% !important; text-decoration: none !important; }
.mp-page-wrap .mp-photo-popup-trigger:hover { transform: translateY(-2px) !important; box-shadow: 0 8px 20px rgba(15, 23, 42, 0.08) !important; }
.mp-page-wrap .mp-photo-popup-trigger::after { content: 'Click for Specs'; position: absolute !important; right: 10px !important; bottom: 10px !important; background: rgba(15, 23, 42, 0.8) !important; color: #ffffff !important; font-size: 11px !important; font-weight: 600 !important; letter-spacing: 0.03em !important; padding: 4px 10px !important; border-radius: 999px !important; opacity: 0 !important; transition: opacity 0.2s ease !important; pointer-events: none !important; }
.mp-page-wrap .mp-photo-popup-trigger:hover::after { opacity: 1 !important; }
.mp-page-wrap .mp-title a { color: inherit !important; text-decoration: none !important; }
.mp-page-wrap .mp-title a:hover { color: ${opts.accentColor} !important; }
.mp-page-wrap .mp-card-specs-link { margin: auto 0 0 !important; padding-top: 8px !important; font-size: 0.85rem !important; font-weight: 600 !important; }
.mp-page-wrap .mp-card-specs-link a { color: ${opts.accentColor} !important; text-decoration: none !important; display: inline-flex !important; align-items: center !important; gap: 4px !important; }
.mp-page-wrap .mp-card-specs-link a:hover { text-decoration: underline !important; }
.mp-modal { position: fixed !important; inset: 0 !important; z-index: 999999 !important; display: none !important; align-items: center !important; justify-content: center !important; padding: 24px !important; box-sizing: border-box !important; }
.mp-modal:target, .mp-modal:has(.mp-va:target) { display: flex !important; }
.mp-modal-backdrop { position: fixed !important; inset: 0 !important; background: rgba(15, 23, 42, 0.72) !important; backdrop-filter: blur(3px) !important; z-index: 1 !important; cursor: pointer !important; display: block !important; }
.mp-modal-dialog { position: relative !important; z-index: 2 !important; background: #ffffff !important; color: #1e293b !important; border-radius: 14px !important; max-width: 980px !important; width: 100% !important; max-height: 90vh !important; overflow-y: auto !important; box-shadow: 0 25px 60px rgba(15, 23, 42, 0.35) !important; padding: 32px !important; display: grid !important; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr) !important; gap: 32px !important; align-items: start !important; box-sizing: border-box !important; }
.mp-modal-close { position: absolute !important; top: 14px !important; right: 16px !important; width: 34px !important; height: 34px !important; border-radius: 999px !important; background: #f1f5f9 !important; color: #0f172a !important; font-size: 22px !important; line-height: 32px !important; text-align: center !important; text-decoration: none !important; font-weight: 500 !important; z-index: 5 !important; transition: background 0.15s ease !important; }
.mp-modal-close:hover { background: #e2e8f0 !important; color: #0f172a !important; }
.mp-modal-gallery { display: flex !important; flex-direction: column !important; gap: 12px !important; min-width: 0 !important; }
.mp-modal-main { width: 100% !important; aspect-ratio: 4 / 3 !important; background: #f8fafc !important; border: 1px solid #e2e8f0 !important; border-radius: 10px !important; overflow: hidden !important; display: flex !important; align-items: center !important; justify-content: center !important; }
.mp-slide { display: none !important; width: 100% !important; height: 100% !important; }
.mp-slide-1 { display: block !important; }
.mp-slide a { display: flex !important; width: 100% !important; height: 100% !important; align-items: center !important; justify-content: center !important; }
.mp-slide img { width: 100% !important; height: 100% !important; max-height: 100% !important; object-fit: contain !important; display: block !important; background: #ffffff !important; }
.mp-modal:has(.mp-va-2:target) .mp-slide-1, .mp-modal:has(.mp-va-3:target) .mp-slide-1, .mp-modal:has(.mp-va-4:target) .mp-slide-1, .mp-modal:has(.mp-va-5:target) .mp-slide-1, .mp-modal:has(.mp-va-6:target) .mp-slide-1, .mp-modal:has(.mp-va-7:target) .mp-slide-1, .mp-modal:has(.mp-va-8:target) .mp-slide-1 { display: none !important; }
.mp-modal:has(.mp-va-2:target) .mp-slide-2 { display: block !important; }
.mp-modal:has(.mp-va-3:target) .mp-slide-3 { display: block !important; }
.mp-modal:has(.mp-va-4:target) .mp-slide-4 { display: block !important; }
.mp-modal:has(.mp-va-5:target) .mp-slide-5 { display: block !important; }
.mp-modal:has(.mp-va-6:target) .mp-slide-6 { display: block !important; }
.mp-modal:has(.mp-va-7:target) .mp-slide-7 { display: block !important; }
.mp-modal:has(.mp-va-8:target) .mp-slide-8 { display: block !important; }
.mp-modal-thumbs { display: flex !important; flex-wrap: wrap !important; justify-content: center !important; gap: 8px !important; }
.mp-mthumb { width: 64px !important; height: 52px !important; border-radius: 6px !important; overflow: hidden !important; border: 2px solid #e2e8f0 !important; background: #ffffff !important; display: block !important; padding: 2px !important; box-sizing: border-box !important; transition: border-color 0.15s ease !important; }
.mp-mthumb:hover { border-color: #94a3b8 !important; }
.mp-mthumb img { width: 100% !important; height: 100% !important; object-fit: cover !important; border-radius: 3px !important; display: block !important; }
.mp-mthumb-1 { border-color: ${opts.accentColor} !important; }
.mp-modal:has(.mp-va-2:target) .mp-mthumb-1, .mp-modal:has(.mp-va-3:target) .mp-mthumb-1, .mp-modal:has(.mp-va-4:target) .mp-mthumb-1, .mp-modal:has(.mp-va-5:target) .mp-mthumb-1, .mp-modal:has(.mp-va-6:target) .mp-mthumb-1, .mp-modal:has(.mp-va-7:target) .mp-mthumb-1, .mp-modal:has(.mp-va-8:target) .mp-mthumb-1 { border-color: #e2e8f0 !important; }
.mp-modal:has(.mp-va-2:target) .mp-mthumb-2, .mp-modal:has(.mp-va-3:target) .mp-mthumb-3, .mp-modal:has(.mp-va-4:target) .mp-mthumb-4, .mp-modal:has(.mp-va-5:target) .mp-mthumb-5, .mp-modal:has(.mp-va-6:target) .mp-mthumb-6, .mp-modal:has(.mp-va-7:target) .mp-mthumb-7, .mp-modal:has(.mp-va-8:target) .mp-mthumb-8 { border-color: ${opts.accentColor} !important; }
.mp-modal-info { display: flex !important; flex-direction: column !important; gap: 12px !important; min-width: 0 !important; padding-right: 20px !important; }
.mp-modal-title { font-size: 1.55rem !important; font-weight: 700 !important; color: ${opts.headingColor} !important; line-height: 1.25 !important; margin: 0 !important; }
.mp-modal-sku { font-size: 0.8rem !important; font-weight: 600 !important; color: #64748b !important; letter-spacing: 0.06em !important; text-transform: uppercase !important; margin: -4px 0 4px !important; }
.mp-modal-heading { font-size: 1.05rem !important; font-weight: 700 !important; color: ${opts.headingColor} !important; margin: 4px 0 0 !important; padding-top: 10px !important; border-top: 1px solid #e2e8f0 !important; }
.mp-modal-desc { font-size: 0.92rem !important; line-height: 1.65 !important; color: ${opts.bodyColor} !important; margin: 0 !important; }
.mp-modal-list { font-size: 0.88rem !important; line-height: 1.6 !important; color: ${opts.bodyColor} !important; padding-left: 1.25em !important; margin: 0 !important; }
.mp-modal-list li { margin-bottom: 5px !important; }
.mp-modal-price { font-size: 1.15rem !important; font-weight: 700 !important; color: ${opts.headingColor} !important; margin: 4px 0 0 !important; }
.mp-modal-actions { display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 12px !important; margin-top: 10px !important; padding-top: 12px !important; border-top: 1px solid #e2e8f0 !important; }
.mp-modal-cta { display: inline-flex !important; align-items: center !important; justify-content: center !important; padding: 11px 24px !important; border-radius: 999px !important; background: ${opts.accentColor} !important; color: #ffffff !important; font-size: 0.9rem !important; font-weight: 600 !important; text-decoration: none !important; }
.mp-modal-cta:hover { opacity: 0.9 !important; color: #ffffff !important; }
.mp-modal-zoom-hint { font-size: 11px !important; color: #64748b !important; text-align: center !important; margin: 0 !important; }
@media (max-width: 768px) { .mp-modal { padding: 12px !important; } .mp-modal-dialog { grid-template-columns: 1fr !important; padding: 20px !important; gap: 20px !important; max-height: 92vh !important; } .mp-modal-info { padding-right: 0 !important; } }
.editor-styles-wrapper .mp-modal, .block-editor-block-list__layout .mp-modal { display: none !important; }
`
    : '';

  const rawCss = `${headerFixCss}
.mp-page-wrap { max-width: 1160px !important; width: 100% !important; margin-left: auto !important; margin-right: auto !important; padding: 32px 24px 64px !important; box-sizing: border-box !important; }
.mp-page-wrap * { box-sizing: border-box !important; }
.mp-page-wrap > * { max-width: 100% !important; }
.mp-brand-logo img { max-width: 170px !important; height: auto !important; margin: 0 auto 12px !important; display: block !important; }
.mp-page-wrap .mp-hero {
  background: ${heroBg} !important;
  border: ${heroBorder} !important;
  border-radius: 14px !important;
  padding: ${isSiteMatch || isMinimal ? '16px 16px 32px' : '44px 32px'} !important;
  margin: 0 auto 36px !important;
  max-width: 900px !important;
  text-align: center !important;
}
.mp-page-wrap .mp-eyebrow {
  color: ${heroEyebrowColor} !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  letter-spacing: 0.14em !important;
  text-transform: uppercase !important;
  margin: 0 0 10px !important;
}
.mp-page-wrap .mp-hero-title {
  color: ${heroTitleColor} !important;
  font-size: clamp(1.85rem, 3.1vw, 2.5rem) !important;
  font-weight: 700 !important;
  line-height: 1.18 !important;
  margin: 0 0 16px !important;
}
.mp-page-wrap .mp-hero-intro {
  color: ${heroIntroColor} !important;
  font-size: 1rem !important;
  line-height: 1.7 !important;
  max-width: 760px !important;
  margin: 0 auto 12px !important;
}
.mp-page-wrap .mp-grid-row {
  display: grid !important;
  grid-template-columns: repeat(${cols}, minmax(0, 1fr)) !important;
  gap: 24px !important;
  margin: 0 0 24px !important;
  padding: 0 !important;
  align-items: stretch !important;
  width: 100% !important;
}
@media (max-width: 960px) {
  .mp-page-wrap .mp-grid-row {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
}
@media (max-width: 640px) {
  .mp-page-wrap .mp-grid-row {
    grid-template-columns: 1fr !important;
  }
}
.mp-page-wrap .mp-grid-row > .wp-block-column {
  flex-basis: auto !important;
  width: auto !important;
  min-width: 0 !important;
  margin: 0 !important;
}
.mp-page-wrap .mp-card {
  background: ${cardBg} !important;
  border: ${cardBorder} !important;
  border-radius: ${isSiteMatch ? '0' : '12px'} !important;
  padding: ${isSiteMatch ? '4px 6px 16px' : isMinimal ? '8px' : '20px'} !important;
  box-shadow: ${cardShadow} !important;
  display: flex !important;
  flex-direction: column !important;
  ${isSiteMatch ? 'align-items: center !important; text-align: center !important;' : ''}
}
.mp-page-wrap .mp-card > * {
  margin-block-start: 0 !important;
}
.mp-page-wrap .mp-photo-single {
  margin: 0 0 ${isSiteMatch ? '20px' : '14px'} !important;
  width: 100% !important;
  aspect-ratio: ${isSiteMatch ? '4 / 5' : '4 / 3'} !important;
  max-height: ${isSiteMatch ? '380px' : '280px'} !important;
  overflow: hidden !important;
  border-radius: ${isSiteMatch ? '0' : '10px'} !important;
  background-color: ${isSiteMatch ? '#f7f5f2' : '#ffffff'} !important;
  border: ${isSiteMatch ? 'none' : '1px solid #f1f5f9'} !important;
}
.mp-page-wrap .mp-photo-single img {
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  object-fit: ${opts.photoFit} !important;
  display: block !important;
  margin: 0 auto !important;
}
.mp-page-wrap .mp-thumb-strip {
  display: grid !important;
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  gap: 8px !important;
  margin: -4px 0 14px !important;
  padding: 0 !important;
  width: 100% !important;
}
.mp-page-wrap .mp-thumb-strip.mp-thumb-strip-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
}
.mp-page-wrap .mp-thumb-strip.mp-thumb-strip-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
}
.mp-page-wrap .mp-thumb-strip.mp-thumb-strip-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
}
.mp-page-wrap .mp-thumb-strip > * {
  margin: 0 !important;
  margin-block-start: 0 !important;
  margin-block-end: 0 !important;
}
.mp-page-wrap .mp-thumb-item {
  margin: 0 !important;
  width: 100% !important;
  aspect-ratio: 4 / 3 !important;
  overflow: hidden !important;
  border-radius: 6px !important;
  border: 1px solid #e2e8f0 !important;
  background-color: #ffffff !important;
  transition: border-color 0.2s ease, transform 0.2s ease !important;
}
.mp-page-wrap .mp-thumb-item:hover {
  border-color: ${opts.accentColor} !important;
  transform: translateY(-1px) !important;
}
.mp-page-wrap .mp-thumb-item a {
  display: block !important;
  width: 100% !important;
  height: 100% !important;
}
.mp-page-wrap .mp-thumb-item img {
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  object-fit: ${opts.photoFit} !important;
  display: block !important;
}
${hoverCss}
${popupCss}
.mp-page-wrap .mp-model {
  display: inline-block !important;
  align-self: ${isSiteMatch ? 'center' : 'flex-start'} !important;
  background: ${isSiteMatch ? '#f0ebe5' : '#f1f5f9'} !important;
  color: ${isSiteMatch ? '#7a7a7a' : '#475569'} !important;
  font-size: ${isSiteMatch ? '10px' : '11px'} !important;
  font-weight: ${isSiteMatch ? '500' : '600'} !important;
  letter-spacing: ${isSiteMatch ? '1.2px' : '0.08em'} !important;
  text-transform: uppercase !important;
  padding: ${isSiteMatch ? '5px 14px' : '4px 10px'} !important;
  border-radius: 999px !important;
  margin: ${isSiteMatch ? '4px auto 12px' : '10px 0 10px'} !important;
}
.mp-page-wrap .mp-title {
  color: ${isSiteMatch ? '#1a1a1a' : opts.headingColor} !important;
  font-family: ${isSiteMatch ? "'Georgia', 'Times New Roman', serif" : 'inherit'} !important;
  font-size: ${isSiteMatch ? '1.35rem' : '1.08rem'} !important;
  font-weight: ${isSiteMatch ? '400' : '600'} !important;
  line-height: 1.3 !important;
  margin: 0 0 10px !important;
  text-align: ${isSiteMatch ? 'center' : 'left'} !important;
}
.mp-page-wrap .mp-desc {
  color: ${isSiteMatch ? '#888888' : opts.bodyColor} !important;
  font-size: ${isSiteMatch ? '0.84rem' : '0.9rem'} !important;
  line-height: 1.6 !important;
  margin: 0 0 12px !important;
  text-align: ${isSiteMatch ? 'center' : 'left'} !important;
}
.mp-page-wrap .mp-specs-list {
  color: ${opts.bodyColor} !important;
  font-size: 0.84rem !important;
  line-height: 1.55 !important;
  padding-left: 1.2em !important;
  margin: 0 0 14px !important;
}
.mp-page-wrap .mp-specs-list li { margin-bottom: 4px !important; }
.mp-page-wrap .mp-specs-below-box {
  background: #f8fafc !important;
  border: 1px solid #e2e8f0 !important;
  border-radius: 8px !important;
  padding: 10px !important;
  margin: 8px 0 12px !important;
}
.mp-page-wrap .mp-specs-below-label {
  color: #64748b !important;
  font-size: 11px !important;
  font-weight: 600 !important;
  letter-spacing: 0.08em !important;
  text-transform: uppercase !important;
  margin: 0 0 8px !important;
}
.mp-page-wrap .mp-specs-below-img { margin: 0 !important; }
.mp-page-wrap .mp-specs-below-img img { width: 100% !important; height: auto !important; object-fit: contain !important; border-radius: 6px !important; display: block !important; }
.mp-page-wrap .mp-price {
  color: ${opts.headingColor} !important;
  font-size: 1.05rem !important;
  font-weight: 700 !important;
  margin: auto 0 6px !important;
}
.mp-page-wrap .mp-quote-link {
  margin: auto 0 0 !important;
  padding-top: 10px !important;
  font-size: 0.875rem !important;
  font-weight: 600 !important;
}
.mp-page-wrap .mp-quote-link a {
  color: ${opts.accentColor} !important;
  text-decoration: none !important;
}
.mp-page-wrap .mp-quote-link a:hover { text-decoration: underline !important; }
.mp-page-wrap .mp-cta-box {
  background: ${ctaBg} !important;
  border: ${isDark ? 'none' : '1px solid #e7e5e4'} !important;
  border-radius: 14px !important;
  padding: 44px 32px !important;
  margin: 24px auto 0 !important;
  max-width: 820px !important;
  text-align: center !important;
}
.mp-page-wrap .mp-cta-heading {
  color: ${ctaTitleColor} !important;
  font-size: 1.5rem !important;
  font-weight: 600 !important;
  margin: 0 0 20px !important;
}
.mp-page-wrap .mp-cta-btn .wp-block-button__link {
  background-color: ${opts.accentColor} !important;
  color: #ffffff !important;
  border-radius: 999px !important;
  padding: 13px 32px !important;
  font-weight: 600 !important;
  text-decoration: none !important;
}
.mp-page-wrap .mp-cta-btn .wp-block-button__link:hover { opacity: 0.9 !important; }`;

  // Minify to a SINGLE unbroken line so WordPress wpautop can NEVER inject </p><p> inside <style>
  const minifiedCss = rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return `<!-- wp:html -->
<style>${minifiedCss}</style>
<!-- /wp:html -->`;
}

export interface GutenbergCompileInput {
  brandName: string;
  brandLogoUrl?: string;
  brandLogoWpMediaId?: number;
  showBrandLogo?: boolean;
  showPageHeader?: boolean;
  pageTheme?: PageDesignTheme;
  photoFit?: PhotoFrameMode;
  specSheetDisplay?: SpecSheetDisplayMode;
  siteStyle?: SiteStyleTokens | null;
  primaryColor: string;
  rebrandedTitle: string;
  heroHeadline: string;
  editorialIntro: string;
  highlights: string[];
  specifications: SpecRow[];
  ctaHeading: string;
  ctaButtonLabel: string;
  ctaButtonUrl: string;
  mediaAssets: WpMediaAsset[];
}

export interface CollectionGutenbergCompileInput {
  brandName: string;
  brandLogoUrl?: string;
  brandLogoWpMediaId?: number;
  showBrandLogo?: boolean;
  showPageHeader?: boolean;
  pageTheme?: PageDesignTheme;
  photoFit?: PhotoFrameMode;
  specSheetDisplay?: SpecSheetDisplayMode;
  siteStyle?: SiteStyleTokens | null;
  primaryColor: string;
  rebrandedTitle: string;
  heroHeadline: string;
  editorialIntro: string;
  items: CollectionProductItem[];
  pricingMode: PricingMode;
  keepModelNumbers: boolean;
  columnsPerRow?: 2 | 3;
  ctaHeading: string;
  ctaButtonLabel: string;
  ctaButtonUrl: string;
}

/**
 * Compiles a multi-product showroom collection into 100% canonical, error-free WordPress 6.x
 * native Gutenberg blocks (so every photo, title, bullet, and button can be clicked, replaced,
 * or moved freely inside WordPress!), with site-matched colors, Astra transparent-header fix,
 * and optional Hover-to-Reveal Spec Sheet images behind each product photo.
 */
export function compileCollectionGutenbergBlocks(input: CollectionGutenbergCompileInput): string {
  const theme: PageDesignTheme = input.pageTheme || 'site_match';
  const photoFit: PhotoFrameMode = input.photoFit === 'cover' ? 'cover' : 'contain';
  const specMode: SpecSheetDisplayMode = input.specSheetDisplay || 'popup_specs';
  const cols = input.columnsPerRow === 2 ? 2 : 3;

  const detectedAccent =
    input.siteStyle?.accentColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.accentColor)
      ? input.siteStyle.accentColor
      : '';
  const safeColor =
    theme === 'site_match' && detectedAccent
      ? detectedAccent
      : /^#[0-9A-Fa-f]{6}$/.test(input.primaryColor)
        ? input.primaryColor
        : detectedAccent || '#fd3f31';
  const headingColor =
    input.siteStyle?.headingColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.headingColor)
      ? input.siteStyle.headingColor
      : '#1e293b';
  const bodyColor =
    input.siteStyle?.bodyColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.bodyColor)
      ? input.siteStyle.bodyColor
      : '#334155';
  const surfaceColor =
    input.siteStyle?.surfaceColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.surfaceColor)
      ? input.siteStyle.surfaceColor
      : '#f8f7f4';

  const cleanBrandName = decodeHtmlEntities(input.brandName || 'Showroom Collection');
  const ctaUrl = input.ctaButtonUrl?.trim() || '/contact';
  const ctaLabel = decodeHtmlEntities(input.ctaButtonLabel?.trim() || 'Request a Showroom Quote');

  const activeItems = (input.items || []).filter((it) => it.included !== false);
  const hasAnyHoverSpecs =
    specMode === 'hover' &&
    activeItems.some((it) =>
      Boolean(it.showSecondaryImage && (it.secondaryWpSourceUrl || it.secondaryImageUrl))
    );
  const hasPopupSpecs = specMode === 'popup_specs' && activeItems.length > 0;

  const fixTransparentHeader = input.siteStyle?.hasTransparentHeader !== false;

  const styleBlock = buildShowroomScopedCss({
    accentColor: safeColor,
    headingColor,
    bodyColor,
    surfaceColor,
    theme,
    photoFit,
    columnsPerRow: cols,
    fixTransparentHeader,
    hasHoverSpecs: hasAnyHoverSpecs,
    hasPopupSpecs,
  });

  const innerBlocks: string[] = [];

  const introParagraphs = (input.editorialIntro || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // 1. Editable Showroom Intro Header (Pure native wp:group + wp:heading + wp:paragraph)
  if (input.showPageHeader !== false) {
    const headerParts: string[] = [];
    if (input.showBrandLogo === true && input.brandLogoUrl) {
      const logoPart = buildBrandLogoBlock(
        input.brandLogoUrl,
        input.brandLogoWpMediaId,
        cleanBrandName
      );
      if (logoPart) headerParts.push(logoPart);
    }

    headerParts.push(`<!-- wp:paragraph {"align":"center","className":"mp-eyebrow"} -->
<p class="has-text-align-center mp-eyebrow">${escapeHtml(cleanBrandName)}</p>
<!-- /wp:paragraph -->`);

    headerParts.push(`<!-- wp:heading {"textAlign":"center","level":1,"className":"mp-hero-title"} -->
<h1 class="wp-block-heading has-text-align-center mp-hero-title">${escapeHtml(
      input.heroHeadline || input.rebrandedTitle
    )}</h1>
<!-- /wp:heading -->`);

    for (const para of introParagraphs) {
      headerParts.push(`<!-- wp:paragraph {"align":"center","className":"mp-hero-intro"} -->
<p class="has-text-align-center mp-hero-intro">${escapeHtml(para)}</p>
<!-- /wp:paragraph -->`);
    }

    innerBlocks.push(`<!-- wp:group {"className":"mp-hero","layout":{"type":"constrained"}} -->
<div class="wp-block-group mp-hero">${headerParts.join('\n\n')}</div>
<!-- /wp:group -->`);
  } else if (input.showBrandLogo === true && input.brandLogoUrl) {
    const logoPart = buildBrandLogoBlock(
      input.brandLogoUrl,
      input.brandLogoWpMediaId,
      cleanBrandName
    );
    if (logoPart) innerBlocks.push(logoPart);
  }

  // 2. Native WordPress Multi-Column Product Grid (100% Clickable, Replaceable & Movable Blocks)
  const popupModalHtmlParts: string[] = [];

  for (let i = 0; i < activeItems.length; i += cols) {
    const rowItems = activeItems.slice(i, i + cols);
    const columnBlocks = rowItems.map((item, colOffset) => {
      const globalIdx = i + colOffset + 1;
      const modalId = `mp-m-${globalIdx}`;
      const cardParts: string[] = [];
      const imgUrl = item.wpSourceUrl || item.imageUrl || '';
      const normUrl = (u: string) => u.split('?')[0].trim().toLowerCase();
      const rawSecUrl =
        specMode !== 'hidden' && item.showSecondaryImage
          ? item.secondaryWpSourceUrl || item.secondaryImageUrl || ''
          : '';
      // Never stack an identical duplicate photo as a hover spec sheet
      const secImgUrl = rawSecUrl && normUrl(rawSecUrl) !== normUrl(imgUrl) ? rawSecUrl : '';

      // Collect ALL included extra gallery images (room scenes, close-ups, angles, spec sheets)
      type ResolvedExtra = { url: string; wpMediaId: number; alt: string };
      const allExtraPhotos: ResolvedExtra[] = [];
      const seenExtraUrls = new Set<string>(imgUrl ? [normUrl(imgUrl)] : []);
      const baseAlt = item.rebrandedName || item.modelNumber || input.rebrandedTitle;
      const itemTitle = item.rebrandedName || item.originalName || item.modelNumber || 'Featured Item';
      const cleanFeatures = (item.features || []).map((f) => f.trim()).filter(Boolean).slice(0, 12);

      if (specMode !== 'hidden' && Array.isArray(item.galleryImages) && item.galleryImages.length > 0) {
        item.galleryImages.forEach((g, gIdx) => {
          if (g.included === false) return;
          const u = g.wpSourceUrl || g.imageUrl || '';
          if (!u) return;
          const key = normUrl(u);
          if (seenExtraUrls.has(key)) return;
          seenExtraUrls.add(key);
          allExtraPhotos.push({
            url: u,
            wpMediaId: g.wpMediaId || 0,
            alt: g.caption ? `${baseAlt} — ${g.caption}` : `${baseAlt} View ${gIdx + 2}`,
          });
        });
      }
      if (secImgUrl && !seenExtraUrls.has(normUrl(secImgUrl))) {
        seenExtraUrls.add(normUrl(secImgUrl));
        allExtraPhotos.unshift({
          url: secImgUrl,
          wpMediaId: item.secondaryWpMediaId || 0,
          alt: `${baseAlt} Specifications`,
        });
      }

      const buildThumbStripBlock = (photos: ResolvedExtra[]): string => {
        if (photos.length === 0) return '';
        const colClass =
          photos.length === 1 || photos.length === 2
            ? 'mp-thumb-strip-2'
            : photos.length === 3
              ? 'mp-thumb-strip-3'
              : 'mp-thumb-strip-4';
        const thumbBlocks = photos
          .map((p) => {
            const gIdAttr = p.wpMediaId > 0 ? `"id":${p.wpMediaId},` : '';
            const gImgClass = p.wpMediaId > 0 ? ` class="wp-image-${p.wpMediaId}"` : '';
            return `<!-- wp:image {${gIdAttr}"sizeSlug":"large","linkDestination":"media","className":"mp-thumb-item"} -->
<figure class="wp-block-image size-large mp-thumb-item"><a href="${escapeHtml(p.url)}"><img src="${escapeHtml(
              p.url
            )}" alt="${escapeHtml(p.alt)}"${gImgClass}/></a></figure>
<!-- /wp:image -->`;
          })
          .join('\n\n');
        return `<!-- wp:group {"className":"mp-thumb-strip ${colClass}","layout":{"type":"default"}} -->
<div class="wp-block-group mp-thumb-strip ${colClass}">${thumbBlocks}</div>
<!-- /wp:group -->`;
      };

      // =========================================================================
      // MODE: CLICK PHOTO -> SPECS & MULTI-PHOTO POPUP (Uncluttered Showroom Grid)
      // =========================================================================
      if (specMode === 'popup_specs') {
        const modalPhotos: ResolvedExtra[] = [
          ...(imgUrl ? [{ url: imgUrl, wpMediaId: item.wpMediaId || 0, alt: baseAlt }] : []),
          ...allExtraPhotos,
        ].slice(0, 8);

        if (imgUrl) {
          const idAttr = item.wpMediaId > 0 ? `"id":${item.wpMediaId},` : '';
          const imgClass = item.wpMediaId > 0 ? ` class="wp-image-${item.wpMediaId}"` : '';
          cardParts.push(`<!-- wp:image {${idAttr}"sizeSlug":"large","linkDestination":"custom","className":"mp-photo-single mp-photo-popup-trigger"} -->
<figure class="wp-block-image size-large mp-photo-single mp-photo-popup-trigger"><a href="#${modalId}"><img src="${escapeHtml(
            imgUrl
          )}" alt="${escapeHtml(baseAlt)}"${imgClass}/></a></figure>
<!-- /wp:image -->`);
        }

        if (input.keepModelNumbers && item.modelNumber.trim()) {
          cardParts.push(`<!-- wp:paragraph {"className":"mp-model"} -->
<p class="mp-model">Model ${escapeHtml(item.modelNumber.trim())}</p>
<!-- /wp:paragraph -->`);
        }

        cardParts.push(`<!-- wp:heading {"level":3,"className":"mp-title"} -->
<h3 class="wp-block-heading mp-title"><a href="#${modalId}">${escapeHtml(itemTitle)}</a></h3>
<!-- /wp:heading -->`);

        if (input.pricingMode === 'keep' && item.price.trim()) {
          cardParts.push(`<!-- wp:paragraph {"className":"mp-price"} -->
<p class="mp-price">${escapeHtml(item.price.trim())}</p>
<!-- /wp:paragraph -->`);
        }

        const photoCountTag =
          modalPhotos.length > 1 ? `View Specs &amp; ${modalPhotos.length} Photos →` : 'View Specifications →';
        cardParts.push(`<!-- wp:paragraph {"className":"mp-card-specs-link"} -->
<p class="mp-card-specs-link"><a href="#${modalId}">${photoCountTag}</a></p>
<!-- /wp:paragraph -->`);

        // Build pure-CSS single-line modal HTML (zero JS, wpautop-safe!)
        const anchorsHtml = modalPhotos
          .map((_, pIdx) => `<span id="${modalId}-v${pIdx + 1}" class="mp-va mp-va-${pIdx + 1}"></span>`)
          .join('');
        const slidesHtml = modalPhotos
          .map(
            (p, pIdx) =>
              `<div class="mp-slide mp-slide-${pIdx + 1}"><a href="${escapeHtml(
                p.url
              )}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(
                p.alt
              )}"/></a></div>`
          )
          .join('');
        const thumbsHtml =
          modalPhotos.length > 1
            ? `<div class="mp-modal-thumbs">${modalPhotos
                .map(
                  (p, pIdx) =>
                    `<a href="#${modalId}-v${pIdx + 1}" class="mp-mthumb mp-mthumb-${pIdx + 1}"><img src="${escapeHtml(
                      p.url
                    )}" alt="${escapeHtml(p.alt)}"/></a>`
                )
                .join('')}</div>`
            : '';
        const skuHtml =
          input.keepModelNumbers && item.modelNumber.trim()
            ? `<div class="mp-modal-sku">SKU / Model: ${escapeHtml(item.modelNumber.trim())}</div>`
            : '';
        const descHtml = item.description.trim()
          ? `<div class="mp-modal-heading">Details</div><p class="mp-modal-desc">${escapeHtml(
              item.description.trim()
            )}</p>`
          : '';
        const featuresHtml =
          cleanFeatures.length > 0
            ? `<div class="mp-modal-heading">Features &amp; Specifications</div><ul class="mp-modal-list">${cleanFeatures
                .map((f) => `<li>${escapeHtml(f)}</li>`)
                .join('')}</ul>`
            : '';
        const priceHtml =
          input.pricingMode === 'keep' && item.price.trim()
            ? `<div class="mp-modal-price">${escapeHtml(item.price.trim())}</div>`
            : '';

        popupModalHtmlParts.push(
          `<div id="${modalId}" class="mp-modal">${anchorsHtml}<a href="#mp-close" class="mp-modal-backdrop" aria-label="Close specifications"></a><div class="mp-modal-dialog"><a href="#mp-close" class="mp-modal-close" aria-label="Close">&times;</a><div class="mp-modal-gallery"><div class="mp-modal-main">${slidesHtml}</div>${thumbsHtml}<p class="mp-modal-zoom-hint">Click main photo to open full size</p></div><div class="mp-modal-info"><h2 class="mp-modal-title">${escapeHtml(
            itemTitle
          )}</h2>${skuHtml}${descHtml}${featuresHtml}${priceHtml}<div class="mp-modal-actions"><a href="${escapeHtml(
            ctaUrl
          )}" class="mp-modal-cta">${escapeHtml(ctaLabel)}</a></div></div></div></div>`
        );

        return `<!-- wp:column {"className":"mp-card"} -->
<div class="wp-block-column mp-card">${cardParts.join('\n\n')}</div>
<!-- /wp:column -->`;
      }

      // =========================================================================
      // OTHER MODES: Hover Specs / Photos Under Photo / Below Card / Hidden
      // =========================================================================
      if (imgUrl) {
        const idAttr = item.wpMediaId > 0 ? `"id":${item.wpMediaId},` : '';
        const imgClass = item.wpMediaId > 0 ? ` class="wp-image-${item.wpMediaId}"` : '';

        if (specMode === 'hover' && secImgUrl) {
          const secIdAttr =
            item.secondaryWpMediaId && item.secondaryWpMediaId > 0
              ? `"id":${item.secondaryWpMediaId},`
              : '';
          const secImgClass =
            item.secondaryWpMediaId && item.secondaryWpMediaId > 0
              ? ` class="wp-image-${item.secondaryWpMediaId}"`
              : '';

          const primaryBlock = `<!-- wp:image {${idAttr}"sizeSlug":"large","linkDestination":"none","className":"mp-photo-primary"} -->
<figure class="wp-block-image size-large mp-photo-primary"><img src="${escapeHtml(
            imgUrl
          )}" alt="${escapeHtml(baseAlt)}"${imgClass}/></figure>
<!-- /wp:image -->`;

          const specsBlock = `<!-- wp:image {${secIdAttr}"sizeSlug":"large","linkDestination":"none","className":"mp-photo-specs"} -->
<figure class="wp-block-image size-large mp-photo-specs"><img src="${escapeHtml(
            secImgUrl
          )}" alt="${escapeHtml(`${baseAlt} Specifications`)}"${secImgClass}/></figure>
<!-- /wp:image -->`;

          cardParts.push(`<!-- wp:group {"className":"mp-photo-swap","layout":{"type":"default"}} -->
<div class="wp-block-group mp-photo-swap">${primaryBlock}

${specsBlock}</div>
<!-- /wp:group -->`);

          // If this product ALSO has additional 3rd/4th/5th+ gallery photos beyond the hover spec sheet, display them cleanly right below!
          const remainingAfterHover = allExtraPhotos.filter((p) => normUrl(p.url) !== normUrl(secImgUrl));
          if (remainingAfterHover.length > 0) {
            cardParts.push(buildThumbStripBlock(remainingAfterHover));
          }
        } else {
          cardParts.push(`<!-- wp:image {${idAttr}"sizeSlug":"large","linkDestination":"media","className":"mp-photo-single"} -->
<figure class="wp-block-image size-large mp-photo-single"><a href="${escapeHtml(imgUrl)}"><img src="${escapeHtml(
            imgUrl
          )}" alt="${escapeHtml(baseAlt)}"${imgClass}/></a></figure>
<!-- /wp:image -->`);

          // In "Photos Under Main Photo" mode, place ALL extra gallery photos right underneath the main image
          if (specMode === 'gallery_below' && allExtraPhotos.length > 0) {
            cardParts.push(buildThumbStripBlock(allExtraPhotos));
          }
        }
      }

      if (input.keepModelNumbers && item.modelNumber.trim()) {
        cardParts.push(`<!-- wp:paragraph {"className":"mp-model"} -->
<p class="mp-model">Model ${escapeHtml(item.modelNumber.trim())}</p>
<!-- /wp:paragraph -->`);
      }

      cardParts.push(`<!-- wp:heading {"level":3,"className":"mp-title"} -->
<h3 class="wp-block-heading mp-title">${escapeHtml(itemTitle)}</h3>
<!-- /wp:heading -->`);

      if (item.description.trim()) {
        cardParts.push(`<!-- wp:paragraph {"className":"mp-desc"} -->
<p class="mp-desc">${escapeHtml(item.description.trim())}</p>
<!-- /wp:paragraph -->`);
      }

      if (cleanFeatures.length > 0) {
        const listItems = cleanFeatures
          .map((f) => `<!-- wp:list-item -->\n<li>${escapeHtml(f)}</li>\n<!-- /wp:list-item -->`)
          .join('\n');
        cardParts.push(`<!-- wp:list {"className":"mp-specs-list"} -->
<ul class="wp-block-list mp-specs-list">${listItems}</ul>
<!-- /wp:list -->`);
      }

      // If user explicitly chose "Below Product Card" for extra photos / spec sheets
      if (specMode === 'below' && allExtraPhotos.length > 0) {
        const belowImgs = allExtraPhotos
          .map((p) => {
            const pIdAttr = p.wpMediaId > 0 ? `"id":${p.wpMediaId},` : '';
            const pImgClass = p.wpMediaId > 0 ? ` class="wp-image-${p.wpMediaId}"` : '';
            return `<!-- wp:image {${pIdAttr}"sizeSlug":"large","linkDestination":"media","className":"mp-specs-below-img"} -->
<figure class="wp-block-image size-large mp-specs-below-img"><a href="${escapeHtml(p.url)}"><img src="${escapeHtml(
              p.url
            )}" alt="${escapeHtml(p.alt)}"${pImgClass}/></a></figure>
<!-- /wp:image -->`;
          })
          .join('\n\n');
        cardParts.push(`<!-- wp:group {"className":"mp-specs-below-box","layout":{"type":"default"}} -->
<div class="wp-block-group mp-specs-below-box"><!-- wp:paragraph {"className":"mp-specs-below-label"} -->
<p class="mp-specs-below-label">${allExtraPhotos.length > 1 ? 'Additional Photos &amp; Specifications' : 'Specifications &amp; Dimensions'}</p>
<!-- /wp:paragraph -->

${belowImgs}</div>
<!-- /wp:group -->`);
      }

      if (input.pricingMode === 'keep' && item.price.trim()) {
        cardParts.push(`<!-- wp:paragraph {"className":"mp-price"} -->
<p class="mp-price">${escapeHtml(item.price.trim())}</p>
<!-- /wp:paragraph -->`);
      } else if (input.pricingMode === 'request_quote') {
        cardParts.push(`<!-- wp:paragraph {"className":"mp-quote-link"} -->
<p class="mp-quote-link"><a href="${escapeHtml(ctaUrl)}">Request Showroom Pricing →</a></p>
<!-- /wp:paragraph -->`);
      }

      return `<!-- wp:column {"className":"mp-card"} -->
<div class="wp-block-column mp-card">${cardParts.join('\n\n')}</div>
<!-- /wp:column -->`;
    });

    while (columnBlocks.length < cols) {
      columnBlocks.push(`<!-- wp:column -->
<div class="wp-block-column"></div>
<!-- /wp:column -->`);
    }

    innerBlocks.push(`<!-- wp:columns {"className":"mp-grid-row"} -->
<div class="wp-block-columns mp-grid-row">${columnBlocks.join('\n\n')}</div>
<!-- /wp:columns -->`);
  }

  // 3. Closing Showroom CTA Block (100% Native Editable WordPress Blocks)
  innerBlocks.push(`<!-- wp:group {"className":"mp-cta-box","layout":{"type":"constrained"}} -->
<div class="wp-block-group mp-cta-box"><!-- wp:heading {"textAlign":"center","level":3,"className":"mp-cta-heading"} -->
<h3 class="wp-block-heading has-text-align-center mp-cta-heading">${escapeHtml(
    input.ctaHeading || `Visit ${cleanBrandName} or Request a Quote`
  )}</h3>
<!-- /wp:heading -->

<!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons"><!-- wp:button {"className":"mp-cta-btn"} -->
<div class="wp-block-button mp-cta-btn"><a class="wp-block-button__link wp-element-button" href="${escapeHtml(
    ctaUrl
  )}">${escapeHtml(ctaLabel)}</a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></div>
<!-- /wp:group -->`);

  // 4. Pure-CSS Specs & Multi-Photo Popups (single unbroken HTML block so WordPress wpautop NEVER breaks them)
  if (popupModalHtmlParts.length > 0) {
    innerBlocks.push(`<!-- wp:html -->
<span id="mp-close" class="mp-va" aria-hidden="true"></span>${popupModalHtmlParts.join('')}
<!-- /wp:html -->`);
  }

  const wrappedPage = `${styleBlock}

<!-- wp:group {"className":"mp-page-wrap","layout":{"type":"constrained","contentSize":"1160px"}} -->
<div class="wp-block-group mp-page-wrap">${innerBlocks.join('\n\n')}</div>
<!-- /wp:group -->`;

  // NEVER truncate WordPress page markup (24-item collections exceed 60KB and slicing breaks <img> tags & closing </div>s).
  // Firestore storage safely clamps gutenbergMarkup inside firestoreService.ts.
  return wrappedPage;
}

/**
 * Compiles structured single-product rebranded data and uploaded WordPress Media URLs
 * into clean, native WordPress 6.x Gutenberg block markup editable in the Block Editor.
 */
export function compileGutenbergBlocks(input: GutenbergCompileInput): string {
  const theme: PageDesignTheme = input.pageTheme || 'site_match';
  const photoFit: PhotoFrameMode = input.photoFit === 'cover' ? 'cover' : 'contain';
  const detectedAccent =
    input.siteStyle?.accentColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.accentColor)
      ? input.siteStyle.accentColor
      : '';
  const safeColor =
    theme === 'site_match' && detectedAccent
      ? detectedAccent
      : /^#[0-9A-Fa-f]{6}$/.test(input.primaryColor)
        ? input.primaryColor
        : detectedAccent || '#fd3f31';
  const headingColor =
    input.siteStyle?.headingColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.headingColor)
      ? input.siteStyle.headingColor
      : '#1e293b';
  const bodyColor =
    input.siteStyle?.bodyColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.bodyColor)
      ? input.siteStyle.bodyColor
      : '#334155';
  const surfaceColor =
    input.siteStyle?.surfaceColor && /^#[0-9A-Fa-f]{6}$/.test(input.siteStyle.surfaceColor)
      ? input.siteStyle.surfaceColor
      : '#f8f7f4';

  const cleanBrandName = decodeHtmlEntities(input.brandName || 'Showroom Collection');
  const heroMedia = input.mediaAssets[0];
  const galleryMedia = input.mediaAssets.slice(1);
  const fixTransparentHeader = input.siteStyle?.hasTransparentHeader !== false;

  const styleBlock = buildShowroomScopedCss({
    accentColor: safeColor,
    headingColor,
    bodyColor,
    surfaceColor,
    theme,
    photoFit,
    fixTransparentHeader,
    hasHoverSpecs: false,
  });

  const blocks: string[] = [];

  if (input.showBrandLogo === true && input.brandLogoUrl) {
    const logoBlock = buildBrandLogoBlock(
      input.brandLogoUrl,
      input.brandLogoWpMediaId,
      cleanBrandName
    );
    if (logoBlock) blocks.push(logoBlock);
  }

  const introParagraphs = (input.editorialIntro || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const firstParagraph = introParagraphs[0] || '';
  const remainingParagraphs = introParagraphs.slice(1);

  const heroImageBlock = heroMedia
    ? `<!-- wp:image {"id":${heroMedia.wpMediaId},"sizeSlug":"large","linkDestination":"none","className":"mp-photo-single"} -->
<figure class="wp-block-image size-large mp-photo-single"><img src="${escapeHtml(
        heroMedia.wpSourceUrl
      )}" alt="${escapeHtml(heroMedia.altText || input.rebrandedTitle)}" class="wp-image-${
        heroMedia.wpMediaId
      }"/>${
        heroMedia.caption ? `<figcaption class="wp-element-caption">${escapeHtml(heroMedia.caption)}</figcaption>` : ''
      }</figure>
<!-- /wp:image -->`
    : `<!-- wp:paragraph -->
<p><em>Add product photography in the WordPress Media Library.</em></p>
<!-- /wp:paragraph -->`;

  const ctaUrl = input.ctaButtonUrl?.trim() || '/contact';
  const ctaLabel = decodeHtmlEntities(input.ctaButtonLabel?.trim() || 'Request a Showroom Quote');

  blocks.push(`<!-- wp:columns {"verticalAlignment":"center","className":"mp-grid-row"} -->
<div class="wp-block-columns are-vertically-aligned-center mp-grid-row"><!-- wp:column {"verticalAlignment":"center","width":"52%"} -->
<div class="wp-block-column is-vertically-aligned-center" style="flex-basis:52%">${heroImageBlock}</div>
<!-- /wp:column -->

<!-- wp:column {"verticalAlignment":"center","width":"48%"} -->
<div class="wp-block-column is-vertically-aligned-center" style="flex-basis:48%"><!-- wp:paragraph {"className":"mp-eyebrow"} -->
<p class="mp-eyebrow">${escapeHtml(cleanBrandName)}</p>
<!-- /wp:paragraph -->

<!-- wp:heading {"level":1,"className":"mp-hero-title"} -->
<h1 class="wp-block-heading mp-hero-title">${escapeHtml(
    input.heroHeadline || input.rebrandedTitle
  )}</h1>
<!-- /wp:heading -->

<!-- wp:paragraph {"className":"mp-desc"} -->
<p class="mp-desc">${escapeHtml(firstParagraph)}</p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button {"className":"mp-cta-btn"} -->
<div class="wp-block-button mp-cta-btn"><a class="wp-block-button__link wp-element-button" href="${escapeHtml(
    ctaUrl
  )}">${escapeHtml(ctaLabel)}</a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></div>
<!-- /wp:column --></div>
<!-- /wp:columns -->`);

  for (const para of remainingParagraphs) {
    blocks.push(`<!-- wp:paragraph {"className":"mp-desc"} -->
<p class="mp-desc">${escapeHtml(para)}</p>
<!-- /wp:paragraph -->`);
  }

  const cleanHighlights = (input.highlights || []).map((h) => h.trim()).filter(Boolean);
  if (cleanHighlights.length > 0) {
    const listItems = cleanHighlights
      .map((h) => `<!-- wp:list-item -->\n<li>${escapeHtml(h)}</li>\n<!-- /wp:list-item -->`)
      .join('\n');
    blocks.push(`<!-- wp:separator {"className":"is-style-wide"} -->
<hr class="wp-block-separator has-alpha-channel-opacity is-style-wide"/>
<!-- /wp:separator -->

<!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">Key Highlights</h3>
<!-- /wp:heading -->

<!-- wp:list {"className":"mp-specs-list"} -->
<ul class="wp-block-list mp-specs-list">${listItems}</ul>
<!-- /wp:list -->`);
  }

  if (galleryMedia.length > 0) {
    const galleryImgs = galleryMedia
      .map(
        (m) => `<!-- wp:image {"id":${m.wpMediaId},"sizeSlug":"large","linkDestination":"none"} -->
<figure class="wp-block-image size-large"><img src="${escapeHtml(m.wpSourceUrl)}" alt="${escapeHtml(
          m.altText || input.rebrandedTitle
        )}" class="wp-image-${m.wpMediaId}"/></figure>
<!-- /wp:image -->`
      )
      .join('\n');

    blocks.push(`<!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">Detail Gallery</h3>
<!-- /wp:heading -->

<!-- wp:gallery {"linkTo":"none"} -->
<figure class="wp-block-gallery has-nested-images columns-default is-cropped">${galleryImgs}</figure>
<!-- /wp:gallery -->`);
  }

  const cleanSpecs = (input.specifications || []).filter((s) => s.label.trim() && s.value.trim());
  if (cleanSpecs.length > 0) {
    const rowsHtml = cleanSpecs
      .map(
        (s) =>
          `<tr><td><strong>${escapeHtml(s.label)}</strong></td><td>${escapeHtml(s.value)}</td></tr>`
      )
      .join('');
    blocks.push(`<!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">Specifications</h3>
<!-- /wp:heading -->

<!-- wp:table {"className":"is-style-stripes"} -->
<figure class="wp-block-table is-style-stripes"><table><tbody>${rowsHtml}</tbody></table></figure>
<!-- /wp:table -->`);
  }

  blocks.push(`<!-- wp:group {"className":"mp-cta-box","layout":{"type":"constrained"}} -->
<div class="wp-block-group mp-cta-box"><!-- wp:heading {"textAlign":"center","level":3,"className":"mp-cta-heading"} -->
<h3 class="wp-block-heading has-text-align-center mp-cta-heading">${escapeHtml(
    input.ctaHeading || `Reserve through ${cleanBrandName}`
  )}</h3>
<!-- /wp:heading -->

<!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons"><!-- wp:button {"className":"mp-cta-btn"} -->
<div class="wp-block-button mp-cta-btn"><a class="wp-block-button__link wp-element-button" href="${escapeHtml(
    ctaUrl
  )}">${escapeHtml(ctaLabel)}</a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></div>
<!-- /wp:group -->`);

  return `${styleBlock}

<!-- wp:group {"className":"mp-page-wrap","layout":{"type":"constrained","contentSize":"1160px"}} -->
<div class="wp-block-group mp-page-wrap">${blocks.join('\n\n')}</div>
<!-- /wp:group -->`;
}
