import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';
import { OwnershipError, ValidationError } from '../../shared/errors/agent.error.js';
import { logger } from '../../shared/logger/logger.js';

export interface Identifiable {
  [key: string]: unknown;
}

export abstract class JsonBaseRepository<T extends Identifiable, ID extends string = string> {
  protected items: Map<ID, T> = new Map();
  protected readonly entityName: string;
  protected readonly idField: keyof T;
  protected readonly fixtureFileName?: string;
  protected readonly schema?: z.ZodType<T, any, any>;
  private isLoaded: boolean = false;

  constructor(
    entityName: string,
    idField: keyof T,
    fixtureFileName?: string,
    schema?: z.ZodType<T, any, any>
  ) {
    this.entityName = entityName;
    this.idField = idField;
    this.fixtureFileName = fixtureFileName;
    this.schema = schema;
    this.loadFromFixture();
  }

  public get loaded(): boolean {
    return this.isLoaded;
  }

  /**
   * Loads and validates test fixture JSON if available.
   * Gracefully ignores missing files and rejects malformed entries.
   */
  public loadFromFixture(): void {
    if (!this.fixtureFileName) {
      this.isLoaded = true;
      return;
    }

    try {
      const fixturePath = path.resolve(process.cwd(), 'test-data', this.fixtureFileName);
      if (fs.existsSync(fixturePath)) {
        const raw = fs.readFileSync(fixturePath, 'utf-8');
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch (parseErr) {
          logger.error({ entityName: this.entityName, err: parseErr }, 'Malformed JSON in test fixture file, starting empty');
          this.isLoaded = true;
          return;
        }

        if (Array.isArray(parsed)) {
          this.items.clear();
          for (const rawItem of parsed) {
            let item: T = rawItem as T;
            if (this.schema) {
              const parseResult = this.schema.safeParse(rawItem);
              if (!parseResult.success) {
                logger.warn(
                  { entityName: this.entityName, errors: parseResult.error.format() },
                  'Skipping invalid fixture record failing Zod validation'
                );
                continue;
              }
              item = parseResult.data;
            }

            const id = item[this.idField as string] as ID;
            if (id) {
              this.items.set(id, item);
            }
          }
        }
      }
      this.isLoaded = true;
    } catch (err) {
      logger.warn({ entityName: this.entityName, err }, 'Failed to load JSON test fixture, starting with empty store');
      this.isLoaded = true;
    }
  }

  /**
   * Resets repository to fixture state (useful in test teardown/setup).
   */
  public reset(): void {
    this.items.clear();
    this.loadFromFixture();
  }

  /**
   * Multi-user isolation enforcement:
   * Verifies that caller owns the resource.
   * Administrative access is explicitly audited and strictly requires 'ADMIN' role with '*' scope.
   */
  protected assertOwnership(entity: T, context?: RepositoryContext): void {
    if (!context?.authContext) {
      return; // Internal / system call without auth context
    }

    const authContext = context.authContext;
    if (authContext.role === 'ADMIN') {
      const hasAdminScope =
        authContext.consentedScopes.includes('*') ||
        authContext.consentedScopes.includes('admin:access');

      if (hasAdminScope) {
        logger.warn(
          { adminUserId: authContext.userId, entityName: this.entityName },
          `Privileged administrative access audited for entity: ${this.entityName}`
        );
        return; // Authorized admin bypass
      } else {
        logger.warn(
          { adminUserId: authContext.userId, entityName: this.entityName },
          'Admin user lacks administrative scope (* or admin:access)'
        );
      }
    }

    const entityUserId = (entity as Record<string, unknown>).userId as string | undefined;
    if (entityUserId && entityUserId !== authContext.userId) {
      throw new OwnershipError(
        `Ownership assertion failed for ${this.entityName}: caller '${authContext.userId}' cannot access resource owned by '${entityUserId}'`
      );
    }
  }

  public async findById(id: ID, context?: RepositoryContext): Promise<T | null> {
    const item = this.items.get(id);
    if (!item) return null;
    this.assertOwnership(item, context);
    return JSON.parse(JSON.stringify(item)) as T;
  }

  public async findOne(predicate: (item: T) => boolean, context?: RepositoryContext): Promise<T | null> {
    for (const item of this.items.values()) {
      if (predicate(item)) {
        this.assertOwnership(item, context);
        return JSON.parse(JSON.stringify(item)) as T;
      }
    }
    return null;
  }

  public async findMany(predicate?: (item: T) => boolean, context?: RepositoryContext): Promise<T[]> {
    const results: T[] = [];
    for (const item of this.items.values()) {
      if (!predicate || predicate(item)) {
        // Only include items owned by caller if user-scoped
        if (context?.authContext && context.authContext.role !== 'ADMIN') {
          const entityUserId = (item as Record<string, unknown>).userId as string | undefined;
          if (entityUserId && entityUserId !== context.authContext.userId) {
            continue; // Skip without throwing in a query filter
          }
        }
        results.push(JSON.parse(JSON.stringify(item)) as T);
      }
    }
    return results;
  }

  public async save(entity: T, context?: RepositoryContext): Promise<T> {
    // 1. Zod schema validation on write
    let validatedEntity: T = entity;
    if (this.schema) {
      const parseResult = this.schema.safeParse(entity);
      if (!parseResult.success) {
        throw new ValidationError(`Validation failed for ${this.entityName}: ${parseResult.error.message}`, parseResult.error.issues);
      }
      validatedEntity = parseResult.data;
    }

    const id = validatedEntity[this.idField as string] as ID;

    // 2. Prevent ownership hijacking and check existing record ownership
    const existing = this.items.get(id);
    if (existing) {
      this.assertOwnership(existing, context);
      const existingUserId = (existing as Record<string, unknown>).userId as string | undefined;
      const incomingUserId = (validatedEntity as Record<string, unknown>).userId as string | undefined;

      if (existingUserId && incomingUserId && existingUserId !== incomingUserId) {
        throw new OwnershipError(
          `Illegal ownership transfer for ${this.entityName}: cannot change owner from '${existingUserId}' to '${incomingUserId}'`
        );
      }
    }

    // 3. Assert ownership on incoming entity
    this.assertOwnership(validatedEntity, context);

    this.items.set(id, JSON.parse(JSON.stringify(validatedEntity)));
    return JSON.parse(JSON.stringify(validatedEntity)) as T;
  }

  public async delete(id: ID, context?: RepositoryContext): Promise<boolean> {
    const existing = this.items.get(id);
    if (!existing) return false;
    this.assertOwnership(existing, context);
    return this.items.delete(id);
  }

  public count(): number {
    return this.items.size;
  }
}
