export interface CanvasSearchSettings {
  searchBatchSize: number;
  maxFileSizeKb: number;
  maxHighlightNodes: number;
  maxMatches: number;
  checkUpdatesOnStartup: boolean;
}

export const DEFAULT_SETTINGS: CanvasSearchSettings = {
  searchBatchSize: 20,
  maxFileSizeKb: 512,
  maxHighlightNodes: 250,
  maxMatches: 5000,
  checkUpdatesOnStartup: true,
};

function integerSetting(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)
    ? Math.min(maximum, Math.max(minimum, value))
    : fallback;
}

export function normalizeSettings(
  value: Partial<CanvasSearchSettings> | null | undefined,
): CanvasSearchSettings {
  return {
    searchBatchSize: integerSetting(
      value?.searchBatchSize,
      5,
      100,
      DEFAULT_SETTINGS.searchBatchSize,
    ),
    maxFileSizeKb: integerSetting(
      value?.maxFileSizeKb,
      64,
      4096,
      DEFAULT_SETTINGS.maxFileSizeKb,
    ),
    maxHighlightNodes: integerSetting(
      value?.maxHighlightNodes,
      20,
      1000,
      DEFAULT_SETTINGS.maxHighlightNodes,
    ),
    maxMatches: integerSetting(
      value?.maxMatches,
      100,
      50000,
      DEFAULT_SETTINGS.maxMatches,
    ),
    checkUpdatesOnStartup:
      typeof value?.checkUpdatesOnStartup === "boolean"
        ? value.checkUpdatesOnStartup
        : DEFAULT_SETTINGS.checkUpdatesOnStartup,
  };
}
