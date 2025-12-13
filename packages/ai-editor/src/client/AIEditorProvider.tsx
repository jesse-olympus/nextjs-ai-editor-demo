"use client";

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus, vs } from "react-syntax-highlighter/dist/esm/styles/prism";
import { AIEditorStorage, type PersistedSession } from "../shared/storage";
import type { SourceLocation } from "../shared/types";
import { buildReadQueryParams } from "./query-params";
import { getSourceFromElement } from "./fiber-utils";

// =============================================================================
// FEATURE FLAGS
// =============================================================================

const ENABLE_SESSION_PERSISTENCE = false; // TODO: Enable when fully tested

// =============================================================================
// TYPES
// =============================================================================

interface ResolvedSourceInfo {
  filePath: string;
  lineNumber: number;
  columnNumber: number;
}

const sourceResolutionCache = new Map<string, ResolvedSourceInfo>();
const inflightSourceResolutions = new Map<
  string,
  Promise<ResolvedSourceInfo | null>
>();

function inferComponentNameFromPath(filePath: string): string {
  // Extract component name from file path
  // e.g., "components/ProductCard.tsx" -> "ProductCard"
  const fileName = filePath.split("/").pop() || "";
  const nameWithoutExt = fileName.replace(/\.(tsx?|jsx?)$/, "");
  return nameWithoutExt.charAt(0).toUpperCase() + nameWithoutExt.slice(1);
}

async function resolveSourceLocation(
  source: SourceLocation,
): Promise<SourceLocation | null> {
  if (typeof window === "undefined" || process.env.NODE_ENV !== "development") {
    return null;
  }

  // Need debugStack to resolve
  if (!source.debugStack) {
    console.warn("No debugStack available for resolution:", source);
    return null;
  }

  const cacheKey = source.debugStack;
  const cached = sourceResolutionCache.get(cacheKey);
  if (cached) {
    const resolved = { ...source, ...cached };
    // If component name is Unknown, infer from resolved file path
    if (resolved.componentName === "Unknown" && resolved.filePath) {
      resolved.componentName = inferComponentNameFromPath(resolved.filePath);
    }
    return resolved;
  }

  let inflight = inflightSourceResolutions.get(cacheKey);
  if (!inflight) {
    inflight = fetch("/api/ai-editor/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ debugStack: cacheKey }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errorText = await res.text();
          console.error(
            `Resolve API error ${res.status}:`,
            errorText,
            "for stack:",
            cacheKey.substring(0, 200),
          );
          // Fallback: Try to infer file path from component name
          return inferFilePathFromComponentName(source.componentName);
        }
        const data = await res.json();
        if (data?.success && data.filePath && data.lineNumber) {
          const resolved: ResolvedSourceInfo = {
            filePath: data.filePath,
            lineNumber: data.lineNumber,
            columnNumber:
              typeof data.columnNumber === "number"
                ? data.columnNumber
                : source.columnNumber,
          };
          sourceResolutionCache.set(cacheKey, resolved);
          return resolved;
        }
        console.warn("Resolve API returned unsuccessful response:", data);
        // Fallback: Try to infer file path from component name
        return inferFilePathFromComponentName(source.componentName);
      })
      .catch((err) => {
        console.error("Error calling resolve API:", err);
        // Fallback: Try to infer file path from component name
        return inferFilePathFromComponentName(source.componentName);
      })
      .finally(() => {
        inflightSourceResolutions.delete(cacheKey);
      });

    inflightSourceResolutions.set(cacheKey, inflight);
  }

  const resolvedInfo = await inflight;
  if (!resolvedInfo) return null;

  const resolved = {
    ...source,
    filePath: resolvedInfo.filePath,
    lineNumber: resolvedInfo.lineNumber,
    columnNumber: resolvedInfo.columnNumber,
  };

  // If component name is Unknown, infer from resolved file path
  if (resolved.componentName === "Unknown" && resolved.filePath) {
    resolved.componentName = inferComponentNameFromPath(resolved.filePath);
  }

  return resolved;
}

async function inferFilePathFromComponentName(
  componentName: string,
): Promise<ResolvedSourceInfo | null> {
  if (!componentName || componentName === "Unknown") return null;

  // Try common locations for components
  const possiblePaths = [
    `components/${componentName}.tsx`,
    `components/${componentName}.jsx`,
    `app/${componentName}.tsx`,
    `app/${componentName}.jsx`,
    `src/components/${componentName}.tsx`,
    `src/components/${componentName}.jsx`,
  ];

  // Check which file exists by trying to read it
  for (const tryPath of possiblePaths) {
    try {
      const response = await fetch(
        `/api/ai-editor/absolute-path?path=${encodeURIComponent(tryPath)}`,
      );
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          console.log(
            `Inferred file path for ${componentName}: ${tryPath}`,
          );
          return {
            filePath: tryPath,
            lineNumber: 1,
            columnNumber: 0,
          };
        }
      }
    } catch (err) {
      // Continue trying other paths
    }
  }

  console.warn(`Could not infer file path for component: ${componentName}`);
  return null;
}

interface EditHistoryItem {
  id: string; // Unique identifier for each edit
  suggestion: string;
  success: boolean;
  pending?: boolean; // True while edit is in progress
  error?: string;
  timestamp: number;
  // Undo support
  fileSnapshot?: string; // File content BEFORE this edit
  editedFilePath?: string; // Path of the file that was actually edited (may differ from selectedSource.filePath if parent was edited)
  modifiedLines?: {
    // Lines that were changed
    start: number;
    end: number;
  };
  generatedCode?: string; // AI-generated code
}

interface EditorContextType {
  isEnabled: boolean;
  setEnabled: (enabled: boolean) => void;
  selectedSource: SourceLocation | null;
  setSelectedSource: (el: SourceLocation | null) => void;
  selectedDOMElement: Element | null;
  isLoading: boolean;
  setIsLoading: (loading: boolean) => void;
  editHistory: EditHistoryItem[];
  setEditHistory: React.Dispatch<React.SetStateAction<EditHistoryItem[]>>;
  submitEdit: (
    suggestion: string,
  ) => Promise<{ success: boolean; error?: string }>;
  suggestions: string[];
  suggestionsLoading: boolean;
  lastAppliedSuggestion?: string;
  setLastAppliedSuggestion: (value: string | undefined) => void;
  fetchSuggestions: (
    source: SourceLocation,
    history: EditHistoryItem[],
    lastEdit?: string,
    excludedSuggestions?: string[]
  ) => Promise<void>;
}

