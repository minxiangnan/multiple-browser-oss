import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class JsonFileStore<T> {
  private persistedJson?: string;

  constructor(
    private readonly filePath: string,
    private readonly defaultValue: T
  ) {}

  read(): T {
    this.persistedJson = undefined;
    if (!existsSync(this.filePath)) {
      return cloneValue(this.defaultValue);
    }

    const contents = readFileSync(this.filePath, 'utf8');
    try {
      const value = JSON.parse(contents) as T;
      if (value === null || typeof value !== typeof this.defaultValue || Array.isArray(value) !== Array.isArray(this.defaultValue)) {
        throw new Error('Unexpected JSON root type');
      }
      this.persistedJson = contents;
      return value;
    } catch {
      this.backupCorruptFile();
      return cloneValue(this.defaultValue);
    }
  }

  write(value: T): void {
    const contents = `${JSON.stringify(value, null, 2)}\n`;
    if (contents === this.persistedJson) {
      return;
    }
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    writeFileSync(tempPath, contents, 'utf8');
    renameSync(tempPath, this.filePath);
    this.persistedJson = contents;
  }

  private backupCorruptFile(): void {
    try {
      copyFileSync(this.filePath, `${this.filePath}.bak`);
    } catch {
      // The caller can recover from corrupt JSON with defaults; backup failure must not prevent startup.
    }
  }
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
