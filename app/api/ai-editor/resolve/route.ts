// =============================================================================
// FILE: app/api/ai-editor/resolve/route.ts
// Resolves compiled stack positions to original source locations
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import {
  parseDebugStack,
  resolveOriginalPosition,
} from "@/lib/source-map-resolver";

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { success: false, error: "Dev only" },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const debugStack = body?.debugStack;

    if (!debugStack || typeof debugStack !== "string") {
      return NextResponse.json(
        { success: false, error: "Missing debugStack" },
        { status: 400 },
      );
    }

    const compiledPos = parseDebugStack(debugStack);
    if (!compiledPos) {
      console.error("Could not parse debug stack:", debugStack);
      return NextResponse.json(
        { success: false, error: "Could not parse stack" },
        { status: 422 },
      );
    }

    console.log("Parsed compiled position:", compiledPos);

    const originalPos = await resolveOriginalPosition(
      compiledPos,
      process.cwd(),
    );

    if (!originalPos) {
      console.error(
        "Source map lookup failed for:",
        compiledPos.filePath,
        "at line",
        compiledPos.line,
      );
      return NextResponse.json(
        { success: false, error: "Source map lookup failed" },
        { status: 404 },
      );
    }

    console.log("Resolved original position:", originalPos);

    return NextResponse.json({
      success: true,
      filePath: originalPos.source,
      lineNumber: originalPos.line,
      columnNumber: originalPos.column ?? 0,
    });
  } catch (error) {
    console.error("Source resolve error:", error);
    return NextResponse.json(
      { success: false, error: "Internal error" },
      { status: 500 },
    );
  }
}
