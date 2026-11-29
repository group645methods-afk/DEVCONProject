import { useMemo } from 'react';
import { useAdminStore } from '@/store/AdminStore';
import type { SelectOption } from '@/components/ui';

export const SELECT_PLACEHOLDER = 'Select...';

/** Prepends an empty "Select..." entry (value '') to a list of options. */
export function withPlaceholder(options: SelectOption[], label = SELECT_PLACEHOLDER): SelectOption[] {
  return [{ value: '', label }, ...options];
}

/** Chapters visible to the caller as select options (active first; archived marked). */
export function useChapterOptions({ includeArchived = false } = {}): SelectOption[] {
  const { chapters } = useAdminStore();
  return useMemo(
    () =>
      chapters
        .filter((c) => includeArchived || c.status === 'active')
        .map((c) => ({ value: c.id, label: c.status === 'archived' ? `${c.name} (archived)` : c.name })),
    [chapters, includeArchived],
  );
}

/** Roles that can be assigned to an account (excludes "pending"). */
export function useAssignableRoleOptions(): SelectOption[] {
  const { roles } = useAdminStore();
  return useMemo(() => roles.filter((r) => r.assignable).map((r) => ({ value: r.role, label: r.label })), [roles]);
}
