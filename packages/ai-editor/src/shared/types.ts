// =============================================================================
// FILE: src/shared/types.ts
// Shared types used across client and server
// =============================================================================

export interface ElementContext {
  tagName: string;
  textContent?: string;
  className?: string;
  key?: string;
  nthOfType?: number;
  props?: Record<string, unknown>;
}

export interface PersistedSession {
  sessionId: string;
  version: string; // Schema version for migrations
  lastModified: number; // Timestamp

  sourceLocation: {
    filePath: string;
    lineNumber: number;
    columnNumber: number;
    componentName: string;
    elementContext?: ElementContext;
    debugStack?: string;
  };

  editHistory: Array<{
    id: string;
    suggestion: string;
    success: boolean;
    error?: string;
    timestamp: number;
    fileSnapshot?: string; // For undo
    modifiedLines?: { start: number; end: number };
    generatedCode?: string;
  }>;

  fileValidation: {
    lastKnownHash: string; // SHA-256 hash
    lastKnownSize: number;
    lastEditTimestamp: number;
  };

  uiState: {
    currentSuggestion: string;
    modalWasOpen: boolean;
  };
}
