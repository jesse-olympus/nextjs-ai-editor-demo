"use client";

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";
import { AIEditorStorage, type PersistedSession } from "./ai-editor-storage";

// =============================================================================
// FEATURE FLAGS
// =============================================================================

const ENABLE_SESSION_PERSISTENCE = false; // TODO: Enable when fully tested

// =============================================================================
// TYPES
// =============================================================================

interface ElementContext {
  tagName: string;
  textContent?: string;
  className?: string;
  key?: string;
  nthOfType?: number;
  props?: Record<string, any>;
}

interface SourceLocation {
  filePath: string;
  lineNumber: number;
  columnNumber: number;
  componentName: string;
  elementContext?: ElementContext;
  debugStack?: string; // Raw _debugStack for server-side source map resolution
}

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

interface FiberNode {
  tag: number;
  type: any;
  return: FiberNode | null;
  key: string | null;
  memoizedProps?: any;
  pendingProps?: any;
  _debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  _debugOwner?: FiberNode;
  _debugInfo?: any;
  _debugStack?: any;
}

interface EditHistoryItem {
  id: string; // Unique identifier for each edit
  suggestion: string;
  success: boolean;
  error?: string;
  timestamp: number;
  // Undo support
  fileSnapshot?: string; // File content BEFORE this edit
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
// FIBER UTILITIES
// =============================================================================

function getFiberFromElement(element: Element): FiberNode | null {
  const key = Object.keys(element).find(
    (k) =>
      k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"),
  );
  return key ? (element as any)[key] : null;
}

function getComponentName(fiber: FiberNode | null): string {
  if (!fiber) return "Unknown";
  const type = fiber.type;
  if (typeof type === "string") return type;
  if (typeof type === "function")
    return type.displayName || type.name || "Anonymous";
  if (type?.displayName) return type.displayName;
  if (type?.render?.name) return type.render.name;
  return "Unknown";
}

function isUserComponent(fiber: FiberNode): boolean {
  if (fiber.tag === 5 || fiber.tag === 6 || fiber.tag === 3) return false;
  const type = fiber.type;
  if (!type || typeof type === "string") return false;
  return true;
}

// =============================================================================
// ELEMENT CONTEXT CAPTURE
// =============================================================================

function captureElementContext(
  element: Element,
  fiber: FiberNode | null,
): ElementContext {
  const tagName = element.tagName.toLowerCase();

  // Text content (direct text only, truncated)
  let textContent: string | undefined;
  const directText = Array.from(element.childNodes)
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent?.trim())
    .filter(Boolean)
    .join(" ");

  if (directText) {
    textContent = directText.slice(0, 50);
  } else if (element.textContent) {
    textContent = element.textContent.trim().slice(0, 50);
  }

  // Class name
  const className =
    typeof element.className === "string"
      ? element.className.slice(0, 100)
      : undefined;

  // Count nth of type within component
  const nthOfType = countNthOfType(element, tagName);

  // React key
  const key = fiber?.key ? String(fiber.key) : undefined;

  // Identifying props
  const props = extractProps(fiber);

  return { tagName, textContent, className, key, nthOfType, props };
}

function countNthOfType(element: Element, tagName: string): number {
  let boundary: Element | null = element.parentElement;

  // Find component boundary
  while (boundary) {
    const fiber = getFiberFromElement(boundary);
    if (fiber && isUserComponent(fiber)) break;
    boundary = boundary.parentElement;
  }

  if (!boundary) boundary = element.parentElement;
  if (!boundary) return 1;

  // Get all matching elements INCLUDING the boundary itself
  const sameTagElements: Element[] = [];

  // Check if boundary itself matches
  if (boundary.tagName.toLowerCase() === tagName.toLowerCase()) {
    sameTagElements.push(boundary);
  }

  // Add all descendants that match
  sameTagElements.push(...Array.from(boundary.querySelectorAll(tagName)));

  let count = 1;
  for (const el of sameTagElements) {
    if (el === element) break;
    count++;
  }

  console.log(
    `[countNthOfType] tagName=${tagName}, found ${sameTagElements.length} elements (including boundary), this is #${count}`,
  );

  return count;
}

