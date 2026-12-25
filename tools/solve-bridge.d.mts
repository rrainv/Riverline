export declare const settings: {
  readonly enabled: boolean;
  readonly spots: number;
  readonly seeds: readonly number[];
  readonly shard: number;
  readonly shards: number;
};
export declare function savedSolver(): {
  readonly count: { saved: number; solved: number; stale: number };
  readonly stamp: string;
  call(command: string, args?: unknown): Promise<unknown>;
  stop(): void;
};
export declare function clearFaults(): void;
export declare function keepFault(fault: unknown): void;
