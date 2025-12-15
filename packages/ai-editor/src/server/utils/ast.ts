// =============================================================================
// FILE: lib/ai-editor-ast.ts
// Shared AST parsing and element matching utilities for AI editor
// =============================================================================

import * as parser from "@babel/parser";
import traverse from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { ElementContext } from "../../shared/types";

// =============================================================================
// TYPES
// =============================================================================

export interface ElementMatch {
  node: t.JSXElement | t.JSXFragment;
  startLine: number;
  endLine: number;
  score: number;
}

export interface TargetElementResult {
  startLine: number;
  endLine: number;
  componentStart: number;
  componentEnd: number;
}

// =============================================================================
// PARSING
// =============================================================================

/**
 * Parse a file with Babel (TypeScript + JSX)
 */
export function parseFile(content: string): t.File | null {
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

/**
 * Extract the component name from an AST
 * Looks for both default and named exports
 */
export function extractComponentName(ast: t.File): string | null {
  let componentName: string | null = null;

  traverse(ast, {
    ExportDefaultDeclaration(path: NodePath<t.ExportDefaultDeclaration>) {
      if (t.isFunctionDeclaration(path.node.declaration)) {
        componentName = path.node.declaration.id?.name || null;
      } else if (t.isArrowFunctionExpression(path.node.declaration)) {
        // Handle: export default () => <div>...</div>
        componentName = "default";
      } else if (t.isIdentifier(path.node.declaration)) {
        // Handle: const Foo = () => {}; export default Foo;
        componentName = path.node.declaration.name;
      }
    },
    ExportNamedDeclaration(path: NodePath<t.ExportNamedDeclaration>) {
      if (t.isFunctionDeclaration(path.node.declaration)) {
        componentName = path.node.declaration.id?.name || null;
      } else if (t.isVariableDeclaration(path.node.declaration)) {
        // Handle: export const Foo = () => {}
        const declarator = path.node.declaration.declarations[0];
        if (t.isIdentifier(declarator.id)) {
          componentName = declarator.id.name;
        }
      } else if (path.node.specifiers && path.node.specifiers.length > 0) {
        // Handle: function Foo() {}; export { Foo };
        const specifier = path.node.specifiers[0];
        if (t.isExportSpecifier(specifier) && t.isIdentifier(specifier.exported)) {
          componentName = specifier.exported.name;
        }
      }
    },
  });

  return componentName;
}

// =============================================================================
// VALIDATION
// =============================================================================

/**
 * Validate that generated code is syntactically correct
 * Checks if code can be parsed and maintains reasonable structure balance
 */
export function validateGeneratedCode(
  newCode: string,
  originalCode: string,
  fileContent?: string,
): boolean {
  // Try to parse the new code as JSX
  try {
    // Check if it's a full component/function declaration
    const isFullComponent =
      /^(export\s+)?(default\s+)?function\s+\w+/.test(newCode.trim()) ||
      /^(export\s+)?(default\s+)?const\s+\w+\s*=/.test(newCode.trim());

    if (isFullComponent) {
      // For full components, include any interface/type definitions from the original file
      let codeToValidate = newCode;
      if (fileContent) {
        const interfaceMatches = fileContent.match(
          /^(interface|type)\s+\w+[^}]*\}/gm,
        );
        if (interfaceMatches) {
          codeToValidate = interfaceMatches.join("\n\n") + "\n\n" + newCode;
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
// ELEMENT FINDING
// =============================================================================

/**
 * Find the target element in the AST
 */
export function findTargetElement(
  ast: t.File,
  fileContent: string,
  options: {
    componentName: string;
    lineNumber: number;
    elementContext?: ElementContext;
  },
): TargetElementResult | null {
  const { componentName, lineNumber, elementContext } = options;

  // First, find the component function/class
  let componentNode: t.Node | null = null;
  let componentStart = 0;
  let componentEnd = Infinity;
  let fallbackExportDefault: { node: t.Node; start: number; end: number } | null =
    null;

  traverse(ast, {
    FunctionDeclaration(path: NodePath<t.FunctionDeclaration>) {
      if (path.node.id?.name === componentName) {
        componentNode = path.node;
        componentStart = path.node.loc?.start.line || 0;
        componentEnd = path.node.loc?.end.line || Infinity;
      }
    },
    VariableDeclarator(path: NodePath<t.VariableDeclarator>) {
      if (
        t.isIdentifier(path.node.id) &&
        path.node.id.name === componentName
      ) {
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
        } else if (!componentNode) {
          // Store as fallback if we don't find an exact match
          fallbackExportDefault = {
            node: path.node,
            start: path.node.loc?.start.line || 0,
            end: path.node.loc?.end.line || Infinity,
          };
        }
      }
    },
  });

  // If we didn't find the component by name, use the export default as fallback
  if (!componentNode && fallbackExportDefault !== null) {
    const fallback = fallbackExportDefault as { node: t.Node; start: number; end: number };
    console.log(
      `⚠️  Component "${componentName}" not found, using export default function as fallback`,
    );
    componentNode = fallback.node;
    componentStart = fallback.start;
    componentEnd = fallback.end;
  }

  // Find JSX elements within the component
  const allElementsByTag: Map<string, ElementMatch[]> = new Map();
  const elementsAtLine: ElementMatch[] = [];

  traverse(ast, {
    JSXElement(path: NodePath<t.JSXElement>) {
      const loc = path.node.loc;
      if (!loc) return;

      const startLine = loc.start.line;
      const endLine = loc.end.line;

      // Must be within component bounds
      if (startLine < componentStart || endLine > componentEnd) return;

      // Track ALL elements by tag name for nthOfType matching
      const opening = path.node.openingElement;
      if (t.isJSXIdentifier(opening.name)) {
        const tagName = opening.name.name;
        if (!allElementsByTag.has(tagName)) {
          allElementsByTag.set(tagName, []);
        }
        allElementsByTag
          .get(tagName)!
          .push({ node: path.node, startLine, endLine, score: 0 });
      }

      // Collect elements that start at the target line number
      if (startLine === lineNumber) {
        elementsAtLine.push({ node: path.node, startLine, endLine, score: 0 });
      }
    },
  });

  // Strategy 1: If we have elements at the exact line, use those (TRUST THE LINE NUMBER)
  if (elementsAtLine.length > 0) {
    // If only one element at this line, use it
    if (elementsAtLine.length === 1) {
      const target = elementsAtLine[0];
      return {
        startLine: target.startLine,
        endLine: target.endLine,
        componentStart,
        componentEnd,
      };
    }

    // Multiple elements at this line - use element context to disambiguate
    if (elementContext) {
      for (const elem of elementsAtLine) {
        if (t.isJSXElement(elem.node)) {
          const score = scoreElementMatch(elem.node, elementContext, fileContent);
          elem.score = score;
        }
      }
      elementsAtLine.sort((a, b) => b.score - a.score);

      if (elementsAtLine[0].score > 0) {
        return {
          startLine: elementsAtLine[0].startLine,
          endLine: elementsAtLine[0].endLine,
          componentStart,
          componentEnd,
        };
      }
    }

    // No element context or no good match, just use first element
    return {
      startLine: elementsAtLine[0].startLine,
      endLine: elementsAtLine[0].endLine,
      componentStart,
      componentEnd,
    };
  }

  // Strategy 2: Use element context to match (when no exact line match)
  if (elementContext?.tagName) {
    const allOfTag = allElementsByTag.get(elementContext.tagName);
    if (allOfTag && allOfTag.length > 0) {
      // If we have textContent or other context, score all elements and pick the best match
      if (elementContext.textContent || elementContext.className) {
        for (const elem of allOfTag) {
          if (t.isJSXElement(elem.node)) {
            elem.score = scoreElementMatch(elem.node, elementContext, fileContent);
          }
        }
        allOfTag.sort((a, b) => b.score - a.score);

        // Return the best match if it has a good score
        if (allOfTag[0].score > 50) { // 50 is the base score for tag name match
          return {
            startLine: allOfTag[0].startLine,
            endLine: allOfTag[0].endLine,
            componentStart,
            componentEnd,
          };
        }
      }

      // Otherwise, use nthOfType if provided
      if (elementContext.nthOfType && allOfTag.length >= elementContext.nthOfType) {
        const target = allOfTag[elementContext.nthOfType - 1];
        return {
          startLine: target.startLine,
          endLine: target.endLine,
          componentStart,
          componentEnd,
        };
      }
    }
  }

  // Strategy 3: Fallback - search nearby
  const nearbyElements: ElementMatch[] = [];

  traverse(ast, {
    JSXElement(path: NodePath<t.JSXElement>) {
      const loc = path.node.loc;
      if (!loc) return;

      const startLine = loc.start.line;
      const endLine = loc.end.line;

      if (startLine < componentStart || endLine > componentEnd) return;

      // Within 5 lines
      if (Math.abs(startLine - lineNumber) <= 5) {
        const score = elementContext
          ? scoreElementMatch(path.node, elementContext, fileContent)
          : 100 - Math.abs(startLine - lineNumber);
        nearbyElements.push({ node: path.node, startLine, endLine, score });
      }
    },
  });

  if (nearbyElements.length > 0) {
    nearbyElements.sort((a, b) => b.score - a.score);
    return {
      startLine: nearbyElements[0].startLine,
      endLine: nearbyElements[0].endLine,
      componentStart,
      componentEnd,
    };
  }

  // Strategy 4: Ultimate fallback - return component bounds
  if (componentNode && componentStart > 0) {
    return {
      startLine: componentStart,
      endLine: componentEnd,
      componentStart,
      componentEnd,
    };
  }

  return null;
}

// =============================================================================
// ELEMENT MATCHING
// =============================================================================

/**
 * Score an element match against the provided context
 */
export function scoreElementMatch(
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

/**
 * Get the full name of a JSX member expression (e.g., "Motion.div")
 */
export function getJSXMemberName(node: t.JSXMemberExpression): string {
  if (t.isJSXIdentifier(node.object)) {
    return `${node.object.name}.${node.property.name}`;
  }
  if (t.isJSXMemberExpression(node.object)) {
    return `${getJSXMemberName(node.object)}.${node.property.name}`;
  }
  return node.property.name;
}

/**
 * Get the value of a JSX attribute
 */
export function getAttributeValue(attr: t.JSXAttribute): string | null {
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
