// =============================================================================
// FILE: app/api/ai-editor/suggestions/route.ts
// AI-generated contextual suggestions for quick edits
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { validateDevMode } from "../utils/file-system";

// =============================================================================
// TYPES
// =============================================================================

interface EditHistoryItem {
  suggestion: string;
  success: boolean;
}

interface CacheEntry {
  suggestions: string[];
  timestamp: number;
}

// =============================================================================
// CACHE
// =============================================================================

const suggestionCache = new Map<string, CacheEntry>();
const CACHE_TTL = 30000; // 30 seconds

function getCacheKey(params: {
  componentName: string;
  elementTag?: string;
  lastSuggestion?: string;
}): string {
  return `${params.componentName}:${params.elementTag || "div"}:${
    params.lastSuggestion || ""
  }`;
}

function getCachedSuggestions(key: string): string[] | null {
  const cached = suggestionCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.suggestions;
  }
  suggestionCache.delete(key);
  return null;
}

function cacheSuggestions(key: string, suggestions: string[]): void {
  suggestionCache.set(key, { suggestions, timestamp: Date.now() });

  // Cleanup old entries (keep cache size manageable)
  if (suggestionCache.size > 100) {
    const oldestKeys = Array.from(suggestionCache.entries())
      .sort((a, b) => a[1].timestamp - b[1].timestamp)
      .slice(0, 20)
      .map(([key]) => key);
    oldestKeys.forEach((key) => suggestionCache.delete(key));
  }
}

// =============================================================================
// DEFAULT SUGGESTIONS
// =============================================================================

const DEFAULT_SUGGESTIONS = [
  "Add padding",
  "Change color",
  "Make larger",
  "Add shadow",
  "Round corners",
  "Center content",
  "Add hover effect",
  "Adjust spacing",
];

// =============================================================================
// MAIN HANDLER
// =============================================================================

export async function handleSuggestions(
  req: NextRequest,
): Promise<NextResponse> {
  const devModeError = validateDevMode();
  if (devModeError) return devModeError;

  try {
    const { searchParams } = new URL(req.url);
    const componentName = searchParams.get("componentName") || "Component";
    const elementTag = searchParams.get("elementTag") || undefined;
    const className = searchParams.get("className") || undefined;
    const textContent = searchParams.get("textContent") || undefined;
    const lastSuggestion = searchParams.get("lastSuggestion") || undefined;
    const editHistoryStr = searchParams.get("editHistory") || undefined;
    const excludedSuggestionsStr =
      searchParams.get("excludedSuggestions") || undefined;

    let editHistory: EditHistoryItem[] = [];
    if (editHistoryStr) {
      try {
        editHistory = JSON.parse(editHistoryStr);
      } catch (e) {
        // Invalid JSON, ignore
      }
    }

    let excludedSuggestions: string[] = [];
    if (excludedSuggestionsStr) {
      try {
        excludedSuggestions = JSON.parse(excludedSuggestionsStr);
      } catch (e) {
        // Invalid JSON, ignore
      }
    }

    // Check cache (skip if we're excluding suggestions)
    const cacheKey = getCacheKey({ componentName, elementTag, lastSuggestion });
    const cached =
      excludedSuggestions.length === 0 ? getCachedSuggestions(cacheKey) : null;
    if (cached) {
      return NextResponse.json({
        success: true,
        suggestions: cached,
      });
    }

    // Generate suggestions with AI
    const suggestions = await generateSuggestions({
      componentName,
      elementTag,
      className,
      textContent,
      editHistory,
      lastSuggestion,
      excludedSuggestions,
    });

    if (suggestions && suggestions.length > 0) {
      // Cache the result
      cacheSuggestions(cacheKey, suggestions);

      return NextResponse.json({
        success: true,
        suggestions,
      });
    }

    // Fallback to defaults
    return NextResponse.json({
      success: true,
      suggestions: DEFAULT_SUGGESTIONS,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: String(error),
        suggestions: DEFAULT_SUGGESTIONS, // Fallback
      },
      { status: 500 },
    );
  }
}

// =============================================================================
// AI SUGGESTION GENERATION
// =============================================================================