// =============================================================================
// CONTEXT
// =============================================================================

const EditorContext = createContext<EditorContextType | null>(null);

export function useAIEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useAIEditor must be used within AIEditorProvider");
  return ctx;
}


// =============================================================================
// PROVIDER
// =============================================================================

export function AIEditorProvider({
  children,
  theme = "dark",
}: {
  children: ReactNode;
  theme?: "light" | "dark";
}) {
  const [isEnabled, setEnabled] = useState(false);
  const [selectedSource, setSelectedSource] = useState<SourceLocation | null>(
    null,
  );
  const [selectedDOMElement, setSelectedDOMElement] = useState<Element | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [editHistory, setEditHistory] = useState<EditHistoryItem[]>([]);
  const [showStaleWarning, setShowStaleWarning] = useState(false);
  const [staleSession, setStaleSession] = useState<PersistedSession | null>(null);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [parentInstance, setParentInstance] = useState<{
    filePath: string;
    content: string;
    lineStart: number;
    lineEnd: number;
    usageLineStart: number;
    usageLineEnd: number;
    componentName: string;
  } | null>(null);

  // Suggestion chips state
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [lastAppliedSuggestion, setLastAppliedSuggestion] = useState<string | undefined>(undefined);
  const [suggestionsCache, setSuggestionsCache] = useState<
    Map<
      string,
      {
        suggestions: string[];
        timestamp: number;
      }
    >
  >(new Map());

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "e"
      ) {
        e.preventDefault();
        setEnabled((p) => !p);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  // Auto-restore last session on mount
  useEffect(() => {
    if (!ENABLE_SESSION_PERSISTENCE) return;
    if (typeof window === "undefined") return;

    const lastSession = AIEditorStorage.getLastActiveSession();
    if (!lastSession) return;

    setHasActiveSession(true);

    // Validate session
    fetch("/api/ai-editor/validate-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filePath: lastSession.sourceLocation.filePath,
        lastKnownHash: lastSession.fileValidation.lastKnownHash,
        lastKnownSize: lastSession.fileValidation.lastKnownSize,
      }),
    })
      .then((r) => r.json())
      .then((result) => {
        if (!result.isValid) {
          setStaleSession(lastSession);
          setShowStaleWarning(true);
        } else {
          restoreSession(lastSession);
        }
      })
      .catch((err) => {
        console.error("Session validation failed:", err);
        // On error, show warning (safer than auto-restore)
        setStaleSession(lastSession);
        setShowStaleWarning(true);
      });
  }, []);

  const restoreSession = useCallback(async (session: PersistedSession) => {
    const sourceLocation = session.sourceLocation;

    setSelectedSource(sourceLocation);
    setEditHistory(session.editHistory);

    // Trigger async source resolution if needed
    if (sourceLocation.debugStack) {
      const resolved = await resolveSourceLocation(sourceLocation);
      if (resolved) {
        setSelectedSource(resolved);
      }
    }
  }, []);

  const handleClearSession = useCallback(() => {
    if (selectedSource) {
      AIEditorStorage.deleteSession(
        selectedSource.filePath,
        selectedSource.componentName
      );
      setHasActiveSession(false);
      setSelectedSource(null);
      setEditHistory([]);
    }
  }, [selectedSource]);

  const submitEdit = useCallback(
    async (suggestion: string) => {
      if (!selectedSource)
        return { success: false, error: "No element selected" };

      // Generate unique ID for this edit
      const editId =
        Date.now().toString(36) + Math.random().toString(36).substring(2);

      // Immediately add pending edit to history
      const pendingEdit: EditHistoryItem = {
        id: editId,
        suggestion,
        success: false,
        pending: true,
        timestamp: Date.now(),
      };
      setEditHistory((prev) => [...prev, pendingEdit]);

      setIsLoading(true);
      try {
        const res = await fetch("/api/ai-editor/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filePath: selectedSource.filePath,
            lineNumber: selectedSource.lineNumber,
            componentName: selectedSource.componentName,
            suggestion,
            // NEW: Pass element context for precise matching
            elementContext: selectedSource.elementContext,
            // Pass debugStack for server-side source map resolution
            debugStack: selectedSource.debugStack,
            // Pass edit history for context
            editHistory: editHistory.map((item) => ({
              suggestion: item.suggestion,
              success: item.success,
            })),
            // Pass parent instance if available
            parentInstance,
          }),
        });
        const result = await res.json();

        // Update the pending edit with the result
        const completedEdit: EditHistoryItem = {
          id: editId,
          suggestion,
          success: result.success,
          pending: false,
          error: result.error,
          timestamp: Date.now(),
          fileSnapshot: result.fileSnapshot,
          editedFilePath: result.editedFile, // Track which file was actually edited
          generatedCode: result.generatedCode,
          modifiedLines: result.modifiedLines,
        };

        // Replace pending edit with completed result
        setEditHistory((prev) =>
          prev.map((item) => (item.id === editId ? completedEdit : item))
        );

        // Save session to localStorage
        if (ENABLE_SESSION_PERSISTENCE && selectedSource && result.fileSnapshot) {
          try {
            const hash = await AIEditorStorage.hashFileContent(result.fileSnapshot);
            const session: PersistedSession = {
              sessionId: `${selectedSource.filePath}#${selectedSource.componentName}`,
              version: "1.0.0",
              lastModified: Date.now(),
              sourceLocation: selectedSource,
              editHistory: [...editHistory, completedEdit],
              fileValidation: {
                lastKnownHash: hash,
                lastKnownSize: result.fileSnapshot.length,
                lastEditTimestamp: Date.now(),
              },
              uiState: {
                currentSuggestion: "", // Clear after successful edit
                modalWasOpen: true,
              },
            };
            AIEditorStorage.saveSession(session);
            setHasActiveSession(true);
          } catch (e) {
            console.error("Failed to save session:", e);
          }
        }

        return result;
      } catch (err) {
        const error = String(err);

        // Update pending edit with error
        setEditHistory((prev) =>
          prev.map((item) =>
            item.id === editId
              ? { ...item, success: false, pending: false, error }
              : item
          )
        );

        return { success: false, error };
      } finally {
        setIsLoading(false);
      }
    },
    [selectedSource, editHistory, parentInstance],
  );

  const fetchSuggestions = useCallback(
    async (
      source: SourceLocation,
      history: EditHistoryItem[],
      lastEdit?: string,
      excludedSuggestions?: string[]
    ) => {
      const CACHE_TTL = 30000; // 30 seconds

      // Generate cache key
      const cacheKey = `${source.componentName}:${source.elementContext?.tagName || "div"}:${lastEdit || "initial"}`;
      console.log('[AI Editor] fetchSuggestions called. cacheKey:', cacheKey, 'lastEdit:', lastEdit, 'excludedSuggestions:', excludedSuggestions);

      // Check cache (skip if we're excluding suggestions)
      const cached = !excludedSuggestions?.length ? suggestionsCache.get(cacheKey) : null;
      if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
        console.log('[AI Editor] Using cached suggestions');
        setSuggestions(cached.suggestions);
        return;
      }

      console.log('[AI Editor] Fetching new suggestions from API');
      setSuggestionsLoading(true);

      try {
        const params = new URLSearchParams({
          componentName: source.componentName,
        });

        if (source.elementContext?.tagName) {
          params.append("elementTag", source.elementContext.tagName);
        }
        if (source.elementContext?.className) {
          params.append("className", source.elementContext.className);
        }
        if (source.elementContext?.textContent) {
          params.append("textContent", source.elementContext.textContent);
        }
        if (lastEdit) {
          params.append("lastSuggestion", lastEdit);
        }
        if (history.length > 0) {
          params.append(
            "editHistory",
            JSON.stringify(
              history
                .slice(-3)
                .map((h) => ({ suggestion: h.suggestion, success: h.success }))
            )
          );
        }
        if (excludedSuggestions && excludedSuggestions.length > 0) {
          params.append("excludedSuggestions", JSON.stringify(excludedSuggestions));
        }

        const response = await fetch(`/api/ai-editor/suggestions?${params}`);
        const data = await response.json();

        if (data.success) {
          setSuggestions(data.suggestions);
          // Update cache
          setSuggestionsCache((prev) => {
            const newCache = new Map(prev);
            newCache.set(cacheKey, {
              suggestions: data.suggestions,
              timestamp: Date.now(),
            });
            return newCache;
          });
        } else {
          setSuggestions([]);
        }
      } catch (error) {
        setSuggestions([]);
      } finally {
        setSuggestionsLoading(false);
      }
    },
    [suggestionsCache, setSuggestions, setSuggestionsLoading, setSuggestionsCache]
  );

  const handleSelect = useCallback(
    (element: Element, source: SourceLocation) => {
      setSelectedDOMElement(element);
      setSelectedSource(source);
      // Clear edit history and parent instance when selecting a new component
      setEditHistory([]);
      setParentInstance(null);

      resolveSourceLocation(source).then((resolved) => {
        if (resolved) {
          setSelectedSource((prev) => (prev === source ? resolved : prev));
        }
      });
    },
    [setSelectedDOMElement, setSelectedSource, setParentInstance],
  );

  if (process.env.NODE_ENV !== "development") {
    return <>{children}</>;
  }

  return (
    <EditorContext.Provider
      value={{
        isEnabled,
        setEnabled,
        selectedSource,
        setSelectedSource,
        selectedDOMElement,
        isLoading,
        setIsLoading,
        editHistory,
        setEditHistory,
        submitEdit,
        suggestions,
        suggestionsLoading,
        lastAppliedSuggestion,
        setLastAppliedSuggestion,
        fetchSuggestions,
      }}
    >
      {children}
      {isEnabled && (
        <EditorOverlay
          theme={theme}
          onSelect={handleSelect}
          showStaleWarning={showStaleWarning}
          staleSession={staleSession}
          hasActiveSession={hasActiveSession}
          setShowStaleWarning={setShowStaleWarning}
          setStaleSession={setStaleSession}
          setHasActiveSession={setHasActiveSession}
          restoreSession={restoreSession}
          handleClearSession={handleClearSession}
          parentInstance={parentInstance}
          setParentInstance={setParentInstance}
        />
      )}
    </EditorContext.Provider>
  );
}

