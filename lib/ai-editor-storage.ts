// =============================================================================
// FILE: lib/ai-editor-storage.ts
// Session storage management for AI editor using localStorage
// =============================================================================

import type { ElementContext } from "./ai-editor-ast";

// =============================================================================
// TYPES
// =============================================================================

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

// =============================================================================
// STORAGE UTILITY CLASS
// =============================================================================

export class AIEditorStorage {
  private static readonly STORAGE_PREFIX = "ai-editor:session:";
  private static readonly VERSION = "1.0.0";
  private static readonly MAX_STORAGE_SIZE = 5 * 1024 * 1024; // 5MB

  /**
   * Generate storage key from file path and component name
   * Format: "ai-editor:session:components/Header.tsx#Header"
   */
  static getSessionKey(filePath: string, componentName: string): string {
    // Normalize path separators
    const normalizedPath = filePath.replace(/\\/g, "/");
    return `${this.STORAGE_PREFIX}${normalizedPath}#${componentName}`;
  }

  /**
   * Save session to localStorage
   */
  static saveSession(session: PersistedSession): boolean {
    try {
      const key = this.getSessionKey(
        session.sourceLocation.filePath,
        session.sourceLocation.componentName
      );

      // Check storage size before saving
      if (this.getStorageSize() > this.MAX_STORAGE_SIZE) {
        console.warn("Storage size exceeded, pruning old sessions...");
        this.pruneOldSessions(7 * 24 * 60 * 60 * 1000); // 7 days
      }

      const serialized = JSON.stringify(session);
      localStorage.setItem(key, serialized);
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === "QuotaExceededError") {
        console.error("localStorage quota exceeded");
        // Try pruning and retry
        this.pruneOldSessions(7 * 24 * 60 * 60 * 1000);
        try {
          const key = this.getSessionKey(
            session.sourceLocation.filePath,
            session.sourceLocation.componentName
          );
          const serialized = JSON.stringify(session);
          localStorage.setItem(key, serialized);
          return true;
        } catch {
          return false;
        }
      }
      console.error("Failed to save session:", e);
      return false;
    }
  }

  /**
   * Load session by filePath + componentName
   */
  static loadSession(
    filePath: string,
    componentName: string
  ): PersistedSession | null {
    try {
      const key = this.getSessionKey(filePath, componentName);
      const stored = localStorage.getItem(key);

      if (!stored) return null;

      const session = JSON.parse(stored) as PersistedSession;

      // Validate schema
      if (!session.version || !session.sourceLocation || !session.editHistory) {
        console.warn("Invalid session schema, removing corrupted data");
        localStorage.removeItem(key);
        return null;
      }

      return session;
    } catch (e) {
      console.error("Failed to load session:", e);
      // Remove corrupted data
      const key = this.getSessionKey(filePath, componentName);
      localStorage.removeItem(key);
      return null;
    }
  }

  /**
   * Delete specific session
   */
  static deleteSession(filePath: string, componentName: string): void {
    try {
      const key = this.getSessionKey(filePath, componentName);
      localStorage.removeItem(key);
    } catch (e) {
      console.error("Failed to delete session:", e);
    }
  }

  /**
   * Get all session keys
   */
  static getAllSessionKeys(): string[] {
    const keys: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(this.STORAGE_PREFIX)) {
          keys.push(key);
        }
      }
    } catch (e) {
      console.error("Failed to get session keys:", e);
    }
    return keys;
  }

  /**
   * Clear all sessions
   */
  static clearAllSessions(): void {
    try {
      const keys = this.getAllSessionKeys();
      keys.forEach((key) => localStorage.removeItem(key));
      console.log(`Cleared ${keys.length} session(s)`);
    } catch (e) {
      console.error("Failed to clear sessions:", e);
    }
  }

  /**
   * Get total storage usage in bytes
   */
  static getStorageSize(): number {
    let total = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(this.STORAGE_PREFIX)) {
          const value = localStorage.getItem(key);
          if (value) {
            // Approximate size: 2 bytes per character in UTF-16
            total += (key.length + value.length) * 2;
          }
        }
      }
    } catch (e) {
      console.error("Failed to calculate storage size:", e);
    }
    return total;
  }

  /**
   * Remove sessions older than maxAge milliseconds
   */
  static pruneOldSessions(maxAge: number): void {
    try {
      const now = Date.now();
      const keys = this.getAllSessionKeys();

      keys.forEach((key) => {
        const value = localStorage.getItem(key);
        if (!value) return;

        try {
          const session = JSON.parse(value) as PersistedSession;
          const age = now - session.lastModified;

          if (age > maxAge) {
            console.log(`Pruning old session: ${key} (age: ${Math.round(age / (24 * 60 * 60 * 1000))} days)`);
            localStorage.removeItem(key);
          }
        } catch (e) {
          // Corrupted data, remove it
          console.warn(`Removing corrupted session: ${key}`);
          localStorage.removeItem(key);
        }
      });
    } catch (e) {
      console.error("Failed to prune sessions:", e);
    }
  }

  /**
   * Compute SHA-256 hash of file content using Web Crypto API
   */
  static async hashFileContent(content: string): Promise<string> {
    try {
      // Use Web Crypto API (available in browsers)
      const encoder = new TextEncoder();
      const data = encoder.encode(content);
      const hashBuffer = await crypto.subtle.digest("SHA-256", data);

      // Convert buffer to hex string
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");

      return hashHex;
    } catch (e) {
      console.error("Failed to hash content:", e);
      // Fallback: use simple hash for consistency
      return this.simpleHash(content);
    }
  }

  /**
   * Simple hash fallback (for environments without Web Crypto API)
   */
  private static simpleHash(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return hash.toString(16);
  }

  /**
   * Get most recently modified session
   */
  static getLastActiveSession(): PersistedSession | null {
    try {
      const keys = this.getAllSessionKeys();
      if (keys.length === 0) return null;

      let latestSession: PersistedSession | null = null;
      let latestTime = 0;

      keys.forEach((key) => {
        const value = localStorage.getItem(key);
        if (!value) return;

        try {
          const session = JSON.parse(value) as PersistedSession;

          // Validate schema
          if (!session.version || !session.sourceLocation || !session.editHistory) {
            console.warn(`Skipping invalid session: ${key}`);
            return;
          }

          if (session.lastModified > latestTime) {
            latestTime = session.lastModified;
            latestSession = session;
          }
        } catch (e) {
          console.warn(`Skipping corrupted session: ${key}`);
        }
      });

      return latestSession;
    } catch (e) {
      console.error("Failed to get last active session:", e);
      return null;
    }
  }
}
