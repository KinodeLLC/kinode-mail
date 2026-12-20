// A small IMAP server with real searching, for tests.
import { createServer } from 'node:net';

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const stamp = date => `${String(date.getUTCDate()).padStart(2, '0')}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()}`;

export function searchableImap({ password, folders }) {
  return createServer(socket => {
    let buffer = '', box = [];
    const send = text => socket.write(text + '\r\n');
    const header = (message, name) => new RegExp(`^${name}: (.*)$`, 'mi').exec(message.source.split('\r\n\r\n')[0])?.[1] || '';
    socket.on('error', () => {});
    send('* OK [CAPABILITY IMAP4rev1] ready');
    socket.on('data', data => {
      buffer += data;
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
        const tag = words.shift();
        let command = words.shift().toUpperCase();
        if (command === 'UID') command = words.shift().toUpperCase();
        if (command === 'CAPABILITY') send('* CAPABILITY IMAP4rev1');
        if (command === 'LOGIN' && words[1] !== password) { send(`${tag} NO login failed`); continue; }
        if (command === 'LIST' && !words.at(-1)) send('* LIST (\\Noselect) "/" ""');
        else if (command === 'LIST') for (const name of Object.keys(folders)) send(`* LIST (\\HasNoChildren) "/" "${name}"`);
        if (command === 'STATUS') send(`* STATUS "${words[0]}" (MESSAGES ${folders[words[0]].length} UNSEEN ${folders[words[0]].filter(message => !message.seen).length} UIDNEXT 999 UIDVALIDITY 1)`);
        if (command === 'SELECT' || command === 'EXAMINE') { box = folders[words[0]] || []; [`* ${box.length} EXISTS`, '* 0 RECENT', '* FLAGS (\\Seen \\Flagged)', '* OK [UIDVALIDITY 1] ok', '* OK [UIDNEXT 999] ok'].forEach(send); }
        if (command === 'SEARCH') {
          let found = [...box];
          const has = (text, value) => text.toLowerCase().includes(value.toLowerCase());
          while (words.length) {
            const key = words.shift().toUpperCase();
            if (['FROM', 'TO', 'SUBJECT'].includes(key)) { const value = words.shift(); found = found.filter(message => has(header(message, key), value)); }
            if (key === 'TEXT') { const value = words.shift(); found = found.filter(message => has(message.source, value)); }
            if (key === 'LARGER' || key === 'SMALLER') { const size = Number(words.shift()); found = found.filter(message => key === 'LARGER' ? message.source.length > size : message.source.length < size); }
            if (key === 'SINCE' || key === 'BEFORE') { const day = Date.parse(words.shift().replace(/-/g, ' ') + ' UTC'); found = found.filter(message => key === 'SINCE' ? message.date >= day : message.date < day); }
            if (key === 'UNSEEN') found = found.filter(message => !message.seen);
            if (key === 'CHARSET') words.shift();
          }
          send('* SEARCH ' + found.map(message => message.uid).join(' '));
        }
        if (command === 'FETCH') for (const [index, message] of box.entries()) {
          const wanted = words[0].split(',').some(part => { const [from, to = from] = part.split(':').map(value => value === '*' ? Infinity : Number(value)); return message.uid >= from && message.uid <= to; });
          if (!wanted) continue;
          const parts = [`UID ${message.uid}`, `FLAGS (${message.seen ? '\\Seen' : ''})`, `INTERNALDATE "${stamp(message.date)} 12:00:00 +0000"`, `RFC822.SIZE ${message.source.length}`];
          const file = message.file ? `(("TEXT" "PLAIN" NIL NIL NIL "7BIT" 5 1 NIL NIL NIL NIL)("IMAGE" "JPEG" NIL NIL NIL "BASE64" 4 NIL ("ATTACHMENT" ("FILENAME" "${message.file}")) NIL NIL) "MIXED" NIL NIL NIL NIL)` : '("TEXT" "PLAIN" NIL NIL NIL "7BIT" 5 1 NIL NIL NIL NIL)';
          if (/BODYSTRUCTURE/.test(line)) parts.push('BODYSTRUCTURE ' + file);
          const range = /\[\]<(\d+)\.(\d+)>/.exec(line);
          if (/BODY(?:\.PEEK)?\[\]/.test(line)) { const body = message.source.slice(0, range ? Number(range[2]) : undefined); parts.push(`BODY[]${range ? '<0>' : ''} {${Buffer.byteLength(body)}}\r\n${body}`); }
          send(`* ${index + 1} FETCH (${parts.join(' ')})`);
        }
        if (command === 'LOGOUT') send('* BYE bye');
        send(`${tag} OK done`);
      }
    });
  });
}
export function testMessage(uid, { from = 'Sam <sam@example.test>', to = 'alex@example.test', subject = 'Hello', text = 'Hi', day = '2026-01-10', seen = true, file }) {
  return { uid, seen, file, date: new Date(day + 'T12:00:00Z'), source: `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nDate: ${new Date(day + 'T12:00:00Z').toUTCString()}\r\nMessage-ID: <${uid}-${subject.length}@example.test>\r\n\r\n${text}\r\n` };
}
