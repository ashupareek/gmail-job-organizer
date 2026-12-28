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

// --- job titles that used to be cut short or lost
const receipt = (body, subject = 'Thank you for applying to Acme') => ev({ from: 'Acme Hiring Team <no-reply@ashbyhq.com>', subject, body: 'Hi Alex, ' + body });
is(receipt('we received your application for Software Engineer, Platform Tools and are delighted that you applied.'), { role: 'Software Engineer, Platform Tools' });
is(receipt('thank you for submitting your application for the Software Engineer, Full Stack, 270102 position.'), { role: 'Software Engineer, Full Stack' });
is(receipt('thanks for applying to the Full Stack Engineer role, and welcome.'), { role: 'Full Stack Engineer' });
is(receipt('thanks for applying for the Forward Deployed Engineer - US role at Acme. Your application has come through.'), { role: 'Forward Deployed Engineer - US' });
is(receipt('thanks for your interest in Acme and our Software Engineer - Fullstack role. Your application has been received.'), { role: 'Software Engineer - Fullstack' });

// --- text sent as UTF-8 but declared as something else
const utf8 = Buffer.from('the\u00a0Software Engineer', 'utf8').toString('base64');
assert.strictEqual(sb.decodePart_(utf8, 'ISO-8859-1'), 'the\u00a0Software Engineer');
assert.strictEqual(sb.decodePart_(Buffer.from('caf\u00e9', 'latin1').toString('base64'), 'ISO-8859-1'), 'caf\u00e9');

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

apps = sb.buildApplications_([mail('Orbit', 'Software Engineer', T0), no('Orbit', 'Software Engineer, Sensing Team', T0 + 3 * DAY)]);
assert.strictEqual(apps.length, 1, 'a longer title on the rejection is still the same application');
apps = sb.buildApplications_([mail('Orbit', 'Software Engineer II, Ads', T0), no('Orbit', 'Senior Software Engineer, Ads', T0 + 3 * DAY)]);
assert.strictEqual(apps.length, 2, 'a different level is a different application');

apps = sb.buildApplications_([no('Adlane', 'Software Engineer', T0)]);
assert.strictEqual(apps.length, 1, 'a rejection without a confirmation still counts as an application');

apps = sb.buildApplications_([mail('K Point', 'Software Engineer', T0), mail('K-Solutions', 'Software Engineer', T0 + HOUR)]);
assert.strictEqual(apps.length, 2, 'similar short names are different companies');

console.log('extraction: all assertions passed');
