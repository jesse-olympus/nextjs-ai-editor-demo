// =============================================================================
// FILE: app/api/ai-editor/resolve/route.ts
// Resolves compiled stack positions to original source locations
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { validateDevMode } from "../utils/file-system";
import {
  parseDebugStack,
  parseDebugStackFrames,
  resolveOriginalPosition,
} from "../utils/source-map";

export async function handleResolve(req: NextRequest): Promise<NextResponse> {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  try {
    const body = await req.json();
    const debugStack = body?.debugStack;

    if (!debugStack || typeof debugStack !== "string") {
      return NextResponse.json(
        { success: false, error: "Missing debugStack" },
        { status: 400 },
      );
    }

    // Parse multiple frames to get both component definition and parent instance
    const compiledFrames = parseDebugStackFrames(debugStack);

    if (compiledFrames.length === 0) {
      // Fallback to single frame parsing for backward compatibility
      const compiledPos = parseDebugStack(debugStack);
      if (!compiledPos) {
        console.error("Could not parse debug stack:", debugStack);
        return NextResponse.json(
          { success: false, error: "Could not parse stack" },
          { status: 422 },
        );
      }

      const originalPos = await resolveOriginalPosition(
        compiledPos,
        process.cwd(),
      );

      if (!originalPos) {
        return NextResponse.json(
          { success: false, error: "Source map lookup failed" },
          { status: 404 },
        );
      }

      return NextResponse.json({
        success: true,
        filePath: originalPos.source,
        lineNumber: originalPos.line,
        columnNumber: originalPos.column ?? 0,
      });
    }

    // Resolve all frames
    const resolvedFrames = [];
    for (const frame of compiledFrames) {
      const originalPos = await resolveOriginalPosition(frame, process.cwd());
      if (originalPos) {
        resolvedFrames.push({
          filePath: originalPos.source,
          lineNumber: originalPos.line,
          columnNumber: originalPos.column ?? 0,
        });
      }
    }

    if (resolvedFrames.length === 0) {
      return NextResponse.json(
        { success: false, error: "Source map lookup failed for all frames" },
        { status: 404 },
      );
    }

    console.log("Resolved frames:", resolvedFrames);

    // Return primary frame for backward compatibility, plus all frames
    return NextResponse.json({
      success: true,
      filePath: resolvedFrames[0].filePath,
      lineNumber: resolvedFrames[0].lineNumber,
      columnNumber: resolvedFrames[0].columnNumber,
      frames: resolvedFrames, // [componentDefinition, parentInstance]
    });
  } catch (error) {
    console.error("Source resolve error:", error);
    return NextResponse.json(
      { success: false, error: "Internal error" },
      { status: 500 },
    );
  }
}
