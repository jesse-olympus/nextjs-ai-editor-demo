// =============================================================================
// FILE: app/api/ai-editor/undo/route.ts
// Undo endpoint - restores file content from snapshot
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import {
  validateDevMode,
  normalizePath,
  resolveFilePath,
  isPathSecure,
} from "../utils/file-system";

interface UndoRequest {
  filePath: string;
  content: string;
}

export async function handleUndo(req: NextRequest): Promise<NextResponse> {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  try {
    const body: UndoRequest = await req.json();
    const { filePath, content } = body;

    if (!filePath || typeof content !== "string") {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid request: filePath and content required",
        },
        { status: 400 },
      );
    }

    const projectRoot = process.cwd();
    const normalizedPath = normalizePath(filePath);
    const absolutePath = await resolveFilePath(projectRoot, normalizedPath);

    if (!absolutePath) {
      return NextResponse.json(
        { success: false, error: `File not found: ${normalizedPath}` },
        { status: 404 },
      );
    }

    // Security: Ensure file is within project root
    if (!isPathSecure(absolutePath, projectRoot)) {
      return NextResponse.json(
        { success: false, error: "Access denied: File outside project root" },
        { status: 403 },
      );
    }

    // Write the snapshot content back to the file
    await fs.writeFile(absolutePath, content, "utf-8");

    console.log(`✅ Undo: Restored ${normalizedPath}`);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Undo error:", error);
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 },
    );
  }
}
