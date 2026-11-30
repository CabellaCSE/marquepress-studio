import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check your Settings > Secrets panel.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function validateAndNormalizeUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('URL is required.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Please enter a valid website URL (for example: https://yourdomain.com).');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase();
  const blockedPatterns = [
    /^localhost$/,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^169\.254\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^0\.0\.0\.0$/,
    /^::1$/,
    /metadata\.google\.internal$/,
    /\.internal$/,
    /\.local$/,
  ];
  if (blockedPatterns.some((rx) => rx.test(host))) {
    throw new Error('Private or local network addresses are not permitted.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function wpBasicAuth(username: string, appPassword: string): string {
  const cleanUser = (username || '').trim();
  const cleanPass = (appPassword || '').trim();
  return `Basic ${Buffer.from(`${cleanUser}:${cleanPass}`).toString('base64')}`;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl || '');
  if (!match) {
    throw new Error('Invalid image format. Expected a base64 encoded PNG, JPEG, or WebP image.');
  }
  return { mimeType: match[1], base64: match[2] };
}

function safeFilename(name: string, mimeType: string): string {
  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  const ext = extMap[mimeType.toLowerCase()] || 'jpg';
  const base = (name || 'product-image')
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'product-image';
  return `${base}.${ext}`;
}

interface WpDiagnosticCheck {
  id: string;
  label: string;
  passed: boolean;
  statusCode: number | null;
  detail: string;
  remediation?: string;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // =========================================================================
  // 1. WordPress Permissions & Diagnostics Proxy
  // =========================================================================

  app.post('/api/wp/verify', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      const auth = wpBasicAuth(username, appPassword);
      const checks: WpDiagnosticCheck[] = [];

      let siteName = '';
      let wpUserDisplayName = '';
      let wpUserRoles: string[] = [];
      let canEditPages = false;
      let canUploadMedia = false;
      let restApiVerified = false;
      let recentPages: Array<{
        id: number;
        title: string;
        status: string;
        modified: string;
        link: string;
        editUrl: string;
      }> = [];

      // Check 1: REST API Discovery (/wp-json/)
      try {
        const rootResp = await fetchWithTimeout(`${siteUrl}/wp-json/`, {
          headers: { Accept: 'application/json', 'User-Agent': 'MarquePressStudio/1.0' },
        });
        if (rootResp.ok) {
          const rootData = (await rootResp.json()) as {
            name?: string;
            namespaces?: string[];
          };
          siteName = rootData.name
            ? cheerio.load(`<span>${rootData.name}</span>`).text().trim()
            : new URL(siteUrl).hostname;
          const hasV2 = Array.isArray(rootData.namespaces) && rootData.namespaces.includes('wp/v2');
          restApiVerified = hasV2;
          checks.push({
            id: 'rest_api',
            label: 'WordPress REST API & HTTPS Reachability',
            passed: hasV2,
            statusCode: rootResp.status,
            detail: hasV2
              ? `Connected to "${siteName}" with wp/v2 namespace enabled.`
              : 'REST API responded, but the wp/v2 namespace was not advertised.',
            remediation: hasV2
              ? undefined
              : 'Check Settings -> Permalinks in WordPress and save "Post name" permalinks to activate wp/v2 routes.',
          });
        } else {
          checks.push({
            id: 'rest_api',
            label: 'WordPress REST API & HTTPS Reachability',
            passed: false,
            statusCode: rootResp.status,
            detail: `Site returned HTTP ${rootResp.status} at /wp-json/.`,
            remediation:
              'Verify your site URL, confirm WordPress permalinks are not set to "Plain", and ensure security plugins are not blocking /wp-json/.',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        checks.push({
          id: 'rest_api',
          label: 'WordPress REST API & HTTPS Reachability',
          passed: false,
          statusCode: null,
          detail: `Could not reach ${siteUrl}/wp-json/ (${msg}).`,
          remediation: 'Confirm the site URL is publicly reachable over HTTPS and does not have a typo.',
        });
      }

      // Check 2: User Authentication & Page Capabilities (/wp-json/wp/v2/users/me?context=edit)
      if (!username || !appPassword) {
        checks.push({
          id: 'user_auth',
          label: 'Application Password & Page Capabilities',
          passed: false,
          statusCode: null,
          detail: 'WordPress Username and Application Password are required to authenticate.',
          remediation: 'Generate an Application Password in WordPress under Users -> Profile -> Application Passwords.',
        });
      } else {
        try {
          const meResp = await fetchWithTimeout(`${siteUrl}/wp-json/wp/v2/users/me?context=edit`, {
            headers: {
              Authorization: auth,
              Accept: 'application/json',
              'User-Agent': 'MarquePressStudio/1.0',
            },
          });
          const meText = await meResp.text();
          let meJson: Record<string, unknown> = {};
          try {
            meJson = JSON.parse(meText);
          } catch {
            // Non-JSON firewall page
          }

          if (meResp.ok) {
            wpUserDisplayName = String(meJson.name || username);
            wpUserRoles = Array.isArray(meJson.roles) ? (meJson.roles as string[]) : [];
            const caps = (meJson.capabilities || {}) as Record<string, boolean>;
            canEditPages = Boolean(caps.edit_pages || wpUserRoles.includes('administrator') || wpUserRoles.includes('editor'));
            canUploadMedia = Boolean(caps.upload_files || wpUserRoles.includes('administrator') || wpUserRoles.includes('editor'));

            checks.push({
              id: 'user_auth',
              label: 'Application Password & Page Capabilities',
              passed: canEditPages,
              statusCode: meResp.status,
              detail: canEditPages
                ? `Authenticated as ${wpUserDisplayName} (${wpUserRoles.join(', ') || 'editor'}). edit_pages granted.`
                : `Authenticated as ${wpUserDisplayName}, but this role lacks edit_pages capability.`,
              remediation: canEditPages
                ? undefined
                : 'Assign this WordPress user the Editor or Administrator role to create and update Pages.',
            });
          } else {
            const wpCode = String(meJson.code || '');
            const wpMsg = String(meJson.message || `HTTP ${meResp.status}`);
            let remediation =
              'Double-check your WordPress username (not display name) and Application Password. If your host uses Apache/CGI, add "SetEnvIf Authorization \"(.*)\" HTTP_AUTHORIZATION=$1" to .htaccess.';
            if (wpCode === 'application_passwords_disabled') {
              remediation = 'Application Passwords are disabled on this WordPress site. Check your security plugin (Wordfence / Solid Security) or wp-config.php.';
            } else if (meResp.status === 403) {
              remediation = 'A firewall (Cloudflare, Wordfence, or ModSecurity) blocked the REST request. Allowlist authenticated /wp-json/wp/v2/ calls.';
            }
            checks.push({
              id: 'user_auth',
              label: 'Application Password & Page Capabilities',
              passed: false,
              statusCode: meResp.status,
              detail: `Authentication rejected (${wpCode || meResp.status}): ${wpMsg}`,
              remediation,
            });
          }
        } catch (err) {
          checks.push({
            id: 'user_auth',
            label: 'Application Password & Page Capabilities',
            passed: false,
            statusCode: null,
            detail: `Request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
            remediation: 'Confirm the site supports HTTPS and allows REST API Basic Auth.',
          });
        }
      }

      // Check 3: Media Library Upload Capability
      if (canUploadMedia) {
        checks.push({
          id: 'media_upload',
          label: 'Media Library Upload Permission',
          passed: true,
          statusCode: 200,
          detail: 'upload_files capability confirmed for uploading logo-cleaned product imagery.',
        });
      } else {
        checks.push({
          id: 'media_upload',
          label: 'Media Library Upload Permission',
          passed: false,
          statusCode: null,
          detail: 'Could not verify upload_files capability until authentication succeeds with Editor/Admin access.',
          remediation: 'Ensure the connected WordPress user has the upload_files capability (Author, Editor, or Administrator).',
        });
      }

      // Check 4: Pages Endpoint Read Access
      if (username && appPassword) {
        try {
          const pagesResp = await fetchWithTimeout(
            `${siteUrl}/wp-json/wp/v2/pages?per_page=10&status=any&orderby=modified&order=desc`,
            {
              headers: {
                Authorization: auth,
                Accept: 'application/json',
                'User-Agent': 'MarquePressStudio/1.0',
              },
            }
          );
          if (pagesResp.ok) {
            const rawPages = (await pagesResp.json()) as Array<{
              id: number;
              title?: { rendered?: string };
              status?: string;
              modified?: string;
              link?: string;
            }>;
            recentPages = (Array.isArray(rawPages) ? rawPages : []).map((p) => ({
              id: p.id,
              title: (p.title?.rendered || '(Untitled)').replace(/&#8211;/g, '–').replace(/&#038;/g, '&'),
              status: p.status || 'draft',
              modified: p.modified || '',
              link: p.link || `${siteUrl}/?page_id=${p.id}`,
              editUrl: `${siteUrl}/wp-admin/post.php?post=${p.id}&action=edit`,
            }));
            checks.push({
              id: 'pages_read',
              label: 'WordPress Pages & Drafts Read Access',
              passed: true,
              statusCode: pagesResp.status,
              detail: `Readable! Found ${recentPages.length} recent page${recentPages.length === 1 ? '' : 's'} (including drafts).`,
            });
          } else {
            checks.push({
              id: 'pages_read',
              label: 'WordPress Pages & Drafts Read Access',
              passed: false,
              statusCode: pagesResp.status,
              detail: `Pages endpoint returned HTTP ${pagesResp.status}.`,
              remediation: 'Confirm the WordPress REST API Pages endpoint is enabled and not restricted by a plugin.',
            });
          }
        } catch (err) {
          checks.push({
            id: 'pages_read',
            label: 'WordPress Pages & Drafts Read Access',
            passed: false,
            statusCode: null,
            detail: `Failed to query pages: ${err instanceof Error ? err.message : 'Unknown error'}`,
          });
        }
      } else {
        checks.push({
          id: 'pages_read',
          label: 'WordPress Pages & Drafts Read Access',
          passed: false,
          statusCode: null,
          detail: 'Waiting for credentials to query WordPress pages.',
        });
      }

      return res.json({
        siteUrl,
        siteName,
        wpUserDisplayName,
        wpUserRoles,
        restApiVerified,
        canEditPages,
        canUploadMedia,
        allPassed: checks.every((c) => c.passed),
        checks,
        recentPages,
        verifiedAt: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to verify WordPress connection.',
      });
    }
  });

  // Safe Write + Cleanup Verification Test
  app.post('/api/wp/test-draft', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress username and Application Password are required.' });
      }
      const auth = wpBasicAuth(username, appPassword);

      const createResp = await fetchWithTimeout(`${siteUrl}/wp-json/wp/v2/pages`, {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'MarquePressStudio/1.0',
        },
        body: JSON.stringify({
          title: 'MarquePress Permission Check (Temporary)',
          content: '<!-- wp:paragraph --><p>Automated draft write check from MarquePress Studio.</p><!-- /wp:paragraph -->',
          status: 'draft',
        }),
      });

      const createdText = await createResp.text();
      if (!createResp.ok) {
        return res.status(createResp.status).json({
          error: `WordPress rejected draft creation (HTTP ${createResp.status}): ${createdText.slice(0, 300)}`,
        });
      }

      const created = JSON.parse(createdText) as { id: number };
      // Immediately trash the temporary test page so we leave zero clutter
      let cleanedUp = false;
      try {
        const delResp = await fetchWithTimeout(`${siteUrl}/wp-json/wp/v2/pages/${created.id}`, {
          method: 'DELETE',
          headers: {
            Authorization: auth,
            Accept: 'application/json',
            'User-Agent': 'MarquePressStudio/1.0',
          },
        });
        cleanedUp = delResp.ok;
      } catch {
        cleanedUp = false;
      }

      return res.json({
        success: true,
        testPageId: created.id,
        cleanedUp,
        message: cleanedUp
          ? `Confirmed! Created test draft #${created.id} and cleanly removed it.`
          : `Created test draft #${created.id} successfully (please delete it manually in WordPress Trash if visible).`,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Draft write test failed.',
      });
    }
  });

  // Upload cleaned image to WordPress Media Library
  app.post('/api/wp/media', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword, dataUrl, filename, altText, caption } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress credentials are required to upload media.' });
      }
      const { mimeType, base64 } = parseDataUrl(dataUrl);
      const buffer = Buffer.from(base64, 'base64');
      const finalName = safeFilename(filename, mimeType);
      const auth = wpBasicAuth(username, appPassword);

      const uploadResp = await fetchWithTimeout(
        `${siteUrl}/wp-json/wp/v2/media`,
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': mimeType,
            'Content-Disposition': `attachment; filename="${finalName}"`,
            Accept: 'application/json',
            'User-Agent': 'MarquePressStudio/1.0',
          },
          body: buffer,
        },
        30000
      );

      const uploadText = await uploadResp.text();
      if (!uploadResp.ok) {
        return res.status(uploadResp.status).json({
          error: `WordPress Media upload failed (HTTP ${uploadResp.status}): ${uploadText.slice(0, 300)}`,
        });
      }

      const uploaded = JSON.parse(uploadText) as { id: number; source_url: string };

