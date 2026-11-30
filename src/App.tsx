import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileEdit,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  Loader2,
  LogOut,
  Menu,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wand2,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  FIRESTORE_UPGRADE_URL,
  googleProvider,
  handleFirestoreError,
  isFirestoreQuotaError,
  OperationType,
} from './firebase';
import {
  isQuotaFallbackActive,
  loadLocalWorkspace,
  setQuotaFallbackActive,
  subscribeLocalWorkspace,
} from './services/localFallback';
import { BrandIdentityView } from './components/BrandIdentityView';
import { DraftPagesView } from './components/DraftPagesView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { RebrandStudioView } from './components/RebrandStudioView';
import { UpgradeWordPressPagesView } from './components/UpgradeWordPressPagesView';
import { VendorsView } from './components/VendorsView';
import { WordPressReplicaBuilderView } from './components/WordPressReplicaBuilderView';
import { WordPressSetupView } from './components/WordPressSetupView';
import type {
  BrandProfile,
  ProductPage,
  Vendor,
  WorkspaceSection,
  WpConnection,
  WpUpgradeSeed,
  WpVerificationReport,
} from './types';
import { decodeHtmlEntities } from './utils/gutenberg';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

const SECTION_TITLES: Record<WorkspaceSection, string> = {
  overview: 'Overview',
  wordpress: 'WordPress Permissions',
  brand: 'Brand & Logo',
  studio: 'Clone Vendor Page',
  wp_builder: 'WP Replica Studio',
  wp_pages: 'Upgrade WP Pages',
  pages: 'Saved Pages',
  vendors: 'Vendors',
};

function WorkspaceApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [section, setSection] = useState<WorkspaceSection>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Cloud-synced Firestore state
  const [brandProfile, setBrandProfile] = useState<BrandProfile | null>(null);
  const [wpConnection, setWpConnection] = useState<WpConnection | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [pages, setPages] = useState<ProductPage[]>([]);

  // Session-only WordPress Application Password & live verification report
  const [sessionPassword, setSessionPassword] = useState('');
  const [verificationReport, setVerificationReport] = useState<WpVerificationReport | null>(null);

  // Active editing page or existing WordPress page upgrade in Studio
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [upgradeSeed, setUpgradeSeed] = useState<WpUpgradeSeed | null>(null);
  const [studioResetKey, setStudioResetKey] = useState(0);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [cloudRetryKey, setCloudRetryKey] = useState(0);

  const notify = (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 5000);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Sync local fallback workspace whenever quota fallback is active
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    const syncFromLocal = () => {
      const fallbackActive = isQuotaFallbackActive();
      setQuotaExceeded(fallbackActive);
      if (fallbackActive) {
        const local = loadLocalWorkspace(uid);
        setBrandProfile(local.brandProfile);
        setWpConnection(local.wpConnection);
        setVendors(local.vendors);
        setPages(local.pages);
      }
    };
    const unsub = subscribeLocalWorkspace(syncFromLocal);
    return unsub;
  }, [authReady, user]);

  // Attach Firestore listeners only when authenticated & email verified
  useEffect(() => {
    if (!authReady || !user) {
      setBrandProfile(null);
      setWpConnection(null);
      setVendors([]);
      setPages([]);
      setQuotaExceeded(false);
      setQuotaFallbackActive(false);
      return;
    }

    const uid = user.uid;
    let active = true;

    const handleListenerError = (
      err: unknown,
      opType: OperationType,
      path: string
    ) => {
      if (!active) return;
      if (isFirestoreQuotaError(err)) {
        setQuotaFallbackActive(true);
        setQuotaExceeded(true);
        const local = loadLocalWorkspace(uid);
        setBrandProfile(local.brandProfile);
        setWpConnection(local.wpConnection);
        setVendors(local.vendors);
        setPages(local.pages);
        return;
      }
      handleFirestoreError(err, opType, path);
    };

    const unsubBrand = onSnapshot(
      doc(db, 'brandProfiles', uid),
      (snap) => {
        if (!active) return;
        setQuotaFallbackActive(false);
        setQuotaExceeded(false);
        if (snap.exists()) {
          const data = snap.data() as BrandProfile;
          setBrandProfile({
            ...data,
            brandName: decodeHtmlEntities(data.brandName || ''),
          });
        } else {
          setBrandProfile(null);
        }
      },
      (err) => handleListenerError(err, OperationType.GET, `brandProfiles/${uid}`)
    );

    const unsubWp = onSnapshot(
      doc(db, 'wpConnections', uid),
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as WpConnection;
          setWpConnection({
            ...data,
            siteName: decodeHtmlEntities(data.siteName || ''),
          });
        } else {
          setWpConnection(null);
        }
      },
      (err) => handleListenerError(err, OperationType.GET, `wpConnections/${uid}`)
    );

    const vendorsQ = query(collection(db, 'vendors'), where('ownerUid', '==', uid));
    const unsubVendors = onSnapshot(
      vendorsQ,
      (snap) => {
        if (!active) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Vendor, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setVendors(list);
      },
      (err) => handleListenerError(err, OperationType.LIST, 'vendors')
    );

    const pagesQ = query(collection(db, 'productPages'), where('ownerUid', '==', uid));
    const unsubPages = onSnapshot(
      pagesQ,
      (snap) => {
        if (!active) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductPage, 'id'>) }))
          .sort((a, b) => {
            const ta = a.updatedAt?.toMillis?.() ?? 0;
            const tb = b.updatedAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setPages(list);
      },
      (err) => handleListenerError(err, OperationType.LIST, 'productPages')
    );

    return () => {
      active = false;
      unsubBrand();
      unsubWp();
      unsubVendors();
      unsubPages();
    };
  }, [authReady, user, cloudRetryKey]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setSessionPassword('');
    setVerificationReport(null);
    setEditingPageId(null);
  };

  const handleStartNewPage = () => {
    setEditingPageId(null);
    setUpgradeSeed(null);
    setStudioResetKey((k) => k + 1);
    setSection('studio');
    setMobileNavOpen(false);
  };

  const handleOpenPage = (page: ProductPage) => {
    setEditingPageId(page.id);
    setUpgradeSeed(null);
    setStudioResetKey((k) => k + 1);
    setSection('studio');
    setMobileNavOpen(false);
  };

  const handleStartUpgradeInStudio = (seed: WpUpgradeSeed) => {
    setEditingPageId(null);
    setUpgradeSeed(seed);
    setStudioResetKey((k) => k + 1);
    setSection('studio');
    setMobileNavOpen(false);
  };

  const editingPage = editingPageId ? pages.find((p) => p.id === editingPageId) || null : null;

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-blue-700 animate-spin" />
      </div>
    );
  }

  // Unauthenticated Sign-In Gate
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div>
            <div className="text-lg font-bold tracking-tight text-slate-900">MarquePress Studio</div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 mt-4">
              Turn any vendor page into your own WordPress page
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Paste a vendor collection or product URL, remove vendor logos and prices, keep model
              numbers and descriptions, add your own logo, and publish directly to WordPress.
            </p>
          </div>

          <div className="space-y-2 text-xs text-slate-600 border-t border-b border-slate-200 py-4">
            <div>01. Paste any vendor collection URL (e.g. suneli.com/collections/toilets)</div>
            <div>02. Strip vendor logos, choose pricing &amp; model number rules, add your logo</div>
            <div>03. Build and place directly onto your WordPress website as a Draft or Live page</div>
          </div>

          {authError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isSigningIn}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
          >
            {isSigningIn ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
          </button>
        </div>
      </div>
    );
  }

  const wpVerified = Boolean(
    (verificationReport && verificationReport.allPassed) ||
      (wpConnection?.restApiVerified && wpConnection?.canEditPages && wpConnection?.canUploadMedia)
  );

  const navItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    meta?: string;
  }> = [
    { id: 'studio', label: 'Clone Vendor Page', icon: Wand2 },
    { id: 'wp_builder', label: 'WP Replica Studio', icon: LayoutGrid },
    { id: 'wp_pages', label: 'Upgrade WP Pages', icon: FileEdit },
    {
      id: 'pages',
      label: 'Saved Pages',
      icon: FileText,
      meta: pages.length > 0 ? String(pages.length) : undefined,
    },
    { id: 'brand', label: 'Brand & Logo', icon: Palette },
    {
      id: 'wordpress',
      label: 'WP Permissions',
      icon: ShieldCheck,
      meta: wpVerified ? 'Verified' : 'Setup',
    },
    {
      id: 'vendors',
      label: 'Vendors',
      icon: Building2,
      meta: vendors.length > 0 ? String(vendors.length) : undefined,
    },
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  ];

  // Derive subtle default hint from email domain if user hasn't set Brand Name yet
  const emailBrandHint = (() => {
    const domain = (user.email || '').split('@')[1]?.split('.')[0] || '';
    if (!domain || ['gmail', 'yahoo', 'outlook', 'icloud', 'hotmail'].includes(domain.toLowerCase())) {
      return '';
    }
    return domain.charAt(0).toUpperCase() + domain.slice(1);
  })();

  return (
    <div className="min-h-screen bg-white flex">
      {/* Desktop Fixed Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-slate-200 bg-slate-50/70">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            MarquePress Studio
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-blue-700 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.meta && (
                  <span className="text-xs font-mono tabular-nums text-slate-500">{item.meta}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <div className="font-medium text-slate-900 truncate">
              {user.displayName || 'Workspace Owner'}
            </div>
            <div className="text-slate-500 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-50">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900">MarquePress Studio</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg ${
                      active ? 'bg-slate-100 text-blue-700' : 'text-slate-600'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </span>
                    {item.meta && <span className="text-xs font-mono text-slate-500">{item.meta}</span>}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 text-xs font-medium text-slate-600"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on Left, Single Primary Action on Right */}
        <header className="h-16 px-6 lg:px-8 border-b border-slate-200 bg-white flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">Workspace</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-medium text-slate-900 truncate">{SECTION_TITLES[section]}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleStartNewPage}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Clone New Vendor Page
          </button>
        </header>

        <main className="flex-1 px-6 lg:px-10 py-8 overflow-y-auto">
          {quotaExceeded && (
            <div className="max-w-6xl mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Firestore free daily read limit reached — using local browser storage for now
                  </div>
                  <p className="text-amber-900/90 mt-0.5 leading-relaxed">
                    You can continue cloning vendor pages, removing logos, and publishing drafts to
                    WordPress right now. Upgrade this Firestore database to Blaze (pay-as-you-go)
                    or click Retry Cloud Sync once the daily limit resets.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={FIRESTORE_UPGRADE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded-lg transition-colors whitespace-nowrap"
                >
                  Upgrade Firestore DB
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setQuotaFallbackActive(false);
                    setQuotaExceeded(false);
                    setCloudRetryKey((k) => k + 1);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Cloud Sync
                </button>
              </div>
            </div>
          )}

          {section === 'overview' && (
            <OverviewView
              brandProfile={brandProfile}
              wpConnection={wpConnection}
              pages={pages}
              vendors={vendors}
              onNavigate={setSection}
              onStartNewPage={handleStartNewPage}
              onOpenPage={handleOpenPage}
            />
          )}

          {section === 'wordpress' && (
            <WordPressSetupView
              uid={user.uid}
              connection={wpConnection}
              sessionPassword={sessionPassword}
              onSessionPasswordChange={setSessionPassword}
              verificationReport={verificationReport}
              onVerificationReport={setVerificationReport}
              onNotify={notify}
              onProceedToStudio={handleStartNewPage}
            />
          )}

          {section === 'brand' && (
            <BrandIdentityView
              uid={user.uid}
              brandProfile={brandProfile}
              wpConnection={wpConnection}
              sessionPassword={sessionPassword}
              defaultBrandHint={emailBrandHint}
              onNotify={notify}
            />
          )}

          <div className={section === 'studio' ? '' : 'hidden'}>
            <RebrandStudioView
              key={`studio-${studioResetKey}`}
              uid={user.uid}
              brandProfile={brandProfile}
              wpConnection={wpConnection}
              sessionPassword={sessionPassword}
              vendors={vendors}
              editingPage={editingPage}
              upgradeSeed={upgradeSeed}
              onPageSaved={(id) => setEditingPageId(id)}
              onGoToWordPress={() => setSection('wordpress')}
              onGoToBrand={() => setSection('brand')}
              onGoToUpgradeWp={() => setSection('wp_pages')}
              onNotify={notify}
            />
          </div>

          {section === 'wp_builder' && (
            <WordPressReplicaBuilderView
              brandProfile={brandProfile}
              wpConnection={wpConnection}
              sessionPassword={sessionPassword}
              savedPages={pages}
              onGoToWordPress={() => setSection('wordpress')}
              onNotify={notify}
            />
          )}

          {section === 'wp_pages' && (
            <UpgradeWordPressPagesView
              brandProfile={brandProfile}
              wpConnection={wpConnection}
              sessionPassword={sessionPassword}
              onStartUpgradeInStudio={handleStartUpgradeInStudio}
              onGoToWordPress={() => setSection('wordpress')}
              onNotify={notify}
            />
          )}

          {section === 'pages' && (
            <DraftPagesView
              pages={pages}
              onStartNewPage={handleStartNewPage}
              onOpenPage={handleOpenPage}
              onNotify={notify}
            />
          )}

          {section === 'vendors' && (
            <VendorsView uid={user.uid} vendors={vendors} pages={pages} onNotify={notify} />
          )}
        </main>
      </div>

      {/* Non-Blocking Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg border border-slate-800 flex items-center gap-3 text-xs">
          {toast.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : null}
          <span className="leading-relaxed">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white ml-1"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
