import { useEffect } from 'preact/hooks';

import type { HeaderRule } from '@/shared/types/rules';

import { useTemplateBrowser } from './hooks/useTemplateBrowser';
import { TemplateBrowserControls } from './TemplateBrowserControls';
import { TemplateBrowserFooter } from './TemplateBrowserFooter';
import { TemplateBrowserHeader } from './TemplateBrowserHeader';
import { TemplatesList } from './TemplatesList';

interface TemplateBrowserProps {
  currentUrl?: string;
  activeProfile?: string;
  onTemplateApply: (rule: HeaderRule) => void;
  onClose: () => void;
}

export function TemplateBrowser({
  currentUrl,
  activeProfile,
  onTemplateApply,
  onClose,
}: Readonly<TemplateBrowserProps>) {
  const {
    selectedCategory,
    setSelectedCategory,
    searchQuery,
    setSearchQuery,
    templates,
    isApplying,
    categories,
    selectedCategoryInfo,
    applyTemplate,
  } = useTemplateBrowser(currentUrl, onTemplateApply, activeProfile);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md max-h-[90vh] overflow-hidden">
        <TemplateBrowserHeader onClose={onClose} />

        <TemplateBrowserControls
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          selectedCategory={selectedCategory}
          setSelectedCategory={setSelectedCategory}
          categories={categories}
          selectedCategoryInfo={selectedCategoryInfo}
          templates={templates}
        />

        <TemplatesList
          templates={templates}
          searchQuery={searchQuery}
          isApplying={isApplying}
          onApplyTemplate={applyTemplate}
        />

        {currentUrl && <TemplateBrowserFooter currentUrl={currentUrl} />}
      </div>
    </div>
  );
}
