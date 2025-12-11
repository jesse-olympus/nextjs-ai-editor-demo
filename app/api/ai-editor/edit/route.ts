// =============================================================================
// FILE: app/api/ai-editor/edit/route.ts
// Robust AI code editor using Babel AST parsing
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import * as parser from "@babel/parser";
import traverse from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import generate from "@babel/generator";
import * as t from "@babel/types";
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

// =============================================================================
// TYPES
// =============================================================================

interface ElementContext {
  tagName: string;
  textContent?: string;
  className?: string;
  key?: string;
  nthOfType?: number;
  props?: Record<string, unknown>;
}

interface EditHistoryItem {
  suggestion: string;
  success: boolean;
}

interface EditRequest {
  filePath: string;
  lineNumber: number;
  componentName: string;
  suggestion: string;
  elementContext?: ElementContext;
  debugStack?: string;
  editHistory?: EditHistoryItem[];
}

interface ElementMatch {
  node: t.JSXElement | t.JSXFragment;
  startLine: number;
  endLine: number;
  score: number;
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { success: false, error: "Development mode only" },
      { status: 403 },
    );
  }

  try {
    const body: EditRequest = await req.json();
    const {
      filePath,
      lineNumber,
      componentName,
      suggestion,
      elementContext,
      editHistory,
    } = body;

    const projectRoot = process.cwd();
    const normalizedPath = normalizePath(filePath);
    const absolutePath = await resolveFilePath(projectRoot, normalizedPath);

    if (!absolutePath) {
      return NextResponse.json(
        { success: false, error: `File not found: ${normalizedPath}` },
        { status: 404 },
      );
    }

    const fileContent = await fs.readFile(absolutePath, "utf-8");

    // Parse the file with Babel
    const ast = parseFile(fileContent);
    if (!ast) {
      return NextResponse.json(
        { success: false, error: "Failed to parse file" },
        { status: 400 },
      );
    }

    // Find the target element
    const target = findTargetElement(ast, fileContent, {
      componentName,
      lineNumber,
      elementContext,
    });

    if (!target) {
      return NextResponse.json(
        { success: false, error: "Could not locate target element" },
        { status: 400 },
      );
    }

    console.log(
      `📍 Found element <${elementContext?.tagName || "component"}> at lines ${
        target.startLine
      }-${target.endLine}`,
    );

    // Extract the code to modify
    const lines = fileContent.split("\n");
    const targetCode = lines
      .slice(target.startLine - 1, target.endLine)
      .join("\n");
    const baseIndentation =
      lines[target.startLine - 1].match(/^(\s*)/)?.[1] || "";

    // Generate the edit with AI
    const newCode = await generateEdit({
      fileContent,
      targetCode,
      suggestion,
      elementContext,
      baseIndentation,
      targetLine: target.startLine,
      targetEndLine: target.endLine,
      editHistory: editHistory || [],
    });

    if (!newCode) {
      return NextResponse.json({
        success: false,
        error: "AI failed to generate valid edit",
      });
    }

    // Validate the generated code parses correctly
    if (!validateGeneratedCode(newCode, targetCode)) {
      console.error("Generated code failed validation");
      return NextResponse.json({
        success: false,
        error: "Generated code is invalid",
      });
    }

    // Apply the edit
    const newLines = [...lines];
    newLines.splice(
      target.startLine - 1,
      target.endLine - target.startLine + 1,
      ...newCode.split("\n"),
    );

    await fs.writeFile(absolutePath, newLines.join("\n"), "utf-8");

    console.log(`✅ Updated ${normalizedPath}`);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("AI Editor error:", error);
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 },
    );
  }
}

// =============================================================================
// BABEL AST PARSING
// =============================================================================

function parseFile(content: string) {
  try {
    return parser.parse(content, {
      sourceType: "module",
      plugins: [
        "jsx",
        "typescript",
        "decorators-legacy",
        "classProperties",
        "optionalChaining",
        "nullishCoalescingOperator",
      ],
    });
  } catch (e) {
    console.error("Parse error:", e);
    return null;
  }
}

