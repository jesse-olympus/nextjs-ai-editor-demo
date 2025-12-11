// =============================================================================
// FILE: app/api/ai-editor/read/route.ts
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import {
  parseDebugStack,
  resolveOriginalPosition,
} from "@/lib/source-map-resolver";

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { success: false, error: "Dev only" },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(req.url);
  let filePath = searchParams.get("path") || "";
  let lineNumber = parseInt(searchParams.get("line") || "1");
  const tagName = searchParams.get("tagName") || "";
  const nthOfType = parseInt(searchParams.get("nthOfType") || "0");
  const debugStack = searchParams.get("debugStack") || "";

  const projectRoot = process.cwd();

  // If debugStack is provided, try to resolve original position using source maps
  if (debugStack) {
    const compiledPos = parseDebugStack(debugStack);
    if (compiledPos) {
      const originalPos = await resolveOriginalPosition(
        compiledPos,
        projectRoot,
      );
      if (originalPos) {
        // Use the resolved original position
        filePath = originalPos.source;
        lineNumber = originalPos.line;
      }
    }
  }

  // Normalize path - with turbopack, preserve the actual file path
  const normalizedPath = filePath
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.\//, "")
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\//, "")
    .replace(/^webpack-internal:\/\//, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^\.\//, "")
    .replace(/\?.*$/, "");

  // Try multiple locations
  const tryPaths = [
    path.resolve(projectRoot, normalizedPath),
    path.resolve(projectRoot, "src", normalizedPath),
    path.resolve(projectRoot, "app", normalizedPath),
  ];

  let content = "";

  for (const tryPath of tryPaths) {
    if (!tryPath.startsWith(projectRoot)) continue;
    try {
      content = await fs.readFile(tryPath, "utf-8");
      break;
    } catch {}
  }

  if (!content) {
    return NextResponse.json(
      { success: false, error: "File not found" },
      { status: 404 },
    );
  }

  const lines = content.split("\n");

  // Find the specific element if tag info provided
  let elementLine = lineNumber;
  let elementEndLine = lineNumber;
  if (tagName && nthOfType > 0) {
    const found = findElementLine(lines, lineNumber, tagName, nthOfType);
    if (found) {
      elementLine = found.startLine;
      elementEndLine = found.endLine;
    }
  }

  // Return context around the element
  const contextBefore = 3;
  const contextAfter = 20;
  const start = Math.max(0, elementLine - contextBefore - 1);
  const end = Math.min(lines.length, elementLine + contextAfter);

  const preview = lines.slice(start, end).join("\n");

  return NextResponse.json({
    success: true,
    content: preview,
    lineStart: start + 1,
    lineEnd: end,
    elementLine,
    totalLines: lines.length,
  });
}

interface ElementBounds {
  startLine: number;
  endLine: number;
}

/**
 * Find the line of a specific element within a component
 */
function findElementLine(
  lines: string[],
  componentLine: number,
  tagName: string,
  nthOfType: number,
): ElementBounds | null {
  // First find the component bounds
  let componentStartLine = componentLine;
  let componentEndLine = lines.length;

  // Search backwards for component start
  for (let i = componentLine - 1; i >= Math.max(0, componentLine - 50); i--) {
    if (
      /^\s*(export\s+)?(default\s+)?function\s+\w+|^\s*(export\s+)?(const|let)\s+\w+\s*=/.test(
        lines[i],
      )
    ) {
      componentStartLine = i + 1;
      break;
    }
  }

  // Search forward for component end (bracket matching)
  let depth = 0;
  let started = false;
  for (let i = componentStartLine - 1; i < lines.length; i++) {
    for (const char of lines[i]) {
      if (char === "{" || char === "(") {
        depth++;
        started = true;
      }
      if (char === "}" || char === ")") depth--;
    }
    if (started && depth === 0) {
      componentEndLine = i + 1;
      break;
    }
  }

  // Now find the nth occurrence of the tag and its bounds
  let count = 0;
  const tagPattern = new RegExp(`<${tagName}(?:\\s|>|$|/)`);

  for (let i = componentStartLine - 1; i < componentEndLine; i++) {
    if (tagPattern.test(lines[i])) {
      count++;
      if (count === nthOfType) {
        // Found the element start, now find where it ends
        const elementStartLine = i + 1;
        const elementEndLine = findElementEndLine(
          lines,
          elementStartLine - 1,
          tagName,
        );
        return {
          startLine: elementStartLine,
          endLine: elementEndLine || elementStartLine,
        };
      }
    }
  }

  return null;
}

/**
 * Find where an element ends by tracking JSX tag depth
 */
function findElementEndLine(
  lines: string[],
  startLineIdx: number,
  tagName: string,
): number {
  let depth = 0;
  let inString = false;
  let stringChar = "";
  let foundOpening = false;

  for (let i = startLineIdx; i < lines.length; i++) {
    const line = lines[i];
    const startCol = i === startLineIdx ? 0 : 0;

    for (let j = startCol; j < line.length; j++) {
      const char = line[j];
      const prev = j > 0 ? line[j - 1] : "";
      const next = j < line.length - 1 ? line[j + 1] : "";

      // Track strings
      if ((char === '"' || char === "'" || char === "`") && prev !== "\\") {
        if (!inString) {
          inString = true;
          stringChar = char;
        } else if (char === stringChar) {
          inString = false;
        }
        continue;
      }

      if (inString) continue;

      // Check for self-closing tag: />
      if (char === "/" && next === ">") {
        if (depth === 0 && foundOpening) {
          return i + 1;
        }
      }

      // Check for opening tag: <tag
      if (char === "<" && next !== "/" && next !== "!") {
        depth++;
        if (i === startLineIdx) foundOpening = true;
      }

      // Check for closing tag: </tag>
      if (char === "<" && next === "/") {
        depth--;
        if (depth <= 0 && foundOpening) {
          // Find the closing >
          const closeEnd = line.indexOf(">", j);
          if (closeEnd !== -1) return i + 1;
        }
      }
    }
  }

  return startLineIdx + 1; // Fallback to start line
}
