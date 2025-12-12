// =============================================================================
// FILE: app/api/ai-editor/read/route.ts
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import traverse from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import {
  validateDevMode,
  normalizePath,
  resolveFilePath,
} from "@/lib/ai-editor-utils";
import {
  parseDebugStack,
  resolveOriginalPosition,
} from "@/lib/source-map-resolver";
import {
  parseFile,
  findTargetElement,
  type ElementContext,
} from "@/lib/ai-editor-ast";

export async function GET(req: NextRequest) {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  const { searchParams } = new URL(req.url);
  let filePath = searchParams.get("path") || "";
  let lineNumber = parseInt(searchParams.get("line") || "1");
  const debugStack = searchParams.get("debugStack") || "";

  // Parse element context from query params
  const tagName = searchParams.get("tagName") || "";
  const nthOfType = parseInt(searchParams.get("nthOfType") || "0");
  const textContent = searchParams.get("textContent") || "";
  const className = searchParams.get("className") || "";

  const elementContext: ElementContext | undefined = tagName
    ? {
        tagName,
        nthOfType: nthOfType > 0 ? nthOfType : undefined,
        textContent: textContent || undefined,
        className: className || undefined,
      }
    : undefined;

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
        filePath = originalPos.source;
        lineNumber = originalPos.line;
      }
    }
  }

  // Normalize and resolve file path
  const normalizedPath = normalizePath(filePath);
  const absolutePath = await resolveFilePath(projectRoot, normalizedPath);
  if (!absolutePath) {
    return NextResponse.json(
      { success: false, error: "File not found" },
      { status: 404 },
    );
  }

  const content = await fs.readFile(absolutePath, "utf-8");

  // Parse with Babel to find component and element
  const ast = parseFile(content);
  if (!ast) {
    return NextResponse.json(
      { success: false, error: "Failed to parse file" },
      { status: 400 },
    );
  }

  // Extract component name from file (assuming export default)
  let componentName = "";
  traverse(ast, {
    ExportDefaultDeclaration(path: NodePath<t.ExportDefaultDeclaration>) {
      if (t.isFunctionDeclaration(path.node.declaration)) {
        componentName = path.node.declaration.id?.name || "";
      }
    },
  });

  if (!componentName) {
    // Fallback: return full file
    return NextResponse.json({
      success: true,
      content,
      lineStart: 1,
      lineEnd: content.split("\n").length,
    });
  }

  // Find component and target element using same logic as /edit
  const target = findTargetElement(ast, content, {
    componentName,
    lineNumber,
    elementContext,
  });

  if (!target) {
    return NextResponse.json({
      success: true,
      content,
      lineStart: 1,
      lineEnd: content.split("\n").length,
    });
  }

  // Log what we found for debugging
  console.log(`[/read] Found element:`);
  console.log(`  Component: ${componentName} (lines ${target.componentStart}-${target.componentEnd})`);
  console.log(`  Target element: lines ${target.startLine}-${target.endLine}`);
  console.log(`  Element context: tagName=${elementContext?.tagName}, nthOfType=${elementContext?.nthOfType}`);

  // Show a preview of what we found
  const foundLines = content.split("\n").slice(target.startLine - 1, Math.min(target.startLine + 2, target.endLine));
  console.log(`  Preview: ${foundLines[0]?.trim()}`);
  console.log(`  textContent="${elementContext?.textContent}", className="${elementContext?.className}"`);


  // Return full component without markers (client will highlight visually)
  const lines = content.split("\n");
  const componentLines = lines.slice(
    target.componentStart - 1,
    target.componentEnd,
  );

  const preview = componentLines.join("\n");

  return NextResponse.json({
    success: true,
    content: preview,
    lineStart: target.componentStart,
    lineEnd: target.componentEnd,
    targetStartLine: target.startLine,
    targetEndLine: target.endLine,
    componentName, // Return the actual component name parsed from code
  });
}

/**
 * Old implementation - keeping for backward compatibility
 */
interface ElementBounds {
  startLine: number;
  endLine: number;
}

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