function findTargetElement(
  ast: t.File,
  fileContent: string,
  options: {
    componentName: string;
    lineNumber: number;
    elementContext?: ElementContext;
  },
): { startLine: number; endLine: number } | null {
  const { componentName, lineNumber, elementContext } = options;
  const matches: ElementMatch[] = [];

  // First, find the component function/class
  let componentNode: t.Node | null = null;
  let componentStart = 0;
  let componentEnd = Infinity;

  traverse(ast, {
    FunctionDeclaration(path: NodePath<t.FunctionDeclaration>) {
      if (path.node.id?.name === componentName) {
        componentNode = path.node;
        componentStart = path.node.loc?.start.line || 0;
        componentEnd = path.node.loc?.end.line || Infinity;
      }
    },
    VariableDeclarator(path: NodePath<t.VariableDeclarator>) {
      if (t.isIdentifier(path.node.id) && path.node.id.name === componentName) {
        componentNode = path.node;
        const parent = path.parentPath.parent;
        componentStart = parent?.loc?.start.line || 0;
        componentEnd = parent?.loc?.end.line || Infinity;
      }
    },
    ExportDefaultDeclaration(path: NodePath<t.ExportDefaultDeclaration>) {
      if (t.isFunctionDeclaration(path.node.declaration)) {
        const funcName = path.node.declaration.id?.name;
        if (funcName === componentName || !funcName) {
          componentNode = path.node;
          componentStart = path.node.loc?.start.line || 0;
          componentEnd = path.node.loc?.end.line || Infinity;
        }
      }
    },
  });

  // Find JSX elements within the component
  traverse(ast, {
    JSXElement(path: NodePath<t.JSXElement>) {
      const loc = path.node.loc;
      if (!loc) return;

      const startLine = loc.start.line;
      const endLine = loc.end.line;

      // Must be within component bounds
      if (startLine < componentStart || endLine > componentEnd) return;

      // If we have element context, match against it
      if (elementContext) {
        const score = scoreElementMatch(path.node, elementContext, fileContent);
        if (score > 0) {
          matches.push({ node: path.node, startLine, endLine, score });
        }
      } else if (Math.abs(startLine - lineNumber) <= 5) {
        // Fallback: find element near the hint line
        matches.push({
          node: path.node,
          startLine,
          endLine,
          score: 100 - Math.abs(startLine - lineNumber),
        });
      }
    },
  });

  if (matches.length === 0) {
    // Fallback: return component bounds
    if (componentNode && componentStart > 0) {
      return { startLine: componentStart, endLine: componentEnd };
    }
    return null;
  }

  // Handle nthOfType
  if (elementContext?.nthOfType && elementContext.tagName) {
    const sameTagMatches = matches.filter((m) => {
      if (!t.isJSXElement(m.node)) return false;
      const opening = m.node.openingElement;
      if (t.isJSXIdentifier(opening.name)) {
        return opening.name.name === elementContext.tagName;
      }
      return false;
    });

    if (sameTagMatches.length >= elementContext.nthOfType) {
      const target = sameTagMatches[elementContext.nthOfType - 1];
      return { startLine: target.startLine, endLine: target.endLine };
    }
  }

  // Return highest scoring match
  matches.sort((a, b) => b.score - a.score);
  const best = matches[0];
  return { startLine: best.startLine, endLine: best.endLine };
}

