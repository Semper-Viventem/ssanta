import type { I18nMessageKey } from '@ssanta/shared';

export type TranslateFn = (
  key: I18nMessageKey,
  params?: Readonly<Record<string, string | number>>,
) => string;
