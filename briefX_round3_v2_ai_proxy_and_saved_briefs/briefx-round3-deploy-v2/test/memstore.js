// In-memory stand-in for Netlify Blobs (get/setJSON/delete/list with a prefix).
function createMemStore() {
  const m = new Map();
  return {
    _map: m,
    async get(key, opts) {
      if (!m.has(key)) return null;
      const raw = m.get(key);
      return opts && opts.type === 'json' ? JSON.parse(raw) : raw;
    },
    async setJSON(key, value) { m.set(key, JSON.stringify(value)); },
    async delete(key) { m.delete(key); },
    async list({ prefix = '' } = {}) {
      return { blobs: [...m.keys()].filter(k => k.startsWith(prefix)).map(k => ({ key: k })), directories: [] };
    },
  };
}
module.exports = { createMemStore };
