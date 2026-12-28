/**
 * Gmail Job-Search Organizer
 * ------------------------------------------------------------------
 * Labels every incoming email that is part of your job search as one of:
 *   Assessment · Screening · Interview · Rejection · To Do
 * Low-confidence matches get "Needs Review". Everything else is left alone.
 *
 * It uses these labels if you already have them and creates the missing ones,
 * plus "Skip Auto-Label".
 * It only adds or removes these labels. It never sends, deletes, forwards or
 * opens links. Archiving is off unless you turn it on in CONFIG.ARCHIVE.
 *
 * Run these from the editor (pick the function in the toolbar, then Run):
 *   setup()      Run this first. Creates labels and starts the 5-minute trigger.
 *   preview()    Dry run. Logs how the last 7 days would be labeled. Changes nothing.
 *   backfill()   Labels older mail (last BACKFILL_DAYS days). Continues by itself.
 *   status()     Last run, label counts, recent errors.
 *   recheck()    After updating the script: re-checks the last BACKFILL_DAYS days with the new rules.
 *   setupTracker()  Makes a Google Sheet with every application and its status, and keeps it up to date.
 *   uninstall()  Stops all triggers. Labels stay.
 *
 * Mail you labeled yourself is never relabeled. To keep the organizer away
 * from a conversation, add the "Skip Auto-Label" label to it.
 */

// ============================== SETTINGS ==============================

const CONFIG = {
  RUN_EVERY_MINUTES: 5,          // 1, 5, 10, 15 or 30
  LOOKBACK: '3d',                // each run looks for unprocessed mail this recent
  PREVIEW_DAYS: 7,
  PREVIEW_MAX: 150,
  PROGRESS_EVERY: 25,            // log a progress line every N emails
  BACKFILL_DAYS: 90,
  BACKFILL_WINDOW_DAYS: 7,
  MAX_RUNTIME_MS: 4.5 * 60 * 1000,   // Apps Script stops a run at 6 minutes
  UNITS_PER_MINUTE: 5500,            // stays under Gmail's 6,000 units/min per-user limit
  THRESHOLDS: { apply: 0.70, review: 0.50 },
  NON_JOB_FACTOR: 0.3,           // scores are multiplied by this when mail isn't job-related
  CONDITIONAL_FACTOR: 0.4,       // "if you are selected, we'll schedule an interview"
  ACK_FACTOR: 0.5,               // "thanks for applying" emails without a real invitation
  TODO_OVERLAY: false,           // true: add To Do next to another label when there's a deadline
  STAGE_PROGRESSION: true,       // a newer stage clears older stage labels the organizer set in the same thread
  ARCHIVE: { rejection: false, interview: false, assessment: false, screening: false, todo: false },
  ARCHIVE_MIN_CONFIDENCE: 0.90,
  EXTRA_ATS_DOMAINS: [],         // e.g. 'careers.mycompany.com'
  EXTRA_IGNORE_SENDERS: [],      // exact addresses or whole domains to skip
};

const EXEC_START_ = Date.now();    // Google stops any run after 6 minutes, so time is counted from here

// Label names. A label you already have with the same name is used as it is.
const LABELS = {
  assessment: { name: 'Assessment' },
  screening:  { name: 'Screening' },
  interview:  { name: 'Interview', bg: '#4a86e8', fg: '#ffffff' },
  rejection:  { name: 'Rejection' },
  todo:       { name: 'To Do' },
  review:     { name: 'Needs Review', bg: '#fad165', fg: '#000000' },
  ignore:     { name: 'Skip Auto-Label' },
  processed:  { name: '_organizer/processed', hidden: true },
  auto:       { name: '_organizer/auto', hidden: true },
};
const PARENT_LABELS = [{ name: '_organizer', hidden: true }];

const CATEGORIES = ['rejection', 'interview', 'assessment', 'screening', 'todo'];
const PRECEDENCE = ['rejection', 'interview', 'assessment', 'screening'];   // first match wins
const STAGE_RANK = { screening: 1, assessment: 2, interview: 3, rejection: 4 };
const BASE_QUERY = '-in:sent -in:drafts -in:chats';

// ============================== RULES ==============================

