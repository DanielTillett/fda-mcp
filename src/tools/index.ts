/**
 * Tool registry and management for FDA MCP Server
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BaseTool } from './base.js';
import { FdaInfoTool } from './fda-info.js';
import { ResolveDrugTool } from './resolve-drug.js';
import { GetLabelSectionsTool, CompareLabelsTool } from './label-tools.js';
import { SummariseAdverseEventsTool } from './faers-summary.js';
import { GetApprovalHistoryTool } from './approval-history.js';
import { logger } from '../logging/index.js';

export interface ToolRegistry {
  tools: Map<string, BaseTool>;
  register(tool: BaseTool): void;
  registerAll(server: McpServer): void;
  get(name: string): BaseTool | undefined;
  getStats(): Record<string, unknown>;
  clearCaches(requestId?: string): void;
}

export class FdaToolRegistry implements ToolRegistry {
  public tools: Map<string, BaseTool>;

  constructor() {
    this.tools = new Map();
    this.initializeTools();
  }

  private initializeTools(): void {
    // Register unified compatibility tool + focused oncology/pharma research tools
    this.register(new FdaInfoTool());
    this.register(new ResolveDrugTool());
    this.register(new GetLabelSectionsTool());
    this.register(new CompareLabelsTool());
    this.register(new SummariseAdverseEventsTool());
    this.register(new GetApprovalHistoryTool());

    logger.info('Tool registry initialized', {
      toolCount: this.tools.size,
      tools: Array.from(this.tools.keys())
    }, {
      component: 'TOOL_REGISTRY'
    });
  }

  public register(tool: BaseTool): void {
    const toolName = tool.getName();

    if (this.tools.has(toolName)) {
      logger.warn(`Tool ${toolName} is already registered, overwriting`, {
        toolName
      }, {
        component: 'TOOL_REGISTRY'
      });
    }

    this.tools.set(toolName, tool);

    logger.debug('Tool registered', {
      toolName,
      description: tool.getDescription()
    }, {
      component: 'TOOL_REGISTRY'
    });
  }

  public registerAll(server: McpServer): void {
    const registeredTools: string[] = [];
    const failedTools: string[] = [];

    for (const [name, tool] of this.tools) {
      try {
        tool.register(server);
        registeredTools.push(name);

        logger.debug('Tool registered with MCP server', {
          toolName: name
        }, {
          component: 'TOOL_REGISTRY'
        });
      } catch (error) {
        failedTools.push(name);

        logger.error(`Failed to register tool ${name}`, error as Error, {
          component: 'TOOL_REGISTRY',
          operation: 'registerAll'
        });
      }
    }

    logger.info('Tools registration completed', {
      registered: registeredTools,
      failed: failedTools,
      totalCount: this.tools.size
    }, {
      component: 'TOOL_REGISTRY'
    });

    if (failedTools.length > 0) {
      throw new Error(`Failed to register tools: ${failedTools.join(', ')}`);
    }
  }

  public get(name: string): BaseTool | undefined {
    return this.tools.get(name);
  }

  public getStats(): Record<string, unknown> {
    const stats = {
      toolCount: this.tools.size,
      tools: {} as Record<string, unknown>
    };

    for (const [name, tool] of this.tools) {
      try {
        // Get tool-specific stats if available
        if ('getStats' in tool && typeof tool.getStats === 'function') {
          stats.tools[name] = tool.getStats();
        } else {
          stats.tools[name] = {
            name: tool.getName(),
            description: tool.getDescription()
          };
        }
      } catch (error) {
        logger.error(`Failed to get stats for tool ${name}`, error as Error, {
          component: 'TOOL_REGISTRY',
          operation: 'getStats'
        });

        stats.tools[name] = { error: 'Failed to get stats' };
      }
    }

    return stats;
  }

  public clearCaches(requestId?: string): void {
    let clearedCount = 0;

    for (const [name, tool] of this.tools) {
      try {
        // Clear cache if tool supports it
        if ('clearCache' in tool && typeof tool.clearCache === 'function') {
          tool.clearCache(requestId);
          clearedCount++;
        }
      } catch (error) {
        logger.error(`Failed to clear cache for tool ${name}`, error as Error, {
          component: 'TOOL_REGISTRY',
          requestId,
          operation: 'clearCaches'
        });
      }
    }

    logger.info('Tool caches cleared', {
      clearedCount,
      totalTools: this.tools.size
    }, {
      component: 'TOOL_REGISTRY',
      requestId
    });
  }

  public dispose(): void {
    // Clean up resources
    for (const [name, tool] of this.tools) {
      try {
        // Call dispose if tool supports it
        if ('dispose' in tool && typeof tool.dispose === 'function') {
          tool.dispose();
        }
      } catch (error) {
        logger.error(`Failed to dispose tool ${name}`, error as Error, {
          component: 'TOOL_REGISTRY',
          operation: 'dispose'
        });
      }
    }

    this.tools.clear();

    logger.info('Tool registry disposed', {}, {
      component: 'TOOL_REGISTRY'
    });
  }
}

// Create singleton instance
export const toolRegistry = new FdaToolRegistry();

// Export tool classes for direct use
export { FdaInfoTool } from './fda-info.js';
export { ResolveDrugTool } from './resolve-drug.js';
export { GetLabelSectionsTool, CompareLabelsTool } from './label-tools.js';
export { SummariseAdverseEventsTool } from './faers-summary.js';
export { GetApprovalHistoryTool } from './approval-history.js';
export { BaseTool } from './base.js';

// Utility functions
export async function registerDefaultTools(server: McpServer): Promise<void> {
  try {
    // Import settings manager (done here to avoid circular dependencies)
    const { settingsManager } = await import('../config/settings.js');
    const settings = settingsManager.getSettings();

    if (!settings.features.tools.enabled) {
      logger.info('Tools are disabled in configuration', {}, {
        component: 'TOOL_REGISTRY'
      });
      return;
    }

    const enabledTools = settingsManager.getEnabledTools();
    logger.info('Registering enabled tools', {
      enabledTools: enabledTools,
      totalAvailable: toolRegistry.tools.size
    }, {
      component: 'TOOL_REGISTRY'
    });

    // Register only enabled tools
    if (enabledTools.includes('fda_info')) {
      toolRegistry.registerAll(server);
    }
  } catch (error) {
    logger.error('Failed to load settings for tools, registering all tools', error as Error, {
      component: 'TOOL_REGISTRY'
    });
    toolRegistry.registerAll(server);
  }
}
