export interface ResolvedMemberNameParts {
  readonly primary: string;
  readonly secondary: string | null;
}

export type MemberNameParts = ResolvedMemberNameParts;

export function resolveMemberNameParts(
  displayName: string,
  adminLabel?: string | null,
): ResolvedMemberNameParts {
  const trimmedName = displayName.trim();
  const trimmedLabel = typeof adminLabel === 'string' ? adminLabel.trim() : '';
  if (trimmedLabel === '') {
    return { primary: trimmedName, secondary: null };
  }
  if (trimmedName === '' || trimmedLabel.toLowerCase() === trimmedName.toLowerCase()) {
    return { primary: trimmedLabel, secondary: null };
  }
  return { primary: trimmedLabel, secondary: trimmedName };
}

export function formatMemberDisplayName(displayName: string, adminLabel?: string | null): string {
  const { primary, secondary } = resolveMemberNameParts(displayName, adminLabel);
  return secondary !== null ? `${primary} (${secondary})` : primary;
}
