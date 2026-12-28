// End-to-end test of setup/run/backfill/preview/status against a mock Gmail API.
const assert = require('assert');
const { load } = require('./load');

const { makeGmail, now, MIN, DAY } = require('./mock_gmail');
const g = makeGmail();
const sb = load({ Gmail: g.api });
const L = (id) => g.msgs[id].labelIds.map(l => (g.labels.find(x => x.id === l) || { name: l }).name).filter(x => !['INBOX', 'IMPORTANT', 'UNREAD'].includes(x)).sort();

// --- mailbox -------------------------------------------------------------
g.add({ id: 'm1', thread: 't1', age: 2 * DAY, from: 'Jamie <jamie@northwind.com>', subject: 'Northwind -- Next steps!',
  body: 'Hi Alex,\nThank you for applying to Northwind! After reviewing your application, I would like to schedule time to learn more about you and your experience.\nAt your earliest convenience, click the link below to schedule our conversation.' });
g.add({ id: 'm2', thread: 't1', age: 1 * DAY, from: 'Jamie <jamie@northwind.com>', subject: 'Re: Northwind -- Next steps!',
  body: "Great chatting today! We'd like to invite you to a virtual onsite interview for the role. Please use the link to schedule your interviews." });
g.add({ id: 'm3', thread: 't2', age: 20 * 60 * 1000, from: 'Brightforge <no-reply@ashbyhq.com>', subject: 'Thank you for your interest in Brightforge',
  body: 'Hi Alex,\n\nThank you for taking the time to apply for the Product Engineer role here at Brightforge.\n\nWe will not be moving forward with your candidacy at this time.' });
g.add({ id: 'm4', thread: 't3', age: 3 * 60 * 60 * 1000, from: 'news@frontend.weekly', subject: 'Frontend Weekly', body: 'This week we interview the founder of Webhost.' });
g.add({ id: 'm5', thread: 't4', age: 5 * 60 * 60 * 1000, from: 'no-reply@us.greenhouse-mail.io', subject: 'Thank you for applying to Fabrikam',
  body: 'Thank you so much for applying to Fabrikam! Should your experience seem like a good fit for the position we will contact you soon.' });
g.add({ id: 'm6', thread: 't5', age: 6 * 60 * 60 * 1000, ls: [], labels: ['Label_scr'], from: 'support@hackerrankforwork.com', subject: 'Your Contoso Assessment Invitation',
  body: 'Please click the link below to begin your coding assessment for the Software Engineer role.' });
g.add({ id: 'm7', thread: 't6', age: 7 * 60 * 60 * 1000, labels: ['SENT'], from: 'me@gmail.com', subject: 'Following up', body: 'Following up on my application for the role.' });
g.add({ id: 'm8', thread: 't7', age: 8 * 60 * 60 * 1000, asBytes: true, from: 'Ticketly <no-reply@ticketly.com>', subject: 'Important information about your application to Ticketly',
  html: '<!DOCTYPE html><html><body><p>Hi Alex&nbsp;-</p><p>After thoughtful consideration, we have decided not to move forward with your application for the Software Engineer II role at this time.</p><div class="gmail_quote">On Mon wrote: we would like to schedule an interview</div></body></html>' });
g.add({ id: 'm9', thread: 't8', age: 9 * 60 * 60 * 1000, ics: true, from: 'Jamie <jamie@northwind.com>', subject: 'Northwind Phone Screen with Jamie' });
g.add({ id: 'm10', thread: 't9', age: 10 * DAY, from: 'no-reply@adlane.com', subject: 'Your Application for Adlane',
  body: 'After carefully reviewing your application, we regret to inform you that we will not be moving forward with your application at this time.' });
g.add({ id: 'm11', thread: 't10', age: 2 * DAY, from: 'Recruiter <r@acme.com>', subject: 'Acme role', body: 'Hello! Interested in the Acme role?' });
g.add({ id: 'm12', thread: 't10', age: 30 * MIN, from: 'Recruiter <r@acme.com>', subject: 'Re: Acme role',
  body: 'Unfortunately we have decided to move forward with other candidates for the Software Engineer position.' });

// User marks t10 as "Skip Auto-Label" (label must exist first, so do it after setup creates it).
g.inject.colorFails = 1;   // first colored label create fails, should retry without color

// --- setup ---------------------------------------------------------------
sb.setup();
for (const name of ['Interview', 'Needs Review', 'Skip Auto-Label', '_organizer', '_organizer/processed', '_organizer/auto'])
  assert(g.idOf(name), 'label created: ' + name);
assert.strictEqual(g.labels.filter(l => l.name === 'Rejection').length, 1, 'existing Rejection label reused');
const runTriggers = sb.__triggers.filter(t => t.getHandlerFunction() === 'run');
assert.strictEqual(runTriggers.length, 1); assert.strictEqual(runTriggers[0].spec.every, 5);

