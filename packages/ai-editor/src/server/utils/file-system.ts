// =============================================================================
// FILE: lib/ai-editor-utils.ts
// Shared utilities for AI editor API routes
// =============================================================================

import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";

/**
 * Validate that we're in development mode
 * Returns error response if not in dev mode, null otherwise
 */
export function validateDevMode(): NextResponse | null {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { success: false, error: "Development mode only" },
      { status: 403 },
    );
  }
  return null;
}

/**
 * Normalize file path by removing webpack/turbopack prefixes
 */
export function normalizePath(filePath: string): string {
  return filePath
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.?/, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^\.\//, "")
    .replace(/\?.*$/, "");
}

/**
 * Resolve a file path to an absolute path within the project
 * Returns null if file doesn't exist or is outside project root
 */
export async function resolveFilePath(
  projectRoot: string,
  normalizedPath: string,
): Promise<string | null> {
  const candidates = [
    path.resolve(projectRoot, normalizedPath),
    path.resolve(projectRoot, "src", normalizedPath),
    path.resolve(projectRoot, "app", normalizedPath),
  ];

  for (const candidate of candidates) {
    // Security: ensure path is within project root
    if (!candidate.startsWith(projectRoot)) continue;

    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // File doesn't exist, try next candidate
    }
  }

  return null;
}

/**
 * Validate that a file path is within the project root (security check)
 */
export function isPathSecure(
  absolutePath: string,
  projectRoot: string,
): boolean {
  return absolutePath.startsWith(projectRoot);
}

/**
 * Check if a file exists
 */
export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
