// Everything Parallax can do is a command with a name. Keys, the search box (G), the menus and the help page all read this one table.
export type Command = { id: string; name: string; group: string; key?: string; note?: string; run: () => void; state?: () => boolean };
export const commands = new Map<string, Command>();
export function command(id: string, group: string, name: string, key: string | undefined, run: () => void, more: Partial<Command> = {}) { if (commands.has(id)) throw new Error('two commands called ' + id); if (key) for (const c of commands.values()) if (c.key === key) throw new Error(`${key} is used by ${c.id} and ${id}`); commands.set(id, { id, group, name, key, run, ...more }); }
export const typing = (e: Event) => { const t = e.target as HTMLElement; return !!t && (t.tagName === 'INPUT' && !/^(range|checkbox|color|radio|button)$/.test((t as HTMLInputElement).type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
export function listen() {
  window.addEventListener('keydown', e => {
    if (typing(e)) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; } if (e.altKey) return;
    const k = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.shiftKey && e.key.length > 1 ? 'Shift+' : '') + (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    for (const c of commands.values()) if (c.key === k && !e.repeat) { e.preventDefault(); c.run(); return; }
  });
}
