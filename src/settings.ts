import {
  Notice,
  PluginSettingTab,
  Setting,
  requestUrl,
  type App,
} from "obsidian";
import type CanvasSearchPlugin from "./main";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type CanvasSearchSettings,
} from "./settings-data";
import { compareVersions } from "./version";

export { DEFAULT_SETTINGS, normalizeSettings, type CanvasSearchSettings };

interface ReleaseResponse {
  tag_name?: string;
  html_url?: string;
  version?: string;
}

export class CanvasSearchSettingTab extends PluginSettingTab {
  private updateStatus = "Not checked yet.";

  constructor(app: App, private readonly plugin: CanvasSearchPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Canvas Search")
      .setDesc(
        `Version ${this.plugin.manifest.version} · ${this.plugin.manifest.author ?? "Unknown author"} · ${this.updateStatus}`,
      )
      .addButton((button) =>
        button.setButtonText("Issue").onClick(() => {
          window.open(
            "https://github.com/hawaka6667-dev/obsidian-canvas-search/issues",
            "_blank",
            "noopener",
          );
        }),
      )
      .addButton((button) =>
        button.setButtonText("Check update").onClick(async () => {
          button.setDisabled(true);
          const result = await this.plugin.checkForUpdates(true);
          this.updateStatus = result;
          this.display();
        }),
      );

    new Setting(containerEl)
      .setName("Search batch size")
      .setDesc("Nodes processed before yielding control back to Obsidian. Lower values keep large canvases more responsive.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.searchBatchSize))
          .onChange(async (value) => {
            this.plugin.settings.searchBatchSize = this.toBoundedInteger(value, 5, 100, 20);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Maximum file size")
      .setDesc("Skip Markdown cards larger than this many KB so one file cannot stall a search.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.maxFileSizeKb))
          .onChange(async (value) => {
            this.plugin.settings.maxFileSizeKb = this.toBoundedInteger(value, 64, 4096, 512);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Maximum highlighted nodes")
      .setDesc("Cap visual outlines and text ranges to protect performance on very large canvases.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.maxHighlightNodes))
          .onChange(async (value) => {
            this.plugin.settings.maxHighlightNodes = this.toBoundedInteger(value, 20, 1000, 250);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Maximum matches")
      .setDesc("Stop collecting results after this many occurrences to bound memory use.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.maxMatches))
          .onChange(async (value) => {
            this.plugin.settings.maxMatches = this.toBoundedInteger(
              value,
              100,
              50000,
              5000,
            );
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Defaults")
      .setDesc("Restore the recommended search, file, highlight, and match limits.")
      .addButton((button) =>
        button.setButtonText("Default").onClick(async () => {
          this.plugin.settings = { ...DEFAULT_SETTINGS };
          await this.plugin.saveSettings();
          this.display();
        }),
      );

  }

  private toBoundedInteger(
    value: string,
    minimum: number,
    maximum: number,
    fallback: number,
  ): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed)
      ? Math.min(maximum, Math.max(minimum, parsed))
      : fallback;
  }
}

export async function checkLatestRelease(
  currentVersion: string,
): Promise<{ version: string; url: string } | null> {
  let release: ReleaseResponse | undefined;
  try {
    const response = await requestUrl({
      url: "https://api.github.com/repos/hawaka6667-dev/obsidian-canvas-search/releases/latest",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Obsidian-Canvas-Search",
      },
      throw: false,
    });
    if (response.status >= 200 && response.status < 300) {
      release = response.json as ReleaseResponse;
    }
  } catch {
    // The raw repository manifest remains usable when the API rate limit is exhausted.
  }

  if (!release?.tag_name) {
    const response = await requestUrl({
      url: "https://raw.githubusercontent.com/hawaka6667-dev/obsidian-canvas-search/main/manifest.json",
      throw: false,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Update check failed with HTTP ${response.status}.`);
    }
    release = response.json as ReleaseResponse;
  }

  const version = (release.tag_name ?? release.version)?.replace(/^v/, "") ?? "";
  if (!version) throw new Error("The GitHub release did not contain a version.");
  if (compareVersions(version, currentVersion) <= 0) return null;
  return {
    version,
    url:
      release.html_url ??
      "https://github.com/hawaka6667-dev/obsidian-canvas-search/releases",
  };
}

export function showUpdateNotice(version: string, url: string): void {
  new Notice(`Canvas Search ${version} is available. Open Settings to visit the release.`);
  console.info("Canvas Search update available:", version, url);
}
