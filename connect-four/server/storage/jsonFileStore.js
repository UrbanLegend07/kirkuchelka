import fs from 'node:fs/promises';
import path from 'node:path';

export class JsonFileStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.writeQueue = Promise.resolve();
  }

  async read(defaultValue) {
    try {
      return JSON.parse(await fs.readFile(this.filePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn(`[storage] could not read ${this.filePath}, starting empty:`, error.message);
      }
      return defaultValue;
    }
  }

  write(value) {
    const content = JSON.stringify(value, null, 2);
    const writeTask = this.writeQueue.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temporaryPath = `${this.filePath}.tmp`;
      await fs.writeFile(temporaryPath, content);
      await fs.rename(temporaryPath, this.filePath);
    });
    this.writeQueue = writeTask.catch(() => {});
    return writeTask;
  }
}

export class MemoryStore {
  constructor(initialValue) {
    this.value = initialValue;
  }

  async read(defaultValue) {
    return this.value === undefined ? defaultValue : structuredClone(this.value);
  }

  async write(value) {
    this.value = structuredClone(value);
  }
}
