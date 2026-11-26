import { useMemo } from 'react';
import { useAdminStore } from '@/store/AdminStore';
import type { SelectOption } from '@/components/ui';

export const SELECT_PLACEHOLDER = 'Select...';

/** Prepends an empty "Select..." entry (value '') to a list of options. */
export function withPlaceholder(options: SelectOption[], label = SELECT_PLACEHOLDER): SelectOption[] {
  return [{ value: '', label }, ...options];
}

/** Chapters from the API as select options. */
export function useChapterOptions(): SelectOption[] {
  const { chapters } = useAdminStore();
  return useMemo(() => chapters.map((c) => ({ value: c.id, label: c.name })), [chapters]);
}

/** '' ↔ null conversion for optional chapter assignment. */
export const toChapterId = (value: string): string | null => value || null;
export const fromChapterId = (id: string | null): string => id ?? '';