function scoreElementMatch(
  node: t.JSXElement,
  context: ElementContext,
  fileContent: string,
): number {
  let score = 0;
  const opening = node.openingElement;

  // Check tag name
  if (t.isJSXIdentifier(opening.name)) {
    if (opening.name.name === context.tagName) {
      score += 50;
    } else {
      return 0; // Tag must match
    }
  } else if (t.isJSXMemberExpression(opening.name)) {
    // Handle things like Motion.div
    const fullName = getJSXMemberName(opening.name);
    if (
      fullName === context.tagName ||
      fullName.endsWith(`.${context.tagName}`)
    ) {
      score += 50;
    } else {
      return 0;
    }
  }

  // Check className
  if (context.className) {
    const classAttr = opening.attributes.find(
      (attr: t.JSXAttribute | t.JSXSpreadAttribute) =>
        t.isJSXAttribute(attr) &&
        t.isJSXIdentifier(attr.name) &&
        attr.name.name === "className",
    );
    if (classAttr && t.isJSXAttribute(classAttr)) {
      const classValue = getAttributeValue(classAttr);
      if (
        classValue &&
        context.className.split(/\s+/).some((c) => classValue.includes(c))
      ) {
        score += 20;
      }
    }
  }

  // Check text content
  if (context.textContent && node.loc) {
    const elementCode = fileContent
      .split("\n")
      .slice(node.loc.start.line - 1, node.loc.end.line)
      .join("\n");
    const normalizedContent = context.textContent.toLowerCase().trim();
    const normalizedElement = elementCode.toLowerCase();
    if (normalizedElement.includes(normalizedContent)) {
      score += 30;
    }
  }

  // Check props
  if (context.props) {
    for (const [key, value] of Object.entries(context.props)) {
      if (key.startsWith("_")) continue;
      const attr = opening.attributes.find(
        (a: t.JSXAttribute | t.JSXSpreadAttribute) =>
          t.isJSXAttribute(a) &&
          t.isJSXIdentifier(a.name) &&
          a.name.name === key,
      );
      if (attr) {
        score += 5;
        if (typeof value === "string" && t.isJSXAttribute(attr)) {
          const attrValue = getAttributeValue(attr);
          if (attrValue === value) score += 10;
        }
      }
    }
  }

  return score;
}

function getJSXMemberName(node: t.JSXMemberExpression): string {
  if (t.isJSXIdentifier(node.object)) {
    return `${node.object.name}.${node.property.name}`;
  }
  if (t.isJSXMemberExpression(node.object)) {
    return `${getJSXMemberName(node.object)}.${node.property.name}`;
  }
  return node.property.name;
}

function getAttributeValue(attr: t.JSXAttribute): string | null {
  if (!attr.value) return null;
  if (t.isStringLiteral(attr.value)) return attr.value.value;
  if (
    t.isJSXExpressionContainer(attr.value) &&
    t.isStringLiteral(attr.value.expression)
  ) {
    return attr.value.expression.value;
  }
  return null;
}

// =============================================================================
// AI EDIT GENERATION
// =============================================================================

async function generateEdit(options: {
  fileContent: string;
  targetCode: string;
  suggestion: string;
  elementContext?: ElementContext;
  baseIndentation: string;
  targetLine: number;
  targetEndLine: number;
  editHistory: EditHistoryItem[];
}): Promise<string | null> {
  const {
    fileContent,
    targetCode,
    suggestion,
    elementContext,
    baseIndentation,
    targetLine,
    targetEndLine,
    editHistory,
  } = options;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set");

  const model = new ChatAnthropic({
    apiKey,
    modelName: "claude-sonnet-4-5-20250929",
    maxTokens: 4096,
    temperature: 0,
  });

  const systemPrompt = `You are a precise code editor. You modify React/JSX code exactly as requested.

RULES:
1. Output ONLY the modified code - no explanations, no markdown fences, no commentary
2. Preserve exact indentation (base: "${baseIndentation}")
3. Keep the same code structure - same opening/closing tags and braces
4. Make minimal changes to accomplish the request
5. Output must be valid JSX that can replace the original directly
6. Never duplicate attributes (especially style, className)
7. Preserve all existing functionality unless explicitly asked to change it`;

  let userPrompt = "";

  // If there's edit history, provide context about previous changes
  if (editHistory.length > 0) {
    userPrompt += "Previous edits made to this element:\n";
    editHistory.forEach((item, idx) => {
      userPrompt += `${idx + 1}. ${item.suggestion} ${item.success ? "(✓ applied)" : "(✗ failed)"}\n`;
    });
    userPrompt += "\n";
  }

  userPrompt += `Modify this code:

\`\`\`jsx
${targetCode}
\`\`\`

${
  elementContext
    ? `Target: <${elementContext.tagName}>${
        elementContext.textContent
          ? ` containing "${elementContext.textContent}"`
          : ""
      }`
    : ""
}

${editHistory.length > 0 ? "New request" : "Request"}: ${suggestion}

${editHistory.length > 0 ? "Build upon the previous changes and apply this new modification." : ""}

Output the modified code only:`;

  try {
    const response = await model.invoke([
      new SystemMessage(systemPrompt),
      new HumanMessage(userPrompt),
    ]);

    let code =
      typeof response.content === "string"
        ? response.content
        : String(response.content);

    // Clean up AI response
    code = cleanGeneratedCode(code, baseIndentation);

    return code || null;
  } catch (e) {
    console.error("AI generation error:", e);
    return null;
  }
}

