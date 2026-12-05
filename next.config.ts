import type { NextConfig } from 'next';

const config: NextConfig = {
  // The codespace preview is opened on its forwarded address (*.app.github.dev); Next.js only
  // lets its own host use the live-reload connection, so that address is named here. A built
  // app ignores this.
  allowedDevOrigins: ['*.app.github.dev'],
  // The Next.js badge in the corner means nothing to people reviewing a preview in a codespace.
  ...(process.env.CODESPACES === 'true' ? { devIndicators: false as const } : {}),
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
