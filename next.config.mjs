/** @type {import('next').NextConfig} */
const nextConfig = {
  // Avoid heavy Turbopack disk writes during Windows development.
  ...(process.platform === 'win32' && {
    experimental: { turbopackFileSystemCacheForDev: false },
  }),
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
};

export default nextConfig;
