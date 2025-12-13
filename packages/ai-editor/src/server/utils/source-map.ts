// =============================================================================
// FILE: lib/source-map-resolver.ts
// Source map resolution utility for Next.js dev mode
// =============================================================================

import { SourceMapConsumer } from "@jridgewell/source-map";
import fs from "fs/promises";
import path from "path";

interface CompiledPosition {
  filePath: string;
  line: number;
  column: number;
  chunkId?: string;
}

interface OriginalPosition {
  source: string;
  line: number;
  column: number;
}

// (SourceMapConsumer as any).initialize({
//   "lib/mappings.wasm": require.resolve("source-map/lib/mappings.wasm"),
// });

/**
 * Parse _debugStack format to extract compiled position
 * Format: "at ComponentName (file-path:line:column)"
 * With turbopack, the file path is the compiled JS file path
 */
export function parseDebugStack(stack: string | any): CompiledPosition | null {
  if (!stack) return null;

  const stackStr =
    typeof stack === "string" ? stack : stack.stack || String(stack);
  const frames = stackStr.split("\n");

  const skipPatterns = [
    "node_modules",
    "SegmentViewNode",
    "LayoutRouter",
    "ErrorBoundary",
    "fakeJSXCallSite",
  ];

  for (const frame of frames) {
    if (skipPatterns.some((p) => frame.includes(p))) continue;

    // Match: at Name (path:line:col) or at Name (path?id:line:col)
    // Also handle file:// URLs and about://React/Server/ prefixes in the path
    const match = frame.match(/at\s+(\w+)\s+\((.+?):(\d+):(\d+)\)?$/);
    if (match) {
      let filePath = match[2];
      const line = parseInt(match[3], 10);
      const column = parseInt(match[4], 10);

      // Extract chunk ID if present (e.g., "path?21" -> chunkId: "21")
      // Need to do this before cleaning, as the query param is before the line:col
      let chunkId: string | undefined;
      const chunkMatch = filePath.match(/\?([^:]+)$/);
      if (chunkMatch) {
        chunkId = chunkMatch[1];
        filePath = filePath.replace(/\?[^:]*$/, "");
      }

      // With turbopack, preserve the full file path (don't clean webpack patterns)
      // The path is already the compiled file path we need
      // Handle about://React/Server/file://... format
      filePath = cleanPathTurbopack(filePath);

      if (!shouldSkip(filePath)) {
        console.log("parseDebugStack extracted:", { filePath, line, column });
        return { filePath, line, column, chunkId };
      }
    }
  }

  console.log(
    "parseDebugStack: no valid frame found in stack:",
    stackStr.substring(0, 200),
  );
  return null;
}

/**
 * Parse debug stack to extract both component instance (parent) and definition
 * Returns up to 2 frames: [componentDefinition, parentInstance]
 */
export function parseDebugStackFrames(stack: string | any): CompiledPosition[] {
  if (!stack) return [];

  const stackStr =
    typeof stack === "string" ? stack : stack.stack || String(stack);
  const frames = stackStr.split("\n");

  const skipPatterns = [
    "node_modules",
    "SegmentViewNode",
    "LayoutRouter",
    "ErrorBoundary",
    "fakeJSXCallSite",
    "react_stack_bottom_frame",
  ];

  const positions: CompiledPosition[] = [];

  for (const frame of frames) {
    if (skipPatterns.some((p) => frame.includes(p))) continue;

    const match = frame.match(/at\s+(\w+)\s+\((.+?):(\d+):(\d+)\)?$/);
    if (match) {
      const componentName = match[1];
      let filePath = match[2];
      const line = parseInt(match[3], 10);
      const column = parseInt(match[4], 10);

      // Extract chunk ID
      let chunkId: string | undefined;
      const chunkMatch = filePath.match(/\?([^:]+)$/);
      if (chunkMatch) {
        chunkId = chunkMatch[1];
        filePath = filePath.replace(/\?[^:]*$/, "");
      }

      filePath = cleanPathTurbopack(filePath);

      if (!shouldSkip(filePath)) {
        positions.push({ filePath, line, column, chunkId });

        // Get up to 2 frames: component definition and parent instance
        if (positions.length >= 2) break;
      }
    }
  }

  console.log(`parseDebugStackFrames extracted ${positions.length} frames:`, positions);
  return positions;
}

/**
 * Clean paths for turbopack - preserve full file paths, only clean protocol prefixes
 */
