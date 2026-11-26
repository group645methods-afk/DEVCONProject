import type { Chapter, Option, Progress } from '@/types';

/** Shown wherever a value is missing. */
export const PLACEHOLDER = '—';

/** Join class names, skipping falsy values. */
export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function formatDate(iso?: string): string {
  if (!iso) return PLACEHOLDER;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function chapterName(chapters: Chapter[], id: string | null | undefined): string {
  if (!id) return PLACEHOLDER;
  return chapters.find((c) => c.id === id)?.name ?? PLACEHOLDER;
}

export function findOption(options: Option[], value: string | undefined): Option | undefined {
  return options.find((o) => o.value === value);
}

export function percent(p?: Progress): number {
  if (!p || p.total === 0) return 0;
  return Math.round((p.completed / p.total) * 100);
}
