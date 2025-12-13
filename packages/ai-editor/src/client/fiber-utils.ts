// =============================================================================
// FILE: fiber-utils.ts
// React Fiber tree utilities for extracting component source locations
// =============================================================================

import type { ElementContext, SourceLocation } from "../shared/types";
import { cleanPath, shouldSkipPath } from "../shared/path-utils";

// =============================================================================
// TYPES
// =============================================================================

interface FiberNode {
  tag: number;
  type: any;
  key: string | null;
  return: FiberNode | null;
  _debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  _debugStack?: any;
  _debugOwner?: any;
  memoizedProps?: any;
  pendingProps?: any;
}

// =============================================================================
// FIBER UTILITIES
// =============================================================================

export function getFiberFromElement(element: Element): FiberNode | null {
  const key = Object.keys(element).find(
    (k) =>
      k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"),
  );
  return key ? (element as any)[key] : null;
}

export function getComponentName(fiber: FiberNode | null): string {
  if (!fiber) return "Unknown";
  const type = fiber.type;

  // Try _debugSource first (most reliable for Client Components)
  if (fiber._debugSource?.fileName) {
    const fileName = fiber._debugSource.fileName;
    // Extract component name from file path (e.g., "components/InfoBox.tsx" -> "InfoBox")
    const match = fileName.match(/\/([^/]+)\.(tsx?|jsx?)$/);
    if (match) return match[1];
  }

  // Try type properties
  if (typeof type === "string") return type;
  if (typeof type === "function")
    return type.displayName || type.name || "Anonymous";
  if (type?.displayName) return type.displayName;
  if (type?.render?.name) return type.render.name;

  // For Server Components, extract from _debugStack (no _debugSource on client)
  if (fiber._debugStack) {
    const stack = String(fiber._debugStack.stack || fiber._debugStack);
    // Look for pattern: "at ComponentName ("
    const match = stack.match(/at\s+([A-Z][a-zA-Z0-9]*)\s*\(/);
    if (match && match[1] !== "Object") {
      return match[1];
    }
  }

  return "Unknown";
}

export function isUserComponent(fiber: FiberNode): boolean {
  if (fiber.tag === 5 || fiber.tag === 6 || fiber.tag === 3) return false;
  const type = fiber.type;
  if (!type || typeof type === "string") return false;
  return true;
}

// =============================================================================
// ELEMENT CONTEXT CAPTURE
// =============================================================================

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

export function captureElementContext(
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

// =============================================================================
// SOURCE LOCATION FINDER
// =============================================================================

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
      if (!shouldSkipPath(fileName, ["ai-editor-provider"])) {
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

export function findSourceFromFiber(
  fiber: FiberNode | null,
): Omit<SourceLocation, "elementContext"> | null {
  if (!fiber) return null;

  // For Server Components, _debugOwner contains the actual component info
  // Structure: { name: "ComponentName", owner: { name: "ParentName", debugLocation: Error }, debugStack: Error }
  let actualComponentName: string | null = null;
  if (fiber._debugOwner && typeof fiber._debugOwner === "object") {
    const debugOwner = fiber._debugOwner as any;
    if (debugOwner.name && typeof debugOwner.name === "string") {
      actualComponentName = debugOwner.name;
    }
  }

  let current: FiberNode | null = fiber;
  const visited = new Set<FiberNode>();
  let iterations = 0;

  while (current && !visited.has(current) && iterations < 10) {
    iterations++;
    visited.add(current);

    // Try to get source from various debug properties
    const sourceData =
      current._debugSource ||
      extractFromDebugStack(current) ||
      extractFromDebugOwner(current);

    if (sourceData?.fileName) {
      const filePath = cleanPath(sourceData.fileName);

      if (!shouldSkipPath(filePath, ["ai-editor-provider"])) {
        // Use the actualComponentName from _debugOwner if available (Server Components)
        // Otherwise walk up to find the nearest user component
        if (actualComponentName) {
          // Server Component - use _debugOwner.name
          const rawDebugStack = current._debugStack
            ? String(current._debugStack.stack || current._debugStack)
            : undefined;

          return {
            filePath,
            lineNumber: sourceData.lineNumber || 1,
            columnNumber: sourceData.columnNumber || 0,
            componentName: actualComponentName,
            debugStack: rawDebugStack,
          };
        } else {
          // Client Component - walk up fiber tree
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
    }

    current = current.return || current._debugOwner || null;
  }

  return null;
}

/**
 * Find the parent component using _debugOwner (the component that rendered this one)
 */
export function findParentComponentFromFiber(
  childFiber: FiberNode,
  childComponentName: string,
): {
  filePath: string;
  lineNumber: number;
  columnNumber: number;
  componentName: string;
  debugStack?: string;
  childKey?: string;
} | null {
  if (!childFiber) return null;

  console.log(`[AI Editor] Looking for parent of ${childComponentName}`);
  console.log(`[AI Editor] Has _debugOwner:`, !!childFiber._debugOwner);

  // Find the child component's fiber to extract its key
  let childComponentFiber: FiberNode | null = null;

  console.log(
    `[AI Editor] Looking for component fiber for: ${childComponentName}`,
  );
  console.log(`[AI Editor] Starting fiber:`, childFiber);

  // Check if _debugOwner points to the component fiber
  if (childFiber._debugOwner && typeof childFiber._debugOwner === "object") {
    const debugOwner = childFiber._debugOwner as any;
    console.log(`[AI Editor] _debugOwner:`, debugOwner);
    console.log(`[AI Editor] _debugOwner.type:`, debugOwner.type);
    console.log(`[AI Editor] _debugOwner.key:`, debugOwner.key);
    // If it's a FiberNode (has type property), that's the component fiber
    if (debugOwner.type && typeof debugOwner.type === "function") {
      const ownerComponentName = getComponentName(debugOwner);
      console.log(
        `[AI Editor] _debugOwner component name: ${ownerComponentName}`,
      );
      if (ownerComponentName === childComponentName) {
        childComponentFiber = debugOwner;
        console.log(`[AI Editor] Found component fiber via _debugOwner`);
      }
    }
  }

  // Otherwise walk up via .return to find component fiber
  if (!childComponentFiber) {
    console.log(`[AI Editor] Walking up via .return to find component fiber`);
    let current: FiberNode | null = childFiber;
    let iterations = 0;
    while (current && iterations < 20) {
      iterations++;
      const componentName = getComponentName(current);
      const hasKey = !!current.key;
      const index = (current as any).index;
      console.log(
        `[AI Editor] Checking fiber: tag=${
          current.tag
        }, componentName=${componentName}, key=${
          current.key
        }, index=${index}, isUserComponent=${isUserComponent(current)}`,
      );

      if (isUserComponent(current)) {
        console.log(
          `[AI Editor] Found user component: ${componentName}, key=${current.key}, index=${index}`,
        );
        if (componentName === childComponentName) {
          childComponentFiber = current;
          console.log(`[AI Editor] Found component fiber via .return walk`);
          break;
        }
      }

      // For Server Components, check if _debugOwner.name matches
      // Server Components don't have a fiber with the component name, but their rendered elements do have _debugOwner
      if (current._debugOwner && typeof current._debugOwner === "object") {
        const debugOwner = current._debugOwner as any;
        if (debugOwner.name === childComponentName && !debugOwner.type) {
          // This is a Server Component's rendered element
          // But we need to make sure this is the ROOT element of the component, not a child element
          // Check if the parent fiber is also part of the same component
          const parent = current.return;
          const parentDebugOwner = parent?._debugOwner as any;
          const isRootElement =
            !parentDebugOwner || parentDebugOwner.name !== childComponentName;

          console.log(
            `[AI Editor] Found fiber with _debugOwner.name=${childComponentName}, isRootElement=${isRootElement}, key=${current.key}, index=${index}`,
          );

          if (isRootElement) {
            // This is the root element of the component - use this fiber's index
            console.log(
              `[AI Editor] Found Server Component root element with index=${index}`,
            );
            childComponentFiber = current;
            break;
          }
        }
      }

      current = current.return;
    }
  }

  // Use key if available, otherwise use index
  let childKey: string | undefined;
  if (childComponentFiber?.key) {
    childKey = String(childComponentFiber.key);
  } else if (
    childComponentFiber &&
    typeof (childComponentFiber as any).index === "number"
  ) {
    // Use index as fallback for Server Components
    childKey = String((childComponentFiber as any).index);
  }

  console.log(`[AI Editor] Child component fiber:`, childComponentFiber);
  console.log(`[AI Editor] Child component key:`, childKey);
  console.log(
    `[AI Editor] Child component index:`,
    (childComponentFiber as any)?.index,
  );

  // Two patterns to handle:
  // 1. Server Component element: fiber._debugOwner = { name: "ChildComponent", owner: { name: "ParentComponent", ... } }
  // 2. Client Component element: fiber._debugOwner = ComponentFiberNode, ComponentFiberNode._debugOwner = { name: "ParentComponent", ... }

  if (childFiber._debugOwner && typeof childFiber._debugOwner === "object") {
    const debugOwner = childFiber._debugOwner as any;

    console.log(`[AI Editor] _debugOwner.name:`, debugOwner.name);
    console.log(`[AI Editor] _debugOwner.type:`, debugOwner.type);
    console.log(`[AI Editor] _debugOwner.owner:`, debugOwner.owner);

    // Pattern 1: Server Component - has owner.name
    if (debugOwner.owner && debugOwner.owner.name) {
      const parentName = debugOwner.owner.name;
      const parentDebugLocation = debugOwner.owner.debugLocation;

      console.log(
        `[AI Editor] Found parent via _debugOwner.owner (Server Component): ${parentName}`,
      );

      if (parentDebugLocation) {
        const stack = String(parentDebugLocation.stack || parentDebugLocation);
        console.log(
          `[AI Editor] Parent debug location stack:`,
          stack.split("\n").slice(0, 3),
        );

        return {
          filePath: "", // Will be resolved on server
          lineNumber: 0,
          columnNumber: 0,
          componentName: parentName,
          debugStack: stack,
          childKey,
        };
      }
    }

    // Pattern 2: Client Component - _debugOwner is a FiberNode, check its _debugOwner
    if (debugOwner.type && typeof debugOwner.type === "function") {
      // This is a FiberNode (Client Component), check its _debugOwner
      const componentFiberOwner = debugOwner._debugOwner;
      console.log(
        `[AI Editor] Checking component fiber's _debugOwner:`,
        componentFiberOwner,
      );

      if (componentFiberOwner && typeof componentFiberOwner === "object") {
        const parentName = componentFiberOwner.name;
        const parentDebugLocation = componentFiberOwner.debugLocation;

        if (parentName && typeof parentName === "string") {
          console.log(
            `[AI Editor] Found parent via _debugOwner._debugOwner (Client Component): ${parentName}`,
          );

          if (parentDebugLocation) {
            const stack = String(
              parentDebugLocation.stack || parentDebugLocation,
            );
            console.log(
              `[AI Editor] Parent debug location stack:`,
              stack.split("\n").slice(0, 3),
            );

            return {
              filePath: "", // Will be resolved on server
              lineNumber: 0,
              columnNumber: 0,
              componentName: parentName,
              debugStack: stack,
              childKey,
            };
          }
        }
      }
    }
  }

  // Fallback: traverse fiber tree via .return
  let current: FiberNode | null = childFiber.return;
  const visited = new Set<FiberNode>();
  let iterations = 0;

  while (current && !visited.has(current) && iterations < 20) {
    iterations++;
    visited.add(current);

    console.log(
      `[AI Editor] Iteration ${iterations}: isUserComponent=${isUserComponent(
        current,
      )}`,
    );

    if (isUserComponent(current)) {
      const componentName = getComponentName(current);
      console.log(
        `[AI Editor] Iteration ${iterations}: Found user component "${componentName}"`,
      );

      // Skip if it's the same component as the child
      if (componentName === childComponentName) {
        console.log(`[AI Editor] Skipping same component: ${componentName}`);
        current = current._debugOwner || null;
        continue;
      }

      // Skip Next.js internal components and AI Editor wrapper
      const shouldSkipComponent =
        componentName.includes("AIEditorProvider") || // Skip the AI Editor wrapper itself
        componentName.startsWith("__next") || // Skip all Next.js internal components like __next_root_layout_boundary__
        componentName.startsWith("_") || // Skip internal components starting with underscore
        [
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
          "RootLayout", // Skip root layout wrapper
          "NotFound",
        ].some((pattern) => componentName.includes(pattern));

      if (shouldSkipComponent) {
        console.log(`[AI Editor] Skipping Next.js internal: ${componentName}`);
        current = current._debugOwner || null;
        continue;
      }

      // Try to get source from various debug properties
      const sourceData =
        current._debugSource ||
        extractFromDebugStack(current) ||
        extractFromDebugOwner(current);

      if (sourceData?.fileName) {
        const filePath = cleanPath(sourceData.fileName);

        if (!shouldSkipPath(filePath, ["ai-editor-provider"])) {
          const rawDebugStack = current._debugStack
            ? String(current._debugStack.stack || current._debugStack)
            : undefined;

          console.log(
            `[AI Editor] Found parent component via _debugOwner: ${componentName} in ${filePath}`,
          );

          return {
            filePath,
            lineNumber: sourceData.lineNumber || 1,
            columnNumber: sourceData.columnNumber || 0,
            componentName,
            debugStack: rawDebugStack,
            childKey,
          };
        }
      }
    }

    // Continue traversing using _debugOwner
    const nextOwner = current._debugOwner;
    console.log(`[AI Editor] Moving to next: _debugOwner=${!!nextOwner}`);
    current = nextOwner || null;
  }

  console.log(
    `[AI Editor] Loop ended after ${iterations} iterations. Reason: current=${!!current}, visited=${
      visited.size
    }`,
  );

  // If no parent found with source info, use child's debugStack to find parent on server
  // For Server Components, the child's debugStack contains the component call stack
  const childDebugStack = childFiber._debugStack
    ? String(childFiber._debugStack.stack || childFiber._debugStack)
    : null;

  if (childDebugStack) {
    // Use the child's debugStack to resolve the real parent on the server
    console.log(
      `[AI Editor] Will resolve parent from child's debugStack on server`,
    );

    return {
      filePath: "", // Will be resolved on server from debugStack
      lineNumber: 0,
      columnNumber: 0,
      componentName: "", // Will be determined on server
      debugStack: childDebugStack, // Use child's debugStack for server-side resolution
      childKey,
    };
  }

  return null;
}

// =============================================================================
// GET SOURCE FROM ELEMENT (Main export)
// =============================================================================

export function getSourceFromElement(element: Element): SourceLocation | null {
  // Walk up DOM to find element with fiber that has source location info
  // This is important: we want the element that corresponds to the line number,
  // not a deeply nested child element
  let current: Element | null = element;
  let elementWithSource: Element | null = null;
  let fiberWithSource: FiberNode | null = null;

  while (current && current !== document.body) {
    const fiber = getFiberFromElement(current);
    if (fiber) {
      // Check if this fiber has source location info
      const hasSourceInfo =
        fiber._debugSource?.fileName ||
        fiber._debugStack ||
        (fiber._debugOwner && typeof fiber._debugOwner === 'object');

      if (hasSourceInfo && !fiberWithSource) {
        // First fiber with source info - this is the element we want
        elementWithSource = current;
        fiberWithSource = fiber;
      }
    }
    current = current.parentElement;
  }

  if (!fiberWithSource || !elementWithSource) return null;

  const source = findSourceFromFiber(fiberWithSource);
  if (!source) return null;

  // Capture element context from the element that has source info,
  // not from the originally clicked element
  const elementContext = captureElementContext(elementWithSource, fiberWithSource);

  // Find parent component from Fiber tree
  const parentComponent = findParentComponentFromFiber(
    fiberWithSource,
    source.componentName,
  );

  return {
    ...source,
    elementContext,
    parentComponent: parentComponent || undefined,
  };
}

// Debug helper
if (typeof window !== "undefined") {
  (window as any).__getSource = getSourceFromElement;
}
