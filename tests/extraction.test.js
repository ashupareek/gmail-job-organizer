// How an email becomes a tracker row: company, role, event type, and which emails belong together.
const assert = require('assert');
const { load } = require('./load');
const sb = load();
const HOUR = 36e5, DAY = 24 * HOUR, T0 = Date.UTC(2027, 0, 4, 15);
let n = 0;
const ev = (o, category = null) => sb.trackerEvent_({ id: 'm' + n++, threadId: o.threadId || 't' + n, date: o.date || T0, body: '', ...o }, category);
const is = (e, want) => { for (const k of Object.keys(want)) assert.strictEqual(e && e[k], want[k], `${k}: want ${want[k]}, got ${e && e[k]}`); };

// --- company and role from common layouts
is(ev({ from: 'Brightforge Hiring Team <no-reply@ashbyhq.com>', subject: 'Thank you for applying to Brightforge', body: 'Hi Alex, thank you for applying to the Software Engineer II, Backend - Platform Team position at Brightforge. We have received your application.' }),
  { type: 'applied', company: 'Brightforge', role: 'Software Engineer II, Backend - Platform Team' });
is(ev({ from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Alex, your application was sent to Marlow', body: 'Your application was sent to Marlow\n\nFull Stack Engineer\nMarlow\nNew York, NY\n\nApplied on January 4' }),
  { type: 'applied', company: 'Marlow', role: 'Full Stack Engineer' });
is(ev({ from: 'no-reply@us.greenhouse-mail.io', subject: 'Your application to Fabrikam', body: 'Hi Alex, thank you for applying to the Frontend Engineer role at Fabrikam. Unfortunately, we have decided to move forward with other candidates.' }, 'rejection'),
  { type: 'rejected', company: 'Fabrikam', role: 'Frontend Engineer' });

// --- not an application
for (const subject of ['Complete our anonymous survey', 'Applicant Privacy Notice', 'Continue to apply for the job Software Engineer'])
  assert(!ev({ from: 'Contoso <contoso@myworkday.com>', subject, body: 'Thank you for applying to Contoso for the Software Engineer position.' }), subject);

// --- grouping
const mail = (company, role, date, rest = {}) => ev({ from: `${company} Hiring Team <no-reply@ashbyhq.com>`, subject: `Thank you for applying to ${company}`, body: `Hi Alex, thank you for applying to the ${role} role at ${company}. We have received your application.`, date, ...rest });
const no = (company, role, date) => ev({ from: `${company} Hiring Team <no-reply@ashbyhq.com>`, subject: `Your application to ${company}`, body: `Hi Alex, thank you for applying to the ${role} role at ${company}. Unfortunately, we will not be moving forward.`, date }, 'rejection');

let apps = sb.buildApplications_([mail('Vela', 'Backend Engineer', T0), mail('Vela', 'Frontend Engineer', T0 + HOUR), no('Vela', 'Backend Engineer', T0 + 5 * DAY)]);
assert.strictEqual(apps.length, 2, 'two roles at one company are two applications');
assert.strictEqual(apps.find((a) => a.role === 'Backend Engineer').status, 'Rejected');
assert.strictEqual(apps.find((a) => a.role === 'Backend Engineer').days, 5);
assert.strictEqual(apps.find((a) => a.role === 'Frontend Engineer').status, 'Applied');

apps = sb.buildApplications_([no('Adlane', 'Software Engineer', T0)]);
assert.strictEqual(apps.length, 1, 'a rejection without a confirmation still counts as an application');

apps = sb.buildApplications_([mail('K Point', 'Software Engineer', T0), mail('K-Solutions', 'Software Engineer', T0 + HOUR)]);
assert.strictEqual(apps.length, 2, 'similar short names are different companies');

console.log('extraction: all assertions passed');