const RULES = {
  atsDomains: [
    'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'myworkday.com', 'myworkdayjobs.com',
    'ashbyhq.com', 'icims.com', 'smartrecruiters.com', 'jobvite.com', 'taleo.net',
    'successfactors.com', 'workablemail.com', 'workable.com', 'bamboohr.com', 'breezy.hr',
    'breezy-mail.com', 'crosschq.com', 'recruitee.com', 'recruitee-inbox.com', 'applytojob.com', 'eightfold.ai',
    'avature.net', 'oraclecloud.com', 'gem.com', 'dover.com', 'joinhandshake.com', 'wellfound.com',
    'pinpoint.email', 'pinpointhq.com', 'teamtailor.com', 'hibob.com', 'ats.rippling.com',
    'newtonsoftware.com', 'jobdiva.com', 'phenompeople.com',
    'hireright.com', 'sterlingcheck.com', 'checkr.com', 'fadv.com', 'goodhire.com',
  ],
  assessmentDomains: [
    'hackerrank.com', 'hackerrankforwork.com', 'codesignal.com', 'codility.com', 'hirevue.com',
    'testgorilla.com', 'codingame.com', 'coderbyte.com', 'imocha.io', 'mettl.com', 'harver.com',
    'criteriacorp.com', 'shl.com', 'vervoe.com', 'qualified.io', 'sovaassessment.com',
    'rembrandtadvantage.com', 'gallupmail.com',
  ],
  schedulingDomains: ['calendly.com', 'goodtime.io', 'modernloop.io', 'karat.io', 'karat.com', 'paradox.ai', 'prelude.co'],
  ignoreSenders: [
    'jobalerts-noreply@linkedin.com', 'jobs-listings@linkedin.com', 'newsletters-noreply@linkedin.com',
    'notifications-noreply@linkedin.com', 'alert@indeed.com',
  ],
  ignoreSubject: /\bjob alerts?\b|\bnew jobs? (?:for you|matching|similar to|near)\b|\bjobs? (?:you (?:may|might) (?:like|be interested in)|recommended for you|picked for you)\b|\b\d+\+? new (?:jobs?|openings|roles)\b|\bsimilar jobs\b|\bjobs? digest\b|\b(?:is|are) hiring\b|\bjust posted\b|\binstant alert\b|\byour application was (?:sent|viewed)\b|\binsights:|\bjob openings\b|\bsalary trends\b|\bmatching jobs\b|\binterview odds\b|\b(?:land|get|getting|win|boost|increase)\b[^|]{0,25}\binterviews\b|\bcosting you interviews\b|\btailored resume\b|\btell us about your experience\b|\b(?:make|sharpen|improve|tighten|polish) your (?:resume|cv)\b|\bsurvey\b|\bhow did we do\b|\bshare your feedback\b|\bprivacy (?:notice|policy|statement)\b/i,
  ignoreDomains: ['jobright.ai', 'simplify.jobs'],

  // Signals that the email is about a job application at all.
  gate: [
    /\byour (?:job )?application\b/i,
    /\bappl(?:ied|ying|ication) (?:to|for|with)\b/i,
    /\b(?:the|this|our|an?)\s+(?:[\w\-\/&,()|.:]+\s+){0,10}(?:role|position|opening|opportunity|requisition)\b/i,
    /\bcandida(?:te|tes|cy)\b/i,
    /\brecruit(?:er|ers|ing|ment)\b/i,
    /\bhiring (?:team|manager|process|committee|decision|assessments?)\b/i,
    /\btalent (?:acquisition|team|partner|attraction)\b/i,
    /\b(?:job|employment) (?:application|offer|opportunity|opening)\b/i,
    /\binterview(?:s|ed|ing|er|ers)?\b/i,
    /\b(?:resume|résumé)\b/i,
    /\b(?:internship|new grad|entry[- ]level|early career)\b/i,
    /\b(?:background check|offer letter|onboarding|start date)\b/i,
    /\bjoin(?:ing)? our (?:growing )?team\b/i,
  ],

  // Any of these in the subject or preview means the full email is worth reading.
  maybeJob: /\b(?:appl(?:y|ied|ying|icants?|ications?)|candida\w+|positions?|roles?|recruit\w*|hiring|hire|interview\w*|assessments?|offers?|resume|careers?|talent|jobs?|opportunit\w+|your interest|next steps?|screening|onboarding|engineer\w*|developer|intern\w*|software|full[- ]?stack|front[- ]?end|back[- ]?end)\b/i,

  // A job word in the subject counts as one more signal.
  gateSubject: /\b(?:application|candidacy|interview|assessment|role|position|offer|recruit\w*)\b/i,

  // "Thanks for applying" style emails...
  ack: /\bthank(?:s| you)(?: so much| very much)?(?: again)? for (?:applying|your application|submitting your application|your interest|considering)\b|\bappreciate your interest in (?:joining|applying|working)\b|\bonly (?:those|candidates|applicants) selected (?:for (?:an )?interviews? )?will be contacted\b|\b(?:received|receipt of) your application\b|\byour application (?:has been|was) (?:received|submitted)\b|\bapplication received\b|\bsubmitted successfully\b/i,
  // The email says your application is still to be looked at.
  pending: /\b(?:will|shall)\s+(?:[\w']+\s+){0,3}?(?:review|be reviewed|be reviewing|consider)\b|\b(?:is|are) (?:currently |now |still |being )*(?:reviewing|reviewed)\b|\bpersonally reviews\b|\b(?:we|we've|we have) (?:successfully )?received your (?:job )?(?:application|submission|resume)\b/i,
  // Rejection phrases that only describe who they look for or are plain courtesies. They are not a decision by themselves.
  notDecisions: ['R7', 'R7c', 'R7d', 'R10', 'R11', 'R12', 'R13'],
  // ...unless they also ask you to do something now.
  invite: /\b(?:invite you to|(?:we|i)(?:'d| would) like to invite|you(?:'re| are) invited|next step (?:is|will be)|as (?:a|the|your) next step|please (?:complete|take|schedule|book|select|choose|pick|click|log ?in)|use (?:the|this) link to (?:schedule|book|complete|begin|start)|click (?:the link|below|here)|(?:you can|please|to) schedule|schedule (?:time|a time|directly|your|our)|(?:we|i)(?:'d| would) like to schedule|at your earliest convenience|to begin your)\b/i,

  categories: {
    rejection: [
      { id: 'R1', re: /\b(?:decided|chosen|elected|opted|made the decision) to (?:move|proceed|go|continue|pursue|progress|advance)\s+(?:forward\s+|ahead\s+)?with\s+(?:other|another|different|a different)\s+(?:candidates?|applicants?|individuals?|persons?|people|profiles?)/i, w: 0.92, job: true, neg: false },
      { id: 'R2', re: /\b(?:will not|won't|would not|wouldn't|unable to|not able to|aren't able to|weren't able to|cannot|can't|not in (?:a|the) position to|not)\s+(?:to\s+)?(?:be\s+(?:able\s+to\s+)?)?(?:moving|move|proceed(?:ing)?|advanc(?:e|ing)|progress(?:ing)?|continu(?:e|ing)|pursu(?:e|ing))\s+(?:forward\s+)?(?:with\s+(?:your|you)\b|with the (?:recruitment|hiring|interview|application|recruiting) process\b|in (?:the|our) (?:interview |hiring |recruiting |application |recruitment )?process\b|your\b|to the next\b|further\b|(?:at |for )?this time\b|right now\b|for now\b|at (?:the|this) moment\b|at present\b)(?!\s+(?:\w+\s+)?(?:interview|call|meeting|appointment|session))/i, w: 0.88, neg: false },
      { id: 'R2b', re: /\bnot (?:to |be )?(?:move|moving|advance|advancing|progress|progressing|proceed(?:ing)?)\s+(?:you|your (?:application|candidacy|profile))\s+(?:forward|ahead|further|to the next)/i, w: 0.88, job: true, neg: false },
      { id: 'R2e', re: /\b(?:unable|not able) to (?:move|proceed|advance|progress|continue)(?: you| your (?:application|candidacy|profile))?(?: forward| ahead| further)?(?: (?:as|because|since|due to|in (?:the|our)|to the next|with (?:your|you|this|the))\b|\s*[.;])/i, w: 0.88, job: true, neg: false },
      { id: 'R3', re: /\b(?:position|role|opening|requisition|job)\s+(?:has|have)\s+(?:now\s+|since\s+|already\s+)?been\s+(?:filled|closed|cancel+ed|put on hold)/i, w: 0.75, neg: false },
      { id: 'R2c', re: /\bdecided not to (?:move|proceed|go|continue|advance|progress|pursue)\b/i, w: 0.88, neg: false, job: true },
      { id: 'R3c', re: /\b(?:decided to |have |just |already )(?:close|closed|filled|cancel+ed) (?:the|this|our) (?:[\w\/&,()+.-]+ ){0,7}?(?:role|position|requisition|opening)\b/i, w: 0.8, neg: false, job: true },
      { id: 'R3d', re: /\b(?:position|role|requisition|job) (?:cancel+ed|closed|filled)\b/i, w: 0.75, neg: false, where: 'subject' },
      { id: 'R2d', re: /\b(?:will not|won't|unable to|not able to|cannot|can't|no longer) (?:be )?(?:continue to )?consider(?:ing)? (?:you|your)\b/i, w: 0.88, neg: false, job: true },
      { id: 'R22', re: /\bcontinue (?:in |with )?(?:our|the) search for (?:an? |other )?candidates?\b/i, w: 0.85, neg: false, job: true },
      { id: 'R23', re: /\bunable to hire\b/i, w: 0.8, neg: false },
      { id: 'R3b', re: /\b(?:hired|selected|found) (?:someone|another candidate|a candidate|the right candidate) for (?:this|the) (?:role|position)\b|\b(?:recently |have |has )?closed (?:the|this) (?:position|role|requisition|opening)\b/i, w: 0.8, neg: false },
      { id: 'R4', re: /\bregret to (?:inform|let you know|tell you|advise)/i, w: 0.85, neg: false },
      { id: 'R5', re: /\b(?:not|weren't|were not|was not|wasn't|has not|have not)\s+(?:been\s+)?(?:selected|chosen|shortlisted)\b/i, w: 0.85, neg: false },
      { id: 'R6', re: /\b(?:pursue|pursuing|proceed with|proceeding with|move (?:forward|ahead) with|moving (?:forward|ahead) with|focus on|go with)\s+(?:other|another|different|more qualified)\s+(?:candidates?|applicants?|individuals?|profiles?)/i, w: 0.9, job: true, neg: false },
      { id: 'R7', re: /\b(?:candidates?|applicants?|profiles?|individuals?)\s+(?:whose|that|who)\s+(?:[\w']+\s+){0,6}?(?:more closely|better|more|closer|stronger|best|most)\s+(?:overall\s+)?(?:match|matches|align|aligns|aligned|fit|fits|meet|meets|suited)\b/i, w: 0.85, job: true, neg: false },
      { id: 'R6b', re: /\b(?:identified|selected|chosen|concentrate (?:our )?(?:attention |efforts )?on|focus(?:ing)? (?:our (?:attention|efforts) )?on)\s+(?:other|another|different)\s+(?:candidates?|applicants?|individuals?)/i, w: 0.9, neg: false, job: true },
      { id: 'R7d', re: /\bcandidates? (?:whose|that|who|with)\b[^.!?\n]{0,90}?\bmore closely (?:match|align|fit|meet)/i, w: 0.85, neg: false, job: true },
      { id: 'R7c', re: /\bother (?:candidates|applicants|individuals)\s+(?:who|whose|that|with)\b/i, w: 0.85, neg: false },
      { id: 'R7b', re: /\bdecided to (?:move|proceed|go) (?:forward |ahead )?with (?:candidates?|applicants?|individuals?) (?:who|whose|that)\b/i, w: 0.9, job: true, neg: false },
      { id: 'R8', re: /\bno longer (?:be(?:ing)? )?(?:consider(?:ed|ing)|under consideration|in consideration|moving forward|proceeding)/i, w: 0.85, neg: false },
      { id: 'R9', re: /\b(?:will not|won't|cannot|can't|unable to|not able to) (?:be )?(?:offer(?:ing)?|extend(?:ing)?) (?:you )?(?:an? |the )?(?:offer|position|role|interview|employment)\b/i, w: 0.85, neg: false },
      { id: 'R10b', re: /\b(?:don't|do not|didn't|did not)\s+see\s+(?:a|an)\s+(?:strong\s+|good\s+|clear\s+)?(?:match|fit|alignment)\b/i, w: 0.8, neg: false },
      { id: 'R19', re: /\b(?:do not|don't) (?:currently )?have (?:any |an? )?(?:\w+ ){0,2}?(?:positions?|roles?|openings?|opportunit\w+) (?:that|which) (?:(?:are|is|would be) an? (?:\w+ )?(?:match|fit)|aligns?|match(?:es)?|fits?)\b/i, w: 0.85, neg: false },
      { id: 'R20', re: /\blimit (?:our|the) search to (?:those |other )?candidates\b/i, w: 0.8, neg: false },
      { id: 'R21', re: /\b(?:won't|will not|unable to|not able to)\s+(?:be able to\s+)?invite you to (?:the next|an? interview|interview)/i, w: 0.85, neg: false },
      { id: 'R10', re: /\b(?:is not|isn't|not|wasn't|was not)\s+(?:the\s+(?:best|right)\s+|a\s+(?:good\s+|strong\s+|great\s+)?)(?:fit|match)\b(?! every)/i, w: 0.65, neg: false },
      { id: 'R11', re: /\bwish(?:ing)? you (?:the (?:very )?best|all the best|(?:much |every )?success|(?:good |best of )?luck|well) (?:in|with|on) (?:your|the) (?:job )?(?:search|future|career|endeavou?rs)/i, w: 0.35, neg: false },
      { id: 'R25', re: /\b(?:made|reached|come to|taken) (?:the|a|our) (?:[\w]+ )?decision (?:to not|not to) (?:move|proceed|go|continue|advance|progress|pursue)\b/i, w: 0.9, neg: false, job: true },
      { id: 'R24', re: /\b(?:unfortunately|regrettably|sorry)\b[^.!?\n]{0,80}\b(?:not|isn't|wasn't)\s+(?:quite\s+)?(?:a|an|the)\s+(?:\w+\s+)?(?:match|fit)\b/i, w: 0.85, neg: false },
      { id: 'R12', re: /\bkeep your (?:resume|résumé|cv|information|profile|details) on file\b/i, w: 0.35, neg: false },
      { id: 'R13', re: /\bunfortunately\b/i, w: 0.25, neg: false },
      { id: 'R14', re: /\b(?:application|candidacy)\s+(?:status\s+)?(?:has been|was|is)\s+(?:declined|rejected|unsuccessful)\b/i, w: 0.85, neg: false },
      { id: 'R15', re: /\bunsuccessful\b/i, w: 0.4, neg: false },
      { id: 'R16', re: /\b(?:go|move|went|moved|going|moving|head(?:ed|ing)?) in (?:a |another )?(?:different )?direction\b/i, w: 0.75, neg: false },
      { id: 'R17', re: /\b(?:decided not to fill|no longer (?:available|open|hiring for))\b/i, w: 0.6, neg: false },
      { id: 'R18', re: /\b(?:unable|not able) to (?:offer|provide|support) (?:visa )?sponsorship\b/i, w: 0.8, neg: false },
    ],
    interview: [
      { id: 'I1', re: /\b(?:schedul(?:e|ing)|book(?:ing)?|set(?:ting)? up|arrang(?:e|ing)|confirm(?:ing|ed)?|reschedul(?:e|ing|ed)|invit(?:e|ed|ing|ation)(?: you)? to|move (?:you )?forward (?:to|with)(?: an?| the)?|coordinat(?:e|ing))\s+(?:[\w\-]+\s+){0,4}interviews?\b/i, w: 0.85, job: true, unless: /screen|hirevue|on-?demand|one-?way|recorded|asynchronous|video assessment/i },
      { id: 'I2', re: /\binterviews?\s+(?:invitation|invite|confirmation|confirmed|details|schedule|scheduled|availability|loop|itinerary|logistics|reminder|request|slot|is (?:confirmed|scheduled|set))\b/i, w: 0.8, job: true, unless: /screen/i },
      { id: 'I3', re: /\b(?:on-?site|virtual on-?site|final[- ]round|super ?day|panel interview|technical interview|team interview|hiring manager interview|system design interview|behavioral interview|coding interview)\b/i, w: 0.4 },
      { id: 'I4', re: /\byour (?:upcoming |next |scheduled )?interviews?\b(?!\s+(?:odds|chances|skills|prep\w*|tips|questions|game|performance))/i, w: 0.65, unless: /screen/i },
      { id: 'I5', re: /\b(?:next|second|third|2nd|3rd) round\b/i, w: 0.45 },
      { id: 'I6', re: /\binterview(?:s|ing)?\b/i, w: 0.4, where: 'subject', unless: /screen|hirevue/i },
      { id: 'I7', re: /^(?:updated )?invitation:/i, w: 0.45, where: 'subject' },
      { id: 'I8', re: /\b(?:like|love|want|happy|excited) to (?:interview|meet with) you\b/i, w: 0.8, job: true },
      { id: 'I9', re: /\bnext (?:step|stage|round) (?:is|will be|would be) (?:an?|the|your) (?:[\w-]+\s+){0,3}interviews?\b/i, w: 0.85, job: true },
    ],
    assessment: [
      { id: 'A1', re: /\b(?:online|technical|coding|skills?|cognitive|aptitude|personality|programming|psychometric|pre-?employment|pre-?hire|talent|hiring|behaviou?ral|game-based|general (?:coding )?ability|software fundamentals|work style|situational judge?ment)\s+(?:assessments?|challenges?|tests?|exercises?|evaluations?)\b/i, w: 0.85 },
      { id: 'A11', re: /\b(?:culture|personality|cognitive|aptitude|predictive|behaviou?ral)\s+(?:index\s+)?(?:index|test|survey|questionnaire)\b/i, w: 0.82, job: true },
      { id: 'A2', re: /\btake[- ]?home\s+(?:assignment|exercise|project|challenge|test|task|assessment)\b/i, w: 0.85, job: true },
      { id: 'A3', re: /\b(?:complete|start|begin|take|finish|submit)\s+(?:(?:the|this|your|an?|our)\s+)?(?:[\w\-]+\s+){0,2}(?:assessments?|coding challenge|evaluation)\b/i, w: 0.75 },
      { id: 'A4', re: /\bassessments?\s+(?:link|invitation|invite|deadline|reminder|expires?|window|due|pending)\b/i, w: 0.8 },
      { id: 'A5', re: /\b(?:hackerrank|codesignal|codility|hirevue|testgorilla|codingame|coderbyte|imocha|mettl|criteria corp|vervoe|sova)\b/i, w: 0.7 },
      { id: 'A6', re: /\b(?:hirevue|on-?demand|one-?way|recorded|asynchronous|async)\s+(?:video\s+)?interview\b/i, w: 0.85, job: true },
      { id: 'A7', re: /\bOA\b/, w: 0.5 },
      { id: 'A8', re: /\bassessments?\b/i, w: 0.55, where: 'subject' },
      { id: 'A9', re: /\bnext (?:step|stage)\b[^.!?\n]{0,60}\bassessments?\b/i, w: 0.8 },
      { id: 'A10', re: /\bassessments? (?:has been |was )?(?:successfully )?completed\b|\bcompleted (?:the|your) [\w ]{0,20}assessment\b/i, w: 0.6 },
    ],
    screening: [
      { id: 'S1', re: /\b(?:phone|recruiter|initial|introductory|intro|preliminary|exploratory|first[- ]round)\s+(?:screen(?:ing)?|call|chat|conversation|discussion|connect)\b/i, w: 0.8, job: true },
      { id: 'S1b', re: /\b(?:quick|brief|short)\s+(?:call|chat|conversation)\b/i, w: 0.45 },
      { id: 'S2', re: /\bscreening\s+(?:call|interview|questions?|questionnaire|form|survey|conversation|chat)\b/i, w: 0.8, job: true },
      { id: 'S4', re: /\b(?:learn|hear) (?:a bit )?more about (?:you|your (?:background|experience|interests?))\b/i, w: 0.35 },
      { id: 'S5', re: /\b\d{2}[- –]?min(?:ute)?s?\s+(?:call|chat|conversation|phone call|video call|zoom|teams)\b/i, w: 0.5 },
      { id: 'S6', re: /\b(?:phone screen|recruiter (?:call|screen)|screening)\b/i, w: 0.65, where: 'subject' },
      { id: 'S7', re: /\b(?:came across|found|saw|reviewed) your (?:profile|resume|résumé|background)\b/i, w: 0.5 },
      { id: 'S8', re: /\byour application is (?:now )?(?:under|in) review\b/i, w: 0.4 },
      { id: 'S9', re: /\b(?:automated|virtual|ai)\s+screening\b|\b(?:recruiting|screening)\s+bot\b|\bchat ?bot\b/i, w: 0.8, job: true },
      { id: 'S10', re: /\b(?:answer|complete)\s+(?:a few |some |the following )?(?:additional|pre-?screening|knock-?out|screening) questions\b|\b(?:a few|some) (?:additional|pre-?screening) questions\b/i, w: 0.55 },
      { id: 'S10b', re: /\b(?:like to ask you|please answer|answer) (?:a few|some) (?:more |additional |quick |other )?questions\b/i, w: 0.75, job: true },
      { id: 'S11', re: /\bto proceed (?:further )?with your application\b/i, w: 0.4 },
      { id: 'S12', re: /\bschedule (?:some )?time to (?:chat|talk|connect|speak|learn more)\b|\bschedule (?:our|a|an) (?:conversation|chat|call|intro)\b/i, w: 0.75 },
    ],
    todo: [
      { id: 'D1', re: /\b(?:please|kindly)\s+(?:\w+\s+)?(?:complete|submit|provide|sign|upload|confirm|fill (?:out|in)|send|verify|update|return|review and sign|accept|respond|reply|finish)\b/i, w: 0.4 },
      { id: 'D12', re: /\b(?:could|can|would|will) you (?:please |also |kindly )*(?:reply|respond|answer|send|share|complete|fill (?:out|in)|provide)\b/i, w: 0.7, job: true },
      { id: 'D2', re: /\baction (?:required|needed|item)\b/i, w: 0.75 },
      { id: 'D3', re: /\b(?:by|before|no later than|due(?: by| on)?|deadline(?: is| of)?:?)\s+(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|end of (?:day|week)|eod|eow|midnight|\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}\/\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2})/i, w: 0.4 },
      { id: 'D4', re: /\b(?:background check|drug (?:test|screen)|reference check|i-9|w-4|onboarding (?:documents?|paperwork|forms?|tasks?)|offer letter|e-?signature|docusign|adobe sign|signature (?:request|required))\b/i, w: 0.55 },
      { id: 'D5', re: /\b(?:application is (?:still )?incomplete|incomplete application|(?:please|kindly|need to|must|still)\s+(?:complete|finish)\s+(?:your|the)\s+application|missing (?:information|documents?|items?))\b/i, w: 0.7 },
      { id: 'D6', re: /\b(?:expires?|expiring|link (?:will )?expire)\s+(?:in|on|after)\b/i, w: 0.35 },
      { id: 'D7', re: /\b(?:reminder|action required|to-?do|due)\b/i, w: 0.45, where: 'subject' },
      { id: 'D8', re: /\b(?:please|kindly)\s+(?:respond|reply|get back to (?:us|me)|let (?:us|me) know)\s+(?:by|within|before|at your earliest)\b|\b(?:respond|reply)\s+(?:no later than|by)\s+(?:\w+day|tomorrow|\d)/i, w: 0.5 },
      { id: 'D13', re: /\b(?:please|to|must|need to) verify your identity\b/i, w: 0.8 },
      { id: 'D9', re: /\bverify (?:your )?email(?: address)?\b|\bverification link\b/i, w: 0.6 },
      { id: 'D11', re: /\b(?:not (?:yet )?been submitted|saved as a draft|draft (?:of your )?(?:job )?application|application draft|(?:complete|completing|finish|finishing) the remaining steps)\b/i, w: 0.75 },
      { id: 'D10', re: /\bincomplete steps?\b|\byou can (?:complete|finish) your application\b/i, w: 0.7 },
    ],
  },
};

const NEG_RE = /\b(?:no|not|never|without|isn't|aren't|won't|wouldn't|don't|doesn't|didn't|cannot|can't|unable to)\b/i;
const NEG_SAFE_RE = /\b(?:don't|do not|didn't|did not|won't|will not)\s+(?:forget|hesitate|miss)\b|\bnot only\b|\bno later than\b|\bif not\b|\bno-?reply\b/gi;
const COND_RE = new RegExp([
  // "if your experience aligns / seems like a good fit / matches our requirements"
  "\\b(?:if|should|once|in the event|whether)\\b[^.!?\\n]{0,100}?\\b(?:fit|fits|match|matches|align|aligns|resonate|resonates|qualif\\w*|selected|shortlisted|chosen|successful|invited|considered|filled|closed)\\b",
  // General statements about how the process works, not about you
  "\\b(?:candidates|applicants|those|anyone|individuals)\\s+(?:who\\s+(?:are|were)\\s+|that\\s+are\\s+)?not\\s+(?:selected|chosen|moving)\\b",
  "\\b(?:that|this|which)\\s+means\\b|\\bif you see\\b|\\bno longer open\\b[^.!?\\n]{0,80}\\bor\\b",
  "\\b(?:all|every)\\s+(?:applicants?|candidates?)\\s+will\\b",
  "\\bonly\\s+(?:be\\s+)?(?:able\\s+to\\s+)?(?:contact|reach\\s+out|respond|reply|notify|get\\s+back)\\b",
  "\\b(?:will|may|can)\\s+result\\s+in\\b|\\bapplications\\s+are\\s+(?:typically|usually|generally)\\b",
  "\\bif\\s+there\\s+(?:is|are),?\\s+(?:an?\\s+|any\\s+)?(?:we|our|someone|good|strong|potential|mutual|match|fit|interest)\\b|\\bif\\s+we\\s+have\\b",
  "\\bif\\s+you(?:'ve|\\s+have)?\\s+(?:also\\s+)?applied\\b",
  "\\b(?:need|request|requires?)\\s+(?:an?\\s+)?(?:reasonable\\s+)?accommodations?\\b",
  // "if we decide / determine / find ..."
  "\\b(?:if|should|once|when)\\s+we\\s+(?:decide|determine|feel|think|move|proceed|would like|see|find|identify|need|believe|have any)\\b",
  "\\b(?:if|whether|when)\\s+(?:it|this|that|there|you|your\\s+\\w+)(?:'s|\\s+is|\\s+are|'re)?\\s+(?:determined|decided|not)\\b",
  // "if you are not selected", "should your application not proceed"
  "\\b(?:if|should|in case)\\s+(?:you|we|your\\s+\\w+)\\s+(?:[\\w']+\\s+){0,2}not\\b",
  "\\bin the event\\b",
].join('|'), 'i');

compileRules_();

// ============================== ENTRY POINTS ==============================

function setup() {
  ensureLabels_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(CONFIG.RUN_EVERY_MINUTES).create();
  const st = Store_.load();
  if (!st.setupAt) st.setupAt = new Date().toISOString();
  Store_.save(st);
  console.log('Labels ready. The organizer now runs every ' + CONFIG.RUN_EVERY_MINUTES +
    ' minutes. Labeling unprocessed mail from the last ' + CONFIG.LOOKBACK + ' now...');
  run();
  status();
}

/** The trigger handler. Labels new mail. */
function run() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  const started = Date.now();
  const st = Store_.load();
  try {
    const ctx = context_();
    retryPending_(ctx);
    const ids = unprocessedIds_(BASE_QUERY + ' newer_than:' + CONFIG.LOOKBACK, ctx, 300).reverse(); // oldest first
    if (ids.length > CONFIG.PROGRESS_EVERY) console.log('Labeling ' + ids.length + ' new emails...');
    for (let i = 0; i < ids.length; i++) {
      if (Date.now() - started > CONFIG.MAX_RUNTIME_MS) { console.log('Time limit reached; the next run continues.'); break; }
      if (safeProcess_(ids[i], ctx, st) === 'STOP') break;
      if ((i + 1) % CONFIG.PROGRESS_EVERY === 0) console.log('... ' + (i + 1) + '/' + ids.length + ' done');
    }
    st.lastRun = new Date().toISOString();
  } catch (e) {
    pushError_(st, '-', e);
    throw e;
  } finally {
    if (trackerId_()) flushTracker_(st, true);
    Store_.save(st);
    lock.releaseLock();
  }
}

/** Dry run: logs how recent mail would be labeled. Changes nothing. */
function preview() {
  const started = Date.now();
  console.log('PREVIEW: checking up to ' + CONFIG.PREVIEW_MAX + ' emails from the last ' + CONFIG.PREVIEW_DAYS +
    ' days. Nothing will be changed. Job emails are listed as they are checked.');
  const ids = listIds_(BASE_QUERY + ' newer_than:' + CONFIG.PREVIEW_DAYS + 'd', CONFIG.PREVIEW_MAX);
  console.log('Found ' + ids.length + ' emails.');
  const counts = {};
  let rows = [], agree = 0, disagree = 0, checked = 0;
  const flush = function () { if (rows.length) console.log(rows.join('\n')); rows = []; };
  for (let i = 0; i < ids.length; i++) {
    if (Date.now() - started > CONFIG.MAX_RUNTIME_MS) { rows.push('(stopped early: time limit)'); break; }
    checked = i + 1;
    if (i && i % CONFIG.PROGRESS_EVERY === 0) { flush(); console.log('... ' + i + '/' + ids.length + ' checked'); }
    let out;
    try { out = processOne_(ids[i], null, true); } catch (e) { if (e && e.quota) break; continue; }
    if (!out || !out.result) continue;
    const r = out.result;
    const key = r.category || (r.review ? 'review' : null);
    if (out.userCategory) {
      if (out.userCategory === r.category) agree++; else disagree++;
    }
    if (!key && !out.userCategory) continue;
    counts[key || 'none'] = (counts[key || 'none'] || 0) + 1;
    rows.push([
      fmtDate_(out.email.date),
      pad_(key ? LABELS[key].name : '(none)', 13) + ' ' + Math.round((r.confidence || 0) * 100) + '%',
      out.userCategory ? 'you: ' + LABELS[out.userCategory].name : '',
      shorten_(out.email.from, 40),
      shorten_(out.email.subject, 70),
      r.why,
    ].join(' | '));
  }
  flush();
  console.log('PREVIEW done: ' + checked + ' emails checked, no changes made. Would label: ' + JSON.stringify(counts) +
    (agree + disagree ? '\nOn mail you already labeled: ' + agree + ' agree, ' + disagree + ' differ.' : ''));
}

/** Labels older mail. Runs in chunks and schedules itself until done. */
function backfill() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { scheduleBackfill_(); return; }
  scheduleBackfill_(8);            // safety net in case Google stops this run early
  const props = PropertiesService.getScriptProperties();
  const st = Store_.load();
  let bf = null;
  try { bf = JSON.parse(props.getProperty('BACKFILL') || 'null'); } catch (e) { bf = null; }
  if (!bf) {
    const end = Date.now();
    bf = { from: end - CONFIG.BACKFILL_DAYS * 864e5, end: end, done: 0 };
  }
  let paused = false;
  try {
    const ctx = context_();
    while (bf.from < bf.end) {
      const to = Math.min(bf.from + CONFIG.BACKFILL_WINDOW_DAYS * 864e5, bf.end);
      const q = BASE_QUERY + ' after:' + Math.floor(bf.from / 1000) + ' before:' + Math.floor(to / 1000);
      const ids = unprocessedIds_(q, ctx, 2000).reverse();
      for (let i = 0; i < ids.length; i++) {
        if (Date.now() - EXEC_START_ > CONFIG.MAX_RUNTIME_MS) { paused = true; break; }
        const o = safeProcess_(ids[i], ctx, st);
        if (o === 'STOP') { paused = true; break; }
        if (o === 'OK') bf.done++;
        if (bf.done && bf.done % CONFIG.PROGRESS_EVERY === 0) console.log('... ' + bf.done + ' emails done (now at ' + new Date(bf.from).toDateString() + ')');
      }
      if (paused) break;
      bf.from = to;
    }
  } finally {
    if (trackerId_()) flushTracker_(st, true);
    if (bf.from >= bf.end) {
      props.deleteProperty('BACKFILL');
      props.deleteProperty('TRACKER_REDO');
      clearTriggers_('backfill');
      console.log('Backfill complete: ' + bf.done + ' messages processed.');
    } else {
      props.setProperty('BACKFILL', JSON.stringify(bf));
      scheduleBackfill_();
      console.log('Backfill paused at ' + new Date(bf.from).toDateString() + ' after ' + bf.done +
        ' messages. It continues by itself in about a minute.');
    }
    Store_.save(st);
    lock.releaseLock();
  }
}

/**
 * Re-checks everything from the last BACKFILL_DAYS days with the current rules. Use it after updating
 * the script. Labels you set yourself are kept; labels the organizer set are worked out again.
 * Runs in the background like backfill.
 */
function recheck() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    clearTriggers_('recheck');
    ScriptApp.newTrigger('recheck').timeBased().after(60 * 1000).create();
    console.log('Another run is busy. recheck will start by itself in about a minute.');
    return;
  }
  let total = 0;
  try {
    clearTriggers_('recheck');
    const ids = context_().ids;
    const q = 'newer_than:' + CONFIG.BACKFILL_DAYS + 'd';
    const byOrganizer = {}, byYou = {};
    listIds_(q, 5000, [ids.auto]).forEach(function (id) { byOrganizer[id] = true; });
    CATEGORIES.forEach(function (c) {
      listIds_(q, 5000, [ids[c]]).forEach(function (id) { if (!byOrganizer[id]) byYou[id] = true; });
    });
    const processed = listIds_(q, 5000, [ids.processed]);
    const redoOrganizer = processed.filter(function (id) { return byOrganizer[id]; });
    const redoPlain = processed.filter(function (id) { return !byOrganizer[id] && !byYou[id]; });
    const organizerLabels = [ids.processed, ids.auto, ids.review].concat(CATEGORIES.map(function (c) { return ids[c]; }));
    const clear = function (list, labels) {
      for (let i = 0; i < list.length; i += 1000) {
        const chunk = list.slice(i, i + 1000);
        gmail_(50, function () { return Gmail.Users.Messages.batchModify({ ids: chunk, removeLabelIds: labels }, 'me'); });
      }
    };
    clear(redoOrganizer, organizerLabels);
    clear(redoPlain, [ids.processed, ids.review]);
    total = redoOrganizer.length + redoPlain.length;
    if (trackerId_()) {
      // The tracker also wants to know about mail you labeled yourself. It is read again; your labels stay.
      const yours = processed.filter(function (id) { return byYou[id]; });
      clear(yours, [ids.processed]);
      total += yours.length;
      PropertiesService.getScriptProperties().setProperty('TRACKER_REDO', '1');
    }
    PropertiesService.getScriptProperties().deleteProperty('BACKFILL');
    console.log('Re-checking ' + total + ' emails with the current rules (' + Object.keys(byYou).length +
      ' that you labeled yourself are kept). This continues in the background.');
  } finally {
    lock.releaseLock();
  }
  if (total) backfill();
}

function status() {
  const st = Store_.load();
  const lines = [];
  lines.push('Last run: ' + (st.lastRun || 'never'));
  lines.push('Trigger: ' + (ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'run'; })
    ? 'on, every ' + CONFIG.RUN_EVERY_MINUTES + ' minutes' : 'OFF (run setup)'));
  const bf = PropertiesService.getScriptProperties().getProperty('BACKFILL');
  if (bf) { const b = JSON.parse(bf); lines.push('Backfill: in progress, at ' + new Date(b.from).toDateString() + ' (' + b.done + ' done)'); }
  lines.push('Labeled today: ' + JSON.stringify(st.stats.today) + '   Processed in total: ' + st.stats.processed);
  try {
    const ids = labelIdsCached_();
    const counts = CATEGORIES.concat(['review']).filter(function (k) { return ids[k]; }).map(function (k) {
      const l = gmail_(1, function () { return Gmail.Users.Labels.get('me', ids[k]); });
      return LABELS[k].name + ': ' + (l.threadsTotal || 0);
    });
    lines.push('Conversations per label: ' + counts.join(', '));
  } catch (e) { /* labels not created yet */ }
  const url = PropertiesService.getScriptProperties().getProperty('TRACKER_URL');
  if (url) lines.push('Tracker: ' + url);
  if (st.errors.length) {
    lines.push('Recent errors:');
    st.errors.slice(0, 5).forEach(function (er) { lines.push('  ' + er.at + ' ' + er.id + ': ' + er.msg); });
  }
  console.log(lines.join('\n'));
}

function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  console.log('All triggers removed. Labels, labeled mail and the tracker sheet are unchanged.');
}

// ============================== CLASSIFIER ==============================

/**
 * email: { from, replyTo, subject, body, hasCalendarInvite }
 * Returns { category, overlayTodo, review, confidence, scores, hits, gate, ignored, why }
 */
function classify(email) {
  const subject = String(email.subject || '').replace(/[\u2018\u2019\u02bc`]/g, "'");
  const sender = senderInfo_(email.from, email.replyTo);
  const empty = { category: null, overlayTodo: false, review: false, confidence: 0, scores: {}, hits: {}, gate: false };
  if (sender.ignored || RULES.ignoreSubject.test(subject)) {
    return Object.assign(empty, { ignored: true, why: 'ignored sender/subject' });
  }
  const body = cleanBody(email.body);
  const text = subject + '\n\n' + body;

  let gateHits = 0;
  RULES.gate.forEach(function (re) { if (re.test(body)) gateHits++; });
  if (RULES.gateSubject.test(subject)) gateHits++;
  if (hasJobPhrase_(text)) gateHits++;
  const gate = sender.ats || sender.assessment || gateHits >= 2 ||
    (sender.scheduling && gateHits >= 1) ||
    (email.hasCalendarInvite && /interview|screen|recruit/i.test(subject));
  const isAck = RULES.ack.test(text) && !hasInvite_(text);

  const scores = {}, hits = {}, strongest = {};
  CATEGORIES.forEach(function (cat) {
    const probs = [];
    hits[cat] = [];
    RULES.categories[cat].forEach(function (spec) {
      const target = spec.where === 'subject' ? subject : spec.where === 'body' ? body : text;
      const w = bestWeight_(spec, target);
      if (w > 0) { probs.push(w); hits[cat].push(spec.id + (w < spec.w ? '~' : '')); }
    });
    if (cat === 'assessment' && sender.assessment) { probs.push(0.6); hits[cat].push('SENDER'); }
    if (cat === 'interview' && sender.scheduling && gate) { probs.push(0.5); hits[cat].push('SCHED'); }
    if (cat === 'interview' && email.hasCalendarInvite && gate && !/screen/i.test(subject)) { probs.push(0.55); hits[cat].push('ICS'); }
    let s = 1 - probs.reduce(function (acc, p) { return acc * (1 - p); }, 1);
    if (isAck && cat !== 'rejection') s *= CONFIG.ACK_FACTOR;
    if (cat === 'rejection' && s && stillPending_(body) &&
        hits[cat].every(function (h) { return /~$/.test(h) || RULES.notDecisions.indexOf(h) >= 0; })) s *= CONFIG.CONDITIONAL_FACTOR;
    strongest[cat] = probs.length ? Math.max.apply(null, probs) : 0;
    if (!gate) s *= CONFIG.NON_JOB_FACTOR;
    scores[cat] = Math.round(s * 100) / 100;
  });

  const T = CONFIG.THRESHOLDS;
  let category = null;
  for (let i = 0; i < PRECEDENCE.length; i++) {
    if (scores[PRECEDENCE[i]] >= T.apply) { category = PRECEDENCE[i]; break; }
  }
  if (!category && scores.todo >= T.apply) category = 'todo';
  const overlayTodo = !!(CONFIG.TODO_OVERLAY && category && category !== 'todo' && category !== 'rejection' && scores.todo >= T.apply);
  let best = 0;
  CATEGORIES.forEach(function (c) { if (scores[c] > best) best = scores[c]; });
  // Needs Review only with at least one fairly specific signal, and never for Promotions-tab mail.
  const review = !category && gate && best >= T.review && !email.promo &&
    CATEGORIES.some(function (c) { return strongest[c] >= 0.55 && scores[c] >= T.review; });

  const why = CATEGORIES.filter(function (c) { return hits[c].length; })
    .map(function (c) { return c + '[' + hits[c].join(',') + ']=' + scores[c]; }).join(' ') +
    (gate ? '' : ' (not job-related)') + (isAck ? ' (ack)' : '');
  return { category: category, overlayTodo: overlayTodo, review: review, confidence: category ? scores[category] : best,
           scores: scores, hits: hits, gate: gate, ignored: false, why: why };
}

/** True when the email says your application is still to be reviewed ("if you applied elsewhere, we will review ..." doesn't count). */
function stillPending_(text) {
  const re = new RegExp(RULES.pending.source, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const b = sentenceBounds_(text, m.index, m.index + m[0].length);
    if (!COND_RE.test(text.slice(b[0], b[1]))) return true;
  }
  return false;
}

/** True when a phrase that only appears in hiring emails matches outside an "if ..." sentence. */
function hasJobPhrase_(text) {
  for (let i = 0; i < CATEGORIES.length; i++) {
    const specs = RULES.categories[CATEGORIES[i]];
    for (let j = 0; j < specs.length; j++) {
      if (specs[j].job && !specs[j].where && bestWeight_(specs[j], text) >= specs[j].w) return true;
    }
  }
  return false;
}

/** True when the email asks you to do something now (not "if selected, we'll ..."). */
function hasInvite_(text) {
  const re = new RegExp(RULES.invite.source, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const b = sentenceBounds_(text, m.index, m.index + m[0].length);
    if (!COND_RE.test(text.slice(b[0], b[1]))) return true;
  }
  return false;
}

function bestWeight_(spec, text) {
  if (!text) return 0;
  const re = spec.g;
  re.lastIndex = 0;
  let best = 0, m, guard = 0;
  while ((m = re.exec(text)) && guard++ < 50) {
    if (!m[0].length) { re.lastIndex++; continue; }
    if (spec.unless && spec.unless.test(m[0])) continue;
    let w = spec.w;
    const b = sentenceBounds_(text, m.index, m.index + m[0].length);
    if (spec.neg !== false && isNegated_(text, m.index, b[0])) continue;
    if (COND_RE.test(text.slice(b[0], b[1]))) w *= CONFIG.CONDITIONAL_FACTOR;
    if (w > best) best = w;
    if (best >= spec.w) break;
  }
  return best;
}

function sentenceBounds_(text, start, end) {
  let s = start;
  while (s > 0 && !/[.!?\n]/.test(text.charAt(s - 1))) s--;
  let e = end;
  while (e < text.length && !/[.!?\n]/.test(text.charAt(e))) e++;
  return [s, e];
}

function isNegated_(text, idx, sentenceStart) {
  const win = text.slice(Math.max(sentenceStart, idx - 45), idx).replace(NEG_SAFE_RE, ' ');
  return NEG_RE.test(win);
}

/** Plain text of the newest part of an email: no quoted replies, signatures or HTML. */
function cleanBody(body) {
  let t = String(body || '');
  if (/^\s*(?:<!doctype|<html|<head|<body|<div|<table)/i.test(t) || /<\/(?:p|div|td|table)>/i.test(t)) t = htmlToText(t);
  t = decodeEntities_(t).replace(/\r\n?/g, '\n').replace(/[\u00a0\u200b\u034f\u200c\u200d\ufeff]/g, ' ')
       .replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u201c\u201d]/g, '"');
  const cutters = [
    /^\s*On\s[\s\S]{3,250}?\swrote:\s*$/m,
    /^\s*-{2,}\s*(?:Original|Forwarded) Message\s*-{2,}/im,
    /^\s*From:\s.+\n\s*(?:Sent|Date):\s.+$/im,
    /^\s*_{10,}\s*$/m,
  ];
  cutters.forEach(function (re) {
    const m = t.match(re);
    if (m && m.index > 20) t = t.slice(0, m.index);
  });
  t = t.split('\n').filter(function (line) { return !/^\s*>/.test(line); }).join('\n');
  const sig = t.search(/^--\s*$/m);
  if (sig > 20) t = t.slice(0, sig);
  t = t.replace(/[ \t]*\n[ \t]*/g, '\n')
       .replace(/\|/g, ' ')
       .replace(/([^\n])\n(?!\n)/g, '$1 ')     // join hard-wrapped lines
       .replace(/[ \t]{2,}/g, ' ')
       .replace(/\n{3,}/g, '\n\n');
  return t.slice(0, 20000).trim();
}

function htmlToText(html) {
  let h = String(html || '');
  const q = h.search(/<div[^>]+class="?gmail_quote|<blockquote|id="?divRplyFwdMsg|id="?appendonsend/i);
  if (q > 0) h = h.slice(0, q);
  return h.replace(/<(?:style|script|head)[\s\S]*?<\/(?:style|script|head)>/gi, ' ')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(?:p|div|li|tr|h\d|table|section)>/gi, '\n')
          .replace(/<[^>]+>/g, ' ');
}

function decodeEntities_(s) {
  return s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"').replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'").replace(/&[lr]dquo;/gi, '"')
          .replace(/&mdash;|&ndash;/gi, '-')
          .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); });
}

function senderInfo_(from, replyTo) {
  const addrs = [from, replyTo].map(extractAddr_).filter(Boolean);
  const domains = addrs.map(function (a) { return a.split('@')[1] || ''; });
  function inList(list) {
    return domains.some(function (d) { return list.some(function (x) { return d === x || d.slice(-(x.length + 1)) === '.' + x; }); });
  }
  const ignoreAddrs = RULES.ignoreSenders.concat(CONFIG.EXTRA_IGNORE_SENDERS.filter(function (x) { return x.indexOf('@') >= 0; }));
  const ignoreDomains = RULES.ignoreDomains.concat(CONFIG.EXTRA_IGNORE_SENDERS.filter(function (x) { return x.indexOf('@') < 0; }));
  const fromAddr = extractAddr_(from);
  return {
    ats: inList(RULES.atsDomains.concat(CONFIG.EXTRA_ATS_DOMAINS)),
    assessment: inList(RULES.assessmentDomains),
    scheduling: inList(RULES.schedulingDomains),
    ignored: (fromAddr && ignoreAddrs.indexOf(fromAddr) >= 0) || (ignoreDomains.length > 0 && inList(ignoreDomains)),
  };
}

function extractAddr_(s) {
  if (!s) return '';
  const m = String(s).match(/<([^>]+)>/) || String(s).match(/[\w.+'-]+@[\w.-]+\.\w+/);
  return m ? (m[1] || m[0]).trim().toLowerCase() : '';
}

function compileRules_() {
  CATEGORIES.forEach(function (cat) {
    RULES.categories[cat].forEach(function (spec) {
      spec.g = new RegExp(spec.re.source, spec.re.flags.replace('g', '') + 'g');
    });
  });
}

// ============================== GMAIL PROCESSING ==============================

/** Classifies and labels one message. With dryRun, returns the result and changes nothing. */
function processOne_(id, ctx, dryRun) {
  // Headers and snippet first (20 units); the full body (60 units) only when the email might be job-related.
  const msg = gmail_(20, function () {
    return Gmail.Users.Messages.get('me', id, { format: 'metadata', metadataHeaders: ['From', 'Reply-To', 'Subject'] });
  });
  const labelIds = msg.labelIds || [];
  let email = toEmail_(msg);
  email.promo = labelIds.indexOf('CATEGORY_PROMOTIONS') >= 0;
  if (['SENT', 'DRAFT', 'CHAT', 'SPAM', 'TRASH'].some(function (l) { return labelIds.indexOf(l) >= 0; })) {
    if (!dryRun) modify_(id, [ctx.ids.processed], []);
    return { email: email, result: null };
  }
  const ids = ctx ? ctx.ids : labelIdsCached_();
  const userCategory = CATEGORIES.filter(function (c) { return ids[c] && labelIds.indexOf(ids[c]) >= 0; })[0] || null;

  // You already labeled this message yourself: keep your label.
  const tracking = !dryRun && !!trackerId_();
  if (!dryRun && userCategory) {
    if (tracking) {
      const mine = gmail_(60, function () { return Gmail.Users.Messages.get('me', id, { format: 'full' }); });
      trackEmail_(toEmail_(mine), msg.threadId, userCategory);
    }
    modify_(id, [ids.processed], []);
    return { email: email, result: null, kept: userCategory };
  }

  let result = classify(email);
  // LinkedIn's "your application was sent to ..." gets no label, but the tracker needs the job title from its body.
  if (needsBody_(email, result) || (tracking && /\byour application was sent to\b/i.test(email.subject))) {
    const full = gmail_(60, function () { return Gmail.Users.Messages.get('me', id, { format: 'full' }); });
    email = toEmail_(full);
    email.promo = labelIds.indexOf('CATEGORY_PROMOTIONS') >= 0;
    result = classify(email);
  }
  if (dryRun) return { email: email, result: result, userCategory: userCategory };
  if (tracking) trackEmail_(email, msg.threadId, result.category);

  const plan = planLabels_(result, ids);
  if (plan.add.length) {
    const thread = gmail_(10, function () { return Gmail.Users.Threads.get('me', msg.threadId, { format: 'minimal' }); });
    const others = (thread.messages || []).filter(function (m) { return m.id !== id; });
    const has = function (m, labelId) { return (m.labelIds || []).indexOf(labelId) >= 0; };
    if (others.some(function (m) { return has(m, ids.ignore); })) {
      modify_(id, [ids.processed], []);
      return { email: email, result: result, skipped: true };
    }
    // A low-confidence follow-up in a conversation that already has a label doesn't need review.
    if (plan.add.length === 1 && plan.add[0] === ids.review &&
        others.some(function (m) { return CATEGORIES.some(function (c) { return has(m, ids[c]); }); })) {
      modify_(id, [ids.processed], []);
      return { email: email, result: result };
    }
    const cleanup = {};
    others.forEach(function (m) {
      if (!has(m, ids.auto)) return;                 // only touch labels the organizer set
      plan.threadRemove.forEach(function (l) { if (has(m, l)) { (cleanup[l] = cleanup[l] || []).push(m.id); } });
    });
    Object.keys(cleanup).forEach(function (l) {
      gmail_(50, function () { return Gmail.Users.Messages.batchModify({ ids: cleanup[l], removeLabelIds: [l] }, 'me'); });
    });
    modify_(id, plan.add.concat([ids.processed, ids.auto]), plan.remove);
  } else {
    modify_(id, [ids.processed], []);
  }
  return { email: email, result: result };
}

/** From headers and snippet alone: could this email be part of the job search? */
function needsBody_(email, r) {
  if (r.ignored) return false;
  if (r.gate) return true;
  const s = senderInfo_(email.from, email.replyTo);
  if (s.ats || s.assessment || s.scheduling) return true;
  if (CATEGORIES.some(function (c) { return r.hits[c] && r.hits[c].length; })) return true;
  if (RULES.gateSubject.test(email.subject)) return true;
  const snippet = cleanBody(email.body).replace(/https?:\/\/\S+/g, ' ');
  if ((snippet.match(/[A-Za-z]{2,}/g) || []).length < 12) return true;     // preview too thin to judge
  const text = email.subject + ' ' + snippet;
  return RULES.maybeJob.test(text) || RULES.gate.some(function (re) { return re.test(text); });
}

function planLabels_(r, ids) {
  const add = [], remove = [], threadRemove = [];
  if (r.category && r.category !== 'todo') {
    add.push(ids[r.category]);
    if (CONFIG.STAGE_PROGRESSION) {
      Object.keys(STAGE_RANK).forEach(function (st) {
        if (st !== r.category && (STAGE_RANK[st] < STAGE_RANK[r.category] || st === 'rejection')) threadRemove.push(ids[st]);
      });
      if (r.category === 'rejection') threadRemove.push(ids.todo);
    }
    threadRemove.push(ids.review);
  }
  if (r.category === 'todo' || r.overlayTodo) { add.push(ids.todo); threadRemove.push(ids.review); }
  if (!r.category && r.review) add.push(ids.review);
  if (r.category && CONFIG.ARCHIVE[r.category] && r.confidence >= CONFIG.ARCHIVE_MIN_CONFIDENCE) remove.push('INBOX');
  return { add: uniq_(add), remove: remove, threadRemove: uniq_(threadRemove) };
}

function safeProcess_(id, ctx, st) {
  if ((st.fails[id] || 0) >= 3) return 'SKIP';
  try {
    const res = processOne_(id, ctx, false);
    bumpStats_(st, res);
    delete st.fails[id];
    if (Object.keys(Tracker_.queue).length >= TRACKER.flushEvery) flushTracker_(st, false);
    return 'OK';
  } catch (e) {
    if (e && e.quota) { pushError_(st, id, e); return 'STOP'; }
    if (e && e.notFound) return 'SKIP';
    st.fails[id] = (st.fails[id] || 0) + 1;
    pushError_(st, id, e);
    if (st.fails[id] >= 3) { try { modify_(id, [ctx.ids.processed, ctx.ids.review], []); } catch (e2) { /* give up */ } }
    return 'ERR';
  }
}

function toEmail_(msg) {
  const h = {};
  ((msg.payload && msg.payload.headers) || []).forEach(function (x) { h[String(x.name).toLowerCase()] = x.value; });
  const b = extractBody_(msg.payload);
  return { id: msg.id, from: h['from'] || '', replyTo: h['reply-to'] || '', subject: h['subject'] || '',
           body: b.text || msg.snippet || '', hasCalendarInvite: b.ics, date: Number(msg.internalDate) || 0 };
}

function extractBody_(payload) {
  const out = { plain: '', html: '', ics: false };
  (function walk(p) {
    if (!p) return;
    const mt = String(p.mimeType || '').toLowerCase();
    const fn = String(p.filename || '').toLowerCase();
    if (mt === 'text/calendar' || mt === 'application/ics' || /\.ics$/.test(fn)) out.ics = true;
    if (p.body && p.body.data && !fn) {
      if (mt === 'text/plain' && !out.plain) out.plain = decodePart_(p.body.data, charsetOf_(p));
      else if (mt === 'text/html' && !out.html) out.html = decodePart_(p.body.data, charsetOf_(p));
    }
    (p.parts || []).forEach(walk);
  })(payload);
  return { text: chooseText_(out.plain, out.html), ics: out.ics };
}

/** Plain-text part, plus the HTML part's text when the plain part is only a stub. */
function chooseText_(plain, html) {
  if (!html) return plain || '';
  const h = htmlToText(html);
  if (!plain) return h;
  const words = function (x) { return (cleanBody(x).replace(/https?:\/\/\S+/g, ' ').match(/[A-Za-z]{2,}/g) || []).length; };
  return words(h) > words(plain) * 1.3 + 20 ? plain + '\n\n' + h : plain;
}

function decodePart_(data, charset) {
  let bytes = data;
  try {
    if (typeof data === 'string') {
      let s = data.replace(/\s/g, '');
      while (s.length % 4) s += '=';
      bytes = Utilities.base64DecodeWebSafe(s);
    }
    // Many senders declare the wrong character set, so UTF-8 goes first and the declared one is the fallback.
    const utf8 = Utilities.newBlob(bytes).getDataAsString('UTF-8');
    return utf8.indexOf('\ufffd') < 0 || !charset || /^utf-?8$/i.test(charset) ? utf8 : Utilities.newBlob(bytes).getDataAsString(charset);
  } catch (e) {
    try { return Utilities.newBlob(bytes).getDataAsString(); } catch (e2) { return ''; }
  }
}

function charsetOf_(p) {
  const ct = ((p.headers || []).filter(function (x) { return /^content-type$/i.test(x.name); })[0] || {}).value || '';
  const m = ct.match(/charset="?([\w.:-]+)"?/i);
  return m ? m[1] : 'UTF-8';
}

function modify_(id, add, remove) {
  return gmail_(5, function () {
    return Gmail.Users.Messages.modify({ addLabelIds: uniq_(add), removeLabelIds: uniq_(remove) }, 'me', id);
  });
}

function listIds_(q, max, labelIds) {
  const out = [];
  let pageToken = null;
  do {
    const opts = { q: q, maxResults: Math.min(500, max - out.length) };
    if (pageToken) opts.pageToken = pageToken;
    if (labelIds) opts.labelIds = labelIds;
    const res = gmail_(5, function () { return Gmail.Users.Messages.list('me', opts); });
    (res.messages || []).forEach(function (m) { out.push(m.id); });
    pageToken = res.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

/** Message IDs matching q that don't have the hidden processed label yet. */
function unprocessedIds_(q, ctx, max) {
  const all = listIds_(q, max);
  if (!all.length) return all;
  const done = {};
  listIds_(q, max * 2, [ctx.ids.processed]).forEach(function (id) { done[id] = true; });
  return all.filter(function (id) { return !done[id]; });
}

// ============================== LABELS ==============================

function context_() {
  return { ids: ensureLabels_() };
}

function ensureLabels_() {
  const existing = (gmail_(1, function () { return Gmail.Users.Labels.list('me'); }).labels) || [];
  const byName = {};
  existing.forEach(function (l) { byName[String(l.name).toLowerCase()] = l.id; });
  PARENT_LABELS.forEach(function (spec) {
    if (!byName[spec.name.toLowerCase()]) byName[spec.name.toLowerCase()] = createLabel_(spec).id;
  });
  const ids = {};
  Object.keys(LABELS).forEach(function (key) {
    const spec = LABELS[key];
    let id = byName[spec.name.toLowerCase()];
    if (!id) { id = createLabel_(spec).id; byName[spec.name.toLowerCase()] = id; }
    ids[key] = id;
  });
  PropertiesService.getScriptProperties().setProperty('LABEL_IDS', JSON.stringify(ids));
  return ids;
}

function labelIdsCached_() {
  try {
    const cached = JSON.parse(PropertiesService.getScriptProperties().getProperty('LABEL_IDS') || 'null');
    if (cached) return cached;
  } catch (e) { /* fall through */ }
  // Dry runs before setup: only read existing labels, create nothing.
  const ids = {};
  const existing = (gmail_(1, function () { return Gmail.Users.Labels.list('me'); }).labels) || [];
  Object.keys(LABELS).forEach(function (key) {
    const l = existing.filter(function (x) { return String(x.name).toLowerCase() === LABELS[key].name.toLowerCase(); })[0];
    if (l) ids[key] = l.id;
  });
  return ids;
}

function createLabel_(spec) {
  const res = {
    name: spec.name,
    labelListVisibility: spec.hidden ? 'labelHide' : 'labelShow',
    messageListVisibility: spec.hidden ? 'hide' : 'show',
  };
  if (spec.bg) res.color = { backgroundColor: spec.bg, textColor: spec.fg };
  try {
    return gmail_(5, function () { return Gmail.Users.Labels.create(res, 'me'); });
  } catch (e) {
    if (res.color) { delete res.color; return gmail_(5, function () { return Gmail.Users.Labels.create(res, 'me'); }); }
    throw e;
  }
}

// ============================== GMAIL CALLS, QUOTA, STATE ==============================

const LIMIT_ = { window: [] };

function limiterTake_(units) {
  for (;;) {
    const now = Date.now();
    LIMIT_.window = LIMIT_.window.filter(function (x) { return now - x.t < 60000; });
    const used = LIMIT_.window.reduce(function (s, x) { return s + x.u; }, 0);
    if (used + units <= CONFIG.UNITS_PER_MINUTE || !LIMIT_.window.length) break;
    Utilities.sleep(Math.max(50, 60000 - (now - LIMIT_.window[0].t) + 50));
  }
  LIMIT_.window.push({ t: Date.now(), u: units });
}

/** Runs a Gmail API call with quota pacing and retries. */
function gmail_(units, fn) {
  limiterTake_(units);
  for (let attempt = 0; ; attempt++) {
    try {
      return fn();
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/not found|Requested entity was not found|404/i.test(msg)) { const nf = new Error(msg); nf.notFound = true; throw nf; }
      const rate = /rate ?limit|quota|too many|429|userRateLimitExceeded|invoked too many times/i.test(msg);
      const transient = /backend error|internal error|\b50[0234]\b|timed? ?out|service unavailable|empty response|try again/i.test(msg);
      if ((rate || transient) && attempt < 3) {
        Utilities.sleep(Math.min(16000, 1000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 500));
        continue;
      }
      if (rate) { const q = new Error('QUOTA: ' + msg); q.quota = true; throw q; }
      throw e;
    }
  }
}

const Store_ = {
  load: function () {
    const base = { lastRun: null, setupAt: null, stats: { day: '', today: {}, processed: 0 }, errors: [], fails: {} };
    try { return Object.assign(base, JSON.parse(PropertiesService.getScriptProperties().getProperty('STATE') || '{}')); }
    catch (e) { return base; }
  },
  save: function (st) {
    st.errors = st.errors.slice(0, 10);
    const keys = Object.keys(st.fails);
    if (keys.length > 50) keys.slice(0, keys.length - 50).forEach(function (k) { delete st.fails[k]; });
    PropertiesService.getScriptProperties().setProperty('STATE', JSON.stringify(st));
  },
};

function bumpStats_(st, res) {
  const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (st.stats.day !== day) { st.stats.day = day; st.stats.today = {}; }
  st.stats.processed++;
  const r = res && res.result;
  if (!r || res.kept || res.skipped) return;
  const key = r.category || (r.review ? 'review' : null);
  if (key) st.stats.today[key] = (st.stats.today[key] || 0) + 1;
}

function pushError_(st, id, e) {
  st.errors.unshift({ at: new Date().toISOString(), id: id, msg: String((e && e.message) || e).slice(0, 200) });
}

function scheduleBackfill_(minutes) {
  clearTriggers_('backfill');
  ScriptApp.newTrigger('backfill').timeBased().after((minutes || 1) * 60 * 1000).create();
}

function clearTriggers_(fn) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === fn) ScriptApp.deleteTrigger(t); });
}

function uniq_(a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); }
function pad_(s, n) { s = String(s); return s.length >= n ? s : s + new Array(n - s.length + 1).join(' '); }
function shorten_(s, n) { s = String(s || '').replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function fmtDate_(ms) { return ms ? Utilities.formatDate(new Date(ms), Session.getScriptTimeZone(), 'MMM d HH:mm') : ''; }

// ============================== TRACKER: READING AN APPLICATION OUT OF AN EMAIL ==============================

const TRACK = {
  // Sender domains used by many employers. They say nothing about which company wrote the email.
  shared: RULES.atsDomains.concat(RULES.assessmentDomains, RULES.schedulingDomains, [
    'oracle.com', 'adp.com', 'dayforce.com', 'invalidemail.com', 'jobs2web.com', 'paylocity.com', 'paycomonline.com',
    'pageuppeople.com', 'vssend.com', 'kula.ai', 'careerplug.com', 'clearcompany.com', 'comeet-notifications.com',
    'recruitee-mailbox.com', 'teamtailor-mail.com', 'jobscore.com', 'avahr.com', 'applicantemails.com', 'csscompany.com',
    'workday.com', 'brassring.com', 'njoyn.com', 'icims.eu', 'starred.com', 'qualtrics-survey.com', 'crosschq.com',
    'ycombinator.com', 'linkedin.com', 'indeed.com', 'indeedemail.com', 'ziprecruiter.com', 'glassdoor.com', 'dice.com',
    'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'ultipro.com', 'ukg.com', 'csod.com', 'jazz.co', 'jazzhr.com',
  ]),
  // An email that confirms you applied.
  confirm: new RegExp([
    '\\bthank(?:s| you)(?: so much| very much| kindly)?,? for (?:applying|your (?:recent |job |online |sincere )*(?:application|interest)|submitting (?:your|an)|(?:taking|the) (?:the )?(?:time|first step|opportunity)|(?:expressing|showing) (?:your )?interest|throwing your hat|considering|choosing)',
    '\\breceived your (?:recent |job |online )*(?:application|resume|résumé|submission|information)',
    '\\b(?:application|resume|résumé)\\b[^.!?\\n]{0,60}\\b(?:has been|was|is|been)\\s+(?:successfully )?(?:received|submitted|sent)',
    '\\bconfirm(?:s|ing|ed)?\\b[^.!?\\n]{0,40}\\b(?:receipt|received)\\b',
    '\\byou (?:have |\'ve )?(?:officially |successfully |just |recently )*applied\\b',
    '\\bapplication (?:received|submitted|confirmation)\\b',
    '\\b(?:we|we\'ve|we have) got(?:ten)? (?:it|your application)\\b',
    '\\bappreciate (?:your interest|you taking|the time you|you applying)',
    '\\byour application (?:just landed|is underway|is on its way|is in good hands|is (?:now |currently )?(?:being reviewed|under review|in review))',
    '\\bfor your (?:recent )?application\\b',
    '\\b(?:reviewing|review) your application\\b',
    '\\binterest you(?:.ve| have) shown in\\b',
    '\\bapplication is in\\b',
  ].join('|'), 'i'),
  // Never an application you sent, whatever else the email says (tested on the subject and the first lines).
  notApplied: /\bwelcome to (?:our|the) [^.!?\n]{0,40}\btalent (?:community|network)\b|\bjoining (?:our|the) talent (?:community|network)\b|\bnot (?:yet )?been submitted\b|\bsaved as a draft\b|\bdraft (?:of your )?(?:job )?application\b|\bapplication draft\b|\bstarted (?:an|your) (?:job )?application\b|\bincomplete steps?\b|\b(?:application|profile) is (?:still )?incomplete\b|\baccess code\b|\bverify your identity\b|\bself-identif|\beeo survey\b|\bsurvey\b[^.!?\n]{0,30}\bapplying\b|\bexperience applying\b|\breset your password\b|\bcompleted the [\w ]{0,30}assessment\b/i,
  // Not an application when it is in the subject.
  notAppliedSubject: /\bjob alert|\bnew jobs?\b|\bthis job is a match\b|\bnew job opportunities\b|\baccount (?:created|exists)\b|\bcreating your profile\b|\bright role for you\b|\bwork at a startup\b|\bjob opportunities\b|\bcomplete our\b.*\bsurvey\b|\bfeedback\b|\banonymous survey\b|\bprivacy notice\b|\bcandidate profile$|^continue to apply\b/i,
  // Follow-ups about an application already sent. They never count as a new one.
  followUp: /\bthank(?:s| you) again for applying\b|\bfollow[- ]?up on your application\b|\b(?:an )?update (?:to|on|about|regarding) your\b|\bstill (?:reviewing|under review|active)\b|\breminder\b|\bapplication was viewed\b|\bwaitlisted\b|\bverify your email\b|\bjob description for\b|\bkeep track of your application\b|\bfinish your [\w ]{0,30}application\b|\breasonable accommodation/i,
  offer: /\b(?:pleased|excited|happy|delighted|thrilled) to (?:extend|offer)(?: you)?(?: an?| the| our)?(?: \w+){0,3} (?:offer|position|role|job)\b|\bcongratulations\b[^.!?\n]{0,80}\boffer\b/i,
  roleWord: /\b(?:engineer(?:ing|s)?|eng|developer|programmer|architect|analyst|scientist|swe|sde|sdet|mts|smts|intern|internship|designer|administrator|consultant|specialist|technician|technologist|coder|full[- ]?stack|front[- ]?end|back[- ]?end|devops|tech lead|team lead|associate)\b/i,
  notCompany: /^(?:you|us|our|your|we|it|me|them|this|that|the|a|an|role|position|job|jobs|team|our team|the team|this role|this position|the position|application|applications|your application|career|careers|recruiting|recruitment|recruiter|talent|hiring|hr|human resources|system|workday|workable|automation user|notification|notifications|update|status|interest|time|review|next steps?|remote|hybrid|united states|usa|no-?reply|early career|colleague zone|people|support|today|linkedin|icims|greenhouse|lever|ashby|job board|via bob|team|human|careers account|yc company|no reply|y combinator|myhr|workwear|indeed|the role|this opportunity|talent community|inc|llc|ltd|corp|corporation|co)$/i,
};

/**
 * What an email says about one of your applications, or null when it says nothing.
 * email: { id, threadId, date, from, subject, body }, category: the label it got (or null)
 * Returns { id, thread, date, type, company, org, role, jobId, source, rank, subject }
 * type: applied | update | screening | assessment | interview | offer | rejected
 */
function trackerEvent_(email, category) {
  const addr = extractAddr_(email.from);
  let subject = decodeEntities_(String(email.subject || '')).replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u200b\u00a0\u200c\u034f]/g, ' ').replace(/\s+/g, ' ').trim();
  const raw = String(email.body || '');
  const text = cleanBody(raw).replace(/https?:\/\/\S+/g, ' ').replace(/[*_]{1,}/g, '').replace(/[ \t]{2,}/g, ' ');
  const ev = { id: email.id, thread: email.threadId || '', date: email.date || 0, type: null, company: '', org: '', role: '', jobId: '', source: addr, rank: 0, subject: subject };

  // --- LinkedIn has its own fixed formats
  if (/@linkedin\.com$/.test(addr)) {
    let m;
    if ((m = subject.match(/\byour application was (sent to|viewed by) (.+)$/i))) {
      ev.type = /sent/i.test(m[1]) ? 'applied' : 'update';
      ev.company = tidyCompany_(m[2]); ev.rank = 6;
      ev.role = ev.type === 'applied' ? linkedInRole_(raw, m[2]) : '';
    } else if ((m = subject.match(/^your application to (.+) at (.+)$/i))) {
      ev.type = category === 'rejection' ? 'rejected' : 'update';
      ev.role = tidyRole_(m[1]); ev.company = tidyCompany_(m[2]); ev.rank = 6;
    } else return null;
    ev.source = 'linkedin';
    return ev.company ? ev : null;
  }

  // Y Combinator's job board: "Your application for COMPANY - ROLE"
  let yc;
  if (/@ycombinator\.com$/.test(addr) && (yc = subject.match(/^your application for (.+?) - (.+)$/i))) {
    ev.type = category === 'rejection' ? 'rejected' : 'applied';
    ev.company = tidyCompany_(yc[1]); ev.role = tidyRole_(yc[2]); ev.rank = 6;
    return ev;
  }

  const head = subject + '\n' + text.slice(0, 1500);
  if (category === 'rejection') ev.type = 'rejected';
  else if (TRACK.offer.test(head) && !COND_RE.test((head.match(TRACK.offer) || [''])[0])) ev.type = 'offer';
  else if (category === 'interview' || category === 'assessment' || category === 'screening') ev.type = category;
  else if (TRACK.notAppliedSubject.test(subject) || TRACK.notApplied.test(subject + '\n' + text.slice(0, 500))) return null;
  else if (TRACK.followUp.test(head)) ev.type = 'update';
  else if (TRACK.confirm.test(head)) ev.type = 'applied';
  else return null;

  // Leave the reader's own name out of what follows ("Thank you, Alex, for ...").
  let me = '';
  const nm = text.slice(0, 700).match(/\b(?:[Hh]i|HI|[Hh]ello|[Dd]ear|[Hh]ey)(?: there)?,?\s+([A-Z][a-z]+)(?:\s+([A-Z][a-z]+))?/) || text.match(/^\W*([A-Z][a-z]+)(?:\s+([A-Z][a-z]+))?,\s+(?=(?:thank|we\b|i\b|your|it|after|at\b|congrat|this|as\b|there))/i);
  if (nm) {
    const first = nm[1], both = nm[2] ? nm[1] + ' ' + nm[2] : null;
    me = first;
    [both, first].forEach(function (n) {
      if (n) subject = subject.replace(new RegExp("(?:^|[,\\s-]+)" + n + "(?:'s)?(?: [A-Z][a-z]+$)?(?=\\W|$)[,!:]?\\s*", 'g'), ' ');
    });
    subject = subject.replace(/\s+/g, ' ').replace(/^[\s,!-]+/, '').trim();
  }

  const co = findCompany_(addr, String(email.from || ''), subject, text, me);
  ev.company = co.name; ev.org = co.org; ev.rank = co.rank; ev.vendor = co.vendor;
  ev.role = findRole_(subject, text, raw, ev.company);
  const id = (subject + ' ' + text.slice(0, 600)).match(/\b(?:JREQ|JR|REQ|WD|R)[-_ #]?\d{4,}\b|(?:job (?:number|id)|req(?:uisition)?(?: id)?|ref|#)[\s.:#]*(\d{4,})|\b\d{5,9}\b|\b20\d\d-\d{3,}\b/i);
  if (id) ev.jobId = id[0].replace(/\D+/g, '');
  if (!ev.company && !ev.org) ev.company = '';
  return ev;
}

function linkedInRole_(raw, company) {
  const t = decodeEntities_(raw.indexOf('</') >= 0 ? htmlToText(raw) : raw).replace(/[\u200b\u00a0\u200c\u034f]/g, ' ').replace(/\s+/g, ' ');
  const c = decodeEntities_(company).trim();
  const a = t.indexOf('sent to ' + c);
  if (a < 0) return '';
  const start = a + 8 + c.length;
  const b = t.indexOf(c, start + 1);
  if (b < 0 || b - start > 160) return '';
  return tidyRole_(t.slice(start, b));
}

function findCompany_(addr, from, subject, text, me) {
  const domain = addr.split('@')[1] || '', local = addr.split('@')[0] || '';
  const isShared = addr === 'calendar-notification@google.com' || TRACK.shared.some(function (x) { return domain === x || domain.slice(-(x.length + 1)) === '.' + x; });
  const parts = domain.split('.');
  let org = '';
  if (!isShared && parts.length > 1) {
    org = parts[parts.length - 2];
    if (/^(?:co|com|org|ac)$/.test(org) && parts.length > 2) org = parts[parts.length - 3];
  } else if (/(?:^|\.)(?:myworkday|workday)\.com$/.test(domain)) org = local;
  else if (/icims\.(?:com|eu)$/.test(domain)) org = local.split('+')[0];
  else if (/(?:breezy-mail\.com|comeet-notifications\.com|teamtailor-mail\.com|kula\.ai|vssend\.com|recruitee-(?:inbox|mailbox)\.com)$/.test(domain)) {
    org = /recruitee/.test(domain) ? local.split('.').pop() : parts[0];
  }
  org = org.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(?:mail|email|notify|noreply|careers|jobs|hr|recruiting|recruitment|talent)$/.test(org)) org = '';

  const cands = [];
  let where = 'sender';
  const push = function (name, rank) {
    name = tidyCompany_(name);
    if (name && !(me && name.split(' ')[0] === me)) cands.push({ name: name, rank: rank, where: where, sender: where === 'sender' });
  };

  const vendor = RULES.assessmentDomains.some(function (x) { return domain === x || domain.slice(-(x.length + 1)) === '.' + x; });
  // Sender's display name, e.g. "Acme Inc Hiring Team", "Recruiting Team at Acme", "Acme @ icims"
  let d = from.replace(/<[^>]*>\s*$/, '').replace(/["]/g, '').trim();
  if (d && !(vendor && !/\btalent|recruit|hiring/i.test(d)) && d.indexOf('@') !== 0 && !/\S@\S/.test(d) && !/^workday|workday[.]|do[ _-]?not[ _-]?reply|\bvia\b/i.test(d)) {
    d = d.split('/')[0].trim();
    let trusted = false, m;
    const strip = /(?:^(?:careers|hr)\s+|\s*@\s*icims\s*$|\s*\([^)]*\)\s*$|[\s,–-]*\b(?:hiring team|talent acquisition(?: (?:team|group|notification))?|global talent acquisition|talent(?: team| partners?)?|recruit(?:ing|ment)(?: (?:team|system|department))?|careers?(?: team)?|career opportunities|human resources|staffing(?: team)?|people (?:team|services|department)|hiring|job board|notifications?|hr(?: system)?|hcm|recruiter|talenthub|people|workday(?: system)?|via workday)\s*$)/i;
    if ((m = d.match(/^(?:the )?(?:recruit(?:ing|ment)|talent(?: acquisition)?|hiring)(?: team)?\s+(?:at|[–-])\s+(.+)$/i)) || (m = d.match(/^talent acquisition(?: team)?\s+(?:[–-]\s*)?(.+)$/i))) { d = m[1]; trusted = true; }
    for (let i = 0; i < 3 && strip.test(d); i++) { d = d.replace(strip, '').trim(); trusted = true; }
    if (/\bteam$/i.test(d)) { d = d.replace(/\s*\bteam$/i, ''); trusted = true; }
    if ((m = d.match(/^[A-Z][a-z]+(?: [A-Z][a-z]+)?\s+(?:at|from|[–-])\s+(.+)$/)) && !trusted) { d = m[1]; trusted = true; }
    if (/\b(?:inc|llc|ltd|corp|corporation|company|pbc|l\.?p|plc)\b\.?$/i.test(d)) trusted = true;
    d = d.replace(/'s$/i, '');
    if (trusted && /^the\s/i.test(d)) push(d.replace(/^the\s+/i, ''), 4.5);
    else push(d, trusted ? 5.5 : 3);
  }

  // Subject line
  where = 'subject';
  let m;
  const S = [
    /\bapplication for ([A-Z][\w&. ]{1,30})'s .{3,90} (?:role|position|opening)\b/,
    /\b(?:applying|applied|application|apply)(?: to work)? (?:to|with|at)(?: (?:the )?(?:role|position) (?:at|with))? (.+)$/i,
    /\b(?:interest in|considering|from)(?: (?:joining the team at|joining|employment (?:at|with)|a (?:career|future) (?:at|with)|working (?:at|with|for)|opportunities (?:at|with)))? (.+)$/i,
    /\b(?:your|regarding your|update on your) (.{2,40}?) (?:job |careers? )?application\b/i,
    /\b(?:journey|future|begin|opportunities) (?:with|at) (.+)$/i,
    /^(.{2,45}?)(?: [-–|:]| \||:)? (?:job )?application (?:update|received|confirmation|status|follow)/i,
    /^(.{2,45}?)\s*(?:\||:| [-–])\s.*\b(?:application|applying|interest|received|update|thank)/i,
    /^(.{2,30}?) (?:application(?: update)?|update|follow up)$/i,
    /^(.{2,45}?) (?:has )?received your\b/i,
    /^(.{2,45}?) [-–] thank you\b/i,
    /\b(?:applying|application|interview|position|role|opening) (?:.{0,90}?) (?:at|with|@) (.+)$/i,
  ];
  for (let i = 0; i < S.length; i++) {
    if (!(m = subject.match(S[i]))) continue;
    let c = m[1];
    const at = c.match(/^(.*\S)\s+(?:at|with|@)\s+(\S.*)$/);
    if (at && TRACK.roleWord.test(at[1])) c = at[2];
    if (/^(?:thank|thanks|update|your|important|application|received|great news|we|re|fwd?|reminder|action|job|recent)\b/i.test(c)) continue;
    push(c, i === 6 ? 4.2 : 5);
  }

  // Body
  where = 'body';
  const t = text.slice(0, 900);
  const NAME = "((?:The )?[A-Z0-9][\\w&.'+/-]*(?:,? (?:&|of|and|the|for|[A-Z0-9][\\w&.'+/-]*)){0,5})";
  const B = [
    "\\b(?:applying|applied|application|apply) (?:to|with) (?:join )?" + NAME,
    "\\b(?:role|position|opening|opportunity|career|careers|team|employment|working|work|opportunities|job|jobs|here|engineer|developer|future|Engineer|Developer|Role|Position|Career|Careers|II|III) (?:here )?(?:at|with) " + NAME,
    "\\binterest in (?:joining |working (?:at|with|for) |a career (?:at|with) )?" + NAME,
    "\\b(?:join|joining) (?:the )?" + NAME + " team\\b",
    "\\b(?:considering|choosing) " + NAME,
    "\\bassessment for " + NAME,
    "\\bposition with (?:our client )?" + NAME,
  ];
  B.forEach(function (src, i) {
    const re = new RegExp(src, 'g');
    let mm, n = 0;
    while ((mm = re.exec(t)) && n++ < 4) { push(mm[1], (i < 2 ? 4 : 3.5) - n * 0.01); re.lastIndex = mm.index + 4; }
  });
  const sign = text.slice(-600).match(/\b(?:The )?([A-Z0-9][\w&.'+-]*(?: [A-Z0-9&][\w&.'+-]*){0,3}) (?:Talent|Recruiting|Recruitment|Hiring|People|TA|HR)(?: Acquisition)?(?: Team)?\b/);
  if (sign) push(sign[1], 3.4);

  cands.sort(function (a, b) { return b.rank - a.rank; });
  // A candidate that agrees with the sender's domain beats the others.
  let best = null;
  if (org && org.length > 2) {
    best = cands.filter(function (c) { const k = companyKey_(c.name); return k.length > 2 && (org.indexOf(k) === 0 || k.indexOf(org) === 0); })[0] || null;
  }
  best = best || cands[0] || null;
  // Several other mentions beat a sender name that never appears in the email ("Rock FOC" writing about Redfin).
  if (best && best.sender && org && companyKey_(best.name).indexOf(org) !== 0 && (subject + ' ' + text).toLowerCase().indexOf(best.name.toLowerCase()) < 0) {
    const others = cands.filter(function (c) { return !c.sender && c.where === 'subject' && cands.some(function (b) { return b.where === 'body' && sameCompany_(b.name, c.name); }); });
    if (others.length) best = others[0];
  }
  if (org && ALIAS[org]) best = { name: ALIAS[org], rank: 5.8 };
  if (best && /^[A-Z]{2,4}$/.test(best.name) && ALIAS[best.name.toLowerCase()]) best = { name: ALIAS[best.name.toLowerCase()], rank: best.rank };
  if (!best && org) best = { name: org.length <= 4 ? org.toUpperCase() : org.charAt(0).toUpperCase() + org.slice(1), rank: 2 };
  return { name: best ? best.name : '', org: org, rank: best ? best.rank : 0, vendor: vendor };
}

// Senders whose address is the only place the company shows up, and only as an abbreviation
const ALIAS = {
  ms: 'Morgan Stanley', lm: 'Lockheed Martin', lmco: 'Lockheed Martin', pae: 'Amentum', uhg: 'UnitedHealth Group', wgu: 'Western Governors University',
  usbank: 'U.S. Bank', cardinalhealth: 'Cardinal Health', oneoncology: 'OneOncology', mpc: 'Marathon Petroleum', radiancetech: 'Radiance Technologies',
  hclglobal: 'HCL Global Systems', sgainc: 'Software Guidance & Assistance', td: 'TD Bank', ghr: 'Bank of America', jpmc: 'JPMorgan Chase', gs: 'Goldman Sachs', bny: 'BNY',
};

function tidyCompany_(s) {
  s = String(s || '').replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/["“”]/g, '').trim();
  s = s.split(/\s*[!|:;?]\s*|\s+[-–—]+\s+|\.\s+(?=[A-Z])|,\s+(?=(?:the|a|an|our|A|An|we|and)\s)|\s+dba\s|\s{2,}|\s+[(@]/)[0];
  s = s.split(/\s+(?:for (?:the|our|a|an)|for|and (?:for|taking|your|we|our|the)|is|has|have|was|we|our|in|as|on|to|or|and|team|Team|Recruiting|Recruitment|Careers|Job Ads|Job Advertisements|using|position|role|job|application|careers?|recruiting|hiring team|talent acquisition(?: team)?|using|will|where|who|that)(?:\s|$)/)[0];
  s = s.replace(/^(?:the|a|an|our|us at|joining|join)\s+(?=\S)/i, function (x) { return x === 'The ' ? x : ''; })
       .replace(/[\s,.;:\-–'&]+$/, '').replace(/^[\s,.;:\-–']+/, '').replace(/(?:,?\s+(?:the|of|and|for|a|an))+$/i, '');
  if (!/^(?:lowe|macy|kohl|mcdonald|dick|wendy|moody|sotheby|domino|carter|arby|denny|bj|sam|trader joe|dillard|albertson|applebee|chili|freddy|culver|casey)'s$/i.test(s)) s = s.replace(/'s$/, '');
  const dotCom = /^(?:alarm|crypto|impact|realtor|cars|booking|monday)\.com$/i.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  if (dotCom) return dotCom;
  if (/^[\w-]+\.com$/i.test(s) && !/^\w+\.com$/.test(s.replace(/^[a-z]/, 'X'))) s = s.replace(/\.com$/i, '');
  if (/^[a-z]+\.com$/.test(s)) s = s.charAt(0).toUpperCase() + s.slice(1, -4);
  s = s.replace(/^(The )?([A-Z][\w]+)\.com$/, '$2').replace(/^(\S+) (?=\1\b)/, '');
  if (s.length < 2 || s.length > 60 || !/[A-Za-z]/.test(s) || TRACK.notCompany.test(s)) return '';
  if (TRACK.roleWord.test(s) || /^\d+$/.test(s) || /\d{5,}/.test(s)) return '';
  if (/\b(?:your|you|we|application|applying|thank|thanks|received|position|update)\b/i.test(s)) return '';
  return s;
}

function findRole_(subject, text, raw, company) {
  const t = text.slice(0, 1000);
  const X = '([^.!?\\n]{3,120}?|[^!?\\n]{3,120}?)';
  // A comma ends a title only when a sentence goes on after it. "Software Engineer, Platform" is all title.
  const STOP = ",(?= (?:and|we|we're|we've|our|you|your|please|as|if|but|it|it's|this|that|so|which|has|was|is|are|thank|thanks|one|there|here|at|in our|i)\\b)";
  const T = [
    '\\b(?:position|role|job|opening|opportunity) (?:of|as|for|titled):? (?:an? )?' + X + '(?= (?:at|with|here|and|has|was|position|role|opening|job)\\b|' + STOP + '|[!;]|\\. |\\n|$)',
    '\\b(?:for|to|in|of|about|regarding|from) (?:the|our|an?|this)(?: open)? ' + X + ' (?:role|position|opening|opportunity|job|requisition|vacancy)\\b',
    '\\bapplication (?:for:?|to(?= (?:the|our|an?) )) (?:the |our |an? )?' + X + '(?= (?:at|with|and (?:will|we|our|are|is|look|appreciate|thank|the)|has|was|is|role|position|here)\\b|' + STOP + '|[!;]|\\. |\\n|$)',
    '\\bapplication to be an? ' + X + ' at\\b',
    '\\b(?:apply|applying|applied) (?:for|to)(?: the| our| an?)? ' + X + '(?= (?:at|with|and (?:will|we|our|are|is|look|appreciate|thank|the)|role|position|opening|here)\\b|' + STOP + '|[!;]|\\. |\\n|$)',
    "\\bfor [A-Z][\\w&. ]{1,30}'s " + X + ' (?:role|position|opening|opportunity)\\b',
    '\\b(?:interest in|to) (?:the |our )?' + X + ' (?:role|position|opening|opportunity)\\b',
    '\\b(?:interest in|joining us as|joining our team as) (?:the |our |an? )?' + X + '(?= (?:at|with|here)\\b|' + STOP + '|[!;]|\\. |\\.?\\n|\\.?$)',
  ];
  for (let i = 0; i < T.length; i++) {
    const re = new RegExp(T[i], 'gi');
    let m, n = 0;
    while ((m = re.exec(t)) && n++ < 6) { const r = tidyRole_(m[1], company); if (r) return r; re.lastIndex = m.index + 5; }
  }
  const p = raw.slice(0, 3000).match(/(?:^|\n)\s*(?:position|job title|role|job)\s*:\s*([^\n]{3,110})/i);
  if (p) { const r = tidyRole_(p[1], company); if (r) return r; }
  // Subject: "Your application for ROLE at COMPANY", "ROLE | COMPANY", "COMPANY - ROLE - Application Received"
  const sm = subject.match(/\b(?:application|applying|applied|role|opportunity|interview|next steps)(?: has been received| received)?(?: (?:for|to|as)|:)(?: the| our| an?)? (.+?)(?: (?:at|with|@) .+)?$/i);
  if (sm) { const r = tidyRole_(sm[1].replace(/\s+(?:role|position|opening|job)?\s*\b(?:has|have|was|is)\b.*$/i, ''), company); if (r) return r; }
  const seg = subject.split(/\s*[|:]\s*|\s+[-–—]+\s+/);
  for (let i = 0; i < seg.length; i++) { const r = tidyRole_(seg[i], company); if (r) return r; }
  return '';
}

function tidyRole_(s, company) {
  s = decodeEntities_(String(s || '')).replace(/[*_"“”\u200b-\u200f]/g, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^.{2,40}?\band our (?=\S)/i, '');
  s = s.replace(/^.*\b(?:application|applying|apply|applied|interest|update)\b.{0,12}\b(?:for|to|in)\b (?:the |our |an? )?/i, '');
  s = s.replace(/^.{2,30}?\s+\|\s+(?=\S)/, '').replace(/^(?:[\w&.]+ )?and the /i, '').replace(/^(?:role|position|job)\b[\s:]+/i, '').replace(/^the(?=[A-Z])/, '').replace(/\s+through \S+$/i, '').replace(/\s+(?:After|Unfortunately|We|Thank)\s.*$/, '').replace(/^[\w&.]+ for the /i, '').replace(/\s*:\s*\d[\d-]+$/, '');
  if (company) {
    const i = s.toLowerCase().lastIndexOf(' at ' + company.toLowerCase());
    if (i > 2) s = s.slice(0, i);
  }
  s = s.replace(/^(?:update on )?[A-Z][\w&. ]{1,30}'s\s+(?=\S+ )/, '').replace(/^exploring\s+(?:the\s+)?/i, '').replace(/^\d{3,}\s+(?=[A-Z])/, '').replace(/^(?:the|our|an?|this|open|of|to|for|position of|role of)\s+/i, '').replace(/\s*\(copy\)\s*$/i, '')
       .replace(/^(?:JREQ|JR|REQ|RQ|WD|R)?[-_ #]?\d{4,}(?:_\d+)?\s*[-–:]?\s*(?:-?\s*\d{2,4}\s+)?/i, '')
       .replace(/\s*[([]?\s*(?:job (?:number|id)|req(?:uisition)?\.?(?: id)?|ref|id)\s*[:.#]*\s*[\w-]*\d{3,}[\w-]*\s*[)\]]?/ig, '')
       .replace(/[\s,;]+$/, '').replace(/(?:[\s\-–,(#]+(?:JREQ|JR|REQ|RQ|R)[-_ #]?|[\s\-–,(#_]*)\d{4,}(?:-\d+|BR)?\)?\s*$/i, '')
       .replace(/\s+(?:role|position|opening|job|opportunity|application|application received)$/i, '')
       .replace(/[\s,;:\-–(]+$/, '').replace(/^[\s,;:\-–)]+/, '');
  if ((s.match(/\(/g) || []).length > (s.match(/\)/g) || []).length) s += ')';
  if (s.length < 3 || s.length > 110 || !TRACK.roleWord.test(s)) return '';
  s = s.replace(/^listed below:?\s*/i, '').replace(/^job application:.*?[-–]\s*(?=(?:JREQ|JR|REQ|RQ|R)?\d{4,})/i, '').replace(/^(?:JREQ|JR|REQ|RQ|R)\d{4,}\s+/, '').replace(/\s*\([A-Z]?\d{5,}\).*$/, '')
       .replace(/^(?:online )?technical assessment\s+/i, '').replace(/([a-z)])\s*\.$/, '$1')
       .replace(/^following job:\s*/i, '').replace(/^position\s*\(\s*(?:\d{4,}\s+)?(.+?)\s*\)$/i, '$1').replace(/^\[([^\]]+)\]$/, '$1').replace(/^\[([^\]]+)$/, '$1')
       .replace(/\s*\(\s*(?:Req|R?\d{4,})\.?\s*\)/gi, '').replace(/[,\s]+requisition number$/i, '').replace(/\s+Even though\b.*$/, '');
  // "US" at the end of a title is a place, not the word "us"
  if (/\b(?:you|your|we|our|us|thank|thanks|received|recruit\w*|resume|reviewing|please|team will|appreciate|your application|application (?:for|to|has|was|is|status|update|received))\b|^application\b/i.test(s.replace(/\bUS\b/g, ''))) return '';
  return s;
}

// ============================== TRACKER: ONE ROW PER APPLICATION ==============================

const COMPANY_TAIL = /^(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|companies|pbc|lp|llp|plc|gmbh|group|holdings?|technologies|technology|tech|systems?|technolog|solutions|services|software|labs?|ai|health|usa|us|global|international|worldwide|hq|io|com|the|and|of|operations|consulting|recruiting|careers|job|advertisements)$/;

function companyTokens_(name) {
  const t = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/\.(?=\w)/g, ' ').replace(/['.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  if (t[0] === 'the' && t.length > 1) t.shift();
  return t;
}
function companyKey_(name) {
  const t = companyTokens_(name);
  while (t.length > 1 && /^(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|pbc|lp|llp|plc|gmbh|and|com)$/.test(t[t.length - 1])) t.pop();
  return t.join('');
}
/** "Acme" and "Acme Systems LLC" are the same company; "Scale" and "Scaled Agile" are not. */
function sameCompany_(a, b) {
  const ka = companyKey_(a), kb = companyKey_(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  let ta = companyTokens_(a), tb = companyTokens_(b);
  if (ta.length > tb.length) { const x = ta; ta = tb; tb = x; }
  let own = '';                                   // the part of the name that is really theirs
  for (let i = 0; i < ta.length; i++) {
    if (ta[i] !== tb[i] && !(i >= 1 && COMPANY_TAIL.test(ta[i]) && COMPANY_TAIL.test(tb[i]))) return false;
    if (ta[i] === tb[i] && !COMPANY_TAIL.test(ta[i])) own += ta[i];
  }
  if (own.length < 2) return false;
  return tb.slice(ta.length).every(function (w) { return COMPANY_TAIL.test(w); });
}

function roleKey_(r) {
  return String(r || '').toLowerCase().replace(/\bsr\b\.?/g, 'senior').replace(/\bjr\b\.?/g, 'junior').replace(/full[- ]?stack/g, 'fullstack').replace(/front[- ]?end/g, 'frontend')
    .replace(/back[- ]?end/g, 'backend').replace(/&/g, ' and ').replace(/\b(?:remote|hybrid|onsite|on-site|usa?|united states)\b/g, ' ').replace(/[^a-z0-9+#]+/g, ' ').trim();
}
const LEVEL = /^(?:i|ii|iii|iv|v|1|2|3|4|5|senior|junior|staff|principal|lead|entry|intermediate|associate|mts|smts|intern)$/;
/** 3 same title, 2 same apart from extra words, 1 one of them unknown, 0 different */
function roleMatch_(a, b) {
  const ka = roleKey_(a), kb = roleKey_(b);
  if (!ka || !kb) return 1;
  if (ka === kb) return 3;
  const ta = uniq_(ka.split(' ')), tb = uniq_(kb.split(' '));
  const lv = function (t) { return t.filter(function (w) { return LEVEL.test(w); }).sort().join(' '); };
  if (lv(ta) !== lv(tb)) return 0;
  const common = ta.filter(function (w) { return tb.indexOf(w) >= 0; }).length;
  const small = Math.min(ta.length, tb.length), big = Math.max(ta.length, tb.length);
  if (common === small && small >= 2 && (small >= 3 || big - small <= 1)) return 2;
  return common / (ta.length + tb.length - common) >= 0.7 ? 2 : 0;
}

/** True when one title holds every word of the other. A level (II, Senior) may be missing on one side but not differ. */
function roleWithin_(a, b) {
  const ta = uniq_(roleKey_(a).split(' ')).filter(Boolean), tb = uniq_(roleKey_(b).split(' ')).filter(Boolean);
  const lv = function (t) { return t.filter(function (w) { return LEVEL.test(w); }).sort().join(' '); };
  if (lv(ta) && lv(tb) && lv(ta) !== lv(tb)) return false;
  const small = ta.length <= tb.length ? ta : tb, big = small === ta ? tb : ta;
  return small.length >= 2 && small.every(function (w) { return big.indexOf(w) >= 0; });
}

const H = 36e5, D = 24 * H;   // an hour and a day in milliseconds

/** Groups events into applications. Order of input doesn't matter. */
function buildApplications_(events) {
  const evs = events.filter(function (e) { return e && e.type && (e.company || e.org || (!e.vendor && /^(?:applied|rejected)$/.test(e.type))); })
    .slice().sort(function (a, b) { return a.date - b.date || (a.id < b.id ? -1 : 1); });

  // 1. Which emails come from the same company?
  const groups = [], byOrg = {}, byKey = {};
  evs.forEach(function (e) {
    const k = companyKey_(e.company);
    if (!k && !e.org) { groups.push({ names: [], best: null, events: [e] }); return; }
    let g = (k && byKey[k]) || null;
    if (!g && e.org && byOrg[e.org]) g = byOrg[e.org];
    if (!g && k) g = groups.filter(function (x) { return x.names.some(function (n) { return sameCompany_(n, e.company); }); })[0] || null;
    if (!g && e.org) g = byKey[e.org] || null;
    if (!g) { g = { names: [], best: null, events: [] }; groups.push(g); }
    if (k) { byKey[k] = byKey[k] || g; if (g.names.indexOf(e.company) < 0) g.names.push(e.company); }
    if (e.org) byOrg[e.org] = byOrg[e.org] || g;
    if (e.company && (!g.best || e.rank > g.best.rank)) g.best = { name: e.company, rank: e.rank };
    g.events.push(e);
  });

  // 2. Within a company, which emails are about the same application?
  const apps = [];
  groups.forEach(function (g) {
    const list = [];
    const add = function (e) { const a = { company: g.best ? g.best.name : e.org, role: e.role, jobIds: e.jobId ? [e.jobId] : [], applied: null, stage: null, rejected: null, offer: null, last: e.date, events: [], sources: [] }; list.push(a); return a; };
    const join = function (a, e) {
      a.events.push(e); a.last = Math.max(a.last, e.date);
      if (e.role && (!a.role || (e.source !== 'linkedin' && a.role === a.liRole))) a.role = e.role;
      if (e.source === 'linkedin' && e.role) a.liRole = e.role;
      if (e.jobId && a.jobIds.indexOf(e.jobId) < 0) a.jobIds.push(e.jobId);
      if (a.sources.indexOf(e.source) < 0) a.sources.push(e.source);
      if (e.type === 'applied') a.applied = a.applied ? Math.min(a.applied, e.date) : e.date;
      else if (e.type === 'rejected') a.rejected = a.rejected || e.date;
      else if (e.type === 'offer') a.offer = e.date;
      else if (e.type !== 'update' && (!a.stage || STAGE_RANK[e.type] >= STAGE_RANK[a.stage.type])) a.stage = { type: e.type, date: e.date };
    };
    // How well an email fits an application: 4 same job number, then roleMatch_
    const fit = function (a, e) {
      if (e.jobId && a.jobIds.indexOf(e.jobId) >= 0) return 4;
      if (e.jobId && a.jobIds.length && roleMatch_(a.role, e.role) < 3) return 0;
      return roleMatch_(a.role, e.role);
    };
    const pick = function (cands, e, min) {
      return cands.map(function (a) { return { a: a, f: fit(a, e) }; }).filter(function (x) { return x.f >= min; })
        .sort(function (x, y) { return y.f - x.f || (y.a.stage ? 1 : 0) - (x.a.stage ? 1 : 0) || (x.a.applied || 0) - (y.a.applied || 0); })[0];
    };
    g.events.forEach(function (e) {
      let hit = null;
      const open = list.filter(function (a) { return !a.rejected; });
      if (e.type === 'applied') {
        // Same application: another sender within 4 days, or the same sender repeating itself within two hours.
        hit = pick(open.filter(function (a) {
          const gap = e.date - (a.applied || a.last), repeat = a.sources.indexOf(e.source) >= 0;
          if (!repeat) return gap <= 4 * D;
          return gap <= 2 * H && fit(a, e) >= 3;
        }), e, 1);
      } else if (e.type === 'update') {
        hit = pick(open, e, 1);
        if (!hit) return;                                   // a follow-up alone is not an application
      } else if (e.type === 'rejected') {
        hit = pick(open, e, 2) || pick(open.filter(function (a) { return !a.role || !e.role; }), e, 1);
        // The same rejection sent twice
        const again = pick(list.filter(function (a) { return a.rejected && e.date - a.rejected <= 21 * D; }), e, e.role ? 3 : 1);
        if (!hit && again) hit = again;
        if (hit && !e.role && !hit.a.rejected) {
          const twin = list.filter(function (a) { return a.rejected && Math.abs(e.date - a.rejected) < H && a.events.some(function (x) { return x.type === 'rejected' && x.thread && x.thread === e.thread; }); })[0];
          if (twin) hit = { a: twin };
        }
        if (!hit && open.length === 1 && !e.jobId && !(open[0].role && e.role)) hit = { a: open[0] };
        // "Software Engineer" on the receipt and "Software Engineer, Platform" on the rejection
        if (!hit) hit = open.filter(function (a) { return a.applied && !(e.jobId && a.jobIds.length) && roleWithin_(a.role, e.role); })
          .sort(function (x, y) { return y.role.length - x.role.length || x.applied - y.applied; }).map(function (a) { return { a: a }; })[0] || null;
      } else {
        hit = pick(open, e, 2) || pick(open.slice().reverse(), e, 1) || (open.length === 1 ? { a: open[0] } : null);
      }
      if (!hit && e.vendor) return;                         // a test provider's receipt that names no known application
      join(hit ? hit.a : add(e), e);
    });
    list.forEach(function (a) { apps.push(a); });
  });

  return apps.map(function (a) {
    const lastStage = a.stage ? a.stage.date : 0;
    const step = a.stage ? a.stage.type.charAt(0).toUpperCase() + a.stage.type.slice(1) : '';
    let status = 'Applied';
    if (a.rejected && !(a.offer && a.offer > a.rejected) && !(lastStage > a.rejected + D)) status = 'Rejected';
    else if (a.offer) status = 'Offer';
    else if (a.stage) status = step;
    const lastEvent = a.events[a.events.length - 1];
    return { company: a.company || '(not named in the email)', role: a.role || '', status: status, step: step, applied: a.applied, last: a.last,
             days: status === 'Rejected' && a.applied ? Math.max(0, Math.round((a.rejected - a.applied) / D)) : '',
             ids: a.events.map(function (e) { return e.id; }), lastId: lastEvent.id, viaLinkedIn: a.sources.indexOf('linkedin') >= 0 };
  }).sort(function (x, y) { return y.last - x.last; });
}

// ============================== TRACKER: THE GOOGLE SHEET ==============================

const TRACKER = {
  file: 'Job Application Tracker',
  tabs: { summary: 'Summary', apps: 'Applications', log: 'Email log' },
  statuses: ['Applied', 'Screening', 'Assessment', 'Interview', 'Offer', 'Rejected', 'Withdrawn', 'Ignore'],
  colors: { Applied: '#e8eaed', Screening: '#fff2cc', Assessment: '#fce5cd', Interview: '#cfe2f3', Offer: '#b6d7a8', Rejected: '#f4cccc', Withdrawn: '#d9d9d9', Ignore: '#efefef' },
  columns: ['Company', 'Role', 'Status', 'Applied', 'Last update', 'Furthest step', 'Days to rejection', 'Latest email', 'Notes',
            'Auto status', 'Auto company', 'Auto role', 'Message IDs'],
  visible: 9,                    // the columns after these are hidden; the script needs them
  widths: [210, 330, 105, 100, 100, 110, 120, 95, 260],
  logColumns: ['Message ID', 'Thread', 'Received', 'What it says', 'Company', 'Sender org', 'Role', 'Job number', 'Sender', 'Rank', 'Test provider', 'Subject'],
  rows: 2000,
  flushEvery: 60,
  pendingMax: 400,
};
const TRACKER_COL = { company: 0, role: 1, status: 2, applied: 3, last: 4, step: 5, days: 6, link: 7, notes: 8, autoStatus: 9, autoCompany: 10, autoRole: 11, ids: 12 };

// Emails read during this run that still have to be written to the sheet: { messageId: event or null }
const Tracker_ = { queue: {}, logged: false };

/**
 * Creates the tracker spreadsheet in your Google Drive and fills it from the last BACKFILL_DAYS days of mail.
 * Safe to run again: it keeps the same spreadsheet, your notes and your status changes.
 */
function setupTracker() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  const id = props.getProperty('TRACKER_ID');
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { console.log('The old tracker could not be opened, so a new one is being made.'); } }
  try {
    if (!ss) ss = SpreadsheetApp.create(TRACKER.file);
  } catch (e) {
    if (/permission|authoriz|scope/i.test(String(e))) {
      throw new Error('Google Sheets access is missing. Replace appsscript.json with the new version, save, and run setupTracker again. (' + e.message + ')');
    }
    throw e;
  }
  buildTabs_(ss);
  props.setProperty('TRACKER_ID', ss.getId());
  props.setProperty('TRACKER_URL', ss.getUrl());
  try { props.setProperty('TRACKER_EMAIL', gmail_(1, function () { return Gmail.Users.getProfile('me'); }).emailAddress || ''); } catch (e) { /* links still work without it */ }
  console.log('Your tracker: ' + ss.getUrl() + '\nIt fills up over the next 30 minutes or so. You can close this window.');
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'run'; })) {
    ScriptApp.newTrigger('run').timeBased().everyMinutes(CONFIG.RUN_EVERY_MINUTES).create();
  }
  recheck();
}

function trackerId_() { return PropertiesService.getScriptProperties().getProperty('TRACKER_ID'); }

/** Remembers what an email says about an application. flushTracker_ writes it down. */
function trackEmail_(email, threadId, category) {
  let ev = null;
  if (category || !email.promo) {
    try {
      ev = trackerEvent_({ id: email.id, threadId: threadId, date: email.date, from: email.from, subject: email.subject, body: email.body }, category || null);
    } catch (e) { console.error('Tracker could not read ' + email.id + ': ' + e); }
  }
  Tracker_.queue[email.id] = ev;
}

/** Writes the remembered emails to the log tab. With rebuild, also refreshes the Applications tab. */
function flushTracker_(st, rebuild) {
  const props = PropertiesService.getScriptProperties();
  // Outside a recheck, an email that says nothing about an application has nothing to correct in the log.
  if (!props.getProperty('TRACKER_REDO')) Object.keys(Tracker_.queue).forEach(function (id) { if (!Tracker_.queue[id]) delete Tracker_.queue[id]; });
  const ids = Object.keys(Tracker_.queue);
  if (!ids.length && !(rebuild && Tracker_.logged)) return;
  try {
    const ss = SpreadsheetApp.openById(trackerId_());
    if (ids.length) {
      if (writeLog_(ss, Tracker_.queue)) Tracker_.logged = true;
      Tracker_.queue = {};
    }
    if (rebuild && Tracker_.logged) { rebuildApplications_(ss); Tracker_.logged = false; }
  } catch (e) {
    // The sheet was busy or missing: keep the message IDs and try again on the next run.
    let wait = [];
    try { wait = JSON.parse(props.getProperty('TRACKER_PENDING') || '[]'); } catch (e2) { wait = []; }
    props.setProperty('TRACKER_PENDING', JSON.stringify(uniq_(wait.concat(ids)).slice(-TRACKER.pendingMax)));
    Tracker_.queue = {};
    pushError_(st, 'tracker', e);
    console.error('Tracker not updated, will retry: ' + e);
  }
}

/** Reads emails again that could not be written to the sheet last time. Their labels stay as they are. */
function retryPending_(ctx) {
  const props = PropertiesService.getScriptProperties();
  let wait = [];
  try { wait = JSON.parse(props.getProperty('TRACKER_PENDING') || '[]'); } catch (e) { wait = []; }
  if (!wait.length || !trackerId_()) return;
  const now = wait.slice(0, 50);
  now.forEach(function (id) {
    let full;
    try { full = gmail_(60, function () { return Gmail.Users.Messages.get('me', id, { format: 'full' }); }); }
    catch (e) { if (e && e.notFound) return; throw e; }
    const labelIds = full.labelIds || [];
    const cat = CATEGORIES.filter(function (c) { return labelIds.indexOf(ctx.ids[c]) >= 0; })[0] || null;
    const email = toEmail_(full);
    email.promo = labelIds.indexOf('CATEGORY_PROMOTIONS') >= 0;
    trackEmail_(email, full.threadId, cat);
  });
  props.setProperty('TRACKER_PENDING', JSON.stringify(wait.slice(50)));
  Tracker_.logged = true;                       // refresh the Applications tab even when nothing new comes out
}

// Text from emails must never turn into a formula in the sheet.
function plain_(s) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/^[\s=+\-@']+/, '').slice(0, 300); }

function logRow_(ev) {
  return ['m:' + ev.id, 't:' + ev.thread, new Date(ev.date), ev.type, plain_(ev.company), plain_(ev.org), plain_(ev.role), ev.jobId ? '#' + ev.jobId : '',
          plain_(ev.source), ev.rank || 0, ev.vendor ? 'yes' : '', plain_(ev.subject)];
}
function logEvent_(r) {
  return { id: String(r[0]).slice(2), thread: String(r[1]).slice(2), date: new Date(r[2]).getTime(), type: String(r[3]), company: String(r[4]), org: String(r[5]), role: String(r[6]),
           jobId: String(r[7]).replace(/^#/, ''), source: String(r[8]), rank: Number(r[9]) || 0, vendor: r[10] === 'yes', subject: String(r[11]) };
}

function sheetRows_(sh, width) {
  const last = sh.getLastRow();
  return last > 1 ? sh.getRange(2, 1, last - 1, width).getValues() : [];
}

/** Replaces everything under the header. Writes first and clears leftovers after, so a failure never loses rows. */
function replaceRows_(sh, rows, width, before) {
  const need = rows.length + 1, max = sh.getMaxRows();
  if (need > max) sh.insertRowsBefore(max, need - max + 200);      // inside the formatted area, so formats and dropdowns carry over
  if (rows.length) sh.getRange(2, 1, rows.length, width).setValues(rows);
  if (before > rows.length) sh.getRange(rows.length + 2, 1, before - rows.length, width).clearContent();
}

/** One row per email, keyed by message ID. Returns true when something changed. */
function writeLog_(ss, queue) {
  const sh = ss.getSheetByName(TRACKER.tabs.log) || buildLogTab_(ss);
  const w = TRACKER.logColumns.length;
  const rows = sheetRows_(sh, w), at = {}, add = [];
  rows.forEach(function (r, i) { at[r[0]] = i; });
  const sec = function (x) { return Math.round(new Date(x).getTime() / 1000); };
  const same = function (a, b) { return a.every(function (v, i) { return i === 2 ? sec(v) === sec(b[i]) : String(v) === String(b[i]); }); };
  let changed = false;
  Object.keys(queue).forEach(function (id) {
    const row = queue[id] ? logRow_(queue[id]) : null, i = at['m:' + id];
    if (i === undefined) { if (row) add.push(row); }
    else if (!row) { rows[i] = null; changed = true; }
    else if (!same(row, rows[i])) { rows[i] = row; changed = true; }
  });
  if (!changed && !add.length) return false;
  if (changed) replaceRows_(sh, rows.filter(Boolean).concat(add), w, rows.length);
  else {
    const need = rows.length + add.length + 1, max = sh.getMaxRows();
    if (need > max) sh.insertRowsBefore(max, need - max + 200);
    sh.getRange(rows.length + 2, 1, add.length, w).setValues(add);
  }
  return true;
}

/** Works out the Applications tab again from the log. What you typed yourself is kept. */
function rebuildApplications_(ss) {
  const log = ss.getSheetByName(TRACKER.tabs.log) || buildLogTab_(ss);
  const sh = ss.getSheetByName(TRACKER.tabs.apps) || buildAppsTab_(ss);
  const C = TRACKER_COL, w = TRACKER.columns.length;
  const apps = buildApplications_(sheetRows_(log, TRACKER.logColumns.length).map(logEvent_));

  const head = sh.getRange(1, 1, 1, w).getValues()[0];
  if (head.slice(TRACKER.visible).join() !== TRACKER.columns.slice(TRACKER.visible).join()) {
    throw new Error('A column was added, moved or removed in the Applications tab. Undo that and the tracker continues. (Notes or a new tab are fine for your own columns.)');
  }

  // What is in the tab now
  const last = sh.getLastRow();
  const vals = sheetRows_(sh, w);
  const forms = last > 1 ? sh.getRange(2, 1, last - 1, w).getFormulas() : [];
  const byMsg = {}, old = [];
  vals.forEach(function (v, i) {
    const r = { v: v, f: forms[i], used: false, keys: String(v[C.ids] || '').split(' ').filter(Boolean) };
    const typed = function (c, auto) { return String(v[c]).trim() !== String(v[auto]).trim(); };
    r.note = r.f[C.notes] || v[C.notes];
    r.status = r.keys.length && typed(C.status, C.autoStatus) ? String(v[C.status]) : '';
    r.company = r.keys.length && typed(C.company, C.autoCompany) ? String(v[C.company]) : '';
    r.role = r.keys.length && typed(C.role, C.autoRole) ? String(v[C.role]) : '';
    if (!v.some(function (x) { return x !== ''; })) return;
    old.push(r);
    r.keys.forEach(function (k) { byMsg[k] = r; });
  });

  const user = PropertiesService.getScriptProperties().getProperty('TRACKER_EMAIL') || '';
  const day = function (ms) { return ms ? new Date(ms) : ''; };
  const out = apps.map(function (a) {
    const keys = a.ids.map(function (id) { return 'm:' + id; });
    const mine = uniq_(keys.map(function (k) { return byMsg[k]; })).filter(function (r) { return !r.used; });
    mine.forEach(function (r) { r.used = true; });
    const first = function (f) { return mine.map(function (r) { return r[f]; }).filter(Boolean)[0] || ''; };
    // Your own status wins until a newer email moves the application on.
    let status = a.status;
    mine.forEach(function (r) {
      const news = r.v[C.last] && a.last > new Date(r.v[C.last]).getTime() + 1000 && a.status !== String(r.v[C.autoStatus]);
      if (r.status && !(news && !/^(?:Withdrawn|Ignore)$/.test(r.status))) status = r.status;
    });
    const row = [];
    row[C.company] = first('company') || plain_(a.company); row[C.role] = first('role') || plain_(a.role); row[C.status] = status;
    row[C.applied] = day(a.applied); row[C.last] = day(a.last); row[C.step] = a.step; row[C.days] = a.days;
    row[C.link] = '=HYPERLINK("https://mail.google.com/mail/?authuser=' + encodeURIComponent(user) + '#all/' + String(a.lastId).replace(/[^\w]/g, '') + '","Open")';
    row[C.notes] = uniq_(mine.map(function (r) { return r.note; })).map(typedText_).join(' / ');
    row[C.autoStatus] = a.status; row[C.autoCompany] = plain_(a.company); row[C.autoRole] = plain_(a.role); row[C.ids] = keys.join(' ');
    return { at: a.last, row: row };
  });

  // Rows you added by hand, and rows you wrote in whose email is no longer counted
  old.forEach(function (r) {
    if (r.used || (r.keys.length && !(r.note || r.status))) return;
    const row = r.v.map(function (x, i) { return r.f[i] || typedText_(x); });
    if (r.keys.length) row[C.autoStatus] = row[C.autoCompany] = row[C.autoRole] = row[C.ids] = '';
    const t = [r.v[C.last], r.v[C.applied]].map(function (x) { return x ? new Date(x).getTime() : 0; }).filter(function (x) { return x > 0; })[0];
    out.push({ at: t || Date.now(), row: row });
  });
  out.sort(function (a, b) { return b.at - a.at; });
  replaceRows_(sh, out.map(function (x) { return x.row; }), w, vals.length);
  const sum = ss.getSheetByName(TRACKER.tabs.summary);
  if (sum) sum.getRange('B2').setValue(new Date());
}

/** Something you typed yourself goes back exactly as text (dates and numbers stay what they are). */
function typedText_(x) { return typeof x === 'string' && /^=/.test(x) ? "'" + x : x; }

// ---------- tabs ----------

function buildTabs_(ss) {
  ss.setSpreadsheetLocale('en_US');
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  const first = ss.getSheets()[0], firstIsEmpty = first.getLastRow() === 0;
  if (!ss.getSheetByName(TRACKER.tabs.apps)) buildAppsTab_(ss);
  if (!ss.getSheetByName(TRACKER.tabs.log)) buildLogTab_(ss);
  if (!ss.getSheetByName(TRACKER.tabs.summary)) buildSummaryTab_(firstIsEmpty ? first : ss.insertSheet(TRACKER.tabs.summary, 0));
}

function header_(range) {
  range.setFontWeight('bold').setBackground('#1f3a5f').setFontColor('#ffffff').setVerticalAlignment('middle');
}

function buildAppsTab_(ss) {
  const sh = ss.insertSheet(TRACKER.tabs.apps), n = TRACKER.columns.length;
  if (sh.getMaxRows() < TRACKER.rows) sh.insertRowsAfter(sh.getMaxRows(), TRACKER.rows - sh.getMaxRows());
  sh.getRange(1, 1, 1, n).setValues([TRACKER.columns]);
  header_(sh.getRange(1, 1, 1, n));
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  TRACKER.widths.forEach(function (px, i) { sh.setColumnWidth(i + 1, px); });
  const body = function (col, cols) { return sh.getRange(2, col, sh.getMaxRows() - 1, cols || 1); };
  body(1, 3).setNumberFormat('@');
  body(4, 2).setNumberFormat('mmm d, yyyy').setHorizontalAlignment('left');
  body(6).setNumberFormat('@');
  body(7).setNumberFormat('0').setHorizontalAlignment('left');
  body(TRACKER_COL.autoStatus + 1, 4).setNumberFormat('@');
  body(TRACKER_COL.notes + 1).setWrap(true);
  body(TRACKER_COL.status + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TRACKER.statuses, true).setAllowInvalid(true).build());
  sh.setConditionalFormatRules(TRACKER.statuses.map(function (s) {
    return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(s).setBackground(TRACKER.colors[s]).setRanges([body(TRACKER_COL.status + 1)]).build();
  }));
  sh.getRange(1, 1, sh.getMaxRows(), TRACKER.visible).createFilter();
  sh.hideColumns(TRACKER.visible + 1, n - TRACKER.visible);
  return sh;
}

function buildLogTab_(ss) {
  const sh = ss.insertSheet(TRACKER.tabs.log), n = TRACKER.logColumns.length;
  if (sh.getMaxRows() < TRACKER.rows) sh.insertRowsAfter(sh.getMaxRows(), TRACKER.rows - sh.getMaxRows());
  sh.getRange(1, 1, 1, n).setValues([TRACKER.logColumns]);
  header_(sh.getRange(1, 1, 1, n));
  sh.setFrozenRows(1);
  sh.getRange(2, 1, sh.getMaxRows() - 1, n).setNumberFormat('@');
  sh.getRange(2, 3, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sh.getRange(2, 10, sh.getMaxRows() - 1, 1).setNumberFormat('0.0#');
  sh.hideSheet();
  return sh;
}

// Whole-column references, so the numbers stay right when rows are added, sorted or filtered. "-1" leaves out the header.
function summaryRows_() {
  const T = TRACKER.tabs.apps + '!', on = T + 'C:C,"<>Ignore"';
  const count = function (s) { return '=COUNTIF(' + T + 'C:C,"' + s + '")'; };
  return [
    ['Applications sent', '=SUMPRODUCT((LEN(' + T + 'A:A)>0)*(' + T + 'C:C<>"Ignore"))-1', '0', 'Every row in the Applications tab, except the ones set to Ignore'],
    ['Rejected', count('Rejected'), '0', ''],
    ['No answer yet', count('Applied'), '0', 'Confirmed, but nothing since'],
    ['In progress', '=COUNTIF(' + T + 'C:C,"Screening")+COUNTIF(' + T + 'C:C,"Assessment")+COUNTIF(' + T + 'C:C,"Interview")', '0', 'Screening, assessment or interview'],
    ['Offers', count('Offer'), '0', ''],
    ['', '', '', ''],
    ['Rejection rate', '=IFERROR(B5/B4,0)', '0%', 'Rejected out of all applications'],
    ['Got past the application', '=COUNTIFS(' + T + 'F:F,"?*",' + on + ')-1', '0', 'Reached a screening, assessment or interview at some point, including ones rejected later'],
    ['Typical days to a rejection', '=IFERROR(MEDIAN(' + T + 'G:G),"")', '0', 'Median'],
    ['No answer for 30+ days', '=COUNTIFS(' + T + 'C:C,"Applied",' + T + 'D:D,">0",' + T + 'D:D,"<"&(TODAY()-30))', '0', ''],
    ['Applied in the last 7 days', '=COUNTIFS(' + T + 'D:D,">="&(TODAY()-6),' + on + ')', '0', ''],
  ];
}

function buildSummaryTab_(sh) {
  sh.setName(TRACKER.tabs.summary);
  const T = TRACKER.tabs.apps + '!';
  sh.getRange('A1').setValue('Job applications').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2').setValue('Last updated from Gmail').setFontColor('#5f6368');
  sh.getRange('B2').setNumberFormat('mmm d, h:mm am/pm').setHorizontalAlignment('left').setFontColor('#5f6368');
  const rows = summaryRows_();
  sh.getRange(4, 1, rows.length, 2).setValues(rows.map(function (r) { return [r[0], r[1]]; }));
  sh.getRange(4, 2, rows.length, 1).setNumberFormats(rows.map(function (r) { return [r[2] || '0']; })).setHorizontalAlignment('left').setFontWeight('bold').setFontSize(12);
  sh.getRange(4, 3, rows.length, 1).setValues(rows.map(function (r) { return [r[3]]; })).setFontColor('#5f6368');

  const top = 4 + rows.length + 1, weeks = 12;
  sh.getRange(top, 1, 1, 3).setValues([['Week starting', 'Applied', 'Rejected']]);
  header_(sh.getRange(top, 1, 1, 3));
  const monday = function (d) { return '(' + d + '-WEEKDAY(' + d + ',3))'; };
  const table = [];
  for (let i = 0; i < weeks; i++) {
    const r = top + 1 + i, a = 'A' + r;
    // Starts at your first application, then keeps the latest 12 weeks
    const start = i === 0 ? '=IF(COUNT(' + T + 'D:D)=0,"",MAX(' + monday('INT(MIN(' + T + 'D:D))') + ',' + monday('TODAY()') + '-' + 7 * (weeks - 1) + '))'
                          : '=IF(A' + (r - 1) + '="","",IF(A' + (r - 1) + '+7>TODAY(),"",A' + (r - 1) + '+7))';
    table.push([start,
      '=IF(' + a + '="","",COUNTIFS(' + T + 'D:D,">="&' + a + ',' + T + 'D:D,"<"&(' + a + '+7),' + T + 'C:C,"<>Ignore"))',
      '=IF(' + a + '="","",COUNTIFS(' + T + 'C:C,"Rejected",' + T + 'E:E,">="&' + a + ',' + T + 'E:E,"<"&(' + a + '+7)))']);
  }
  sh.getRange(top + 1, 1, weeks, 3).setValues(table).setHorizontalAlignment('left');
  sh.getRange(top + 1, 1, weeks, 1).setNumberFormat('mmm d');
  sh.getRange(top + 1, 2, weeks, 2).setNumberFormat('0');

  const notes = [
    ['How it works'],
    ['New emails show up here within about 5 minutes. Each application gets one row, including the ones you send through LinkedIn.'],
    ['If a status is wrong, change it in the Applications tab. Your version stays until a newer email moves that application on.'],
    ['To leave a row out of the counts, set its status to Ignore. If you delete it, it comes back.'],
    ['Add a row at the bottom of Applications for any company that never emailed you.'],
    ['Please keep the columns in Applications where they are. Notes, or a new tab, is the place for anything extra.'],
    ['Some companies reject you without ever confirming that you applied. Those rows count as applications and have no Applied date.'],
  ];
  sh.getRange(top + weeks + 2, 1, notes.length, 1).setValues(notes).setFontColor('#5f6368').setWrap(false);
  sh.getRange(top + weeks + 2, 1).setFontWeight('bold').setFontColor('#202124');
  sh.setColumnWidth(1, 210); sh.setColumnWidth(2, 150); sh.setColumnWidth(3, 90);
  sh.setHiddenGridlines(true);
  try {
    sh.insertChart(sh.newChart().asColumnChart().addRange(sh.getRange(top, 1, weeks + 1, 3)).setNumHeaders(1)
      .setPosition(top, 5, 0, 0).setTitle('Applied and rejected per week').setColors(['#1f3a5f', '#d9705f'])
      .setOption('width', 620).setOption('height', 300).setOption('legend', { position: 'top' }).build());
  } catch (e) { console.log('The chart could not be added (' + e.message + '). Everything else works.'); }
}
