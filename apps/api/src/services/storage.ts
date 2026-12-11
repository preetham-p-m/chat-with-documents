import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { config } from '../config';

export interface StorageAdapter {
  init(): Promise<void>;
  write(key: string, buffer: Buffer): Promise<void>;
  readBuffer(key: string): Promise<Buffer>;
  readStream(key: string): Readable;
  exists(key: string): Promise<boolean>;
  deleteAll(keys: string[]): Promise<void>;
}

export class LocalStorageAdapter implements StorageAdapter {
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafe(key: string): string {
    const normalized = key.replace(/^\/+/, '');
    if (!normalized || normalized.includes('\0')) {
      throw new Error('Invalid storage key.');
    }
    const target = path.resolve(this.rootDir, normalized);
    const rootWithSep = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
    if (!target.startsWith(rootWithSep)) {
      throw new Error('Path traversal rejected in storage key.');
    }
    return target;
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.rootDir, { recursive: true });
  }

  async write(key: string, buffer: Buffer): Promise<void> {
    const target = this.resolveSafe(key);
    const dir = path.dirname(target);
    await fsp.mkdir(dir, { recursive: true });

    // Atomic temp-write + rename so partial reads cannot happen
    const tmpPath = `${target}.${crypto.randomUUID()}.tmp`;
    try {
      await fsp.writeFile(tmpPath, buffer);
      await fsp.rename(tmpPath, target);
    } catch (err) {
      await fsp.rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async readBuffer(key: string): Promise<Buffer> {
    const target = this.resolveSafe(key);
    return fsp.readFile(target);
  }

  readStream(key: string): Readable {
    const target = this.resolveSafe(key);
    return fs.createReadStream(target);
  }

  async exists(key: string): Promise<boolean> {
    const target = this.resolveSafe(key);
    try {
      await fsp.access(target, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async deleteAll(keys: string[]): Promise<void> {
    const dirsToCheck = new Set<string>();
    for (const key of keys) {
      const target = this.resolveSafe(key);
      await fsp.rm(target, { force: true });
      dirsToCheck.add(path.dirname(target));
    }

    // Best-effort prune empty parent directories inside rootDir
    const sortedDirs = [...dirsToCheck].sort((a, b) => b.length - a.length);
    for (const dir of sortedDirs) {
      let current = dir;
      while (current.length > this.rootDir.length && current.startsWith(this.rootDir)) {
        try {
          const entries = await fsp.readdir(current);
          if (entries.length === 0) {
            await fsp.rmdir(current);
            current = path.dirname(current);
          } else {
            break;
          }
        } catch {
          break;
        }
      }
    }
  }
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'document';
}

export function buildStorageKey(
  userId: string,
  documentId: string,
  versionNumber: number,
  sha256: string,
  filename: string,
): string {
  const safeName = sanitizeFilename(filename);
  return `users/${userId}/docs/${documentId}/v${versionNumber}/${sha256.slice(0, 16)}-${safeName}`;
}

export const storage: StorageAdapter = new LocalStorageAdapter(config.STORAGE_DIR);
