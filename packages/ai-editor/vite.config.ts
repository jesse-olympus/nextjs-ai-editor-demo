import { defineConfig, Plugin } from "vite";
import path from "path";

// Plugin to preserve "use client" directive for Next.js
function preserveUseClient(): Plugin {
  return {
    name: "preserve-use-client",
    generateBundle(_, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type === "chunk") {
          // Check if this chunk contains client code (React hooks, createContext, etc.)
          const hasClientCode =
            fileName.includes("client") ||
            fileName.includes("AIEditorProvider") ||
            (chunk.code && (
              chunk.code.includes("createContext") ||
              chunk.code.includes("useState") ||
              chunk.code.includes("useEffect")
            ));

          if (hasClientCode) {
            // Add "use client" directive at the top
            chunk.code = `"use client";\n${chunk.code}`;
          }
        }
      }
    },
  };
}

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: path.resolve(__dirname, "src/index.ts"),
        client: path.resolve(__dirname, "src/client/index.ts"),
        server: path.resolve(__dirname, "src/server/index.ts"),
      },
      name: "NextjsAIEditor",
      formats: ["es", "cjs"],
    },
    rollupOptions: {
      external: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "next",
        "next/server",
        "fs",
        "fs/promises",
        "path",
        "crypto",
        "url",
        /^@babel\//,
        /^@langchain\//,
        /^@jridgewell\//,
        "react-syntax-highlighter",
        /^react-syntax-highlighter\//,
      ],
      output: {
        globals: {
          react: "React",
          "react-dom": "ReactDOM",
          next: "Next",
        },
      },
      plugins: [preserveUseClient()],
    },
    sourcemap: true,
    minify: false, // Keep readable for debugging
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
