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
} from "../utils/file-system";
import { parseDebugStack, resolveOriginalPosition } from "../utils/source-map";
import { parseFile, findTargetElement } from "../utils/ast";
import type { ElementContext } from "../../shared/types";

export async function handleRead(req: NextRequest): Promise<NextResponse> {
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

  // Extract component name from file (try both default and named exports)
  let componentName = "";
  traverse(ast, {
    ExportDefaultDeclaration(path: NodePath<t.ExportDefaultDeclaration>) {
      if (t.isFunctionDeclaration(path.node.declaration)) {
        componentName = path.node.declaration.id?.name || "";
      }
    },
    ExportNamedDeclaration(path: NodePath<t.ExportNamedDeclaration>) {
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
  console.log(
    `  Component: ${componentName} (lines ${target.componentStart}-${target.componentEnd})`,
  );
  console.log(`  Target element: lines ${target.startLine}-${target.endLine}`);
  console.log(
    `  Element context: tagName=${elementContext?.tagName}, nthOfType=${elementContext?.nthOfType}`,
  );

  // Show a preview of what we found
  const foundLines = content
    .split("\n")
    .slice(
      target.startLine - 1,
      Math.min(target.startLine + 2, target.endLine),
    );
  console.log(`  Preview: ${foundLines[0]?.trim()}`);
  console.log(
    `  textContent="${elementContext?.textContent}", className="${elementContext?.className}"`,
  );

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
