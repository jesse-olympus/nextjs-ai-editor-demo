// =============================================================================
// FILE: app/api/ai-editor/validate-session/route.ts
// Validates session by checking if file has been modified externally
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import crypto from "crypto";
import {
  validateDevMode,
  normalizePath,
  resolveFilePath,
  isPathSecure,
} from "../utils/file-system";

export async function handleValidateSession(req: NextRequest): Promise<NextResponse> {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  try {
    const body = await req.json();
    const { filePath, lastKnownHash, lastKnownSize } = body;

    if (!filePath || !lastKnownHash || lastKnownSize === undefined) {
      return NextResponse.json(
        { success: false, error: "Missing required fields" },
        { status: 400 }
      );
    }

    const projectRoot = process.cwd();
    const normalizedPath = normalizePath(filePath);
    const absolutePath = await resolveFilePath(projectRoot, normalizedPath);

    if (!absolutePath) {
      return NextResponse.json(
        { success: false, error: "File not found" },
        { status: 404 }
      );
    }

    if (!isPathSecure(absolutePath, projectRoot)) {
      return NextResponse.json(
        { success: false, error: "Access denied" },
        { status: 403 }
      );
    }

    // Read file content
    const content = await fs.readFile(absolutePath, "utf-8");

    // Compute SHA-256 hash
    const hash = crypto.createHash("sha256").update(content).digest("hex");

    // Get file stats
    const stats = await fs.stat(absolutePath);

    // Check if file has changed
    const isValid =
      hash === lastKnownHash && content.length === lastKnownSize;

    console.log(`[validate-session] ${filePath}:`);
    console.log(`  Hash match: ${hash === lastKnownHash}`);
    console.log(`  Size match: ${content.length === lastKnownSize}`);
    console.log(`  Is valid: ${isValid}`);

    return NextResponse.json({
      success: true,
      isValid,
      currentHash: hash,
      currentSize: content.length,
      lastModifiedTime: stats.mtimeMs,
    });
  } catch (error) {
    console.error("Validation error:", error);
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 }
    );
  }
}