function cleanPathTurbopack(p: string): string {
  // Remove protocol prefixes but preserve the actual file path
  // Handle about://React/Server/file://... format from React Server Components
  let cleaned = p;

  // Remove about://React/Server/ prefix first (this wraps file:// URLs)
  cleaned = cleaned.replace(/^about:\/\/React\/Server\//, "");

  // Remove file:// protocol (may appear after about://React/Server/)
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
    console.warn("Failed to decode URL-encoded path:", cleaned, e);
  }

  // Remove other protocol prefixes
  cleaned = cleaned
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.\//, "")
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\//, "")
    .replace(/^webpack-internal:\/\//, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^\([^)]+\)\//, "")
    .replace(/\?.*$/, "");

  // If the path starts with .next, it's likely a compiled file path - preserve it
  if (cleaned.startsWith(".next/") || path.isAbsolute(cleaned)) {
    return cleaned;
  }

  return cleaned;
}

/**
 * Clean webpack-internal paths to get the actual file path (legacy, for non-turbopack)
 */
function cleanPath(p: string): string {
  return cleanPathTurbopack(p);
}
function normalizeSourcePath(source: string, projectRoot: string): string {
  let cleaned = cleanPath(source);
  cleaned = cleaned.replace(/\\/g, "/");
  if (cleaned.startsWith(projectRoot)) {
    cleaned = cleaned.substring(projectRoot.length + 1);
  }
  return cleaned.replace(/^\/+/, "");
}

/**
 * Check if path should be skipped
 */
function shouldSkip(p: string): boolean {
  if (!p) return true;
  return ["node_modules", "next/dist", "react-dom"].some((s) => p.includes(s));
}

/**
 * Resolve original source position from compiled position
 * With turbopack, source maps are separate .map files with the same path as the compiled file
 */
export async function resolveOriginalPosition(
  compiledPos: CompiledPosition,
  projectRoot: string,
): Promise<OriginalPosition | null> {
  try {
    console.log("resolveOriginalPosition called with:", compiledPos);

    // With turbopack, the filePath from React is the compiled JS file path
    // The source map is the same path with .map appended
    let compiledFilePath = compiledPos.filePath;

    // Normalize the path (handle file:// URLs, URL encoding, etc.)
    compiledFilePath = cleanPathTurbopack(compiledFilePath);
    console.log("After cleanPathTurbopack:", compiledFilePath);

    // Check if it's an HTTP URL (from dev server)
    if (compiledFilePath.startsWith("http://") || compiledFilePath.startsWith("https://")) {
      // Convert HTTP URL to filesystem path
      // e.g., http://localhost:3002/_next/static/chunks/... -> <projectRoot>/.next/dev/static/chunks/...
      const url = new URL(compiledFilePath);
      const pathname = url.pathname; // e.g., /_next/static/chunks/...

      // Map to filesystem (dev server serves from .next/dev/)
      if (pathname.startsWith("/_next/")) {
        // Replace /_next/ with .next/dev/
        const relativePath = pathname.substring("/_next/".length); // e.g., static/chunks/...
        compiledFilePath = path.join(projectRoot, ".next", "dev", relativePath);
      } else {
        console.warn("Unexpected HTTP URL path:", pathname);
        return null;
      }
    }
    // Resolve the path relative to project root
    else if (!path.isAbsolute(compiledFilePath)) {
      // If it starts with .next, it's relative to project root
      if (compiledFilePath.startsWith(".next/")) {
        compiledFilePath = path.resolve(projectRoot, compiledFilePath);
      } else {
        // Try to resolve as-is first
        const resolved = path.resolve(projectRoot, compiledFilePath);
        if (await fileExists(resolved)) {
          compiledFilePath = resolved;
        } else {
          // Try common locations
          const possiblePaths = [
            path.join(projectRoot, ".next", "dev", compiledFilePath),
            path.join(projectRoot, compiledFilePath),
          ];
          for (const tryPath of possiblePaths) {
            if (await fileExists(tryPath)) {
              compiledFilePath = tryPath;
              break;
            }
          }
        }
      }
    }
    // If already absolute, just normalize it
    else {
      compiledFilePath = path.normalize(compiledFilePath);
    }

    console.log("Normalized compiled file path:", compiledFilePath);

    // Check if the compiled file exists (for debugging)
    const compiledExists = await fileExists(compiledFilePath);
    console.log(
      "Compiled file exists:",
      compiledExists,
      "at:",
      compiledFilePath,
    );
    if (!compiledExists) {
      console.error(
        `Compiled file not found: ${compiledFilePath} (from parsed: ${compiledPos.filePath})`,
      );
      // Still try to find the source map, in case the file was moved
    }

    // Append .map to get the source map file path
    const sourceMapPath = compiledFilePath + ".map";
    console.log("Looking for source map at:", sourceMapPath);

    // Check if source map file exists
    const sourceMapExists = await fileExists(sourceMapPath);
    console.log("Source map exists:", sourceMapExists);
    if (!sourceMapExists) {
      console.error(
        `Source map not found: ${sourceMapPath} (from compiled: ${compiledPos.filePath}, normalized: ${compiledFilePath})`,
      );
      // Try alternative paths
      const altPaths = [
        compiledFilePath.replace(/\.js$/, ".map"),
        path.join(
          path.dirname(compiledFilePath),
          path.basename(compiledFilePath) + ".map",
        ),
      ];
      console.log("Trying alternative paths:", altPaths);
      for (const altPath of altPaths) {
        if (await fileExists(altPath)) {
          console.log("Found source map at alternative path:", altPath);
          return await resolveFromSourceMap(altPath, compiledPos, projectRoot);
        }
      }
      return null;
    }

    return await resolveFromSourceMap(sourceMapPath, compiledPos, projectRoot);
  } catch (error) {
    console.error("Error resolving source map:", error);
    return null;
  }
}

async function resolveFromSourceMap(
  sourceMapPath: string,
  compiledPos: CompiledPosition,
  projectRoot: string,
): Promise<OriginalPosition | null> {
  try {
    // Read the source map file
    const sourceMapContent = await fs.readFile(sourceMapPath, "utf-8");
    const sourceMap = JSON.parse(sourceMapContent);

    // Handle empty source maps (common with server-side bundles)
    if (
      (!sourceMap.sources || sourceMap.sources.length === 0) &&
      (!sourceMap.sections || sourceMap.sections.length === 0)
    ) {
      console.warn(
        "Empty source map detected, cannot resolve position:",
        sourceMapPath,
      );
      return null;
    }

    // Handle sectioned source maps (turbopack uses these)
    if (sourceMap.sections) {
      // Find the section that contains our line
      // Sections are ordered by offset, find the last section that starts before our position
      // Offset is 0-indexed, compiledPos.line is 1-indexed
      let matchingSection = null;
      for (let i = sourceMap.sections.length - 1; i >= 0; i--) {
        const section = sourceMap.sections[i];
        const offset = section.offset;
        const sectionStartLine1Indexed = offset.line + 1;
        // Check if our position is at or after this section's start
        if (
          compiledPos.line > sectionStartLine1Indexed ||
          (compiledPos.line === sectionStartLine1Indexed &&
            compiledPos.column >= offset.column)
        ) {
          matchingSection = section;
          break;
        }
      }

      if (matchingSection && matchingSection.map) {
        const sectionMap = matchingSection.map;
        const offset = matchingSection.offset;

        // Use the section's source map
        let consumer: SourceMapConsumer;
        try {
          consumer = await new SourceMapConsumer(sectionMap);
        } catch (error) {
          console.error("Error creating SourceMapConsumer:", error);
          return null;
        }
        try {
          // Adjust line/column relative to section offset
          // Offset is 0-indexed, source-map library uses 1-indexed lines
          // If offset is {line: 14, column: 0}, section starts at line 15 (1-indexed)
          // For compiled line 82 (1-indexed) with offset 14, adjusted line = 82 - 14 = 68 (1-indexed)
          const adjustedLine = compiledPos.line - offset.line;
          const adjustedColumn =
            compiledPos.line === offset.line + 1
              ? compiledPos.column - offset.column
              : compiledPos.column;

          const originalPos = consumer.originalPositionFor({
            line: adjustedLine,
            column: adjustedColumn,
          });

          if (originalPos.source && originalPos.line !== null) {
            const source = normalizeSourcePath(
              originalPos.source || "",
              projectRoot,
            );

            return {
              source,
              line: originalPos.line,
              column: originalPos.column ?? 0,
            };
          }
        } finally {
          consumer.destroy();
        }
      }
      return null;
    }

    // Handle regular (non-sectioned) source maps
    const consumer = await new SourceMapConsumer(sourceMap);
    try {
      const originalPos = consumer.originalPositionFor({
        line: compiledPos.line,
        column: compiledPos.column,
      });

      if (originalPos.source && originalPos.line !== null) {
        const source = normalizeSourcePath(
          originalPos.source || "",
          projectRoot,
        );

        return {
          source,
          line: originalPos.line,
          column: originalPos.column ?? 0,
        };
      }
    } finally {
      consumer.destroy();
    }

    return null;
  } catch (error) {
    console.error("Error resolving source map:", error);
    return null;
  }
}

/**
 * Check if a file exists
 */
async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Extract ALL source maps from compiled JS content (legacy, for webpack)
 * Returns array of source maps since webpack bundles can have multiple
 */
function extractAllSourceMaps(content: string): any[] {
  const sourceMaps: any[] = [];

  // Find all inline source maps (data URLs)
  const inlinePattern =
    /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+)/g;
  let match;

  while ((match = inlinePattern.exec(content)) !== null) {
    try {
      const base64Data = match[1];
      const jsonStr = Buffer.from(base64Data, "base64").toString("utf-8");
      const sourceMap = JSON.parse(jsonStr);
      sourceMaps.push(sourceMap);
    } catch (err) {
      console.error("Error parsing inline source map:", err);
    }
  }

  return sourceMaps;
}

/**
 * Extract source map from compiled JS content (single map, for backwards compat)
 */
function extractSourceMap(content: string): any | null {
  const maps = extractAllSourceMaps(content);
  return maps.length > 0 ? maps[0] : null;
}

/**
 * Helper to get original position from _debugStack
 * Combines parsing and resolution into one function
 */
export async function getOriginalPositionFromDebugStack(
  debugStack: string | any,
  projectRoot: string,
): Promise<OriginalPosition | null> {
  const compiledPos = parseDebugStack(debugStack);
  if (!compiledPos) return null;

  return await resolveOriginalPosition(compiledPos, projectRoot);
}
