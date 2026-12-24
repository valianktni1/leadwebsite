import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { RequestError } from '../account.mjs';

// All revisions live on the same filesystem. Only the plain slug is routable.
export async function openDemoStorage(root, validSlug) {
  const pending = new Map();
  async function withDemo(slug, fn) {
    const work = (pending.get(slug) || Promise.resolve()).then(fn);
    const done = work.catch(() => {});
    pending.set(slug, done);
    try { return await work; }
    finally { if (pending.get(slug) === done) pending.delete(slug); }
  }
  async function inspect(file) {
    try { return await fs.lstat(file); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  }
  async function discard(dir) {
    try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
    catch (err) { console.error('Demo cleanup deferred until restart:', err.message); }
  }
  function settings({pwa, appName, publicEnabled}, current = {}) {
    if (publicEnabled !== undefined && typeof publicEnabled !== 'boolean')
      throw new RequestError(400, 'Choose whether the demo link is public.');
    if (pwa !== undefined && typeof pwa !== 'boolean')
      throw new RequestError(400, 'Choose whether this demo is installable.');
    if (appName !== undefined && (typeof appName !== 'string' || appName.length > 48 || /[\u0000-\u001f\u007f]/.test(appName)))
      throw new RequestError(400, 'Enter a public app name of up to 48 characters.');
    return { publicEnabled: publicEnabled ?? current.publicEnabled ?? true, pwa: pwa ?? current.pwa ?? false, appName: appName?.trim() ?? current.appName ?? '' };
  }
  // Recover interrupted swaps before the server starts or seed demos are copied.
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const match = /^\.replacing-([a-z0-9-]+)\.([0-9a-f-]{36})$/.exec(entry.name);
    const hidden = path.join(root, entry.name);
    if (match && validSlug(match[1])) {
      const dest = path.join(root, match[1]);
      if (await inspect(dest)) await discard(hidden);
      else await fs.rename(hidden, dest);
    } else if (/^\.upload-[0-9a-f-]{36}$/.test(entry.name)) await discard(hidden);
  }
  // Legacy demos (including asset-only folders) have no access flag.
  // Never treat unreadable settings as permission to serve files.
  async function metadata(slug) {
    const dir = path.join(root, slug);
    if (!validSlug(slug) || !(await inspect(dir))?.isDirectory())
      throw new RequestError(404, 'Demo not found.');
    const file = path.join(dir, '.demo.json');
    const stat = await inspect(file);
    if (!stat) return {};
    if (!stat.isFile()) throw new RequestError(409, 'The demo details cannot be safely updated.');
    const raw = await fs.readFile(file, 'utf8');
    try {
      const meta = JSON.parse(raw);
      if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
          (Object.hasOwn(meta, 'publicEnabled') && typeof meta.publicEnabled !== 'boolean')) throw new Error();
      return meta;
    } catch {
      throw new RequestError(409, 'The saved demo details could not be read. No changes made.');
    }
  }
  async function isPublic(slug) {
    try { return (await metadata(slug)).publicEnabled !== false; }
    catch (error) {
      if (error.status === 404) throw error;
      console.warn('Cannot read access settings for', slug);
      return false;
    }
  }
  async function details(slug) {
    const meta = await metadata(slug);
    const dir = path.join(root, slug);
    const file = path.join(dir, '.demo.json');
    const stat = await inspect(path.join(dir, 'index.html'));
    if (!stat?.isFile()) throw new RequestError(404, 'Demo homepage not found.');
    const created = meta.created || stat.mtime.toISOString();
    const revision = createHash('sha256').update(JSON.stringify([stat.ino, stat.mtimeMs, stat.size, meta])).digest('hex');
    return { file, meta, demo: { slug, publicEnabled: meta.publicEnabled !== false, name: String(meta.name || slug), created, updated: meta.updated, pwa: meta.pwa === true, appName: typeof meta.appName === 'string' ? meta.appName : '', revision } };
  }
  async function describe(slug) {
    return (await details(slug)).demo;
  }
  async function renameDemo(slug, name, revision, options = {}) {
    return withDemo(slug, async () => {
      const { file, meta, demo } = await details(slug);
      if (revision !== demo.revision)
        throw new RequestError(409, 'This demo has changed. Refresh the collection and reopen Edit.');
      const change = settings(options, demo);
      if (name === demo.name && change.pwa === demo.pwa && change.appName === demo.appName && change.publicEnabled === demo.publicEnabled) return;
      // Atomic metadata-only edit. The upload, URL and analytics stay untouched.
      const temp = file + '.' + randomUUID();
      try {
        await fs.writeFile(temp, JSON.stringify({ ...meta, created: demo.created, name, ...change }), { flag: 'wx', mode: 0o600 });
        await fs.rename(temp, file);
      } finally {
        await fs.rm(temp, { force: true });
      }
    });
  }
  async function publish({ slug, name, files, homepage, revision, pwa, appName, publicEnabled }, editing) {
    const dest = path.join(root, slug);
    const stage = path.join(root, '.upload-' + randomUUID());
    const backup = path.join(root, '.replacing-' + slug + '.' + randomUUID());
    await fs.mkdir(stage);
    let swapped = false;
    try {
      for (const file of files) {
        const filename = path.join(stage, ...file.path.split('/'));
        await fs.mkdir(path.dirname(filename), { recursive: true });
        await fs.writeFile(filename, file.content, { flag: 'wx' });
      }
      if (homepage !== 'index.html') {
        // Retain the original filename for links within a multi-page demo.
        try { await fs.copyFile(path.join(stage, homepage), path.join(stage, 'index.html'), fs.constants.COPYFILE_EXCL); }
        catch (e) { if (e.code !== 'EEXIST' || homepage.toLowerCase() !== 'index.html') throw e; }
      }
      await withDemo(slug, async () => {
        const now = new Date().toISOString();
        const meta = { name: name.trim(), created: now };
        let current;
        if (editing) {
          current = await describe(slug);
          if (revision !== current.revision)
            throw new RequestError(409, 'This demo has changed since you opened it. Refresh the collection and try again.');
          meta.created = current.created;
          meta.updated = now;
        } else if (await inspect(dest)) {
          throw new RequestError(409, 'That link is in use. Choose Edit on the existing demo to update it.');
        }
        Object.assign(meta, settings({pwa, appName, publicEnabled}, current));
        await fs.writeFile(path.join(stage, '.demo.json'), JSON.stringify(meta), { flag: 'wx' });
        if (editing) await fs.rename(dest, backup);
        try { await fs.rename(stage, dest); swapped = true; }
        catch (err) {
          if (editing) await fs.rename(backup, dest);
          throw err;
        }
      });
    } finally {
      if (!swapped) await discard(stage);
      else if (editing) await discard(backup);
    }
  }
  return { withDemo, describe, publish, renameDemo, isPublic };
}
