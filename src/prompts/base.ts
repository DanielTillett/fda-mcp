/**
 * Base prompt class with hybrid registration for FDA MCP Server
 */

import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type GetPromptResult,
  ListPromptsRequestSchema,
  GetPromptRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import {
  PromptDefinition,
  PromptExecutionResult,
  LegacyPromptSchema
} from '../types/index.js';
import { createRequestId, sanitizeError } from '../types/schemas.js';

type PromptArgs = Record<string, z.ZodString | z.ZodOptional<z.ZodString>>;
const promptInstances = new WeakMap<McpServer['server'], Map<string, BasePrompt>>();

/**
 * Abstract base class for all FDA MCP prompts with hybrid registration
 */
export abstract class BasePrompt<TParams = unknown> {
  protected promptName: string;
  protected description: string;
  protected argsSchema: PromptArgs;

  constructor(
    promptName: string,
    description: string,
    argsSchema: PromptArgs
  ) {
    this.promptName = promptName;
    this.description = description;
    this.argsSchema = argsSchema;
  }

  /**
   * Get the prompt definition for modern MCP
   */
  getPromptDefinition(): PromptDefinition {
    return {
      name: this.promptName,
      description: this.description,
      argsSchema: this.argsSchema
    };
  }

  /**
   * Get the legacy prompt schema for compatibility
   */
  getLegacyPromptSchema(): LegacyPromptSchema {
    return {
      name: this.promptName,
      description: this.description,
      arguments: Object.entries(this.argsSchema).map(([name, schema]) => ({
        name,
        description: schema.description || `${name} parameter`,
        required: !schema.isOptional()
      }))
    };
  }

  /**
   * Register this prompt with hybrid approach
   */
  register(server: McpServer): void {
    if (typeof server.registerPrompt !== 'function') {
      this.registerLegacy(server);
      return;
    }

    const execute = async (args: unknown): Promise<GetPromptResult> => ({
      ...await this.safeExecute(args)
    });
    server.registerPrompt(this.promptName, {
      description: this.description,
      argsSchema: this.argsSchema
    }, execute);
  }

  /**
   * Legacy API registration
   */
  private registerLegacy(server: McpServer): void {
    const underlyingServer = server.server;
    if (!underlyingServer) return;

    try {
      let prompts = promptInstances.get(underlyingServer);
      if (!prompts) {
        const registry = new Map<string, BasePrompt>();
        underlyingServer.setRequestHandler(ListPromptsRequestSchema, () => ({
          prompts: Array.from(registry.values(), prompt => prompt.getLegacyPromptSchema())
        }));
        underlyingServer.setRequestHandler(GetPromptRequestSchema, async ({ params }) => {
          const prompt = registry.get(params.name);
          if (!prompt) throw new Error(`Prompt not found: ${params.name}`);
          return { ...await prompt.safeExecute(params.arguments || {}) };
        });
        prompts = registry;
        promptInstances.set(underlyingServer, prompts);
      }
      prompts.set(this.promptName, this);
    } catch (error) {
      this.log('warn', `Legacy prompt registration failed for ${this.promptName}`, { error });
    }
  }

  /**
   * Safely execute the prompt with error handling and validation
   */
  private async safeExecute(params: unknown): Promise<PromptExecutionResult> {
    const requestId = createRequestId();

    try {
      // Validate parameters
      const validatedParams = this.validateParams(params);

      // Execute the prompt
      return await this.execute(validatedParams, requestId);

    } catch (error) {
      const sanitized = sanitizeError(error);

      // Return error as a prompt result
      return {
        description: `Error in ${this.promptName}: ${sanitized.message}`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Error executing prompt "${this.promptName}": ${sanitized.message}`
            }
          }
        ]
      };
    }
  }

  /**
   * Validate prompt parameters using the schema
   */
  protected validateParams(params: unknown): TParams {
    if (!params || typeof params !== 'object') {
      throw new Error('Parameters must be an object');
    }

    const validated: Record<string, unknown> = {};

    for (const [key, schema] of Object.entries(this.argsSchema)) {
      const value = (params as Record<string, unknown>)[key];
      const result = schema.safeParse(value);

      if (!result.success) {
        const errors = result.error.errors.map(err => err.message).join(', ');
        throw new Error(`Parameter '${key}' validation failed: ${errors}`);
      }

      validated[key] = result.data;
    }

    return validated as TParams;
  }

  /**
   * Abstract method to be implemented by concrete prompts
   */
  protected abstract execute(
    params: TParams,
    requestId: string
  ): Promise<PromptExecutionResult>;

  /**
   * Log prompt execution for debugging
   */
  protected log(level: 'info' | 'error' | 'warn' | 'debug', message: string, data?: unknown): void {
    const timestamp = new Date().toISOString();
    const logEntry = {
      timestamp,
      level,
      prompt: this.promptName,
      message,
      data
    };

    // Use stderr for all logging to avoid interfering with JSON-RPC
    process.stderr.write(JSON.stringify(logEntry) + '\n');
  }

  /**
   * Create a standard prompt result
   */
  protected createPromptResult(
    description: string,
    promptText: string
  ): PromptExecutionResult {
    return {
      description,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: promptText
          }
        }
      ]
    };
  }

  /**
   * Get prompt name
   */
  getName(): string {
    return this.promptName;
  }

  /**
   * Get prompt description
   */
  getDescription(): string {
    return this.description;
  }

  /**
   * Get prompt arguments schema
   */
  getArgsSchema(): PromptArgs {
    return this.argsSchema;
  }
}