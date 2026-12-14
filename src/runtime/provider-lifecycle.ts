export type RuntimeState = "running" | "stopped" | "unknown";

export interface ProviderRuntimeController {
  status(): Promise<RuntimeState>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ProviderLifecycleOptions {
  readonly startupTimeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly idleStopMs?: number;
  readonly autoStop?: boolean;
  readonly autoStopOnlyIfStartedBySupervisor?: boolean;
}

export interface ProviderLifecycleStatus {
  readonly state: RuntimeState;
  readonly activeRequests: number;
  readonly startedBySupervisor: boolean;
  readonly lastUsedAt?: string;
}

export type ProviderHealthProbe = () => Promise<boolean>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ProviderLifecycleSupervisor {
  private activeRequests = 0;
  private startedBySupervisor = false;
  private lastUsedAtMs?: number;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private startPromise?: Promise<void>;

  private readonly startupTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly idleStopMs: number;
  private readonly autoStop: boolean;
  private readonly autoStopOnlyIfStartedBySupervisor: boolean;

  constructor(
    private readonly controller: ProviderRuntimeController,
    private readonly healthProbe: ProviderHealthProbe,
    options: ProviderLifecycleOptions = {}
  ) {
    this.startupTimeoutMs = options.startupTimeoutMs ?? 120_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.idleStopMs = options.idleStopMs ?? 15 * 60_000;
    this.autoStop = options.autoStop ?? true;
    this.autoStopOnlyIfStartedBySupervisor =
      options.autoStopOnlyIfStartedBySupervisor ?? true;
  }

  async ensureReady(): Promise<void> {
    if (await this.safeHealth()) {
      return;
    }

    if (!this.startPromise) {
      this.startPromise = this.startAndWait().finally(() => {
        this.startPromise = undefined;
      });
    }
    await this.startPromise;
  }

  async withReady<T>(operation: () => Promise<T>): Promise<T> {
    this.cancelIdleStop();
    this.activeRequests += 1;
    try {
      await this.ensureReady();
      this.touch();
      return await operation();
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
      this.touch();
      this.scheduleIdleStop();
    }
  }

  async stopIfIdle(): Promise<boolean> {
    if (!this.autoStop || this.activeRequests > 0) {
      return false;
    }
    if (
      this.autoStopOnlyIfStartedBySupervisor &&
      !this.startedBySupervisor
    ) {
      return false;
    }
    if (!this.lastUsedAtMs || Date.now() - this.lastUsedAtMs < this.idleStopMs) {
      return false;
    }

    const state = await this.controller.status();
    if (state !== "running") {
      this.startedBySupervisor = false;
      return false;
    }

    await this.controller.stop();
    this.startedBySupervisor = false;
    return true;
  }

  async status(): Promise<ProviderLifecycleStatus> {
    return {
      state: await this.controller.status(),
      activeRequests: this.activeRequests,
      startedBySupervisor: this.startedBySupervisor,
      ...(this.lastUsedAtMs
        ? { lastUsedAt: new Date(this.lastUsedAtMs).toISOString() }
        : {})
    };
  }

  dispose(): void {
    this.cancelIdleStop();
  }

  private async startAndWait(): Promise<void> {
    const before = await this.controller.status();
    if (before !== "running") {
      try {
        await this.controller.start();
        this.startedBySupervisor = true;
      } catch (error) {
        throw new Error(
          `KNOWLEDGE_PROVIDER_START_FAILED:${
            error instanceof Error ? error.message : "unknown"
          }`
        );
      }
    }

    const deadline = Date.now() + this.startupTimeoutMs;
    while (Date.now() <= deadline) {
      if (await this.safeHealth()) {
        return;
      }
      await sleep(this.pollIntervalMs);
    }

    throw new Error("KNOWLEDGE_PROVIDER_UNAVAILABLE:startup-timeout");
  }

  private async safeHealth(): Promise<boolean> {
    try {
      return await this.healthProbe();
    } catch {
      return false;
    }
  }

  private touch(): void {
    this.lastUsedAtMs = Date.now();
  }

  private scheduleIdleStop(): void {
    this.cancelIdleStop();
    if (!this.autoStop || this.activeRequests > 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      void this.stopIfIdle();
    }, this.idleStopMs);
  }

  private cancelIdleStop(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }
}
