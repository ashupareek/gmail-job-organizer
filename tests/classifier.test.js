// Less common wordings, with invented companies and people.
const { load } = require('./load');
const sb = load();
const C = (cat, from, subject, body, extra = {}) => ({ cat, from, subject, body, ...extra });
const cases = [
  C('interview', 'Jane <jane@acme.com>', 'Next steps - Software Engineer', "Hi Alex, Congratulations! We'd like to invite you to a virtual onsite interview for the Frontend Engineer role. Please use the link below to schedule your interviews by Friday."),
  C('interview', 'no-reply@goodtime.io', 'Interview confirmation: Acme', 'Your interview with Acme for the Software Engineer position is confirmed for Tuesday at 2pm.'),
  C('interview', 'Recruiter <r@acme.com>', 'Re: Acme application', "Thanks for completing the online assessment! We'd love to move you forward to the next round of interviews. Could you share your availability for next week?"),
  C('interview', 'Recruiter <r@acme.com>', 'Rescheduling', 'Unfortunately, our interviewer is out sick and we need to reschedule your interview on Thursday for the Software Engineer role.'),
  C('interview', 'Recruiter <r@acme.com>', 'Acme - next steps', "We're excited to move forward with your application! The next step is a technical interview with the team for the role."),
  C('interview', 'Recruiter <r@acme.com>', 'Invitation: Technical Interview - Alex @ Tue Jan 6, 2027 2pm', 'Technical Interview - Alex\nJoin with Google Meet', { hasCalendarInvite: true }),
  C('interview', 'Recruiter <r@acme.com>', 'Onsite', "Thanks for your time on the phone screen yesterday! We'd like to schedule your onsite interviews with the team for the position."),
  C('assessment', 'support@hackerrankforwork.com', 'Acme Corp has invited you to take a test', 'You have been invited to take the Acme Software Engineer coding assessment. The test link expires in 7 days.'),
  C('assessment', 'Recruiter <r@acme.com>', 'Next step', "As the next step for the role, we'd like you to complete a take-home assignment. Please submit it by Monday 5pm."),
  C('assessment', 'noreply@hirevue.com', 'Complete your video interview for Acme', 'Please complete your HireVue video interview for the Software Engineer position within 5 days.'),
  C('assessment', 'no-reply@codesignal.com', 'Reminder: complete your coding challenge', "Don't forget to complete your coding challenge for the Acme application by tomorrow!"),
  C('screening', 'Recruiter <r@northwind.com>', 'role', "Hi Alex, I'm a recruiter at Northwind. I came across your profile and would love to set up a quick call to discuss our Full Stack Engineer role. If you're interested, please share your availability."),
  C('screening', 'no-reply@greenhouse.io', 'Acme - phone screen', 'Thanks for applying! The next step is a 30-minute phone screen with our recruiting team. Please pick a time using this link.'),
  C('screening', 'noreply@myworkday.com', 'Screening questions', 'Please complete the following screening questions to continue your application for Software Engineer, New Grad.'),
  C('todo', 'noreply@checkr.com', 'Action required: complete your background check', 'Please fill out the background check forms for your offer with Acme by December 30.'),
  C('todo', 'acme@myworkday.com', 'Your application is incomplete', 'Your application for Software Developer is incomplete. Please finish your application before the posting closes.'),
  C('todo', 'Recruiter <r@acme.com>', 'Your offer from Acme', "Congratulations! We're pleased to extend you an offer for the Software Engineer position. Please review and sign your offer letter via DocuSign by January 5."),
  C('rejection', 'Recruiter <r@acme.com>', 'Update', 'Thank you for taking the time to interview with us for the role. After much deliberation, we have decided not to move forward with your candidacy.'),
  C('rejection', 'Recruiter <r@acme.com>', 'Acme interview update', 'Unfortunately, we had to cancel your interview scheduled for Friday as the position has been put on hold.'),
  C('rejection', 'no-reply@lever.co', 'Your application', 'We regret to inform you that you were not selected for the Software Engineer position.'),
  C(null, 'newsletter@frontend.weekly', 'Frontend Weekly #312', 'This week we interview the founder of Webhost about the future of frontend. Plus: 5 React tips.'),
  C(null, 'jobalerts-noreply@linkedin.com', '30 new jobs for Frontend Engineer', 'Software Engineer at Acme. Apply now.'),
  C(null, 'alert@indeed.com', 'Software Engineer jobs you might be interested in', 'Acme is hiring a Software Engineer.'),
  C(null, 'alerts@mybank.com', 'Action required: verify your account', 'Please verify your account by Friday to avoid interruption.'),
  C(null, 'Pat Lee <plee@university.example>', 'Scheduling results', 'Can we meet Thursday to discuss the scheduling results? Please send me the latest plots by Wednesday.'),
  C('interview|null', 'Recruiter <r@acme.com>', 'Re: Interview availability', "Sounds good, talk soon!\n\nOn Mon, Dec 1, 2026 at 10:00 AM Alex <a@gmail.com> wrote:\n> I'd love to schedule an interview for the role. I'm free Tuesday."),
  C(null, 'no-reply@greenhouse.io', 'Thank you for applying', 'Thank you for applying to Acme! Your application has been received. If your qualifications match our needs, a recruiter will contact you to schedule a phone screen.'),
  C(null, 'no-reply@greenhouse.io', 'Thank you for applying', 'Thanks for applying. If you are not selected for an interview, we will notify you by email. If selected, you will be invited to schedule an interview.'),
];
let bad = 0;
for (const c of cases) {
  const r = sb.classify({ from: c.from, subject: c.subject, body: c.body, hasCalendarInvite: !!c.hasCalendarInvite });
  const ok = String(c.cat).split('|').includes(String(r.category));
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} want=${c.cat} got=${r.category}${r.review ? '(review)' : ''} | ${c.subject} | ${r.why}`);
}
console.log(`\n${cases.length - bad}/${cases.length} synthetic cases pass`);
process.exitCode = bad ? 1 : 0;
