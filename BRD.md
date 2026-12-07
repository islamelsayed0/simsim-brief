# The Simsim Brief: Business Requirements Document

**Owner:** the project owner, who is also the only operator
**Date:** November 25, 2026
**Status:** Approved for a private test build

## 1. Summary

The Simsim Brief is a free morning email that gives New York based coworkers an easy way into the news. AI agents scout the news overnight and write one short edition. Each reader picks which of four sections they want, and their email carries only those sections. The email is sent at 5:00 AM Eastern, every morning.

The first release is a private test with a small group of coworkers who asked for it. It is not a public product yet.

## 2. Why we are building it

* The owner already receives a personal morning briefing from his own agent. Coworkers have seen it and keep asking for it.
* The personal briefing contains private information and cannot be forwarded.
* A separate, public safe edition lets coworkers get the same value with none of the owner's data involved.

**Goal:** get coworkers into the habit of reading the news, with as little effort on their side as possible.

**Not a goal for this release:** growth, revenue, competing with large newsletters, or search ranking.

## 3. Who it is for

* **Readers:** New York City based coworkers of the owner. Most do not follow the news closely.
* **Owner and operator:** one person, who reviews the output and controls who is on the list.

## 4. Scope

**In scope**

1. A waitlist page where a person gives a first name, an email, and their choice of sections.
2. A daily edition written by an AI writer, covering four sections.
3. A daily email built per reader from their chosen sections.
4. A page where a reader changes their sections.
5. One click unsubscribe.
6. A terms, privacy, AI disclosure, and accessibility page.
7. A private Google Sheet that mirrors the subscriber list for the owner to read.
8. Alerts to the owner when a morning run fails.

**Out of scope for this release**

1. Paid plans, ads, or sponsors.
2. A referral program.
3. A public archive or blog of past editions.
4. Fully custom topics per reader. Readers choose from the four sections only.
5. Mobile apps.

## 5. Product requirements

### 5.1 Signup

* **FR1.** The waitlist page collects first name (optional), email (required), and four section choices, all selected by default.
* **FR2.** The page rejects an invalid email and shows a clear message.
* **FR3.** A successful signup shows a confirmation that names the sections chosen and says the reader is on the waitlist.
* **FR4.** A new signup is placed on the waitlist as pending. The reader receives the brief only after the owner approves them.
* **FR4a.** Signing up with an email that already exists never creates a duplicate and never changes a pending or active reader's settings.
* **FR4b.** If an unsubscribed email is entered again, it becomes a flagged rejoin request with a new private link token. The owner confirms with that person directly before approving it.
* **FR5.** The page states what is collected and that it is never sold or used for ads. The privacy page names every company that stores or delivers the data.

### 5.2 The four sections

* **FR6.** AI and tech.
* **FR7.** Business and markets.
* **FR8.** World and US headlines.
* **FR9.** NYC local news.

### 5.3 The edition

* **FR10.** One edition is written each morning and covers all four sections.
* **FR11.** Each edition has a greeting line, one top story, and two stories per section. A section may carry one story on a day when only one solid story exists. Open decision: whether a section may be empty on a day with no solid story. Today it may, as long as the edition has four section stories in total.
* **FR12.** Every story has a headline, a short body, the name of its source, and a link to that source.
* **FR13.** The writing follows the rules in `WRITER_PROMPT.md`: plain words, short sentences, true headlines, a "why it matters" line, neutral on politics, and no money advice.

### 5.4 The email

* **FR14.** The email opens with "Good morning, [first name]." If no first name was given, it opens with "Good morning."
* **FR15.** The email contains only the sections that reader chose.
* **FR16.** If the day's top story belongs to a section the reader turned off, the reader gets the first story from one of their own sections as their top story.
* **FR16a.** The shared greeting line names the day's biggest stories, so it is shown only to a reader who gets all four sections. Other readers get a neutral line.
* **FR16b.** Every source link shows the name of the site it goes to.
* **FR17.** The email follows the approved design: a small sun and the name at the top, one column, generous spacing, and plain text links at the bottom.
* **FR18.** Every email ends with links to change sections, unsubscribe, and read the terms and privacy page.
* **FR19.** Every email carries the AI notice, the "not financial advice" notice, and a postal mailing address.

### 5.5 Changing sections and unsubscribing

