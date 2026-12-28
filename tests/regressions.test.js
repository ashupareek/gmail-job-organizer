// Wordings that were labeled wrong at some point. Companies and people are invented.
const { load } = require('./load');
const sb = load();
const ATS = 'Acme Hiring Team <no-reply@ashbyhq.com>';
const cases = [
  // Receipts that describe the process. Not a decision, and not an invitation.
  [null, 'only able to contact the best matches', 'Thank you for applying to Acme!', 'Hi Alex, thank you for applying to Acme. Our hiring team will review your resume soon! Due to the high volume of applications, we are only able to contact candidates whose qualifications best match our current needs.'],
  [null, 'focus on aligned candidates', 'Thanks for your application', "We've received your application for the Software Engineer role. Our team personally reviews each resume. We are primarily focused on candidates whose backgrounds and experience are best aligned to the needs of the role. If other candidates have experiences better aligned to the role, you may not hear from us right away."],
  [null, 'notified once filled', 'Thank you for applying to Acme!', 'Thanks for taking the time to apply for the Software Engineer position. We will be reaching out directly only to those selected to move forward in the interview process. However, all applicants will be notified once the position has been filled.'],
  [null, 'not every candidate', 'Thank you for your application', "Our team is reviewing your application for the Software Engineer II role. Because we receive a high volume of applications, we're not able to move every candidate forward."],
  [null, 'if there is a match, an interview', 'Application Confirmation', 'We have successfully received your submission for the Software Engineer opportunity. Our team will review your skills to determine if there is a match. If there is, we will contact you by phone or email to schedule an interview.'],
  [null, 'typical process with phone screen', 'Thanks for your interest in Acme', 'Thank you for applying for the Senior Software Engineer position! Applications are typically reviewed within 10 business days and will result in a message to schedule a phone screen, placing your application on hold or sending a message that we will not be pursuing you further.'],
  [null, 'if we have questions', 'Acme received your job application!', 'We received your application and our recruiter will review your experience. If we have questions or would like to schedule a quick exploratory call, we will be in touch.'],
  [null, 'accommodation notice names the assessment', 'Job Application Successfully Submitted', 'We have received your application for the Software Engineer position. If you are an individual with a disability and need an accommodation, please email us prior to the expiration of your seven-day window to complete the online assessment.'],
  [null, 'privacy notice', 'Applicant Privacy Notice', 'This notice describes how we use the personal information you submit when you complete an application. Please review it and sign in to your account.'],

  // Rejections with unusual wording
  ['rejection', 'made the decision to not move forward', 'Acme Update', 'Thank you for your application to Acme for the Engineer role. At this time we have made the decision to not move forward.'],
  ['rejection', 'unfortunately not a match', 'Thank you from Acme', "Thank you for giving us the opportunity to consider you for the Front End Software Engineer role. Unfortunately, it's not a match for what we're looking for this time around. If you applied for other roles here we will be sure to review and follow up if there's a match."],
  ['rejection', 'unable to move forward', 'Thank you for your Interest', "Thank you for applying. Based on the information provided, we're unable to move forward as this role has specific requirements that must be met at the time of application."],
  ['rejection', 'unable to advance you', 'Thank you for your interest', 'We appreciate your time spent in applying for the Software Engineer I position. Currently, we are unable to advance you to the next step in the hiring process.'],
  ['rejection', 'cannot sponsor', 'Important information about your application', 'We received your application for the Software Engineer role. We noticed you indicated you would require sponsorship. Unfortunately, we are unable to support sponsorship for candidates in this role.'],
  ['rejection', 'closer match, other roles still open', 'Thank you for your interest', 'We have reviewed your background and have decided to move forward with candidates who are a closer overall match for the position. If you have applied for additional positions, your resume will be reviewed against those requirements.'],
  ['rejection', 'continue our search', 'Thank you for your interest', 'Thank you for your interest in our Software Engineer opportunity. After consideration, we have decided to continue in our search for a candidate whose skills are more closely matched to the needs of the organization.'],

  // Things to do
  ['assessment', 'culture survey', 'Next step for Software Developer', 'As part of our process, we ask all candidates to complete a short Culture Index survey. Please complete the survey here.'],
  ['assessment', 'culture test inside a receipt', "We've received your application", 'Thank you for your application for the Senior Engineer role. The next step in our process is to complete the Culture Test. Please take our Culture Test.'],
  ['todo', 'identity check', 'Reminder: Please verify your identity', 'This is a friendly reminder that Acme is requesting you to verify your identity. Click the link below to verify your identity.', 'Acme <noreply@crosschq.com>'],
  ['todo', 'recruiter asks for answers', 'Re: 15 min call', 'Excited to chat! A few things before the call about the Engineer role. Could you reply with short answers to these questions? Your resume is on file.', 'Recruiter <r@acme.com>'],
  [null, 'identity check from a bank', 'Please verify your identity', 'We noticed a new sign-in. Please verify your identity to continue using online banking.', 'My Bank <no-reply@mybank.example>'],
];
let bad = 0;
for (const [want, what, subject, body, from] of cases) {
  const r = sb.classify({ from: from || ATS, subject, body });
  if (r.category !== want) { bad++; console.log(`FAIL ${what}: want ${want}, got ${r.category} | ${r.why}`); }
}
console.log(`regressions: ${cases.length - bad}/${cases.length} pass`);
process.exitCode = bad ? 1 : 0;
