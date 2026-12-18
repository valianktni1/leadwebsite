import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

// Only read candidate messages. No mailbox flags are changed. Never store reply bodies.
export async function readFeedback(auth, since, contacts, consume) {
  const client = new ImapFlow({
    host: 'imap.hostinger.com',
    port: 993,
    secure: true,
    auth,
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  client.on('error', () => client.close());
  const timer = setTimeout(() => client.close(), 60000);
  try {
    await client.connect();
    const folders = await client.list();
    const names = new Set([
      'INBOX',
      ...folders.filter((x) => ['\\Junk', '\\Trash', '\\Archive'].includes(x.specialUse)).map((x) => x.path),
    ]);
    for (const folder of names) {
      await client.mailboxOpen(folder, { readOnly: true });
      const ids = await client.search({ since: new Date(since) }, { uid: true });
      if (!ids?.length) continue;
      const matches = [];
      for await (const m of client.fetch(
        ids.slice(-500),
        { envelope: true, internalDate: true },
        { uid: true },
      )) {
        const addr = m.envelope?.from?.[0]?.address?.toLowerCase() || '';
        if (
          +m.internalDate >= since &&
          (contacts.has(addr) ||
            /^(postmaster|mailer-daemon)@/i.test(addr) ||
            contacts.has(m.envelope?.inReplyTo))
        )
          matches.push(m.uid);
      }
      if (!matches.length) continue;
      for await (const m of client.fetch(
        matches,
        { source: { start: 0, maxLength: 131072 }, internalDate: true },
        { uid: true },
      )) {
        if (!m.source) continue;
        const result = await classify(m.source);
        if (result) consume({ ...result, at: +m.internalDate });
      }
    }
  } finally {
    clearTimeout(timer);
    client.close();
  }
}
export async function classify(raw) {
  const msg = await simpleParser(raw, { skipHtmlToText: false, skipImageLinks: true, skipTextToHtml: true });
  const from = msg.from?.value[0]?.address?.toLowerCase();
  if (!from || !msg.messageId) return;
  const common = { key: msg.messageId, ref: msg.inReplyTo || [].concat(msg.references || []).at(-1) };
  if (/^(postmaster|mailer-daemon)@/i.test(from)) {
    const report = raw.toString('utf8');
    const email = /^Final-Recipient:\s*rfc822;\s*([^\s<>]+)/im.exec(report)?.[1];
    if (email && /^Status:\s*5\./im.test(report) && /^Action:\s*failed/im.test(report))
      return {
        ...common,
        ref: /^Original-Message-ID:\s*(<[^>]+>)/im.exec(report)?.[1],
        email: email.toLowerCase(),
        kind: 'bounced',
      };
    return;
  }
  if (
    (msg.headers.has('auto-submitted') && msg.headers.get('auto-submitted') !== 'no') ||
    /^(?:out of office|auto(?:matic)?[ -]?reply|undeliverable)/i.test(msg.subject || '')
  )
    return;
  const top = (msg.text || '')
    .split(/(?:^|\n)\s*(?:>|On .{1,400}wrote:|From:|----+|Sent:)/i)[0]
    .slice(0, 500);
  const stop =
    /\b(unsubscribe(?: me)?|remove (me|us|my (?:email|address)|our (?:email|address))|take (me|us) off|no (?:more|further) (?:e-?mails?|messages|contact)|(?:stop|don't|do not) (?:e-?mail(?:ing)?|contact(?:ing)?|send(?:ing)?))\b/i;
  return {
    ...common,
    email: from,
    kind: stop.test(top) || /^unsubscribe\b/i.test(msg.subject || '') ? 'unsubscribed' : 'reply',
  };
}
