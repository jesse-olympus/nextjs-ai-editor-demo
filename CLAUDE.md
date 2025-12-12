# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a Next.js application that enables AI-powered editing of React components through natural language instructions. Users can click on any component in the browser to edit it with AI, which then modifies the actual source code files.

## Development Commands

```bash
# Install dependencies
pnpm install

# Run development server (required for AI editor to work)
pnpm dev

# Build for production
pnpm build

# Start production server
pnpm start

# Run linter
pnpm lint
```

## Environment Setup

Required environment variable in `.env.local`:
```
ANTHROPIC_API_KEY=sk-ant-api03-your-key-here
```

## Architecture Overview

### Core Source Location System

The application uses a sophisticated **React Fiber + Source Maps** approach to track component positions:

1. **Client-Side Tracking** (`lib/ai-editor-provider.tsx`):
   - Extracts `_debugStack` from React Fiber on component hover/click
   - Works for both Server Components and Client Components
   - Captures element context (tag name, text content, className, props) for precise matching
   - `_debugStack` contains compiled line numbers, not original source

2. **Source Map Resolution** (`lib/source-map-resolver.ts`):
   - Parses `_debugStack` to extract compiled file position
   - Reads source maps from `.next/dev/` directory (Next.js turbopack generates `.map` files)
   - Maps compiled line numbers to original source line numbers
   - Handles sectioned source maps used by turbopack
   - Critical for Server Components which lack `_debugSource` on client side

3. **API Routes**:
   - `app/api/ai-editor/resolve/route.ts` - Resolves compiled positions to original source
   - `app/api/ai-editor/read/route.ts` - Reads file content at resolved position
   - `app/api/ai-editor/edit/route.ts` - Generates AI edits and applies changes
   - `app/api/ai-editor/absolute-path/route.ts` - Resolves absolute paths for IDE integration

### AI Code Editing Pipeline

1. **Element Selection**: User clicks element, client captures Fiber data + element context
2. **Source Resolution**: API resolves compiled position → original source via source maps
3. **AST Parsing**: Uses Babel to parse file and locate target element by:
   - Component name
   - Line number hint
   - Element context (tag, className, textContent, nth-of-type)
   - Also determines component boundaries for full context
4. **AI Generation**: Claude Sonnet 4.5 generates the edited code
   - **Full Component Context**: LLM receives both the target element AND the entire component
   - Can make surgical edits to just the target element
   - Can make broader changes (e.g., parent flex layout, wrapper divs) when needed
   - Includes edit history from current session for context
   - LLM sees previous changes to build upon them
   - Uses `// FULL_COMPONENT` marker when returning modified component instead of just target
5. **Validation**: Parses generated code to ensure it's valid JSX
6. **Application**: Replaces either target element lines OR full component lines based on AI response
7. **Session Management**:
   - Edit added to history
   - User can continue editing same component or finish
   - "Finish & Reload" reloads browser to show all changes

### Element Matching Strategy

The editor uses a scoring system to find the exact element to edit:
- Tag name match: +50 points (required)
- className match: +20 points
- Text content match: +30 points
- Props match: +5-15 points per prop
- `nthOfType`: Used to select specific instance when multiple elements match

## Important Implementation Details

### Source Map Resolution

- Next.js turbopack generates separate `.map` files (not embedded in JS)
- Source maps use "sectioned" format with multiple sections per file
- Must adjust line/column relative to section offset when resolving
- Server Components are bundled into `page.js`, not separate files
- See `SOURCE_MAP_SOLUTION.md` for complete technical details

### Babel AST Parsing

- Parses files with TypeScript + JSX plugins
- Finds component boundaries first (function/class declarations)
- Searches for JSX elements within component bounds
- Uses element context to score matches and find precise target
- Returns both target element bounds AND component bounds
- Preserves indentation when applying edits

### Full Component Context

The AI editor provides full component awareness with precise targeting:
- **Target Element**: The specific JSX element the user clicked (e.g., a button)
- **Full Component**: The entire component function/declaration containing the element
- **Line Annotations**: Target element lines are annotated with comments like `// ← CLICKED ELEMENT STARTS` in the code shown to AI
- **Smart Editing**: AI can choose to modify just the target OR the broader component
- **Use Cases**:
  - Changing button color → modifies just the button
  - "Make this flex row" → modifies parent container's flex direction
  - "Add padding around this" → may add wrapper div in component
  - "Center this vertically" → may modify parent's align-items
- **Implementation**: AI returns `// FULL_COMPONENT` marker when broader changes needed

### AI Editor UI

- Keyboard shortcut: `Ctrl+Shift+E` (or `Cmd+Shift+E` on Mac) to toggle
- Hover shows component name and source location tooltip
- Click opens edit modal with code preview
  - **Source Preview**: Shows full component with line numbers
  - Clicked element lines are highlighted with colored background
  - Helps verify correct element was identified before editing
- `Ctrl+Enter` (or `Cmd+Enter`) to apply changes
- **Multi-edit sessions**: Make multiple sequential edits to the same component
  - Edit history is tracked per component session
  - Previous edits are passed to LLM for context on subsequent changes
  - "Apply Changes" button applies edit without reloading (enables continuation)
  - "Finish & Reload" button appears after first edit to reload and see all changes
  - History cleared when selecting a different component
- Cursor integration: Links open in `cursor://file/` protocol

### Security Constraints

- Only works in `NODE_ENV=development`
- All file operations restricted to project root
- No writes outside project directory

## File Organization

```
app/
├── api/ai-editor/         # AI editor API endpoints
│   ├── edit/route.ts      # Main editing endpoint (Babel AST + AI generation)
│   ├── read/route.ts      # Read file content at position
│   ├── resolve/route.ts   # Resolve source map positions
│   └── absolute-path/route.ts
├── layout.tsx             # Root layout with AIEditorProvider
└── page.tsx               # Demo page

lib/
├── ai-editor-provider.tsx # Client-side editor UI and Fiber extraction
└── source-map-resolver.ts # Source map parsing and position resolution

components/
├── Header.tsx
└── ProductCard.tsx        # Demo components
```

## Working with Source Maps

When debugging source position issues:

1. Check compiled file exists in `.next/dev/`
2. Verify corresponding `.map` file exists
3. Examine `_debugStack` format in browser console
4. Use logging in `source-map-resolver.ts` to trace resolution
5. Verify section offsets in source map are being handled correctly

Example debugging:
```javascript
// In browser console
__getSource(document.querySelector('button'))
```

## AI Model Configuration

Uses Claude Sonnet 4.5 (`claude-sonnet-4-5-20250929`) with:
- Temperature: 0 (deterministic output)
- Max tokens: 4096
- Strict prompting to output only code, no markdown fences

## Known Patterns

- React Server Components: No `_debugSource` on client, only `_debugStack` with compiled positions
- Client Components: May have `_debugSource` but source maps work universally
- Element context is essential for precise targeting in components with multiple similar elements
- Next.js internal components (LayoutRouter, ErrorBoundary, etc.) are filtered out during Fiber traversal
