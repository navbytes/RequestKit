/**
 * Built-in rule templates for common use cases
 *
 * This file now uses the modular template system for better maintainability.
 * The original 951-line file has been refactored into focused modules.
 */

// Re-export everything from the modular system
export {
  ADVANCED_TEMPLATES,
  API_TEMPLATES,
  AUTH_TEMPLATES,
  advancedSearchTemplates,
  BUILT_IN_TEMPLATES,
  COMMON_TAGS,
  CORS_TEMPLATES,
  checkDuplicateIds,
  cloneTemplate,
  DEBUG_TEMPLATES,
  DEFAULT_TEMPLATE_CONFIG,
  extractTemplateVariables,
  generateTemplateSummary,
  getBuiltInTemplates,
  getCustomTemplates,
  getPopularTemplates,
  getRecentTemplates,
  getSearchSuggestions,
  getTemplatesByAuthor,
  getTemplatesByCategory,
  getTemplatesByTags,
  getTemplatesByType,
  getUniqueCategories,
  getUniqueTags,
  mergeTemplateHeaders,
  SECURITY_TEMPLATES,
  searchTemplates,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LIMITS,
  TEMPLATE_TYPES,
  templateUsesVariables,
  validateTemplate,
  validateTemplates,
} from './rule-templates/index';
