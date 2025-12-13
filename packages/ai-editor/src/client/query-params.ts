/**
 * Utility functions for building API query parameters
 */

import type { SourceLocation } from "../shared/types";

/**
 * Build query parameters for the /api/ai-editor/read endpoint
 */
export function buildReadQueryParams(
  selectedSource: SourceLocation,
  includeParent: boolean = true
): Record<string, string> {
  const params: Record<string, string> = {
    path: selectedSource.filePath,
    line: String(selectedSource.lineNumber),
    tagName: selectedSource.elementContext?.tagName || "",
    nthOfType: String(selectedSource.elementContext?.nthOfType || 0),
    textContent: selectedSource.elementContext?.textContent || "",
    className: selectedSource.elementContext?.className || "",
  };

  // Include debugStack if available for server-side source map resolution
  if (selectedSource.debugStack) {
    params.debugStack = selectedSource.debugStack;
  }

  // Include parent component info if available and requested
  if (includeParent && selectedSource.parentComponent) {
    params.parentFilePath = selectedSource.parentComponent.filePath;
    params.parentLine = String(selectedSource.parentComponent.lineNumber);
    params.parentComponentName = selectedSource.parentComponent.componentName;
    if (selectedSource.parentComponent.debugStack) {
      params.parentDebugStack = selectedSource.parentComponent.debugStack;
    }
    if (selectedSource.parentComponent.childKey) {
      params.childKey = selectedSource.parentComponent.childKey;
    }
  }

  return params;
}
