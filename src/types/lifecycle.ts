export interface ServerCapabilities {
  [x: string]: unknown;
  tools?: {
    listChanged?: boolean;
  };
  prompts?: {
    listChanged?: boolean;
  };
  resources?: {
    subscribe?: boolean;
    listChanged?: boolean;
  };
  logging?: Record<string, unknown>;
  completions?: Record<string, unknown>;
  experimental?: {
    progressNotifications?: boolean;
    cancellationSupport?: boolean;
    extendedMetadata?: boolean;
  };
}

export type ConnectionState = 'disconnected' | 'initializing' | 'initialized' | 'ready';

export interface LifecycleManager {
  getConnectionState(): ConnectionState;
  updateConnectionState(newState: ConnectionState): void;
  getServerCapabilities(): ServerCapabilities;
}
