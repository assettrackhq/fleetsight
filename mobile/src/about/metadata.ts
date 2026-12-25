import type { PublicBrand } from '@/api/schema';

export const DOCUMENTATION_URL = 'https://github.com/assettrackhq/routly/blob/main/README.md';
export const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL?.trim() ?? '';
export const UNAVAILABLE = 'Unavailable';

export function contacts(brand: Partial<PublicBrand> | null) {
  const text = (value?: string | null) => value?.trim() || UNAVAILABLE;
  return {
    name: brand?.name?.trim() || 'Routly',
    email: brand?.supportEmail?.trim() || SUPPORT_EMAIL || UNAVAILABLE,
    phone: text(brand?.supportPhone),
    supportUrl: text(brand?.supportUrl),
    privacyUrl: text(brand?.privacyUrl),
    termsUrl: text(brand?.termsUrl),
  };
}

export interface AboutInput {
  version?: string | null;
  runtimeVersion?: string | { policy: string } | null;
  ios?: { buildNumber?: string | null } | null;
  android?: { versionCode?: string | number | null } | null;
  extra?: { legalNotice?: string } | null;
}

/** Native constants win over development config; a missing build never borrows another identifier. */
export function aboutMetadata(
  config: AboutInput | null,
  platform?: 'ios' | 'android',
  native?: { version?: string | null; build?: string | null },
) {
  const configured =
    platform === 'ios'
      ? config?.ios?.buildNumber
      : platform === 'android'
        ? config?.android?.versionCode
        : (config?.ios?.buildNumber ?? config?.android?.versionCode);
  const runtime = config?.runtimeVersion;
  return [
    ['Version', native?.version?.trim() || config?.version?.trim() || UNAVAILABLE],
    ['Build', native?.build?.trim() || configured?.toString().trim() || UNAVAILABLE],
    [
      'Runtime policy',
      (typeof runtime === 'string' ? runtime : runtime?.policy)?.trim() || UNAVAILABLE,
    ],
  ] as const;
}

export function legalNotice(config: AboutInput | null): string {
  return config?.extra?.legalNotice?.trim() || UNAVAILABLE;
}
