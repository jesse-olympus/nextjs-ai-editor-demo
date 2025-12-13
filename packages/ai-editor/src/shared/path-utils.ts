/**
 * Shared path utilities for cleaning and normalizing file paths
 * Used by both client and server for consistent path handling
 */

/**
 * Clean a file path by removing protocol prefixes and URL encoding
 * Works with Turbopack, Webpack, and React Server Components paths
 */
export function cleanPath(filePath: string): string {
  if (!filePath) return "";

  let cleaned = filePath;

  // Remove about://React/Server/ prefix first (wraps file:// URLs)
  cleaned = cleaned.replace(/^about:\/\/React\/Server\//, "");

  // Remove file:// protocol
  if (cleaned.startsWith("file://")) {
    cleaned = cleaned.replace(/^file:\/\//, "");
  }

  // Decode URL-encoded paths (e.g., %5B becomes [, %5D becomes ])
  try {
    if (cleaned.includes("%")) {
      cleaned = decodeURIComponent(cleaned);
    }
  } catch (e) {
    // If decoding fails, continue with original
  }

  // Remove other protocol prefixes
  cleaned = cleaned
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.\//, "")
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\//, "")
    .replace(/^webpack-internal:\/\//, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^\([^)]+\)\//, "")
    .replace(/^\.\//, "")
    .replace(/\?.*$/, "");

  return cleaned;
}

/**
 * Normalize a source path by cleaning it and making it relative to project root
 * @param source - The source path to normalize
 * @param projectRoot - The project root directory
 * @returns Normalized relative path
 */
export function normalizeSourcePath(source: string, projectRoot: string): string {
  let cleaned = cleanPath(source);

  // Normalize path separators to forward slashes
  cleaned = cleaned.replace(/\\/g, "/");

  // Remove project root prefix if present
  if (cleaned.startsWith(projectRoot)) {
    cleaned = cleaned.substring(projectRoot.length + 1);
  }

  // Remove leading slashes
  return cleaned.replace(/^\/+/, "");
}

/**
 * Check if a file path should be skipped (e.g., node_modules, framework internals)
 * @param filePath - The file path to check
 * @param additionalSkipPatterns - Additional patterns to skip (optional)
 * @returns true if the path should be skipped
 */
export function shouldSkipPath(
  filePath: string,
  additionalSkipPatterns: string[] = []
): boolean {
  if (!filePath) return true;

  const defaultSkipPatterns = ["node_modules", "next/dist", "react-dom"];
  const allPatterns = [...defaultSkipPatterns, ...additionalSkipPatterns];

  return allPatterns.some((pattern) => filePath.includes(pattern));
}
