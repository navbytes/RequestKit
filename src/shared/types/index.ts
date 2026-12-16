// Type definitions exports
export * from './chrome';
export * from './profiles';
// Export rules types but exclude RuleTemplate to avoid conflict
export type {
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
  RuleTestResult,
  RuleValidationResult,
  URLPattern,
} from './rules';
export * from './storage';
// Export templates with specific naming to avoid conflicts
export type {
  AdvancedPattern,
  RuleTemplate,
  TemplateCategory,
  TemplateCategoryId,
  TemplateExample,
} from './templates';
export { TEMPLATE_CATEGORIES } from './templates';
export * from './variables';
