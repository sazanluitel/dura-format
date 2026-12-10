// Security headers for serving the built app. Used by `vite preview` (so the e2e tests run under them)
// and copied into the nginx example in docs/DEPLOY.md: change both together.

/**
 * Everything is same-origin. 'wasm-unsafe-eval' lets pdf.js run its image decoders (JPEG 2000, JBIG2);
 * blob: covers the print frame, page images and saved files; inline styles are set by the app on
 * placed items and pages.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