function extractProps(
  fiber: FiberNode | null,
): Record<string, any> | undefined {
  if (!fiber) return undefined;

  const fiberProps = fiber.memoizedProps || fiber.pendingProps;
  if (!fiberProps || typeof fiberProps !== "object") return undefined;

  const props: Record<string, any> = {};
  const identifyingKeys = [
    "id",
    "name",
    "type",
    "href",
    "src",
    "alt",
    "role",
    "aria-label",
    "data-testid",
  ];

  for (const key of identifyingKeys) {
    if (key in fiberProps && typeof fiberProps[key] === "string") {
      props[key] = fiberProps[key];
    }
  }

  if (fiberProps.style && typeof fiberProps.style === "object") {
    props._styleKeys = Object.keys(fiberProps.style).slice(0, 5);
  }

  return Object.keys(props).length > 0 ? props : undefined;
}

// =============================================================================
// SOURCE LOCATION FINDER
// =============================================================================

function findSourceFromFiber(
  fiber: FiberNode | null,
): Omit<SourceLocation, "elementContext"> | null {
  if (!fiber) return null;

  let current: FiberNode | null = fiber;
  const visited = new Set<FiberNode>();

  while (current && !visited.has(current)) {
    visited.add(current);

    // Try to get source from various debug properties
    const sourceData =
      current._debugSource ||
      extractFromDebugStack(current) ||
      extractFromDebugOwner(current);

    if (sourceData?.fileName) {
      const filePath = cleanPath(sourceData.fileName);

      if (!shouldSkip(filePath)) {
        // Walk up to find the nearest user component (skip Next.js internals)
        let componentFiber: FiberNode | null = current;
        while (componentFiber) {
          if (isUserComponent(componentFiber)) {
            const componentName = getComponentName(componentFiber);

            // Skip Next.js internal components
            const isNextJSInternal = [
              "Segment",
              "Boundary",
              "Router",
              "Handler",
              "Context",
              "Layout",
              "Template",
              "Scroll",
              "Focus",
              "Loading",
              "Error",
            ].some((pattern) => componentName.includes(pattern));

            if (!isNextJSInternal) {
              // Capture the raw _debugStack for server-side source map resolution
              const rawDebugStack = current._debugStack
                ? String(current._debugStack.stack || current._debugStack)
                : undefined;

              return {
                filePath,
                lineNumber: sourceData.lineNumber || 1,
                columnNumber: sourceData.columnNumber || 0,
                componentName,
                debugStack: rawDebugStack,
              };
            }
          }
          componentFiber =
            componentFiber.return || componentFiber._debugOwner || null;
        }
      }
    }

    current = current.return || current._debugOwner || null;
  }

  return null;
}

function extractFromDebugStack(
  fiber: FiberNode,
): { fileName: string; lineNumber: number; columnNumber?: number } | null {
  const stack = (fiber as any)._debugStack;
  if (!stack) return null;

  const stackStr = stack.stack || String(stack);
  const frames = stackStr.split("\n");

  const skipPatterns = [
    "node_modules",
    "SegmentViewNode",
    "LayoutRouter",
    "ErrorBoundary",
    "fakeJSXCallSite",
  ];

  for (const frame of frames) {
    if (skipPatterns.some((p) => frame.includes(p))) continue;

    // Match: at Name (path:line:col)
    const match = frame.match(/at\s+(\w+)\s+\((.+?):(\d+):(\d+)\)?$/);
    if (match) {
      const fileName = cleanPath(match[2].replace(/\?[^:]*$/, ""));
      if (!shouldSkip(fileName)) {
        return {
          fileName,
          lineNumber: parseInt(match[3], 10),
          columnNumber: parseInt(match[4], 10),
        };
      }
    }
  }
  return null;
}

