import type {
  ProductPage,
  ReplicaGridItem,
  ReplicaPageDocument,
  ReplicaSection,
  WpWooProduct,
} from '../types';
import { decodeHtmlEntities } from './gutenberg';

function esc(str: string): string {
  return decodeHtmlEntities(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeElementorId(): string {
  return Math.random().toString(16).slice(2, 9);
}

/**
 * Resolves the live list of items to render inside a WL: Product Grid - Luxury section
 * from real WooCommerce inventory, a Saved MarquePress Draft, or custom items.
 */
export function resolveSectionGridItems(
  section: ReplicaSection,
  wooProducts: WpWooProduct[],
  savedPages: ProductPage[]
): ReplicaGridItem[] {
  const source = section.gridSource || 'woo_category';
  const badgeOverride = (section.categoryBadgeOverride || '').trim();

  if (source === 'woo_manual' && Array.isArray(section.wooProductIds) && section.wooProductIds.length > 0) {
    const byId = new Map(wooProducts.map((p) => [p.id, p]));
    return section.wooProductIds
      .map((id) => byId.get(id))
      .filter((p): p is WpWooProduct => Boolean(p))
      .map((p) => ({
        id: `woo-${p.id}`,
        wpProductId: p.id,
        title: p.name,
        categoryBadge: badgeOverride || p.categoryNames[0] || section.wooCategoryName || 'FEATURED',
        subtitle: p.shortDescription || p.description.slice(0, 75),
        description: p.description || p.shortDescription,
        features: [],
        price: p.price || '$1.00',
        imageUrl: p.imageUrl,
        galleryUrls: p.galleryUrls.length > 0 ? p.galleryUrls : p.imageUrl ? [p.imageUrl] : [],
        productUrl: p.link,
      }));
  }

  if (source === 'woo_category' && section.wooCategoryId && section.wooCategoryId > 0) {
    const matched = wooProducts.filter((p) => p.categoryIds.includes(section.wooCategoryId!));
    return matched.slice(0, 18).map((p) => ({
      id: `woo-${p.id}`,
      wpProductId: p.id,
      title: p.name,
      categoryBadge: badgeOverride || section.wooCategoryName || p.categoryNames[0] || 'FEATURED',
      subtitle: p.shortDescription || p.description.slice(0, 75),
      description: p.description || p.shortDescription,
      features: [],
      price: p.price || '$1.00',
      imageUrl: p.imageUrl,
      galleryUrls: p.galleryUrls.length > 0 ? p.galleryUrls : p.imageUrl ? [p.imageUrl] : [],
      productUrl: p.link,
    }));
  }

  if (source === 'saved_draft' && section.savedPageId) {
    const draft = savedPages.find((p) => p.id === section.savedPageId);
    if (draft && Array.isArray(draft.collectionItems)) {
      return draft.collectionItems
        .filter((it) => it.included !== false)
        .map((it) => {
          const mainImg = it.wpSourceUrl || it.imageUrl || '';
          const extras = [
            mainImg,
            ...(it.showSecondaryImage && (it.secondaryWpSourceUrl || it.secondaryImageUrl)
              ? [it.secondaryWpSourceUrl || it.secondaryImageUrl || '']
              : []),
            ...((it.galleryImages || [])
              .filter((g) => g.included !== false)
              .map((g) => g.wpSourceUrl || g.imageUrl || '')),
          ].filter(Boolean);
          const uniqueGallery = Array.from(new Set(extras));
          return {
            id: `draft-${draft.id}-${it.id}`,
            title: it.rebrandedName || it.originalName,
            categoryBadge: badgeOverride || draft.rebrandedTitle || 'COLLECTION',
            subtitle:
              it.features && it.features.length > 0
                ? it.features.slice(0, 2).join(' · ')
                : (it.description || '').slice(0, 80),
            description: it.description || '',
            features: it.features || [],
            price: it.price || '',
            imageUrl: mainImg,
            galleryUrls: uniqueGallery,
            productUrl: it.sourceProductUrl || '#details',
          };
        });
    }
  }

  if (Array.isArray(section.customItems) && section.customItems.length > 0) {
    return section.customItems.map((it) => ({
      ...it,
      categoryBadge: badgeOverride || it.categoryBadge || 'COLLECTION',
    }));
  }

  // Fallback: show first 6 live WooCommerce products so the canvas is never empty when connected
  if (wooProducts.length > 0) {
    return wooProducts.slice(0, 6).map((p) => ({
      id: `woo-${p.id}`,
      wpProductId: p.id,
      title: p.name,
      categoryBadge: badgeOverride || p.categoryNames[0] || 'SHOWROOM',
      subtitle: p.shortDescription || p.description.slice(0, 75),
      description: p.description || p.shortDescription,
      features: [],
      price: p.price || '$1.00',
      imageUrl: p.imageUrl,
      galleryUrls: p.galleryUrls.length > 0 ? p.galleryUrls : p.imageUrl ? [p.imageUrl] : [],
      productUrl: p.link,
    }));
  }

  return [];
}

/**
 * Generates a native, importable Elementor Template (.json) file wired to the user's real plugins:
 * Elementor Containers + Heading (#fd3f31) + ShopLentor "woolentor-product-grid-luxury" + WPForms Shortcode.
 * Import in WordPress -> Elementor -> Templates -> Import Templates (or Elementor Folder icon -> Import).
 */
export function buildElementorTemplateJson(
  doc: ReplicaPageDocument,
  wooProducts: WpWooProduct[],
  savedPages: ProductPage[]
): Record<string, unknown> {
  const accent = /^#[0-9A-Fa-f]{6}$/.test(doc.accentColor) ? doc.accentColor : '#fd3f31';
  const elements: Array<Record<string, unknown>> = [];

  for (const sec of doc.sections) {
    if (sec.type === 'elementor_heading') {
      const children: Array<Record<string, unknown>> = [
        {
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'heading',
          settings: {
            title: sec.heading || 'Collection',
            header_size: 'h2',
            align: sec.align || 'center',
            title_color: sec.headingColor || accent,
            typography_typography: 'custom',
            typography_font_size: { unit: 'px', size: 36, sizes: [] },
            typography_font_weight: '500',
          },
          elements: [],
        },
      ];
      if (sec.subheading) {
        children.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'text-editor',
          settings: {
            editor: `<p style="text-align:${sec.align || 'center'};color:#64748b;">${esc(sec.subheading)}</p>`,
          },
          elements: [],
        });
      }
      elements.push({
        id: makeElementorId(),
        elType: 'container',
        settings: {
          content_width: 'boxed',
          padding: { unit: 'px', top: '36', right: '20', bottom: '12', left: '20', isLinked: false },
        },
        elements: children,
      });
      continue;
    }

    if (sec.type === 'woolentor_luxury_grid') {
      const items = resolveSectionGridItems(sec, wooProducts, savedPages);
      const productIds = items
        .map((it) => it.wpProductId)
        .filter((id): id is number => typeof id === 'number' && id > 0)
        .map((id) => String(id));

      const cols = sec.columns || 3;
      const widgetSettings: Record<string, unknown> = {
        product_filter_type: productIds.length > 0 ? 'manual' : 'recent',
        include_products: productIds,
        product_limit: Math.max(productIds.length, 15),
        columns: String(cols),
        columns_tablet: '3',
        columns_mobile: '1',
        default_view_mode: 'grid',
        show_category_badge: sec.showCenterBadge !== false ? 'yes' : '',
        show_subtitle: sec.showSubtitle !== false ? 'yes' : '',
        subtitle_length: 8,
        show_price: sec.showPrice !== false ? 'yes' : '',
        show_view_details: sec.showViewDetails !== false ? 'yes' : '',
        view_details_text: sec.viewDetailsText || 'View Details',
        badge_position: 'top-left',
        show_quick_actions: 'yes',
      };

      const containerChildren: Array<Record<string, unknown>> = [];
      if (sec.heading) {
        containerChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'heading',
          settings: {
            title: sec.heading,
            header_size: 'h2',
            align: 'center',
            title_color: sec.headingColor || accent,
            typography_typography: 'custom',
            typography_font_size: { unit: 'px', size: 36, sizes: [] },
            typography_font_weight: '500',
          },
          elements: [],
        });
      }
      containerChildren.push({
        id: makeElementorId(),
        elType: 'widget',
        widgetType: 'woolentor-product-grid-luxury',
        settings: widgetSettings,
        elements: [],
      });

      elements.push({
        id: makeElementorId(),
        elType: 'container',
        settings: {
          content_width: 'boxed',
          boxed_width: { unit: 'px', size: 1240, sizes: [] },
          padding: { unit: 'px', top: '24', right: '20', bottom: '48', left: '20', isLinked: false },
        },
        elements: containerChildren,
      });
      continue;
    }

    if (sec.type === 'hero_banner') {
      const heroChildren: Array<Record<string, unknown>> = [
        {
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'heading',
          settings: {
            title: sec.heading || doc.title || 'Showroom Collection',
            header_size: 'h1',
            align: sec.align || 'center',
            title_color: sec.headingColor || accent,
            typography_typography: 'custom',
            typography_font_size: { unit: 'px', size: 42, sizes: [] },
          },
          elements: [],
        },
      ];
      if (sec.body) {
        heroChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'text-editor',
          settings: {
            editor: `<p style="text-align:${sec.align || 'center'};max-width:720px;margin:0 auto;color:#475569;">${esc(sec.body)}</p>`,
          },
          elements: [],
        });
      }
      if (sec.buttonLabel) {
        heroChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'button',
          settings: {
            text: sec.buttonLabel,
            link: { url: sec.buttonUrl || '/contact' },
            align: sec.align || 'center',
            background_color: accent,
          },
          elements: [],
        });
      }
      elements.push({
        id: makeElementorId(),
        elType: 'container',
        settings: {
          content_width: 'boxed',
          padding: { unit: 'px', top: '48', right: '20', bottom: '28', left: '20', isLinked: false },
        },
        elements: heroChildren,
      });
      continue;
    }

    if (sec.type === 'feature_split') {
      const leftCol: Record<string, unknown> = {
        id: makeElementorId(),
        elType: 'container',
        settings: { content_width: 'full' },
        elements: sec.imageUrl
          ? [
              {
                id: makeElementorId(),
                elType: 'widget',
                widgetType: 'image',
                settings: { image: { url: sec.imageUrl } },
                elements: [],
              },
            ]
          : [],
      };
      const bulletHtml =
        Array.isArray(sec.bullets) && sec.bullets.length > 0
          ? `<ul>${sec.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
          : '';
      const rightCol: Record<string, unknown> = {
        id: makeElementorId(),
        elType: 'container',
        settings: { content_width: 'full' },
        elements: [
          {
            id: makeElementorId(),
            elType: 'widget',
            widgetType: 'heading',
            settings: {
              title: sec.heading || 'Craftsmanship & Specifications',
              header_size: 'h2',
              title_color: sec.headingColor || accent,
            },
            elements: [],
          },
          {
            id: makeElementorId(),
            elType: 'widget',
            widgetType: 'text-editor',
            settings: {
              editor: `<p>${esc(sec.body || '')}</p>${bulletHtml}`,
            },
            elements: [],
          },
          ...(sec.buttonLabel
            ? [
                {
                  id: makeElementorId(),
                  elType: 'widget',
                  widgetType: 'button',
                  settings: {
                    text: sec.buttonLabel,
                    link: { url: sec.buttonUrl || '/contact' },
                    background_color: '#1a1a1a',
                  },
                  elements: [],
                },
              ]
            : []),
        ],
      };

      elements.push({
        id: makeElementorId(),
        elType: 'container',
        settings: {
          content_width: 'boxed',
          flex_direction: 'row',
          padding: { unit: 'px', top: '36', right: '20', bottom: '36', left: '20', isLinked: false },
        },
        elements: [leftCol, rightCol],
      });
      continue;
    }

    if (sec.type === 'wpforms_cta') {
      const ctaChildren: Array<Record<string, unknown>> = [
        {
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'heading',
          settings: {
            title: sec.heading || 'Visit Our Showroom or Request a Quote',
            header_size: 'h2',
            align: 'center',
            title_color: sec.headingColor || '#1a1a1a',
          },
          elements: [],
        },
      ];
      if (sec.body) {
        ctaChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'text-editor',
          settings: {
            editor: `<p style="text-align:center;color:#64748b;">${esc(sec.body)}</p>`,
          },
          elements: [],
        });
      }
      if (sec.wpFormShortcode && sec.wpFormShortcode.trim()) {
        ctaChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'shortcode',
          settings: { shortcode: sec.wpFormShortcode.trim() },
          elements: [],
        });
      } else {
        ctaChildren.push({
          id: makeElementorId(),
          elType: 'widget',
          widgetType: 'button',
          settings: {
            text: sec.buttonLabel || 'Request a Showroom Quote',
            link: { url: sec.buttonUrl || '/contact' },
            align: 'center',
            background_color: accent,
          },
          elements: [],
        });
      }
      elements.push({
        id: makeElementorId(),
        elType: 'container',
        settings: {
          content_width: 'boxed',
          background_background: 'classic',
          background_color: '#f8f7f4',
          padding: { unit: 'px', top: '48', right: '28', bottom: '48', left: '28', isLinked: false },
        },
        elements: ctaChildren,
      });
    }
  }

  return {
    content: elements,
    page_settings: {
      template: 'elementor_header_footer',
    },
    version: '0.4',
    title: doc.title || 'Cabella Luxury Page Template',
    type: 'page',
  };
}

/**
 * Compiles the WordPress Replica Page directly into a WordPress Page styled identically to
 * cabellacollections.com's Cabinets / Sinks & Flooring "WL: Product Grid - Luxury" pages.
 */
export function compileReplicaToWordPressHtml(
  doc: ReplicaPageDocument,
  wooProducts: WpWooProduct[],
  savedPages: ProductPage[],
  opts: { brandName?: string; contactUrl?: string }
): string {
  const accent = /^#[0-9A-Fa-f]{6}$/.test(doc.accentColor) ? doc.accentColor : '#fd3f31';
  const contactUrl = opts.contactUrl || '/contact';

  const rawCss = `
.entry-header,.ast-single-post-order .entry-header{display:none !important;}
.ast-theme-transparent-header #masthead,.ast-theme-transparent-header .site-header{position:relative !important;background:#ffffff !important;border-bottom:1px solid #e5e7eb !important;}
.cbl-page{max-width:1240px !important;margin:0 auto !important;padding:24px 20px 64px !important;font-family:'Oxygen',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif !important;color:#1a1a1a !important;box-sizing:border-box !important;}
.cbl-page *{box-sizing:border-box !important;}
.cbl-section-heading{text-align:center !important;color:${accent} !important;font-size:clamp(1.75rem,3vw,2.35rem) !important;font-weight:500 !important;margin:40px 0 28px !important;line-height:1.25 !important;}
.cbl-section-sub{text-align:center !important;color:#64748b !important;font-size:0.98rem !important;max-width:720px !important;margin:-16px auto 32px !important;line-height:1.65 !important;}
.cbl-lux-grid{display:grid !important;gap:44px 36px !important;width:100% !important;margin:0 0 48px !important;}
.cbl-cols-2{grid-template-columns:repeat(2,minmax(0,1fr)) !important;}
.cbl-cols-3{grid-template-columns:repeat(3,minmax(0,1fr)) !important;}
.cbl-cols-4{grid-template-columns:repeat(4,minmax(0,1fr)) !important;}
@media (max-width:960px){.cbl-cols-3,.cbl-cols-4{grid-template-columns:repeat(2,minmax(0,1fr)) !important;}}
@media (max-width:640px){.cbl-cols-2,.cbl-cols-3,.cbl-cols-4{grid-template-columns:1fr !important;}}
.cbl-lux-card{display:flex !important;flex-direction:column !important;align-items:center !important;text-align:center !important;background:transparent !important;border:none !important;transition:transform 0.35s ease !important;}
.cbl-lux-card:hover{transform:translateY(-4px) !important;}
.cbl-lux-media{position:relative !important;width:100% !important;aspect-ratio:4/5 !important;overflow:hidden !important;background:#f7f5f2 !important;margin:0 0 24px !important;display:block !important;text-decoration:none !important;}
.cbl-lux-media img{width:100% !important;height:100% !important;object-fit:cover !important;display:block !important;transition:transform 0.65s ease !important;}
.cbl-lux-card:hover .cbl-lux-media img{transform:scale(1.06) !important;}
.cbl-lux-top-badge{position:absolute !important;top:16px !important;left:16px !important;padding:5px 14px !important;background:rgba(236,232,225,0.95) !important;color:#6b6b6b !important;font-size:10px !important;text-transform:uppercase !important;letter-spacing:1.4px !important;border-radius:20px !important;font-weight:500 !important;}
.cbl-lux-center-badge{display:inline-block !important;padding:5px 14px !important;background:#f0ebe5 !important;color:#7a7a7a !important;font-size:10px !important;text-transform:uppercase !important;letter-spacing:1.2px !important;border-radius:16px !important;margin:0 0 14px !important;font-weight:400 !important;}
.cbl-lux-title{font-family:'Georgia','Times New Roman',serif !important;font-size:23px !important;font-weight:400 !important;color:#1a1a1a !important;margin:0 0 10px !important;line-height:1.3 !important;text-decoration:none !important;display:block !important;}
.cbl-lux-subtitle{font-size:13px !important;color:#999999 !important;margin:0 0 14px !important;font-weight:300 !important;max-width:280px !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important;}
.cbl-lux-price{font-size:17px !important;color:#2c2c2c !important;margin:0 0 18px !important;font-weight:400 !important;}
.cbl-lux-btn{display:inline-flex !important;align-items:center !important;justify-content:center !important;gap:8px !important;padding:12px 28px !important;background:transparent !important;color:#2c2c2c !important;border:1px solid #2c2c2c !important;border-radius:6px !important;font-size:11px !important;text-transform:uppercase !important;letter-spacing:1.5px !important;font-weight:500 !important;text-decoration:none !important;transition:background 0.25s ease,color 0.25s ease !important;margin:0 0 12px !important;}
.cbl-lux-btn:hover{background:#2c2c2c !important;color:#ffffff !important;}
.cbl-lux-details{font-size:12px !important;color:#7a7a7a !important;text-decoration:none !important;}
.cbl-lux-details:hover{color:#1a1a1a !important;text-decoration:underline !important;}
.cbl-hero{text-align:center !important;padding:36px 20px 20px !important;max-width:860px !important;margin:0 auto 24px !important;}
.cbl-hero h1{color:${accent} !important;font-size:clamp(2rem,3.6vw,2.75rem) !important;font-weight:500 !important;margin:0 0 14px !important;line-height:1.2 !important;}
.cbl-hero p{color:#475569 !important;font-size:1rem !important;line-height:1.7 !important;margin:0 0 22px !important;}
.cbl-split{display:grid !important;grid-template-columns:1fr 1fr !important;gap:40px !important;align-items:center !important;margin:36px 0 48px !important;}
@media (max-width:768px){.cbl-split{grid-template-columns:1fr !important;}}
.cbl-split img{width:100% !important;height:auto !important;display:block !important;object-fit:cover !important;}
.cbl-cta{background:#f8f7f4 !important;padding:44px 28px !important;text-align:center !important;margin:32px auto 0 !important;max-width:860px !important;border-radius:8px !important;}
.cbl-cta h2{color:#1a1a1a !important;font-family:'Georgia',serif !important;font-size:1.75rem !important;font-weight:400 !important;margin:0 0 12px !important;}
.cbl-cta p{color:#64748b !important;font-size:0.95rem !important;margin:0 0 22px !important;}
.cbl-cta-btn{display:inline-block !important;padding:13px 32px !important;background:${accent} !important;color:#ffffff !important;border-radius:6px !important;font-size:12px !important;text-transform:uppercase !important;letter-spacing:1.4px !important;font-weight:600 !important;text-decoration:none !important;}
`;

  const minCss = rawCss.replace(/\s*\r?\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const blocks: string[] = [];

  for (const sec of doc.sections) {
    if (sec.type === 'elementor_heading') {
      const color = sec.headingColor && /^#[0-9A-Fa-f]{6}$/.test(sec.headingColor) ? sec.headingColor : accent;
      blocks.push(
        `<h2 class="cbl-section-heading" style="color:${color} !important;text-align:${sec.align || 'center'} !important;">${esc(sec.heading || 'Collection')}</h2>` +
          (sec.subheading
            ? `<p class="cbl-section-sub" style="text-align:${sec.align || 'center'} !important;">${esc(sec.subheading)}</p>`
            : '')
      );
      continue;
    }

    if (sec.type === 'hero_banner') {
      const color = sec.headingColor && /^#[0-9A-Fa-f]{6}$/.test(sec.headingColor) ? sec.headingColor : accent;
      blocks.push(
        `<section class="cbl-hero">` +
          `<h1 style="color:${color} !important;">${esc(sec.heading || doc.title)}</h1>` +
          (sec.body ? `<p>${esc(sec.body)}</p>` : '') +
          (sec.buttonLabel
            ? `<a class="cbl-cta-btn" href="${esc(sec.buttonUrl || contactUrl)}">${esc(sec.buttonLabel)}</a>`
            : '') +
          `</section>`
      );
      continue;
    }

    if (sec.type === 'woolentor_luxury_grid') {
      const items = resolveSectionGridItems(sec, wooProducts, savedPages);
      const cols = sec.columns === 2 ? 2 : sec.columns === 4 ? 4 : 3;
      const headingHtml = sec.heading
        ? `<h2 class="cbl-section-heading" style="color:${esc(sec.headingColor || accent)} !important;">${esc(sec.heading)}</h2>`
        : '';

      const cardsHtml = items
        .map((it) => {
          const href = it.productUrl && it.productUrl !== '#details' ? it.productUrl : contactUrl;
          const badge = esc(it.categoryBadge || 'SHOWROOM');
          const topBadge = sec.showTopBadge !== false ? `<span class="cbl-lux-top-badge">${badge}</span>` : '';
          const centerBadge =
            sec.showCenterBadge !== false ? `<span class="cbl-lux-center-badge">${badge}</span>` : '';
          const subtitleHtml =
            sec.showSubtitle !== false && it.subtitle
              ? `<p class="cbl-lux-subtitle">${esc(it.subtitle)}</p>`
              : '';
          const priceHtml =
            sec.showPrice !== false && it.price ? `<div class="cbl-lux-price">${esc(it.price)}</div>` : '';
          const btnHtml =
            sec.showAddToOrder !== false
              ? `<a class="cbl-lux-btn" href="${esc(href)}">${esc(sec.addToOrderText || 'ADD TO ORDER')} &rarr;</a>`
              : '';
          const detailsHtml =
            sec.showViewDetails !== false
              ? `<a class="cbl-lux-details" href="${esc(href)}">${esc(sec.viewDetailsText || 'View Details')}</a>`
              : '';

          return `<article class="cbl-lux-card"><a class="cbl-lux-media" href="${esc(href)}">${
            it.imageUrl ? `<img src="${esc(it.imageUrl)}" alt="${esc(it.title)}" loading="lazy" />` : ''
          }${topBadge}</a>${centerBadge}<a class="cbl-lux-title" href="${esc(href)}">${esc(
            it.title
          )}</a>${subtitleHtml}${priceHtml}${btnHtml}${detailsHtml}</article>`;
        })
        .join('');

      blocks.push(`${headingHtml}<div class="cbl-lux-grid cbl-cols-${cols}">${cardsHtml}</div>`);
      continue;
    }

    if (sec.type === 'feature_split') {
      const bulletsHtml =
        Array.isArray(sec.bullets) && sec.bullets.length > 0
          ? `<ul style="margin:14px 0 20px;padding-left:20px;color:#475569;line-height:1.7;">${sec.bullets
              .map((b) => `<li>${esc(b)}</li>`)
              .join('')}</ul>`
          : '';
      blocks.push(
        `<section class="cbl-split">` +
          `<div>${sec.imageUrl ? `<img src="${esc(sec.imageUrl)}" alt="${esc(sec.heading || 'Feature')}" />` : ''}</div>` +
          `<div><h2 style="color:${esc(sec.headingColor || accent)};font-size:1.75rem;font-weight:500;margin:0 0 12px;">${esc(
            sec.heading || 'Showroom Quality'
          )}</h2><p style="color:#475569;line-height:1.7;margin:0 0 12px;">${esc(
            sec.body || ''
          )}</p>${bulletsHtml}${
            sec.buttonLabel
              ? `<a class="cbl-lux-btn" href="${esc(sec.buttonUrl || contactUrl)}">${esc(sec.buttonLabel)} &rarr;</a>`
              : ''
          }</div>` +
          `</section>`
      );
      continue;
    }

    if (sec.type === 'wpforms_cta') {
      blocks.push(
        `<section class="cbl-cta"><h2>${esc(
          sec.heading || 'Request a Showroom Quote'
        )}</h2>${sec.body ? `<p>${esc(sec.body)}</p>` : ''}${
          sec.wpFormShortcode && sec.wpFormShortcode.trim()
            ? `<div style="max-width:600px;margin:0 auto;">${sec.wpFormShortcode.trim()}</div>`
            : `<a class="cbl-cta-btn" href="${esc(sec.buttonUrl || contactUrl)}">${esc(
                sec.buttonLabel || 'Request a Quote'
              )}</a>`
        }</section>`
      );
    }
  }

  return `<!-- wp:html -->\n<style>${minCss}</style>\n<div class="cbl-page">${blocks.join('')}</div>\n<!-- /wp:html -->`;
}
