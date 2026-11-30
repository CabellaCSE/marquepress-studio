import type { Timestamp } from 'firebase/firestore';

export type VoiceTone =
  | 'Luxury Editorial'
  | 'Modern Minimalist'
  | 'Warm Consultative'
  | 'Architectural Technical'
  | 'Boutique Artisanal';

export const VOICE_TONES: VoiceTone[] = [
  'Luxury Editorial',
  'Modern Minimalist',
  'Warm Consultative',
  'Architectural Technical',
  'Boutique Artisanal',
];

export type PageStatus = 'local_draft' | 'wp_draft' | 'wp_published' | 'archived';
export type PageType = 'single' | 'collection';
export type PricingMode = 'hide' | 'request_quote' | 'keep';

export interface BrandProfile {
  ownerUid: string;
  brandName: string;
  tagline: string;
  voiceTone: VoiceTone;
  targetAudience: string;
  valueProposition: string;
  primaryColor: string;
  ctaLabel: string;
  ctaUrl: string;
  logoUrl: string;
  logoWpMediaId: number;
  forbiddenTerms: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WpConnection {
  ownerUid: string;
  siteUrl: string;
  username: string;
  savePasswordInCloud: boolean;
  appPassword: string;
  siteName: string;
  restApiVerified: boolean;
  canEditPages: boolean;
  canUploadMedia: boolean;
  lastVerifiedAt: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WpDiagnosticCheck {
  id: string;
  label: string;
  passed: boolean;
  statusCode: number | null;
  detail: string;
  remediation?: string;
}

export interface WpRemotePageSummary {
  id: number;
  title: string;
  status: string;
  modified: string;
  link: string;
  editUrl: string;
}

export interface WpVerificationReport {
  siteUrl: string;
  siteName: string;
  wpUserDisplayName: string;
  wpUserRoles: string[];
  restApiVerified: boolean;
  canEditPages: boolean;
  canUploadMedia: boolean;
  allPassed: boolean;
  checks: WpDiagnosticCheck[];
  recentPages: WpRemotePageSummary[];
  verifiedAt: string;
}

export interface Vendor {
  id: string;
  ownerUid: string;
  name: string;
  websiteUrl: string;
  notes: string;
  defaultStripTerms: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SpecRow {
  label: string;
  value: string;
}

export interface WpMediaAsset {
  wpMediaId: number;
  wpSourceUrl: string;
  altText: string;
  caption: string;
  cleaned: boolean;
}

export interface WorkingMediaItem {
  localId: string;
  filename: string;
  originalDataUrl: string;
  cleanedDataUrl: string | null;
  useCleaned: boolean;
  altText: string;
  caption: string;
  wpMediaId: number | null;
  wpSourceUrl: string | null;
  isProcessing?: boolean;
  statusNote?: string;
}

export interface ProductExtraImage {
  id: string;
  imageUrl: string;
  wpMediaId?: number;
  wpSourceUrl?: string;
  cleaned?: boolean;
  included?: boolean;
  caption?: string;
}

export interface WorkingProductExtraImage extends ProductExtraImage {
  originalDataUrl?: string | null;
  cleanedDataUrl?: string | null;
  useCleaned?: boolean;
  isCleaning?: boolean;
}

/**
 * Persisted collection item (no base64 blobs — uses WordPress or HTTPS URLs).
 */
export interface CollectionProductItem {
  id: string;
  included: boolean;
  modelNumber: string;
  originalName: string;
  rebrandedName: string;
  description: string;
  features: string[];
  price: string;
  imageUrl: string;
  wpMediaId: number;
  wpSourceUrl: string;
  cleaned: boolean;
  sourceProductUrl?: string;
  secondaryImageUrl?: string;
  secondaryWpMediaId?: number;
  secondaryWpSourceUrl?: string;
  secondaryCleaned?: boolean;
  showSecondaryImage?: boolean;
  galleryImages?: ProductExtraImage[];
}

/**
 * In-memory working collection item inside the Page Builder (holds base64 original/cleaned data URLs before WP upload).
 */
export interface WorkingCollectionItem extends CollectionProductItem {
  originalDataUrl: string | null;
  cleanedDataUrl: string | null;
  useCleaned: boolean;
  alternateImageUrls?: string[];
  isCleaning?: boolean;
  cleanNote?: string;
  secondaryOriginalDataUrl?: string | null;
  secondaryCleanedDataUrl?: string | null;
  secondaryUseCleaned?: boolean;
  isCleaningSecondary?: boolean;
  isExtractingSpecs?: boolean;
  galleryImages?: WorkingProductExtraImage[];
}

export interface ProductPage {
  id: string;
  ownerUid: string;
  vendorId: string;
  vendorName: string;
  pageType: PageType;
  pricingMode: PricingMode;
  keepModelNumbers: boolean;
  sourceUrl: string;
  originalTitle: string;
  originalCopy: string;
  rebrandedTitle: string;
  slug: string;
  heroHeadline: string;
  editorialIntro: string;
  highlights: string[];
  specifications: SpecRow[];
  collectionItems: CollectionProductItem[];
  ctaHeading: string;
  ctaButtonLabel: string;
  ctaButtonUrl: string;
  wpMediaAssets: WpMediaAsset[];
  gutenbergMarkup: string;
  wpPageId: number;
  wpEditUrl: string;
  wpPreviewUrl: string;
  status: PageStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WpExistingPageSummary {
  id: number;
  title: string;
  slug: string;
  status: string;
  modified: string;
  link: string;
  editUrl: string;
  excerpt: string;
  builderHint: 'Elementor' | 'Gutenberg' | 'Classic';
}

export interface WpUpgradeSeed {
  sourceWpPageId: number;
  sourceWpStatus: string;
  sourceWpLink: string;
  sourceWpEditUrl: string;
  builderHint: 'Elementor' | 'Gutenberg' | 'Classic';
  pageType: PageType;
  pricingMode: PricingMode;
  keepModelNumbers: boolean;
  keepDescriptions: boolean;
  showBrandLogo: boolean;
  originalTitle: string;
  originalCopy: string;
  rebrandedTitle: string;
  slug: string;
  heroHeadline: string;
  editorialIntro: string;
  ctaHeading: string;
  upgradeGoalSummary: string;
  items: WorkingCollectionItem[];
}

export type WorkspaceSection =
  | 'overview'
  | 'wordpress'
  | 'brand'
  | 'studio'
  | 'wp_builder'
  | 'wp_pages'
  | 'pages'
  | 'vendors';

export interface WpSitePluginInfo {
  slug: string;
  name: string;
  widgetHint: string;
  detected: boolean;
}

export interface WpWooCategory {
  id: number;
  name: string;
  slug: string;
  count: number;
}

export interface WpWooProduct {
  id: number;
  name: string;
  slug: string;
  link: string;
  imageUrl: string;
  galleryUrls: string[];
  categoryIds: number[];
  categoryNames: string[];
  shortDescription: string;
  description: string;
  price: string;
  sku?: string;
}

export type ReplicaSectionType =
  | 'elementor_heading'
  | 'woolentor_luxury_grid'
  | 'hero_banner'
  | 'feature_split'
  | 'wpforms_cta';

export interface ReplicaGridItem {
  id: string;
  wpProductId?: number;
  title: string;
  categoryBadge: string;
  subtitle: string;
  description: string;
  features: string[];
  price: string;
  imageUrl: string;
  galleryUrls: string[];
  productUrl: string;
}

export interface ReplicaSection {
  id: string;
  type: ReplicaSectionType;
  pluginLabel: string;
  // Heading / Hero / Split / CTA fields
  heading?: string;
  subheading?: string;
  body?: string;
  headingColor?: string;
  align?: 'center' | 'left';
  buttonLabel?: string;
  buttonUrl?: string;
  imageUrl?: string;
  bullets?: string[];
  wpFormShortcode?: string;
  // WL: Product Grid - Luxury fields
  gridSource?: 'woo_category' | 'woo_manual' | 'saved_draft' | 'custom';
  wooCategoryId?: number;
  wooCategoryName?: string;
  wooProductIds?: number[];
  savedPageId?: string;
  columns?: 2 | 3 | 4;
  categoryBadgeOverride?: string;
  showTopBadge?: boolean;
  showCenterBadge?: boolean;
  showSubtitle?: boolean;
  showPrice?: boolean;
  showAddToOrder?: boolean;
  addToOrderText?: string;
  showViewDetails?: boolean;
  viewDetailsText?: string;
  customItems?: ReplicaGridItem[];
}

export interface ReplicaPageDocument {
  title: string;
  slug: string;
  accentColor: string;
  sections: ReplicaSection[];
}

