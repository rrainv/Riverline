export declare const settings: { readonly server: string | undefined; readonly spots: number; readonly seed: number };
export declare function startServer(): { call(command: string, args?: unknown): Promise<unknown>; stop(): void };
export declare function clearFaults(): void;
export declare function keepFault(fault: unknown): void;
