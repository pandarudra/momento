export class StateManager {
  constructor(initialState = {}) {
    this.state = { ...initialState };
    this.subscribers = new Set();
  }

  getState() {
    return this.state;
  }

  get(key) {
    return this.state[key];
  }

  setState(patch) {
    const changedKeys = [];
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.is(this.state[key], value)) {
        this.state[key] = value;
        changedKeys.push(key);
      }
    }
    if (changedKeys.length === 0) return;

    for (const entry of this.subscribers) {
      if (entry.keys === '*' || entry.keys.some((k) => changedKeys.includes(k))) {
        entry.callback(this.state, changedKeys);
      }
    }
  }

  subscribe(keys, callback) {
    const entry = {
      keys: keys === '*' ? '*' : Array.isArray(keys) ? keys : [keys],
      callback,
    };
    this.subscribers.add(entry);
    return () => {
      this.subscribers.delete(entry);
    };
  }
}
