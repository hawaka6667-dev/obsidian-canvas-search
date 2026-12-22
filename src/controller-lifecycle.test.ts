import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  Component: class {
    unload(): void {
      (
        this as unknown as {
          onunload: () => void;
        }
      ).onunload();
    }
  },
  Notice: class {},
  TFile: class {},
  setIcon: () => undefined,
}));

import { CanvasSearchController } from "./search-controller";
import type { SearchMatch } from "./search";
import type { CanvasRuntime } from "./types";
import type { CanvasSearchSettings } from "./settings";

interface WorkerFixture {
  terminate: ReturnType<typeof vi.fn>;
}

interface ObserverFixture {
  callback: MutationCallback;
  disconnect: ReturnType<typeof vi.fn>;
  observe: ReturnType<typeof vi.fn>;
  takeRecords: ReturnType<typeof vi.fn>;
}

interface WindowFixture {
  Blob: typeof Blob;
  MutationObserver: typeof MutationObserver;
  URL: {
    createObjectURL: ReturnType<typeof vi.fn>;
    revokeObjectURL: ReturnType<typeof vi.fn>;
  };
  Worker: new (url: string) => Worker;
  clearTimeout: ReturnType<typeof vi.fn>;
  setTimeout: ReturnType<typeof vi.fn>;
}

interface ControllerInternals {
  observeCanvas: () => void;
  runRegexWorker: (
    query: string,
    targets: Array<{ id: string; kind: "node"; label: string; text: string }>,
    requestId: number,
    maximumMatches: number,
  ) => Promise<SearchMatch[]>;
  yieldToMain: (requestId: number) => Promise<void>;
}

const settings = {
  searchBatchSize: 20,
  maxMatches: 100,
  maxHighlightNodes: 100,
  maxFileSizeKb: 1024,
} as CanvasSearchSettings;

function createFixture(): {
  controller: CanvasSearchController;
  internals: ControllerInternals;
  ownerWindow: WindowFixture;
  workers: WorkerFixture[];
  observers: ObserverFixture[];
  wrapperEl: HTMLElement;
} {
  const workers: WorkerFixture[] = [];
  const observers: ObserverFixture[] = [];
  class FakeMutationObserver {
    disconnect = vi.fn();
    observe = vi.fn();
    takeRecords = vi.fn(() => []);

    constructor(callback: MutationCallback) {
      observers.push({
        callback,
        disconnect: this.disconnect,
        observe: this.observe,
        takeRecords: this.takeRecords,
      });
    }
  }
  class FakeWorker {
    terminate = vi.fn();

    constructor() {
      workers.push(this);
    }

    postMessage(): void {}
  }

  const ownerWindow: WindowFixture = {
    Blob,
    MutationObserver:
      FakeMutationObserver as unknown as typeof MutationObserver,
    URL: {
      createObjectURL: vi.fn(() => "blob:canvas-search"),
      revokeObjectURL: vi.fn(),
    },
    Worker: FakeWorker as unknown as new (url: string) => Worker,
    clearTimeout: vi.fn(),
    setTimeout: vi.fn(() => 42),
  };
  const documentElement = {} as HTMLElement;
  const wrapperParent = {
    parentNode: documentElement,
  } as unknown as HTMLElement;
  const ownerDocument = {
    defaultView: ownerWindow,
    documentElement,
  } as unknown as Document;
  const wrapperEl = {
    contains: () => false,
    parentNode: wrapperParent,
    ownerDocument,
    isConnected: true,
    querySelector: () => null,
  } as unknown as HTMLElement;
  const canvas = {
    nodes: new Map(),
    edges: new Map(),
    wrapperEl,
    selectOnly: vi.fn(),
    zoomToSelection: vi.fn(),
  } as CanvasRuntime;
  const controller = new CanvasSearchController(
    {} as never,
    canvas,
    settings,
  );

  return {
    controller,
    internals: controller as unknown as ControllerInternals,
    ownerWindow,
    workers,
    observers,
    wrapperEl,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Canvas search controller lifecycle", () => {
  it("terminates an active regex Worker when the controller unloads", async () => {
    const { controller, internals, ownerWindow, workers } = createFixture();
    const result = internals.runRegexWorker(
      "alpha",
      [{ id: "1", kind: "node", label: "Node", text: "alpha" }],
      1,
      100,
    );
    const rejected = expect(result).rejects.toThrow("Search cancelled");

    controller.unload();

    await rejected;
    expect(controller.isDisposed()).toBe(true);
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    expect(ownerWindow.URL.revokeObjectURL).toHaveBeenCalledWith(
      "blob:canvas-search",
    );
    expect(ownerWindow.clearTimeout).toHaveBeenCalledWith(42);
  });

  it("releases pending main-thread yields during unload", async () => {
    const { controller, internals, ownerWindow } = createFixture();
    const result = internals.yieldToMain(1);
    const rejected = expect(result).rejects.toThrow("Search cancelled");

    controller.unload();

    await rejected;
    expect(ownerWindow.clearTimeout).toHaveBeenCalledWith(42);
  });

  it("switches observation from detached to reattached Canvas wrappers", () => {
    const { controller, internals, observers, wrapperEl } = createFixture();
    internals.observeCanvas();
    expect(observers).toHaveLength(2);

    Object.defineProperty(wrapperEl, "isConnected", {
      configurable: true,
      value: false,
    });
    observers[1]?.callback([], observers[1] as unknown as MutationObserver);
    expect(observers).toHaveLength(3);
    expect(observers[0]?.disconnect).toHaveBeenCalled();
    expect(observers[1]?.disconnect).toHaveBeenCalled();

    Object.defineProperty(wrapperEl, "isConnected", {
      configurable: true,
      value: true,
    });
    observers[2]?.callback([], observers[2] as unknown as MutationObserver);
    expect(observers).toHaveLength(5);

    controller.unload();
    expect(observers[2]?.disconnect).toHaveBeenCalled();
    expect(observers[3]?.disconnect).toHaveBeenCalled();
    expect(observers[4]?.disconnect).toHaveBeenCalled();
  });
});
