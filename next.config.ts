import type { NextConfig } from 'next';

// A preview copy (VOILA_MODE=preview, see scripts/preview.mjs) runs as a development server
// on a public address. Next.js only lets its own host use the live-reload connection, so the
// addresses a preview or a codespace is reached on are named here; a built app ignores this.
const devHosts = ['*.up.railway.app', '*.app.github.dev', process.env.RAILWAY_PUBLIC_DOMAIN, process.env.VOILA_PREVIEW_HOST]
  .filter((h): h is string => !!h)
  .map((h) => h.replace(/^https?:\/\//, '').replace(/[:/].*$/, ''));

const config: NextConfig = {
  allowedDevOrigins: devHosts,
  // The Next.js badge in the corner means nothing to people reviewing a preview.
  ...(process.env.VOILA_MODE === 'preview' ? { devIndicators: false as const } : {}),
  // The Agent SDK starts a bundled binary; it must load from node_modules, not a bundle.
  serverExternalPackages: ['@anthropic-ai/claude-agent-sdk', 'unpdf', 'sharp', 'potrace', '@napi-rs/canvas'],
  experimental: {
    // Sign-in runs on every request and holds a copy of each upload; the default 10 MB
    // would silently cut off larger fonts, guidelines and brand-folder batches.
    proxyClientMaxBodySize: '70mb',
  },
  // A built app only serves files that were in `public` at build time; brand files
  // added later (new logos, fonts, photos) are read from disk by this route instead.
  async rewrites() {
    return { beforeFiles: [], afterFiles: [], fallback: [{ source: '/brands/:path*', destination: '/brand-files/:path*' }] };
  },
};

export default config;
