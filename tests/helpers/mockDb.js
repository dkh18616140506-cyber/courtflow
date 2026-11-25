const PRIMARY_KEYS = { rooms: 'room_code', room_secrets: 'room_code', matches: 'id' };

class MockQuery {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.operation = 'select';
    this.filters = [];
    this.payload = null;
    this.rowLimit = null;
  }

  select() { return this; }
  insert(payload) { this.operation = 'insert'; this.payload = payload; return this; }
  update(payload) { this.operation = 'update'; this.payload = payload; return this; }
  delete() { this.operation = 'delete'; return this; }
  eq(column, value) { this.filters.push([column, value]); return this; }
  limit(value) { this.rowLimit = value; return this; }

  matches(row) { return this.filters.every(([column, value]) => row[column] === value); }

  execute() {
    const rows = this.db.rows[this.table];
    if (this.operation === 'insert') {
      const inputs = Array.isArray(this.payload) ? this.payload : [this.payload];
      const inserted = [];
      for (const input of inputs) {
        const key = PRIMARY_KEYS[this.table];
        if (rows.some((row) => row[key] === input[key])) return { data: null, error: { code: '23505' } };
        const row = structuredClone(input);
        rows.push(row);
        inserted.push(structuredClone(row));
      }
      return { data: inserted, error: null };
    }
    const matched = rows.filter((row) => this.matches(row));
    if (this.operation === 'update') {
      for (const row of matched) Object.assign(row, structuredClone(this.payload));
    }
    if (this.operation === 'delete') {
      this.db.rows[this.table] = rows.filter((row) => !this.matches(row));
    }
    let data = matched.map((row) => structuredClone(row));
    if (this.rowLimit !== null) data = data.slice(0, this.rowLimit);
    return { data, error: null };
  }

  then(resolve, reject) { return Promise.resolve(this.execute()).then(resolve, reject); }
}

export class MockDb {
  constructor() {
    this.rows = { rooms: [], room_secrets: [], matches: [] };
  }

  from(table) { return new MockQuery(this, table); }
}

export class BackendError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
