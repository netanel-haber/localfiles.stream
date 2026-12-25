// Either the page or a share-target POST can open the database first.
export function openDatabase() {
  const request = indexedDB.open("localfilesDB", 2);
  request.onupgradeneeded = () => {
    console.log("Database upgrade needed, creating object stores");
    const db = request.result;
    for (const name of ["mediaFiles", "sharedFiles"]) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: "id" });
        console.log(`${name} object store created successfully`);
      }
    }
  };
  return requestResult(request);
}

export function objectStore(db, name, mode = "readonly") {
  return db.transaction(name, mode).objectStore(name);
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// The worker sends a single string to the page, which keeps its own logs indented.
export function formatLogMessage(args, indent) {
  return args
    .map((arg) => {
      if (typeof arg === "object") {
        try {
          return JSON.stringify(arg, null, indent);
        } catch {
          // Circular objects can still be logged as text.
        }
      }
      return String(arg);
    })
    .join(" ");
}
