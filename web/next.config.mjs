/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NODE_ENV === 'development' ? '.next' : 'build',
  trailingSlash: false,
  images: { unoptimized: true },
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Allow the sandbox live-preview host to reach dev resources (HMR etc.)
  allowedDevOrigins: [
    '3000-iaxbupdfb22ccuk2w1fbx.e2b.app',
  ],
};

if (process.env.NODE_ENV === 'development') {
  const backend = process.env.GENISI_API_ORIGIN || 'http://127.0.0.1:8000';
  nextConfig.rewrites = async () => [
    { source: '/api/:path*', destination: `${backend}/api/:path*` },
    { source: '/classic', destination: `${backend}/classic` },
    { source: '/static/:path*', destination: `${backend}/static/:path*` },
  ];
} else {
  nextConfig.output = 'export';
}

export default nextConfig;
