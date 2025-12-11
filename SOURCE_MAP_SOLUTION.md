# Source Map Solution for Next.js AI Editor

## Overview

This implementation uses **source maps** to accurately map React component positions from compiled code back to original source files. This solves the critical issue where `_debugStack` from React Fiber provides line numbers from compiled/transformed code, not the original source.

## The Problem

React Server Components (RSC) don't have `_debugSource` on the client side, only `_debugStack`. However, `_debugStack` contains line numbers from the compiled code, which don't match the original source files. For example:

- Original source: `ProductCard.tsx` has 77 lines, button at line 61
- `_debugStack` reports: line 82 (from compiled/transformed version)
- Difference: 21 lines off!

## The Solution

### 1. Source Map Resolution (`lib/source-map-resolver.ts`)

This utility provides functions to:

- **Parse `_debugStack`**: Extract file path, line, and column from React Fiber's debug stack
- **Resolve original positions**: Use Next.js source maps to map compiled positions back to original source

```typescript
// Parse the debug stack
const compiledPos = parseDebugStack(debugStack);
// -> { filePath: "components/ProductCard.tsx", line: 82, column: 43 }

// Resolve to original position
const originalPos = await resolveOriginalPosition(compiledPos, projectRoot);
// -> { source: "components/ProductCard.tsx", line: 10, column: 6 }
```

### 2. How It Works

1. **Client Side** (`lib/ai-editor-provider.tsx`):
   - Captures the raw `_debugStack` from React Fiber
   - Sends it to the server along with other location data

2. **Server Side** (API routes):
   - Parses the `_debugStack` to extract compiled position
   - Looks for the corresponding JS chunk in `.next/dev/`
   - Extracts the embedded source map (using `eval-source-map` format)
   - Uses the `source-map` library to resolve original position

### 3. Source Map Storage

Next.js development mode uses **`eval-source-map`** devtool, which:
- Embeds source maps directly in JS files as base64-encoded data URLs
- Stores compiled chunks in `.next/dev/server/` and `.next/dev/static/`
- **Each module gets its own source map** embedded in the bundle

**Key Insight**: Server Components are bundled into `page.js`, not separate files. A single `page.js` contains:
- Multiple React components (e.g., ProductCard, Header)
- **Multiple embedded source maps** (one per component/module)
- The resolver must extract ALL source maps and find the correct one

Example from a compiled chunk:
```javascript
// ... ProductCard code ...
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLC...

// ... Header code ...
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLC...
```

## Implementation Details

### Client-Side Changes

**`lib/ai-editor-provider.tsx`**:
- Added `debugStack?: string` to `SourceLocation` interface
- Modified `findSourceFromFiber()` to capture raw `_debugStack`
- Updated API calls to include `debugStack` parameter

### Server-Side Changes

**`app/api/ai-editor/read/route.ts`**:
```typescript
// If debugStack is provided, resolve original position
if (debugStack) {
  const compiledPos = parseDebugStack(debugStack);
  if (compiledPos) {
    const originalPos = await resolveOriginalPosition(compiledPos, projectRoot);
    if (originalPos) {
      filePath = originalPos.source;
      lineNumber = originalPos.line;
    }
  }
}
```

**`app/api/ai-editor/edit/route.ts`**:
- Same resolution logic as read route
- Logs resolved position for debugging

### Source Map Resolver

**`lib/source-map-resolver.ts`**:

Key functions:
- `parseDebugStack()`: Extracts compiled position from stack trace
- `resolveOriginalPosition()`: Maps compiled → original using source maps
- `extractAllSourceMaps()`: Extracts **all** embedded source maps from JS chunks (multiple per file!)
- Iterates through source maps to find the one containing the target file

Search paths for compiled chunks:
```typescript
const possibleChunkPaths = [
  // Direct component file (if separate)
  ".next/dev/server/app/components/ProductCard.js",
  // Page bundles (Server Components usually bundled here)
  ".next/dev/server/app/page.js",  // ← Most RSC code is here!
  ".next/dev/server/app/layout.js",
  // Client chunks
  ".next/dev/static/chunks/app/page.js",
];
```

**Critical Fix**: The resolver now:
1. Checks if the chunk contains the target file path
2. Extracts **all** source maps from the chunk (not just the first one)
3. Iterates through each source map to find one containing the target file
4. Uses `source-map` library to resolve the exact original position

## Benefits

### ✅ Works for Both Component Types
- **Server Components**: Uses source maps to resolve `_debugStack` positions
- **Client Components**: Can still use `_debugSource` when available, falls back to source maps

### ✅ Accurate Line Numbers
- Always points to the correct line in the original source file
- No more mismatches between reported and actual positions

### ✅ Automatic
- No manual wrapping required
- No build plugins or Babel needed
- Works with Next.js's built-in webpack configuration

## Testing

To test the implementation:

1. Start the dev server:
```bash
pnpm dev
```

2. Open the browser and press `Cmd+Shift+E` to enable the AI editor

3. Hover over elements in both Server Components and Client Components

4. Check the browser console and server logs for source map resolution:
```
🗺️  Resolved source position: components/ProductCard.tsx:10 (from compiled: components/ProductCard.tsx:82)
```

## Debugging

Enable verbose logging:
```typescript
// In source-map-resolver.ts
console.log('Compiled position:', compiledPos);
console.log('Original position:', originalPos);
console.log('Source map:', sourceMap);
```

Check generated chunks:
```bash
# List server chunks
ls -la .next/dev/server/app/

# Check for source maps in a chunk
grep "sourceMappingURL" .next/dev/server/app/page.js
```

## Limitations & Future Work

1. **Performance**: Source map resolution happens on every request
   - Could cache source maps in memory
   - Could pre-compute position mappings

2. **Source Map Format**: Currently only supports embedded `eval-source-map`
   - Could add support for external `.map` files
   - Could handle different webpack devtool options

3. **Error Handling**: Basic error handling
   - Could provide better diagnostics when source maps are missing
   - Could fall back to heuristics if source maps fail

## React DevTools Comparison

React DevTools uses a similar approach:
- Accesses webpack's internal module cache
- Uses browser APIs to fetch source maps
- Maps positions client-side using SourceMap API

Our approach:
- Reads source maps from the filesystem server-side
- More reliable for automated editing
- Works consistently across different environments

## Related Files

- `lib/source-map-resolver.ts` - Core source map resolution logic
- `lib/ai-editor-provider.tsx` - Client-side capture of debug info
- `app/api/ai-editor/read/route.ts` - Server-side position resolution (preview)
- `app/api/ai-editor/edit/route.ts` - Server-side position resolution (editing)
- `next.config.js` - Webpack devtool configuration

## References

- [webpack devtool options](https://webpack.js.org/configuration/devtool/)
- [source-map library](https://github.com/mozilla/source-map)
- [React Fiber debug properties](https://github.com/facebook/react/blob/main/packages/react-reconciler/src/ReactFiber.js)
