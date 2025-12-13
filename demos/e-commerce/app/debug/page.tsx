"use client";

import { useEffect, useRef } from "react";
import InfoBox from "../../components/InfoBox";

export default function DebugPage() {
  const infoBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Add a global debug function
    (window as any).debugFiber = () => {
      const element = infoBoxRef.current?.querySelector("h2");
      if (!element) {
        console.log("Element not found");
        return;
      }

      // Get fiber
      const fiberKey = Object.keys(element).find((key) =>
        key.startsWith("__reactFiber$")
      );
      if (!fiberKey) {
        console.log("No fiber found");
        return;
      }

      const fiber = (element as any)[fiberKey];
      console.log("===== FIBER DEBUG =====");
      console.log("Starting fiber:", fiber);
      console.log("Type:", fiber.type);
      console.log("Tag:", fiber.tag);
      console.log("Has _debugOwner:", !!fiber._debugOwner);
      console.log("Has .return:", !!fiber.return);
      console.log("Has _debugSource:", !!fiber._debugSource);
      console.log("Has _debugStack:", !!fiber._debugStack);

      if (fiber._debugSource) {
        console.log("_debugSource:", fiber._debugSource);
      }

      // Traverse up the fiber tree
      console.log("\n===== FIBER TREE (via .return) =====");
      let current = fiber;
      let depth = 0;
      const maxDepth = 15;

      while (current && depth < maxDepth) {
        const indent = "  ".repeat(depth);
        const typeName =
          typeof current.type === "string"
            ? current.type
            : current.type?.name ||
              current.type?.displayName ||
              "Unknown";

        console.log(
          `${indent}[${depth}] tag=${current.tag} type="${typeName}" ` +
            `_debugOwner=${!!current._debugOwner} ` +
            `_debugSource=${!!current._debugSource}`
        );

        if (current._debugSource) {
          console.log(`${indent}    → ${current._debugSource.fileName}:${current._debugSource.lineNumber}`);
        }

        if (current._debugStack) {
          const stack = String(current._debugStack.stack || current._debugStack);
          const lines = stack.split("\n").slice(0, 5);
          console.log(`${indent}    _debugStack (first 5 lines):`);
          lines.forEach((line) => console.log(`${indent}      ${line}`));
        }

        current = current.return;
        depth++;
      }

      // Traverse via _debugOwner
      console.log("\n===== OWNER CHAIN (via _debugOwner) =====");
      current = fiber._debugOwner;
      depth = 0;

      while (current && depth < maxDepth) {
        const indent = "  ".repeat(depth);
        const typeName =
          typeof current.type === "string"
            ? current.type
            : current.type?.name ||
              current.type?.displayName ||
              "Unknown";

        console.log(
          `${indent}[${depth}] tag=${current.tag} type="${typeName}" ` +
            `hasReturn=${!!current.return} ` +
            `has_debugOwner=${!!current._debugOwner}`
        );

        if (current._debugSource) {
          console.log(`${indent}    → ${current._debugSource.fileName}:${current._debugSource.lineNumber}`);
        }

        current = current._debugOwner;
        depth++;
      }

      console.log("\n===== END DEBUG =====");
    };

    console.log("Debug function ready! Run: window.debugFiber()");
  }, []);

  return (
    <div style={{ padding: 40 }}>
      <h1>Fiber Debug Page</h1>
      <p>
        Open the console and run: <code>window.debugFiber()</code>
      </p>

      <div ref={infoBoxRef}>
        <InfoBox />
      </div>
    </div>
  );
}