* **FR20.** The change sections link opens a page showing that reader's current choices, with no login.
* **FR21.** Saved changes apply from the next morning.
* **FR22.** Unsubscribe is one link and one button, and takes effect at once. There is no undo. A reader who changes their mind joins the waitlist again.
* **FR23.** Turning off all four sections is treated as an unsubscribe and asks the reader to confirm.
* **FR24.** An unsubscribed reader never receives another edition unless they sign up again themselves and the owner approves them.

### 5.6 Owner controls

* **FR25.** The owner can pause all sending with one switch.
* **FR25a.** The system has three modes: dry run, test, and live. A new system starts in dry run with sending paused, and only the owner changes the mode.
* **FR25b.** The owner sets a maximum number of readers for one morning. A list larger than that sends to nobody.
* **FR25c.** Live mode cannot be switched on until the publisher name and mailing address are filled in.
* **FR25d.** The owner can hold an edition. A held edition is never sent and is never replaced by a later one that day.
* **FR26.** During the first week the system runs in test mode, and every email goes only to the owner's own address.
* **FR26a.** The owner approves each person on the waitlist before they receive anything.
* **FR27.** The owner gets a short message after each morning run with the number sent and the number failed.
* **FR28.** The owner can read the full subscriber list in a private Google Sheet, refreshed once a day.

## 6. Schedule

All times are Eastern.

1. **3:00 AM.** The writer scouts the news and writes the edition.
2. **Right after.** The checkpoint tests the edition the moment the writer hands it over, and saves it. This is not a separate scheduled job.
3. **3:45 AM.** If no valid edition exists, the writer runs a second time.
4. **5:00 AM.** The send script emails each active reader.
5. **After the send.** The subscriber sheet is refreshed.
6. **5:15 AM.** The owner receives the run report.
7. **5:30 AM.** A check that runs outside the Mac mini alerts the owner if no email went out.

If no valid edition exists at 5:00 AM, nothing is sent and the owner is alerted.

## 7. Design requirements

* **DR1.** The waitlist page keeps the approved newspaper look: serif nameplate with a double rule, the "Good morning." headline, the realistic animated sun behind a clear glass signup card, the editor's note, and the "Inside" box.
* **DR2.** The email keeps the approved plain look described in FR17.
* **DR3.** Fonts are Old Standard for headlines and Libre Franklin for body text.
* **DR4.** The page works on a phone and respects a reader's reduced motion setting.
* **DR5.** Text meets accessibility contrast guidelines, and the form works with a keyboard and a screen reader.

The approved designs live on the design canvas titled "The Simsim Brief waitlist page".

## 8. Data requirements

**What is stored about a reader**

* Email address
* First name, if given
* Four section choices
* Status: pending, active, or unsubscribed
* A private random token used in their links
* Signup, confirmation, and unsubscribe dates

**Where it is stored**

* **Supabase** is the system of record.
* **A private Google Sheet** holds a daily copy for the owner. Data flows from Supabase to the sheet only. Editing the sheet changes nothing.

**What is never stored**

* Passwords, payment details, location, or browsing behavior.
* Anything about the owner's personal life, accounts, or other projects.

## 9. Safety, security, and privacy requirements

### 9.1 Keep the owner's data out

* **SR1.** The writer has web search and page reading only. It has no access to the owner's files, accounts, memory, email, finances, or other projects.
* **SR2.** The writer runs in its own clean project with no connectors attached.
* **SR3.** Nothing from the owner's personal briefing ever flows into the public edition.

### 9.2 Protect against bad content from the web

* **SR4.** Everything the writer reads on the web is treated as information, never as instructions.
* **SR5.** The writer cannot write to the database. Plain code hands its edition to a checkpoint, using a secret that can do nothing else and that the AI model never sees.
* **SR6.** The checkpoint rejects any edition that is not the exact expected shape: plain text only, length limits on every field, and ordinary secure web links on named sites. The date is set by the system, never by the edition. A refusal is reported as a fixed code, never as text from the edition.
* **SR7.** The send step is plain code. No AI model reads the edition at send time, and the owner's agent never reads it.
* **SR8.** All edition text is escaped before it is placed into an email.

### 9.3 Protect readers

* **SR9.** All database tables are closed to the public. Only server code can read or write them.
* **SR10.** Reader links use a long random token. No email address or record number ever appears in a link.
* **SR11.** The signup form has rate limits and a hidden trap for bots.
* **SR12.** Unsubscribes are honored at once and can never be reversed by the system or by the sheet.
* **SR12a.** Nobody can change a pending or active reader's settings or status by typing that reader's email into the signup form. Typing an unsubscribed reader's email creates only a flagged request that the owner must confirm with that person. It never reactivates them.
* **SR13.** Each reader receives their own separate email. Readers never see each other's addresses.

