// One call of the app's SQL plugin, replayed over node:sqlite: the statements of a text run one after the
// other on the same connection, each taking the parameters it names ($1, $2 …). Used by the checks.

/// The statements of `sql`, cut at the semicolons that are not inside a quoted value.
export function statements(sql) {
    const out = [];
    let from = 0;
    let quoted = false;
    for (let i = 0; i < sql.length; i++) {
        if (sql[i] === "'") quoted = !quoted;
        else if (sql[i] === ';' && !quoted) { out.push(sql.slice(from, i)); from = i + 1; }
    }
    out.push(sql.slice(from));
    return out.map((s) => s.trim()).filter(Boolean);
}

/// The parameters one statement names, as node:sqlite takes them.
export function named(statement, params = []) {
    const names = new Set(statement.replace(/'[^']*'/g, "''").match(/\$\d+/g) || []);
    return Object.fromEntries([...names].map((n) => { const p = params[Number(n.slice(1)) - 1]; return [n, p === undefined ? null : p]; }));
}

export function execute(raw, sql, params = []) {
    if (!params.length) { raw.exec(sql); return; }
    for (const s of statements(sql)) raw.prepare(s).run(named(s, params));
}
