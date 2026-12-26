// The page and share target can each be the first to open the database.
let connection;
function openDatabase() {
  if (connection) return connection;
  const request = indexedDB.open("localfilesDB", 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const name of ["mediaFiles", "sharedFiles"]) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
    }
  };
  connection = result(request)
    .then((db) => {
      db.onclose = () => {
        connection = null;
      };
      return db;
    })
    .catch((error) => {
      connection = null;
      throw error;
    });
  return connection;
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function read(name, query) {
  const db = await openDatabase();
  return result(query(db.transaction(name).objectStore(name)));
}

// A successful put can still roll back. Publish metadata only after commit.
export async function write(name, change) {
  const db = await openDatabase();
  const tx = db.transaction(name, "readwrite");
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    try {
      change(tx.objectStore(name));
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}
