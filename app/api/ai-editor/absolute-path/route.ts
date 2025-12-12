// =============================================================================
// FILE: app/api/ai-editor/absolute-path/route.ts
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import {
  validateDevMode,
  normalizePath,
  resolveFilePath,
} from "@/lib/ai-editor-utils";

export async function GET(req: NextRequest) {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  const { searchParams } = new URL(req.url);
  const filePath = searchParams.get("path") || "";

  if (!filePath) {
    return NextResponse.json(
      { success: false, error: "Missing path" },
      { status: 400 },
    );
  }

  const projectRoot = process.cwd();
  const normalizedPath = normalizePath(filePath);
  const absolutePath = await resolveFilePath(projectRoot, normalizedPath);

  if (!absolutePath) {
    return NextResponse.json(
      { success: false, error: "File not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    success: true,
    absolutePath,
  });
}
