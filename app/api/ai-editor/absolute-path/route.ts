// =============================================================================
// FILE: app/api/ai-editor/absolute-path/route.ts
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { success: false, error: "Dev only" },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(req.url);
  const filePath = searchParams.get("path") || "";

  if (!filePath) {
    return NextResponse.json(
      { success: false, error: "Missing path" },
      { status: 400 },
    );
  }

  const projectRoot = process.cwd();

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

  for (const tryPath of tryPaths) {
    if (!tryPath.startsWith(projectRoot)) continue;
    try {
      await fs.access(tryPath);
      return NextResponse.json({
        success: true,
        absolutePath: tryPath,
      });
    } catch {}
  }

  return NextResponse.json(
    { success: false, error: "File not found" },
    { status: 404 },
  );
}