function cleanGeneratedCode(code: string, baseIndentation: string): string {
  // Remove markdown fences
  code = code
    .replace(/^```[\w]*\n?/gm, "")
    .replace(/\n?```$/gm, "")
    .trim();

  // Remove common AI prefixes
  code = code
    .replace(/^(Here'?s?|Here is|Modified|Output|Result)[:\s]*/i, "")
    .replace(/\s*(Done|Complete|That'?s? it)\.?$/i, "")
    .trim();

  if (!code) return "";

  // Fix indentation
  const lines = code.split("\n");
  const firstLineIndent = lines[0]?.match(/^(\s*)/)?.[1] || "";
  const indentDiff = baseIndentation.length - firstLineIndent.length;

  if (indentDiff !== 0) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim()) {
        const currentIndent = lines[i].match(/^(\s*)/)?.[1] || "";
        const newIndentLength = Math.max(0, currentIndent.length + indentDiff);
        lines[i] = " ".repeat(newIndentLength) + lines[i].trimStart();
      }
    }
  }

  return lines.join("\n");
}

function validateGeneratedCode(newCode: string, originalCode: string): boolean {
  // Try to parse the new code as JSX
  try {
    // Wrap in a function to make it valid
    const wrapped = `function _() { return (${newCode}); }`;
    parser.parse(wrapped, {
      sourceType: "module",
      plugins: ["jsx", "typescript"],
    });
  } catch (e) {
    console.error("Generated code parse error:", e);
    return false;
  }

  // Check brace/tag balance
  const origBraces = (originalCode.match(/[{}]/g) || []).length;
  const newBraces = (newCode.match(/[{}]/g) || []).length;
  const origTags = (originalCode.match(/[<>]/g) || []).length;
  const newTags = (newCode.match(/[<>]/g) || []).length;

  // Allow some variance but flag major differences
  if (
    Math.abs(origBraces - newBraces) > 4 ||
    Math.abs(origTags - newTags) > 4
  ) {
    console.warn(
      `Structure changed significantly: braces ${origBraces}->${newBraces}, tags ${origTags}->${newTags}`,
    );
  }

  return true;
}

// =============================================================================
// UTILITIES
// =============================================================================

function normalizePath(filePath: string): string {
  return filePath
    .replace(/^webpack-internal:\/\/\/\([^)]+\)\/\.?/, "")
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^\.\//, "")
    .replace(/\?.*$/, "");
}

async function resolveFilePath(
  projectRoot: string,
  normalizedPath: string,
): Promise<string | null> {
  const candidates = [
    path.resolve(projectRoot, normalizedPath),
    path.resolve(projectRoot, "src", normalizedPath),
    path.resolve(projectRoot, "app", normalizedPath),
  ];

  for (const candidate of candidates) {
    if (!candidate.startsWith(projectRoot)) continue;
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }

  return null;
}
