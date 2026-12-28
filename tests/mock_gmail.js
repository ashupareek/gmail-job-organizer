// A mailbox in memory with the Gmail API calls the script uses.
const now = Date.now();
const MIN = 60 * 1000, DAY = 24 * 60 * MIN;
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const bytes = (s) => Array.from(Buffer.from(s, 'utf8')).map(b => (b > 127 ? b - 256 : b));

function makeGmail() {
  const labels = ['INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'UNREAD', 'IMPORTANT', 'CHAT'].map(id => ({ id, name: id, type: 'system' }))
    .concat([
      { id: 'Label_rej', name: 'Rejection' }, { id: 'Label_ass', name: 'Assessment' },
      { id: 'Label_scr', name: 'Screening' }, { id: 'Label_todo', name: 'To Do' }, { id: 'Label_tech', name: 'Technical' },
    ]);
  const msgs = {};
  const inject = { getFails: 0, getMsg: '', colorFails: 0 };
  let n = 1;
  const calls = { get: 0, modify: 0, batchModify: 0, list: 0, create: 0 };
  const matches = (m, q) => {
    if (m.labelIds.includes('SPAM') || m.labelIds.includes('TRASH')) return false;
    for (const tok of (q || '').split(/\s+/).filter(Boolean)) {
      let mm;
      if (tok === '-in:sent') { if (m.labelIds.includes('SENT')) return false; }
      else if (tok === '-in:drafts') { if (m.labelIds.includes('DRAFT')) return false; }
      else if (tok === '-in:chats') { if (m.labelIds.includes('CHAT')) return false; }
      else if ((mm = tok.match(/^newer_than:(\d+)d$/))) { if (m.internalDate < now - mm[1] * DAY) return false; }
      else if ((mm = tok.match(/^after:(\d+)$/))) { if (m.internalDate < mm[1] * 1000) return false; }
      else if ((mm = tok.match(/^before:(\d+)$/))) { if (m.internalDate >= mm[1] * 1000) return false; }
      else throw new Error('mock: unsupported query token ' + tok);
    }
    return true;
  };
  const api = {
    Users: {
      getProfile: () => ({ emailAddress: 'me@gmail.com' }),
      Labels: {
        list: () => ({ labels: labels.map(l => ({ ...l })) }),
        create: (res) => {
          calls.create++;
          if (labels.some(l => l.name.toLowerCase() === res.name.toLowerCase())) throw new Error('Label name exists or conflicts');
          if (res.color && inject.colorFails > 0) { inject.colorFails--; throw new Error('Label color is not on the allowed color palette'); }
          const l = { id: 'Label_new' + (n++), ...res }; labels.push(l); return { ...l };
        },
        get: (u, id) => ({ id, threadsTotal: new Set(Object.values(msgs).filter(m => m.labelIds.includes(id)).map(m => m.threadId)).size }),
      },
      Messages: {
        list: (u, o) => {
          calls.list++;
          let arr = Object.values(msgs).filter(m => matches(m, o.q));
          if (o.labelIds) arr = arr.filter(m => o.labelIds.every(l => m.labelIds.includes(l)));
          arr.sort((a, b) => b.internalDate - a.internalDate);
          const start = Number(o.pageToken || 0), size = o.maxResults || 100;
          const page = arr.slice(start, start + size);
          return { messages: page.map(m => ({ id: m.id, threadId: m.threadId })), nextPageToken: start + size < arr.length ? String(start + size) : undefined };
        },
        get: (u, id, o) => {
          calls.get++;
          if (inject.getFails > 0) { inject.getFails--; throw new Error(inject.getMsg); }
          const m = msgs[id];
          if (!m) throw new Error('API call to gmail.users.messages.get failed with error: Requested entity was not found.');
          const fmt = (o && o.format) || 'full';
          calls[fmt] = (calls[fmt] || 0) + 1;
          const c = JSON.parse(JSON.stringify(m));
          if (fmt === 'metadata') { c.payload = { headers: c.payload.headers.filter(h => (o.metadataHeaders || []).includes(h.name)) }; }
          return c;
        },
        modify: (res, u, id) => {
          calls.modify++;
          const m = msgs[id];
          for (const l of res.addLabelIds || []) { if (!labels.some(x => x.id === l)) throw new Error('Invalid label: ' + l); if (!m.labelIds.includes(l)) m.labelIds.push(l); }
          m.labelIds = m.labelIds.filter(l => !(res.removeLabelIds || []).includes(l));
          return m;
        },
        batchModify: (res) => { calls.batchModify++; for (const id of res.ids) api.Users.Messages.modify({ removeLabelIds: res.removeLabelIds, addLabelIds: res.addLabelIds }, 'me', id); },
      },
      Threads: { get: (u, id) => ({ id, messages: Object.values(msgs).filter(m => m.threadId === id).map(m => ({ id: m.id, labelIds: [...m.labelIds] })) }) },
    },
  };
  const add = ({ id, thread, from, subject, body = '', html, ics, labels: ls = [], age, asBytes }) => {
    const parts = [];
    if (body) parts.push({ mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="UTF-8"' }], body: { data: asBytes ? bytes(body) : b64url(body) } });
    if (html) parts.push({ mimeType: 'text/html', body: { data: asBytes ? bytes(html) : b64url(html) } });
    if (ics) parts.push({ mimeType: 'text/calendar', filename: 'invite.ics', body: { attachmentId: 'att1', size: 900 } });
    msgs[id] = { id, threadId: thread || id, labelIds: ['INBOX', ...ls], internalDate: String(now - age), snippet: (body || '').slice(0, 200),
      payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }], parts } };
  };
  return { api, msgs, labels, add, inject, calls, idOf: (name) => (labels.find(l => l.name === name) || {}).id };
}

module.exports = { makeGmail, now, MIN, DAY };