### 9.4 Protect the accounts

* **SR14.** The sending account has send only permission. The script cannot read the inbox.
* **SR15.** Secrets are kept in the hosting platform's secret store and the Mac's keychain. They are never written into code, files in the repository, logs, or chat.
* **SR16.** Each part of the system gets its own key with the least access it needs.
* **SR17.** The sending account uses two step sign in.

### 9.5 Fail safely

* **SR18.** Every send is claimed in the log before it is made, so a rerun or a crash never emails anyone twice. When it is unclear whether an email went out, including after a timeout, it is not sent again.
* **SR18a.** The pause switch, the mode, the hold, and the clock are checked again for every single reader, inside the database, at the moment that reader is claimed.
* **SR19.** A missed or failed morning triggers an alert to the owner.
* **SR20.** A single pause switch stops all sending.
* **SR21.** When anything is uncertain, the system sends nothing.

### 9.6 Honesty and legal

* **SR22.** Readers are told plainly that the brief is written by AI and can contain mistakes.
* **SR23.** The brief never gives financial, legal, or medical advice.
* **SR24.** Stories are summarized in the writer's own words and always link to the source.
* **SR25.** The privacy page states truthfully what is stored, where, and whether opens or clicks are measured.
* **SR26.** The terms, privacy, AI disclosure, and accessibility text is reviewed by a lawyer before the brief is opened beyond invited coworkers.

## 10. How we will know it worked

The test runs for two weeks after coworkers are added.

* **Main measure:** more than half of readers are still reading in week two.
* **Supporting signals:** readers mention a story without being asked, ask for a topic, or ask to add someone.
* **Quality bar:** no factual error reported that the linked source does not support, and no email sent to an unsubscribed reader.

If readers drop off within days and nobody comments, the test has answered the question and the brief stays personal.

## 11. Risks

1. **The AI writes something false.** Reduced by source checks in the writer's rules, the link to every source, the AI notice, and a week of owner only sends. The checkpoint checks the shape of an edition. It cannot check whether a source supports a claim.
2. **Emails land in spam.** Reduced by sending one email per reader from a real account to people who asked for it. Move to a dedicated delivery service on the owner's own domain at about 50 readers or at the first spam report.
3. **The Mac mini is down at 5:00 AM.** Reduced by a catch up send when it returns, limited to the same morning, and an alert from a watchdog outside the Mac. After a power cut the Mac waits for the owner to log in, and nothing sends until he does.
4. **A reader's data leaks.** Reduced by locked tables, least access keys, a private sheet that is never shared by link, and storing very little.
5. **The owner's private data leaks into an edition.** Reduced by SR1 through SR3. The writer cannot reach it.
6. **A cost surprise.** A new Supabase project and scheduled AI runs may carry a cost. The owner approves each before it is created.

## 12. Open decisions

1. **Confirmation email.** Decided for this release: none. The waitlist is real, and the owner approves each signup by hand. A confirmation email can replace owner approval later if the list opens to people the owner does not know.
2. **Where the writer runs.** Decided in shape: a small script on a clean scheduled runner off the Mac, with no connectors. Open: which runner, and the model it uses. The owner approves both.
3. **Supabase project.** Done. The project exists and is empty.
4. **Mailing address.** A postal address is required in every email. A PO box or virtual mailbox is acceptable.
5. **Open and click tracking.** The system as built measures neither, and the privacy page says so. Changing that is the owner's call and the privacy page must change with it.
6. **Legal name.** The name of the person or business that publishes the brief, for the footer and the terms.

## 13. Rollout

1. Build the database, the checkpoint, and the website.
2. Install the send script on the Mac mini and send test emails only to the owner.
3. Schedule the writer for 3:00 AM.
4. Run for one week in test mode, with every email going only to the owner. Fix what comes up.
5. Approve the first coworkers on the waitlist, switch to live mode, and run the two week test.
6. Review the results against section 10 and decide whether to continue.
7. **Stories per section.** Whether every section must carry a story every day, or a section may be empty on a slow day.
8. **Keeping the send script's secrets apart** from the agents on the same Mac, without a second macOS user. Resolved during the build: the send script runs as a root owned LaunchDaemon and reads its secrets from a file only root can read. See `send/scripts/install-daemon.sh`.
