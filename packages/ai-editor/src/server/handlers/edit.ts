// =============================================================================
// FILE: app/api/ai-editor/edit/route.ts
// Robust AI code editor using Babel AST parsing
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import * as parser from "@babel/parser";
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  validateDevMode,
  normalizePath,
  resolveFilePath,
} from "../utils/file-system";
import {
  parseFile,
  findTargetElement,
} from "../utils/ast";
import type { ElementContext } from "../../shared/types";

// =============================================================================
// TYPES
// =============================================================================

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
  parentInstance?: {
    filePath: string;
    content: string;
    lineStart: number;
    lineEnd: number;
    usageLineStart: number;
    usageLineEnd: number;
    componentName: string;
  };
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

export async function handleEdit(req: NextRequest): Promise<NextResponse> {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  try {
    const body: EditRequest = await req.json();
    const {
      filePath,
      lineNumber,
      componentName,
      suggestion,
      elementContext,
      editHistory,
      parentInstance,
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

    console.log(`[/edit] componentName="${componentName}", filePath="${filePath}"`);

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
      }-${target.endLine} (component: ${target.componentStart}-${target.componentEnd})`,
    );
    console.log(
      `   Element context: tagName=${elementContext?.tagName}, nthOfType=${elementContext?.nthOfType}, textContent="${elementContext?.textContent}"`,
    );

    // Extract the code to modify
    const lines = fileContent.split("\n");

    // Log the actual found element code for debugging
    const foundElementCode = lines
      .slice(target.startLine - 1, Math.min(target.startLine + 2, target.endLine))
      .join("\n");
    console.log(`   Found element preview:\n${foundElementCode}`);
    const targetCode = lines
      .slice(target.startLine - 1, target.endLine)
      .join("\n");
    const baseIndentation =
      lines[target.startLine - 1].match(/^(\s*)/)?.[1] || "";

    // Extract the full component code with line markers for the clicked element
    // Handle invalid component bounds
    if (target.componentStart <= 0 || target.componentEnd === Infinity) {
      console.error("❌ Invalid component bounds detected");
      return NextResponse.json({
        success: false,
        error: `Could not determine component bounds. Component: ${target.componentStart}-${target.componentEnd}`,
      });
    }

    const componentLines = lines.slice(
      target.componentStart - 1,
      target.componentEnd,
    );

    // Add line number annotations to help AI identify target
    const annotatedLines = componentLines.map((line, idx) => {
      const lineNum = target.componentStart + idx;
      const isTargetStart = lineNum === target.startLine;
      const isTargetEnd = lineNum === target.endLine;
      const isWithinTarget = lineNum >= target.startLine && lineNum <= target.endLine;

      let annotation = "";
      if (isTargetStart && isTargetEnd) {
        annotation = " // ← CLICKED ELEMENT (single line)";
      } else if (isTargetStart) {
        annotation = " // ← CLICKED ELEMENT STARTS";
      } else if (isTargetEnd) {
        annotation = " // ← CLICKED ELEMENT ENDS";
      } else if (isWithinTarget) {
        annotation = " // ← (clicked element)";
      }

      return line + annotation;
    });

    const fullComponentCode = annotatedLines.join("\n");

    // Generate the edit with AI
    const newCode = await generateEdit({
      targetCode,
      fullComponentCode,
      suggestion,
      elementContext,
      baseIndentation,
      targetLine: target.startLine,
      targetEndLine: target.endLine,
      componentStart: target.componentStart,
      componentEnd: target.componentEnd,
      editHistory: editHistory || [],
      parentInstance,
    });

    if (!newCode) {
      return NextResponse.json({
        success: false,
        error: "AI failed to generate valid edit",
      });
    }

    // Check if AI decided to edit parent instance instead
    console.log("Raw AI response length:", newCode.length);
    const parentInstanceMatch = newCode.match(/\/\/ EDIT_PARENT_INSTANCE\s*\n([\s\S]+)/);

    if (parentInstanceMatch && parentInstance) {
      console.log("Found // EDIT_PARENT_INSTANCE marker, editing parent file instead");
      const parentCode = parentInstanceMatch[1].trim();

      // Resolve parent file path
      const parentNormalizedPath = normalizePath(parentInstance.filePath);
      const parentAbsolutePath = await resolveFilePath(projectRoot, parentNormalizedPath);

      if (!parentAbsolutePath) {
        return NextResponse.json({
          success: false,
          error: `Parent file not found: ${parentNormalizedPath}`,
        });
      }

      const parentFileContent = await fs.readFile(parentAbsolutePath, "utf-8");
      const parentLines = parentFileContent.split("\n");

      // Replace the parent component
      const newParentLines = [...parentLines];
      newParentLines.splice(
        parentInstance.lineStart - 1,
        parentInstance.lineEnd - parentInstance.lineStart + 1,
        ...parentCode.split("\n"),
      );

      await fs.writeFile(parentAbsolutePath, newParentLines.join("\n"), "utf-8");

      console.log(`✅ Updated parent file ${parentNormalizedPath}`);
      return NextResponse.json({
        success: true,
        fileSnapshot: parentFileContent,
        generatedCode: parentCode,
        modifiedLines: {
          start: parentInstance.lineStart,
          end: parentInstance.lineEnd,
        },
        editedFile: parentInstance.filePath, // Indicate which file was edited
      });
    }

    // Check if AI returned full component or just target element
    console.log("Looking for // FULL_COMPONENT marker...");
    const fullComponentMatch = newCode.match(/\/\/ FULL_COMPONENT\s*\n([\s\S]+)/);
    let codeToApply = newCode;
    let startLineToReplace = target.startLine;
    let endLineToReplace = target.endLine;

    // Safety check: detect if AI returned full component without marker
    const isFullComponentDeclaration = /^(export\s+)?(default\s+)?function\s+\w+/.test(newCode.trim()) ||
                                       /^(export\s+)?const\s+\w+\s*=/.test(newCode.trim());

    if (fullComponentMatch) {
      console.log("Found // FULL_COMPONENT marker, extracting full component code");
      // Extract just the full component code after the marker
      codeToApply = fullComponentMatch[1].trim();
      startLineToReplace = target.componentStart;
      endLineToReplace = target.componentEnd;
      console.log(
        `🔄 AI returned full component modification (lines ${startLineToReplace}-${endLineToReplace})`,
      );
    } else if (isFullComponentDeclaration && target.startLine !== target.componentStart) {
      // AI returned full component but forgot the marker!
      console.log("⚠️  AI returned full component without marker - auto-detecting and fixing");
      codeToApply = newCode;
      startLineToReplace = target.componentStart;
      endLineToReplace = target.componentEnd;
      console.log(
        `🔄 AI returned full component modification (lines ${startLineToReplace}-${endLineToReplace})`,
      );
    } else {
      console.log("No marker found, treating as target element modification");
      console.log(
        `🔄 AI returned target element modification (lines ${startLineToReplace}-${endLineToReplace})`,
      );
    }

    console.log("Code to apply (first 200 chars):", codeToApply.substring(0, 200));

    // Validate the generated code parses correctly
    if (!validateGeneratedCode(codeToApply, targetCode, fileContent)) {
      console.error("❌ Generated code failed validation");
      return NextResponse.json({
        success: false,
        error: "Generated code is invalid - check server logs for details",
      });
    }

    // Apply the edit
    const newLines = [...lines];
    newLines.splice(
      startLineToReplace - 1,
      endLineToReplace - startLineToReplace + 1,
      ...codeToApply.split("\n"),
    );

    await fs.writeFile(absolutePath, newLines.join("\n"), "utf-8");

    console.log(`✅ Updated ${normalizedPath}`);
    return NextResponse.json({
      success: true,
      fileSnapshot: fileContent, // Original file content for undo
      generatedCode: codeToApply, // AI-generated code
      modifiedLines: {
        start: startLineToReplace,
        end: endLineToReplace,
      },
    });
  } catch (error) {
    console.error("AI Editor error:", error);
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 },
    );
  }
}

// =============================================================================
// AI EDIT GENERATION
// =============================================================================

async function generateEdit(options: {
  targetCode: string;
  fullComponentCode: string;
  suggestion: string;
  elementContext?: ElementContext;
  baseIndentation: string;
  targetLine: number;
  targetEndLine: number;
  componentStart: number;
  componentEnd: number;
  editHistory: EditHistoryItem[];
  parentInstance?: {
    filePath: string;
    content: string;
    lineStart: number;
    lineEnd: number;
    usageLineStart: number;
    usageLineEnd: number;
    componentName: string;
  };
}): Promise<string | null> {
  const {
    targetCode,
    fullComponentCode,
    suggestion,
    elementContext,
    baseIndentation,
    targetLine,
    targetEndLine,
    componentStart,
    componentEnd,
    editHistory,
    parentInstance,
  } = options;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set");

  const model = new ChatAnthropic({
    apiKey,
    modelName: "claude-sonnet-4-5-20250929",
    maxTokens: 4096,
    temperature: 0,
  });

  const systemPrompt = `You are a precise code editor for React/JSX components.

WHAT YOU'LL SEE:
- Component Definition: Full code of the clicked component with line annotations
  * The clicked element is marked with "// ← CLICKED ELEMENT STARTS" and "// ← CLICKED ELEMENT ENDS"
  * These are just annotations - NOT part of the actual code
${parentInstance ? `- Parent Instance: Where this component is used, with "// ← COMPONENT USAGE" marking the usage line` : ''}

YOUR DECISION - Choose ONE approach based on the user's request:

1. EDIT COMPONENT DEFINITION (most common):
   - Modify styling, layout, or behavior that should apply to ALL instances
   - Example requests: "make the button blue", "add padding", "change font size"
   - Output: Just the modified element OR "// FULL_COMPONENT\\n" + complete modified component

${parentInstance ? `2. EDIT PARENT INSTANCE (when user wants to modify THIS specific usage):
   - Change props, text, or configuration for THIS specific instance only
   - Example requests: "change this title to...", "remove this card", "add another button here"
   - Output: "// EDIT_PARENT_INSTANCE\\n" + complete modified parent component` : ''}

RULES:
- Output ONLY code, no explanations
- No markdown fences
- Do NOT include annotation comments in your output
- Preserve indentation
- Make minimal changes`;

  let userPrompt = "";

  // If there's edit history, provide context about previous changes
  if (editHistory.length > 0) {
    userPrompt += "Previous edits made to this element:\n";
    editHistory.forEach((item, idx) => {
      userPrompt += `${idx + 1}. ${item.suggestion} ${item.success ? "(✓ applied)" : "(✗ failed)"}\n`;
    });
    userPrompt += "\n";
  }

  // Show full component with annotations
  userPrompt += `COMPONENT DEFINITION (clicked element is annotated):

\`\`\`jsx
${fullComponentCode}
\`\`\`
`;

  // Add parent instance if available
  if (parentInstance) {
    // Annotate the parent instance to show where the component is used
    const parentLines = parentInstance.content.split('\n');
    const annotatedParentLines = parentLines.map((line, idx) => {
      const lineNum = parentInstance.lineStart + idx;
      const isUsageLine = lineNum >= parentInstance.usageLineStart && lineNum <= parentInstance.usageLineEnd;
      return line + (isUsageLine ? ' // ← COMPONENT USAGE' : '');
    });

    userPrompt += `
PARENT INSTANCE (where component is used - in ${parentInstance.filePath}):

\`\`\`jsx
${annotatedParentLines.join('\n')}
\`\`\`
`;
  }

  userPrompt += `
User request: "${suggestion}"
${editHistory.length > 0 ? "(Build upon previous changes)" : ""}

${parentInstance ?
`Decide whether to:
1. Edit the component definition (for changes that affect ALL instances)
2. Edit the parent instance (for changes specific to THIS usage)

Then output the appropriate code with the correct marker.` :
`Modify the annotated element to fulfill this request. Remember: do NOT include the annotation comments in your output.`}`;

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
  // Check if this is a parent instance edit (preserve the marker)
  const isParentEdit = code.trim().startsWith("// EDIT_PARENT_INSTANCE");
  if (isParentEdit) {
    const marker = "// EDIT_PARENT_INSTANCE\n";
    code = code.replace(/^\/\/ EDIT_PARENT_INSTANCE\n?/, "");
    // Clean and return early for parent edits
    code = code
      .replace(/^```[\w]*\n?/gm, "")
      .replace(/\n?```$/gm, "")
      .replace(/\s*\/\/ ← COMPONENT USAGE/g, "")
      .trim();
    return marker + code;
  }

  // Check if this is a full component modification (preserve the marker)
  const isFullComponent = code.trim().startsWith("// FULL_COMPONENT");
  let marker = "";
  if (isFullComponent) {
    marker = "// FULL_COMPONENT\n";
    code = code.replace(/^\/\/ FULL_COMPONENT\n?/, "");
  }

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

  // Remove annotation comments that we added for the AI
  code = code
    .replace(/\s*\/\/ ← CLICKED ELEMENT STARTS/g, "")
    .replace(/\s*\/\/ ← CLICKED ELEMENT ENDS/g, "")
    .replace(/\s*\/\/ ← CLICKED ELEMENT \(single line\)/g, "")
    .replace(/\s*\/\/ ← \(clicked element\)/g, "")
    .trim();

  if (!code) return "";

  // Fix indentation (only for non-full-component, since full component has its own indentation)
  if (!isFullComponent) {
    const lines = code.split("\n");
    const firstLineIndent = lines[0]?.match(/^(\s*)/)?.[1] || "";
    const indentDiff = baseIndentation.length - firstLineIndent.length;

    if (indentDiff !== 0) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim()) {
          const currentIndent = lines[i].match(/^(\s*)/)?.[1] || "";
          const newIndentLength = Math.max(
            0,
            currentIndent.length + indentDiff,
          );
          lines[i] = " ".repeat(newIndentLength) + lines[i].trimStart();
        }
      }
      code = lines.join("\n");
    }
  }

  return marker + code;
}

function validateGeneratedCode(newCode: string, originalCode: string, fileContent?: string): boolean {
  // Try to parse the new code as JSX
  try {
    // Check if it's a full component/function declaration
    const isFullComponent = /^(export\s+)?(default\s+)?function\s+\w+/.test(newCode.trim()) ||
                           /^(export\s+)?(default\s+)?const\s+\w+\s*=/.test(newCode.trim());

    if (isFullComponent) {
      // For full components, include any interface/type definitions from the original file
      let codeToValidate = newCode;
      if (fileContent) {
        const interfaceMatches = fileContent.match(/^(interface|type)\s+\w+[^}]*\}/gm);
        if (interfaceMatches) {
          codeToValidate = interfaceMatches.join('\n\n') + '\n\n' + newCode;
        }
      }

      // Parse as a full module
      parser.parse(codeToValidate, {
        sourceType: "module",
        plugins: ["jsx", "typescript"],
      });
    } else {
      // Wrap in a function to make it valid
      const wrapped = `function _() { return (${newCode}); }`;
      parser.parse(wrapped, {
        sourceType: "module",
        plugins: ["jsx", "typescript"],
      });
    }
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
// (Path utilities moved to @/lib/ai-editor-utils)
