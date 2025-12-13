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

  // Parse parent component from query params (from Fiber tree traversal)
  const parentFilePath = searchParams.get("parentFilePath") || "";
  const parentLine = parseInt(searchParams.get("parentLine") || "0");
  const parentComponentName = searchParams.get("parentComponentName") || "";
  const parentDebugStack = searchParams.get("parentDebugStack") || "";
  const childKey = searchParams.get("childKey") || ""; // React key of child component instance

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

  // Get parent instance context from client-provided data (Fiber tree traversal)
  let parentInstance = null;
  if (parentDebugStack) {
    try {
      // Resolve parent file path from debugStack
      let resolvedParentPath = parentFilePath;
      let resolvedParentLine = parentLine;
      let resolvedParentComponentName = parentComponentName;

      // If we have parent component name from Fiber tree (_debugOwner.owner.name),
      // use parseDebugStack to resolve the parent's position from its debugLocation
      if (resolvedParentComponentName && parentDebugStack) {
        console.log(`[/read] Resolving parent "${resolvedParentComponentName}" from debugStack`);
        const compiledPos = parseDebugStack(parentDebugStack);
        if (compiledPos) {
          console.log(`[/read] Parsed position: ${compiledPos.filePath}:${compiledPos.line}:${compiledPos.column}`);
          const originalPos = await resolveOriginalPosition(compiledPos, projectRoot);
          if (originalPos) {
            resolvedParentPath = originalPos.source;
            resolvedParentLine = originalPos.line;
            console.log(`[/read] Resolved to: ${resolvedParentComponentName} in ${resolvedParentPath}:${resolvedParentLine}`);
          }
        }
      }

      const normalizedParentPath = normalizePath(resolvedParentPath);
      const absoluteParentPath = await resolveFilePath(projectRoot, normalizedParentPath);

      if (absoluteParentPath && resolvedParentComponentName) {
        const parentContent = await fs.readFile(absoluteParentPath, "utf-8");
        const parentAst = parseFile(parentContent);

        if (parentAst) {
          // Search for the specific child component usage within the parent
          // e.g., find <InfoBox /> or <Header /> within Home component

          // If childKey is provided and numeric, use it to find the specific instance
          let nthOfType: number | undefined = undefined;
          if (childKey) {
            const keyAsNumber = parseInt(childKey, 10);
            if (!isNaN(keyAsNumber)) {
              // Key is numeric (e.g., "0", "1", "2" from array.map((item, index) => ...))
              // Convert to 1-indexed nthOfType
              nthOfType = keyAsNumber + 1;
              console.log(`[/read] Using childKey="${childKey}" as nthOfType=${nthOfType}`);
            }
          }

          const parentTarget = findTargetElement(parentAst, parentContent, {
            componentName: resolvedParentComponentName,
            lineNumber: resolvedParentLine,
            elementContext: {
              tagName: componentName, // Search for child component usage
              nthOfType, // Find specific instance if key is numeric
            },
          });

          if (parentTarget) {
            const parentLines = parentContent.split("\n");
            const parentComponentLines = parentLines.slice(
              parentTarget.componentStart - 1,
              parentTarget.componentEnd,
            );

            parentInstance = {
              filePath: resolvedParentPath,
              content: parentComponentLines.join("\n"),
              lineStart: parentTarget.componentStart,
              lineEnd: parentTarget.componentEnd,
              usageLineStart: parentTarget.startLine,
              usageLineEnd: parentTarget.endLine,
              componentName: resolvedParentComponentName,
            };

            console.log(`[/read] Found parent instance: ${resolvedParentComponentName} in ${resolvedParentPath}`);
          }
        }
      }
    } catch (error) {
      console.log(`[/read] Could not resolve parent instance:`, error);
      // Non-fatal, continue without parent instance
    }
  }

  return NextResponse.json({
    success: true,
    content: preview,
    lineStart: target.componentStart,
    lineEnd: target.componentEnd,
    targetStartLine: target.startLine,
    targetEndLine: target.endLine,
    componentName, // Return the actual component name parsed from code
    parentInstance, // Optional: where this component is used
  });
}