      // Attach clean brand alt text and caption (non-fatal if update fails)
      if (altText || caption) {
        try {
          await fetchWithTimeout(`${siteUrl}/wp-json/wp/v2/media/${uploaded.id}`, {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'User-Agent': 'MarquePressStudio/1.0',
            },
            body: JSON.stringify({
              alt_text: String(altText || '').slice(0, 200),
              caption: String(caption || '').slice(0, 250),
            }),
          });
        } catch {
          // Ignore optional metadata patch error
        }
      }

      return res.json({
        wpMediaId: uploaded.id,
        wpSourceUrl: uploaded.source_url,
        altText: String(altText || ''),
        caption: String(caption || ''),
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Media upload failed.',
      });
    }
  });

  // Create or update a WordPress Gutenberg Page (defaulting to Draft)
  app.post('/api/wp/pages/push', async (req, res) => {
    try {
      const {
        siteUrl: rawSiteUrl,
        username,
        appPassword,
        wpPageId,
        title,
        slug,
        content,
        status = 'draft',
        featuredMediaId,
        template,
      } = req.body ?? {};

      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress credentials are required to push a page.' });
      }
      if (!title || !content) {
        return res.status(400).json({ error: 'Page title and Gutenberg content are required.' });
      }

      const allowedStatus = status === 'publish' ? 'publish' : 'draft';
      const auth = wpBasicAuth(username, appPassword);
      let effectiveIsUpdate = typeof wpPageId === 'number' && wpPageId > 0;
      let createdFreshReason = '';

      // If updating an existing WordPress page ID, verify it still exists, is NOT in Trash,
      // and has NOT been taken over by Elementor (which overrides Gutenberg post_content and strips <style>).
      if (effectiveIsUpdate) {
        try {
          const checkResp = await fetchWithTimeout(
            `${siteUrl}/wp-json/wp/v2/pages/${wpPageId}?context=edit`,
            {
              headers: {
                Authorization: auth,
                Accept: 'application/json',
                'User-Agent': 'MarquePressStudio/1.0',
              },
            },
            10000
          );
          if (!checkResp.ok) {
            effectiveIsUpdate = false;
            createdFreshReason = `Previous Page #${wpPageId} was deleted — created a clean new page instead.`;
          } else {
            const existingPage = (await checkResp.json()) as {
              status?: string;
              meta?: Record<string, unknown>;
              content?: { rendered?: string; raw?: string };
            };
            const isTrashed = existingPage.status === 'trash';
            const isElementorOwned =
              existingPage.meta?._elementor_edit_mode === 'builder' ||
              /data-elementor-type=["']wp-page["']/i.test(existingPage.content?.rendered || '');
            if (isTrashed || isElementorOwned) {
              effectiveIsUpdate = false;
              createdFreshReason = isTrashed
                ? `Previous Page #${wpPageId} was in Trash — created a clean new page instead.`
                : `Previous Page #${wpPageId} was converted to Elementor — created a clean new Gutenberg page instead so Hover-to-Reveal Spec Sheets work.`;
            }
          }
        } catch {
          // If pre-check fails transiently, proceed with update attempt
        }
      }

      const endpoint = effectiveIsUpdate
        ? `${siteUrl}/wp-json/wp/v2/pages/${wpPageId}`
        : `${siteUrl}/wp-json/wp/v2/pages`;

      const payload: Record<string, unknown> = {
        title: String(title).slice(0, 200),
        content: String(content),
        status: allowedStatus,
      };
      if (slug) {
        payload.slug = String(slug).slice(0, 160);
      }
      if (typeof featuredMediaId === 'number' && featuredMediaId >= 0) {
        payload.featured_media = featuredMediaId;
      }
      // Do not force Elementor's full-bleed template onto pure Gutenberg pages (causes 1920px oversized photos)
      if (
        typeof template === 'string' &&
        template.trim() &&
        !/^elementor_(header_footer|canvas)$/i.test(template.trim())
      ) {
        payload.template = template.trim().slice(0, 120);
      } else if (!effectiveIsUpdate) {
        payload.template = '';
      }

      let pushResp = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'MarquePressStudio/1.0',
          },
          body: JSON.stringify(payload),
        },
        25000
      );

      let respText = await pushResp.text();
      // If WordPress rejected an unsupported template slug, automatically retry without template
      if (!pushResp.ok && payload.template && /template/i.test(respText)) {
        delete payload.template;
        pushResp = await fetchWithTimeout(
          endpoint,
          {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'User-Agent': 'MarquePressStudio/1.0',
            },
            body: JSON.stringify(payload),
          },
          25000
        );
        respText = await pushResp.text();
      }
      if (!pushResp.ok) {
        return res.status(pushResp.status).json({
          error: `WordPress page sync failed (HTTP ${pushResp.status}): ${respText.slice(0, 320)}`,
        });
      }

      const page = JSON.parse(respText) as {
        id: number;
        link?: string;
        status?: string;
        slug?: string;
      };

      return res.json({
        wpPageId: page.id,
        wpStatus: page.status || allowedStatus,
        wpSlug: page.slug || slug || '',
        wpEditUrl: `${siteUrl}/wp-admin/post.php?post=${page.id}&action=edit`,
        wpPreviewUrl: page.link || `${siteUrl}/?page_id=${page.id}&preview=true`,
        createdFreshReason,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to push page to WordPress.',
      });
    }
  });

  // Push an item directly as a native WooCommerce Product (for ShopLentor / WL: Product Grid - Luxury)
  // Tries WooCommerce REST v3 first (sets native Product Image + Product Gallery thumbnails + SKU + Category),
  // and automatically falls back to /wp-json/wp/v2/product using the same WordPress Application Password.
  app.post('/api/wp/woo-products/push', async (req, res) => {
    try {
      const {
        siteUrl: rawSiteUrl,
        username,
        appPassword,
        categoryName = '',
        status = 'draft',
        product,
      } = req.body ?? {};

      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress credentials are required to push WooCommerce products.' });
      }
      if (!product || !product.name) {
        return res.status(400).json({ error: 'Product name is required.' });
      }

      const allowedStatus = status === 'publish' ? 'publish' : 'draft';
      const auth = wpBasicAuth(username, appPassword);
      const headers = {
        Authorization: auth,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'MarquePressStudio/1.0',
      };

      const cleanCatName = String(categoryName || '').trim().slice(0, 100);
      let categoryId = 0;

      // 1. Resolve or create the WooCommerce Product Category via /wp-json/wp/v2/product_cat
      if (cleanCatName) {
        try {
          const searchResp = await fetchWithTimeout(
            `${siteUrl}/wp-json/wp/v2/product_cat?per_page=50&search=${encodeURIComponent(cleanCatName)}`,
            { headers },
            12000
          );
          if (searchResp.ok) {
            const cats = (await searchResp.json()) as Array<{ id: number; name?: string }>;
            const exact = cats.find(
              (c) => String(c.name || '').trim().toLowerCase() === cleanCatName.toLowerCase()
            );
            if (exact?.id) {
              categoryId = exact.id;
            }
          }
          if (!categoryId) {
            const createCatResp = await fetchWithTimeout(
              `${siteUrl}/wp-json/wp/v2/product_cat`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify({ name: cleanCatName }),
              },
              12000
            );
            if (createCatResp.ok) {
              const createdCat = (await createCatResp.json()) as { id?: number };
              if (createdCat?.id) categoryId = createdCat.id;
            } else {
              const errJson = (await createCatResp.json().catch(() => null)) as {
                data?: { term_id?: number };
              } | null;
              if (errJson?.data?.term_id) {
                categoryId = errJson.data.term_id;
              }
            }
          }
        } catch {
          // Proceed without category if taxonomy lookup fails transiently
        }
      }

      const mainMediaId = typeof product.mainMediaId === 'number' && product.mainMediaId > 0 ? product.mainMediaId : 0;
      const galleryMediaIds: number[] = Array.isArray(product.galleryMediaIds)
        ? product.galleryMediaIds.filter((id: unknown): id is number => typeof id === 'number' && id > 0)
        : [];
      const allMediaIds = [
        ...(mainMediaId ? [mainMediaId] : []),
        ...galleryMediaIds.filter((id) => id !== mainMediaId),
      ].slice(0, 8);

      const cleanName = String(product.name).trim().slice(0, 200);
      const cleanSku = String(product.sku || '').trim().slice(0, 80);
      const cleanShortDesc = String(product.shortDescription || '').trim().slice(0, 500);
      const cleanFullDesc = String(product.description || '').trim();
      const rawPrice = String(product.price || '').replace(/[^0-9.]/g, '').trim();

      // 2. Try native WooCommerce REST API v3 (attaches full Product Gallery + SKU + Price natively!)
      try {
        const wcPayload: Record<string, unknown> = {
          name: cleanName,
          type: 'simple',
          status: allowedStatus,
          description: cleanFullDesc,
          short_description: cleanShortDesc,
        };
        if (cleanSku) wcPayload.sku = cleanSku;
        if (rawPrice) wcPayload.regular_price = rawPrice;
        if (categoryId > 0) wcPayload.categories = [{ id: categoryId }];
        if (allMediaIds.length > 0) {
          wcPayload.images = allMediaIds.map((id) => ({ id }));
        }

        let wcResp = await fetchWithTimeout(
          `${siteUrl}/wp-json/wc/v3/products`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(wcPayload),
          },
          20000
        );

        // If SKU already exists on site, retry without SKU collision so creation still succeeds cleanly
        if (!wcResp.ok && wcResp.status === 400 && cleanSku) {
          const errBody = await wcResp.text();
          if (/sku|duplicate|invalid/i.test(errBody)) {
            delete wcPayload.sku;
            wcResp = await fetchWithTimeout(
              `${siteUrl}/wp-json/wc/v3/products`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify(wcPayload),
              },
              20000
            );
          }
        }

        if (wcResp.ok) {
          const created = (await wcResp.json()) as {
            id: number;
            permalink?: string;
            status?: string;
            images?: Array<{ id: number }>;
          };
          return res.json({
            mode: 'wc_v3',
            wpProductId: created.id,
            wpStatus: created.status || allowedStatus,
            wpProductUrl: created.permalink || `${siteUrl}/?p=${created.id}&preview=true`,
            wpEditUrl: `${siteUrl}/wp-admin/post.php?post=${created.id}&action=edit`,
            categoryId,
            categoryName: cleanCatName,
            galleryCount: Math.max(0, (created.images?.length || allMediaIds.length) - 1),
            galleryNativeAttached: true,
          });
        }
      } catch {
        // Fall through to core WP /wp/v2/product endpoint
      }

      // 3. Fallback: Core WordPress REST API /wp-json/wp/v2/product (works with WP App Password!)
      const galleryShortcode =
        allMediaIds.length > 1
          ? `\n\n<h3>Product Photos &amp; Views</h3>\n[gallery ids="${allMediaIds.join(',')}" link="file" columns="4" size="medium"]`
          : '';
      const wpContent = `${cleanFullDesc}${galleryShortcode}`;

      const wpProdPayload: Record<string, unknown> = {
        title: cleanName,
        status: allowedStatus,
        content: wpContent,
        excerpt: cleanShortDesc,
      };
      if (mainMediaId > 0) wpProdPayload.featured_media = mainMediaId;
      if (categoryId > 0) wpProdPayload.product_cat = [categoryId];

      const wpResp = await fetchWithTimeout(
        `${siteUrl}/wp-json/wp/v2/product`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(wpProdPayload),
        },
        20000
      );

      const wpText = await wpResp.text();
      if (!wpResp.ok) {
        return res.status(wpResp.status).json({
          error: `WooCommerce product push failed (HTTP ${wpResp.status}): ${wpText.slice(0, 300)}`,
        });
      }

      const wpCreated = JSON.parse(wpText) as { id: number; link?: string; status?: string };
      return res.json({
        mode: 'wp_v2',
        wpProductId: wpCreated.id,
        wpStatus: wpCreated.status || allowedStatus,
        wpProductUrl: wpCreated.link || `${siteUrl}/?p=${wpCreated.id}&preview=true`,
        wpEditUrl: `${siteUrl}/wp-admin/post.php?post=${wpCreated.id}&action=edit`,
        categoryId,
        categoryName: cleanCatName,
        galleryCount: Math.max(0, allMediaIds.length - 1),
        galleryNativeAttached: false,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to push WooCommerce product.',
      });
    }
  });

  // List existing WordPress pages so user can browse, upgrade, or rebuild them
  app.post('/api/wp/pages/list', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword, search } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress credentials are required to list pages.' });
      }
      const auth = wpBasicAuth(username, appPassword);
      const searchParam = search ? `&search=${encodeURIComponent(String(search).trim().slice(0, 100))}` : '';
      const url = `${siteUrl}/wp-json/wp/v2/pages?per_page=100&status=publish,draft,private,pending&orderby=modified&order=desc${searchParam}`;

      const resp = await fetchWithTimeout(
        url,
        {
          headers: {
            Authorization: auth,
            Accept: 'application/json',
            'User-Agent': 'MarquePressStudio/1.0',
          },
        },
        20000
      );

      if (!resp.ok) {
        const errText = await resp.text();
        return res.status(resp.status).json({
          error: `Could not list WordPress pages (HTTP ${resp.status}): ${errText.slice(0, 250)}`,
        });
      }

      const rawPages = (await resp.json()) as Array<{
        id: number;
        slug?: string;
        status?: string;
        modified?: string;
        link?: string;
        title?: { rendered?: string };
        excerpt?: { rendered?: string };
        content?: { rendered?: string };
      }>;

      const pages = rawPages.map((p) => {
        const renderedHtml = p.content?.rendered || '';
        const builderHint: 'Elementor' | 'Gutenberg' | 'Classic' = /elementor-/i.test(renderedHtml)
          ? 'Elementor'
          : /wp-block-/i.test(renderedHtml)
            ? 'Gutenberg'
            : 'Classic';
        const cleanTitle = cheerio
          .load(`<span>${p.title?.rendered || `Page #${p.id}`}</span>`)
          .text()
          .trim();
        const cleanExcerpt = cheerio
          .load(p.excerpt?.rendered || renderedHtml)
          .text()
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180);

        return {
          id: p.id,
          title: cleanTitle || `Untitled Page #${p.id}`,
          slug: p.slug || '',
          status: p.status || 'publish',
          modified: p.modified || '',
          link: p.link || `${siteUrl}/?page_id=${p.id}`,
          editUrl: `${siteUrl}/wp-admin/post.php?post=${p.id}&action=edit`,
          excerpt: cleanExcerpt,
          builderHint,
        };
      });

      return res.json({ pages });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load existing WordPress pages.',
      });
    }
  });

  // Fetch and parse a single existing WordPress page (by wpPageId OR site pageUrl) for upgrading/rebuilding
  app.post('/api/wp/pages/fetch', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword, wpPageId, pageUrl } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      if (!username || !appPassword) {
        return res.status(400).json({ error: 'WordPress credentials are required to load an existing page.' });
      }
      const auth = wpBasicAuth(username, appPassword);
      const headers = {
        Authorization: auth,
        Accept: 'application/json',
        'User-Agent': 'MarquePressStudio/1.0',
      };

      type WpPagePayload = {
        id: number;
        slug?: string;
        status?: string;
        link?: string;
        title?: { rendered?: string; raw?: string };
        content?: { rendered?: string; raw?: string };
      };

      let pageData: WpPagePayload | null = null;

      if (typeof wpPageId === 'number' && wpPageId > 0) {
        const resp = await fetchWithTimeout(
          `${siteUrl}/wp-json/wp/v2/pages/${wpPageId}?context=edit`,
          { headers },
          18000
        );
        if (resp.ok) {
          pageData = (await resp.json()) as WpPagePayload;
        } else {
          const fallbackResp = await fetchWithTimeout(
            `${siteUrl}/wp-json/wp/v2/pages/${wpPageId}`,
            { headers },
            18000
          );
          if (!fallbackResp.ok) {
            return res.status(fallbackResp.status).json({
              error: `WordPress could not load page #${wpPageId} (HTTP ${fallbackResp.status}).`,
            });
          }
          pageData = (await fallbackResp.json()) as WpPagePayload;
        }
      } else if (pageUrl) {
        const targetPageUrl = validateAndNormalizeUrl(pageUrl);
        const parsed = new URL(targetPageUrl);
        const segments = parsed.pathname.split('/').filter(Boolean);
        const lastSlug = segments[segments.length - 1] || '';

        if (lastSlug) {
          const slugResp = await fetchWithTimeout(
            `${siteUrl}/wp-json/wp/v2/pages?slug=${encodeURIComponent(lastSlug)}&status=publish,draft,private,pending`,
            { headers },
            15000
          );
          if (slugResp.ok) {
            const list = (await slugResp.json()) as WpPagePayload[];
            if (Array.isArray(list) && list.length > 0) {
              pageData = list[0];
            }
          }
        }
        if (!pageData) {
          return res.status(404).json({
            error: `Could not find a WordPress Page matching "${targetPageUrl}". Pick a page from your WordPress Pages list instead.`,
          });
        }
      } else {
        return res.status(400).json({ error: 'Provide either a WordPress page ID or page URL.' });
      }

      const rawHtml = pageData.content?.rendered || pageData.content?.raw || '';
      const builderHint: 'Elementor' | 'Gutenberg' | 'Classic' = /elementor-/i.test(rawHtml)
        ? 'Elementor'
        : /wp-block-/i.test(rawHtml)
          ? 'Gutenberg'
          : 'Classic';

      const cleanTitle = cheerio
        .load(`<span>${pageData.title?.rendered || pageData.title?.raw || `Page #${pageData.id}`}</span>`)
        .text()
        .trim();

      const $ = cheerio.load(rawHtml || '<div></div>');

      const resolveWpImg = (src?: string) => {
        if (!src) return '';
        const cleaned = src.trim();
        if (!cleaned || cleaned.startsWith('data:') || /\.svg(\?|$)/i.test(cleaned)) return '';
        if (/emoji|gravatar|spinner|pixel|logo_red/i.test(cleaned)) return '';
        try {
          const abs = new URL(cleaned, siteUrl).toString();
          return /^https?:\/\//i.test(abs) ? abs : '';
        } catch {
          return '';
        }
      };

      // Extract structured cards/columns/sections with images + headings + descriptions
      const extractedItems: Array<{
        id: string;
        included: boolean;
        modelNumber: string;
        originalName: string;
        rebrandedName: string;
        description: string;
        features: string[];
        price: string;
        imageUrl: string;
        alternateImageUrls: string[];
        wpMediaId: number;
        wpSourceUrl: string;
        cleaned: boolean;
      }> = [];

      const seenImgUrls = new Set<string>();

      const pushExtractedBlock = (
        heading: string,
        desc: string,
        bullets: string[],
        imgUrl: string,
        priceText = ''
      ) => {
        const cleanHeading = heading.replace(/\s+/g, ' ').trim();
        const cleanDesc = desc.replace(/\s+/g, ' ').trim();
        if (!cleanHeading && !cleanDesc && !imgUrl) return;
        if (imgUrl && seenImgUrls.has(imgUrl) && !cleanHeading) return;
        if (imgUrl) seenImgUrls.add(imgUrl);

        const modelNumber = extractModelNumber(`${cleanHeading} ${cleanDesc}`);
        const priceMatch = `${cleanHeading} ${cleanDesc} ${priceText}`.match(/\$[\d,]+(?:\.\d{2})?/);

        extractedItems.push({
          id: `wp_sec_${extractedItems.length + 1}`,
          included: true,
          modelNumber,
          originalName: (cleanHeading || `Section ${extractedItems.length + 1}`).slice(0, 160),
          rebrandedName: (cleanHeading || `Section ${extractedItems.length + 1}`).slice(0, 160),
          description: cleanDesc.slice(0, 550),
          features: bullets.slice(0, 6).map((b) => b.slice(0, 160)),
          price: priceMatch ? priceMatch[0] : '',
          imageUrl: imgUrl,
          alternateImageUrls: imgUrl ? [imgUrl] : [],
          wpMediaId: 0,
          wpSourceUrl: imgUrl.startsWith(siteUrl) ? imgUrl : '',
          cleaned: false,
        });
      };

      // 1. Try Gutenberg columns / Elementor columns / figure blocks first
      const blockContainers = $(
        '.wp-block-column, .elementor-column, .elementor-widget-image-box, .wp-block-media-text, article, .product, figure.wp-block-image'
      );

      blockContainers.each((_, el) => {
        if (extractedItems.length >= 24) return;
        const $el = $(el);
        // Skip outer wrapper containers that hold multiple inner columns
        if ($el.find('.wp-block-column, .elementor-column').length > 0) return;

        const imgEl = $el.find('img').first();
        const imgUrl = resolveWpImg(
          imgEl.attr('src') || imgEl.attr('data-src') || imgEl.attr('data-lazy-src')
        );
        const heading =
          $el.find('h2, h3, h4, h5, figcaption, .elementor-image-box-title').first().text() ||
          imgEl.attr('alt') ||
          '';
        const paras: string[] = [];
        $el.find('p').each((__, pEl) => {
          const t = $(pEl).text().replace(/\s+/g, ' ').trim();
          if (t && t.length >= 8 && t !== heading.trim()) paras.push(t);
        });
        const bullets: string[] = [];
        $el.find('li').each((__, liEl) => {
          const t = $(liEl).text().replace(/\s+/g, ' ').trim();
          if (t && t.length >= 4) bullets.push(t);
        });

        if (imgUrl || (heading.trim().length >= 3 && (paras.length > 0 || bullets.length > 0))) {
          pushExtractedBlock(heading, paras.join(' '), bullets, imgUrl);
        }
      });

      // 2. Capture any remaining content images on the page not yet added
      $('img').each((_, imgEl) => {
        if (extractedItems.length >= 24) return;
        const $img = $(imgEl);
        const wAttr = Number($img.attr('width') || 0);
        if (wAttr > 0 && wAttr < 140) return;
        const imgUrl = resolveWpImg(
          $img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy-src')
        );
        if (!imgUrl || seenImgUrls.has(imgUrl)) return;
        const alt = ($img.attr('alt') || '').trim();
        pushExtractedBlock(alt || `Photo ${extractedItems.length + 1}`, '', [], imgUrl);
      });

      // Collect clean plain text of the full page for AI context
      $('script, style, noscript, iframe, svg').remove();
      const textChunks: string[] = [];
      $('h1, h2, h3, h4, p, li').each((_, el) => {
        const t = $(el).text().replace(/\s+/g, ' ').trim();
        if (t.length >= 4 && !textChunks.includes(t) && textChunks.length < 80) {
          textChunks.push(t);
        }
      });
      const fullPlainCopy = textChunks.join('\n').slice(0, 9000);

      // If no visual blocks/images were found, create 1 editable text/hero item from the page copy
      if (extractedItems.length === 0) {
        extractedItems.push({
          id: 'wp_sec_1',
          included: true,
          modelNumber: '',
          originalName: cleanTitle,
          rebrandedName: cleanTitle,
          description: textChunks.slice(0, 3).join(' ').slice(0, 500),
          features: textChunks.slice(3, 8).map((s) => s.slice(0, 160)),
          price: '',
          imageUrl: '',
          alternateImageUrls: [],
          wpMediaId: 0,
          wpSourceUrl: '',
          cleaned: false,
        });
      }

      return res.json({
        wpPageId: pageData.id,
        title: cleanTitle,
        slug: pageData.slug || '',
        status: pageData.status || 'publish',
        link: pageData.link || `${siteUrl}/?page_id=${pageData.id}`,
        editUrl: `${siteUrl}/wp-admin/post.php?post=${pageData.id}&action=edit`,
        builderHint,
        originalCopy: fullPlainCopy,
        pageType: extractedItems.length > 1 ? 'collection' : 'single',
        items: extractedItems,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch existing WordPress page.',
      });
    }
  });

  // Auto-discover the user's own site logo from their connected WordPress site
  app.post('/api/wp/fetch-logo', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'MarquePressStudio/1.0',
      };
      if (username && appPassword) {
        headers.Authorization = wpBasicAuth(username, appPassword);
      }

      let logoUrl = '';
      let logoWpMediaId = 0;
      let siteName = '';

      // 1. Check /wp-json/ for site_logo (media ID) or site_icon_url
      try {
        const rootResp = await fetchWithTimeout(`${siteUrl}/wp-json/`, { headers }, 12000);
        if (rootResp.ok) {
          const rootData = (await rootResp.json()) as {
            name?: string;
            site_logo?: number;
            site_icon_url?: string;
          };
          siteName = rootData.name
            ? cheerio.load(`<span>${rootData.name}</span>`).text().trim()
            : '';
          if (typeof rootData.site_logo === 'number' && rootData.site_logo > 0) {
            const mediaResp = await fetchWithTimeout(
              `${siteUrl}/wp-json/wp/v2/media/${rootData.site_logo}`,
              { headers },
              12000
            );
            if (mediaResp.ok) {
              const mediaData = (await mediaResp.json()) as { id?: number; source_url?: string };
              if (mediaData.source_url) {
                logoUrl = mediaData.source_url;
                logoWpMediaId = mediaData.id || rootData.site_logo;
              }
            }
          }
          if (!logoUrl && rootData.site_icon_url) {
            logoUrl = rootData.site_icon_url;
          }
        }
      } catch {
        // Fall through to HTML logo inspection
      }

      // 2. Fallback: inspect homepage HTML for WordPress custom-logo / Astra logo
      if (!logoUrl) {
        try {
          const homeResp = await fetchWithTimeout(
            siteUrl,
            {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'text/html,*/*;q=0.8',
              },
            },
            12000
          );
          if (homeResp.ok) {
            const html = await homeResp.text();
            const $ = cheerio.load(html);
            const logoImg = $(
              'img.custom-logo, .site-logo img, header img[class*="logo"], .elementor-widget-theme-site-logo img, .ast-site-identity img'
            ).first();
            const src = logoImg.attr('src') || logoImg.attr('data-src') || '';
            if (src && !src.startsWith('data:')) {
              logoUrl = new URL(src, siteUrl).toString();
            }
          }
        } catch {
          // ignore
        }
      }

      if (!logoUrl) {
        return res.status(404).json({
          error: 'Could not auto-detect a site logo on your WordPress site. You can upload your logo file directly instead.',
        });
      }

      return res.json({
        logoUrl,
        logoWpMediaId,
        siteName,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to fetch WordPress site logo.',
      });
    }
  });

  // Analyze the user's live WordPress website (homepage + existing product pages)
  // so generated pages automatically match the site's accent color, typography, header layout,
  // and full-width page template.
  app.post('/api/wp/analyze-site', async (req, res) => {
    try {
      const siteUrl = validateAndNormalizeUrl(String(req.body?.siteUrl || ''));
      const origin = new URL(siteUrl).origin;
      const browserHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      };

      let siteName = '';
      let accentColor = '';
      let headingColor = '';
      let bodyColor = '';
      let surfaceColor = '';
      let hasTransparentHeader = false;
      let usesAstra = false;
      let usesElementor = false;
      let recommendedTemplate = '';
      const analyzedUrls: string[] = [];

      // 1. Read /wp-json/ for decoded site name
      try {
        const rootResp = await fetchWithTimeout(
          `${siteUrl}/wp-json/`,
          { headers: { Accept: 'application/json' } },
          10000
        );
        if (rootResp.ok) {
          const rootData = (await rootResp.json()) as { name?: string };
          if (rootData.name) {
            siteName = cheerio.load(`<span>${rootData.name}</span>`).text().trim();
          }
        }
      } catch {
        // Non-fatal
      }

      const inspectHtml = (html: string, url: string) => {
        analyzedUrls.push(url);
        const $ = cheerio.load(html);
        const bodyClass = ($('body').attr('class') || '').toLowerCase();

        if (!usesAstra && (/astra|ast-/i.test(bodyClass) || /--ast-global-color/i.test(html))) {
          usesAstra = true;
        }
        if (!usesElementor && (/elementor/i.test(bodyClass) || /elementor-kit/i.test(html))) {
          usesElementor = true;
        }
        if (!hasTransparentHeader && /ast-theme-transparent-header|transparent-header/i.test(bodyClass)) {
          hasTransparentHeader = true;
        }
        if (!recommendedTemplate && /page-template-elementor_header_footer/i.test(bodyClass)) {
          recommendedTemplate = 'elementor_header_footer';
        } else if (!recommendedTemplate && /page-template-elementor_canvas/i.test(bodyClass)) {
          recommendedTemplate = 'elementor_header_footer';
        }

        // Extract Astra global color palette CSS variables
        const astra0 = html.match(/--ast-global-color-0\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const astra2 = html.match(/--ast-global-color-2\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const astra3 = html.match(/--ast-global-color-3\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const astra5 = html.match(/--ast-global-color-5\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const elemPrimary = html.match(/--e-global-color-primary\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const elemAccent = html.match(/--e-global-color-accent\s*:\s*(#[0-9a-fA-F]{6})\b/);
        const elemText = html.match(/--e-global-color-text\s*:\s*(#[0-9a-fA-F]{6})\b/);

        if (!accentColor) {
          accentColor = (astra0?.[1] || elemAccent?.[1] || elemPrimary?.[1] || '').toLowerCase();
        }
        if (!headingColor) {
          headingColor = (astra2?.[1] || '').toLowerCase();
        }
        if (!bodyColor) {
          bodyColor = (astra3?.[1] || elemText?.[1] || '').toLowerCase();
        }
        if (!surfaceColor) {
          surfaceColor = (astra5?.[1] || '').toLowerCase();
        }

        // Collect internal product/category links from navigation to inspect existing showroom pages
        const candidateLinks: string[] = [];
        $('header a[href], nav a[href]').each((_, el) => {
          const href = ($(el).attr('href') || '').trim();
          if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
          try {
            const abs = new URL(href, origin);
            if (abs.origin !== origin) return;
            const pathLower = abs.pathname.toLowerCase();
            if (
              pathLower !== '/' &&
              !/\/(cart|checkout|my-account|wp-admin|wp-login|contact|about|privacy|warranty)\b/.test(pathLower) &&
              /(product|cabinet|toilet|floor|counter|sink|bath|shower|collection|shop|catalog)/i.test(pathLower)
            ) {
              const cleanUrl = `${abs.origin}${abs.pathname}`;
              if (!candidateLinks.includes(cleanUrl)) candidateLinks.push(cleanUrl);
            }
          } catch {
            // ignore malformed href
          }
        });
        return candidateLinks;
      };

      // 2. Inspect Homepage
      let productLinks: string[] = [];
      try {
        const homeResp = await fetchWithTimeout(siteUrl, { headers: browserHeaders }, 12000);
        if (homeResp.ok) {
          const homeHtml = await homeResp.text();
          productLinks = inspectHtml(homeHtml, siteUrl);
        }
      } catch {
        // Non-fatal
      }

      // 3. Inspect up to 2 existing product pages (e.g. /products/cabinets-sinks/) to verify real page template & layout
      for (const link of productLinks.slice(0, 2)) {
        try {
          const pResp = await fetchWithTimeout(link, { headers: browserHeaders }, 10000);
          if (pResp.ok) {
            const pHtml = await pResp.text();
            inspectHtml(pHtml, link);
          }
        } catch {
          // ignore individual subpage fetch failure
        }
      }

      // Keep default WordPress/Astra page template ('') for native Gutenberg showroom pages
      // so Astra's clean centered container applies instead of Elementor's 100%-bleed template.
      if (usesAstra) {
        recommendedTemplate = '';
      }

      const summaryParts: string[] = [];
      if (usesAstra) summaryParts.push('Astra Centered Layout');
      if (hasTransparentHeader) summaryParts.push('Transparent Header Fix ON');
      if (accentColor) summaryParts.push(`Accent ${accentColor.toUpperCase()}`);

      return res.json({
        siteName: siteName || new URL(siteUrl).hostname,
        accentColor: accentColor || '#fd3f31',
        headingColor: headingColor || '#1e293b',
        bodyColor: bodyColor || '#334155',
        surfaceColor: surfaceColor || '#f8f7f4',
        hasTransparentHeader,
        usesAstra,
        usesElementor,
        recommendedTemplate,
        analyzedUrls,
        summary: summaryParts.join(' · ') || 'Matched WordPress site styling',
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to analyze WordPress website design.',
      });
    }
  });

  // =========================================================================
  // 2. Vendor Collection & Product Page Scraper + Image Proxy
  // =========================================================================

  function stripHtmlToLines(html: string): { summary: string; bullets: string[] } {
    const $frag = cheerio.load(`<div>${html || ''}</div>`);
    const rawLines: string[] = [];
    $frag('li, p, div, tr').each((_, el) => {
      // Only take leaf-like text blocks to avoid duplicating nested containers
      if ($frag(el).children('div, p, ul, ol, li, table').length > 0) return;
      const cleaned = $frag(el)
        .text()
        .replace(/[\u00a0\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 3 && cleaned.length <= 1200) {
        // Split inline dash/bullet-separated feature lines (e.g. Suneli's "-Frameless... - 304 Stainless... - Ø 55...")
        const parts = cleaned
          .split(/(?:\s+[-–—•▪◦☆✓✔]\s+|(?<=[\w")%])\s+-(?=[A-Z0-9Ø∅]))/)
          .map((s) => s.replace(/^[☆★•▪◦\-–—*✓✔\s]+/, '').trim())
          .filter((s) => s.length >= 3 && s.length <= 320);
        for (const p of parts) {
          if (!rawLines.includes(p)) rawLines.push(p);
        }
      }
    });
    if (rawLines.length === 0) {
      const fallback = $frag.text().replace(/\s+/g, ' ').trim();
      if (fallback) rawLines.push(fallback.slice(0, 900));
    }
    const filtered = rawLines.filter(
      (l) => !/^(?:product\s+)?features?:?$/i.test(l) && !/^specifications?:?$/i.test(l)
    );
    return {
      summary: filtered.slice(0, 3).join('. ').slice(0, 700),
      bullets: filtered.slice(0, 14),
    };
  }

  function extractModelNumber(title: string, sku?: string, handle?: string): string {
    const cleanSku = (sku || '').trim();
    if (cleanSku && cleanSku.length <= 40) return cleanSku;
    const trimmedTitle = (title || '').trim();
    // If the entire title is a short model code like "CT-V8700" or "SN-102B"
    if (/^[A-Z0-9][A-Z0-9\-_/.]{2,24}$/i.test(trimmedTitle) && /\d/.test(trimmedTitle)) {
      return trimmedTitle;
    }
    // Look for an explicit alphanumeric model pattern inside title
    const match = trimmedTitle.match(/\b([A-Z]{1,5}[- ]?\d{2,6}[A-Z0-9-]*)\b/);
    if (match) return match[1];
    // Look in handle tail
    if (handle) {
      const hMatch = handle.match(/([a-z]{1,4}-\w*\d+\w*)$/i);
      if (hMatch) return hMatch[1].toUpperCase();
    }
    return '';
  }

  function formatUsdPrice(raw: unknown): string {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return '';
    return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function humanizeHandle(handle: string): string {
    return (handle || '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  }

  app.post('/api/vendor/scrape', async (req, res) => {
    try {
      const { url: rawUrl } = req.body ?? {};
      const targetUrl = validateAndNormalizeUrl(rawUrl);
      const parsedUrl = new URL(targetUrl);
      const origin = parsedUrl.origin;
      const pathname = parsedUrl.pathname.replace(/\/+$/, '');
      const defaultHostVendor = parsedUrl.hostname.replace(/^www\./, '').split('.')[0] || '';
      const browserHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      };

      // A. Fast-path: Shopify Collection URL (e.g. https://suneli.com/collections/toilets)
      const shopifyCollectionMatch = /^\/collections\/([^/]+)$/i.exec(pathname);
      if (shopifyCollectionMatch) {
        const handle = shopifyCollectionMatch[1];
        try {
          const jsonResp = await fetchWithTimeout(
            `${origin}/collections/${encodeURIComponent(handle)}/products.json?limit=30`,
            { headers: { Accept: 'application/json', 'User-Agent': browserHeaders['User-Agent'] } },
            15000
          );
          if (jsonResp.ok) {
            const payload = (await jsonResp.json()) as {
              products?: Array<{
                id?: number;
                title?: string;
                handle?: string;
                body_html?: string;
                vendor?: string;
                product_type?: string;
                variants?: Array<{ sku?: string; price?: string; title?: string }>;
                images?: Array<{ src?: string }>;
              }>;
            };
            if (Array.isArray(payload.products) && payload.products.length > 0) {
              // Optionally grab collection page title/description from HTML
              let collectionTitle = humanizeHandle(handle);
              let collectionIntro = '';
              let siteBrandName = defaultHostVendor;
              try {
                const htmlResp = await fetchWithTimeout(targetUrl, { headers: browserHeaders }, 10000);
                if (htmlResp.ok) {
                  const $c = cheerio.load(await htmlResp.text());
                  const h1 = $c('h1').first().text().trim();
                  const ogTitle = $c('meta[property="og:title"]').attr('content') || '';
                  const ogSite = $c('meta[property="og:site_name"]').attr('content') || '';
                  const ogDesc =
                    $c('meta[property="og:description"]').attr('content') ||
                    $c('meta[name="description"]').attr('content') ||
                    '';
                  if (h1) collectionTitle = h1;
                  else if (ogTitle) collectionTitle = ogTitle;
                  if (ogSite) siteBrandName = ogSite;
                  if (ogDesc) collectionIntro = ogDesc.trim();
                }
              } catch {
                // Keep humanized handle title
              }

              const items = payload.products.slice(0, 24).map((p, idx) => {
                const variant = Array.isArray(p.variants) ? p.variants[0] : undefined;
                const modelNumber = extractModelNumber(p.title || '', variant?.sku, p.handle);
                const parsedBody = stripHtmlToLines(p.body_html || '');
                const readableTitle =
                  p.title && p.title.trim() !== modelNumber
                    ? p.title.trim()
                    : p.handle
                      ? humanizeHandle(p.handle)
                      : p.title || `Item ${idx + 1}`;
                const seenImgBase = new Set<string>();
                const allImgs = (Array.isArray(p.images) ? p.images : [])
                  .map((im) => im.src || '')
                  .filter((u) => {
                    if (!u) return false;
                    const base = u.split('?')[0].toLowerCase();
                    if (seenImgBase.has(base)) return false;
                    seenImgBase.add(base);
                    return true;
                  });
                // Pick the best spec-sheet candidate for secondaryImageUrl instead of blindly picking a color variant
                const pickSpecSheetUrl = (urls: string[]): string => {
                  if (urls.length < 2) return '';
                  const rest = urls.slice(1);
                  const byKeyword = rest.find((u) =>
                    /(?:spec|dim|size|tech|diagram|sheet|chart|drawing|measure)/i.test(u)
                  );
                  if (byKeyword) return byKeyword;
                  // On stores like Suneli, finish variants have suffixes like -bn-, -bl-, -bk-, -pc-, -bg-, -rb-
                  // while the spec sheet omits the finish suffix (e.g. n21467-639.jpg vs n21467-bn-906.jpg)
                  const finishCodeRe = /[-_](?:bn|bl|bk|pc|bg|ch|rb|mb|cp|ss|or|orb|gold|black|chrome|nickel)[-_.]|\b(?:bn|bl|bk|pc|bg)\d*\.(?:jpg|jpeg|png|webp)$/i;
                  if (urls.length > 2 && finishCodeRe.test(urls[0])) {
                    const nonFinish = rest.find((u) => !finishCodeRe.test(u));
                    if (nonFinish) return nonFinish;
                  }
                  return rest[0] || '';
                };
                const pickedSpecUrl = pickSpecSheetUrl(allImgs);
                return {
                  id: `item_${p.id || idx + 1}`,
                  included: true,
                  modelNumber,
                  originalName: readableTitle.slice(0, 160),
                  rebrandedName: readableTitle.slice(0, 160),
                  description: parsedBody.summary,
                  features: parsedBody.bullets,
                  price: formatUsdPrice(variant?.price),
                  imageUrl: allImgs[0] || '',
                  alternateImageUrls: allImgs.slice(0, 8),
                  sourceProductUrl: p.handle ? `${origin}/products/${p.handle}` : targetUrl,
                  secondaryImageUrl: pickedSpecUrl,
                  secondaryWpMediaId: 0,
                  secondaryWpSourceUrl: '',
                  secondaryCleaned: false,
                  showSecondaryImage: Boolean(pickedSpecUrl),
                  wpMediaId: 0,
                  wpSourceUrl: '',
                  cleaned: false,
                };
              });

              const vendorTerms = Array.from(
                new Set(
                  [
                    siteBrandName,
                    defaultHostVendor,
                    ...payload.products.map((p) => p.vendor || ''),
                  ]
                    .map((s) => s.trim())
                    .filter(Boolean)
                )
              );

              return res.json({
                pageType: 'collection',
                sourceUrl: targetUrl,
                detectedVendor: siteBrandName || defaultHostVendor,
                detectedVendorTerms: vendorTerms,
                originalTitle: collectionTitle.slice(0, 200),
                originalCopy: collectionIntro.slice(0, 4000),
                imageUrls: items.map((it) => it.imageUrl).filter(Boolean).slice(0, 12),
                items,
              });
            }
          }
        } catch {
          // Fall through to HTML scraping
        }
      }

      // B. Fast-path: Shopify Single Product URL (e.g. /products/foo or /collections/bar/products/foo)
      const shopifyProductMatch = /\/products\/([^/]+)$/i.exec(pathname);
      if (shopifyProductMatch) {
        const handle = shopifyProductMatch[1];
        try {
          const pResp = await fetchWithTimeout(
            `${origin}/products/${encodeURIComponent(handle)}.json`,
            { headers: { Accept: 'application/json', 'User-Agent': browserHeaders['User-Agent'] } },
            12000
          );
          if (pResp.ok) {
            const pData = (await pResp.json()) as {
              product?: {
                id?: number;
                title?: string;
                handle?: string;
                body_html?: string;
                vendor?: string;
                variants?: Array<{ sku?: string; price?: string }>;
                images?: Array<{ src?: string }>;
              };
            };
            if (pData.product) {
              const p = pData.product;
              const variant = Array.isArray(p.variants) ? p.variants[0] : undefined;
              const modelNumber = extractModelNumber(p.title || '', variant?.sku, p.handle);
              const parsedBody = stripHtmlToLines(p.body_html || '');
              const imgUrls = (p.images || []).map((i) => i.src || '').filter(Boolean).slice(0, 8);
              return res.json({
                pageType: 'single',
                sourceUrl: targetUrl,
                detectedVendor: p.vendor || defaultHostVendor,
                detectedVendorTerms: [p.vendor || '', defaultHostVendor].filter(Boolean),
                originalTitle: (p.title || humanizeHandle(handle)).slice(0, 200),
                originalCopy: [
                  modelNumber ? `Model Number: ${modelNumber}` : '',
                  variant?.price ? `Vendor Listed Price: ${formatUsdPrice(variant.price)}` : '',
                  ...parsedBody.bullets,
                ]
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 8500),
                modelNumber,
                price: formatUsdPrice(variant?.price),
                imageUrls: imgUrls,
                items: [
                  {
                    id: `item_${p.id || 1}`,
                    included: true,
                    modelNumber,
                    originalName: (p.title || humanizeHandle(handle)).slice(0, 160),
                    rebrandedName: (p.title || humanizeHandle(handle)).slice(0, 160),
                    description: parsedBody.summary,
                    features: parsedBody.bullets,
                    price: formatUsdPrice(variant?.price),
                    imageUrl: imgUrls[0] || '',
                    alternateImageUrls: imgUrls,
                    sourceProductUrl: targetUrl,
                    secondaryImageUrl: imgUrls[1] || '',
                    secondaryWpMediaId: 0,
                    secondaryWpSourceUrl: '',
                    secondaryCleaned: false,
                    showSecondaryImage: false,
                    wpMediaId: 0,
                    wpSourceUrl: '',
                    cleaned: false,
                  },
                ],
              });
            }
          }
        } catch {
          // Fall through to HTML scraping
        }
      }

      // C. General HTML Scraper (WooCommerce, Squarespace, BigCommerce, Custom Vendor Sites)
      const pageResp = await fetchWithTimeout(targetUrl, { headers: browserHeaders }, 15000);

      if (!pageResp.ok) {
        return res.status(422).json({
          error: `Vendor webpage returned HTTP ${pageResp.status}. Some vendor sites block automated fetching — you can upload photos and paste the product text manually.`,
        });
      }

      const html = await pageResp.text();
      const $ = cheerio.load(html);

      const resolveUrl = (src?: string) => {
        if (!src) return '';
        const cleaned = src.trim();
        if (!cleaned || cleaned.startsWith('data:') || /\.svg(\?|$)/i.test(cleaned)) return '';
        if (/sprite|icon|logo|favicon|avatar|pixel|badge|spinner/i.test(cleaned)) return '';
        try {
          const abs = new URL(cleaned, targetUrl).toString();
          return /^https?:\/\//i.test(abs) ? abs : '';
        } catch {
          return '';
        }
      };

      const ogTitle = $('meta[property="og:title"]').attr('content') || '';
      const ogDesc = $('meta[property="og:description"]').attr('content') || '';
      const ogImage = $('meta[property="og:image"]').attr('content') || '';
      const ogSiteName = $('meta[property="og:site_name"]').attr('content') || '';
      const metaDesc = $('meta[name="description"]').attr('content') || '';
      const h1Text = $('h1').first().text().trim();
      const docTitle = $('title').text().trim();
      const detectedVendor = (ogSiteName || defaultHostVendor || '').trim();

      // Check for multi-product cards in HTML (WooCommerce, Shopify themes, generic catalogs)
      const cardSelectors = [
        'ul.products li.product',
        '.wc-block-grid__product',
        '.product-card',
        '.grid-product',
        '.card-wrapper',
        'article.product',
        '[data-product-id]',
        '.collection-grid .product-item',
      ];
      const extractedCards: Array<{
        id: string;
        included: boolean;
        modelNumber: string;
        originalName: string;
        rebrandedName: string;
        description: string;
        features: string[];
        price: string;
        imageUrl: string;
        alternateImageUrls: string[];
        sourceProductUrl: string;
        secondaryImageUrl: string;
        secondaryWpMediaId: number;
        secondaryWpSourceUrl: string;
        secondaryCleaned: boolean;
        showSecondaryImage: boolean;
        wpMediaId: number;
        wpSourceUrl: string;
        cleaned: boolean;
      }> = [];

      for (const selector of cardSelectors) {
        const els = $(selector);
        if (els.length >= 2) {
          els.each((idx, el) => {
            if (extractedCards.length >= 24) return;
            const $card = $(el);
            const cardImgs: string[] = [];
            $card.find('img').each((_, imgNode) => {
              const resolved = resolveUrl(
                $(imgNode).attr('src') ||
                  $(imgNode).attr('data-src') ||
                  $(imgNode).attr('data-lazy-src')
              );
              if (resolved && !cardImgs.includes(resolved)) cardImgs.push(resolved);
            });
            const imgEl = $card.find('img').first();
            const imgUrl = cardImgs[0] || '';
            const linkHref = $card.find('a[href]').first().attr('href') || '';
            let productHref = '';
            try {
              if (linkHref) productHref = new URL(linkHref, targetUrl).toString();
            } catch {
              productHref = '';
            }
            const titleText = (
              $card.find('h2, h3, h4, .product-title, .card__heading, .woocommerce-loop-product__title, a[title]').first().text() ||
              imgEl.attr('alt') ||
              ''
            )
              .replace(/\s+/g, ' ')
              .trim();
            if (!titleText || !imgUrl) return;
            if (extractedCards.some((c) => c.originalName === titleText && c.imageUrl === imgUrl)) return;

            const priceText = ($card.find('.price, .money, [class*="price"]').first().text() || '').trim();
            const priceMatch = priceText.match(/\$[\d,]+(?:\.\d{2})?/);
            const descText = ($card.find('p, .description, .excerpt').first().text() || '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 300);
            const modelNumber = extractModelNumber(titleText);

            extractedCards.push({
              id: `card_${idx + 1}`,
              included: true,
              modelNumber,
              originalName: titleText.slice(0, 160),
              rebrandedName: titleText.slice(0, 160),
              description: descText,
              features: [],
              price: priceMatch ? priceMatch[0] : '',
              imageUrl: imgUrl,
              alternateImageUrls: cardImgs.slice(0, 6),
              sourceProductUrl: productHref,
              secondaryImageUrl: cardImgs[1] || '',
              secondaryWpMediaId: 0,
              secondaryWpSourceUrl: '',
              secondaryCleaned: false,
              showSecondaryImage: false,
              wpMediaId: 0,
              wpSourceUrl: '',
              cleaned: false,
            });
          });
          if (extractedCards.length >= 2) break;
        }
      }

      if (extractedCards.length >= 2) {
        const originalTitle = (h1Text || ogTitle || docTitle || 'Vendor Collection').trim().slice(0, 200);
        return res.json({
          pageType: 'collection',
          sourceUrl: targetUrl,
          detectedVendor,
          detectedVendorTerms: [detectedVendor, defaultHostVendor].filter(Boolean),
          originalTitle,
          originalCopy: (ogDesc || metaDesc || '').trim().slice(0, 4000),
          imageUrls: extractedCards.map((c) => c.imageUrl).filter(Boolean).slice(0, 12),
          items: extractedCards,
        });
      }

      // Single-product fallback: extract JSON-LD + images + paragraphs
      let ldName = '';
      let ldDescription = '';
      let ldBrand = '';
      let ldSku = '';
      let ldPrice = '';
      const ldImages: string[] = [];

      $('script[type="application/ld+json"]').each((_, el) => {
        try {
          const parsed = JSON.parse($(el).text() || '{}');
          const nodes = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed['@graph'])
              ? parsed['@graph']
              : [parsed];
          for (const node of nodes) {
            if (node && (node['@type'] === 'Product' || (Array.isArray(node['@type']) && node['@type'].includes('Product')))) {
              if (!ldName && typeof node.name === 'string') ldName = node.name;
              if (!ldDescription && typeof node.description === 'string') ldDescription = node.description;
              if (!ldSku && typeof node.sku === 'string') ldSku = node.sku;
              if (!ldPrice && node.offers) {
                const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
                if (offer && offer.price) ldPrice = formatUsdPrice(offer.price);
              }
              if (!ldBrand) {
                if (typeof node.brand === 'string') ldBrand = node.brand;
                else if (node.brand && typeof node.brand.name === 'string') ldBrand = node.brand.name;
              }
              if (typeof node.image === 'string') ldImages.push(node.image);
              else if (Array.isArray(node.image)) {
                for (const img of node.image) {
                  if (typeof img === 'string') ldImages.push(img);
                  else if (img && typeof img.url === 'string') ldImages.push(img.url);
                }
              }
            }
          }
        } catch {
          // Ignore malformed LD+JSON
        }
      });

      const originalTitle = (ldName || h1Text || ogTitle || docTitle || 'Imported Vendor Product').trim().slice(0, 200);
      const finalVendor = (ldBrand || detectedVendor || defaultHostVendor).trim();
      const rawImageUrls = new Set<string>();
      const pushImg = (src?: string) => {
        const u = resolveUrl(src);
        if (u) rawImageUrls.add(u);
      };

      ldImages.forEach(pushImg);
      pushImg(ogImage);
      $('img').each((_, el) => {
        const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src');
        const widthAttr = Number($(el).attr('width') || 0);
        if (widthAttr > 0 && widthAttr < 160) return;
        pushImg(src);
      });

      $('script, style, nav, footer, header, noscript, iframe, svg').remove();
      const paragraphs: string[] = [];
      if (ldDescription) paragraphs.push(ldDescription.trim());
      if (ogDesc && ogDesc !== ldDescription) paragraphs.push(ogDesc.trim());
      if (metaDesc && metaDesc !== ogDesc && metaDesc !== ldDescription) paragraphs.push(metaDesc.trim());

      $('main p, article p, .product p, .description p, main li, .product li, table tr').each((_, el) => {
        const text = $(el).text().replace(/\s+/g, ' ').trim();
        if (text.length >= 20 && text.length <= 800 && paragraphs.length < 35) {
          if (!paragraphs.includes(text)) {
            paragraphs.push(text);
          }
        }
      });

      if (paragraphs.length < 3) {
        $('p, li').each((_, el) => {
          const text = $(el).text().replace(/\s+/g, ' ').trim();
          if (text.length >= 25 && text.length <= 600 && paragraphs.length < 25) {
            if (!paragraphs.includes(text)) paragraphs.push(text);
          }
        });
      }

      const originalCopy = paragraphs.join('\n\n').slice(0, 8500);
      const imageUrls = Array.from(rawImageUrls).slice(0, 8);
      const modelNumber = extractModelNumber(originalTitle, ldSku);

      return res.json({
        pageType: 'single',
        sourceUrl: targetUrl,
        detectedVendor: finalVendor,
        detectedVendorTerms: [finalVendor, defaultHostVendor].filter(Boolean),
        originalTitle,
        originalCopy,
        modelNumber,
        price: ldPrice,
        imageUrls,
        items: [
          {
            id: 'item_1',
            included: true,
            modelNumber,
            originalName: originalTitle.slice(0, 160),
            rebrandedName: originalTitle.slice(0, 160),
            description: paragraphs[0]?.slice(0, 400) || '',
            features: paragraphs.slice(1, 6).map((p) => p.slice(0, 160)),
            price: ldPrice,
            imageUrl: imageUrls[0] || '',
            alternateImageUrls: imageUrls,
            wpMediaId: 0,
            wpSourceUrl: '',
            cleaned: false,
          },
        ],
      });
    } catch (err) {
      return res.status(422).json({
        error:
          err instanceof Error
            ? `Could not fetch vendor page: ${err.message}. You can upload photos and paste the text manually.`
            : 'Could not scrape vendor webpage.',
      });
    }
  });

  async function fetchRemoteImageResponse(safeUrl: string, timeoutMs = 15000): Promise<Response> {
    // 1. Standard fetch without spoofed browser UA (prevents Cloudflare/Shopify CDN TLS-vs-UA 403 blocks)
    const firstResp = await fetchWithTimeout(
      safeUrl,
      {
        headers: {
          Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8',
        },
      },
      timeoutMs
    );
    if (firstResp.ok) return firstResp;

    // 2. Fallback with browser User-Agent for hosts that block non-browser agents
    return fetchWithTimeout(
      safeUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8',
        },
      },
      timeoutMs
    );
  }

  // Proxy a scraped remote image into base64 so client can preview/edit/clean without CORS issues
  app.post('/api/vendor/fetch-image', async (req, res) => {
    try {
      const { imageUrl } = req.body ?? {};
      const safeUrl = validateAndNormalizeUrl(imageUrl);
      const imgResp = await fetchRemoteImageResponse(safeUrl, 15000);
      if (!imgResp.ok) {
        return res.status(422).json({ error: `Could not download vendor image (HTTP ${imgResp.status}).` });
      }
      const contentType = (imgResp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      if (!contentType.startsWith('image/')) {
        return res.status(422).json({ error: 'Remote URL did not return a valid image.' });
      }
      const arrBuf = await imgResp.arrayBuffer();
      if (arrBuf.byteLength > 10 * 1024 * 1024) {
        return res.status(413).json({ error: 'Vendor image exceeds 10MB limit.' });
      }
      const base64 = Buffer.from(arrBuf).toString('base64');
      return res.json({
        dataUrl: `data:${contentType};base64,${base64}`,
        mimeType: contentType,
      });
    } catch (err) {
      return res.status(422).json({
        error: err instanceof Error ? err.message : 'Failed to fetch remote image.',
      });
    }
  });

  // =========================================================================
  // 3. Gemini AI Server-Side Routes (Collection & Product Rebrand + Logo Removal)
  // =========================================================================

  app.post('/api/ai/rebrand-collection', async (req, res) => {
    try {
      const {
        originalTitle,
        originalCopy,
        vendorName,
        vendorStripTerms,
        brandProfile,
        items,
        options,
      } = req.body ?? {};

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'At least one product item is required to rebrand a collection page.' });
      }

      const ai = getAiClient();
      const houseBrand = brandProfile?.brandName || 'Cabella Collections';
      const voiceTone = brandProfile?.voiceTone || 'Luxury Editorial';
      const tagline = brandProfile?.tagline || '';
      const targetAudience = brandProfile?.targetAudience || 'homeowners, builders, and interior designers';
      const valueProp = brandProfile?.valueProposition || '';

      const pricingMode: 'hide' | 'request_quote' | 'keep' =
        options?.pricingMode === 'keep' || options?.pricingMode === 'request_quote'
          ? options.pricingMode
          : 'hide';
      const keepModelNumbers = options?.keepModelNumbers !== false;
      const keepDescriptions = options?.keepDescriptions !== false;
      const customInstructions = String(options?.customInstructions || '').trim().slice(0, 600);

      const forbidden: string[] = [
        ...(vendorName ? [String(vendorName)] : []),
        ...(Array.isArray(vendorStripTerms) ? vendorStripTerms.map(String) : []),
        ...(Array.isArray(brandProfile?.forbiddenTerms) ? brandProfile.forbiddenTerms.map(String) : []),
      ].filter((t) => t.trim().length > 0);

      const systemInstruction = `You are a senior merchandising copywriter building a white-labeled catalog/collection webpage for "${houseBrand}".
Your job is to take products scraped from a third-party vendor webpage and completely rebrand the entire page for "${houseBrand}" so it can be published directly on their WordPress website.

STRICT RULES:
1. NEVER mention the original vendor name, distributor name, manufacturer name, website, or ANY forbidden terms: ${forbidden.length ? forbidden.join(', ') : '(any third-party vendor names found in the source data)'}.
2. Write in the "${voiceTone}" voice for "${houseBrand}"${tagline ? ` ("${tagline}")` : ''}. Audience: ${targetAudience}.
3. Differentiators: ${valueProp || 'Showroom-curated quality, expert guidance, and dedicated client service.'}
4. MODEL / ITEM NUMBERS: ${
        keepModelNumbers
          ? 'KEEP EVERY ORIGINAL MODEL NUMBER / ITEM CODE EXACTLY AS GIVEN (e.g., CT-V8700). Never invent or erase the model number.'
          : 'Remove all vendor model numbers and SKU codes.'
      }
5. PRICING RULE: ${
        pricingMode === 'hide'
          ? 'REMOVE ALL PRICING completely. Return an empty string "" for price on every item and do not mention dollar amounts anywhere in descriptions.'
          : pricingMode === 'request_quote'
            ? 'Do not include raw vendor dollar prices. Return "Call / Request Pricing" for price on every item.'
            : 'Preserve the original listed price verbatim on each item.'
      }
6. DESCRIPTIONS & SPECS: ${
        keepDescriptions
          ? 'Rewrite each item description concisely in house-brand prose while accurately preserving ALL factual specs (dimensions, custom size ranges/tables, glass thickness, hardware material, certifications, rough-in, available finishes/colors, installation options) in 4-8 clean, scannable bullet points. Never drop size ranges or finish options!'
          : 'Keep each item ultra-minimal: only the rebranded product name (and model number if kept), with empty description and empty features array.'
      }
${customInstructions ? `7. ADDITIONAL USER INSTRUCTIONS (FOLLOW CAREFULLY): ${customInstructions}` : ''}
8. Return clean plain text only — no markdown asterisks, no HTML tags, no bullet symbols like ☆.`;

      const compactItems = items.slice(0, 24).map((it: Record<string, unknown>) => ({
        id: String(it.id || ''),
        modelNumber: String(it.modelNumber || ''),
        originalName: String(it.originalName || ''),
        description: String(it.description || '').slice(0, 900),
        features: Array.isArray(it.features) ? it.features.slice(0, 14).map((f) => String(f).slice(0, 300)) : [],
        price: String(it.price || ''),
      }));

      const prompt = `Original Vendor Page Title: ${String(originalTitle || '').slice(0, 200)}
Original Vendor Page Intro: ${String(originalCopy || '').slice(0, 1500)}

Products from Vendor Page (${compactItems.length} items):
${JSON.stringify(compactItems, null, 2)}

Rebrand this entire collection page and EVERY item (matching each item's exact "id") for ${houseBrand}.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rebrandedTitle: {
                type: Type.STRING,
                description: 'Clean house-brand WordPress page title (max 90 chars).',
              },
              slug: {
                type: Type.STRING,
                description: 'Lowercase hyphenated WordPress URL slug.',
              },
              heroHeadline: {
                type: Type.STRING,
                description: 'Strong collection headline for the top of the page (max 110 chars).',
              },
              editorialIntro: {
                type: Type.STRING,
                description: '1-2 polished paragraphs introducing this collection for the house brand.',
              },
              ctaHeading: {
                type: Type.STRING,
                description: 'Warm showroom inquiry heading for the bottom CTA section.',
              },
              detectedVendorTermsRemoved: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Vendor names or third-party brands stripped from the page.',
              },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    modelNumber: { type: Type.STRING },
                    rebrandedName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    features: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    price: { type: Type.STRING },
                  },
                  required: ['id', 'modelNumber', 'rebrandedName', 'description', 'features', 'price'],
                },
              },
            },
            required: [
              'rebrandedTitle',
              'slug',
              'heroHeadline',
              'editorialIntro',
              'ctaHeading',
              'detectedVendorTermsRemoved',
              'items',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI collection rebranding failed.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/rebrand', async (req, res) => {
    try {
      const { originalTitle, originalCopy, vendorName, vendorStripTerms, brandProfile, options } = req.body ?? {};
      if (!originalTitle && !originalCopy) {
        return res.status(400).json({ error: 'Please provide vendor product title or description copy to rebrand.' });
      }

      const ai = getAiClient();
      const houseBrand = brandProfile?.brandName || 'Our House Brand';
      const voiceTone = brandProfile?.voiceTone || 'Luxury Editorial';
      const tagline = brandProfile?.tagline || '';
      const targetAudience = brandProfile?.targetAudience || 'discerning private and commercial clients';
      const valueProp = brandProfile?.valueProposition || '';
      const pricingMode = options?.pricingMode || 'hide';
      const keepModelNumbers = options?.keepModelNumbers !== false;
      const customInstructions = String(options?.customInstructions || '').trim().slice(0, 600);

      const forbidden: string[] = [
        ...(vendorName ? [String(vendorName)] : []),
        ...(Array.isArray(vendorStripTerms) ? vendorStripTerms.map(String) : []),
        ...(Array.isArray(brandProfile?.forbiddenTerms) ? brandProfile.forbiddenTerms.map(String) : []),
      ].filter((t) => t.trim().length > 0);

      const systemInstruction = `You are a senior brand copywriter and merchandising editor for "${houseBrand}".
Your job is to completely white-label and rebrand raw vendor product descriptions so "${houseBrand}" can present and sell the product directly to its own clients on WordPress.

STRICT RULES:
1. NEVER mention the original vendor name, manufacturer name, wholesale supplier, or ANY forbidden terms: ${forbidden.length ? forbidden.join(', ') : '(any third-party vendor names found in the source text)'}.
2. Rewrite everything in the "${voiceTone}" voice for "${houseBrand}"${tagline ? ` ("${tagline}")` : ''}.
3. Target audience: ${targetAudience}.
4. Brand differentiators to weave in naturally: ${valueProp || 'Curated quality, personalized client service, and seamless fulfillment.'}
5. MODEL NUMBERS: ${keepModelNumbers ? 'Keep the product model/item number accurately in the specifications table (label: "Model Number").' : 'Strip all vendor SKU and model numbers.'}
6. PRICING: ${pricingMode === 'hide' ? 'Remove all dollar prices completely.' : pricingMode === 'request_quote' ? 'Do not display vendor prices; invite clients to request pricing.' : 'Preserve listed pricing accurately.'}
${customInstructions ? `7. ADDITIONAL USER INSTRUCTIONS: ${customInstructions}` : ''}
8. Preserve factual dimensions, materials, care details, and technical specs accurately. Output clean plain prose with zero markdown asterisks and zero HTML tags.`;

      const prompt = `Original Vendor Product Title:
${String(originalTitle || '').slice(0, 250)}

Original Vendor Description & Specs:
${String(originalCopy || '').slice(0, 9000)}

Rewrite this product into a complete white-labeled page structure for ${houseBrand}.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rebrandedTitle: {
                type: Type.STRING,
                description: 'Refined product page title owned by the house brand (max 90 chars).',
              },
              slug: {
                type: Type.STRING,
                description: 'Clean lowercase URL-friendly WordPress slug with hyphens only.',
              },
              heroHeadline: {
                type: Type.STRING,
                description: 'Compelling editorial hero headline for the product page (max 120 chars).',
              },
              editorialIntro: {
                type: Type.STRING,
                description: '2-3 polished paragraphs introducing the product in the house brand voice.',
              },
              highlights: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '4 to 6 crisp client-facing highlights/benefits.',
              },
              specifications: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['label', 'value'],
                },
                description: 'Structured key-value product specifications (materials, dimensions, finish, model number if kept).',
              },
              ctaHeading: {
                type: Type.STRING,
                description: 'Short invitation headline above the inquiry/purchase button.',
              },
              detectedVendorTermsRemoved: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'List of vendor brand names or watermarks identified and stripped from the original copy.',
              },
            },
            required: [
              'rebrandedTitle',
              'slug',
              'heroHeadline',
              'editorialIntro',
              'highlights',
              'specifications',
              'ctaHeading',
              'detectedVendorTermsRemoved',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI copy rebranding failed.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/clean-image', async (req, res) => {
    try {
      const { dataUrl, vendorName, customInstruction } = req.body ?? {};
      const { mimeType, base64 } = parseDataUrl(dataUrl);
      const ai = getAiClient();

      const vendorHint = vendorName ? ` (especially any branding or wordmarks related to "${vendorName}")` : '';
      const extraNote = customInstruction ? ` Additional user instruction: ${String(customInstruction).slice(0, 300)}.` : '';

      const editPrompt = `Clean this commercial product photograph for white-label rebranding.
Carefully and completely remove ALL vendor logos, manufacturer watermarks, corner badges, overlaid text labels, website URLs, brand tags, and embossed/printed third-party brand marks${vendorHint}.
Seamlessly reconstruct the underlying surface texture, studio backdrop, shadows, and lighting exactly as they would naturally appear without any logo or text.
CRITICAL: Keep the product itself, its shape, proportions, materials, color tone, camera angle, and overall lighting 100% faithful and unaltered — do NOT redesign or replace the product, and do NOT add any new text or logos.${extraNote}`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [
            {
              inlineData: {
                data: base64,
                mimeType,
              },
            },
            {
              text: editPrompt,
            },
          ],
        },
      });

      let cleanedDataUrl = '';
      let note = '';

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const outMime = part.inlineData.mimeType ?? 'image/png';
          cleanedDataUrl = `data:${outMime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          note += part.text;
        }
      }

      if (!cleanedDataUrl) {
        return res.status(502).json({
          error:
            note ||
            'The image editor did not return a cleaned image. Try refining your cleanup note or use the Manual Crop & Mask tool.',
        });
      }

      return res.json({
        cleanedDataUrl,
        note: note.trim(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI logo removal failed.';
      return res.status(500).json({ error: msg });
    }
  });

  async function generateOriginalShowroomPhoto(
    ai: GoogleGenAI,
    opts: {
      mimeType: string;
      base64: string;
      productName?: string;
      modelNumber?: string;
      description?: string;
      features?: string[];
      style: 'showroom_scene' | 'white_studio';
      customInstruction?: string;
    }
  ): Promise<{ editedDataUrl: string; brief: string }> {
    const productMetaLines = [
      opts.productName ? `Product Name: ${opts.productName.slice(0, 140)}` : '',
      opts.modelNumber ? `Model Code (for finish/size reference only — DO NOT print any text on image): ${opts.modelNumber.slice(0, 80)}` : '',
      opts.description ? `Description: ${opts.description.slice(0, 400)}` : '',
      Array.isArray(opts.features) && opts.features.length > 0
        ? `Key Specifications: ${opts.features.slice(0, 10).join('; ').slice(0, 600)}`
        : '',
    ].filter(Boolean);

    const settingDirective =
      opts.style === 'white_studio'
        ? 'Place the product centered on a seamless pure white (#FFFFFF) commercial studio backdrop with crisp, soft studio lighting and a subtle, realistic grounding shadow directly underneath.'
        : 'Place the product in a bright, refined luxury modern bathroom showroom interior (matching soft light-stone or matte warm-white architectural walls, minimalist neutral stone flooring, subtle natural daylight, uncluttered architectural composition — luxury kitchen & bath showroom catalog photography).';

    const briefPrompt = `You are an architectural product photography director. Examine this reference fixture photo and write a precise, vivid photography brief so a photographer can shoot a BRAND-NEW ORIGINAL commercial showroom photograph of an identical physical fixture.

${productMetaLines.length > 0 ? `PRODUCT SPECIFICATIONS:\n${productMetaLines.join('\n')}\n` : ''}
${opts.customInstruction ? `ADDITIONAL DIRECTION:\n${opts.customInstruction.slice(0, 400)}\n` : ''}
REQUIREMENTS:
1. Describe ONLY the physical product itself with extreme precision: exact fixture type (e.g., frameless single sliding glass shower door, modern one-piece toilet, vanity, faucet, etc.), exact metal hardware finish and color (e.g., Matte Black, Brushed Nickel/Stainless Steel, Polished Chrome, Brushed Gold), exact roller/track mechanism (e.g., round top sliding bar with exposed circular rollers vs bypass double rollers), exact handle shape and placement, glass clarity and panel configuration (left fixed panel, right sliding panel, bottom threshold), proportions, and camera angle (straight-on architectural front elevation).
2. ${settingDirective}
3. STRICTLY EXCLUDE any mention of brand names, vendor names, logos, stamps, badges, corner circles, text labels, prices, or watermarks — the resulting photograph must be 100% pure clean photography with zero text or graphics anywhere.
4. Output a single cohesive 130-200 word visual photography prompt ready for direct image generation.`;

    const briefResp = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              data: opts.base64,
              mimeType: opts.mimeType,
            },
          },
          { text: briefPrompt },
        ],
      },
    });

    const brief = (briefResp.text ?? '').trim();
    const finalGenPrompt = `Ultra-sharp commercial architectural showroom photograph, 4:3 horizontal framing, shot on medium-format camera with natural studio daylight, editorial luxury home design catalog style.

${brief || `High-end ${opts.productName || 'architectural bath fixture'}. ${settingDirective}`}

CRITICAL RULES: Pure original photograph ONLY. Absolutely NO logos, NO watermarks, NO circular icons, NO brand stamps, NO text, NO numbers, NO borders or overlays anywhere in the image.`;

    const genResp = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: {
        parts: [{ text: finalGenPrompt }],
      },
      config: {
        imageConfig: {
          aspectRatio: '4:3',
        },
      },
    });

    let generatedDataUrl = '';
    for (const part of genResp.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const outMime = part.inlineData.mimeType ?? 'image/png';
        generatedDataUrl = `data:${outMime};base64,${part.inlineData.data}`;
        break;
      }
    }

    if (!generatedDataUrl) {
      throw new Error('Could not generate a fresh original showroom photo. Please try again.');
    }

    return { editedDataUrl: generatedDataUrl, brief };
  }

  app.post('/api/ai/edit-image', async (req, res) => {
    try {
      const {
        dataUrl,
        mode,
        instruction,
        vendorName,
        productContext,
        autoRecreate = true,
      } = req.body ?? {};
      const { mimeType, base64 } = parseDataUrl(dataUrl);
      const ai = getAiClient();

      const vendorHint = vendorName
        ? ` (especially any branding or text related to "${String(vendorName).slice(0, 120)}")`
        : '';
      const userInstruction = String(instruction || '').trim().slice(0, 500);
      const ctxObj = (productContext && typeof productContext === 'object' ? productContext : {}) as {
        productName?: string;
        modelNumber?: string;
        description?: string;
        features?: string[];
      };

      // Always recreate brand-new original 4:3 showroom / studio photographs for product photos
      // (never rely on in-place watermark unbranding for product shots — 100% original, zero vendor logos).
      // Reserve in-place editing strictly for spec sheets (remove_logo_spec_sheet), studio_enhance, and custom edits.
      if (
        !mode ||
        mode === 'recreate_showroom' ||
        mode === 'recreate_studio_white' ||
        mode === 'remove_logo' ||
        mode === 'white_background'
      ) {
        const style =
          mode === 'recreate_studio_white' || mode === 'white_background'
            ? 'white_studio'
            : 'showroom_scene';
        const { editedDataUrl } = await generateOriginalShowroomPhoto(ai, {
          mimeType,
          base64,
          productName: ctxObj.productName,
          modelNumber: ctxObj.modelNumber,
          description: ctxObj.description,
          features: ctxObj.features,
          style,
          customInstruction: userInstruction,
        });
        return res.json({
          editedDataUrl,
          recreated: true,
          note:
            style === 'white_studio'
              ? 'Recreated as a brand-new original pure-white studio photograph matching this product.'
              : 'Recreated as a brand-new original showroom photograph matching this exact fixture.',
        });
      }

      let editPrompt = '';
      if (mode === 'studio_enhance') {
        editPrompt = `Retouch and enhance this commercial product photograph so it looks like a high-end showroom catalog photo.
1. Improve studio lighting, white balance, crispness, and surface reflections while keeping the scene clean${vendorHint}.
2. Keep the product geometry, color accuracy, and proportions 100% faithful and authentic — do not invent new parts or add text.${userInstruction ? ` Additional request: ${userInstruction}.` : ''}`;
      } else if (mode === 'custom' && userInstruction) {
        editPrompt = `Edit this commercial product photograph following the user's exact request:
"${userInstruction}"

RULES:
- Ensure no third-party vendor logos, watermarks, or stray website URLs appear${vendorHint}.
- Keep the core product realistic, clean, high-resolution, and true to its proportions unless the user explicitly asked to change part of it.
- Do NOT add unsolicited text or watermarks.`;
      } else {
        // remove_logo_spec_sheet
        editPrompt = `Clean this product specification sheet / technical diagram image for white-label rebranding.
1. Carefully and completely ERASE EVERY third-party vendor logo, circular/corner emblem, brand badge, watermark, AND any printed vendor company name or header text${vendorHint} (for example, remove any green circular logo marks AND remove vendor company names like "Suneli Fixtures Company", "Suneli", vendor headers, or vendor website URLs in the top corners or margins).
2. Seamlessly fill each erased logo or vendor company name area with pure clean white (#FFFFFF) over white page margins, or seamlessly reconstructed product/background texture where a logo overlapped an inset photo.
3. CRITICAL: Keep 100% of the product features, bullet lists, color/finish codes, model/size chart tables, measurements, and technical line drawings completely sharp, intact, legible, and UNALTERED — do NOT delete or scramble the technical specs or drawings, and do NOT add any new text or logos.${userInstruction ? ` Additional user instruction: ${userInstruction}.` : ''}`;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [
            {
              inlineData: {
                data: base64,
                mimeType,
              },
            },
            {
              text: editPrompt,
            },
          ],
        },
      });

      let editedDataUrl = '';
      let note = '';

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const outMime = part.inlineData.mimeType ?? 'image/png';
          editedDataUrl = `data:${outMime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          note += part.text;
        }
      }

      // Automatic Seamless Fallback: if direct watermark removal was declined on a product photo,
      // automatically generate a brand-new original showroom photo matching the exact physical product!
      if (!editedDataUrl && autoRecreate !== false && mode !== 'remove_logo_spec_sheet') {
        try {
          const fallbackStyle = mode === 'white_background' ? 'white_studio' : 'showroom_scene';
          const recreatedResult = await generateOriginalShowroomPhoto(ai, {
            mimeType,
            base64,
            productName: ctxObj.productName,
            modelNumber: ctxObj.modelNumber,
            description: ctxObj.description,
            features: ctxObj.features,
            style: fallbackStyle,
            customInstruction: userInstruction,
          });
          return res.json({
            editedDataUrl: recreatedResult.editedDataUrl,
            recreated: true,
            note:
              fallbackStyle === 'white_studio'
                ? 'Generated a brand-new original white-studio photo matching this exact product (zero vendor marks).'
                : 'Generated a brand-new original showroom photo matching this exact product (zero vendor marks).',
          });
        } catch (fallbackErr) {
          const fbMsg =
            fallbackErr instanceof Error
              ? fallbackErr.message
              : 'Could not generate a fresh original photo.';
          return res.status(502).json({
            error: `Could not directly edit this watermarked photo and automatic showroom photo generation failed: ${fbMsg}`,
          });
        }
      }

      if (!editedDataUrl) {
        const conciseMsg =
          mode === 'remove_logo_spec_sheet'
            ? 'Direct AI cleanup was blocked on this spec sheet — click Edit Photo to quickly paint over the corner logo with the white brush.'
            : 'The AI photo editor could not directly edit this photo. Click Fresh Copy (AI) to generate an original showroom photo, or use Edit Photo.';
        return res.status(502).json({
          error: conciseMsg,
        });
      }

      return res.json({
        editedDataUrl,
        recreated: false,
        note: note.trim(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI photo edit failed.';
      return res.status(500).json({ error: msg });
    }
  });

  // Upgrade, modernize, or rebuild an existing WordPress page in the owner's brand voice
  app.post('/api/ai/upgrade-wp-page', async (req, res) => {
    try {
      const {
        originalTitle,
        originalCopy,
        items,
        brandProfile,
        upgradeMode = 'modernize',
        upgradeInstructions = '',
        pricingMode = 'hide',
        keepModelNumbers = true,
        keepDescriptions = true,
      } = req.body ?? {};

      if (!originalTitle && !originalCopy && (!Array.isArray(items) || items.length === 0)) {
        return res.status(400).json({ error: 'Existing page content is required to upgrade the page.' });
      }

      const ai = getAiClient();
      const houseBrand = brandProfile?.brandName || 'Cabella Collections';
      const voiceTone = brandProfile?.voiceTone || 'Luxury Editorial';
      const tagline = brandProfile?.tagline || '';
      const targetAudience = brandProfile?.targetAudience || 'homeowners, builders, and interior designers';
      const valueProp = brandProfile?.valueProposition || '';
      const customNote = String(upgradeInstructions || '').trim().slice(0, 700);

      const modeDirection =
        upgradeMode === 'full_rebuild'
          ? 'Perform a bold, comprehensive showroom rebuild: modernize every heading, elevate the opening story, tighten product/section descriptions into scannable showroom-grade copy, and organize clear key benefits.'
          : upgradeMode === 'remove_pricing'
            ? 'Preserve the page structure and core information, cleanly remove all outdated pricing/dollar amounts, keep model numbers and specs accurate, and shift calls-to-action toward requesting a personalized quote.'
            : 'Modernize and refresh the existing page: polish dated or clunky wording, make headlines sharper and clearer, organize sections/products cleanly while keeping all accurate product details and photos aligned.';

      const systemInstruction = `You are a senior conversion copywriter and web merchandising director upgrading an existing WordPress page for "${houseBrand}".
Voice: "${voiceTone}"${tagline ? ` ("${tagline}")` : ''}. Target audience: ${targetAudience}.
Brand strengths: ${valueProp || 'Curated showroom quality, expert project guidance, and dedicated client service.'}

UPGRADE GOAL: ${modeDirection}
${customNote ? `USER'S SPECIFIC CHANGE REQUESTS (FOLLOW CLOSELY): ${customNote}` : ''}

RULES:
1. MODEL / ITEM NUMBERS: ${
        keepModelNumbers
          ? 'Keep every existing model number / SKU accurately (leave empty string "" if an item is a general section without a model number).'
          : 'Remove all SKU/model codes.'
      }
2. PRICING RULE: ${
        pricingMode === 'hide'
          ? 'Remove all pricing completely (return "" for price on every item and omit dollar prices from text).'
          : pricingMode === 'request_quote'
            ? 'Replace dollar prices with "Call / Request Pricing".'
            : 'Keep existing listed prices accurately.'
      }
3. DESCRIPTIONS: ${
        keepDescriptions
          ? 'Write crisp, high-end, readable descriptions (1-2 sentences) and 2-4 clean bullet points per item/section where helpful.'
          : 'Keep each item ultra-minimal with empty description and empty features array.'
      }
4. Match each returned item to its exact input "id" so every photo stays matched to the right item/section. If the existing page has general text sections without products, turn them into clean, well-structured showroom showcase blocks.
5. Output clean plain text only — no markdown asterisks, no raw HTML tags.`;

      const compactItems = (Array.isArray(items) ? items : []).slice(0, 24).map((it: Record<string, unknown>) => ({
        id: String(it.id || ''),
        modelNumber: String(it.modelNumber || ''),
        originalName: String(it.originalName || it.rebrandedName || ''),
        description: String(it.description || '').slice(0, 500),
        features: Array.isArray(it.features) ? it.features.slice(0, 8).map((f) => String(f).slice(0, 150)) : [],
        price: String(it.price || ''),
        hasPhoto: Boolean(it.imageUrl || it.wpSourceUrl),
      }));

      const prompt = `Existing WordPress Page Title: ${String(originalTitle || '').slice(0, 200)}
Existing Full Page Text:
${String(originalCopy || '').slice(0, 6000)}

Existing Sections / Product Blocks (${compactItems.length}):
${JSON.stringify(compactItems, null, 2)}

Upgrade and rebuild this page for ${houseBrand}, preserving every item's exact "id".`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rebrandedTitle: {
                type: Type.STRING,
                description: 'Upgraded WordPress page title (max 90 chars).',
              },
              slug: {
                type: Type.STRING,
                description: 'Clean lowercase hyphenated URL slug.',
              },
              heroHeadline: {
                type: Type.STRING,
                description: 'Strong upgraded headline for the top of the page (max 110 chars).',
              },
              editorialIntro: {
                type: Type.STRING,
                description: '1-2 polished paragraphs introducing the upgraded page.',
              },
              ctaHeading: {
                type: Type.STRING,
                description: 'Clear closing call-to-action heading.',
              },
              upgradeSummary: {
                type: Type.STRING,
                description: '1 short sentence summarizing the improvements made.',
              },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    modelNumber: { type: Type.STRING },
                    rebrandedName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    features: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    price: { type: Type.STRING },
                  },
                  required: ['id', 'modelNumber', 'rebrandedName', 'description', 'features', 'price'],
                },
              },
            },
            required: [
              'rebrandedTitle',
              'slug',
              'heroHeadline',
              'editorialIntro',
              'ctaHeading',
              'upgradeSummary',
              'items',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upgrade WordPress page with AI.';
      return res.status(500).json({ error: msg });
    }
  });

  // Helper: fetch remote image or decode dataUrl into Gemini inlineData part (safe bounded download)
  async function fetchImageAsInlinePart(
    rawSrc: string
  ): Promise<{ inlineData: { mimeType: string; data: string } } | null> {
    const src = (rawSrc || '').trim();
    if (!src) return null;
    if (src.startsWith('data:image/')) {
      try {
        const { mimeType, base64 } = parseDataUrl(src);
        return { inlineData: { mimeType, data: base64 } };
      } catch {
        return null;
      }
    }
    try {
      const safeUrl = validateAndNormalizeUrl(src);
      const resp = await fetchRemoteImageResponse(safeUrl, 12000);
      if (!resp.ok) return null;
      const mimeType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      if (!mimeType.startsWith('image/')) return null;
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength === 0 || arrBuf.byteLength > 6 * 1024 * 1024) return null;
      return {
        inlineData: {
          mimeType,
          data: Buffer.from(arrBuf).toString('base64'),
        },
      };
    } catch {
      return null;
    }
  }

  // Extract specs, dimensions, finishes, and size tables directly from product & spec-sheet photos using Gemini Vision
  app.post('/api/ai/extract-specs-from-images', async (req, res) => {
    try {
      const {
        items,
        vendorName = '',
        vendorStripTerms = [],
        brandProfile,
        customRequest = '',
      } = req.body ?? {};

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'At least one product item is required.' });
      }

      const ai = getAiClient();
      const houseBrand = brandProfile?.brandName || 'Cabella Collections';
      const voiceTone = brandProfile?.voiceTone || 'Luxury Editorial';
      const forbidden: string[] = [
        ...(vendorName ? [String(vendorName)] : []),
        ...(Array.isArray(vendorStripTerms) ? vendorStripTerms.map(String) : []),
        ...(Array.isArray(brandProfile?.forbiddenTerms) ? brandProfile.forbiddenTerms.map(String) : []),
      ].filter((t) => t.trim().length > 0);

      const results: Array<{
        id: string;
        description: string;
        features: string[];
        specSheetImageIndex: number;
        summaryNote: string;
      }> = [];

      const targetItems = items.slice(0, 12);

      for (const rawItem of targetItems) {
        const it = rawItem as Record<string, unknown>;
        const itemId = String(it.id || '');
        const candidateUrls: string[] = [];
        const addCand = (u?: unknown) => {
          const s = typeof u === 'string' ? u.trim() : '';
          if (s && !candidateUrls.includes(s)) candidateUrls.push(s);
        };
        if (Array.isArray(it.alternateImageUrls)) {
          for (const u of it.alternateImageUrls) addCand(u);
        }
        addCand(it.secondaryImageUrl);
        addCand(it.imageUrl);

        // Prioritize up to 4 images per product (most spec sheets are image #2 or #3)
        const selectedUrls = candidateUrls.slice(0, 4);
        const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
        let attachedCount = 0;

        for (let idx = 0; idx < selectedUrls.length; idx++) {
          const imgPart = await fetchImageAsInlinePart(selectedUrls[idx]);
          if (imgPart) {
            parts.push({ text: `[Photo #${idx + 1} for ${String(it.modelNumber || it.rebrandedName || itemId)}]` });
            parts.push(imgPart);
            attachedCount++;
          }
        }

        if (attachedCount === 0) {
          results.push({
            id: itemId,
            description: String(it.description || ''),
            features: Array.isArray(it.features) ? it.features.map(String) : [],
            specSheetImageIndex: -1,
            summaryNote: 'No readable photos available for this item.',
          });
          continue;
        }

        const promptText = `Inspect all ${attachedCount} attached product photo(s) for item "${String(
          it.rebrandedName || it.originalName || ''
        )}" (Model #: ${String(it.modelNumber || 'N/A')}).
Current existing description: ${String(it.description || '(none)').slice(0, 400)}
Current existing specs: ${JSON.stringify(Array.isArray(it.features) ? it.features.slice(0, 10) : [])}
${customRequest ? `Specific user request: ${String(customRequest).slice(0, 500)}` : ''}

TASK:
1. Carefully read EVERY text label, spec sheet, bullet list, dimension callout, glass thickness, material, certification (e.g. ANSI Z97.1 / SGCC), wheel/hardware detail, color/finish table (e.g. BS Brushed Stainless, CP Chrome Polished, BM Black Matte), and custom size/model range table (e.g. 48" to 72") visible in ANY of the attached photos (especially technical/spec-sheet photos!).
2. Merge what you read in the photos with any accurate existing specs so NOTHING is missed.
3. Rewrite in clean "${voiceTone}" showroom copy for "${houseBrand}" with ZERO mention of third-party vendor names: ${forbidden.length ? forbidden.join(', ') : '(strip any vendor logos/names seen on the spec sheet)'}.
4. Identify which 0-based photo index (0 = Photo #1, 1 = Photo #2, etc.) is the technical spec sheet / dimension diagram (or -1 if none).
5. Return plain text only (no markdown asterisks or raw HTML).`;

        parts.push({ text: promptText });

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                description: {
                  type: Type.STRING,
                  description: 'Crisp 1-2 sentence showroom description incorporating key specs.',
                },
                features: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '4 to 10 complete, accurate specification bullets (include materials, dimensions, finishes, certifications, and size ranges found on the spec sheet).',
                },
                specSheetImageIndex: {
                  type: Type.INTEGER,
                  description: '0-based index of the photo that contains the spec sheet / technical diagram, or -1 if none.',
                },
                summaryNote: {
                  type: Type.STRING,
                  description: 'Short 1-sentence note of what specs were read from the photos.',
                },
              },
              required: ['description', 'features', 'specSheetImageIndex', 'summaryNote'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim()) as {
          description?: string;
          features?: string[];
          specSheetImageIndex?: number;
          summaryNote?: string;
        };

        results.push({
          id: itemId,
          description: String(parsed.description || it.description || ''),
          features: Array.isArray(parsed.features) ? parsed.features.map(String).slice(0, 12) : [],
          specSheetImageIndex:
            typeof parsed.specSheetImageIndex === 'number' ? parsed.specSheetImageIndex : -1,
          summaryNote: String(parsed.summaryNote || 'Extracted specs from photos.'),
        });
      }

      return res.json({ results });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI vision spec extraction failed.';
      return res.status(500).json({ error: msg });
    }
  });

  // "Missing Something? Tell the App" — AI revision assistant that listens to user feedback,
  // inspects vendor product/spec-sheet photos with Vision & re-checks vendor URLs when needed, and updates the page live.
  app.post('/api/ai/revise-page', async (req, res) => {
    try {
      const {
        feedback,
        inspectImages = true,
        vendorName = '',
        vendorStripTerms = [],
        brandProfile,
        pageState,
      } = req.body ?? {};

      const cleanFeedback = String(feedback || '').trim();
      if (!cleanFeedback) {
        return res.status(400).json({ error: 'Please tell the app what is missing or what you want changed.' });
      }

      const ai = getAiClient();
      const houseBrand = brandProfile?.brandName || 'Cabella Collections';
      const voiceTone = brandProfile?.voiceTone || 'Luxury Editorial';
      const forbidden: string[] = [
        ...(vendorName ? [String(vendorName)] : []),
        ...(Array.isArray(vendorStripTerms) ? vendorStripTerms.map(String) : []),
        ...(Array.isArray(brandProfile?.forbiddenTerms) ? brandProfile.forbiddenTerms.map(String) : []),
      ].filter((t) => t.trim().length > 0);

      const rawItems = Array.isArray(pageState?.items) ? (pageState.items as Record<string, unknown>[]) : [];
      const pricingMode = pageState?.pricingMode || 'hide';
      const keepModelNumbers = pageState?.keepModelNumbers !== false;
      const keepDescriptions = pageState?.keepDescriptions !== false;

      // Auto-detect if feedback asks about specs, photos, diagrams, dimensions, or missing vendor details
      const wantsVisualScan =
        Boolean(inspectImages) ||
        /\b(spec|specs|specification|picture|photo|image|under|hover|diagram|chart|size|dimension|finish|color|missing|detail|sheet|table)\b/i.test(
          cleanFeedback
        );

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

      // Optionally pull fresh details from individual Shopify product JSON or HTML if items have sourceProductUrl
      const enrichedVendorNotes: Record<string, string> = {};
      if (wantsVisualScan && rawItems.length > 0) {
        const itemsToInspect = rawItems.slice(0, 10);
        for (const it of itemsToInspect) {
          const itemId = String(it.id || '');
          const label = String(it.modelNumber || it.rebrandedName || itemId);

          // 1. Try grabbing secondary/spec-sheet image first (most vendor spec sheets are photo #2!)
          const altList = Array.isArray(it.alternateImageUrls)
            ? it.alternateImageUrls.map(String).filter(Boolean)
            : [];
          const secUrl = String(it.secondaryImageUrl || altList[1] || '');
          const primaryUrl = String(it.imageUrl || altList[0] || '');

          if (secUrl) {
            const secPart = await fetchImageAsInlinePart(secUrl);
            if (secPart) {
              parts.push({ text: `[Item ID "${itemId}" (${label}) — 2nd / Hover Spec-Sheet Photo]` });
              parts.push(secPart);
            }
          } else if (primaryUrl && itemsToInspect.length <= 6) {
            const primPart = await fetchImageAsInlinePart(primaryUrl);
            if (primPart) {
              parts.push({ text: `[Item ID "${itemId}" (${label}) — Primary Photo]` });
              parts.push(primPart);
            }
          }

          // 2. If item has a Shopify /products/<handle> sourceProductUrl, grab raw body_html text too so zero specs are missed
          const srcProdUrl = String(it.sourceProductUrl || '');
          if (srcProdUrl && /\/products\/[^/?#]+/i.test(srcProdUrl)) {
            try {
              const jsonUrl = `${srcProdUrl.split('?')[0].replace(/\/+$/, '')}.json`;
              const pResp = await fetchWithTimeout(
                jsonUrl,
                {
                  headers: {
                    Accept: 'application/json',
                    'User-Agent':
                      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                  },
                },
                6000
              );
              if (pResp.ok) {
                const pData = (await pResp.json()) as { product?: { body_html?: string } };
                if (pData.product?.body_html) {
                  const parsed = stripHtmlToLines(pData.product.body_html);
                  enrichedVendorNotes[itemId] = parsed.bullets.join(' | ').slice(0, 1200);
                }
              }
            } catch {
              // ignore non-Shopify product URLs
            }
          }
        }
      }

      const compactItems = rawItems.slice(0, 24).map((it) => {
        const id = String(it.id || '');
        return {
          id,
          modelNumber: String(it.modelNumber || ''),
          rebrandedName: String(it.rebrandedName || it.originalName || ''),
          description: String(it.description || '').slice(0, 800),
          features: Array.isArray(it.features) ? it.features.slice(0, 12).map(String) : [],
          price: String(it.price || ''),
          hasSecondPhoto: Boolean(
            it.secondaryImageUrl ||
              (Array.isArray(it.alternateImageUrls) && it.alternateImageUrls.length > 1)
          ),
          showSecondaryImage: Boolean(it.showSecondaryImage),
          freshVendorPageSpecs: enrichedVendorNotes[id] || undefined,
        };
      });

      const systemInstruction = `You are the interactive page-builder editor for "${houseBrand}" (${voiceTone} voice).
The user is reviewing a product collection page you built and is telling you directly what is missing or what they want fixed.

IMPORTANT — BUILT-IN AI PHOTO RETOUCHING & ORIGINAL SHOWROOM PHOTO ENGINE:
This application HAS a built-in AI Image Editor & Original Showroom Photo Generator that automatically runs right after your response whenever you set "imageAction.shouldEditImages = true".
NEVER tell the user "I am unable to edit or retouch image files" or ask them to manually upload cleaned images!
Whenever the user asks to remove logos, erase green circles/badges/watermarks, make original/duplicate/fresh showroom copies of product photos, clean spec-sheet photos, brighten photos, put photos on white backgrounds, or retouch ANY images:
- Set imageAction.shouldEditImages = true
- Set imageAction.target = "primary" (main product photos), "secondary" (spec-sheet / 2nd photos), or "both" (if they say "all photos" or mention both product & spec-sheet photos)
- Set imageAction.mode =
  * "recreate_showroom" (when the user asks to generate fresh original showroom photos, make exact copies / duplicates owned by their brand, or recreate watermarked product photos cleanly)
  * "recreate_studio_white" (when the user asks to recreate product photos as brand-new pure white studio photos)
  * "remove_logo_spec_sheet" (when cleaning logos off spec-sheet / diagram photos while keeping text intact)
  * "remove_logo" (for erasing logos/watermarks from regular product photos; automatically falls back to fresh showroom recreation if watermarked)
  * "white_background", "studio_enhance", or "custom"
- Set imageAction.instruction = a concise, exact visual instruction (e.g. "Create clean original luxury showroom photographs matching each shower door model and finish")
- In assistantSummary, confirm that you are running the AI Photo Engine on those images right now (along with any copy/spec changes you made).

STRICT RULES:
1. FOLLOW THE USER'S FEEDBACK COMPLETELY AND ACCURATELY. If they point out missing specs, dimensions, custom size tables, finishes, or details visible in the attached 2nd/spec-sheet photos or fresh vendor text, READ THOSE PHOTOS CAREFULLY and populate EVERY matching item with complete, accurate, well-formatted specs!
2. NEVER mention any third-party vendor name or forbidden terms: ${forbidden.length ? forbidden.join(', ') : '(strip any third-party vendor brand names seen in photos or source text)'}.
3. Preserve each existing item's exact "id" so photos stay linked. If the user explicitly asks to add a missing product that isn't in the list, you may add a new item with a new id like "item_added_1".
4. If the user asks to show/include the spec-sheet image or 2nd photo on the page (e.g. "put the spec sheet picture under each shower door"), set "enableSecondaryImages" to true (and set showSecondaryImage: true on those items). Otherwise keep each item's current showSecondaryImage value unless asked to hide it.
5. Respect pricing rule ("${pricingMode}") and model numbers rule (${keepModelNumbers ? 'keep exact model numbers' : 'hide model numbers'}) unless the user's feedback explicitly overrides them.
6. Respect descriptions rule (${keepDescriptions ? 'keep rich descriptions + up to 10 clean spec bullets per item' : 'minimal unless user asks for specs'}).
7. Output clean plain text only — no markdown asterisks, no raw HTML tags.`;

      const promptText = `USER'S FEEDBACK (WHAT IS MISSING OR NEEDS FIXING):
"${cleanFeedback}"

CURRENT PAGE STATE:
- Page Title: ${String(pageState?.rebrandedTitle || '')}
- Hero Headline: ${String(pageState?.heroHeadline || '')}
- Intro Copy: ${String(pageState?.editorialIntro || '').slice(0, 1500)}
- CTA Heading: ${String(pageState?.ctaHeading || '')}
- Items (${compactItems.length}):
${JSON.stringify(compactItems, null, 2)}

Apply the user's requested fix/additions across the page and all affected items, and populate imageAction if the user requested any photo editing, original showroom photo recreation, or logo/watermark removal.`;

      parts.push({ text: promptText });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              assistantSummary: {
                type: Type.STRING,
                description: 'Clear 1-2 sentence confirmation of exactly what was found and updated (and any photo edits triggered). Never claim you cannot edit images.',
              },
              rebrandedTitle: { type: Type.STRING },
              heroHeadline: { type: Type.STRING },
              editorialIntro: { type: Type.STRING },
              ctaHeading: { type: Type.STRING },
              enableSecondaryImages: {
                type: Type.BOOLEAN,
                description: 'True only if the user asked to display the 2nd/spec-sheet photo on product cards.',
              },
              imageAction: {
                type: Type.OBJECT,
                description: 'Trigger the built-in AI Image Editor / Showroom Photo Generator whenever the user requests logo/watermark removal, fresh showroom photo copies, background cleanup, or photo retouching.',
                properties: {
                  shouldEditImages: { type: Type.BOOLEAN },
                  target: {
                    type: Type.STRING,
                    description: 'One of: none, primary, secondary, both',
                  },
                  mode: {
                    type: Type.STRING,
                    description: 'One of: recreate_showroom, recreate_studio_white, remove_logo, remove_logo_spec_sheet, white_background, studio_enhance, custom',
                  },
                  instruction: {
                    type: Type.STRING,
                    description: 'Specific visual instruction for the AI Image Editor.',
                  },
                },
                required: ['shouldEditImages', 'target', 'mode', 'instruction'],
              },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    modelNumber: { type: Type.STRING },
                    rebrandedName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    features: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    price: { type: Type.STRING },
                    showSecondaryImage: { type: Type.BOOLEAN },
                  },
                  required: ['id', 'modelNumber', 'rebrandedName', 'description', 'features', 'price'],
                },
              },
            },
            required: [
              'assistantSummary',
              'rebrandedTitle',
              'heroHeadline',
              'editorialIntro',
              'ctaHeading',
              'imageAction',
              'items',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply your requested page changes.';
      return res.status(500).json({ error: msg });
    }
  });

  // =========================================================================
  // 3b. WordPress Replica Builder — Live Site Inventory & AI Page Composer
  // =========================================================================

  app.post('/api/wp/site-inventory', async (req, res) => {
    try {
      const { siteUrl: rawSiteUrl, username, appPassword } = req.body ?? {};
      const siteUrl = validateAndNormalizeUrl(rawSiteUrl);

      const authHeaders: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'MarquePressStudio/1.0',
      };
      if (username && appPassword) {
        authHeaders.Authorization = wpBasicAuth(username, appPassword);
      }

      const decodeBasic = (str: string) =>
        String(str || '')
          .replace(/&amp;/gi, '&')
          .replace(/&#0*38;/g, '&')
          .replace(/&#8217;/g, "'")
          .replace(/&#8211;/g, '–')
          .replace(/&#8212;/g, '—')
          .replace(/&quot;/g, '"')
          .replace(/&nbsp;/g, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      // Run parallel fetches for categories, products, wp-json namespaces, and homepage plugin hints
      const [catsResp, prodsResp, wcV3Resp, rootResp, homeResp] = await Promise.all([
        fetchWithTimeout(
          `${siteUrl}/wp-json/wp/v2/product_cat?per_page=100&orderby=count&order=desc`,
          { headers: authHeaders },
          15000
        ).catch(() => null),
        fetchWithTimeout(
          `${siteUrl}/wp-json/wp/v2/product?per_page=100&_embed`,
          { headers: authHeaders },
          18000
        ).catch(() => null),
        username && appPassword
          ? fetchWithTimeout(
              `${siteUrl}/wp-json/wc/v3/products?per_page=60`,
              { headers: authHeaders },
              15000
            ).catch(() => null)
          : Promise.resolve(null),
        fetchWithTimeout(`${siteUrl}/wp-json/`, { headers: authHeaders }, 12000).catch(() => null),
        fetchWithTimeout(`${siteUrl}/`, { headers: { 'User-Agent': 'MarquePressStudio/1.0' } }, 12000).catch(
          () => null
        ),
      ]);

      // 1. Categories
      const categories: Array<{ id: number; name: string; slug: string; count: number }> = [];
      const catNameById = new Map<number, string>();
      if (catsResp?.ok) {
        const rawCats = (await catsResp.json().catch(() => [])) as Array<{
          id: number;
          name?: string;
          slug?: string;
          count?: number;
        }>;
        for (const c of rawCats) {
          const name = decodeBasic(c.name || '');
          if (!name) continue;
          catNameById.set(c.id, name);
          categories.push({
            id: c.id,
            name,
            slug: c.slug || '',
            count: typeof c.count === 'number' ? c.count : 0,
          });
        }
      }

      // 2. WooCommerce v3 enrichment map (prices + full product galleries if permitted)
      const wcExtraById = new Map<
        number,
        { price: string; galleryUrls: string[]; sku: string; shortDesc: string }
      >();
      if (wcV3Resp?.ok) {
        const wcList = (await wcV3Resp.json().catch(() => [])) as Array<{
          id: number;
          price?: string;
          regular_price?: string;
          sku?: string;
          short_description?: string;
          images?: Array<{ src?: string }>;
        }>;
        for (const p of wcList) {
          wcExtraById.set(p.id, {
            price: p.price || p.regular_price || '',
            sku: p.sku || '',
            shortDesc: decodeBasic(p.short_description || ''),
            galleryUrls: (p.images || []).map((img) => img.src || '').filter(Boolean),
          });
        }
      }

      // 3. Products
      const products: Array<{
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
      }> = [];

      if (prodsResp?.ok) {
        const rawProds = (await prodsResp.json().catch(() => [])) as Array<{
          id: number;
          slug?: string;
          link?: string;
          title?: { rendered?: string };
          excerpt?: { rendered?: string };
          content?: { rendered?: string };
          product_cat?: number[];
          _embedded?: {
            'wp:featuredmedia'?: Array<{ source_url?: string }>;
          };
        }>;
        for (const p of rawProds) {
          const extra = wcExtraById.get(p.id);
          const featuredUrl = p._embedded?.['wp:featuredmedia']?.[0]?.source_url || extra?.galleryUrls[0] || '';
          const catIds = Array.isArray(p.product_cat) ? p.product_cat : [];
          const catNames = catIds.map((id) => catNameById.get(id) || '').filter(Boolean);

          // Extract any inline images inside product content if wc/v3 gallery wasn't returned
          const contentHtml = p.content?.rendered || '';
          const contentImgs = Array.from(contentHtml.matchAll(/<img[^>]+src=["']([^"']+)["']/gi))
            .map((m) => m[1])
            .filter((u) => /^https?:\/\//i.test(u));

          const galleryMerged = Array.from(
            new Set([featuredUrl, ...(extra?.galleryUrls || []), ...contentImgs].filter(Boolean))
          ).slice(0, 8);

          products.push({
            id: p.id,
            name: decodeBasic(p.title?.rendered || `Product #${p.id}`),
            slug: p.slug || '',
            link: p.link || `${siteUrl}/?p=${p.id}`,
            imageUrl: featuredUrl,
            galleryUrls: galleryMerged,
            categoryIds: catIds,
            categoryNames: catNames,
            shortDescription: extra?.shortDesc || decodeBasic(p.excerpt?.rendered || '').slice(0, 160),
            description: decodeBasic(contentHtml).slice(0, 600),
            price: extra?.price ? `$${extra.price}` : '',
            sku: extra?.sku || '',
          });
        }
      }

      // 4. Detect Installed Plugins (Elementor, ShopLentor, WooCommerce, WPForms, ACF, Slider Revolution)
      const rootJson = rootResp?.ok
        ? ((await rootResp.json().catch(() => null)) as {
            name?: string;
            namespaces?: string[];
          } | null)
        : null;
      const namespaces = Array.isArray(rootJson?.namespaces) ? rootJson.namespaces : [];
      const homeHtml = homeResp?.ok ? await homeResp.text().catch(() => '') : '';
      const combinedSignals = `${namespaces.join(' ')} ${homeHtml.slice(0, 120000)}`.toLowerCase();

      const plugins = [
        {
          slug: 'elementor',
          name: 'Elementor',
          widgetHint: 'Section Headings, Hero Banners, Split Layouts & Native .json Templates',
          detected: combinedSignals.includes('elementor'),
        },
        {
          slug: 'woolentor-addons',
          name: 'ShopLentor (WL: Product Grid - Luxury)',
          widgetHint: 'Luxury 3-column product cards with category badge, serif titles & View Details',
          detected: combinedSignals.includes('woolentor') || combinedSignals.includes('shoplentor'),
        },
        {
          slug: 'woocommerce',
          name: 'WooCommerce',
          widgetHint: 'Live product catalog, categories, galleries & Add to Order',
          detected: namespaces.some((n) => n.startsWith('wc/')) || products.length > 0,
        },
        {
          slug: 'wpforms',
          name: 'WPForms',
          widgetHint: 'Showroom quote & contact inquiry forms',
          detected: combinedSignals.includes('wpforms'),
        },
        {
          slug: 'acf',
          name: 'Advanced Custom Fields PRO',
          widgetHint: 'Structured product specifications & custom fields',
          detected: namespaces.some((n) => n.startsWith('acf/')) || combinedSignals.includes('acf'),
        },
        {
          slug: 'revslider',
          name: 'Slider Revolution',
          widgetHint: 'Hero visual showcases & showroom banners',
          detected: combinedSignals.includes('revslider') || combinedSignals.includes('rs-module'),
        },
      ];

      return res.json({
        siteName: decodeBasic(rootJson?.name || siteUrl),
        categories,
        products,
        plugins,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load WordPress site inventory.',
      });
    }
  });

  app.post('/api/ai/wp-replica-compose', async (req, res) => {
    try {
      const {
        instruction,
        referenceImageDataUrl,
        currentPage,
        availableCategories = [],
        availableProducts = [],
        installedPlugins = [],
        brandName = 'Cabella Collections',
      } = req.body ?? {};

      if (!instruction || !String(instruction).trim()) {
        return res.status(400).json({ error: 'Please tell the builder what you want to create or change.' });
      }

      const ai = getAiClient();

      const compactCats = (availableCategories as Array<{ id: number; name: string; count: number }>)
        .slice(0, 60)
        .map((c) => `${c.id}: "${c.name}" (${c.count} items)`)
        .join('\n');

      const compactProds = (availableProducts as Array<{ id: number; name: string; categoryNames?: string[] }>)
        .slice(0, 80)
        .map((p) => `${p.id}: "${p.name}" [${(p.categoryNames || []).join(', ')}]`)
        .join('\n');

      const pluginNames = (installedPlugins as Array<{ name: string; detected?: boolean }>)
        .filter((p) => p.detected !== false)
        .map((p) => p.name)
        .join(', ');

      const systemPrompt = `You are the WordPress + Elementor + ShopLentor Page Architect for "${brandName}".
Your job is to replicate the user's real WordPress site layout (like their "Cabinets / Sinks" and "Flooring" pages) using their actual plugins (${pluginNames || 'Elementor, ShopLentor WL: Product Grid - Luxury, WooCommerce, WPForms'}) and their REAL WooCommerce categories and products.

CRITICAL DESIGN RULES FOR ${brandName}:
- Section titles use Elementor Heading ("elementor_heading") centered in vibrant red/coral ("#fd3f31"), like "Framed Cabinets", "GH Flooring 6 & 8 Mil", or "Frameless Shower Doors".
- Product grids use ShopLentor's "WL: Product Grid - Luxury" ("woolentor_luxury_grid") in 3 columns by default (unless user asks for 2 or 4 columns), showing the category badge (e.g. "FRAMED", "SGG FLOORING"), Georgia serif title, 1-line subtitle, optional price, outlined "ADD TO ORDER →" button, and "View Details".
- Whenever the user references an existing category or products from their store, ALWAYS map "gridSource" to "woo_category" (with the exact numeric wooCategoryId + wooCategoryName from the catalog below) OR "woo_manual" (with exact numeric wooProductIds from the catalog below)!
- If the user asks for a brand-new product line not yet in WooCommerce, keep existing saved_draft / custom items or create a clean structured placeholder grid ready to populate.
- If the user attached a reference screenshot, carefully replicate its section rhythm, column count, typography hierarchy, headings, badges, and call-to-action flow using the allowed section types:
  1. "elementor_heading" (pluginLabel: "Elementor Heading") — centered section heading (default headingColor "#fd3f31") + optional short subtitle
  2. "woolentor_luxury_grid" (pluginLabel: "WL: Product Grid - Luxury") — ShopLentor luxury product grid
  3. "hero_banner" (pluginLabel: "Elementor Hero Section") — clean top intro banner with heading, body, optional button
  4. "feature_split" (pluginLabel: "Elementor Image + Text Split") — 2-column showcase with heading, body, bullet points, optional CTA button
  5. "wpforms_cta" (pluginLabel: "WPForms Quote / Contact CTA") — clean bottom showroom inquiry / quote request section
- When editing an existing page (currentPage provided), preserve untouched sections unless the user explicitly asks to replace or rebuild the entire page.
- Return crisp JSON matching the schema. Keep "summary" to 1-2 friendly sentences explaining what you built or updated.`;

      const userText = `USER REQUEST:
${String(instruction).trim()}

CURRENT PAGE STATE:
${JSON.stringify(currentPage || { title: '', slug: '', accentColor: '#fd3f31', sections: [] }).slice(0, 6000)}

LIVE WOOCOMMERCE CATEGORIES ON SITE:
${compactCats || '(none loaded yet)'}

LIVE WOOCOMMERCE PRODUCTS ON SITE (sample up to 80):
${compactProds || '(none loaded yet)'}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (typeof referenceImageDataUrl === 'string' && referenceImageDataUrl.startsWith('data:image/')) {
        const match = referenceImageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          parts.push({
            inlineData: {
              mimeType: match[1],
              data: match[2],
            },
          });
        }
      }
      parts.push({ text: userText });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              title: { type: Type.STRING },
              slug: { type: Type.STRING },
              accentColor: { type: Type.STRING },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    type: {
                      type: Type.STRING,
                      description:
                        'One of: elementor_heading, woolentor_luxury_grid, hero_banner, feature_split, wpforms_cta',
                    },
                    pluginLabel: { type: Type.STRING },
                    heading: { type: Type.STRING },
                    subheading: { type: Type.STRING },
                    body: { type: Type.STRING },
                    headingColor: { type: Type.STRING },
                    align: { type: Type.STRING },
                    buttonLabel: { type: Type.STRING },
                    buttonUrl: { type: Type.STRING },
                    bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
                    gridSource: { type: Type.STRING },
                    wooCategoryId: { type: Type.INTEGER },
                    wooCategoryName: { type: Type.STRING },
                    wooProductIds: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                    savedPageId: { type: Type.STRING },
                    columns: { type: Type.INTEGER },
                    categoryBadgeOverride: { type: Type.STRING },
                    showTopBadge: { type: Type.BOOLEAN },
                    showCenterBadge: { type: Type.BOOLEAN },
                    showSubtitle: { type: Type.BOOLEAN },
                    showPrice: { type: Type.BOOLEAN },
                    showAddToOrder: { type: Type.BOOLEAN },
                    addToOrderText: { type: Type.STRING },
                    showViewDetails: { type: Type.BOOLEAN },
                    viewDetailsText: { type: Type.STRING },
                  },
                  required: ['id', 'type', 'pluginLabel'],
                },
              },
            },
            required: ['summary', 'title', 'slug', 'accentColor', 'sections'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to compose WordPress replica page.',
      });
    }
  });

  // =========================================================================
  // 4. Vite Dev Middleware / Production Static Assets
  // =========================================================================

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MarquePress Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MarquePress Studio server:', err);
  process.exit(1);
});
