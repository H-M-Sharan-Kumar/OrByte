import type { NextConfig } from 'next';

// The browser only talks to this origin; /api/v1/* is proxied to the NestJS API, so auth cookies are first-party
// and the API needs no CORS.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:3000';

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
};

export default nextConfig;
