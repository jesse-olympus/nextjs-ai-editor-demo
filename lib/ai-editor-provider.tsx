"use client";

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";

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
    return { ...source, ...cached };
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
          return null;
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
        return null;
      })
      .catch((err) => {
        console.error("Error calling resolve API:", err);
        return null;
      })
      .finally(() => {
        inflightSourceResolutions.delete(cacheKey);
      });

    inflightSourceResolutions.set(cacheKey, inflight);
  }

  const resolvedInfo = await inflight;
  if (!resolvedInfo) return null;

  return {
    ...source,
    filePath: resolvedInfo.filePath,
    lineNumber: resolvedInfo.lineNumber,
    columnNumber: resolvedInfo.columnNumber,
  };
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
  suggestion: string;
  success: boolean;
  error?: string;
  timestamp: number;
}

interface EditorContextType {
  isEnabled: boolean;
  setEnabled: (enabled: boolean) => void;
  selectedSource: SourceLocation | null;
  setSelectedSource: (el: SourceLocation | null) => void;
  selectedDOMElement: Element | null;
  isLoading: boolean;
  editHistory: EditHistoryItem[];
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

  const sameTagElements = boundary.querySelectorAll(tagName);
  let count = 1;
  for (const el of sameTagElements) {
    if (el === element) break;
    count++;
  }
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

  const nextJSInternals = [
    "SegmentViewNode",
    "LayoutRouterContext",
    "InnerLayoutRouter",
    "RedirectErrorBoundary",
    "RedirectBoundary",
    "ErrorBoundary",
    "LoadingBoundary",
    "ScrollAndFocusHandler",
    "TemplateContext",
  ];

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
        const componentName = getComponentName(current);

        if (!nextJSInternals.includes(componentName)) {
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

        // Add to history
        setEditHistory((prev) => [
          ...prev,
          {
            suggestion,
            success: result.success,
            error: result.error,
            timestamp: Date.now(),
          },
        ]);

        return result;
      } catch (err) {
        const error = String(err);
        setEditHistory((prev) => [
          ...prev,
          {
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
        editHistory,
        submitEdit,
      }}
    >
      {children}
      {isEnabled && <EditorOverlay theme={theme} onSelect={handleSelect} />}
    </EditorContext.Provider>
  );
}

// =============================================================================
// OVERLAY
// =============================================================================

function EditorOverlay({
  theme,
  onSelect,
}: {
  theme: "light" | "dark";
  onSelect: (el: Element, source: SourceLocation) => void;
}) {
  const {
    selectedSource,
    setSelectedSource,
    submitEdit,
    isLoading,
    setEnabled,
    selectedDOMElement,
    editHistory,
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
  const [absolutePath, setAbsolutePath] = useState<string | null>(null);

  const isDark = theme === "dark";

  // Fetch code preview and absolute path
  useEffect(() => {
    if (selectedSource) {
      const params: Record<string, string> = {
        path: selectedSource.filePath,
        line: String(selectedSource.lineNumber),
        tagName: selectedSource.elementContext?.tagName || "",
        nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
      };

      // Include debugStack if available for server-side source map resolution
      if (selectedSource.debugStack) {
        params.debugStack = selectedSource.debugStack;
      }

      fetch(`/api/ai-editor/read?` + new URLSearchParams(params))
        .then((r) => r.json())
        .then((d) => d.success && setCode(d.content))
        .catch(() => setCode("// Could not load"));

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
      // Reset result after a delay
      setTimeout(() => setResult(null), 3000);
    }
  };

  const handleDone = () => {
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
            {hoveredSource.componentName}
            {hoveredSource.elementContext && (
              <span style={{ fontWeight: 400, color: c.muted }}>
                {" > "}&lt;{hoveredSource.elementContext.tagName}&gt;
              </span>
            )}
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
                {selectedSource.componentName}
                {elCtx && (
                  <span style={{ color: c.muted, fontWeight: 400 }}>
                    {" "}
                    &gt; &lt;{elCtx.tagName}&gt;
                  </span>
                )}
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
              <pre
                style={{
                  background: c.bgAlt,
                  padding: 14,
                  borderRadius: 10,
                  fontSize: 12,
                  fontFamily: "ui-monospace, monospace",
                  overflow: "auto",
                  maxHeight: 180,
                  margin: 0,
                  border: `1px solid ${c.border}`,
                  lineHeight: 1.5,
                }}
              >
                {code}
              </pre>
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
                {editHistory.map((item, idx) => (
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
                ))}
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