function extractFromDebugOwner(
  fiber: FiberNode,
): { fileName: string; lineNumber: number; columnNumber?: number } | null {
  const owner = (fiber as any)._debugOwner;
  if (!owner) return null;

  if (owner._debugSource?.fileName) {
    return owner._debugSource;
  }

  const stack = owner.stack;
  if (Array.isArray(stack) && stack[0]?.fileName) {
    return stack[0];
  }

  return null;
}

function cleanPath(p: string): string {
  // With turbopack, preserve the actual file path, only remove protocol prefixes
  // Handle file:// URLs and URL encoding
  let cleaned = p;

  // Remove file:// protocol first
  if (cleaned.startsWith("file://")) {
    cleaned = cleaned.replace(/^file:\/\//, "");
  }

  // Decode URL-encoded paths
  try {
    if (cleaned.includes("%")) {
      cleaned = decodeURIComponent(cleaned);
    }
  } catch (e) {
    // If decoding fails, continue with original
  }

  // Remove other protocol prefixes
  cleaned = cleaned
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.\//, "")
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\//, "")
    .replace(/^webpack-internal:\/\//, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^about:\/\/React\/Server\//, "")
    .replace(/^\([^)]+\)\//, "")
    .replace(/^\.\//, "")
    .replace(/\?.*$/, "");

  return cleaned;
}

function shouldSkip(p: string): boolean {
  if (!p) return true;
  return ["node_modules", "next/dist", "react-dom", "ai-editor-provider"].some(
    (s) => p.includes(s),
  );
}

// =============================================================================
// GET SOURCE FROM ELEMENT (Main export)
// =============================================================================

function getSourceFromElement(element: Element): SourceLocation | null {
  // Walk up DOM to find element with fiber
  let current: Element | null = element;
  let fiber: FiberNode | null = null;

  while (current && current !== document.body) {
    fiber = getFiberFromElement(current);
    if (fiber) break;
    current = current.parentElement;
  }

  if (!fiber) return null;

  const source = findSourceFromFiber(fiber);
  if (!source) return null;

  // Add element context for precise matching
  const elementContext = captureElementContext(element, fiber);

  return { ...source, elementContext };
}

// Debug helper
if (typeof window !== "undefined") {
  (window as any).__getSource = getSourceFromElement;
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
          }),
        });
        const result = await res.json();

        // Generate unique ID for this edit
        const editId =
          Date.now().toString(36) + Math.random().toString(36).substring(2);

        // Create new history item
        const newHistoryItem = {
          id: editId,
          suggestion,
          success: result.success,
          error: result.error,
          timestamp: Date.now(),
          fileSnapshot: result.fileSnapshot,
          generatedCode: result.generatedCode,
          modifiedLines: result.modifiedLines,
        };

        // Add to history
        setEditHistory((prev) => [...prev, newHistoryItem]);

        // Save session to localStorage
        if (ENABLE_SESSION_PERSISTENCE && selectedSource && result.fileSnapshot) {
          try {
            const hash = await AIEditorStorage.hashFileContent(result.fileSnapshot);
            const session: PersistedSession = {
              sessionId: `${selectedSource.filePath}#${selectedSource.componentName}`,
              version: "1.0.0",
              lastModified: Date.now(),
              sourceLocation: selectedSource,
              editHistory: [...editHistory, newHistoryItem],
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
        const editId =
          Date.now().toString(36) + Math.random().toString(36).substring(2);
        setEditHistory((prev) => [
          ...prev,
          {
            id: editId,
            suggestion,
            success: false,
            error,
            timestamp: Date.now(),
          },
        ]);
        return { success: false, error };
      } finally {
        setIsLoading(false);
      }
    },
    [selectedSource, editHistory],
  );

  const handleSelect = useCallback(
    (element: Element, source: SourceLocation) => {
      setSelectedDOMElement(element);
      setSelectedSource(source);
      // Clear edit history when selecting a new component
      setEditHistory([]);

      resolveSourceLocation(source).then((resolved) => {
        if (resolved) {
          setSelectedSource((prev) => (prev === source ? resolved : prev));
        }
      });
    },
    [setSelectedDOMElement, setSelectedSource],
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

  const isDark = theme === "dark";

  // Fetch code preview and absolute path
  useEffect(() => {
    if (selectedSource) {
      const params: Record<string, string> = {
        path: selectedSource.filePath,
        line: String(selectedSource.lineNumber),
        tagName: selectedSource.elementContext?.tagName || "",
        nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
        textContent: selectedSource.elementContext?.textContent || "",
        className: selectedSource.elementContext?.className || "",
      };

      // Include debugStack if available for server-side source map resolution
      if (selectedSource.debugStack) {
        params.debugStack = selectedSource.debugStack;
      }

      fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
        .then((r) => r.json())
        .then((d) => {
          if (d.success) {
            setCode(d.content);
            setCodeLineStart(d.lineStart || 1);
            setTargetStartLine(d.targetStartLine || null);
            setTargetEndLine(d.targetEndLine || null);

            // Store component name from parsed code if available
            if (d.componentName) {
              setParsedComponentName(d.componentName);
            }
          }
        })
        .catch(() => {
          setCode("// Could not load");
          setCodeLineStart(1);
          setTargetStartLine(null);
          setTargetEndLine(null);
        });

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
  }, [selectedSource]);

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
    const res = await submitEdit(suggestion);
    setResult(res);
    // Don't auto-reload, let user continue editing or manually finish
    if (res.success) {
      setSuggestion(""); // Clear input for next edit

      // Refresh code preview to show the updated code
      if (selectedSource) {
        const params: Record<string, string> = {
          path: selectedSource.filePath,
          line: String(selectedSource.lineNumber),
          tagName: selectedSource.elementContext?.tagName || "",
          nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
          textContent: selectedSource.elementContext?.textContent || "",
          className: selectedSource.elementContext?.className || "",
        };

        if (selectedSource.debugStack) {
          params.debugStack = selectedSource.debugStack;
        }

        fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
          .then((r) => r.json())
          .then((d) => {
            if (d.success) {
              setCode(d.content);
              setCodeLineStart(d.lineStart || 1);
              setTargetStartLine(d.targetStartLine || null);
              setTargetEndLine(d.targetEndLine || null);
              if (d.componentName) {
                setParsedComponentName(d.componentName);
              }
            }
          })
          .catch(console.error);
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

    setIsLoading(true);
    try {
      // Call undo endpoint to restore file
      const response = await fetch("/api/ai-editor/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filePath: selectedSource.filePath,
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
      const params: Record<string, string> = {
        path: selectedSource.filePath,
        line: String(selectedSource.lineNumber),
        tagName: selectedSource.elementContext?.tagName || "",
        nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
        textContent: selectedSource.elementContext?.textContent || "",
        className: selectedSource.elementContext?.className || "",
      };

      if (selectedSource.debugStack) {
        params.debugStack = selectedSource.debugStack;
      }

      fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
        .then((r) => r.json())
        .then((d) => {
          if (d.success) {
            setCode(d.content);
            setCodeLineStart(d.lineStart || 1);
            setTargetStartLine(d.targetStartLine || null);
            setTargetEndLine(d.targetEndLine || null);
            if (d.componentName) {
              setParsedComponentName(d.componentName);
            }
          }
        })
        .catch(console.error);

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
      const params: Record<string, string> = {
        path: selectedSource.filePath,
        line: String(selectedSource.lineNumber),
        tagName: selectedSource.elementContext?.tagName || "",
        nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
        textContent: selectedSource.elementContext?.textContent || "",
        className: selectedSource.elementContext?.className || "",
      };

      if (selectedSource.debugStack) {
        params.debugStack = selectedSource.debugStack;
      }

      fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
        .then((r) => r.json())
        .then((d) => {
          if (d.success) {
            setCode(d.content);
            setCodeLineStart(d.lineStart || 1);
            setTargetStartLine(d.targetStartLine || null);
            setTargetEndLine(d.targetEndLine || null);
            if (d.componentName) {
              setParsedComponentName(d.componentName);
            }
          }
        })
        .catch(console.error);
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

    setIsLoading(true);
    try {
      // Step 1: Undo the last edit
      const undoResponse = await fetch("/api/ai-editor/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filePath: selectedSource.filePath,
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
      const params: Record<string, string> = {
        path: selectedSource.filePath,
        line: String(selectedSource.lineNumber),
        tagName: selectedSource.elementContext?.tagName || "",
        nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
        textContent: selectedSource.elementContext?.textContent || "",
        className: selectedSource.elementContext?.className || "",
      };

      if (selectedSource.debugStack) {
        params.debugStack = selectedSource.debugStack;
      }

      await fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
        .then((r) => r.json())
        .then((d) => {
          if (d.success) {
            setCode(d.content);
            setCodeLineStart(d.lineStart || 1);
            setTargetStartLine(d.targetStartLine || null);
            setTargetEndLine(d.targetEndLine || null);
            if (d.componentName) {
              setParsedComponentName(d.componentName);
            }
          }
        })
        .catch(console.error);

      // Step 2: Retry the same suggestion
      setIsLoading(true); // Keep loading state
      const retryResult = await submitEdit(lastSuccessfulEdit.suggestion);

      // Refresh code preview after retry
      if (retryResult.success && selectedSource) {
        await fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
          .then((r) => r.json())
          .then((d) => {
            if (d.success) {
              setCode(d.content);
              setCodeLineStart(d.lineStart || 1);
              setTargetStartLine(d.targetStartLine || null);
              setTargetEndLine(d.targetEndLine || null);
              if (d.componentName) {
                setParsedComponentName(d.componentName);
              }
            }
          })
          .catch(console.error);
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
            overflow: "auto",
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
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  marginBottom: 8,
                  color: c.muted,
                  textTransform: "uppercase",
                }}
              >
                Source Preview
              </div>
              <div
                style={{
                  background: c.bgAlt,
                  borderRadius: 10,
                  fontSize: 12,
                  fontFamily: "ui-monospace, monospace",
                  overflow: "auto",
                  maxHeight: 180,
                  border: `1px solid ${c.border}`,
                }}
              >
                {code.split("\n").map((line, idx) => {
                  const lineNum = codeLineStart + idx;
                  const isHighlighted =
                    targetStartLine !== null &&
                    targetEndLine !== null &&
                    lineNum >= targetStartLine &&
                    lineNum <= targetEndLine;

                  return (
                    <div
                      key={idx}
                      style={{
                        display: "flex",
                        background: isHighlighted
                          ? isDark
                            ? "rgba(102, 126, 234, 0.15)"
                            : "rgba(102, 126, 234, 0.1)"
                          : "transparent",
                        lineHeight: 1.5,
                      }}
                    >
                      <span
                        style={{
                          display: "inline-block",
                          width: 40,
                          flexShrink: 0,
                          padding: "2px 14px 2px 14px",
                          color: c.muted,
                          textAlign: "right",
                          userSelect: "none",
                          borderRight: `1px solid ${c.border}`,
                        }}
                      >
                        {lineNum}
                      </span>
                      <span
                        style={{
                          padding: "2px 14px",
                          color: c.text,
                          flex: 1,
                          whiteSpace: "pre",
                        }}
                      >
                        {line}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {editHistory.length > 0 && (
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
                Edit History ({editHistory.length})
              </div>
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
                            <span
                              style={{
                                color: item.success ? c.success : c.error,
                                fontSize: 16,
                              }}
                            >
                              {item.success ? "✓" : "✗"}
                            </span>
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
                          {isLastEdit && hasSnapshot && (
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
                            disabled={isLoading}
                            style={{
                              padding: "4px 10px",
                              fontSize: 11,
                              borderRadius: 6,
                              border: "none",
                              background: isLoading ? c.muted : c.accent,
                              color: "#fff",
                              fontWeight: 600,
                              cursor: isLoading ? "wait" : "pointer",
                              whiteSpace: "nowrap",
                            }}
                            title="Retry this edit"
                            onMouseEnter={(e) => {
                              if (!isLoading)
                                e.currentTarget.style.background = "#6366f1";
                            }}
                            onMouseLeave={(e) => {
                              if (!isLoading)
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
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>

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
