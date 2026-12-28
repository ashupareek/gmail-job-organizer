# Gmail Job Organizer

This Google Apps Script sorts job application emails in Gmail. It labels each one by stage, such as Interview or Rejection, and lists every application with its status in a Google Sheet.

The script runs inside your own Google account, so you don't have to host anything or sign up for an API key.

## Labels

The script checks for new mail every 5 minutes and adds one of these labels:

| Label | Examples |
|---|---|
| Assessment | Coding tests, take-home projects, culture surveys |
| Screening | Recruiter calls, screening questions |
| Interview | Interview invitations and confirmations |
| Rejection | "We've decided to move forward with other candidates" |
| To Do | Unfinished applications, identity checks, questions waiting for your answer |
| Needs Review | Job-related, but the script isn't sure |

"Thanks for applying" emails don't get a label.

## Application tracker

The tracker is optional. It's a Google Sheet with two tabs you'll use.

Applications has one row per application, with the company, role, status, dates and a link to the latest email. You can change a status, add notes or add your own rows. Your changes stay until a newer email moves that application on.

Summary counts how many applications you've sent, how many were rejected, how many are in progress and how many never got an answer. It also has a rejection rate and a weekly chart.

## Install

This takes about 10 minutes.

1. Go to [script.google.com](https://script.google.com) and create a new project.
2. In Project Settings, turn on the option to show the `appsscript.json` manifest file in the editor.
3. Replace the contents of `Code.gs` and `appsscript.json` with the files from this repo and save. If you aren't in US Eastern time, change `timeZone` in `appsscript.json`.
4. Choose `preview` in the toolbar, click Run and approve the permissions. The log shows how the last 7 days of mail would be labeled, without changing anything.
5. Run `setup` to create the labels and start the 5-minute trigger.
6. Run `backfill` to label the last 90 days.
7. If you want the tracker, run `setupTracker`. The log has the link to your sheet.

Google will warn you that the app is unverified. That's expected for a script you add to your own account, because Google hasn't reviewed it.

## Functions

| Function | What it does |
|---|---|
| `preview` | Shows how recent mail would be labeled |
| `setup` | Creates the labels and starts the trigger |
| `backfill` | Labels older mail in the background |
| `setupTracker` | Creates the tracker sheet and fills it |
| `recheck` | Labels old mail again after you change the rules |
| `status` | Shows the last run, label counts, tracker link and recent errors |
| `uninstall` | Stops the triggers and leaves your labels and sheet alone |

`CONFIG`, at the top of `Code.gs`, has the settings for the schedule, the score thresholds and archiving. Archiving is off by default.

## How it works

The script first decides whether an email is about a job. It looks at the sender (Greenhouse, Lever, Workday and similar services) and at phrases in the text. That's why a bank's "verify your identity" email doesn't end up in To Do.

Each category has a set of weighted patterns. The script combines the matches into a score and applies the label if the score is high enough. Sentences that start with "if" count for less, because "if you're selected, we'll schedule an interview" isn't an interview. When two categories score high enough, the script picks rejection first, then interview, assessment, screening and to-do.

For the tracker, the script reads the company, role and job number from each email and groups the emails that belong to the same application. If you apply through LinkedIn and the company also sends a receipt, you get one row.

## Privacy and permissions

The script asks for three permissions:

| Permission | Why it's needed |
|---|---|
| Read and modify Gmail | To read job emails and set labels |
| Google Sheets | To create and update the tracker |
| Manage triggers | To run every 5 minutes |

The script never sends, deletes or forwards mail, and it doesn't open links. It won't change a label you set yourself. To keep it away from a conversation, add the `Skip Auto-Label` label.

Google's Sheets permission covers all your spreadsheets, but the script only opens the one it creates. It also cleans text from emails before writing it to the sheet, so a crafted subject line can't run as a formula.

## Limits

The script matches fixed patterns, so it will sometimes miss an email or label it wrong. When that happens, add the wording to `tests/regressions.test.js`, adjust the pattern in `Code.gs` and run `recheck`.

It only understands English. It also can't see an application that never sent you an email, so you have to add those to the sheet yourself.

The tests use stand-ins for Gmail and Google Sheets and never touch a real account.

## Tests

You need Node.js 18 or newer. There are no packages to install.

```
npm test
```

All the emails in the tests are invented. Please don't commit real ones.
