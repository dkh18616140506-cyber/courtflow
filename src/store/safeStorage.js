export const STORAGE_UNAVAILABLE_MESSAGE = '本机存储不可用（可能是无痕模式），关闭页面后记录不会保留。';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

export function createSafeStorage(storage) {
  const memory = new MemoryStorage();
  const listeners = new Set();
  let backend = storage;
  let unavailable = false;

  function markUnavailable() {
    if (unavailable) return;
    unavailable = true;
    listeners.forEach((listener) => listener());
  }

  function resolveBackend() {
    if (unavailable) return null;
    if (!backend) {
      try { backend = globalThis.localStorage; } catch { markUnavailable(); }
    }
    return backend ?? null;
  }

  return {
    get available() { return !unavailable; },
    getItem(key) {
      const current = resolveBackend();
      if (!current) return memory.getItem(key);
      try {
        const value = current.getItem(key);
        if (value === null) return memory.getItem(key);
        memory.setItem(key, value);
        return value;
      } catch {
        markUnavailable();
        return memory.getItem(key);
      }
    },
    setItem(key, value) {
      memory.setItem(key, value);
      const current = resolveBackend();
      if (!current) return false;
      try { current.setItem(key, value); return true; } catch { markUnavailable(); return false; }
    },
    removeItem(key) {
      memory.removeItem(key);
      const current = resolveBackend();
      if (!current) return false;
      try { current.removeItem(key); return true; } catch { markUnavailable(); return false; }
    },
    subscribe(listener) {
      listeners.add(listener);
      if (unavailable) listener();
      return () => listeners.delete(listener);
    },
  };
}

export const appStorage = createSafeStorage();
