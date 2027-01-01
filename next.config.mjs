/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Arena previews are reached through a per-sandbox e2b.app origin.
  allowedDevOrigins: ["*.e2b.app"],
};

export default nextConfig;
