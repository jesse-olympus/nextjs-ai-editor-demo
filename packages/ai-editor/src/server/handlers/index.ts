// =============================================================================
// FILE: src/server/handlers/index.ts
// Unified catch-all handler for AI editor routes
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { handleEdit } from "./edit";
import { handleRead } from "./read";
import { handleUndo } from "./undo";
import { handleResolve } from "./resolve";
import { handleAbsolutePath } from "./absolute-path";
import { handleValidateSession } from "./validate-session";
import { handleSuggestions } from "./suggestions";

/**
 * Catch-all handler for AI editor routes
 *
 * Route mapping:
 * - POST /api/ai-editor/edit -> handleEdit
 * - GET  /api/ai-editor/read -> handleRead
 * - POST /api/ai-editor/undo -> handleUndo
 * - POST /api/ai-editor/resolve -> handleResolve
 * - GET  /api/ai-editor/absolute-path -> handleAbsolutePath
 * - POST /api/ai-editor/validate-session -> handleValidateSession
 * - GET  /api/ai-editor/suggestions -> handleSuggestions
 */
export async function handleAIEditorRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  const endpoint = path[0];
  const method = req.method;

  switch (endpoint) {
    case "edit":
      if (method === "POST") return handleEdit(req);
      break;
    case "read":
      if (method === "GET") return handleRead(req);
      break;
    case "undo":
      if (method === "POST") return handleUndo(req);
      break;
    case "resolve":
      if (method === "POST") return handleResolve(req);
      break;
    case "absolute-path":
      if (method === "GET") return handleAbsolutePath(req);
      break;
    case "validate-session":
      if (method === "POST") return handleValidateSession(req);
      break;
    case "suggestions":
      if (method === "GET") return handleSuggestions(req);
      break;
  }

  return NextResponse.json(
    { error: `Unknown endpoint: ${endpoint}` },
    { status: 404 }
  );
}