async function generateSuggestions(options: {
  componentName: string;
  elementTag?: string;
  className?: string;
  textContent?: string;
  editHistory: EditHistoryItem[];
  lastSuggestion?: string;
  excludedSuggestions?: string[];
}): Promise<string[] | null> {
  const {
    componentName,
    elementTag,
    className,
    textContent,
    editHistory,
    lastSuggestion,
    excludedSuggestions = [],
  } = options;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return null;
  }

  const model = new ChatAnthropic({
    apiKey,
    modelName: "claude-haiku-4-5-20251001",
    maxTokens: 1024,
    temperature: 0.3, // Slightly creative for variety
  });

  const systemPrompt = `You are a UI/UX expert suggesting quick edits for React components.

Generate 6-8 concise, actionable suggestions that a developer might want to make next.

RULES:
- Each suggestion must be 2-6 words (e.g., "Add padding", "Make text larger")
- Focus on common UI improvements: spacing, colors, sizing, layout, shadows, borders, typography
- Consider the element type (${elementTag || "element"})
- Output ONLY a JSON array of strings, no explanations, no markdown fences
${
  excludedSuggestions.length > 0
    ? `- DO NOT suggest any of these (user wants different options): ${excludedSuggestions.join(
        ", ",
      )}`
    : ""
}

${
  lastSuggestion
    ? `IMPORTANT - LAST EDIT CONTEXT:
The user just applied: "${lastSuggestion}"
Your suggestions MUST be direct follow-ups/refinements of this last change:
- If it was "Add padding" → suggest "More padding", "Less padding", "Add vertical padding only"
- If it was "Make it blue" → suggest "Darker blue", "Lighter blue", "Change to navy blue"
- If it was "Increase font size" → suggest "Decrease font size", "Make even larger", "Adjust line height"
- 4-6 suggestions should be variations/refinements of the last edit
- 2-4 suggestions can be other related improvements

Generate follow-up suggestions that let the user iteratively refine what they just did.`
    : `Generate varied initial suggestions covering different aspects: layout, colors, spacing, shadows, typography, etc.`
}

Example output format:
["Add hover effect", "Increase padding", "Make corners rounder", "Change to flex row", "Add drop shadow", "Adjust font size"]`;

  let userPrompt = `Element: <${elementTag || "div"}>`;

  if (className) {
    userPrompt += `\nClasses: ${className}`;
  }

  if (textContent) {
    userPrompt += `\nText: "${textContent.slice(0, 50)}"`;
  }

  userPrompt += `\nComponent: ${componentName}`;

  if (editHistory && editHistory.length > 0) {
    userPrompt += `\n\nRecent edits:\n`;
    editHistory.slice(-3).forEach((item, idx) => {
      userPrompt += `${idx + 1}. ${item.suggestion} ${
        item.success ? "✓" : "✗"
      }\n`;
    });
  } else {
    userPrompt += `\n\nNo previous edits.`;
  }

  if (lastSuggestion) {
    userPrompt += `\n\n**LAST EDIT APPLIED:** "${lastSuggestion}"`;
    userPrompt += `\n\nGenerate 6-8 follow-up suggestions (mostly variations of the last edit):`;
  } else {
    userPrompt += `\n\nGenerate 6-8 initial suggestions:`;
  }

  try {
    const response = await model.invoke([
      new SystemMessage(systemPrompt),
      new HumanMessage(userPrompt),
    ]);

    let content =
      typeof response.content === "string"
        ? response.content
        : String(response.content);

    // Clean up response
    content = content.trim();

    // Remove markdown fences if present
    content = content.replace(/^```json?\s*/gm, "").replace(/\s*```$/gm, "");

    // Try to parse JSON
    const suggestions = JSON.parse(content);

    if (Array.isArray(suggestions)) {
      // Filter and validate suggestions (2-15 words each)
      const validSuggestions = suggestions
        .filter((s) => typeof s === "string")
        .map((s) => s.trim())
        .filter((s) => {
          const words = s.split(/\s+/).length;
          return words >= 1 && words <= 15;
        })
        .slice(0, 8); // Ensure max 8

      if (validSuggestions.length >= 4) {
        return validSuggestions;
      }
    }

    // Couldn't parse or invalid format
    return null;
  } catch (e) {
    // AI call failed or response parsing failed
    return null;
  }
}