assert.deepStrictEqual(L('m1'), ['_organizer/auto', '_organizer/processed'], 'm1 screening label removed by stage progression: ' + L('m1'));
assert.deepStrictEqual(L('m2'), ['Interview', '_organizer/auto', '_organizer/processed'], 'm2: ' + L('m2'));
assert.deepStrictEqual(L('m3'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm3: ' + L('m3'));
assert.deepStrictEqual(L('m4'), ['_organizer/processed'], 'm4 newsletter: ' + L('m4'));
assert.deepStrictEqual(L('m5'), ['_organizer/processed'], 'm5 ack: ' + L('m5'));
assert.deepStrictEqual(L('m6'), ['Screening', '_organizer/processed'], 'm6 keeps user label: ' + L('m6'));
assert.deepStrictEqual(L('m7'), ['SENT'], 'm7 sent untouched: ' + L('m7'));
assert.deepStrictEqual(L('m8'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm8 html bytes: ' + L('m8'));
assert.deepStrictEqual(L('m9'), ['Screening', '_organizer/auto', '_organizer/processed'], 'm9 ics: ' + L('m9'));
assert.deepStrictEqual(L('m10'), [], 'm10 too old for live run: ' + L('m10'));
assert(L('m12').includes('Rejection'), 'm12 before skip label: ' + L('m12'));

// --- non-job mail is decided from headers + snippet alone -------------
g.add({ id: 'n1', thread: 'tn1', age: 2 * MIN, from: 'deals@shop.com', subject: 'Holiday sale ends tonight', body: 'Save 30% on everything in the store this weekend only, with free shipping on all orders over fifty dollars and easy returns.' });
const fullBefore = g.calls.full || 0;
sb.run();
assert.strictEqual(g.calls.full || 0, fullBefore, 'no full fetch for a non-job email');
assert.deepStrictEqual(L('n1'), ['_organizer/processed']);

// --- second run: nothing new, nothing re-processed ------------------------
const getsBefore = g.calls.get;
sb.run();
assert.strictEqual(g.calls.get, getsBefore, 'processed messages are not fetched again');

// --- new rejection in t1 clears Interview set by the organizer ------------
g.add({ id: 'm13', thread: 't1', age: 5 * MIN, from: 'Jamie <jamie@northwind.com>', subject: 'Re: Northwind -- Next steps!',
  body: 'Thanks for interviewing with us. Unfortunately, we have decided not to move forward with your candidacy for the role.' });
sb.run();
assert.deepStrictEqual(L('m13'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm13: ' + L('m13'));
assert.deepStrictEqual(L('m2'), ['_organizer/auto', '_organizer/processed'], 'm2 Interview cleared: ' + L('m2'));

// --- Skip Auto-Label on a thread -----------------------------------------
const skip = g.idOf('Skip Auto-Label');
g.msgs.m11.labelIds.push(skip);
g.add({ id: 'm14', thread: 't10', age: 4 * MIN, from: 'Recruiter <r@acme.com>', subject: 'Re: Acme role',
  body: 'We would like to schedule your technical interview for the Software Engineer position.' });
sb.run();
assert.deepStrictEqual(L('m14'), ['_organizer/processed'], 'm14 skipped: ' + L('m14'));

// --- manual stage label on another message is never removed --------------
g.add({ id: 'm15', thread: 't11', age: 3 * MIN, labels: ['Label_scr'], from: 'r@acme.com', subject: 'Phone screen', body: 'x' });
g.add({ id: 'm16', thread: 't11', age: 2 * MIN, from: 'Recruiter <r@acme.com>', subject: 'Acme interview',
  body: "We'd like to schedule your onsite interview for the Frontend Engineer role." });
sb.run();
assert(L('m15').includes('Screening'), 'manual label kept: ' + L('m15'));
assert(L('m16').includes('Interview'), 'm16: ' + L('m16'));

// --- transient rate limit is retried; persistent quota stops the run ------
g.add({ id: 'm17', thread: 't12', age: 1 * MIN, from: 'no-reply@codesignal.com', subject: 'Complete your coding assessment', body: 'Please complete the coding assessment for the Acme Software Engineer role by Friday.' });
g.inject.getFails = 1; g.inject.getMsg = 'API call to gmail.users.messages.get failed with error: Rate Limit Exceeded';
sb.run();
assert(L('m17').includes('Assessment'), 'retried after one rate-limit error: ' + L('m17'));
g.add({ id: 'm18', thread: 't13', age: 30 * 1000, from: 'no-reply@ashbyhq.com', subject: 'Vela Application', body: 'Unfortunately, we will not be moving forward with your application.' });
g.inject.getFails = 10; g.inject.getMsg = 'User-rate limit exceeded';
sb.run();
assert.deepStrictEqual(L('m18'), [], 'quota stop leaves message unprocessed');
const st = JSON.parse(sb.__props.STATE);
assert(st.errors[0].msg.startsWith('QUOTA'), 'quota error recorded');
g.inject.getFails = 0;
sb.run();
assert(L('m18').includes('Rejection'), 'picked up on next run: ' + L('m18'));

// --- message deleted between list and get -> skipped, no crash -----------
g.add({ id: 'm19', thread: 't14', age: 10 * 1000, from: 'x@y.com', subject: 'gone', body: 'gone' });
const realGet = g.api.Users.Messages.get;
g.api.Users.Messages.get = (u, id, o) => { if (id === 'm19') throw new Error('Requested entity was not found.'); return realGet(u, id, o); };
sb.run();
g.api.Users.Messages.get = realGet;

// --- preview changes nothing --------------------------------------------
const snap = JSON.stringify(g.msgs);
sb.preview();
assert.strictEqual(JSON.stringify(g.msgs), snap, 'preview made no changes');
const prevLog = sb.__logs.filter(l => l.includes('PREVIEW')).pop();
assert(/agree/.test(prevLog), 'preview reports agreement with your labels: ' + prevLog);

// --- backfill: pause, continue, finish -----------------------------------
sb.__eval('CONFIG.MAX_RUNTIME_MS = -1');
sb.backfill();
assert(sb.__props.BACKFILL, 'backfill state saved when paused');
assert.strictEqual(sb.__triggers.filter(t => t.getHandlerFunction() === 'backfill').length, 1, 'continuation scheduled');
sb.__eval('CONFIG.MAX_RUNTIME_MS = 4.5 * 60 * 1000');
sb.backfill();
assert(!sb.__props.BACKFILL, 'backfill finished');
assert.strictEqual(sb.__triggers.filter(t => t.getHandlerFunction() === 'backfill').length, 0, 'continuation trigger removed');
assert.deepStrictEqual(L('m10'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm10 backfilled: ' + L('m10'));

// --- recheck: a message the old rules missed gets labeled; confident and user labels stay ----
const proc = g.idOf('_organizer/processed');
g.add({ id: 'm20', thread: 't20', age: 20 * DAY, labels: [proc], from: 'Marlow Team <no-reply@ashbyhq.com>', subject: 'Thanks for applying to Marlow',
  body: "After reviewing your application, we've decided not to move forward this time." });
const rev = g.idOf('Needs Review'), auto = g.idOf('_organizer/auto');
g.add({ id: 'm21', thread: 't21', age: 15 * DAY, labels: [proc, auto, rev], from: 'no-reply@payhive.com', subject: 'Update on your Payhive application',
  body: 'Thank you so much for your application and interest in Payhive. We received applications from many qualified candidates and unfortunately are going in a direction that better fits our needs at this time.' });
const m10Before = L('m10');
const intv = g.idOf('Interview');
g.add({ id: 'm22', thread: 't22', age: 12 * DAY, labels: [proc, auto, intv], from: 'teamline+autoreply@talent.icims.com', subject: 'Teamline: Thanks for Completing Your Application',
  body: 'Thank you again for your interest in the Full Stack Software Engineer position. Our team is still reviewing applications for this role. Should you be invited to interview, please review the attached Interview Integrity Policy.' });
sb.recheck();
assert.deepStrictEqual(L('m22'), ['_organizer/processed'], 'old wrong Interview label removed: ' + L('m22'));
assert.deepStrictEqual(L('m20'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm20 rechecked: ' + L('m20'));
assert.deepStrictEqual(L('m21'), ['Rejection', '_organizer/auto', '_organizer/processed'], 'm21 rechecked: ' + L('m21'));
assert.deepStrictEqual(L('m10'), m10Before, 'confident label untouched');
assert(L('m6').includes('Screening'), 'user label untouched: ' + L('m6'));
assert.deepStrictEqual(L('m4'), ['_organizer/processed'], 'newsletter re-checked, still unlabeled');

// --- status / uninstall --------------------------------------------------
sb.status();
const statusLog = sb.__logs[sb.__logs.length - 1];
assert(/Conversations per label/.test(statusLog), statusLog);
sb.uninstall();
assert.strictEqual(sb.__triggers.length, 0);

// --- LinkedIn "application was sent" notices are skipped without a body fetch
g.add({ id: 'li1', thread: 'tli', age: MIN, from: 'jobs-noreply@linkedin.com', subject: 'Alex, your application was sent to Cipherworks', body: 'Your application was sent to Cipherworks' });
const fullBefore2 = g.calls.full || 0;
sb.setup();
assert.strictEqual(g.calls.full || 0, fullBefore2, 'linkedin notice not fetched in full');
assert.deepStrictEqual(L('li1'), ['_organizer/processed']);
sb.uninstall();

// --- body as base64 string with charset, and dry run before setup --------
const g2 = makeGmail();
const sb2 = load({ Gmail: g2.api });
g2.add({ id: 'x1', age: MIN, from: 'no-reply@lever.co', subject: 'Interview confirmed', body: 'Your interview for the Software Engineer role is confirmed for Tuesday.' });
sb2.preview();
assert.strictEqual(g2.calls.create, 0, 'preview before setup creates no labels');
assert(/interview/i.test(sb2.__logs.join('\n')), 'preview logs the interview');

console.log('integration: all assertions passed');
console.log('quota sleeps (ms):', sb.__slept || 0, '| gmail calls:', JSON.stringify(g.calls));