// =============================================================================
// OVERLAY
// =============================================================================

function EditorOverlay({
  theme,
  onSelect,
  showStaleWarning,
  staleSession,
  hasActiveSession,
  setShowStaleWarning,
  setStaleSession,
  setHasActiveSession,
  restoreSession,
  handleClearSession,
  parentInstance,
  setParentInstance,
}: {
  theme: "light" | "dark";
  onSelect: (el: Element, source: SourceLocation) => void;
  showStaleWarning: boolean;
  staleSession: PersistedSession | null;
  hasActiveSession: boolean;
  setShowStaleWarning: (value: boolean) => void;
  setStaleSession: (value: PersistedSession | null) => void;
  setHasActiveSession: (value: boolean) => void;
  restoreSession: (session: PersistedSession) => void;
  handleClearSession: () => void;
  parentInstance: {
    filePath: string;
    content: string;
    lineStart: number;
    lineEnd: number;
    usageLineStart: number;
    usageLineEnd: number;
    componentName: string;
  } | null;
  setParentInstance: (value: {
    filePath: string;
    content: string;
    lineStart: number;
    lineEnd: number;
    usageLineStart: number;
    usageLineEnd: number;
    componentName: string;
  } | null) => void;
}) {
  const {
    selectedSource,
    setSelectedSource,
    submitEdit,
    isLoading,
    setIsLoading,
    setEnabled,
    selectedDOMElement,
    editHistory,
    setEditHistory,
    suggestions,
    suggestionsLoading,
    lastAppliedSuggestion,
    setLastAppliedSuggestion,
    fetchSuggestions,
  } = useAIEditor();
  const [hoveredSource, setHoveredSource] = useState<SourceLocation | null>(
    null,
  );
  const [hoveredElement, setHoveredElement] = useState<Element | null>(null);
  const [hoveredRect, setHoveredRect] = useState<DOMRect | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [isResolvingSource, setIsResolvingSource] = useState(false);
  const [suggestion, setSuggestion] = useState("");
  const [result, setResult] = useState<{
    success: boolean;
    error?: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [codeLineStart, setCodeLineStart] = useState(1);
  const [targetStartLine, setTargetStartLine] = useState<number | null>(null);
  const [targetEndLine, setTargetEndLine] = useState<number | null>(null);
  const [absolutePath, setAbsolutePath] = useState<string | null>(null);
  const [parsedComponentName, setParsedComponentName] = useState<string | null>(
    null,
  );

  // Collapsible sections state
  const [isSourcePreviewExpanded, setIsSourcePreviewExpanded] = useState(false);
  const [isParentPreviewExpanded, setIsParentPreviewExpanded] = useState(false);
  const [isEditHistoryExpanded, setIsEditHistoryExpanded] = useState(true);

  const isDark = theme === "dark";

  /**
   * Helper function to refresh code preview after edits
   */
  const refreshCodePreview = useCallback(async (
    source: SourceLocation,
    options: { includeParent?: boolean } = {}
  ) => {
    const params = buildReadQueryParams(source, options.includeParent ?? true);

    try {
      const response = await fetch(`/api/ai-editor/read?` + new URLSearchParams(params));
      const data = await response.json();

      if (data.success) {
        setCode(data.content);
        setCodeLineStart(data.lineStart || 1);
        setTargetStartLine(data.targetStartLine || null);
        setTargetEndLine(data.targetEndLine || null);
        // Always update parentInstance, even if null (to clear old values)
        setParentInstance(data.parentInstance || null);
        if (data.componentName) {
          setParsedComponentName(data.componentName);
        }
      }
    } catch (error) {
      console.error("Error refreshing code preview:", error);
    }
  }, []);

  // Fetch code preview and absolute path
  useEffect(() => {
    if (selectedSource) {
      refreshCodePreview(selectedSource);
      fetchSuggestions(selectedSource, []);

      // Fetch absolute path
      fetch(
        `/api/ai-editor/absolute-path?` +
          new URLSearchParams({ path: selectedSource.filePath }),
      )
        .then((r) => r.json())
        .then((d) => d.success && setAbsolutePath(d.absolutePath))
        .catch(() => setAbsolutePath(null));
    } else {
      setAbsolutePath(null);
      setParsedComponentName(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSource, refreshCodePreview]);

  // Mouse tracking
  useEffect(() => {
    let lastEl: Element | null = null;
    let raf: number;

    const onMove = (e: MouseEvent) => {
      setMousePos({ x: e.clientX, y: e.clientY });
      if (selectedSource) return;

      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el.closest(".ai-editor-ui") || el === lastEl) return;
        lastEl = el;

        const source = getSourceFromElement(el);
        if (source) {
          setHoveredElement(el);
          setHoveredRect(el.getBoundingClientRect());

          // Check if this looks like a compiled path that needs resolution
          const isCompiledPath =
            source.filePath.includes(".next/") ||
            source.filePath.includes("/chunks/") ||
            source.filePath.startsWith("file://") ||
            (source.filePath.endsWith(".js") &&
              (source.filePath.includes("/server/") ||
                source.filePath.includes("/static/")));

          if (isCompiledPath && source.debugStack) {
            // Wait for resolution before showing the tooltip
            setIsResolvingSource(true);
            resolveSourceLocation(source)
              .then((resolved) => {
                setIsResolvingSource(false);
                if (resolved) {
                  console.log("Resolved source location:", resolved);
                  setHoveredSource(resolved);
                } else {
                  console.warn(
                    "Failed to resolve source location for:",
                    source,
                  );
                  // If resolution fails, still show the source (might be a client component)
                  setHoveredSource(source);
                }
              })
              .catch((err) => {
                console.error("Error resolving source location:", err);
                setIsResolvingSource(false);
                setHoveredSource(source);
              });
          } else if (isCompiledPath && !source.debugStack) {
            // Compiled path but no debugStack - can't resolve, show as-is
            console.warn("Compiled path but no debugStack:", source);
            setIsResolvingSource(false);
            setHoveredSource(source);
          } else {
            // Not a compiled path, show immediately
            setIsResolvingSource(false);
            setHoveredSource(source);
          }
        } else {
          setHoveredSource(null);
          setHoveredElement(null);
          setHoveredRect(null);
          setIsResolvingSource(false);
        }
      });
    };

    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest(".ai-editor-ui")) return;
      if (hoveredSource && hoveredElement) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(hoveredElement, hoveredSource);
        setSuggestion("");
        setResult(null);
      }
    };

    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("click", onClick, true);
      cancelAnimationFrame(raf);
    };
  }, [hoveredSource, hoveredElement, selectedSource, onSelect]);

  const handleSubmit = async () => {
    if (!suggestion.trim()) return;
    const appliedSuggestion = suggestion; // Save before clearing
    const res = await submitEdit(suggestion);
    setResult(res);
    // Don't auto-reload, let user continue editing or manually finish
    if (res.success) {
      setSuggestion(""); // Clear input for next edit
      setLastAppliedSuggestion(appliedSuggestion); // Save for refresh button

      // Refresh code preview to show the updated code
      if (selectedSource) {
        // Small delay to ensure file write completes
        await new Promise(resolve => setTimeout(resolve, 100));
        await refreshCodePreview(selectedSource);
        // Regenerate suggestions based on the edit that was just applied
        console.log('[AI Editor] Fetching suggestions after edit:', appliedSuggestion);
        fetchSuggestions(selectedSource, editHistory, appliedSuggestion);
      }

      // Reset result after a delay
      setTimeout(() => setResult(null), 3000);
    }
  };

  const handleUndo = async () => {
    if (editHistory.length === 0 || !selectedSource) return;

    // Find the last successful edit with a snapshot
    const lastSuccessfulEdit = [...editHistory]
      .reverse()
      .find((edit) => edit.success && edit.fileSnapshot);

    if (!lastSuccessfulEdit) {
      console.warn("No successful edit with snapshot found to undo");
      return;
    }

    // Use the actual file that was edited (may be parent), not necessarily the selected source
    const fileToRestore = lastSuccessfulEdit.editedFilePath || selectedSource.filePath;
    console.log(`[Undo] Restoring file: ${fileToRestore}`);

    setIsLoading(true);
    try {
      // Call undo endpoint to restore file
      const response = await fetch("/api/ai-editor/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filePath: fileToRestore,
          content: lastSuccessfulEdit.fileSnapshot,
        }),
      });

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error || "Undo failed");
      }

      // Remove the last successful edit from history
      setEditHistory((prev) => {
        const lastIndex = prev.lastIndexOf(lastSuccessfulEdit);
        return prev.filter((_, idx) => idx !== lastIndex);
      });

      // Refresh code preview
      await refreshCodePreview(selectedSource);

      setResult({ success: true, error: undefined });
      setTimeout(() => setResult(null), 3000);
    } catch (error) {
      console.error("Undo error:", error);
      setResult({ success: false, error: String(error) });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRetry = async (editIndex: number) => {
    const editToRetry = editHistory[editIndex];
    if (!editToRetry) return;

    // Re-submit the same suggestion
    const res = await submitEdit(editToRetry.suggestion);

    // Refresh code preview if successful
    if (res.success && selectedSource) {
      // Small delay to ensure file write completes
      await new Promise(resolve => setTimeout(resolve, 100));
      await refreshCodePreview(selectedSource, { includeParent: false });
    }
  };

  const handleUndoAndRetry = async () => {
    if (editHistory.length === 0 || !selectedSource) return;

    // Find the last successful edit with a snapshot
    const lastSuccessfulEdit = [...editHistory]
      .reverse()
      .find((edit) => edit.success && edit.fileSnapshot);

    if (!lastSuccessfulEdit) {
      console.warn("No successful edit with snapshot found to undo and retry");
      return;
    }

    // Use the actual file that was edited (may be parent), not necessarily the selected source
    const fileToRestore = lastSuccessfulEdit.editedFilePath || selectedSource.filePath;
    console.log(`[Undo & Retry] Restoring file: ${fileToRestore}`);

    setIsLoading(true);
    try {
      // Step 1: Undo the last edit
      const undoResponse = await fetch("/api/ai-editor/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filePath: fileToRestore,
          content: lastSuccessfulEdit.fileSnapshot,
        }),
      });

      const undoResult = await undoResponse.json();

      if (!undoResult.success) {
        throw new Error(undoResult.error || "Undo failed");
      }

      // Remove the last successful edit from history
      setEditHistory((prev) => {
        const lastIndex = prev.lastIndexOf(lastSuccessfulEdit);
        return prev.filter((_, idx) => idx !== lastIndex);
      });

      // Refresh code preview
      await refreshCodePreview(selectedSource);

      // Step 2: Retry the same suggestion
      setIsLoading(true); // Keep loading state
      const retryResult = await submitEdit(lastSuccessfulEdit.suggestion);

      // Refresh code preview after retry
      if (retryResult.success && selectedSource) {
        // Small delay to ensure file write completes
        await new Promise(resolve => setTimeout(resolve, 100));
        await refreshCodePreview(selectedSource);
      }

      if (retryResult.success) {
        setResult({ success: true, error: undefined });
      } else {
        setResult({ success: false, error: retryResult.error });
      }

      setTimeout(() => setResult(null), 3000);
    } catch (error) {
      console.error("Undo and retry error:", error);
      setResult({ success: false, error: String(error) });
    } finally {
      setIsLoading(false);
    }
  };

  const handleDone = () => {
    // Clear session before reload
    if (ENABLE_SESSION_PERSISTENCE && selectedSource) {
      AIEditorStorage.deleteSession(
        selectedSource.filePath,
        selectedSource.componentName
      );
    }
    // Close modal and reload page to see all changes
    window.location.reload();
  };

  const c = {
    bg: isDark ? "#0d0d14" : "#fff",
    bgAlt: isDark ? "#16162a" : "#f5f5f5",
    text: isDark ? "#e4e4e7" : "#18181b",
    muted: isDark ? "#71717a" : "#a1a1aa",
    accent: "#818cf8",
    border: isDark ? "#27273f" : "#e4e4e7",
    success: "#34d399",
    error: "#f87171",
  };

  const elCtx = selectedSource?.elementContext;

  return (
    <div
      className="ai-editor-ui"
      style={{ fontFamily: "system-ui, sans-serif" }}
    >
      <style>
        {`
          @keyframes ai-editor-spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
        `}
      </style>
      {/* Highlight */}
      {hoveredRect && !selectedSource && (
        <div
          style={{
            position: "fixed",
            left: hoveredRect.left - 2,
            top: hoveredRect.top - 2,
            width: hoveredRect.width + 4,
            height: hoveredRect.height + 4,
            border: `2px solid ${c.accent}`,
            borderRadius: 6,
            background: `${c.accent}15`,
            pointerEvents: "none",
            zIndex: 99998,
          }}
        />
      )}

      {/* Tooltip */}
      {hoveredSource && !selectedSource && !isResolvingSource && (
        <div
          style={{
            position: "fixed",
            left: Math.min(mousePos.x + 14, window.innerWidth - 340),
            top: mousePos.y + 14,
            background: c.bg,
            color: c.text,
            border: `1px solid ${c.border}`,
            borderRadius: 10,
            padding: "12px 16px",
            fontSize: 12,
            fontFamily: "ui-monospace, monospace",
            zIndex: 99999,
            boxShadow: `0 8px 30px rgba(0,0,0,${isDark ? 0.5 : 0.15})`,
            maxWidth: 320,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              fontWeight: 700,
              color: c.accent,
              marginBottom: 4,
              fontSize: 14,
            }}
          >
            &lt;{hoveredSource.componentName} /&gt;
          </div>
          <div style={{ color: c.muted, fontSize: 11 }}>
            {hoveredSource.filePath}:{hoveredSource.lineNumber}
          </div>
          {hoveredSource.elementContext?.textContent && (
            <div
              style={{
                color: c.muted,
                fontSize: 10,
                marginTop: 4,
                fontStyle: "italic",
              }}
            >
              "{hoveredSource.elementContext.textContent}"
            </div>
          )}
        </div>
      )}

      {/* Stale File Warning Modal */}
      {ENABLE_SESSION_PERSISTENCE && showStaleWarning && staleSession && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.7)",
            zIndex: 100001,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              background: c.bg,
              color: c.text,
              borderRadius: 16,
              padding: 32,
              maxWidth: 500,
              border: `1px solid ${c.border}`,
              boxShadow: `0 24px 80px rgba(0,0,0,0.8)`,
            }}
          >
            <div style={{ fontSize: 24, marginBottom: 16 }}>
              ⚠️ File Modified Externally
            </div>
            <p style={{ marginBottom: 12, color: c.muted }}>
              The file has been modified since your last edit session.
            </p>
            <div
              style={{
                background: c.bgAlt,
                padding: 12,
                borderRadius: 8,
                marginBottom: 20,
                fontFamily: "monospace",
                fontSize: 12,
              }}
            >
              <div>
                <strong>Component:</strong>{" "}
                {staleSession.sourceLocation.componentName}
              </div>
              <div>
                <strong>File:</strong> {staleSession.sourceLocation.filePath}
              </div>
              <div>
                <strong>Last edit:</strong>{" "}
                {new Date(staleSession.lastModified).toLocaleString()}
              </div>
              <div>
                <strong>Edits:</strong> {staleSession.editHistory.length}
              </div>
            </div>
            <p style={{ marginBottom: 20, fontSize: 14 }}>
              Continuing may cause conflicts. You can discard this session or
              continue anyway.
            </p>
            <div style={{ display: "flex", gap: 12 }}>
              <button
                onClick={() => {
                  AIEditorStorage.deleteSession(
                    staleSession.sourceLocation.filePath,
                    staleSession.sourceLocation.componentName
                  );
                  setShowStaleWarning(false);
                  setStaleSession(null);
                  setHasActiveSession(false);
                }}
                style={{
                  flex: 1,
                  padding: "12px 20px",
                  borderRadius: 10,
                  border: `1px solid ${c.border}`,
                  background: "transparent",
                  color: c.text,
                  cursor: "pointer",
                }}
              >
                Discard Session
              </button>
              <button
                onClick={() => {
                  restoreSession(staleSession);
                  setShowStaleWarning(false);
                }}
                style={{
                  flex: 1,
                  padding: "12px 20px",
                  borderRadius: 10,
                  border: "none",
                  background: "#f59e0b",
                  color: "#fff",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Continue Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal */}
      {selectedSource && (
        <div
          style={{
            position: "fixed",
            bottom: 20,
            right: 20,
            background: c.bg,
            color: c.text,
            borderRadius: 16,
            padding: 24,
            width: 560,
            maxWidth: "calc(100vw - 40px)",
            maxHeight: "calc(100vh - 40px)",
            overflowY: "auto",
            overflowX: "hidden",
            zIndex: 100000,
            boxShadow: `0 24px 80px rgba(0,0,0,${isDark ? 0.6 : 0.25})`,
            border: `1px solid ${c.border}`,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginBottom: 20,
            }}
          >
            <div>
              <div
                style={{
                  fontSize: 11,
                  textTransform: "uppercase",
                  letterSpacing: 1,
                  color: c.muted,
                }}
              >
                Editing
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, color: c.accent }}>
                &lt;{parsedComponentName || selectedSource.componentName} /&gt;
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: c.muted,
                  fontFamily: "monospace",
                  marginTop: 4,
                }}
              >
                <a
                  href={
                    absolutePath
                      ? `cursor://file/${absolutePath}:${selectedSource.lineNumber}`
                      : `cursor://file/${selectedSource.filePath}:${selectedSource.lineNumber}`
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const path = absolutePath || selectedSource.filePath;
                    const cursorPath = path.startsWith("/") ? path : `/${path}`;
                    window.location.href = `cursor://file${cursorPath}:${selectedSource.lineNumber}`;
                  }}
                  style={{
                    color: c.accent,
                    textDecoration: "none",
                    cursor: "pointer",
                    borderBottom: `1px solid ${c.accent}40`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderBottomColor = c.accent;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderBottomColor = `${c.accent}40`;
                  }}
                >
                  {selectedSource.filePath}:{selectedSource.lineNumber}
                </a>
              </div>
              {elCtx?.textContent && (
                <div
                  style={{
                    fontSize: 11,
                    color: c.muted,
                    marginTop: 4,
                    fontStyle: "italic",
                  }}
                >
                  Element text: "{elCtx.textContent}"
                </div>
              )}
            </div>
            <button
              onClick={() => setSelectedSource(null)}
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                border: "none",
                background: c.bgAlt,
                color: c.muted,
                fontSize: 20,
                cursor: "pointer",
              }}
            >
              ×
            </button>
          </div>

          {code && (
            <div style={{ marginBottom: 20 }}>
              <button
                onClick={() => setIsSourcePreviewExpanded(!isSourcePreviewExpanded)}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  marginBottom: 8,
                  color: c.muted,
                  textTransform: "uppercase",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 10 }}>
                  {isSourcePreviewExpanded ? "▼" : "▶"}
                </span>
                Source Preview
              </button>
              {isSourcePreviewExpanded && (
                <SyntaxHighlighter
                language="tsx"
                style={isDark ? vscDarkPlus : vs}
                showLineNumbers={true}
                startingLineNumber={codeLineStart}
                customStyle={{
                  background: c.bgAlt,
                  borderRadius: 10,
                  fontSize: 14,
                  margin: 0,
                  maxHeight: 180,
                  overflowX: "auto",
                  border: `1px solid ${c.border}`,
                }}
                lineNumberStyle={{
                  minWidth: "2.5em",
                  paddingRight: "1em",
                  color: c.muted,
                  textAlign: "right",
                  userSelect: "none",
                }}
                wrapLines={true}
                lineProps={(lineNumber) => {
                  const isHighlighted =
                    targetStartLine !== null &&
                    targetEndLine !== null &&
                    lineNumber >= targetStartLine &&
                    lineNumber <= targetEndLine;
                  return {
                    style: {
                      backgroundColor: isHighlighted
                        ? isDark
                          ? "rgba(102, 126, 234, 0.15)"
                          : "rgba(147, 197, 253, 0.3)"
                        : "transparent",
                    },
                  };
                }}
              >
                {code}
              </SyntaxHighlighter>
              )}
            </div>
          )}

          {parentInstance && (
            <div style={{ marginBottom: 20 }}>
              <button
                onClick={() => setIsParentPreviewExpanded(!isParentPreviewExpanded)}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  marginBottom: 8,
                  color: c.muted,
                  textTransform: "uppercase",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 10 }}>
                  {isParentPreviewExpanded ? "▼" : "▶"}
                </span>
                Used In: {parentInstance.componentName} ({parentInstance.filePath})
              </button>
              {isParentPreviewExpanded && (
                <SyntaxHighlighter
                language="tsx"
                style={isDark ? vscDarkPlus : vs}
                showLineNumbers={true}
                startingLineNumber={parentInstance.lineStart}
                customStyle={{
                  background: c.bgAlt,
                  borderRadius: 10,
                  fontSize: 14,
                  margin: 0,
                  maxHeight: 180,
                  overflowX: "auto",
                  border: `1px solid ${c.border}`,
                }}
                lineNumberStyle={{
                  minWidth: "2.5em",
                  paddingRight: "1em",
                  color: c.muted,
                  textAlign: "right",
                  userSelect: "none",
                }}
                wrapLines={true}
                lineProps={(lineNumber) => {
                  const isUsageLine =
                    lineNumber >= parentInstance.usageLineStart &&
                    lineNumber <= parentInstance.usageLineEnd;
                  return {
                    style: {
                      backgroundColor: isUsageLine
                        ? isDark
                          ? "rgba(255, 165, 0, 0.15)"
                          : "rgba(255, 165, 0, 0.2)"
                        : "transparent",
                    },
                  };
                }}
              >
                {parentInstance.content}
              </SyntaxHighlighter>
              )}
            </div>
          )}

          {editHistory.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <button
                onClick={() => setIsEditHistoryExpanded(!isEditHistoryExpanded)}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  marginBottom: 8,
                  color: c.muted,
                  textTransform: "uppercase",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 10 }}>
                  {isEditHistoryExpanded ? "▼" : "▶"}
                </span>
                Edit History ({editHistory.length})
              </button>
              {isEditHistoryExpanded && (
                <div
                style={{
                  background: c.bgAlt,
                  borderRadius: 10,
                  border: `1px solid ${c.border}`,
                  maxHeight: 200,
                  overflow: "auto",
                }}
              >
                {editHistory.map((item, idx) => {
                  const isLastEdit = idx === editHistory.length - 1;
                  const hasSnapshot = item.success && item.fileSnapshot;

                  return (
                    <div
                      key={idx}
                      style={{
                        padding: "10px 14px",
                        borderBottom:
                          idx < editHistory.length - 1
                            ? `1px solid ${c.border}`
                            : "none",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 8,
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              marginBottom: 4,
                            }}
                          >
                            {item.pending ? (
                              <div
                                style={{
                                  width: 16,
                                  height: 16,
                                  border: "2px solid transparent",
                                  borderTopColor: c.accent,
                                  borderRadius: "50%",
                                  animation: "ai-editor-spin 0.8s linear infinite",
                                }}
                              />
                            ) : (
                              <span
                                style={{
                                  color: item.success ? c.success : c.error,
                                  fontSize: 16,
                                }}
                              >
                                {item.success ? "✓" : "✗"}
                              </span>
                            )}
                            <span
                              style={{
                                fontSize: 11,
                                color: c.muted,
                              }}
                            >
                              Edit {idx + 1}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: 13,
                              color: c.text,
                              marginLeft: 24,
                            }}
                          >
                            {item.suggestion}
                          </div>
                          {item.error && (
                            <div
                              style={{
                                fontSize: 11,
                                color: c.error,
                                marginLeft: 24,
                                marginTop: 4,
                              }}
                            >
                              {item.error}
                            </div>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {isLastEdit && hasSnapshot && !item.pending && (
                            <>
                              <button
                                onClick={handleUndo}
                                disabled={isLoading}
                                style={{
                                  padding: "4px 10px",
                                  fontSize: 11,
                                  borderRadius: 6,
                                  border: "none",
                                  background: isLoading ? c.muted : "#f59e0b",
                                  color: "#fff",
                                  fontWeight: 600,
                                  cursor: isLoading ? "wait" : "pointer",
                                  whiteSpace: "nowrap",
                                }}
                                title="Undo this edit"
                                onMouseEnter={(e) => {
                                  if (!isLoading)
                                    e.currentTarget.style.background = "#d97706";
                                }}
                                onMouseLeave={(e) => {
                                  if (!isLoading)
                                    e.currentTarget.style.background = "#f59e0b";
                                }}
                              >
                                ↶ Undo
                              </button>
                              <button
                                onClick={handleUndoAndRetry}
                                disabled={isLoading}
                                style={{
                                  padding: "4px 10px",
                                  fontSize: 11,
                                  borderRadius: 6,
                                  border: "none",
                                  background: isLoading ? c.muted : "#8b5cf6",
                                  color: "#fff",
                                  fontWeight: 600,
                                  cursor: isLoading ? "wait" : "pointer",
                                  whiteSpace: "nowrap",
                                }}
                                title="Undo and retry with AI"
                                onMouseEnter={(e) => {
                                  if (!isLoading)
                                    e.currentTarget.style.background = "#7c3aed";
                                }}
                                onMouseLeave={(e) => {
                                  if (!isLoading)
                                    e.currentTarget.style.background = "#8b5cf6";
                                }}
                              >
                                ↶↻ Undo & Retry
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => handleRetry(idx)}
                            disabled={isLoading || item.pending}
                            style={{
                              padding: "4px 10px",
                              fontSize: 11,
                              borderRadius: 6,
                              border: "none",
                              background: isLoading || item.pending ? c.muted : c.accent,
                              color: "#fff",
                              fontWeight: 600,
                              cursor: isLoading || item.pending ? "wait" : "pointer",
                              whiteSpace: "nowrap",
                            }}
                            title="Retry this edit"
                            onMouseEnter={(e) => {
                              if (!isLoading && !item.pending)
                                e.currentTarget.style.background = "#6366f1";
                            }}
                            onMouseLeave={(e) => {
                              if (!isLoading && !item.pending)
                                e.currentTarget.style.background = c.accent;
                            }}
                          >
                            ↻ Retry
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              )}
            </div>
          )}

          <div style={{ marginBottom: 20 }}>
            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                marginBottom: 8,
                color: c.muted,
                textTransform: "uppercase",
              }}
            >
              Describe Changes
            </div>
            <textarea
              value={suggestion}
              onChange={(e) => setSuggestion(e.target.value)}
              placeholder={`e.g., Make this ${
                elCtx?.tagName || "element"
              } blue with rounded corners...`}
              autoFocus
              style={{
                width: "100%",
                height: 100,
                padding: 14,
                borderRadius: 10,
                border: `1px solid ${c.border}`,
                background: c.bgAlt,
                color: c.text,
                fontSize: 14,
                resize: "vertical",
                fontFamily: "inherit",
                boxSizing: "border-box",
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>

          {/* Suggestion Chips */}
          {(suggestions.length > 0 || suggestionsLoading) && (
            <div style={{ marginBottom: 20 }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  marginBottom: 8,
                  color: c.muted,
                  textTransform: "uppercase",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                Quick Suggestions
                {suggestionsLoading ? (
                  <div
                    style={{
                      width: 12,
                      height: 12,
                      border: "2px solid transparent",
                      borderTopColor: c.accent,
                      borderRadius: "50%",
                      animation: "ai-editor-spin 0.8s linear infinite",
                    }}
                  />
                ) : (
                  suggestions.length > 0 && selectedSource && (
                    <button
                      onClick={() => {
                        console.log('[AI Editor] Refreshing suggestions, excluding:', suggestions);
                        fetchSuggestions(selectedSource, editHistory, lastAppliedSuggestion, suggestions);
                      }}
                      disabled={isLoading}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 4,
                        cursor: isLoading ? "wait" : "pointer",
                        color: c.muted,
                        fontSize: 14,
                        display: "flex",
                        alignItems: "center",
                        transition: "all 0.15s ease",
                      }}
                      onMouseEnter={(e) => {
                        if (!isLoading) {
                          e.currentTarget.style.color = c.accent;
                          e.currentTarget.style.transform = "rotate(180deg)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isLoading) {
                          e.currentTarget.style.color = c.muted;
                          e.currentTarget.style.transform = "rotate(0deg)";
                        }
                      }}
                      title="Get different suggestions"
                    >
                      ↻
                    </button>
                  )
                )}
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                {suggestionsLoading ? (
                  // Loading skeletons
                  Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 8,
                        background: c.bgAlt,
                        border: `1px solid ${c.border}`,
                        fontSize: 13,
                        height: 34,
                        width: Math.random() * 60 + 80, // Variable width
                        opacity: 0.5,
                      }}
                    />
                  ))
                ) : (
                  suggestions.map((suggestionText: string, idx: number) => (
                    <button
                      key={idx}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) {
                          // Cmd+Click: populate and submit immediately
                          setSuggestion(suggestionText);
                          setTimeout(() => handleSubmit(), 50);
                        } else {
                          // Normal click: populate textarea
                          setSuggestion(suggestionText);
                        }
                      }}
                      disabled={isLoading}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 8,
                        border: `1px solid ${c.border}`,
                        background: c.bgAlt,
                        color: c.text,
                        fontSize: 13,
                        cursor: isLoading ? "wait" : "pointer",
                        transition: "all 0.15s ease",
                        whiteSpace: "nowrap",
                      }}
                      onMouseEnter={(e) => {
                        if (!isLoading) {
                          e.currentTarget.style.background = c.accent + "20";
                          e.currentTarget.style.borderColor = c.accent;
                          e.currentTarget.style.transform = "translateY(-1px)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isLoading) {
                          e.currentTarget.style.background = c.bgAlt;
                          e.currentTarget.style.borderColor = c.border;
                          e.currentTarget.style.transform = "translateY(0)";
                        }
                      }}
                      title="Click to use • Cmd+Click to apply immediately"
                    >
                      {suggestionText}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {result && (
            <div
              style={{
                marginBottom: 20,
                padding: 14,
                borderRadius: 10,
                background: result.success ? `${c.success}15` : `${c.error}15`,
                color: result.success ? c.success : c.error,
                fontWeight: 500,
              }}
            >
              {result.success ? "✓ Applied!" : `✗ ${result.error}`}
            </div>
          )}

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <button
              onClick={() => setSelectedSource(null)}
              style={{
                flex: "1 1 auto",
                padding: "12px 20px",
                borderRadius: 10,
                border: `1px solid ${c.border}`,
                background: "transparent",
                color: c.text,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>

            {/* Clear Session Button */}
            {ENABLE_SESSION_PERSISTENCE && (
              <button
                onClick={handleClearSession}
                style={{
                  flex: "0 0 auto",
                  padding: "12px 20px",
                  borderRadius: 10,
                  border: `1px solid ${c.error}`,
                  background: "transparent",
                  color: c.error,
                  cursor: "pointer",
                  fontSize: 12,
                }}
                title="Clear this session and start fresh"
              >
                Clear Session
              </button>
            )}

            {editHistory.length > 0 && (
              <button
                onClick={handleDone}
                style={{
                  flex: "1 1 auto",
                  padding: "12px 20px",
                  borderRadius: 10,
                  border: `1px solid ${c.success}`,
                  background: "transparent",
                  color: c.success,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Finish & Reload
              </button>
            )}
            <button
              onClick={handleSubmit}
              disabled={isLoading || !suggestion.trim()}
              style={{
                flex: "2 1 auto",
                padding: "12px 20px",
                borderRadius: 10,
                border: "none",
                background: isLoading ? c.muted : c.accent,
                color: "#fff",
                fontWeight: 600,
                cursor: isLoading ? "wait" : "pointer",
                opacity: !suggestion.trim() ? 0.5 : 1,
              }}
            >
              {isLoading ? "Applying..." : "Apply Changes ⌘↵"}
            </button>
          </div>
        </div>
      )}

      {/* Badge */}
      {!selectedSource && (
        <div
          style={{
            position: "fixed",
            bottom: 20,
            right: 20,
            background: c.bg,
            color: c.success,
            padding: "10px 16px",
            borderRadius: 20,
            fontSize: 13,
            fontWeight: 600,
            zIndex: 99997,
            display: "flex",
            alignItems: "center",
            gap: 8,
            border: `1px solid ${c.border}`,
            boxShadow: `0 4px 20px rgba(0,0,0,${isDark ? 0.4 : 0.1})`,
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: c.success,
            }}
          />
          AI Editor
          <span style={{ color: c.muted, fontSize: 11 }}>⌘⇧E</span>

          {ENABLE_SESSION_PERSISTENCE && hasActiveSession && (
            <>
              <span style={{ color: c.muted }}>|</span>
              <span style={{ color: "#f59e0b", fontSize: 11 }}>📝 Session</span>
              <button
                onClick={handleClearSession}
                style={{
                  background: "none",
                  border: "none",
                  color: c.muted,
                  cursor: "pointer",
                  fontSize: 11,
                }}
                title="Clear active session"
              >
                🗑️
              </button>
            </>
          )}

          <button
            onClick={() => setEnabled(false)}
            style={{
              background: "none",
              border: "none",
              color: c.muted,
              cursor: "pointer",
            }}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
