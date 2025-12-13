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

export interface SourceLocation {
  filePath: string;
  lineNumber: number;
  columnNumber: number;
  componentName: string;
  elementContext?: ElementContext;
  debugStack?: string; // Raw _debugStack for server-side source map resolution
  parentComponent?: {
    filePath: string;
    lineNumber: number;
    columnNumber: number;
    componentName: string;
    debugStack?: string;
    childKey?: string; // React key of the child component instance
  };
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
    editedFilePath?: string; // Path of file that was actually edited (may differ from sourceLocation.filePath if parent was edited)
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

export interface SuggestionsRequest {
  componentName: string;
  elementTag?: string;
  className?: string;
  textContent?: string;
  lastSuggestion?: string;
  editHistory?: string; // JSON stringified array
}

export interface SuggestionsResponse {
  success: boolean;
  suggestions: string[];
  error?: string;
}
