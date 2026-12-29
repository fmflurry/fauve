const base = 'fauve-portraits';
const shelf = 'pictures';
const most = 60;

/**
 * Raise it when a figure is redrawn: the pictures kept on a device would still show the old one.
 * Never lower it, not even to undo a drawing: a browser refuses to open an older store.
 */
export const drawing = 2;

/** Pictures of the golems, kept on this device, since it takes a graphics card to draw them. */
export async function readShelf(): Promise<ReadonlyMap<string, string>> {
  const db = await open();
  try {
    const store = db.transaction(shelf).objectStore(shelf);
    const [keys, values] = await Promise.all([
      settled(store.getAllKeys()),
      settled<unknown[]>(store.getAll()),
    ]);
    const pictures = new Map<string, string>();
    keys.forEach((key, order) => {
      const picture = values[order];
      if (typeof key === 'string' && isPicture(picture)) pictures.set(key, picture);
    });
    return pictures;
  } finally {
    db.close();
  }
}

export async function writeShelf(key: string, picture: string): Promise<void> {
  const db = await open();
  try {
    const store = db.transaction(shelf, 'readwrite').objectStore(shelf);
    // Golems change their look, and the old pictures would stay for ever.
    if ((await settled(store.count())) >= most) await settled(store.clear());
    await settled(store.put(picture, key));
  } finally {
    db.close();
  }
}

export function isPicture(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/');
}

function open(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('No storage'));
  const asked = indexedDB.open(base, drawing);
  asked.onupgradeneeded = () => {
    const db = asked.result;
    if (db.objectStoreNames.contains(shelf)) db.deleteObjectStore(shelf);
    db.createObjectStore(shelf);
  };
  return settled(asked);
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The storage failed'));
  });
}
