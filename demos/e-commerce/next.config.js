/** @type {import('next').NextConfig} */
const nextConfig = {
  // Using Fiber-based approach - no SWC plugin needed
  // Ensure source maps are enabled for React Fiber debug info
  productionBrowserSourceMaps: true,
  
  // Enable source maps in development
  // webpack: (config, { dev, isServer }) => {
  //   if (dev && !isServer) {
  //     // Use eval-source-map for better source map support with React Fiber
  //     config.devtool = 'source-map';
  //   }
  //   return config;
  // },
};

module.exports = nextConfig;
