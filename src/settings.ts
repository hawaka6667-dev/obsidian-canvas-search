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
      .setName("About Canvas Search")
      .setDesc(
        `Version ${this.plugin.manifest.version} · ${this.plugin.manifest.author ?? "Unknown author"}`,
      );

    new Setting(containerEl)
      .setName("Repository")
      .setDesc("View and report issues for Canvas Search.")
      .addButton((button) =>
        button.setButtonText("Open issues").onClick(() => {
          window.open(
            "https://github.com/hawaka6667-dev/obsidian-canvas-search/issues",
            "_blank",
            "noopener",
          );
        }),
      );

    new Setting(containerEl)
      .setName("Check for updates")
      .setDesc(this.updateStatus)
      .addButton((button) =>
        button.setButtonText("Check now").onClick(async () => {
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
      .setName("Check for updates on startup")
      .setDesc("Query the public GitHub release once when Obsidian starts.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.checkUpdatesOnStartup)
          .onChange(async (value) => {
            this.plugin.settings.checkUpdatesOnStartup = value;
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
  const response = await requestUrl({
    url: "https://api.github.com/repos/hawaka6667-dev/obsidian-canvas-search/releases/latest",
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Obsidian-Canvas-Search",
    },
  });
  const release = response.json as ReleaseResponse;
  const version = release.tag_name?.replace(/^v/, "") ?? "";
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
