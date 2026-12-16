/**
 * Rule Templates System - Main Orchestrator
 * Modular architecture for managing built-in rule templates
 */

import type { RuleTemplate } from '@/shared/types/templates';

// Import all template categories
import { ADVANCED_TEMPLATES } from './categories/advancedTemplates';
import { API_TEMPLATES } from './categories/apiTemplates';
import { AUTH_TEMPLATES } from './categories/authTemplates';
import { CORS_TEMPLATES } from './categories/corsTemplates';
import { DEBUG_TEMPLATES } from './categories/debugTemplates';
import { SECURITY_TEMPLATES } from './categories/securityTemplates';
// Import operations
import {
  getBuiltInTemplates,
  getCustomTemplates,
  getPopularTemplates,
  getRecentTemplates,
  getTemplatesByAuthor,
  getTemplatesByCategory,
  getTemplatesByTags,
  getTemplatesByType,
  getUniqueCategories,
  getUniqueTags,
} from './operations/templateFiltering';
import {
  advancedSearchTemplates,
  getSearchSuggestions,
  searchTemplates,
} from './operations/templateSearch';
import {
  checkDuplicateIds,
  type TemplateValidationResult,
  validateTemplate,
  validateTemplates,
} from './operations/templateValidation';
// Import utilities
import {
  COMMON_TAGS,
  DEFAULT_TEMPLATE_CONFIG,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LIMITS,
  TEMPLATE_TYPES,
} from './utils/templateConstants';
import {
  cloneTemplate,
  extractTemplateVariables,
  generateTemplateSummary,
  mergeTemplateHeaders,
  templateUsesVariables,
} from './utils/templateUtils';

/**
 * All built-in templates combined
 */
export const BUILT_IN_TEMPLATES: RuleTemplate[] = [
  ...CORS_TEMPLATES,
  ...AUTH_TEMPLATES,
  ...SECURITY_TEMPLATES,
  ...DEBUG_TEMPLATES,
  ...API_TEMPLATES,
  ...ADVANCED_TEMPLATES,
];

// Re-export all operations for backward compatibility
// Re-export individual template categories
export {
  ADVANCED_TEMPLATES,
  API_TEMPLATES,
  AUTH_TEMPLATES,
  advancedSearchTemplates,
  COMMON_TAGS,
  CORS_TEMPLATES,
  checkDuplicateIds,
  // Utility functions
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
  // Filtering operations
  getTemplatesByCategory,
  getTemplatesByTags,
  getTemplatesByType,
  getUniqueCategories,
  getUniqueTags,
  mergeTemplateHeaders,
  SECURITY_TEMPLATES,
  // Search operations
  searchTemplates,
  // Constants
  TEMPLATE_CATEGORIES,
  TEMPLATE_LIMITS,
  TEMPLATE_TYPES,
  type TemplateValidationResult,
  templateUsesVariables,
  // Validation operations
  validateTemplate,
  validateTemplates,
};
