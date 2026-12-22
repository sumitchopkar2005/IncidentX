export interface WorkerState {
  running: boolean;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastDurationMs: number | null;
  lastProcessed: number;
}

export const slaWorkerState: WorkerState = {
  running: false,
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastDurationMs: null,
  lastProcessed: 0,
};

export const emailWorkerState: WorkerState = {
  running: false,
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastDurationMs: null,
  lastProcessed: 0,
};

export const startedAt = new Date();
