import type { StorageArea } from '../core/session-store';

export function chromeStorage(area: chrome.storage.StorageArea): StorageArea {
  return {
    get: (key) => area.get(key),
    set: (items) => area.set(items),
    remove: (key) => area.remove(key),
  };
}
