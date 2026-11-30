import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { saveWpConnection } from '../services/firestoreService';
import type { WpConnection, WpVerificationReport } from '../types';

interface WordPressSetupViewProps {
  uid: string;
  connection: WpConnection | null;
  sessionPassword: string;
  onSessionPasswordChange: (password: string) => void;
  verificationReport: WpVerificationReport | null;
  onVerificationReport: (report: WpVerificationReport) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onProceedToStudio: () => void;
}

const HTACCESS_SNIPPET = `RewriteEngine On
RewriteCond %{HTTP:Authorization} ^(.*)
RewriteRule .* - [e=HTTP_AUTHORIZATION:%1]`;

export function WordPressSetupView({
  uid,
  connection,
  sessionPassword,
  onSessionPasswordChange,
  verificationReport,
  onVerificationReport,
  onNotify,
  onProceedToStudio,
}: WordPressSetupViewProps) {
  const [siteUrl, setSiteUrl] = useState(connection?.siteUrl || '');
  const [username, setUsername] = useState(connection?.username || '');
  const [appPassword, setAppPassword] = useState(
    sessionPassword || connection?.appPassword || ''
  );
  const [savePasswordInCloud, setSavePasswordInCloud] = useState(
    connection?.savePasswordInCloud ?? true
  );
  const [showPassword, setShowPassword] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isTestingDraft, setIsTestingDraft] = useState(false);
  const [draftTestMessage, setDraftTestMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (connection) {
      setSiteUrl((prev) => prev || connection.siteUrl);
      setUsername((prev) => prev || connection.username);
      setSavePasswordInCloud(connection.savePasswordInCloud);
      if (!sessionPassword && connection.appPassword) {
        setAppPassword(connection.appPassword);
        onSessionPasswordChange(connection.appPassword);
      }
    }
  }, [connection]);

  const handlePasswordChange = (val: string) => {
    setAppPassword(val);
    onSessionPasswordChange(val);
  };

  const handleVerifyPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setDraftTestMessage(null);

    if (!siteUrl.trim() || !username.trim() || !appPassword.trim()) {
      setErrorMsg('Please enter your WordPress Site URL, Username, and Application Password.');
      return;
    }

    setIsVerifying(true);
    try {
      const resp = await fetch('/api/wp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: siteUrl.trim(),
          username: username.trim(),
          appPassword: appPassword.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not verify WordPress permissions.');
      }

      const report = data as WpVerificationReport;
      onVerificationReport(report);
      onSessionPasswordChange(appPassword.trim());

      await saveWpConnection(
        uid,
        {
          siteUrl: report.siteUrl,
          username: username.trim(),
          savePasswordInCloud,
          appPassword: savePasswordInCloud ? appPassword.trim() : '',
          siteName: report.siteName || '',
          restApiVerified: report.restApiVerified,
          canEditPages: report.canEditPages,
          canUploadMedia: report.canUploadMedia,
          lastVerifiedAt: report.verifiedAt,
        },
        Boolean(connection)
      );

      if (report.allPassed) {
        onNotify(`Verified all WordPress permissions on ${report.siteName}.`, 'success');
      } else {
        onNotify('Connection saved, but one or more WordPress permissions need attention.', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleRunSafeDraftTest = async () => {
    setErrorMsg(null);
    setDraftTestMessage(null);
    setIsTestingDraft(true);
    try {
      const resp = await fetch('/api/wp/test-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: siteUrl.trim(),
          username: username.trim(),
          appPassword: appPassword.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Safe draft write test failed.');
      }
      setDraftTestMessage(data.message);
      onNotify(data.message, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Draft test failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setIsTestingDraft(false);
    }
  };

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(HTACCESS_SNIPPET);
      onNotify('Copied .htaccess Authorization rule to clipboard.', 'info');
    } catch {
      onNotify('Copy failed — please select and copy the text manually.', 'error');
    }
  };

  const isFullyVerified = Boolean(
    (verificationReport && verificationReport.allPassed) ||
      (connection?.restApiVerified && connection?.canEditPages && connection?.canUploadMedia)
  );

  return (
    <div className="max-w-5xl space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            WordPress Permissions &amp; Connection
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Connect your self-hosted WordPress site with an Application Password and verify every
            REST API permission required to upload logo-cleaned images and create Gutenberg page drafts.
          </p>
        </div>
        {isFullyVerified && (
          <button
            type="button"
            onClick={onProceedToStudio}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Build First Product Page
          </button>
        )}
      </div>

      {/* Step-by-Step WordPress App Password Guide */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs font-mono text-slate-500 mb-2">Step 01</div>
          <h2 className="text-sm font-semibold text-slate-900 mb-1.5">
            Open Your WordPress Profile
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Log in to your WordPress admin dashboard with an <strong>Administrator</strong> or{' '}
            <strong>Editor</strong> account and go to <strong>Users → Profile</strong>.
          </p>
        </div>
        <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs font-mono text-slate-500 mb-2">Step 02</div>
          <h2 className="text-sm font-semibold text-slate-900 mb-1.5">
            Create an Application Password
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Scroll to <strong>Application Passwords</strong>, enter{' '}
            <span className="font-mono text-slate-800">MarquePress Studio</span>, and click{' '}
            <strong>Add New Application Password</strong>.
          </p>
        </div>
        <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs font-mono text-slate-500 mb-2">Step 03</div>
          <h2 className="text-sm font-semibold text-slate-900 mb-1.5">
            Verify Live Permissions Below
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Paste the generated 24-character password below. You can revoke it from WordPress at any
            time without changing your login password.
          </p>
        </div>
      </section>

      {/* Main Two-Column Grid: Credentials Form + Live Permission Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleVerifyPermissions}
          className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Site Credentials</h2>
            {connection?.lastVerifiedAt && (
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                Checked {new Date(connection.lastVerifiedAt).toLocaleDateString()}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wp-site-url" className="block text-xs font-medium text-slate-700">
              WordPress Site URL
            </label>
            <input
              id="wp-site-url"
              type="url"
              required
              placeholder="https://yourdomain.com"
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 font-mono"
            />
            <p className="text-xs text-slate-500">
              Use your root WordPress HTTPS address (do not include /wp-admin).
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wp-username" className="block text-xs font-medium text-slate-700">
              WordPress Username
            </label>
            <input
              id="wp-username"
              type="text"
              required
              placeholder="admin"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wp-app-pass" className="block text-xs font-medium text-slate-700">
              Application Password
            </label>
            <div className="relative">
              <input
                id="wp-app-pass"
                type={showPassword ? 'text' : 'password'}
                required
                placeholder="xxxx xxxx xxxx xxxx xxxx xxxx"
                value={appPassword}
                onChange={(e) => handlePasswordChange(e.target.value)}
                className="w-full pl-3.5 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={savePasswordInCloud}
              onChange={(e) => setSavePasswordInCloud(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span className="text-xs text-slate-600 leading-relaxed">
              Save Application Password in my private owner-only cloud profile so I stay connected
              between sessions (uncheck to keep it in memory for this session only).
            </span>
          </label>

          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {draftTestMessage && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{draftTestMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={isVerifying}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {isVerifying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {isVerifying ? 'Checking Permissions...' : 'Verify Permissions'}
            </button>

            <button
              type="button"
              disabled={isTestingDraft || !siteUrl.trim() || !username.trim() || !appPassword.trim()}
              onClick={handleRunSafeDraftTest}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {isTestingDraft ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileCheck2 className="w-4 h-4" />
              )}
              Run Safe Draft Write Test
            </button>
          </div>
        </form>

        {/* Right Column: Live 4-Point Permissions Diagnostics */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900">Permission Diagnostics</h2>
              <span className="text-xs font-medium text-slate-500">
                {verificationReport
                  ? `${verificationReport.checks.filter((c) => c.passed).length}/${verificationReport.checks.length} Passed`
                  : connection?.restApiVerified
                    ? 'Previously Verified'
                    : 'Not Tested Yet'}
              </span>
            </div>

            {verificationReport ? (
              <div className="divide-y divide-slate-200">
                {verificationReport.checks.map((check) => (
                  <div key={check.id} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {check.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="text-sm font-medium text-slate-900">{check.label}</div>
                          <p className="text-xs text-slate-600 mt-0.5">{check.detail}</p>
                        </div>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                        {check.statusCode ? `HTTP ${check.statusCode}` : check.passed ? 'OK' : 'FAIL'}
                      </span>
                    </div>
                    {check.remediation && (
                      <div className="mt-2 ml-6 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        <strong>Fix:</strong> {check.remediation}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-6 text-center">
                <KeyRound className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
                <p className="text-sm text-slate-700 font-medium">Ready to verify your WordPress site</p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Click <strong>Verify Permissions</strong> to test REST API access,{' '}
                  <span className="font-mono">edit_pages</span>, and{' '}
                  <span className="font-mono">upload_files</span> live.
                </p>
              </div>
            )}
          </div>

          {/* Apache / Firewall Troubleshooting Helper */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Hosting Blocking Authorization Header?
              </h3>
              <button
                type="button"
                onClick={copySnippet}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy .htaccess rule
              </button>
            </div>
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
              Some shared Apache/cPanel hosts strip Basic Auth headers before WordPress sees them.
              If authentication fails with HTTP 401, add this rule to your root{' '}
              <span className="font-mono">.htaccess</span> file:
            </p>
            <pre className="text-xs font-mono text-slate-800 bg-white border border-slate-200 rounded-lg p-3 overflow-x-auto">
              {HTACCESS_SNIPPET}
            </pre>
          </div>
        </div>
      </div>

      {/* Live Recent WordPress Pages Table (Proof of Real Connection) */}
      {verificationReport && verificationReport.recentPages.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Live Pages Detected on {verificationReport.siteName}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Showing recent WordPress pages and drafts returned directly by your site&apos;s REST API.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {verificationReport.recentPages.length} items
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">ID</th>
                  <th className="py-2.5 px-4">Page Title</th>
                  <th className="py-2.5 px-4">WP Status</th>
                  <th className="py-2.5 px-4">Modified</th>
                  <th className="py-2.5 px-6 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {verificationReport.recentPages.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 px-6 font-mono text-xs text-slate-500 tabular-nums">
                      #{p.id}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{p.title}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 capitalize">{p.status}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">
                      {p.modified ? new Date(p.modified).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-2.5 px-6 text-right">
                      <a
                        href={p.editUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                      >
                        Edit in WP
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
