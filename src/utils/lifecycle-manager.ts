/**
 * MCP Lifecycle Manager for FDA MCP Server
 * Implements MCP 2025-06-18 lifecycle specification compliance
 */

import { logger } from '../logging/index.js';
import {
  ServerCapabilities,
  ConnectionState,
  LifecycleManager
} from '../types/lifecycle.js';

export class FdaLifecycleManager implements LifecycleManager {
  private connectionState: ConnectionState = 'disconnected';

  constructor() {
    this.updateConnectionState('disconnected');
  }

  public getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  public updateConnectionState(newState: ConnectionState): void {
    const previousState = this.connectionState;
    this.connectionState = newState;

    logger.info('Connection state changed', {
      previousState,
      newState,
      timestamp: new Date().toISOString()
    }, {
      component: 'LIFECYCLE_MANAGER'
    });
  }

  public getServerCapabilities(): ServerCapabilities {
    return {
      tools: {
        listChanged: true
      },
      prompts: {
        listChanged: true
      },
      resources: {
        subscribe: true,
        listChanged: true
      },
      logging: {},
      completions: {},
      experimental: {
        progressNotifications: true,
        cancellationSupport: true,
        extendedMetadata: true
      }
    };
  }
}
