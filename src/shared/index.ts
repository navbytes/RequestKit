// Main shared module exports

// Hooks (for React/Preact contexts)
export * from './hooks';
// Export types with specific naming to avoid conflicts
// Export templates with specific naming
// Re-export RuleTestResult with specific naming to avoid conflicts
export type {
  AdvancedPattern,
  AdvancedRule,
  ConditionalLogic,
  ConditionalRule,
  FileInterception,
  HeaderEntry,
  HeaderRule,
  PatternMatchResult,
  RuleCondition,
  RuleExportData,
  RuleExportFormat,
  RuleLimits,
  RuleSchedule,
  RuleStats,
  RuleTemplate,
  RuleTestResult as TypesRuleTestResult,
  RuleValidationResult,
  TemplateCategory,
  TemplateCategoryId,
  TemplateExample,
  URLPattern,
} from './types';
export { TEMPLATE_CATEGORIES } from './types';
// Export other types without conflicts
export * from './types/chrome';
export * from './types/profiles';
export * from './types/storage';
export * from './types/variables';

// Utility exports
export { ChromeApiUtils } from './utils/chrome-api';
export type { Theme } from './utils/theme';
export { initializeTheme, ThemeManager, useTheme } from './utils/theme';
export type { ValidationResult } from './utils/validation';
export {
  isValidJSON,
  sanitizeInput,
  validateFileSize,
  validateHeaderName,
  validateHeaderRule,
  validateHeaderValue,
  validateImportData,
  validateRuleCondition,
  validateRuleNameUniqueness,
  validateRuleTemplate,
  validateURL,
  validateURLPatternDetailed,
} from './utils/validation';

// Components and data are context-specific, so they should be imported directly
// when needed rather than re-exported from the main shared module
