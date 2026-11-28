const roles = { '\\Sent': 'Sent', '\\Drafts': 'Drafts', '\\Junk': 'Junk', '\\Trash': 'Trash', '\\Archive': 'Archive' };

// Show the familiar folder names while using the provider's SPECIAL-USE paths.
export async function folderClient(client) {
  const folders = await client.list();
  const aliases = new Map();
  for (const entry of folders) {
    const logical = roles[entry.specialUse];
    if (logical && !folders.some(other => other !== entry && other.path.toLowerCase() === logical.toLowerCase())) aliases.set(logical, entry.path);
  }
  const physical = name => aliases.get(name) || name;
  const logical = new Map(Array.from(aliases, ([name, actual]) => [actual, name]));
  const selectable = rows => rows.filter(row => !row.flags?.has('\\Noselect')).map(row => ({ ...row, physicalPath: row.path, path: logical.get(row.path) || row.path }));
  let initial = folders;
  const methods = {
    async list() { const rows = initial || await client.list(); initial = null; return selectable(rows); },
    status(name, options) { return client.status(physical(name), options); },
    getMailboxLock(name, options) { return client.getMailboxLock(physical(name), options); },
    append(name, ...args) { return client.append(physical(name), ...args); },
    messageCopy(id, name, ...args) { return client.messageCopy(id, physical(name), ...args); },
    messageMove(id, name, ...args) { return client.messageMove(id, physical(name), ...args); }
  };
  return new Proxy(client, { get(target, key) {
    if (Object.hasOwn(methods, key)) return methods[key];
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}
