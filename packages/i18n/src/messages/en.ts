import type { Messages } from "./es-EC";

/**
 * The product in English, for the reviewers the eight-road programme answers to.
 *
 * Written as English a consultant would use, not as a transliteration of the Spanish. Two habits
 * matter and are easy to lose:
 *
 * **The Quality Gate's vocabulary is a rule, not a style.** Invariant 11 forbids this product from
 * declaring compliance in any language: *possible inconsistency*, *requires specialist review*,
 * never *non-compliant* or *violation*. The English here is checked by the same vocabulary test the
 * Spanish is.
 *
 * **A model score is not an accuracy.** *model score 0.86 · confidence High*, never *86% accurate*.
 *
 * Typed against the Spanish catalogue, so a key added there and forgotten here does not compile.
 */
export const messages: Messages = {
  common: {
    missing: "—",
    empty: "—",
    yes: "Yes",
    no: "No",
    save: "Save",
    cancel: "Cancel",
    close: "Close",
    back: "Back",
    open: "Open",
    search: "Search",
    filter: "Filter",
    all: "All",
    none: "None",
    loading: "Loading…",
    retry: "Try again",
    of: "of",
    version: "Version",
    date: "Date",
    status: "Status",
    actions: "Actions",
    dayOne: "{count} day",
    dayOther: "{count} days",
    required: "Required",
    optional: "Optional",
  },
  locale: {
    label: "Language",
    hint: "Changes the interface language. It does not translate the project's documents.",
    changed: "Language changed to {language}.",
  },
  auth: {
    title: "EIA Studio",
    subtitle: "Environmental and social impact assessment platform",
    email: "Work email",
    password: "Password",
    signIn: "Sign in",
    signInTitle: "Sign in to the workspace",
    signInSubtitle: "Environmental and social impact assessment, traceable end to end.",
    signUpDisabled:
      "Public sign-up is disabled. Accounts are provisioned deliberately by the organisation.",
    provenancePromise:
      "Every published figure keeps its chain of provenance back to the field record.",
    signingIn: "Signing in…",
    accountMenu: "{name}'s account",
    signOut: "Sign out",
    signingOut: "Signing out…",
    signOutFailed: "We could not sign you out. Try again.",
    signedInAs: "Signed in as {role}.",
    roleSwitchHint:
      "To review the product as a different role, sign out and sign in with that identity.",
    failed: "We could not sign you in. Check the email address and the password.",
  },
  shell: {
    organisation: "Organisation",
    activeProject: "Active project",
    workspace: "Workspace",
    portfolio: "Project portfolio",
    tenantSettings: "Organisation settings",
    comingSoon: "COMING SOON",
    skipToContent: "Skip to content",
    mainNavigation: "Main navigation",
    user: "User",
    noMembershipTitle: "You do not belong to any organisation yet",
    noMembershipBody:
      "Memberships are created by an Owner or an Admin of the organisation. Ask whoever administers your workspace for access.",
    chooseOrganisation: "Choose the organisation you want to work in.",
    organisations: "Organisations",
    breadcrumb: "Breadcrumb",
    noOrganisations: "No organisations",
    noProjectSelected: "No project selected",
  },
  surface: {
    commandCenter: "Command Centre",
    gis: "Mapping and parcels",
    field: "Field work",
    social: "Social analysis",
    quality: "Consistency control",
    pgas: "Management Plan",
    documents: "Documents",
    reports: "Reports",
    portal: "Client portal",
    intake: "Project setup",
  },
  systemState: {
    permissionDeniedTitle: "You do not have access to this section",
    permissionDeniedBody: "Your role {role} does not include {restricted}.",
    restrictedFallback: "this section",
    permissionDeniedBody2: "Ask the project coordinator for access.",
    currentRole: "current",
    notImplementedTitle: "Module not available yet",
    notImplementedTitleWith: "{label}: not available yet",
    notImplementedBody:
      "The module is enabled for this project. Its surface arrives in {phase}; there is no data and no action here yet, and no demonstration figures are shown in its place.",
    notImplementedLaterPhase: "a later phase",
    backToCommandCenter: "Back to the Command Centre",
    noProjectTitle: "Choose a project to continue",
    noProjectBody: "Mapping, field work and analysis always operate on a project.",
    goToPortfolio: "Go to the project portfolio",
    emptyTitle: "Nothing to show",
    errorTitle: "Something failed",
    errorBody: "No data was lost. Reference {reference}.",
    offline: "Offline",
    online: "Online",
  },
  field: {
    /*
     * Correcting a submitted response (ADR-038). One word is avoided throughout: nothing is
     * "edited" and nothing is "deleted". A submitted response is kept; what changes is which of
     * them the analysis currently means.
     */
    /*
     * Answered, and the reader may not see the value (TD-183, ADR-056). Neither "unanswered"
     * nor a blank value: the third thing, which the sheet had no way to say until now.
     */
    answer: {
      reserved: "Answered. The value is reserved and your role does not show it.",
    },
    requestCorrection: "Request correction",
    correctionRequested: "Correction requested",
    correctionReason: "What needs correcting?",
    correctionReasonHint:
      "It is shown to the technician who will make the revisit and stays in the response's history. Do not write the corrected value here: it is captured in the field.",
    correctionAssignee: "Who captures it",
    correctionAssigneeSame: "The same technician as the original response",
    correctionSubmit: "Request",
    correctionSubmitting: "Requesting…",
    correctionDone: "Correction requested. A revisit was created for the technician.",
    correctionCancel: "Cancel the request",
    correctionCancelled:
      "Request cancelled. The original response is still the one current for analysis.",
    correctionPendingNotice:
      "A correction has been requested and not yet captured. Until it is, the response below is still the one current for analysis.",
    lineageTitle: "Response history",
    lineageNote:
      "No response is ever modified. A correction is a new capture that replaces the previous one for current analysis; the previous one is kept whole, with its technician and its date.",
    lineageOriginal: "Original submission",
    lineageCorrection: "Correction {n}",
    lineageEffective: "Current for analysis",
    lineageSuperseded: "Superseded",
    lineageBy: "Captured by {name}",
    lineageRequestedBy: "Requested by {name}",
    lineageUnknownPerson: "No name on record",
    correctionsOpen: "{count} correction(s) pending",
    correctionsNone: "No corrections pending",
    currentOperation: "Current operation",
    previousOperation: "Previous operation",
    preparedOperation: "Operation being prepared",
    viewProvenance: "Show provenance",
    fromDate: " · from {date}",
    targetDate: " · target {date}",
    closedOperationNote:
      "A closed operation. It is kept whole — its assignments, visits and submitted forms are still here — and it counts neither towards progress nor towards the current operation's figures.",
    draftOperationNote:
      "Still being prepared: it has not been activated, so it is not downloaded as assigned work, and its figures are zero because nobody has been to the field with it.",
    sharedInstrumentNote:
      "Another open operation uses this same questionnaire. Confirm which of the two is the study's before activating.",
    captureChannel: "Capture channel",
    offlineCapture: "Offline capture",
    channelSupportsOffline: "The channel declares offline support.",
    channelOnlineOnly: "The web channel needs a connection to submit; there is no offline queue.",
    campaignProgress: "Campaign progress",
    submittedOf: "{submitted} / {total} submitted",
    assigned: "Assigned",
    pending: "Pending",
    inProgress: "In progress",
    completed: "Completed",
    submitted: "Submitted",
    noCampaignsTitle: "No field campaigns yet",
    noCampaignsBody:
      "A campaign connects a published questionnaire with field assignments. Until one exists there is no progress to show: this surface does not invent figures.",
    showPreviousOne: "Show the previous operation",
    showPreviousMany: "Show the {count} previous operations",
    closedOperationsNote:
      "Closed operations. They are kept whole — their assignments, visits and submitted forms are still here — and they count neither towards progress nor towards the current operation's figures.",
    workloadTitle: "Workload per technician",
    noAssignments: "No assignments have been handed out yet.",
    workloadCaption:
      "Assignments per technician. These are counts: this view shows no individual answers.",
    technician: "Technician",
    workloadFootnote:
      "Counts of work, not answers. Opening a particular form requires the permission to read individual answers, which not every role has.",
    myWorkTitle: "My work",
    myWorkEmpty: "You have no parcels assigned on this project.",
    myWorkEmptyNote:
      "You have no assignments in active campaigns. When the coordinator assigns you parcels, they will appear here.",
    /* ---- One parcel, one card, its sheets inside it (ADR-046) ---- */
    myWorkParcelsOne: "{count} parcel",
    myWorkParcelsOther: "{count} parcels",
    myWorkFichasOne: "{count} sheet",
    myWorkFichasOther: "{count} sheets",
    myWorkPendingParcelsOne: "{count} parcel to complete",
    myWorkPendingParcelsOther: "{count} parcels to complete",
    myWorkToSendOne: "{count} still to send",
    myWorkToSendOther: "{count} still to send",
    myWorkParcelWithoutCode: "Parcel without a code",
    myWorkFichaOfParcel: "Parcel {code}",
    viewSubmittedForm: "View the submitted form",
    continueForm: "Continue the form",
    continueVisit: "Continue the visit",
    formLine: "Form: {status}",
    parcel: "Parcel",
    openAssignment: "Open",
    locationOutcome: "Location",
    startVisit: "Start visit",
    surveyTitle: "Field form",
    visit: "Visit",
    visitLocationHint:
      "Starting the visit asks for your location. You can carry on without it: the form is not blocked.",
    startingVisit: "Starting…",
    visitCompleted: "Completed",
    visitInProgress: "In progress",
    submittedNote:
      "This form was submitted and is not edited. Correcting it means requesting a new capture, which is recorded with its reason and whoever asked for it (ADR-038).",
    saved: "Saved.",
    backToMyWork: "Back to my work",
    saveDraft: "Save draft",
    submitting: "Submitting…",
    submitForm: "Submit form",
    questionCount: "{count} questions",
    draftSaved: "Draft saved.",
    draftSavedWithRejected:
      "Draft saved, but {count} answer(s) were not stored because they cannot be read as the question asks: {codes}. What you typed is still on screen: correct it and save again.",
    sheetSent: "Sheet submitted.",
    sheetAlreadySent: "This sheet had already been submitted.",
    answerNotValid:
      "The answer to \u00ab{code}\u00bb is not in the format the question asks for. Correct it and try again.",
    /* ---- What is missing, question by question ---- */
    issue: {
      required: "This question has no answer yet.",
      required_blank: "Write an answer: what is there is only spaces.",
      required_choice: "Select at least one option.",
      expected_text: "This question expects text.",
      expected_number: "Write a number.",
      expected_integer: "Write a whole number, with no decimals (you wrote {value}).",
      expected_date: "\u201c{value}\u201d is not a real date. Pick the day in the calendar.",
      expected_option: "Choose one of the sheet's options.",
      unknown_option: "\u201c{option}\u201d is not an option of this questionnaire version.",
      duplicate_option: "\u201c{option}\u201d is selected twice.",
      exclusive_option: "Select \u201c{option}\u201d on its own or choose the other options.",
      pair_incomplete:
        "This question and \u201c{partner}\u201d are answered together: fill in the missing one.",
      too_long: "The answer is over the maximum of {max} characters (it has {length}).",
      below_min: "The lowest value for this question is {min}.",
      above_max: "The highest value for this question is {max}.",
      before_min_date: "The date cannot be earlier than {min}.",
      after_max_date: "The date cannot be later than {max}.",
      future_date: "The date cannot be later than today ({today}).",
      identifier_not_digits: "Write digits only, with no dots or dashes. Leading zeros are kept.",
      phone_not_digits: "Write the phone number in digits; spaces, + and dashes are allowed.",
      chainage_not_abscissa:
        "Write the chainage in its own notation, for example 2+840. Do not turn it into a bare number.",
      catalog_unknown_code: "That entry is not in the official catalogue.",
      catalog_parent_missing: "Choose {parent} first.",
      catalog_parent_mismatch: "This entry does not belong to {parent}. Choose it again.",
      unknown_question: "This question no longer exists in the current questionnaire version.",
      evaluation_answer_missing:
        "This sheet records nothing observed during the visit yet. Answer at least one question " +
        'of the assessment; "no" and a true zero are answers too.',
    },
    /* ---- The summary on submit ---- */
    review: {
      one: "1 field to check",
      many: "{count} fields to check",
      lead: "The sheet and every answer are kept. Tap each entry to go to the question.",
      goTo: "Go to the question",
      keepEditing: "Keep editing",
      saveDraftInstead: "Save draft",
      close: "Close",
      allClear: "Nothing left to check.",
      inSection: "in {section}",
      noSection: "no section",
      serverRejected:
        "The server did not accept the sheet. Answers and photographs are kept; fix what is listed and send it again.",
    },
    /* ---- Section navigation ---- */
    sketch: {
      hint: "Attach the parcel sketch: a photograph of the drawing, an image of the survey, or the plan as a PDF. There is no drawing editor: what is stored is the sketch that already exists.",
      none: "No sketch attached yet.",
      choose: "Choose an image or PDF",
      uploading: "Uploading…",
      saveFirst: "Save the draft before attaching the sketch: an attachment hangs from the sheet.",
      uploadFailed: "The file could not be uploaded. Try again.",
      storageUnavailable: "This deployment's store does not accept uploads from the browser.",
    },
    sections: {
      index: "Sections",
      indexHint: "Tap a section to go to it. Answers are kept as you move.",
      position: "Section {current} of {total}",
      previous: "Previous section",
      next: "Next section",
      all: "Show the whole sheet",
      withIssues: "{count} to check",
      answered: "{answered} of {total} answered",
      ungrouped: "No section",
    },
    /* ---- Geographic selects ---- */
    territory: {
      chooseFirst: "Choose {parent} first.",
      search: "Type to search\u2026",
      noMatches: "No matches.",
      cleared: "You changed {parent}, so {child} no longer belongs. Choose it again.",
      catalogSource: "Official catalogue {source} \u00b7 edition {edition}",
      missingCatalog:
        "The territorial catalogue is not downloaded on this phone. Go online and tap \u201cUpdate assigned work\u201d; what you wrote is kept.",
      notApplicable: "Does not apply given the previous answer; what you wrote is kept.",
    },
    /* ---- Survey assignment (block 3) ---- */
    instrument: {
      retireTitle: "Retire from the operation",
      retireLead:
        "Retiring a sheet says this study stops asking it. It keeps everything already answered — its versions, its responses, its findings and whatever the reports cite — and no new work is created against it: it is not offered when a parcel is assigned, it is gone from loose surveys, and the phone stops bringing it.",
      retireWarning:
        "Any campaign still open is closed in the same act. Pending assignments of those campaigns are withdrawn from each phone's work, and what was captured on the device is kept and marked.",
      retireReason: "Why it is being retired",
      retireReasonHint:
        "This goes on the record. Somebody opening this study in a year will read it to understand why a delivered sheet stops here.",
      retireAsk: "Retire \u00ab{name}\u00bb from the operation",
      retireConfirm: "Yes, retire it",
      retired: "\u00ab{name}\u00bb is out of the operation. Campaigns closed: {campaigns}.",
      restore: "Offer it again",
      restored:
        "\u00ab{name}\u00bb is available again. No campaign was reopened: that is a separate decision.",
      retiredBadge: "Retired from the operation",
    },
    campaign: {
      createTitle: "Open a campaign",
      createLead:
        "A campaign connects a published questionnaire with parcel assignments. It opens as a draft; activating it is a separate decision.",
      name: "Campaign name",
      namePlaceholder: "Parcel survey — first stage",
      version: "Published questionnaire",
      noVersions:
        "This project has no published questionnaire yet. One is written and published in Prepare project › Forms.",
      allInstrumentsTaken:
        "Every published version in this project already has a campaign of its own. To open another on the same version, close the one in the field first.",
      instrumentTaken: "{instrument} {version} — already has a campaign: {campaign}",
      successorNote:
        "{instrument} is in the field with «{campaign}». Opening a campaign on another version creates a draft beside it: it does not change the current campaign, it reassigns no parcels, and no phone downloads it until you close the current one and activate this.",
      successorSuffix: "(this sheet is in the field with another version)",
      closeTitle: "Close this campaign",
      closeLead:
        "Closing leaves the campaign as history: it keeps its assignments, visits, sheets, answers and photographs, and stops being the current operation.",
      closeConsequences:
        "On closing: phones stop downloading it and cannot send new captures against it; {assignments} assignments and {submitted} submitted sheets are kept and stay readable; the parcel becomes free to assign to somebody else in the next campaign; and sheets already answered keep for ever the questionnaire version they were asked with.",
      closeConfirm: "Yes, close the campaign",
      closeCancel: "Do not close it",
      closed: "Campaign closed. It stays as the history of the operation.",
      channel: "Capture channel",
      channelMobile: "EIA Field (phone)",
      channelWeb: "Web form",
      startsOn: "Planned start",
      targetOn: "Planned close",
      create: "Create campaign",
      created: "Campaign created as a draft.",
      alreadyOpen: "An identical draft already exists; that one is kept.",
      draftTitle: "Draft, not yet active",
      draftLead:
        "Assign at least one parcel and then activate it. Until then no phone downloads it.",
      assignmentCount: "{count} assignments",
      activate: "Activate campaign",
      activated: "Campaign activated.",
      activeTitle: "Active campaign",
      goToAssignments: "Go to parcel assignment",
    },
    assignments: {
      instrumentPicker: "Sheet being assigned",
      instrumentAssigned: "{count} parcels assigned",
      title: "Parcel assignment",
      lead: "Who surveys each parcel of the campaign. Decided here; there is no automatic split.",
      parcel: "Parcel",
      technician: "Technician",
      unassigned: "Unassigned",
      choose: "Choose a technician",
      assign: "Assign",
      reassign: "Change",
      workStarted: "Work captured",
      workStartedHelp:
        "There is already a visit or a response. Correcting what was captured is a revisit.",
      openCount: "{count} open",
      saved: "Assignment saved.",
      noCampaign: "This campaign does not exist or takes no new work.",
      /* ---- «Assign technician»: one parcel, one person, every sheet ---- */
      boardTitle: "Parcels and sheets",
      boardLead:
        "One card per parcel. Each parcel has one responsible person and the sheets the project surveys; they are assigned in one act.",
      assignTechnician: "Assign technician",
      road: "Road",
      abscissa: "Chainage",
      sector: "Sector",
      currentResponsible: "Current responsible person",
      noResponsible: "No responsible person yet",
      ownerReference: "Owner per cartography · to confirm",
      ownerReferenceMissing: "Cartography names no owner",
      fichasToEnable: "Sheets that will become available",
      willEnable: "{parcel} · {count} surveys will become available to the chosen person",
      willEnableMany:
        "{parcels} parcels · {count} surveys will become available to the chosen person",
      confirmAssignment: "Assign the surveys",
      assignWithoutActivating: "Prepare the hand-out without activating",
      assignWithoutActivatingHelp:
        "Hands the parcels out and leaves the campaigns as drafts. Activating is a separate step, and worth separating while the capture authorization is still missing: a refusal there undoes the hand-out too.",
      openMap: "See the parcel on the map",
      openFichas: "See the sheets",
      assignedOk: "{parcels} parcel(s) · {accesses} survey(s) made available to {person}.",
      assignedReused: "{reused} were already available and were left untouched.",
      activatedCampaigns: "{count} campaign(s) are now in the field.",
      awaitingActivation:
        "{count} campaigns remain drafts: until a coordinator activates them, no phone downloads anything.",
      heldTitle: "This parcel already has a responsible person",
      heldOtherResponsible:
        "{parcel} is {person}'s. Changing who is responsible is a separate decision; nothing was modified.",
      heldWorkCaptured:
        "{parcel} already carries work captured by {person}. It is not reassigned: captured work is corrected by a revisit.",
      heldUnknownPerson: "another member of the team",
      notReadyTitle: "A sheet still has to be prepared",
      notReadyNoPublishedVersion:
        "«{instrument}» has no published version. It is written and published in Prepare project › Forms.",
      notReadyAmbiguousVersion:
        "«{instrument}» has more than one published version and no current campaign. Open the campaign naming the version to survey with.",
      notReadyNoCampaign:
        "«{instrument}» has no current campaign, and opening one is a coordinator's decision.",
      notReadyCampaignVersionNotPublished:
        "The current campaign of «{instrument}» names a version that is not published.",
      notReadyAmbiguousCampaign:
        "«{instrument}» has two draft campaigns: which one is the operation is undecided.",
      noInstruments:
        "This project has no sheets yet. They are written and published in Prepare project › Forms.",
      /* ---- What this operation is: a rehearsal or real work (ADR-046) ---- */
      regimeTitle: "What this operation is has not been said",
      regimeUndeclared:
        "Enabling {sheets} means opening their campaign, and nobody has yet said whether this project is a rehearsal or the real survey. Choose and assign again: nothing was written.",
      regimeDisagrees:
        "This project's campaigns are already declared «{regime}». What is opened here has to be the same; nothing was written.",
      regimeQuestion: "What is this operation?",
      regimeHelp:
        "Asked once, because this assignment opens the project's first campaign. What you choose stays in the provenance of every visit, every response and every photograph that follows, and cannot be relabelled.",
      regimeChoose: "Choose",
      regimeOfProject: "This project is declared «{regime}».",
      /* ---- Changing who a parcel belongs to: all of it (ADR-046, TD-157) ---- */
      changeResponsible: "Change responsible person",
      changeResponsibleHelp:
        "Moves this parcel's live sheets to somebody else, all in one step. Work already captured does not move: that is corrected by a revisit.",
      responsibleMoved: "{parcel} is now {person}'s: {fichas} sheets moved.",
      responsibleUnchanged: "{parcel} was already {person}'s. Nothing was modified.",
      responsibleNothingAssigned:
        "{parcel} has nothing assigned yet. Assign the parcel rather than changing who is responsible.",
      responsibleWorkCaptured:
        "{parcel} already carries work captured by {person}. It does not move: captured work is corrected by a revisit.",
      /* ---- Dejar el predio sin responsable (TD-169) ---- */
      releaseResponsible: "Release the parcel",
      releaseResponsibleHelp:
        "Gives this parcel back to the available ones: its live sheets stop being anybody's and it can be assigned again from scratch. What has already been captured is not given back.",
      releaseConfirm: "Release {parcel}? It will count as available again.",
      responsibleReleased:
        "{parcel} is available again: {fichas} sheets held by {person} went back to the pool.",
      responsibleReleaseNothingAssigned:
        "{parcel} has nothing assigned, so there is nothing to give back.",
      responsibleReleaseWorkCaptured:
        "{parcel} already carries work captured by {person}. It is not given back: a response that is wrong is corrected by a revisit, not by withdrawing the assignment that holds it.",
    },
    /* ---- Own-capture authorization (ADR-043) ---- */
    captureAuthorization: {
      title: "Own-capture authorization",
      lead: "Coordination authorizes one named person to capture sheets in one operation, for a while. It changes their role and nobody else's permissions.",
      scopeNote:
        "An authorization reaches two things: starting the visit and submitting the sheet of their own assignments, and declaring the photograph of their own visit. It gives no access to other people's responses or photographs, none to other technicians' parcels, and it does not make them a candidate for ordinary parcel assignments.",
      assemblyNote:
        "Being charged with an assembly is a different thing, recorded on the invitation: authorizing the capture of a sheet authorizes nothing about a convocation, and the other way round.",
      grantTitle: "Authorize a person",
      person: "Person",
      choosePerson: "Choose a person",
      operationKind: "Kind of operation",
      operationKindCampaign: "Parcel operation",
      operationKindJornada: "Jornada with no campaign",
      operation: "Operation",
      chooseOperation: "Choose an operation",
      operationLabel: "The jornada's name",
      operationLabelPlaceholder: "Los Hachos assembly, 11 December",
      operationLabelHelp:
        "An interview captured before the cartography arrives belongs to no campaign: there is no parcel, no geometry and no assignment. The jornada is named in words, because there is no row to point at, and minting a campaign to hold the pointer would show an operation nobody opened.",
      instruments: "Authorized sheets",
      instrumentsHelp:
        'Named one by one. There is no "every sheet of this project": one published next month would not join on its own.',
      validFrom: "From",
      validUntil: "Until",
      reason: "Why is it authorized?",
      reasonHelp:
        "It stays in the record, attributed to whoever authorized it, and is never edited afterwards. A new authorization is another row; withdrawing one is a revocation.",
      grant: "Authorize",
      granting: "Authorizing…",
      granted: "Authorization recorded.",
      revoke: "Revoke",
      revokeReason: "Why is it revoked?",
      revoked: "Authorization revoked. It stops having effect immediately.",
      listTitle: "This project's authorizations",
      empty: "No authorizations in this project yet.",
      noPeople:
        "There is nobody to authorize: a field technician already captures by role, and nobody authorizes themselves.",
      noOperations:
        "There are no open parcel operations. An authorization may still name a jornada, which is the kind that needs no campaign.",
      window: "From {from} to {until}",
      grantedBy: "Authorized by {name}",
      unknownPerson: "No name on record",
      state: {
        active: "In force",
        scheduled: "Scheduled",
        expired: "Lapsed",
        revoked: "Revoked",
        suspended: "Suspended — the person's membership is not active",
      },
      pendingEffect:
        "A record and a check. Its effect on capture awaits confirmation of the scope and the window; until then this surface records the decision and lets it be checked, and widens nothing anybody can do today.",
      checkTitle: "Check",
      check: "Check this authorization",
      checkAllowed: "Authorized right now.",
      checkRefused: "Not authorized right now: {reason}",
      refusal: {
        none_granted: "there is no authorization for this person",
        not_this_person: "the authorization belongs to another person",
        not_this_operation:
          "the authorization belongs to another operation: a parcel operation's does not answer for a capture with no campaign, nor a jornada's for a campaign's",
        instrument_not_allowed: "the sheet is not on the authorized list",
        not_yet_valid: "the window has not opened yet",
        expired: "the window has closed",
        revoked: "it was revoked",
        membership_inactive: "the person's membership is not active",
      },
    },
    /* ---- Socializations (block 3, ADR-041) ---- */
    socializations: {
      title: "Socializations",
      lead: "Convocations, and the invitations delivered parcel by parcel.",
      newEvent: "New convocation",
      eventTitle: "Title",
      purpose: "Purpose",
      startsAt: "Date and time",
      timezone: "Time zone",
      location: "Place",
      create: "Create convocation",
      created: "Convocation created.",
      save: "Save",
      saved: "Saved.",
      frozen:
        "This convocation already has invitations: its date, its place and its title do not change. A different convocation is another convocation.",
      schedule: "Schedule",
      cancel: "Cancel convocation",
      cancelReason: "Why is it being called off?",
      cancelled: "Convocation cancelled.",
      complete: "Mark as held",
      noEvents: "There are no convocations in this project yet.",
      invitations: "Invitations",
      invitationsLead:
        "One invitation per parcel. However many visits it takes to deliver one, they are delivery attempts, not separate invitations.",
      generate: "Generate invitations",
      generated: "{created} new invitations; {skipped} already existed.",
      selectParcels: "Parcels to invite",
      suggested: "Suggested: {name}",
      noSuggestion: "No suggestion",
      surveyed: "Surveyed",
      alreadyInvited: "Already invited",
      recipient: "Recipient",
      recipientHelp: "Optional. A name from a list, if there is one.",
      counters: "Invitations",
      delivered: "Delivered",
      pending: "Pending",
      refused: "Refused",
      cancelledCount: "Cancelled",
      attempts: "Attempts",
      attemptsHelp:
        "Visits made. One invitation may take several delivery attempts: three visits to the same parcel are still one invitation.",
      attemptOutcome: "Outcome",
      attemptWhen: "When",
      attemptWho: "Who",
      attemptNote: "Note",
      evidence: "Evidence",
      evidenceYes: "With a photograph",
      evidenceNo: "No photograph",
      print: "Printable invitation",
      printTitle: "Invitation",
      printGreeting: "You are invited to the socialization meeting for the project",
      printWhen: "Date and time",
      printWhere: "Place",
      printParcel: "Parcel",
      printReference: "Invitation reference",
      printNoAccount: "This invitation creates no account and needs no registration.",
      filterAll: "All",
      filterByStatus: "Status",
      filterByTechnician: "Technician",
    },
    /* ---- Interviews awaiting a destination (migration 0066) ---- */
    /** *Surveys and answers* — open what was received, and download it (ADR-059). */
    responses: {
      title: "Surveys and answers",
      description:
        "What the server has received from the field: submitted surveys and already-synchronised drafts, each with the questionnaire version it was answered against.",
      empty: "No capture received",
      open: "View answers",
      emptyHint:
        "When a technician submits an instrument, or their phone synchronises a draft, it appears here.",
      refresh: "Refresh",
      view: "View answers",
      downloadXlsx: "Download Excel",
      downloadCsv: "Download CSV",
      downloadSet: "Download the filtered set",
      filters: "Filters",
      filterInstrument: "Instrument",
      filterSearch: "Parcel or folio",
      filterTechnician: "Technician",
      filterStatus: "State",
      filterFrom: "From (submission date, or start date for a draft)",
      filterTo: "To (submission date, or start date for a draft)",
      filterAll: "All",
      includeDrafts: "Include received drafts",
      apply: "Apply filters",
      clear: "Clear filters",
      draftNotice:
        "Received draft: the phone has synchronised it and the technician has not submitted it yet. It is not a finished survey.",
      readOnlyNotice:
        "Read-only view. Nothing is edited from here: correcting what was captured is requested as a revisit.",
      correctionOf: "Corrects an earlier survey",
      supersededBy: "Superseded by a later capture",
      attachments: "Attachments",
      noAttachments: "No attachments",
      answers: "Answers",
      resultCount: "{shown} of {total} survey(s)",
      truncated:
        "The {shown} most recent are shown. The download includes every survey matching the filter.",
      exportDenied:
        "Your role reads the answers and does not export them. Coordination or review does the download.",
    },
    looseCaptures: {
      title: "Interviews awaiting a destination",
      lead: "Interviews captured before their destination existed. Linking one says which road and, where it applies, which parcel it belongs to; it delivers nothing and it is no evidence that anybody visited a home.",
      pendingCount: "{count} not yet linked",
      allPlaced: "Every captured interview has a recorded destination.",
      none: "No interview has been captured without a parcel on this project yet.",
      noneNote:
        "This is where interviews appear when a technician captures them at an assembly or along the corridor, before the cartography arrives. Until there is one, this screen shows no figures.",
      folio: "Reference",
      instrument: "Sheet",
      capturedBy: "Captured by",
      occurredOn: "Day of the interview",
      receivedOn: "Received",
      place: "Place as described",
      community: "Community convened",
      suggestedRoad: "Road written down in the field",
      suggestedRoadNote:
        "What somebody wrote down in the field. Writing a road's name does not make a road exist: until it is linked, it is not a reference of this project.",
      answers: "Answers",
      answersNotIncluded: "Answers: not included in your role",
      fieldNote: "Field note",
      destination: "Destination",
      noDestination: "No destination yet",
      unknownPerson: "No name recorded",
      open: "Open",
      back: "Back to the interviews awaiting a destination",
      draftChip: "Draft",
      openNoAnswersChip: "No answers",
      draftPlaceableNotice:
        "This interview is still a draft. Recording its destination does not submit it, closes no visit and changes no answer: it only states which road or parcel it belongs to, so nobody has to capture it again when the cartography arrives.",
      withdraw: "Undo this destination",
      withdrawHint:
        "The link stays in the history with its author and its reason; the interview appears as awaiting Cartography again.",
      withdrawReason: "Why it is being undone",
      withdrawConfirm: "Confirm undoing it",
      withdrawing: "Undoing…",
      withdrawn: "Destination undone. The interview is unlinked again.",
      photosPendingNote:
        "{count} photograph(s) of this interview are not on the server yet. The answers are.",
      communityOnlyNotice:
        "This interview is linked to its community and its road. That is a complete destination: the sheet asks about a community, not about a parcel.",
      photographs: "Photographs of the interview",
      photographsNote:
        "Photographs taken at the interview and stored beside its folio. They are not evidence of a visit to a parcel: nobody visited a parcel here. They are not published to the client, not sent to any model provider, not added to the document corpus and not drawn on the map; opening one is a deliberate act and is recorded.",
      noPhotographs:
        "No photographs are recorded for this interview. They appear here once the technician uploads them from EIA Field.",
      photographsCount: "Photographs",
      photographKind: "Kind",
      photographCapturedAt: "Taken",
      photographSize: "Size",
      photographNote: "Technician's note",
      photographFile: "File",
      photographOpen: "Open",
      photographHasLocation: "With the technician's position",
      photographNoLocation: "No position",
      answersTitle: "The interview's answers",
      answersNote: "As they were submitted. Linking changes no answer.",
      noAnswers: "This interview was opened and has no saved answers yet.",
      answersWithheld:
        "Your role lets you decide which road or parcel this interview belongs to, not read what was answered in it. They are neither shown here nor counted above: the database does not return them to this role. If you need to read them, ask the project coordination or the social specialist.",
      historyTitle: "Link history",
      historyNote:
        "Every link keeps its author, its date and its reason. Correcting a destination is a new link that supersedes the previous one; the previous one is kept intact.",
      historyEmpty: "Nobody has recorded a destination for this interview yet.",
      historyLive: "Current destination",
      historySuperseded: "Superseded",
      historyReference: "Additional reference",
      historyCorrects: "Supersedes an earlier link",
      linkedBy: "Recorded by {name}",
      reasonGiven: "Reason: {reason}",
      linkTitle: "Record a destination",
      stepRoad: "Choose the road",
      stepPlace: "Choose a parcel or the community",
      stepReview: "Review",
      stepConfirm: "Confirm the link",
      stepPosition: "Step {current} of {total}",
      roadFromCartography: "Road from this project's cartography",
      roadFromField: "Written down in the field, with no cartography behind it",
      roadOther: "Write another road",
      roadLabel: "Road name",
      noRoads:
        "This project has no roads in its cartography yet. The road written down in the field can be recorded now and corrected when the cartography arrives.",
      chooseRoad: "Road",
      chooseParcel: "Parcel",
      toParcel: "Link to a parcel",
      toCommunity: "Leave it with the community and the road",
      toCommunityHelp:
        "For a community interview that is a complete destination, not a pending step.",
      noParcels:
        "This project has no parcels yet. The road and the community are recorded; the parcel, once one exists.",
      parcelChainage: "chainage {value}",
      noProximityNotice:
        "This screen proposes no destination by proximity. The location of an assembly is not the location of a parcel: a person chooses it and writes why.",
      primary: "This is the destination the study takes for this interview",
      additional: "This is one more reference, and does not supersede the current destination",
      reason: "Why this destination",
      reasonHint: "It stays in the history with your name. At least 4 characters.",
      reviewTitle: "What will be recorded",
      reviewNotDelivery:
        "Recording a destination delivers nothing, closes no visit and changes no answer.",
      confirm: "Confirm the link",
      confirming: "Recording…",
      linked: "Destination recorded.",
      correct: "Correct this destination",
      correctHint:
        "The previous link keeps its author and its reason; the new one states that it supersedes it.",
      cancel: "Cancel",
      notFound: "This interview is no longer available on this project.",
      readOnlyNote:
        "Your role may read these interviews; recording their destination is for the project coordination.",
      refusal: {
        another_technicians_capture:
          "Another person captured this interview. Its destination is recorded by whoever captured it or by the project coordination.",
        no_live_link_to_withdraw: "This interview has no current destination to undo.",
        not_the_live_link:
          "The current destination changed while you were reading. Open the history and try again on the link that is current now.",
        parcel_of_another_project: "That parcel does not belong to this project.",
        superseded_link_not_found:
          "The link that was going to be corrected is no longer in this interview's history.",
        superseded_link_already_superseded:
          "That link has already been corrected by another one. Open the history and correct the current destination.",
        another_primary_link_exists:
          "Somebody else recorded a destination for this interview while you were reading it. Open the history: changing it means correcting the current destination.",
      },
    },
    temporaryParcels: {
      title: "Temporary parcels to review",
      lead: "Parcels a technician found in the field that the delivered cartography does not contain. A placeholder is not a parcel of the study: it has no cadastral code, no geometry, and counts towards no coverage. Settling one means saying whether it matches a parcel that already exists, whether it has to arrive in the next cartographic delivery, or whether it does not apply.",
      pendingCount: "{count} unsettled",
      allSettled: "Every temporary parcel declared has a recorded decision.",
      none: "No temporary parcels have been declared in this project yet.",
      noneNote:
        "Parcels a technician declares from the site, when the cartography does not contain them, appear here. While there are none, this screen shows no figures.",
      folio: "Folio",
      folioNote:
        "EIA Studio's identifier for this placeholder. It is not, and never becomes, a cadastral code.",
      declaredBy: "Declared by",
      declaredOn: "Day of the declaration",
      receivedOn: "Received",
      place: "Place referred to",
      community: "Community",
      suggestedRoad: "Road noted in the field",
      neighbourReference: "Neighbouring reference",
      neighbourNote:
        "What the technician said in order to locate it. It is a hint for whoever reviews it; the product resolves it against no parcel.",
      fieldNote: "Field note",
      technicianPosition: "Technician's position",
      technicianPositionNote:
        "Where the person who declared it was standing, not where the household is. It is a reference: proximity does not decide which parcel a placeholder corresponds to — a person decides, and writes why.",
      noPosition: "No position recorded",
      positionOutcome: {
        not_attempted: "No position was attempted",
        captured: "Position obtained",
        denied: "The device did not allow location",
        unavailable: "There was no signal to obtain a position",
      },
      accuracy: "Declared accuracy: {value} m",
      linkedCaptures: "Associated interviews",
      linkedCapturesNote:
        "How many loose interviews have this placeholder as their current destination. Opening them is the interviews inbox, behind its own permission.",
      decisionTitle: "Settle this temporary parcel",
      decisionNote:
        "It is recorded with your name, its date and its justification, and cannot be edited. Changing your mind is a new decision that leaves the earlier one in plain view.",
      decisionHelp: {
        MATCHES_EXISTING_PARCEL:
          "The technician found a parcel that is in the cartography, under another name or without recognising it at the time.",
        AWAITS_NEW_CARTOGRAPHY:
          "The parcel exists and is missing from the cartography. Recording it here does **not** create the parcel: it enters when the delivery arrives, with its geometry and its origin.",
        DISMISSED:
          "A duplicate, a capture error, or a site that does not belong to the project. Nothing is deleted: the declaration and this decision remain.",
      },
      chooseParcel: "Parcel it corresponds to",
      noParcels:
        "This project has no parcels in its cartography yet, so none can be named. It can be recorded as having to arrive in the next delivery.",
      justification: "Why",
      justificationHint: "Recorded in the history with your name. At least 12 characters.",
      decide: "Record decision",
      deciding: "Recording…",
      decided: "Decision recorded.",
      decidedAndRelinked: "Decision recorded. {count} interview(s) now belong to the parcel.",
      historyTitle: "Decisions",
      historyEmpty: "Nobody has settled this temporary parcel yet.",
      decidedBy: "Settled by {name}",
      noParcelCreatedNotice:
        "Settling a placeholder creates no parcel, changes no cartography, and changes how many parcels the project has not at all. Cartography enters through a delivery, with its file, its fingerprint and the person responsible for it.",
      readOnlyNote:
        "Your role can read these temporary parcels; settling them belongs to Cartography or to the project's coordination.",
      unknownPerson: "No name recorded",
      refusal: {
        justification_too_short:
          "The justification is too short. This decision is the recorded reason why a household's parcel does or does not exist in the study.",
        parcel_not_in_this_project: "That parcel does not belong to this project.",
        parcel_required_for_match: "Saying it matches an existing parcel means naming which one.",
        parcel_named_without_match:
          "This decision names no parcel. A parcel is named only when saying the placeholder matches that parcel.",
      },
    },
  },
  quality: {
    title: "Consistency control",
    lastRun: "Last run: {when}",
    neverRun: "No check has been run yet",
    run: "Run the check",
    running: "Running…",
    runDone: "Check completed.",
    lead: "Consistency control flags disagreements between two sources in the corpus. It does not settle which of the two is right, and it declares nothing about conformity: that decision, with its justification, belongs to a specialist and is recorded permanently.",
    restrictedData: "the corpus consistency review",
    open: "Open",
    underReview: "Under review",
    highSeverity: "High severity",
    accepted: "Accepted",
    resolved: "Resolved",
    dismissed: "Dismissed",
    findings: "Findings",
    findingsCount: "{count} in total",
    noFindingsAfterRun:
      "The last check found no disagreement between the sources the current rule set compares.",
    neverRunOnProject: "No check has been run on this project yet.",
    findingsCaption: "Consistency findings, ordered by state and severity",
    findingCode: "Code",
    finding: "Finding",
    type: "Type",
    severity: "Severity",
    interdisciplinary: "Interdisciplinary review",
    rulesTitle: "Current rules",
    rulesNote: "What this check compares, whether or not it found anything",
    ruleVersion: "version {version}",
    decisionRecorded: "Decision recorded.",
    detectedAt: "Detected {when} · rule {rule}",
    interdisciplinaryNote:
      "This finding contrasts the criteria of more than one discipline and should not be settled from only one of them.",
    evidence: "Evidence",
    evidenceNote: "The two sources, as they are written. The system does not decide which governs.",
    transcribedFrom: "Transcribed from",
    passageNotMatched: " The exact passage could not be identified by a literal match.",
    reconstructedExtract:
      "An extract reconstructed from the corpus. No page number: the document is not in the system yet.",
    declaredOnProject: "A value declared on the project's record.",
    whyFlagged: "Why it was flagged",
    suggestedAction: "Suggested action.",
    decisionTitle: "Specialist decision",
    decisionNoteCanDecide: "Every decision requires a justification and is recorded permanently.",
    decisionNoteReadOnly: "Your role can consult findings; settling them belongs to a reviewer.",
    decision: "Decision",
    justification: "Justification",
    justificationPlaceholder: "What was contrasted, and on what criterion it is settled.",
    justificationHint: "At least 12 characters. It is kept permanently and under your name.",
    recording: "Recording…",
    recordDecision: "Record the decision",
    noTransitions: "This finding admits no further transition from its current state.",
    reviewerOnly: "Only a role with review permission can record a decision.",
    historyTitle: "History of decisions",
    historyEmptyNote: "Nobody has settled this finding yet",
    historyCount: "{count} decision(s)",
    historyEmptyBody:
      "Once somebody decides, the decision and its justification stay here. They are neither edited nor deleted: a change of mind is a new decision.",
    reviewer: "Reviewer",
    evidenceRole: {
      SOURCE_A: "Source A",
      SOURCE_B: "Source B",
      CONTEXT: "Context",
    },
    decisionOption: {
      START_REVIEW: "Take for review",
      ACCEPT: "Accept the finding",
      DISMISS: "Dismiss the finding",
      RESOLVE: "Mark as resolved",
      REQUEST_INTERDISCIPLINARY: "Request interdisciplinary review",
      REOPEN: "Reopen",
    },
    decisionHelp: {
      START_REVIEW: "It stays under your name while you review it.",
      ACCEPT:
        "The disagreement is real. Accepting it does not say which of the two sources governs.",
      DISMISS: "The sources are consistent, or the rule misread them.",
      RESOLVE: "Accepted and already corrected in the corpus.",
      REQUEST_INTERDISCIPLINARY: "It needs another discipline's judgement before it is settled.",
      REOPEN: "There is new information, or the earlier decision must be revisited.",
    },
    severityLabel: {
      high: "High",
      medium: "Medium",
      low: "Low",
    },
    state: {
      OPEN: "Open",
      UNDER_REVIEW: "Under review",
      ACCEPTED: "Accepted",
      DISMISSED: "Dismissed",
      RESOLVED: "Resolved",
    },
    findingType: {
      NUMERICAL_MISMATCH: "Numerical",
      GEOGRAPHICAL_MISMATCH: "Geographical",
      TEMPORAL_MISMATCH: "Temporal",
      DOCUMENT_COMPLETENESS: "Completeness",
      CROSS_DOCUMENT_INCONSISTENCY: "Across documents",
      MISSING_EVIDENCE: "Insufficient evidence",
    },
  },
  social: {
    sections: "Sections of the social analysis",
    noSubmittedResponses:
      "There are no submitted responses to tabulate yet. Social analysis reads only submitted responses: field drafts enter no figure on this surface.",
    codingDisabled:
      "Assisted coding is not active on this project. Deterministic tabulation does not depend on it and is still available on the previous tab.",
    tabTabulation: "Tabulation",
    tabOpenAnswers: "Open answers",
    codingTitle: "Coding of open answers",
    aiUnaffected:
      " Deterministic tabulation does not depend on a model and is still available above.",
    aiNotConfigured:
      "Assisted coding is not configured in this environment, so no runs can be created.",
    aiFakeRefused:
      "This environment is configured with the deterministic test classifier, which may not run here: its proposals would be indistinguishable from a real model's.",
    aiBlockedExternal:
      "The model provider is unavailable: external configuration is missing. It is not replaced by a simulated classifier.",
    denominator: {
      submitted: "of submitted answers",
      answered: "of those who answered the question",
      answered_multi: "of those who answered the question (multiple choice)",
    },
    denominatorHelp: {
      submitted: "Base: every submitted response of this version of the questionnaire.",
      answered:
        "Base: submitted responses that answered this question. The percentages add to 100%.",
      answered_multi:
        "Base: submitted responses that answered this question. Each person may choose several options, so the percentages can add to more than 100%.",
    },
    tabulationTitle: "Tabulation of the closed questions",
    noClosedQuestions: "This version of the questionnaire has no tabulable closed questions.",
    deterministic: "A deterministic calculation · no language model",
    tabulationLead:
      "{template} · version {version} · {submitted} submitted responses. Versions are not added together: a response is only interpreted against the questionnaire that was put to it.",
    answeredLine: "{answered} answered · {unanswered} did not · percentages {rule}",
    minimum: "Minimum",
    median: "Median",
    mean: "Mean",
    maximum: "Maximum",
    option: "Option",
    runCoding: "Run assisted coding",
    creatingRun: "Creating the run…",
    runCreated: "Run created.",
    openAnswers: "Open answers",
    proposalsReady: "Proposals ready",
    pendingReview: "Awaiting review",
    validated: "Validated",
    agreementLabel: "Agreement, model · specialist",
    agreementHelp:
      "The share of answers where the specialist kept exactly the proposed categories. The specialist reviewed while looking at the proposal, so this measures operational concordance, not how the model fares against an independent coding.",
    overrideLabel: "Corrected by the specialist",
    confidenceLabel: "Model confidence",
    confidenceHelp:
      "A heuristic value the model reports so review can be prioritised. It is not a calibrated probability, it does not say what share is right, and it does not replace a specialist's validation.",
    queueNote:
      "{count} answer(s) in the classification queue. The background process takes them one at a time; this screen shows them as soon as they finish.",
    failedNote:
      "{count} classification(s) did not produce a result. Deterministic tabulation is unaffected: it is still available above.",
    validatedThemes: "Validated themes",
    validatedBase:
      "Only what a specialist decided is counted. Base: {reviewed} validated answer(s); {unreviewed} unreviewed are left out and are not extrapolated. One answer can carry several themes, so the percentages may add to more than 100%.",
    noValidatedCodings: "No validated codings yet.",
    provisionalTitle: "The model's provisional distribution",
    provisionalChip: "Provisional · not validated",
    provisionalNote:
      "What the model proposed, before any human decision. It is shown apart and on its own base ({count} proposals) so it cannot be mistaken for the validated result.",
    noProposals: "No proposals.",
    schemeTitle: "Coding scheme",
    reconstructed: "Reconstructed",
    schemeVersion: "Version {version}.",
    schemeTechnical: "Technical detail of the scheme",
    schemeFingerprint:
      "Fingerprint of the definition: {hash}. Two codings made against the same fingerprint were made against the same scheme.",
    runsTitle: "Assisted codings",
    runsCount: "{count} run(s)",
    runsNote:
      "Every time the model was asked to propose categories, and what it returned. These are proposals: none enters a result without a specialist's decision.",
    runWhen: "When",
    runProposals: "Proposals",
    runScheme: "Scheme",
    runProposalsOf: "{succeeded} of {queued}",
    runFailed: " · {count} with no result",
    runsTechnical: "Technical detail of the runs",
    requestedModel: "Model requested",
    resolvedModel: "Model that answered",
    adapter: "Adapter",
    promptVersion: "Instruction (version · fingerprint)",
    runStatus: {
      QUEUED: "Queued",
      RUNNING: "Running",
      COMPLETED: "Completed",
      FAILED: "Failed",
      BLOCKED: "Blocked",
    },
    theme: "Theme",
    responses: "Answers",
    percentage: "Percentage",
    distribution: "Distribution",
    noOpenAnswers:
      "No open answers have been submitted on this version of the questionnaire. Assisted coding only reads submitted answers that carry text.",
    inView: "{count} in view",
    filterResponses: "Filter answers",
    filterAll: "All",
    filterPendingAi: "Awaiting the model",
    filterFailed: "Model failed",
    filterPendingReview: "Awaiting review",
    filterReviewed: "Reviewed",
    filterLowConfidence: "Low confidence",
    rowMeta: "{question} · version {version}",
    reviewFirst: " · review first",
    modelAskedForReview: "The model asked for a human look",
    proposalLabel: "The model's proposal · provisional, not validated",
    validatedLabel: "Coding validated by a specialist · {decision}",
    closeReview: "Close the review",
    reviewAndDecide: "Review and decide",
    statusValidated: "Validated",
    statusProposalReady: "Proposal ready",
    statusFailed: "Classification failed",
    statusProcessing: "Processing",
    statusQueued: "Queued",
    statusNoProposal: "No proposal",
    reviewRecorded: "Review recorded.",
    reviewScheme: "Scheme {version} · {note}",
    categoriesOfVersion: "Categories of this version",
    proposedMark: " · proposed by the model",
    acceptProposal: "Accept the proposal",
    saveCorrection: "Save the correction",
    atLeastOneCategory:
      "A review keeps at least one category. If none applies, choose the residual category.",
  },
  gis: {
    parcelCode: "Code",
    sector: "Sector",
    chainage: "Chainage",
    side: "Side",
    area: "Area",
    affectation: "Affectation",
    selection: "Selection",
    selectParcel: "Select {code}",
    tableCaption: "Parcels along the corridor. Select one to highlight it on the map.",
    noMatchTitle: "No parcel matches the filters",
    noMatchBody: "Adjust the code, the sector or the status to see corridor parcels again.",
    searchParcel: "Search for a parcel",
    noGeometryTitle: "This project has no geometry yet",
    noGeometryBody:
      "Load the road alignment and the parcels to activate the explorer. Until then no layers are shown: there is no cartography to draw.",
    searchPlaceholder: "Code, sector or chainage",
    parcelCount: "{total} parcels · {visible} in view",
    layerProvenance: "Layer provenance",
    influenceAreas: "The study's areas of influence",
    influenceNote:
      "A generalised outline for drawing; the stored geometry is the one the study delivered.",
    selectedParcel: "Selected parcel",
    noSector: "No sector",
    chainageAbbrev: "CH",
    sideLine: "{side} side",
    totalArea: "Total area",
    frontage: "Frontage on the road",
    estimatedAffectation: "Estimated affectation",
    openWorkspace: "Open the parcel workspace",
    viewProvenance: "Where the data came from",
    selectPrompt: "Select a parcel on the map or in the table to see its territorial record.",
    recentre: "Recentre on the project",
    parcelSelected: "Selected parcel: {code}",
    noParcelSelected: "No parcel selected",
    mapIsVisual:
      "The map is a visual representation of the parcel table. Every fact is available in the table, which can be navigated from the keyboard.",
    basemapLabel: "Map background",
    basemapNotConfigured: "Requires a reference map to be configured",
    basemapUnavailable:
      "The reference map is unavailable. The neutral background stays; the study's layers do not change.",
    basemapCredits: "Reference map",
    parcelStatusLegend: "Parcel status",
    north: "North",
    northNote: "The map does not rotate: north is always up. Zooming does not change that.",
    coordinates: "Coordinates",
    coordinatesCentre: "Centre of the view",
    coordinatesParcel: "A point inside parcel {code}",
    coordinatesGeographic: "Geographic",
    coordinatesProjected: "Projected",
    coordinatesNone: "This parcel has no active geometry, so there is no point to give.",
    crsShown: "Shown in",
    crsMeasured: "Measured in",
    crsUtm: "UTM zone {zone} {hemisphere}",
    crsGeographic: "geographic",
    crsUnknownName: "no description derivable from the code",
    crsNote:
      "The description is derived from the EPSG code, not read from a coordinate-system registry. What is stored is the code.",
    referencePointNote:
      "A point inside the parcel, computed so it can be found; not a surveyed vertex and not any household's position.",
    fieldProgressLegend: "Field progress",
    colourBy: "Colour parcels by",
    colourByCartographic: "Cartographic status",
    colourByField: "Field progress",
    colourByFieldDenied:
      "Your role may read the cartography but not the project's field work. Parcels are not coloured by progress: a map showing every parcel as \u00abnot assigned\u00bb would state something false, and nobody doubts a colour.",
    colourByFieldNoProject: "Without an active project there is no field progress to show.",
    layers: "Layers",
    layersNote: "What is drawn over the background. Hiding a layer changes no data.",
    layerAlignment: "Road centreline",
    layerParcels: "Parcels",
    layerInfluence: "Areas of influence",
    layerUnavailable: "This project does not have this layer.",
    tooltipHint:
      "Hovering a parcel shows its code. With a keyboard or on a touch screen the same information is in the table and in the panel on the right: selecting a row highlights the parcel on the map.",
    intake: {
      title: "Cartography intake",
      lead: "Cartography arrives in stages: first the road axis, which can already be activated and read on the map, and then the parcel polygons, incorporated into that same delivery. Previewing writes nothing.",
      stateNone: "This project has no cartography yet",
      stateNoneBody:
        "There is no axis and there are no parcels. The first delivery is the road axis.",
      statePending: "Parcels pending delivery",
      statePendingBody:
        "The road axis is loaded and active, and the parcel polygons have not arrived yet. The field team can locate itself along the corridor; there are no parcels to visit yet, and none is invented.",
      stateComplete: "Axis and parcels loaded",
      axis: "Road axis",
      axisLength: "Length",
      axisOrigin: "Chainage 0+000",
      axisTerminus: "Far end",
      axisBearing: "Grid bearing",
      axisVertices: "Vertices",
      axisPieces: "Pieces of the axis",
      parcelsLoaded: "Parcels with active geometry",
      condition: "Condition of the delivery",
      stage: "Stage",
      measuredAgainst: "Measured against",
      versionLabel: "Version",
      features: "Features",
      producedAt: "Received",
      active: "Active",
      superseded: "Superseded",
      history: "This project's deliveries",
      historyNote:
        "Nothing is deleted when a version is replaced: the previous one is still here and still readable.",
      historyEmpty: "No delivery yet.",
      formTitle: "Preview a delivery",
      stageField: "Stage of this delivery",
      sourceLabel: "Source label",
      sourceSha256: "SHA-256 of the package",
      receivedAt: "Date received",
      sourceSrid: "Source system (EPSG)",
      analysisSrid: "Analysis system (EPSG)",
      parcelCodeField: "Parcel code attribute",
      conditionField: "Condition",
      alignmentLabel: "Axis label",
      alignmentFile: "Axis file (GeoJSON)",
      parcelsFile: "Parcels file (GeoJSON)",
      incorporateInto: "Axis version these polygons are measured against",
      declaredOrigin: "Declared origin of the chainage (lon, lat)",
      activate: "Activate on import",
      identityConfirmed: "The person responsible states that the codes name the same parcels",
      identityConfirmedNote:
        "This box on its own does not lift the protection against substituting one package for another: that needs a reviewed mapping, and this product does not have one yet.",
      crsNote:
        "The figures in the file must already be EPSG:4326, longitude first. The source system is recorded as provenance and nothing is reprojected by it; the analysis system is the projected one metres are measured in.",
      locationUnverifiable:
        "The analysis system's code does not itself say where it applies, so the location was not checked. No coordinate system is guessed.",
      preview: "Preview",
      previewing: "Previewing…",
      apply: "Import what was previewed",
      applying: "Importing…",
      planTitle: "What this delivery would do",
      planApplicable: "The delivery can be imported",
      planNotApplicable: "The delivery cannot be imported",
      planNothingWritten: "Previewing wrote nothing.",
      problems: "Problems",
      noProblems: "No problems",
      refusal: "Refusal",
      noRefusal: "No refusal",
      readCounts: "Read: {alignments} axis feature(s), {parcels} parcel(s)",
      toCreate: "New parcels",
      toMatch: "Parcels recognised by their code",
      layersAbsent: "Layers this delivery does not carry",
      reuses: "This delivery is already loaded: importing it again does nothing.",
      fingerprint: "Plan fingerprint",
      appliedMessage: "Delivery imported.",
      noopMessage: "Already loaded: nothing was written.",
      fileTooLarge:
        "The file is too large for this screen. A delivery that size is loaded with the operator tool, which reads the file from disk.",
      fileUnreadable: "The file could not be read as GeoJSON.",
      importDenied:
        "Your role can read the cartography but not load it. Loading cartography is «geometry.import», held by the data manager, by cartography and by field & mapping coordination; a coordinator holds «parcels.write» and not this permission.",
      operatorScript:
        "Large deliveries are loaded with the operator tool; this screen is for reviewing a delivery and for the ones that fit in a request.",
      boundaryReview: "Cartographic review pending",
      boundaryReviewBody:
        "These parcels overlap each other in the delivery. The product does not clip, snap or decide which of the two is right: the boundary is reviewed by whoever surveyed it. The parcels concerned can be visited, surveyed and photographed as usual, and a definitive affectation is best not rested on them until the review closes.",
      boundaryReviewNone: "No pair of parcels overlaps.",
      boundaryReviewPairs: "Pairs pending review",
      boundaryReviewLargest: "Largest overlap",
      boundaryReviewTolerance:
        "Another {pairs} pairs share one boundary drawn twice, below {threshold} m². They are counted and not listed.",
      boundaryReviewMeasured: "Pairs measured",
      boundaryReviewParcels: "Parcels with a boundary under review",
      chainageCalculated:
        "The abscissa is calculated. Nobody has confirmed an official origin of the chainage, so 0+000 is the first vertex of the delivered line and every abscissa is measured along it. It is not a station surveyed in the field.",
      chainageDeclared:
        "The delivery declares the origin of the chainage and the product checked it against the first vertex of the delivered line. The abscissa is still calculated along the delivered axis.",
    },
  },
  parcel: {
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    centreParcel: "Centre on parcel",
    seeSurroundings: "See the surroundings",
    mapIsVisual:
      "Map of parcel {code} over reference cartography. It is a visual representation: the parcel's data is in the record, which is keyboard navigable.",
    mapShowsSegment:
      "The stretch of centreline that passes through these surroundings is drawn, not the whole road.",
    mapShowsNoSegment: "The project's centreline does not pass through this parcel's surroundings.",
    mapShowsNeighbours: "{count} neighbouring parcel(s) of the same layer are shown, outline only.",
    mapNeighboursPartial: "There are more neighbours than are drawn.",
    mapNoBasemapHere:
      "No reference background is available. The outline, the centreline and the neighbours are still drawn.",
    tabSummary: "Summary",
    tabAffectations: "Affectations",
    tabVisits: "Visits",
    tabInstruments: "Instruments",
    tabMedia: "Photographs",
    mediaDeniedTitle: "Photographs: no access to the field work",
    mediaDeniedBody:
      "Your role can read the parcel but not the photographs taken on its visits. A photograph of a parcel can hold a person, a house number or a number plate, which is why it sits behind the same permission as individual responses.",
    noMedia:
      "No photographs are recorded for this parcel. They appear here once a technician uploads them from EIA Field.",
    mediaTitle: "Field photographs",
    mediaCaption: "Photographs uploaded during visits to this parcel",
    mediaNever:
      "Field photographs are not published to the client, not sent to any model provider, not added to the document corpus and not drawn on the map. Downloading one is a deliberate act and is recorded.",
    mediaKindColumn: "Kind",
    mediaCapturedAt: "Captured",
    mediaSize: "Size",
    mediaNote: "Technician's note",
    mediaOpenColumn: "File",
    mediaOpen: "Open",
    mediaHasLocation: "With the technician's location",
    mediaNoLocation: "No location",
    /*
     * *View location*: one photograph at a time, and the reading is recorded. The list says
     * whether there is a point and never the point — it is a person's position at a moment.
     */
    mediaViewLocation: "View location",
    mediaLocationReading: "Reading…",
    mediaLocationCoordinates: "{lat}, {lon}",
    mediaLocationAccuracy: "accuracy ±{m} m",
    mediaLocationMeasuredAt: "position obtained {when}",
    mediaLocationCapturedAt: "photograph {when}",
    mediaLocationNone: "The device obtained no position for this photograph.",
    mediaLocationCaveat:
      "This is the position the technician's device computed, not a dwelling's, and it does not " +
      "certify the exact place or moment of the shot.",
    /* Absence means **unknown**, which is not the same as saying there was no position. */
    mediaLocationSimulated: "SIMULATED POSITION",
    mediaLocationSimulatedBody:
      "The platform reported that a mock provider produced this position. Every position an " +
      "emulator reports is one. It is not a measurement of the ground.",
    mediaLocationOutcomeCaptured: "the platform returned a position",
    mediaLocationOutcomeDenied: "the technician did not allow location",
    mediaLocationOutcomeTimedOut: "the bounded wait expired without an answer",
    mediaLocationOutcomeUnavailable: "the platform could not return a position",
    mediaLocationOutcomeNotAttempted: "location was not requested",
    mediaLocationOutcomeUnknown:
      "The build that took it did not report how the attempt ended. Unknown is not \u201creal\u201d.",
    mediaLocationSource: "provider: {source}",
    tabQuality: "Quality",
    sections: "Parcel sections",
    backToExplorer: "Back to the explorer",
    location: "Location",
    noGeometry:
      "This parcel has no active geometry. Its record exists, but it cannot be drawn on the map until the polygon is loaded.",
    layerLine: "Layer: {layer} · {version}",
    viewLayerProvenance: "Where the layer came from",
    territorialRecord: "Territorial record",
    chainageMethod: "Chainage method",
    viewParcelProvenance: "Where the parcel's data came from",
    noAffectations: "No affectations are recorded for this parcel in the layer's active version.",
    affectationsTitle: "Estimated affectations",
    affectationsCaption: "Estimated affectations of parcel {code}",
    category: "Category",
    affectedArea: "Affected area",
    shareOfParcel: "% of the parcel",
    provenanceColumn: "Provenance",
    affectationsNote:
      "Areas are computed over the active geometry; they are a cartographic estimate, not a field measurement and not a valuation.",
    visitsDeniedTitle: "Visits: no access to the field work",
    visitsDeniedBody:
      "Your role can consult the parcel but not the field work attached to it. Reaching the territorial record does not by itself grant access to the visits.",
    noVisits:
      "No visits are recorded for this parcel. When a technician starts a visit of an active campaign, it will appear here.",
    visitsTitle: "Field visits",
    visitsCaption:
      "Field visits recorded for this parcel. It shows the state of the work, not the individual answers.",
    visitStart: "Start",
    technician: "Technician",
    form: "Form",
    visitsNoteWithAccess: "Individual answers are consulted from the social analysis.",
    visitsNoteWithoutAccess:
      "The state of the field work is shown. Reading an individual answer requires a permission your role does not include.",
    pendingTitle: "{label}: no data yet",
    instrumentsNote:
      "The socioeconomic forms and other instruments will be listed here once the field inbox is implemented.",
    qualityNote:
      "Consistency-control findings about this parcel will be shown here once the module is implemented.",
  },
  intake: {
    title: "Project setup",
    lead: "What EIA Studio needs in order to operate this project. It says nothing about whether the study is complete or whether anything complies: that is a specialist's judgement, not a checklist's.",
    stageProject: "Project",
    stageTeam: "Team",
    stageGis: "Cartography",
    stageDocuments: "Documents",
    stageSurveys: "Questionnaires",
    stageTemplates: "Templates",
    stageReadiness: "Readiness",
    stageActivation: "Activation",
    save: "Save",
    saving: "Saving…",
    saved: "Changes saved.",
    readOnly: "Your role can read this project's preparation, not edit it.",
    projectName: "Short name",
    officialTitle: "Official title of the study",
    programmeReference: "Programme / reference",
    locationLabel: "Location",
    profile: "Profile",
    lifecycle: "State",
    offlineMode: "Offline capture",
    teamEmpty: "Nobody is assigned to this project yet.",
    teamNote:
      "Who is on the project and in what role. Adding somebody is the coordinator's action: if your role does not have it, this stage reads.",
    teamAdd: "Add to the project",
    teamAdded: "Person added to the project.",
    teamRoleChanged: "Role updated.",
    /** The control that corrects an assigned role, not the one that adds somebody. */
    teamChangeRole: "Change role",
    teamSelf: "Your own role is changed by somebody else with permission to manage the team.",
    teamAllAssigned: "Everyone in the organisation is already on this project.",
    teamRole: "Role",
    teamMember: "Person",
    gisNote: "The project's active layers, as the import left them.",
    gisDatasets: "{count} active layer version(s)",
    gisParcels: "{count} parcel(s) with geometry",
    gisEmpty:
      "No cartography has been imported yet. Importing uses the product's own import contract; this screen converts no formats.",
    documentsNote:
      "Uploaded is not the same as processed: an uploaded document exists in the corpus, and only once its processing finishes can its passages be cited.",
    documentsEmpty: "There are no documents in this project's corpus yet.",
    surveysNote:
      "A campaign resolves its answers against a published version, for ever. A draft is not something anyone may be sent to the field with.",
    surveysEmpty: "There are no questionnaires on this project yet.",
    surveyPublished: "Published",
    surveyDraft: "Draft",
    surveyRetired: "Retired from the operation",
    surveyRetiredNote:
      "A retired sheet keeps everything already answered: its versions, its responses and its " +
      "findings read exactly as before. The one thing that changes is that no new work is " +
      "created against it.",
    surveyLanguages: "Languages: {languages}",
    templatesNote:
      "What the project's profile brings with it: the instruments it declares and the consistency rule set that will run.",
    templatesInstruments: "Instruments declared by the profile",
    templatesRules: "Consistency rules",
    templatesPending:
      "What the profile brings are defaults, not content. The questionnaire is written in the Questionnaires stage; the .docx templates a deliverable is produced from are uploaded and activated under Reports.",
    readinessOperable: "EIA Studio can operate this project.",
    readinessBlocked: "Something is missing before this project can be operated.",
    readinessScopeNote:
      "This check says whether the product has what it needs. It does not say the study is complete, or that it complies with anything.",
    required: "Required",
    advisory: "Advisory",
    outcomeSatisfied: "Satisfied",
    outcomeBlocked: "Missing",
    outcomeNotApplicable: "Not applicable",
    activationNote:
      "Activating moves the project from planning to field work. It changes the project's state and nothing else: it activates no campaign, assigns no work and publishes nothing to the client.",
    activate: "Activate the project",
    activating: "Activating…",
    activated: "Project activated. Its state is now “in the field”.",
    activationBlocked: "It cannot be activated yet: required checks are unmet.",
    alreadyActive: "This project has already left planning.",
    /*
     * The personal capture authorization (ADR-057). The product **records**: nothing below says an
     * authorization is valid, sufficient or lawful, and no wording suggests it. What is claimed is
     * that somebody holding `security.manage` entered a reference.
     */
    captureTitle: "Authorization to collect personal data",
    captureNote:
      "Until an authorization is in force, this project only admits operational simulation: loose surveys, temporary parcels and campaign activation are marked as simulation. Recording an authorization does not grant one: it records a decision taken outside this system, with its reference, its date and who entered it.",
    captureNone: "No authorization in force. This project captures as operational simulation.",
    captureActive: "Authorization in force",
    captureReference: "Reference of the decision",
    captureReferenceHint:
      "What identifies the decision outside this system: minutes, a resolution or a contract, with its number and date. At least 12 characters. Stored exactly as written.",
    captureExpiry: "Expires on",
    captureExpiryHint: "Optional. Empty means “until it is withdrawn”.",
    captureNoExpiry: "No expiry declared",
    captureRecordedBy: "Recorded by",
    captureRecordedAt: "Recorded on",
    captureRecord: "Record the authorization",
    captureRecording: "Recording…",
    captureRecorded: "Authorization recorded.",
    captureRevoke: "Withdraw",
    captureRevoking: "Withdrawing…",
    captureRevoked: "Authorization withdrawn. The project captures as simulation again.",
    captureRevokeReason: "Why it is withdrawn",
    captureRevokeReasonHint:
      "It stays in the history under your name. At least 12 characters. Withdrawing deletes nothing: the previous authorization and its reference stay visible.",
    captureHistory: "History",
    captureWasRevoked: "Withdrawn",
    captureExpired: "Expired",
    captureNotYours:
      "Recording or withdrawing an authorization is not part of your role. You can see which one governs this project.",
    /*
     * Keys carry no dots: a lookup walks the dotted path, so `project.identity` would be
     * unreachable. The rule key is flattened at the call site, as capability keys are.
     */
    rule: {
      project_identity: "Project identity",
      project_coordinator: "A coordinator is assigned",
      project_cartography: "Cartography imported",
      project_questionnaire: "A questionnaire is published",
      project_capture_channel: "Capture channel configured",
      project_offline_channel: "Channel compatible with the offline policy",
      project_corpus: "Corpus documents",
      project_storage: "File storage",
    },
    ruleWhat: {
      project_identity:
        "The project states a short name, an official title and a location, which is how it is recognised on a deliverable.",
      project_coordinator:
        "At least one person in a coordinating role: whoever publishes to the client, approves deliverables and hands out field work.",
      project_cartography:
        "There is an active layer version with parcels that have geometry. Advisory: a study begins before its GIS package arrives.",
      project_questionnaire:
        "At least one published questionnaire version. Answers resolve against a published version, not against a draft.",
      project_capture_channel:
        "The project's campaign states where capture happens. Advisory: a project may be prepared before it has a campaign.",
      project_offline_channel:
        "If the project requires capture without a connection, its channel must support it. EIA Studio's web channel does not.",
      project_corpus:
        "There is at least one document in the corpus. Advisory: documents arrive over the life of a study.",
      project_storage:
        "This environment can store files. Advisory: it is deployment configuration rather than the project's, and field capture stores no files.",
    },
    ruleDetail: {
      missing: "Missing: {missing}",
      parcels: "{parcels} parcel(s) with geometry",
      datasets: "{datasets} active layer(s)",
      published: "{published} published version(s)",
      drafts: "{drafts} draft(s), none published",
      channel: "Channel: {channel}",
      offlineMode: "Policy: {offlineMode}",
      documents: "{documents} document(s)",
    },
    /* Why storage is unavailable, as words. The resolver's own `detail` names environment
       variables and belongs in a log, not on a consultant's screen (ADR-031 §5). */
    storageReason: {
      NOT_CONFIGURED: "Object storage is not configured in this environment.",
      MEMORY_REFUSED_IN_PERSISTENT_ENVIRONMENT:
        "This environment is configured for the in-memory store, which cannot run here: files would vanish with the process.",
      BLOCKED_EXTERNAL_CONFIG:
        "External storage configuration is missing, and nothing falls back to a temporary store.",
      UNKNOWN: "File storage is not available in this environment.",
    },
  },
  /*
   * Writing a questionnaire inside the product (ADR-037). The words say what the act is: a draft is
   * *written* and a version is *published*, and publishing does not come undone — which is why the
   * screen says so beforehand rather than afterwards.
   */
  /* ---- Loading the three delivered sheets (ADR-048) ---- */
  officialSurveys: {
    title: "Load the delivered official sheets",
    lead: "Reads the specification file of the delivered sheets and publishes one version of each. The file is not stored: what stays in the project is the questionnaire.",
    chooseFile: "Choose the specification file",
    preview: "Preview",
    apply: "Publish the sheets",
    applyWithNewVersion: "Publish as the next version",
    notJson: "That file is not the specification: it could not be read as JSON.",
    noFile: "Choose the specification file first.",
    cannotPublish:
      "You can preview, not publish. Publishing decides that households will be asked, and coordination authorises that.",
    runFingerprint: "Delivery fingerprint",
    runFingerprintHelp:
      "Names the three definitions this file builds. It is the same in any project: it says nothing about where they would be published or what is already published there.",
    approvalFingerprint: "Approval fingerprint",
    approvalFingerprintHelp:
      "Names the whole operation: this project, this file, the action on offer and what is already published here. If the file, the project, the action or the state changes between the preview and the click, the fingerprint changes and nothing is written.",
    questions: "{count} questions",
    declaredInSpec: "The delivery declares {count}",
    outcomeWouldCreate: "Would be created with its first published version",
    outcomeWouldAddVersion: "Would be published as the next version",
    applyCompleteOrder: "Declare the delivery order",
    orderCompleted: "delivery position {position} is now declared",
    outcomeAlreadyPublished:
      "Already published here, identical ({label}). Nothing would be written.",
    outcomeNeedsNewVersion:
      "A **different** version is already published. A published version is never modified: a correction is the next version, and it has to be asked for explicitly.",
    outcomeBlockedByDraft:
      "There is an open draft ({label}) that this load did not write. It is left alone: its content, its author and its provenance stay as they are.",
    blockedByDraft:
      "Publishing is not on offer: there is an open draft this load did not write. Resolve it — publish or discard it from this project's questionnaires — and preview again.",
    nothingToWrite:
      "There is nothing to write: the delivered sheets are already published here, identical.",
    applied: "Published as {label}",
    notApplied: "Nothing was written: {reason}",
    personalQuestions: "{count} questions carrying personal data",
    personalNotice:
      "Questions carrying personal data remain subject to the pending controls before any identifiable information about real people is collected.",
    approvalStale:
      "This operation is not the one that was approved: the project, the delivery, the action or what is already published here is not what the preview described. Nothing was written. Preview it again and approve what it shows.",
    runBlocked:
      "Nothing was written: this run cannot be completed as approved. Preview it again to see which instrument is in the way.",
    selectorTitle: "What the campaign selector offers",
    selectorFindings: "The selector needs looking at",
    selectorClean:
      "The selector offers exactly the delivered sheets, one published version each, and each asks what the delivery says.",
    findingNotDelivered:
      "The selector also offers \u201c{key}\u201d, which is not one of the three delivered sheets.",
    findingMissing: "\u201c{key}\u201d is missing from the selector.",
    findingNoPublished: "\u201c{key}\u201d has no published version.",
    findingSeveralPublished:
      "\u201c{key}\u201d has several published versions ({labels}): a campaign would have to choose.",
    findingDraftOpen: "\u201c{key}\u201d has a draft left open ({label}).",
    findingContentDiffers:
      "The published version of \u201c{key}\u201d ({label}) does not ask what this delivery says.",
    findingContentUnchecked:
      "This run did not read \u201c{key}\u201d, so nothing has compared the content of what it offers.",
  },
  /** *Surveys and answers*: the viewer over what the server received, and its downloads (ADR-059). */
  responsesExport: {
    title: "Field work answers",
    environment: "Environment",
    regime: "Data regime",
    instanceId: "Survey identifier",
    currency: "Currency",
    applicable: "Did the question apply?",
    attachmentSection: "Questionnaire section",
    attachmentOrigin: "File origin",
    fileName: "File name",
    project: "Project",
    tenant: "Organisation",
    exportedAt: "Downloaded at (UTC)",
    filters: "Filters applied",
    statesIncluded: "States included",
    responseCount: "{count} survey(s)",
    withDrafts: "Includes received drafts",
    withoutDrafts: "Submitted surveys only",
    personalIncluded: "Includes personal values",
    personalWithheld: "Personal values are withheld: your role does not export them",
    sheetResponses: "Surveys",
    sheetAnswers: "Answers",
    sheetAttachments: "Attachments",
    reference: "Folio or identifier",
    kind: "Origin",
    parcel: "Parcel",
    temporaryParcel: "Provisional parcel",
    instrument: "Instrument",
    version: "Version",
    technician: "Technician",
    status: "Survey state",
    startedAt: "Capture started (UTC)",
    submittedAt: "Submitted (UTC)",
    lastAnswerReceivedAt: "Last answer received (UTC)",
    answeredCount: "Answers received",
    corrects: "Corrects survey",
    supersededBy: "Superseded by",
    section: "Section",
    questionCode: "Question code",
    questionPrompt: "Question",
    answer: "Answer",
    answerStateColumn: "Answer state",
    optionCodes: "Option codes",
    sensitivity: "Classification",
    attachmentKind: "Attachment kind",
    capturedAt: "Captured at (UTC)",
    sizeBytes: "Size (bytes)",
    mimeType: "Format",
    note: "Note",
    link: "Path in the product",
    none: "No attachments",
    answerState: {
      ANSWERED: "Answered",
      ANSWERED_NOT_APPLICABLE: "Answered · no longer applies",
      RESERVED: "Answered · value withheld",
      UNANSWERED: "Not answered",
      NOT_APPLICABLE: "Does not apply",
    },
    responseKind: {
      ASSIGNED: "Assigned",
      LOOSE: "Loose",
    },
    currencyState: {
      CURRENT: "Current",
      SUPERSEDED: "Superseded by a correction",
    },
  },
  questionnaireExport: {
    title: "Fieldwork questions",
    index: "Index",
    project: "Project",
    tenant: "Organisation",
    exportedAt: "Downloaded on (UTC)",
    scopeNote:
      "Contains published questionnaire versions, without interview responses. If several versions exist, check their campaigns. Notes in this file do not change the application.",
    sheet: "Sheet",
    instrument: "Questionnaire",
    version: "Version",
    publishedAt: "Published on (UTC)",
    campaigns: "Campaigns",
    noCampaign: "No associated campaign",
    questionCount: "Questions",
    code: "Code",
    ordinal: "No.",
    section: "Section",
    prompt: "Question",
    type: "Answer type",
    options: "Options (code · label)",
    required: "Required",
    condition: "When it applies",
    constraints: "Validation rules",
    help: "Help",
    notes: "Review notes",
    always: "Always",
    noExtraRules: "No additional rules",
    appliesWhen: "Applies when {question} is {options}.",
    disabledOtherwise:
      "Disabled when a different answer is selected. If the preceding question is still unanswered, the field remains available.",
    minimum: "Minimum: {value}",
    maximum: "Maximum: {value}",
    maxLength: "Up to {value} characters",
    minDate: "On or after {value}",
    maxDate: "On or before {value}",
    maxDateToday: "The date cannot be later than today.",
    unit: "Unit: {value}",
    exclusiveOptions: "These options must be selected alone: {options}.",
    identifier: "Preserve digits and leading zeroes.",
    phone: "Use the accepted phone number format.",
    chainage: "Use chainage notation, for example 0+200.",
    country: "Choose from the country catalogue.",
    ec_province: "Choose from the province catalogue.",
    ec_canton: "Choose from the canton catalogue.",
    ec_parish: "Choose from the parish catalogue.",
    catalogParent: "The list depends on question {code}.",
  },
  authoring: {
    captureReviewTitle: "Capture adjustments",
    captureReviewHint:
      "Review the selection, chainage-side and conditional-question adjustments. They apply to this copy. Save the changes and publish the new version after reviewing it.",
    captureReviewApply: "Apply adjustments to this draft",
    captureReviewApplied: "Adjustments applied to this copy. Save the changes before publishing.",
    captureReviewCurrent: "This copy already includes the capture adjustments.",
    retirementTitle: "Third edition: retire V5 and V6",
    retirementHint:
      "Coordination retired rows 5 and 6 of the AFFECTED AREA. All six prompts are checked before anything is touched: if one does not match, none is retired. V1 to V4 and the other coordinate sections are kept.",
    retirementApply: "Retire V5 and V6",
    retirementApplied: "Retired from the draft. Check the numbering and publish when satisfied.",
    retirementCurrent: "This draft no longer has V5 or V6.",
    retirementRefused:
      "Nothing is retired: the draft does not match what was expected. Check the sections before going on.",
    retirementReason: {
      missing_question: "is not in the draft",
      duplicate_question: "appears more than once",
      unexpected_prompt: "the prompt is not the expected one",
      referenced_by_condition: "another question depends on it",
    },
    integersTitle: "People and ages, as whole numbers",
    integersHint:
      "Seven questions that count people or years accept decimals. Nobody has lived 2.5 years or counted half a person: while that stands, the phone opens a keypad with a decimal separator and the tabulation adds up a household and a half. This is a defect in how the sheet was imported, not in the delivered document. It changes the type of those seven and touches no prompt, code, order, option or answer already submitted.",
    integersApply: "Make the seven whole numbers",
    integersApplied: "The seven now ask for a whole number. Save the draft and publish it.",
    integersCurrent: "The seven already ask for a whole number.",
    integersRefused:
      "One of the seven is not the question expected in this copy of the sheet. Review it before changing the type: half a correction would leave the same section counting in two ways.",
    integersReason: {
      duplicate_question: "appears more than once",
      unexpected_prompt: "the prompt is not the expected one",
      unexpected_type: "does not ask for a decimal number today",
    },
    coordinatesTitle: "Coordinates: X and Y apart",
    coordinatesHint:
      "The delivered sheet prints one blank for the pair and does not say which comes first, so the import kept it as a single line. Coordination has now decided: X, then Y. This splits them into two numbers, keeps them as personal data about the household and keeps both optional, and invents no reference system, zone, datum or unit, because the source declares none. If one is typed, the sheet asks for the other on submission; a draft is left alone. It does not touch Altitude or any interview already sent.",
    coordinatesApply: "Split into Coordinate X and Coordinate Y",
    coordinatesApplied: "Coordinates is now two numbers, X then Y. Save the draft and publish it.",
    coordinatesCurrent: "Coordinates is already split into X and Y.",
    coordinatesRefused:
      "The coordinates question in this copy is not the expected one. Check it before splitting: half a split would leave one axis without the other.",
    coordinatesReason: {
      missing_question: "it is not in this copy of the sheet",
      duplicate_question: "it appears more than once",
      unexpected_prompt: "the wording is not the expected one",
      code_already_used: "that code is already used by another question",
      referenced_by_condition: "another question depends on it",
    },
    stayReasonTitle: "Reason for staying: housing and business together",
    stayReasonHint:
      "The sheet prints two boxes and does not say how many may be ticked; the import chose one. Along the corridor there are parcels where the family lives and runs a shop in the same house, and forcing a choice loses half the fact in the act of recording it. This allows both. It creates no \u201cBoth\u201d option \u2014 that would be a third code meaning what the two already mean together, and nobody would know how to count it \u2014 keeps both codes, and does not touch Years in the sector.",
    stayReasonApply: "Allow housing and business together",
    stayReasonApplied: "Reason for staying now takes one or both. Save the draft and publish it.",
    stayReasonCurrent: "Reason for staying already takes one or both.",
    stayReasonRefused:
      "The question in this copy is not the expected one. Check it before changing it.",
    stayReasonReason: {
      missing_question: "it is not in this copy of the sheet",
      duplicate_question: "it appears more than once",
      unexpected_prompt: "the wording is not the expected one",
      unexpected_type: "it is not a single-choice question today",
      unexpected_options: "its options are not Housing and Business",
    },
    participationTitle: "Participation \u00b7 Others: add Others and its detail",
    participationHint:
      "The row prints Father, Mother and Children, and the family earning the income does not always fit those three: the husband, a grandmother, a grandchild. Somebody who takes part without being any of the three has no box today, and what has no box is not counted. This adds Others as a fourth \u2014 combinable with the rest \u2014 and below it a field of its own to say which. The field is only required when Others is ticked; unticking stops it being asked and keeps what was typed. It does not reuse the \u201cOthers (specify)\u201d of another section or touch the other participation rows.",
    participationApply: "Add Others and its specification",
    participationApplied: "Others and its specification were added. Save the draft and publish it.",
    participationCurrent: "Others and its specification are already in this sheet.",
    participationRefused:
      "The participation row in this copy is not the expected one. Check it before adding the option.",
    participationReason: {
      missing_question: "it is not in this copy of the sheet",
      duplicate_question: "it appears more than once",
      unexpected_prompt: "the wording is not the expected one",
      unexpected_type: "it is not a multiple-choice question today",
      unexpected_options: "its options are not Father, Mother and Children",
      code_already_used: "that code is already used by another question",
    },
    captureReviewRefused:
      "This copy's questions or options do not match the reviewed form. Review the questionnaire before applying the adjustments.",
    saveBeforePublish: "Save the draft changes before publishing this version.",
    title: "This project's questionnaires",
    downloadExcel: "Download questions in Excel",
    downloadExcelHint:
      "Includes published questions, options, rules and versions. You can add review notes in the file. It contains no interview responses.",
    downloadExcelEmpty: "The Excel file will be available once a questionnaire is published.",
    lead: "This is where the instrument people are sent to the field with is written. A published version never changes again: the answers already given keep the questionnaire they were asked, and correcting one means publishing a new version.",
    readOnly: "Your role can read this project's questionnaires, not write them.",
    cannotPublish:
      "Your role can write the questionnaire. Deciding that households will be asked it is the project coordinator's.",
    newQuestionnaire: "New questionnaire",
    keyLabel: "Key",
    keyHint: "Lower case and underscores, e.g. socioeconomic_sheet. It is never shown on screen.",
    nameLabel: "Questionnaire name",
    descriptionLabel: "What it is for",
    create: "Create questionnaire",
    created: "Questionnaire created, with its first draft.",
    versions: "Versions",
    questionsCount: "{count} question(s)",
    usedByCampaign: "A campaign uses it",
    newVersion: "New version",
    newVersionFrom: "New version from {version}",
    rename: "Correct the title",
    renameTitle: "Operational title",
    renameHint:
      "The name this product calls the sheet by, on the web and on the phone. It is not part of the definition: correcting it touches no question, no option, no denominator and no answer already submitted. It is brought up to date on the open campaigns that hand it out too; a closed campaign keeps the name it closed with.",
    renameSave: "Save the title",
    renamed: "Title brought up to date",
    renameSame: "The title was already that",
    draftOpened: "Draft {version} opened.",
    draftAlready: "This questionnaire already has an open draft.",
    edit: "Edit",
    preview: "See how it reads",
    editing: "Draft {version}",
    viewing: "Published {version}",
    publish: "Publish this version",
    publishing: "Publishing…",
    published: "Version {version} published. It can no longer be changed.",
    publishWarning:
      "Publishing fixes this definition. Check the prompts and the options before you continue.",
    addQuestion: "Add question",
    removeQuestion: "Remove",
    moveUp: "Up",
    moveDown: "Down",
    noQuestions: "This draft has no questions yet.",
    questionCode: "Code",
    questionCodeHint: "Stable: it is what an answer points at and what tabulation groups by.",
    questionPrompt: "Prompt",
    questionHelp: "Help",
    questionType: "Type",
    questionRequired: "Required",
    questionSensitivity: "Data classification",
    questionSection: "Heading",
    sectionHint:
      "It only groups questions on screen. It changes no code, no option and no denominator.",
    options: "Options",
    addOption: "Add option",
    optionCode: "Code",
    optionLabel: "Label",
    removeOption: "Remove option",
    languageTab: "Language",
    canonicalLanguage: "Spanish (the definition)",
    secondLanguage: "English",
    secondLanguageNote:
      "A language is complete or it is absent: if this version declares English, every prompt, every heading and every option label must be written in English before it can be published.",
    previewIn: "Read in",
    previewEmpty: "There is nothing to read yet.",
    noSection: "No heading",
    noDraft: "This questionnaire has no open draft.",
    immutableNote:
      "Published: this definition no longer changes. To correct it, open a new version from it.",
  },

  pgas: {
    title: "Environmental and Social Management Plan",
    notImported:
      "This project has no management-plan chapter loaded yet. Once one is loaded, its plans, programmes and measures appear here in the words the consultancy wrote them.",
    countNote: "{plans} plans · {measures} measures",
    intro:
      "This is the plan the study proposes, read from the chapter the consultancy delivered. EIA Studio does not record its execution or its fulfilment here: it shows what measures it contains, what each one states and what it leaves blank.",
    sourceLine: "Source: {file} · {measures} measures across {plans} plans · ",
    viewProvenance: "Where this came from",
    onePlanWithoutCode: "One plan in the chapter carries no code: ",
    plansWithoutCode: "{count} plans in the chapter carry no code: ",
    headingVariants:
      "The chapter names {count} column(s) in more than one way: {variants}. They are kept exactly as they appear in the document.",
    planNote: "{programmes} programme(s) · {measures} measure(s)",
    complete:
      "All {count} measures state an indicator, a means of verification, a responsible party, a frequency and a deadline.",
    gap: "{count} of {total} measures state no {field}",
    noProgramme: "Measures with no declared programme",
    aspect: "Environmental aspect",
    impact: "Identified impact",
    indicator: "Indicator",
    verification: "Means of verification",
    responsible: "Responsible",
    frequency: "Frequency",
    deadline: "Deadline",
    documentNumber: "Number in the document:",
    studioCode: "EIA Studio code: {code}",
    columnsSummary: "How this plan names its columns",
    columnsBody:
      "The labels above are normalised so the plan can be read. The chapter, in this plan, writes: {columns}. It is kept exactly as delivered in the stored data.",
    footnote:
      "The document number reproduces the chapter's own numbering, repetitions included. The EIA Studio code is minted by this product so a measure can be referenced at all; it is not a reference of the consultancy's.",
    field: {
      indicator: "indicator",
      verification: "means of verification",
      responsible: "responsible party",
      frequency: "frequency",
      deadline: "deadline",
    },
  },
  portfolio: {
    newProject: "New project",
    newProjectLead:
      "Creating the project is the first half; the second is preparing it in “Prepare project”, which is where its information is loaded.",
    newProjectName: "Project name",
    newProjectSlug: "Identifier in the URL",
    newProjectSlugHelp:
      "Lower case, digits and hyphens. It appears in the project's address and does not change afterwards.",
    newProjectProfile: "Profile",
    newProjectProfileHelp: "Decides which modules the project has. Copied when it is created.",
    newProjectSubmit: "Create project",
    newProjectCreating: "Creating…",
    newProjectCreated: "Project {name} created.",
    newProjectUnknownProfile: "That profile does not exist in this build.",
    title: "Project portfolio",
    projectsActive: "{count} active projects",
    projectActive: "{count} active project",
    profileLine: "profile {profile}",
    metricsRestrictedTitle: "Project administration only",
    metricsRestrictedBody:
      "Your {role} role administers this organisation but does not include access to the projects' operating data. You need an assignment on the project to see its figures.",
    emptyTitle: "No projects in this organisation yet",
    emptyBody: "Create one from a profile template, or import geometry, parcels and surveys.",
    moreEmptyTitle: "No further projects in this organisation yet",
    moreEmptyBody:
      "Create one from a profile template, or import existing geometry, parcels and surveys.",
    openCommandCenter: "Open the Command Centre",
    attentionTitle: "Attention required",
    activityTitle: "Recent activity",
    activityCaption: "The organisation's recent activity",
    modulesTitle: "Active modules",
    modulesBody:
      "What this organisation has contracted and switched on. A module that is off does not appear in the menu, and typing its address does not open it either.",
  },
  commandCenter: {
    targetDate: "Target date",
    projection: "Projection",
    projectRole: "Role on the project",
    implicitAccess: "{role} · implicit access",
    lastUpdated: "Last updated",
    scenarioCutoff: "Scenario cut-off date",
    scenarioBadge: "Demo scenario · cut-off date: {date}",
    delayChip: "Projected delay {days}",
    profileLine: "profile {profile}",
    noMetricsTitle: "No figures yet",
    noMetricsBody: "Once the team records progress, execution control will appear here.",
    executionControl: "Execution control",
    executionNote:
      "Universe, surveys and consultation are real figures from the study; the rest are demonstration operating figures, fixed to the scenario's cut-off date.",
    forecastTitle: "Operational projection",
    forecastNote: "arithmetic over the observed rate · no predictive model",
    forecastStatementLate:
      "At the rate of the last {days} days, the survey would close {delay} after the target date.",
    forecastStatementEarly:
      "At the rate of the last {days} days, the survey would close {delay} before the target date.",
    forecastStatementOnTime:
      "At the rate of the last {days} days, the survey would close on the target date itself.",
    currentRate: "Current rate",
    requiredRate: "Required rate",
    perDay: "parcels/day",
    activeTechnicians: "Active technicians",
    ofAssigned: "of {count} assigned",
    pending: "Pending",
    parcelsUnit: "parcels",
    completionsPerDay: "Surveys per day · last {days} days",
    completionsPerDayLabel: "Surveys per day, last {days} days",
    assumptions: "Assumptions:",
    algorithmVersion: "Calculation version:",
    attentionTitle: "Needs attention today",
    attentionCount: "{count} items",
    attentionEmpty:
      "Nothing needs attention today. This does not replace technical review of the corpus.",
    activityTitle: "Recent activity",
    activityCaption: "The project's recent activity",
    activityTime: "Time",
    activityActor: "Actor",
    activityAction: "Action",
    activityObject: "Object",
    consultationTitle: "Meaningful consultation",
    consultationComplete: "COMPLETE",
    territoryTitle: "Territorial summary",
    openGis: "Open cartography",
    parcelsInCorridor: "parcels along the corridor",
    alignmentLength: " · {km} km of alignment",
    mappedArea: "Mapped area",
    affectedArea: "Estimated affectation",
    withoutGeometry:
      "{without} of {total} parcels still have no geometry; the areas above cover only those that do.",
    fieldCampaignTitle: "Field campaign under way",
    openField: "Open field work",
    formsSubmitted: "forms submitted · {campaign}",
    assignments: "Assignments",
    completed: "Completed",
    fieldCampaignNote:
      "A demonstration operation under way. It is not part of the concluded study's socioeconomic surveys, which are a historical aggregate from the corpus.",
    scopeTitle: "Scope of this phase",
    scopeBody:
      "The project's instruments and the quality findings arrive with the field and quality-control modules. No invented figures are shown in their place.",
  },
  actions: {
    noSurfaceAccess: "You do not have access to this surface.",
    campaignNotActivatableClosed:
      "This campaign is closed. A closed campaign is not reopened: to keep collecting, open a new one.",
    campaignNotActivatableVersionNotPublished:
      "This campaign's questionnaire is not published yet. Answers are only captured against a published version, because a draft can still change under the answers already given.",
    campaignNotActivatableNoAssignments:
      "This campaign has no parcels assigned, so nobody has been asked to do anything. Assign at least one parcel and activate it again.",
    campaignNotActivatableSameInstrument:
      "This project already has a current campaign for this same sheet. Close it before activating another, so the campaign that ran keeps its own record. Campaigns for the other sheets are unaffected.",
    noAssignmentAccess: "You do not have access to this assignment.",
    noVisitAccess: "You do not have access to this visit.",
    checkPayload: "Check the data you sent.",
    checkForm: "Check the form's fields.",
    checkQuestion: "Check the question you sent.",
    qualityRun: "Check completed: {parts}.",
    qualityCreated: "{count} new finding(s)",
    qualityUpdated: "{count} updated",
    qualityReopened: "{count} reopened",
    qualitySkipped: "{count} rule(s) without enough data",
    qualityDecided: "Decision recorded: {from} → {to}.",
    portalPublishDenied: "Your role can review the publication, but not publish it.",
    portalPublishedUnchanged:
      "Update {version} published. It says exactly what the previous one said: the publishable data have not changed.",
    portalPublished: "Update {version} published. It is what the client sees from now on.",
    socialRunCreated: "Run created: {queued} answers queued{skipped}.",
    socialRunSkipped: ", {count} skipped",
    socialAccepted: "Proposal accepted and recorded as a validated coding.",
    socialCorrected: "Coding corrected: {added} added, {removed} removed.",
    reportNoResponses:
      "There are no submitted responses to report on. The chapter is built from submitted forms; field drafts enter no figure.",
    reportUnchanged:
      "Version {version} generated. The data have not changed since the previous version: the content is identical.",
    reportGenerated: "Version {version} generated from the current validated data.",
  },
  provenance: {
    drawerTitle: "WHERE THIS CAME FROM",
    regime: "Regime",
    origin: "Origin",
    transformations: "Transformations",
    granularity: "Granularity",
    validation: "Human validation",
    method: "Method",
    source: "Source",
    capturedAt: "Captured",
    recordedAt: "Recorded",
    openDrawer: "Show origin",
    notFoundTitle: "Record unavailable",
    notFoundBody:
      "There is no provenance record with that identifier in this project, or you do not have access to it.",
    notApplicable: "Not applicable",
    sourceDataset: "Source / dataset",
    capturedOrImported: "Captured / imported",
    recordedIn: "Recorded in EIA Studio",
    derivedFrom: "Calculated from",
  },
  documents: {
    title: "Documents",
    lead: "The project's file, and the passages behind every citation.",
    code: "Code",
    documentTitle: "Title",
    kind: "Kind",
    currentVersion: "Current version",
    passages: "Passages",
    assistant: "Document assistant",
    askPlaceholder: "Ask about the project's file",
    ask: "Ask",
    searchStrategy: "Lexical search over the file's text",
    noDocuments: "There are no documents in this project yet.",
    upload: "Upload document",
    uploading: "Uploading…",
    processing: "Processing",
    ready: "Ready",
    requiresOcr: "Requires OCR",
    failed: "Processing failed",
    uploadedNotProcessed: "Uploaded · not indexed yet",
    uploadTitle: "Upload a document",
    uploadNote: "PDF (up to {pdf}) or DOCX (up to {docx})",
    uploadLead:
      "The file is stored as delivered and becomes a version of the document. Uploaded is not processed: the text is extracted afterwards, and until then the version has no passages to cite.",
    uploadTarget: "Which document does this belong to?",
    uploadTargetNew: "It is a new document",
    uploadTargetExisting: "It is a new version of an existing document",
    uploadExistingLabel: "Document",
    uploadCode: "Code",
    uploadCodeHelp: "An identifier of this project, for example DOC-014.",
    uploadTitleField: "Title",
    uploadKind: "Kind",
    uploadFile: "File",
    uploadPrivacy: "Personal data",
    uploadPrivacyHelp:
      "Declared by whoever uploads the file; the system does not infer it. Only a document declared to hold no personal data may leave for a model provider.",
    uploadSourceDate: "Document date",
    uploadSourceDateHelp: "The date the document itself bears, if it is known.",
    uploadSourceNote: "Provenance",
    uploadSourceNoteHelp: "Where this file came from and who delivered it.",
    uploadSubmit: "Upload",
    uploadStored: "Stored as version {version}. It is waiting to be processed.",
    uploadSameContent:
      "This file is already version {version} of this document. No new version was created.",
    uploadTransferFailed:
      "The file did not reach storage. No version was recorded; you can try again.",
    uploadNeedsFile: "Choose a file.",
    storageUnavailable:
      "Files cannot be uploaded in this environment: object storage is not configured. The rest of the file room works as usual.",
    storageUnavailableWho:
      "This is environment configuration rather than a permission: whoever administers the deployment enables it.",
    privacy: "Personal data",
    state: "State",
    fileSize: "Size",
    originalFilename: "File",
    notProcessedYet:
      "This version was uploaded but has not been processed yet, so it has no passages to cite.",
    requiresOcrNote:
      "This PDF carries no text: its pages are images. The product does not invent what they say. The file stays available to download and read by hand.",
    processingFailedNote: "Processing could not complete. The uploaded file is untouched.",
    requeue: "Process again",
    requeueing: "Queuing…",
    requeued: "Queued for processing. The worker will pick it up when it can.",
    alreadyQueued: "It was already queued.",
    queuedNote: "Queued for processing; it has no passages to cite yet.",
    processingNote: "Being processed right now.",
    download: "Download original",
    downloadNote:
      "Opens a temporary link signed by the storage provider. It expires in minutes, and the download is recorded.",
    noOriginal:
      "This version has no file: its text was transcribed by hand from the file room, and the original PDF never entered the system.",
    projectDocuments: "Project documents",
    documentsNote: "{documents} document(s) · {passages} passages",
    emptyBody:
      "This project has no documents loaded yet. The assistant answers only from them, so it has nothing to consult.",
    tableCaption: "Documents of the corpus, by code",
    document: "Document",
    pages: "Pages",
    ofVersions: " of {count}",
    detailNote: "{kind} · {pages} page(s) · {passages} passages",
    supersededNote:
      "This is an earlier version of the document. It is kept because the citations made against it still point at these words; the current version may say something else.",
    chunkingNote:
      "A passage is the unit a citation names; passages do not change while this version exists.",
    chunkingStrategy: "Segmentation",
    passagesNote: "In the order they appear in the document",
    passage: "Passage {number}",
    passagePage: " · p. {page}",
    passagePages: " · pp. {from}–{to}",
    passageSection: " · {section}",
    assistantTitle: "Ask the corpus",
    assistantNote: "It answers only with passages from the project's documents",
    assistantLead:
      "The assistant does not answer from memory: it searches this project's documents and quotes the exact passage, with its document, its version and its page. When it finds no evidence, it says so.",
    questionLabel: "Ask the corpus",
    questionPlaceholder: "How many affected parcels does the corpus state?",
    searching: "Searching…",
    consult: "Ask",
    citationPassage: " · passage {number}",
    retrievalStrategy: {
      "full-text": "Lexical search",
    },
    retrievalStrategyHelp: {
      "full-text":
        "Passages are selected by the words they contain, not by their meaning. A question phrased in other words than the document uses may find nothing, even when the document says it.",
    },
    review: {
      title: "Assisted review",
      lead: "A model reads passages of the file and proposes what a specialist might want to check. It detects nothing: it proposes, and a person decides.",
      distinction:
        "This is not the Consistency check. There a deterministic rule compares two values and the result can be redone by hand. Here a model suggests, and no suggestion reaches a report until a specialist accepts it.",
      lensLabel: "Review focus",
      lensHelp:
        "Each focus looks for one kind of contrast and stays within it. There is no general review of the study.",
      run: "Start review",
      running: "Starting…",
      runsTitle: "Reviews carried out",
      runsCaption: "Assisted reviews of this project, most recent first",
      runStarted:
        "Review queued over {sources} document(s). Candidates will appear here when it finishes.",
      runStatus: "Status",
      runLens: "Focus",
      runSources: "Documents",
      runPassages: "Passages",
      runCandidates: "Candidates",
      runRefused: "Refused by the system",
      runRefusedHelp:
        "Candidates the model returned that were not stored: they cited a passage they were never given, or used language this product does not admit. They are counted rather than hidden.",
      runModel: "Model",
      runWhen: "Date",
      noRuns: "No assisted review has been run on this project yet.",
      status: {
        QUEUED: "Queued",
        PROCESSING: "Processing",
        COMPLETED: "Finished",
        FAILED: "Failed",
      },
      emptyReason: {
        NO_PASSAGES:
          "The search found no passages for this focus, so no model was consulted. There is nothing to propose.",
        NO_CANDIDATES: "The model proposed nothing for this focus.",
      },
      candidatesTitle: "AI-generated candidates",
      candidatesLead:
        "Each one is a suggestion with the passages it rests on. None of them states that anything is wrong.",
      noCandidates: "No candidates yet.",
      candidate: "AI-generated candidate",
      observation: "What was observed",
      suggestedCheck: "What could be verified",
      evidence: "Cited passages",
      support: {
        TWO_SIDED: "Two opposing sources",
        SINGLE_SOURCE: "A single source",
      },
      supportHelp: {
        TWO_SIDED:
          "The candidate points at two passages that do not match. It can be accepted as an observation for the file.",
        SINGLE_SOURCE:
          "The candidate rests on one passage, so it does not show a discrepancy between two sources. It can be dismissed, but not accepted.",
      },
      role: {
        SOURCE_A: "Source A",
        SOURCE_B: "Source B",
        CONTEXT: "Context",
      },
      state: {
        PROPOSED: "Proposed by AI",
        ACCEPTED: "Accepted by a specialist",
        DISMISSED: "Dismissed by a specialist",
      },
      decide: "Decide",
      accept: "Accept",
      dismiss: "Dismiss",
      reopen: "Reopen",
      justification: "Justification",
      justificationHelp:
        "It is recorded, attributed and permanent. A decision is not edited: a change of mind is another decision.",
      justificationTooShort: "A justification is required (at least 12 characters).",
      submitDecision: "Record decision",
      decisionsTitle: "Decisions",
      decidedBy: "{decision} · {when}",
      acceptRefusedSingleSource:
        "This candidate rests on a single passage. Accepting it would assert a discrepancy between two sources that has not been shown.",
      corpusTitle: "Documents reviewed",
      corpusNote:
        "A review reads the current version of each document. An earlier version is kept so citations made against it still resolve, but it is not reviewed.",
      refusedTitle: "Review refused",
      refusedLead:
        "Nothing was sent to any model. The review is refused in full rather than omitting the blocked documents: reporting on less than was asked for, without saying so, would be worse than not reviewing.",
      refusedReason: {
        PRIVACY_NOT_AI_SAFE: "declared as holding personal data, or pending review",
        CONTAINS_PII: "marked as a document holding personal data",
        NOT_READABLE: "has no processed text yet",
      },
      refusedDocument: "{code}: {reason}",
      unavailable: {
        NOT_CONFIGURED:
          "Assisted review is not configured in this environment. The rest of Documents works as usual.",
        FAKE_REFUSED_IN_PERSISTENT_ENVIRONMENT:
          "This environment has the deterministic test reviewer configured, which cannot run here: its candidates would be indistinguishable from a real model's.",
        BLOCKED_EXTERNAL_CONFIG:
          "The model provider is not available: external configuration is missing. It is not replaced by a simulated reviewer.",
      },
      lens: {
        numerical_consistency: "Figures across documents",
        dates_chronology: "Dates and chronology",
        project_identity: "Project identity",
        locations_institutions: "Places and institutions",
        social_conclusions_support: "Social conclusions and their support",
        management_plan_application_area: "Management plan and place of application",
        general_cross_document: "General cross-document contrast",
      },
    },
    narrativeUnavailable: {
      no_evidence:
        "No passages of the corpus related to this question were found. The assistant answers only from the project's documents: where there is no evidence, there is no answer.",
      generator_unavailable: "The text generator is not available in this environment.",
      not_configured:
        "Assisted prose is not configured in this environment, so no paragraph is written. The cited passages are the evidence and are shown in full.",
      fake_refused:
        "This environment is configured with the deterministic test generator, which may not run here: its text would be indistinguishable from a real model's. The cited passages are the evidence and are shown in full.",
      blocked_external_config:
        "The model provider is unavailable: external configuration is missing. It is not replaced by a simulated generator. The cited passages are the evidence and are shown in full.",
    },
  },
  templates: {
    title: "Deliverable templates",
    lead: "The firm's own .docx formats, versioned, validated and activated before anything is generated.",
    notAvailable: "Not available",
    distinction:
      "A template is filled from validated project data. What the project does not have is not filled with zero: it is marked as not available, and if it is a field the document cannot be honest without, the document is not generated.",
    noTemplates: "There are no templates in this project yet.",
    code: "Code",
    name: "Template name",
    kind: "Kind",
    purpose: "What it is for",
    kindLabel: {
      cover: "Cover",
      chapter: "Chapter",
      annex: "Annex",
    },
    versions: "Versions",
    versionLabel: "Version",
    locale: "Language",
    state: "State",
    uploadedAt: "Uploaded",
    stateLabel: {
      UPLOADED: "Uploaded · not read",
      VALIDATED: "Read · not activated",
      ACTIVE: "Active",
      SUPERSEDED: "Superseded",
    },
    localeLabel: {
      "es-EC": "Spanish (Ecuador)",
      en: "English",
    },
    localeNote:
      "Spanish and English are different versions of the same template, never a machine translation of one another: the register and the legal phrasing of a deliverable belong to whoever signs it.",
    newTemplate: "Register a template",
    newTemplateLead: "First the name and what it is for; then the file is uploaded as a version.",
    codeHelp: "An identifier within this project, for example TPL-COVER.",
    purposeHelp: "In the firm's own words. Neither generated nor translated.",
    create: "Register",
    created: "Template {code} registered. A version can now be uploaded to it.",
    uploadVersion: "Upload a version",
    uploadVersionLead:
      "A .docx. Neither .doc nor .docm is accepted: a file carrying macros does not get in, whatever it is called.",
    uploadTemplateField: "Template to version",
    uploadFile: ".docx file",
    uploadLocale: "Language of this version",
    upload: "Upload version",
    uploading: "Uploading…",
    uploaded: "Uploaded as {version}. Review its placeholders before activating it.",
    uploadAnswered: "This file was already version {version} of this template in this language.",
    uploadFailed: "The file did not reach storage. No version was recorded.",
    needsFile: "Choose a .docx file.",
    manifestTitle: "Placeholders found",
    supported: "Recognised",
    unknown: "Not recognised",
    required: "Required",
    containers: "Repetitions",
    tagCount: "{count} placeholder(s) in total",
    unknownBlocks:
      "While there are unrecognised placeholders the version cannot be activated. They are neither ignored nor printed blank: a document with a hole where its author expected a figure is worse than an error.",
    vocabularyTitle: "Available vocabulary",
    vocabularyLead:
      "The only placeholders this product substitutes. Each one names a deterministic or validated value; there are no placeholders for personal data, AI proposals or internal identifiers.",
    vocabularySourceFor: {
      "project.name": "The short name the workspace navigates by.",
      "project.official_title": "The study's own title, as its cover states it.",
      "project.locality": "The project's location line.",
      "project.programme_reference": "The programme the study belongs to.",
      "territory.corridor_length_km": "A recorded measurement, with its provenance record.",
      "territory.parcel_universe": "The confirmed parcel universe, not the estimate.",
      "social.surveys_complete": "Submitted instruments, counted deterministically.",
      "social.consultation_participants": "Attendance as the register records it.",
      "pgas.plans": "Plans of the management plan, from the current import.",
      "pgas.programmes": "Distinct programmes across the current import's measures.",
      "pgas.measures": "Measures of the management plan, from the current import.",
      "generation.date": "The moment the document was generated; never the study's own date.",
      "generation.locale":
        "The language it was generated in, so a reader knows which version this is.",
      "generation.draft_banner":
        "Words this product supplies: “DRAFT — NOT AN APPROVED DELIVERABLE”. A template must include it.",
    },
    vocabularyKey: "Placeholder",
    vocabularySource: "Where it comes from",
    vocabularyAbsence: "When there is no value",
    absenceLabel: {
      BLOCKS: "The document is not generated",
      DECLARED: "“Not available” is printed",
    },
    validationError: "The file could not be read: {error}",
    revalidate: "Read it again",
    revalidated: "The file was read again.",
    activate: "Activate",
    activating: "Activating…",
    activated: "Version activated. Documents can now be generated from it.",
    activateHelp:
      "Activating is a decision about the study rather than a fact about the file: from that moment a deliverable can name it and the version is frozen.",
    generate: "Generate document",
    generating: "Generating…",
    generated: "Document generated. It is a draft and says so on its face.",
    generatedTitle: "Generated documents",
    generatedLead:
      "Each one keeps which template, which version and which data it was made from. They are not edited: generating again produces another.",
    noGenerated: "No document has been generated yet.",
    generatedAt: "Generated",
    generatedTemplate: "Template",
    generatedSize: "Size",
    generatedAbsent: "Values not available",
    generatedAbsentNote:
      "Placeholders that printed “Not available” because the project has no such value.",
    download: "Download",
    downloadNote:
      "A short-lived link signed by the storage provider opens. It expires in minutes and the download is recorded.",
    draftBanner: "DRAFT — NOT AN APPROVED DELIVERABLE",
    draftNote:
      "Every generated document carries this notice, and a template must include the placeholder that prints it. There is no approval workflow in this product.",
    storageUnavailable:
      "Templates cannot be uploaded in this environment: object storage is not configured.",
  },
  reports: {
    title: "Reports",
    draftBanner: "Draft, not a deliverable.",
    generate: "Generate version",
    generating: "Generating…",
    noVersions: "No version has been generated yet",
    versionsCount: "{count} version(s)",
    draftBannerFull:
      "A draft, not a deliverable. Every version is built from validated data — deterministic tabulation, codings validated by a specialist, consistency findings that were settled, and documents cited by version — and no statement constitutes a regulatory conclusion. Unvalidated automatic proposals enter no figure.",
    immutableNote:
      "A version is not edited. When the validated data change, a new version is generated and the previous one keeps exactly what it said.",
    versionsCaption: "Versions of the social chapter",
    generatedAt: "Generated",
    questionnaire: "Questionnaire",
    figures: "Figures",
    narrative: "Prose",
    downloadColumn: "Download",
    current: " · current",
    noNarrative: "no prose",
    download: "Download",
    versionTitle: "Social chapter · {version}",
    versionNote: "Questionnaire {questionnaire} · {facts} figures",
    downloadDocx: "Download .docx",
    draftShort:
      "A draft, not a deliverable. No statement in this version constitutes a regulatory conclusion.",
    supersededNote:
      "This is an earlier version. It is kept because it says what it said when it was generated; the current version may say something else.",
    regimesPresent: "Regimes present: {regimes}.",
    narrativeModel: " Assisted prose: {model}.",
    noNarrativeModel:
      " No assisted prose: the figures and their sources are the content of this version.",
    restrictedData: "the project's report drafts",
    sourceKind: {
      metric: "Deterministic calculation",
      human_review: "Coding validated by a specialist",
      quality_finding: "Consistency finding",
      document_chunk: "Passage cited from the corpus",
      provenance: "Provenance record",
    },
    sourceMetric: "{label} · {metric} — {method}",
    sourceHumanReview: "{label} · {reviews} validated coding(s), taxonomy {taxonomy}",
    sourceFinding: "{label} · {code} ({state})",
    sourceDocument: "{label} · {code} {version}{page}",
    sourcePage: " · p. {page}",
    sourceProvenance: "{label} · {regime} · {transformations}",
  },
  portal: {
    editorial: {
      surface: "Public presentation",
      lead: "The page anyone can read about this road. A person writes it and a person reviews it; this product neither generates nor completes its text.",
      draft: "Draft",
      preview: "Preview",
      save: "Save draft",
      saving: "Saving…",
      saved: "Draft saved. Nothing has been published.",
      publish: "Publish",
      publishing: "Publishing…",
      published: "Version {version} published. It is now visible to anyone with the link.",
      withdraw: "Withdraw from public view",
      withdrawing: "Withdrawing…",
      withdrawn:
        "Withdrawn. The page stops being served; a copy already downloaded cannot be recalled.",
      withdrawReason: "Reason for withdrawing",
      withdrawReasonHelp: "It is recorded. At least eight characters.",
      nothingPublished: "Nothing is public yet.",
      publicSince: "Version {version}, public since {date}",
      publicUrl: "Public address",
      headline: "Headline",
      subheadline: "Standfirst",
      summarySection: "Management summary",
      findings: "Findings",
      implications: "Implications",
      measures: "Measures and next steps",
      accountable: "Accountable",
      asOf: "Date",
      sources: "Sources and versions",
      sourcesHelp: "Text the author typed. It is not a citation this product resolved.",
      sections: "Sections",
      sectionTitle: "Section title",
      sectionBody: "Text",
      addSection: "Add section",
      removeSection: "Remove",
      moveUp: "Move up",
      moveDown: "Move down",
      team: "Technical team",
      documents: "Presentations and documents",
      noPermission: "Your role does not include editing the public presentation.",
      conflict:
        "Somebody else saved this page while you were editing. Reload to see their version before saving again.",
      profileSaved: "Public profile saved.",
      profile: "The firm's public profile",
      profileLead:
        "The name and engagement anyone sees on the landing page. Set by whoever administers the organisation, not by whoever edits one road.",
      profileName: "Public name",
      profileEngagement: "Engagement title",
      profileReadOnly: "Read-only: setting this belongs to the organisation's administration.",
      profileOnly:
        "You administer the organisation, not this road. The draft, its files and publishing belong to whoever works the project.",
      profileSave: "Save profile",
      addFile: "Add a file",
      addFileOfKind: "Add {kind}",
      chooseFileOfKind: "Choose a file · {kind}",
      fileKindPhoto: "Photograph",
      fileKindDocument: "PDF",
      fileKindSlides: "Presentation (PPTX)",
      chooseFile: "Choose a file",
      uploading: "Uploading…",
      uploaded: "Uploaded",
      uploadFailed: "The upload failed. Nothing was added to the draft.",
      altText: "Alternative text",
      altTextHelp: "Required for a photograph: it is what somebody who cannot see the image reads.",
      caption: "Caption or title",
      removeAsset: "Remove file",
      photoDerivative:
        "A re-encoded copy is published, with no camera metadata and no GPS. The original stays private.",
      addMember: "Add a person",
      memberName: "Name",
      memberPosition: "Professional title",
      memberSpeciality: "Speciality",
      memberBio: "Profile / experience",
      memberPhoto: "Photograph",
      removeMember: "Remove person",
      noTeam: "No people yet.",
      noAssets: "No files.",
      publicPublishedOn: "Published on",
      publicSummary: "Management summary",
      download: "Download",
      humanWritten: "Written and reviewed by people.",
    },
    title: "Client portal",
    clientView: "Client view",
    publish: "Publish update",
    publishing: "Publishing…",
    history: "Publication history",
    prepare: "Prepare update",
    notPublished: "Not published",
    whatClientSees: "What the client sees",
    nothingPublished: "Nothing has been published yet",
    publishFirst: "Publish the first update",
    portalLead:
      "The portal is a publication, not a mirror of the workspace. Between one publication and the next, what the client sees does not change: the firm decides what goes out and when. The client view is not yet shared with anyone outside the organisation.",
    draftCount: "{count} publishable figure(s)",
    draftLead:
      "This is what an update published right now would say. It is built from the study's verified aggregate figures and the published cartography; nothing is written by hand.",
    noPublications: "No publications",
    publicationsCount: "{count} publication(s)",
    historyEmpty:
      "Once you publish an update it appears here, with its date and who published it. A publication is not edited: a correction is a new publication.",
    historyCaption: "Publications of the client portal",
    publishedAt: "Published",
    publishedBy: "Published by",
    figures: "Figures",
    view: "View",
    previewStrip: "Internal preview · this link has not been shared with the client yet",
    clientBrand: "Progress report for the client",
    noCartography: "No project cartography has been published.",
    mapAlignment: "Alignment: {label}.",
    mapAreas: "Delimited areas: {labels}.",
    lastPublished: "Last update published:",
    summaryTitle: "Summary of the study",
    summaryEmpty: "No summary figure has been published for this study yet.",
    territoryTitle: "Territory",
    participationTitle: "Participation and the social component",
    participationEmpty: "No information about the social component has been published yet.",
    managementPlanTitle: "Environmental Management Plan",
    measureOne: "1 measure",
    measureMany: "{count} measures",
    followUpTitle: "Follow-up",
    followUpEmpty: "No operational progress has been published yet.",
    deliverablesTitle: "Deliverables",
    deliverablesEmpty:
      "There are no published deliverables. Once the firm approves a document for delivery, it appears here.",
    noPublicationTitle: "No publications yet",
    noPublicationBody:
      "No update has been published for this project yet. The firm publishes an update when it decides what to share.",
    viewingOlder: "You are viewing an earlier publication ({version}).",
    backToManagement: "Back to publication management",
  },
  vocabulary: {
    mediaSource: {
      camera: "Photograph taken",
      gallery: "Image chosen",
      file: "File attached",
    },
    tenantRole: {
      OWNER: "Organisation owner",
      ADMIN: "Administration",
      MEMBER: "Staff",
    },
    projectRole: {
      COORDINATOR: "Project coordination",
      FIELD_GIS_COORDINATOR: "Field & mapping coordination",
      PROJECT_DATA_MANAGER: "Project Data Manager",
      SOCIAL_SPECIALIST: "Social specialist",
      ENVIRONMENTAL_SPECIALIST: "Environmental specialist",
      GIS_SPECIALIST: "Mapping / GIS",
      FIELD_TECHNICIAN: "Field technician",
      REVIEWER: "Review",
      VIEWER: "Read-only",
      COORDINATOR_GIS: "Project coordination & mapping",
      COORDINATOR_REVIEWER: "Coordination & review",
      SOCIAL_FIELD_SPECIALIST: "Social specialist & field technician",
    },
    /*
     * Keys carry no dots: a lookup walks the dotted path, so `core.projects` would be unreachable.
     * The capability key is mapped to this shape at the call site, exactly as `mobile.commandType`
     * does for the sync protocol's own wire names.
     */
    /*
     * What a denial says a role **does not include**, in words. See the Spanish catalogue for why
     * the keys carry no dots and why `tenant` and `project` are here beside the permissions.
     */
    permission: {
      tenant: "this organisation",
      project: "this project",
      portal_profile_manage: "the organisation's public presentation",
      tenant_transfer: "transferring the organisation",
      tenant_delete: "deleting the organisation",
      billing_manage: "billing",
      members_manage: "managing the organisation's people",
      roles_assign: "assigning roles",
      modules_manage: "enabling modules",
      templates_manage: "the organisation's templates",
      security_manage: "the security settings",
      integrations_manage: "the integrations",
      projects_create: "creating projects",
      projects_archive: "archiving projects",
      project_members_manage: "managing the project's team",
      audit_read: "the audit log",
      portfolio_read: "the project portfolio",
      profile_self: "your own profile",
      project_configure: "the project's configuration",
      project_intake_read: "the project's preparation",
      project_intake_write: "editing the project's preparation",
      parcels_read: "the project's parcels",
      parcels_write: "editing the parcels",
      geometry_import: "loading cartography",
      field_read: "the project's field work",
      field_campaigns_manage: "managing field campaigns",
      field_assignments_manage: "assigning field work",
      field_assignments_read_own: "your own assignments",
      field_capture: "capturing responses in the field",
      field_capture_authorized: "the authorized capture of your own responses",
      field_responses_read: "individual field responses",
      field_responses_export: "downloading field answers",
      field_validate: "validating what the field delivered",
      field_write: "editing the field work",
      field_instruments_author: "writing questionnaires",
      field_instruments_publish: "publishing questionnaires",
      field_corrections_request: "requesting corrections of responses",
      field_temporary_parcels_review: "reviewing temporary parcels",
      field_socializations_manage: "managing socialisation events",
      media_upload: "uploading photographs",
      documents_read: "the file's documents",
      documents_write: "adding documents to the file",
      social_read: "the social analysis",
      social_write: "coding the social analysis",
      social_ai_run: "assisted coding runs",
      social_coding_review: "settling codings",
      taxonomy_approve: "approving the taxonomy",
      quality_read: "the consistency review",
      quality_write: "running the consistency review",
      quality_review: "settling findings",
      reports_write: "generating reports",
      reports_review: "reviewing reports",
      deliverables_approve: "approving deliverables",
      portal_preview: "the client portal's preview",
      portal_publish: "publishing to the client portal",
      portal_editorial_write: "editing the public presentation",
      pii_read: "identified personal data",
      pii_export: "exporting personal data",
      provenance_read: "the data's provenance",
    },
    capability: {
      core_projects: "Projects and planning",
      core_documents: "Corpus documents",
      gis_maps: "Cartography",
      gis_parcels: "Parcels and affectations",
      field_surveys: "Field work",
      social_analytics: "Social analysis",
      social_ai_coding: "Assisted coding of open answers",
      quality_document_gate: "Consistency control",
      quality_rag_assistant: "Corpus assistant",
      reports_social_generator: "Report generation",
      client_portal: "Client portal",
      climate_analytics: "Climate analysis",
      compliance_pma: "Management Plan",
      audit_environmental: "Environmental audit",
    },
    requirement: {
      rule_affectation_count: {
        title: "Number of affected parcels",
        what: "Two documents in the corpus state different totals of parcels with an affectation.",
        whyFlagged:
          "The total of affected parcels carries the compensation budget and the scope of the consultation. Two different figures for the same universe leave both in doubt.",
        suggestedAction:
          "Contrast the two documents and determine which figure governs. Correct the other in a new version of the document, recording the criterion.",
      },
      rule_territorial_institution: {
        title: "An institution outside the project's territory",
        what: "The corpus mentions an institution from a jurisdiction other than the project's.",
        whyFlagged:
          "An institution from another province in a corpus document suggests text reused from another study. It affects the validity of what that section asserts about this territory.",
        suggestedAction:
          "Check whether the mention belongs to this project. If it comes from another corpus, correct the section and review what else may have been copied with it.",
      },
      rule_consultation_planned_vs_actual: {
        title: "Planned consultation date against the one held",
        what: "The consultation date recorded in the planning does not match the date on which it was held.",
        whyFlagged:
          "A difference between what was planned and what was carried out is not in itself a problem: participatory processes are rescheduled. It is flagged so that it is traced and explained in the corpus, not so that it is judged.",
        suggestedAction:
          "Record the reason for the rescheduling and check that the notice and the minutes correspond to the date actually held.",
      },
      rule_vulnerability_conclusion: {
        title: "Conclusion about vulnerable groups against the social chapter",
        what: "A corpus document concludes that there are no groups in a situation of vulnerability, while the social chapter of the same corpus reports cases.",
        whyFlagged:
          "The two sections describe the same population. Specialist review is required: this may be two different definitions of vulnerability, a different time span, or a conclusion the social chapter does not support. The system does not settle which.",
        suggestedAction:
          "Interdisciplinary review between the social and legal areas: contrast the definition used in each document and record the criterion that governs.",
      },
      rule_pgas_place_vs_influence_area: {
        title: "The plan's area of application against the cartography",
        what: "A management plan declares that it applies in an area of influence the project's cartography does not contain.",
        whyFlagged:
          "A measure is carried out and audited over a specific area. If the plan names it and the cartography does not delimit it, there is no way to know where it should be applied, nor to verify afterwards that it was applied there.",
        suggestedAction:
          "Contrast the plan's chapter with the delivered layers: either the plan names an area that must be delimited, or the cartography holds it under another name. Record which of the two governs.",
      },
      rule_project_identity: {
        title: "Identification of the project in the corpus",
        what: "An identifier of the project recorded in the corpus does not match the one declared on the project's record.",
        whyFlagged:
          "Name, location and code identify the corpus before the authority. A discrepancy between documents of the same corpus leaves it unresolved which project each one refers to.",
        suggestedAction:
          "Verify the correct identifier against the project's record and unify the mentions in a new version of the document.",
      },
    },
    lifecycle: {
      planning: "In planning",
      field: "In the field",
      analysis: "In analysis",
      review: "In review",
      delivered: "Delivered",
      closed: "Closed",
    },
    profile: {
      road_eia_social: "Road social EIA",
    },
    profileDescription: {
      road_eia_social:
        "A road corridor with roadside parcels, chainage, a socioeconomic form per parcel, meaningful consultation, an environmental and social management plan, and generation of the social chapter.",
    },
    attentionSeverity: {
      high: "High",
      medium: "Medium",
      low: "Low",
    },
    parcelStatus: {
      confirmed: "Confirmed",
      estimated: "Being verified",
      not_located: "Not located",
      excluded: "Excluded",
    },
    parcelStatusNote: {
      confirmed: "Roadside parcel confirmed within the study's universe",
      estimated: "Geometry is estimated; the parcel is not confirmed yet",
      not_located: "The parcel could not be located along the corridor",
      excluded: "Outside the universe of analysis",
    },
    parcelFieldState: {
      answered: "Response received",
      correcting: "Being corrected",
      assigned: "Assigned",
      unassigned: "Not assigned",
    },
    layerLegend: {
      REAL_BASE_MAP: "Real base cartography",
      RECONSTRUCTED_ALIGNMENT: "Reconstructed alignment",
      SYNTHETIC_PARCELS: "Simulated parcels",
      OFFICIAL_IMPORTED_ALIGNMENT: "Road alignment from the study",
      OFFICIAL_CADASTRE: "Official cadastre",
      FIELD_CAPTURED: "Captured in the field",
      IMPORTED_STUDY_LAYER: "Study layer",
      STUDY_DELIMITED_AREA: "Area delimited by the study",
      PROVISIONAL_ALIGNMENT: "Provisional delivered alignment",
      PROVISIONAL_STUDY_PARCELS: "Provisional study parcels",
    },
    layerLegendNote: {
      REAL_BASE_MAP: "hydrography, settlements and general location",
      RECONSTRUCTED_ALIGNMENT: "approximate alignment, drawn until the official GIS arrives",
      SYNTHETIC_PARCELS: "generated polygons · not a cadastre",
      OFFICIAL_IMPORTED_ALIGNMENT: "road alignment from the official GIS package",
      OFFICIAL_CADASTRE: "official cadastral layer, imported",
      FIELD_CAPTURED: "geometry surveyed in the field",
      IMPORTED_STUDY_LAYER: "the study's own parcel survey · not the official cadastre",
      STUDY_DELIMITED_AREA: "area of influence delimited by the study",
      PROVISIONAL_ALIGNMENT: "alignment from a preliminary delivery · not the official alignment",
      PROVISIONAL_STUDY_PARCELS: "preliminary delivery · not an official cadastre",
    },
    sourceTypeNote: {
      REAL_AGGREGATE: "A verifiable figure from the corpus, with no identifiable data.",
      RECONSTRUCTED: "Derived from real sources by a stated method.",
      ANONYMIZED: "An aggregate of real records, with no identifiers.",
      SYNTHETIC: "Generated for the demonstration. Not part of the project's history.",
    },
    affectationCategory: {
      right_of_way: "Right-of-way strip",
      access: "Access",
      infrastructure: "Infrastructure",
      crops: "Crops",
      other: "Other",
    },
    corridorIntakeStage: {
      AXIS_ONLY: "Axis only",
      PARCELS_INCORPORATION: "Parcels incorporated",
      AXIS_AND_PARCELS: "Axis and parcels",
    },
    deliveryCondition: {
      PRELIMINARY_DRAFT: "Preliminary draft",
      FINAL: "Definitive",
    },
    chainageMethod: {
      frontage_midpoint: "Midpoint of the frontage on the road",
      centroid_projection: "Centroid projected onto the alignment",
      access_point: "Declared access point",
      declared: "Declared on the field form",
    },
    basemapMode: {
      none: "No background",
      map: "Map",
      satellite: "Satellite",
      terrain: "Terrain",
    },
    reviewDecision: {
      ACCEPTED: "Accepted",
      CORRECTED: "Corrected",
    },
    regime: {
      HISTORICAL_OBSERVED: "Historical, observed",
      LIVE_OPERATIONAL: "Live operational",
      DEMO_SIMULATION: "Demonstration simulation",
    },
    origin: {
      FIELD_CAPTURE: "Captured in the field",
      IMPORTED_DOCUMENT: "Imported document",
      IMPORTED_DATASET: "Imported dataset",
      SYSTEM_GENERATED: "System generated",
    },
    transformation: {
      ORIGINAL: "Original",
      RECONSTRUCTED: "Reconstructed",
      DERIVED: "Derived",
      ANONYMIZED: "Anonymised",
    },
    granularity: {
      INDIVIDUAL: "Individual",
      AGGREGATE: "Aggregate",
    },
    sourceType: {
      REAL_AGGREGATE: "Historical figure",
      RECONSTRUCTED: "Calculated figure",
      ANONYMIZED: "Aggregate, no personal data",
      SYNTHETIC: "Operational simulation",
    },
    validationState: {
      VALIDATED: "VALIDATED",
      PARTIAL: "PARTIAL",
      PENDING: "PENDING",
      NOT_REQUIRED: "NOT REQUIRED",
      SPECIALIST_REQUIRED: "SPECIALIST REVIEW REQUIRED",
    },
    parcelSide: {
      left: "Left",
      right: "Right",
      both: "Both",
    },
    assignmentStatus: {
      PENDING: "Pending",
      IN_PROGRESS: "In progress",
      COMPLETED: "Completed",
      CANCELLED: "Cancelled",
    },
    campaignStatus: {
      DRAFT: "Draft",
      ACTIVE: "In the field",
      CLOSED: "Closed",
    },
    visitStatus: {
      IN_PROGRESS: "In progress",
      COMPLETED: "Completed",
    },
    fichaState: {
      UNASSIGNED: "Unassigned",
      NOT_STARTED: "Not started",
      DRAFT: "Draft",
      PENDING_SYNC: "Awaiting sync",
      SUBMITTED: "Submitted",
      NEEDS_ATTENTION: "Needs attention",
    },
    instanceStatus: {
      IN_PROGRESS: "Draft",
      SUBMITTED: "Submitted",
    },
    locationOutcome: {
      captured: "Location captured",
      denied: "Location permission denied",
      unavailable: "Location unavailable on the device",
      not_attempted: "Location not requested",
    },
    offlineMode: {
      disabled: "No offline capture",
      optional: "Offline capture optional",
      required: "Offline capture required",
    },
    captureChannel: {
      NATIVE_WEB: "EIA Studio web capture",
      EIA_FIELD_MOBILE: "EIA Field (mobile application)",
    },
    offlineModeDescription: {
      disabled: "The project captures online. EIA Studio's web channel is valid for its campaigns.",
      optional:
        "Online capture remains valid. A channel with offline support may be used once configured, but it is not required.",
      required:
        "A campaign cannot be activated if its capture channel declares no offline support. EIA Studio's web channel does not have it yet.",
    },
    captureChannelNote: {
      NATIVE_WEB:
        "A responsive web form. It needs a connection to submit; there is no offline queue.",
      EIA_FIELD_MOBILE:
        "An Android/iOS application. It downloads the assigned work, captures with no connection and syncs when the signal returns; a resent command duplicates nothing.",
    },
    questionType: {
      SHORT_TEXT: "Short text",
      LONG_TEXT: "Long text",
      INTEGER: "Whole number",
      DECIMAL: "Decimal number",
      BOOLEAN: "Yes / No",
      SINGLE_CHOICE: "Single choice",
      MULTI_CHOICE: "Multiple choice",
      DATE: "Date",
    },
    /*
     * A classification, not an authorization: nothing in the product grants or denies on it, and
     * marking a question sensitive asserts nothing about whether collecting it is lawful
     * (SECURITY.md §10a).
     */
    questionSensitivity: {
      NON_PERSONAL: "No personal data",
      PERSONAL: "Personal data",
      SENSITIVE: "Sensitive data",
    },
    documentKind: {
      report: "Report",
      annex: "Annex",
      minutes: "Minutes",
      plan: "Plan",
      legal: "Legal component",
      other: "Other",
    },
    textSource: {
      RECONSTRUCTED_EXCERPT: "Excerpt reconstructed from the file",
      PLAIN_TEXT: "Plain text uploaded",
      PDF_TEXT: "Text extracted from a PDF",
      DOCX_TEXT: "Text extracted from a DOCX",
      PENDING_EXTRACTION: "Not processed yet",
    },
    documentProcessing: {
      UPLOADED: "Uploaded",
      QUEUED: "Queued",
      PROCESSING: "Processing",
      READY: "Ready",
      REQUIRES_OCR: "Requires OCR",
      FAILED: "Failed",
    },
    documentPrivacy: {
      NO_PERSONAL_DATA_KNOWN: "No identified personal data",
      CONTAINS_PERSONAL_DATA: "Contains identified personal data",
      REVIEW_REQUIRED: "Review required",
    },
    mediaKind: {
      parcel: "Parcel",
      affectation: "Affected area",
      access: "Access",
      other: "Other",
      sketch: "Sketch",
    },
    mediaState: {
      PENDING_UPLOAD: "Pending upload",
      UPLOADING: "Uploading",
      UPLOADED: "Uploaded",
      FAILED: "Upload failed",
    },
    /*
     * Why a photograph is still on the phone. None of these words says anything was lost: the
     * file is kept in all five cases.
     */
    mediaHold: {
      delivered: "Recorded on the server",
      awaiting_location: "Waiting for the location",
      awaiting_visit: "The visit has not been started",
      upload_failed: "Could not be sent; will retry",
      ready: "Ready to send",
    },
    /*
     * Where an interview captured without a parcel stands. *Not linked* is a legitimate wait and
     * not an error, and being linked to the road is a final destination for a community interview:
     * none of the three words reproaches the person who captured it.
     */
    looseLinkState: {
      UNLINKED: "Not linked yet",
      LINKED_TO_ROAD: "Linked to the road",
      LINKED_TO_PARCEL: "Linked to a parcel",
      LINKED_TO_TEMPORARY_PARCEL: "Linked to a temporary parcel",
    },
    temporaryParcelState: {
      PENDING_CARTOGRAPHY: "Awaiting Cartography",
      MATCHED: "Matches an existing parcel",
      AWAITING_DELIVERY: "Has to arrive in the next delivery",
      DISMISSED: "Does not apply",
    },
    temporaryParcelDecision: {
      MATCHES_EXISTING_PARCEL: "Matches a parcel that already exists",
      AWAITS_NEW_CARTOGRAPHY: "Has to arrive in the next cartographic delivery",
      DISMISSED: "Does not apply",
    },
    looseLinkKind: {
      ROAD: "Road",
      PARCEL: "Parcel",
      TEMPORARY_PARCEL: "Temporary parcel",
    },
    /*
     * What a loose sheet says about itself, in one line. Three separate facts — whether the
     * interview is finished, whether the server has it, whether anybody knows where it belongs —
     * summarised without being mixed: "backed up" is claimed only on the server's own confirmation,
     * never because the phone believes it sent something.
     */
    looseCaptureStanding: {
      HELD_ON_DEVICE: "Saved on this phone",
      BACKED_UP: "Backed up on the server",
      AWAITING_CARTOGRAPHY: "Awaiting Cartography",
      SUBMITTED: "Sent",
    },
    looseCaptureStandingNote: {
      HELD_ON_DEVICE: "Still only on the phone. Nothing is lost: it uploads when there is signal.",
      BACKED_UP: "The server confirmed this sheet's answers.",
      AWAITING_CARTOGRAPHY:
        "On the server, waiting for somebody in Cartography to say which parcel or road it belongs to.",
      SUBMITTED: "Interview finished and received by the server.",
    },
  },
  mobile: {
    looseCaptureSync: {
      HELD_ON_DEVICE: "On this phone only",
      BACKED_UP: "Backed up on the server",
    },
    loosePhotosPending:
      "{count} photograph(s) of this sheet are still on the phone. The answers are already safe; the photographs upload when there is a connection.",
    /* ---- The calendar, and what it does not do ---- */
    date: {
      choose: "Choose a date",
      hint: "Opens the calendar. Cancelling keeps the previous answer.",
      previousMonth: "Previous month",
      nextMonth: "Next month",
      chooseYear: "Tap to choose the year",
      clear: "Remove the date",
      weekday: { mon: "M", tue: "T", wed: "W", thu: "T", fri: "F", sat: "S", sun: "S" },
    },
    /* ---- What is missing, on the phone ---- */
    review: {
      submitBlocked: "Not sent: there are answers to check.",
      goToSection: "Go to the section",
    },
    /* ---- Choosing from an official list ---- */
    pick: {
      choose: "Choose",
      clear: "Remove",
      title: "Choose from the official list",
    },
    /* ---- Socializations (block 3.1, ADR-041) ---- */
    invitations: "Invitations",
    surveys: "Surveys",
    noInvitations: "You have no invitations to deliver.",
    noInvitationsBody: "When coordination generates invitations for you, they appear here.",
    noSurveyWork: "You have not downloaded any road's work on this phone yet.",
    noSurveyWorkAction: "Choose a road and download the work",
    noSurveyWorkHere:
      "You have no parcel sheets assigned on this road right now. If you are surveying a house " +
      "that is not listed, you can open a survey with no parcel; or change road.",
    invitationEvent: "Convocation",
    invitationWhen: "Date and time",
    invitationWhere: "Place",
    invitationRecipient: "Recipient",
    invitationPurpose: "Purpose",
    recordDelivery: "Record delivery",
    deliveryResult: "What happened?",
    outcomeDELIVERED: "Delivered",
    outcomeABSENT: "Recipient absent",
    outcomeREFUSED: "Refused",
    outcomeOTHER: "Other incident",
    deliveryNote: "Note (optional)",
    deliveryPhoto: "Photograph",
    takePhoto: "Take a photograph",
    retakePhoto: "Take another",
    photoRequired: "A delivery needs a photograph. It is what makes it checkable afterwards.",
    photoTaken: "Photograph saved on the device.",
    locationDenied: "No location. It is saved empty; it is never invented.",
    saveDelivery: "Save on the device",
    deliverySaved: "Delivery saved. It will be sent when there is a signal.",
    deliveryStateSAVED: "Saved",
    deliveryStateEVIDENCE_PENDING: "Photograph still to upload",
    deliveryStateREADY_TO_SYNC: "Waiting to sync",
    deliveryStateSYNCING: "Syncing",
    deliveryStateSYNCED: "Synced",
    deliveryStateSYNC_ERROR: "Upload failed; review it",
    deliveryStateREQUIRES_REVIEW: "Requires review",
    invitationRevoked: "No longer in your name",
    invitationRevokedBody:
      "This invitation is no longer in your name. Anything you recorded before is kept and still sent.",
    invitationSettledBody:
      "This invitation already has a result recorded. No further attempt can be added.",
    /* ---- Road selector ---- */
    chooseProject: "Choose a road",
    chooseProjectLead: "These are the roads where you have work.",
    workInThisProject: "Work on this road",
    changeProject: "Change road",
    noProjects: "You have no work assigned in any road.",
    noProjectsBody: "Talk to coordination if you think you should have some.",
    switchBlocked:
      "First you have to close what you have saved: sync what is queued and finish the " +
      "half-written sheets.",
    switchOffline: "Changing road needs a connection: the new road is downloaded in full.",
    switchDone: "Road changed.",
    pendingOutboxPending: "commands to send",
    pendingOutboxFailed: "commands refused",
    pendingUnsyncedSurveys: "surveys not closed",
    pendingPendingMedia: "visit photographs",
    pendingUnsettledDeliveries: "deliveries not settled",
    pendingPendingEvidence: "delivery photographs",
    activeProject: "Active road",
    commandDelivery: "Invitation delivery",
    requiresReviewCount: "{count} require review",
    correctionRevisit: "Correction revisit",
    correctionWhy: "Reason: {reason}",
    correctionNotice:
      "This is a new capture of a parcel already surveyed. The previous response is kept and is not modified; the one you send here becomes the one current for analysis.",
    appName: "EIA Field",
    signInHint:
      "Sign in once while you have a connection. After that you can work with no signal until the downloaded work expires.",
    myWork: "My work",
    parcel: "Parcel",
    chainageAbbrev: "CH",
    noAssignments: "No parcels assigned",
    noAssignmentsBody:
      "Download your work while you have a signal. If you think you should have parcels assigned, talk to the project coordinator.",
    searchPlaceholder: "Search by parcel, sector or chainage",
    syncNow: "Sync now",
    syncing: "Syncing…",
    refreshWork: "Refresh assigned work",
    questionRulesUpdateRequired:
      "Update EIA Field to download these questionnaires. Your saved work stays on the phone " +
      "and can still be synchronised. Do not uninstall the application.",
    /* The offline map: drawn from the project's own geometry, with no tile provider. */
    mapBasemapLoading: "Loading the reference map…",
    mapBasemapPartial:
      "The reference map loaded only in part. What is missing is blank; the centreline, the parcel and the posts are complete.",
    mapBasemapUnavailable:
      "The reference map could not be loaded. The sketch is shown: centreline, parcel and posts on a plain ground.",
    mapRetryBasemap: "Retry the background",
    mapZoomIn: "Zoom in",
    mapZoomOut: "Zoom out",
    mapCentreParcel: "Centre on parcel",
    mapCentreMe: "Centre on my position",
    mapWithBasemap: "Provider reference map, with the parcel and the centreline over it.",
    mapNoBasemap:
      "Parcel sketch with no reference cartography: the centreline, the parcel and the posts are drawn on a plain ground. This is what works with no signal.",
    mapTitle: "Locate parcel",
    mapLoading: "Opening the stored map\u2026",
    mapAbsent:
      "You have not downloaded this project's map yet. Do it where there is signal: afterwards it " +
      "works without any, even if you close the application.",
    mapUnreadable:
      "The stored map comes from a newer version of the application and cannot be read. Download " +
      "it again.",
    mapParcel: "Parcel",
    mapParcelAbsent:
      "The downloaded cartography does not include this parcel. It may have no geometry loaded " +
      "yet; the work stays in your list with its code and its chainage.",
    mapReferencePoint:
      "A reference point, not an entrance. It is inside the parcel; it does not mark the dwelling " +
      "or the access.",
    mapChainageCalculated:
      "The posts are a distance calculated along the axis, not the study's official chainage: " +
      "nobody has declared where 0+000 is.",
    mapPositionSimulated:
      "SIMULATED POSITION. The platform reported that a mock provider produced it; on an emulator " +
      "it always does. It is not a measurement of the ground.",
    mapFetchedAt: "Map downloaded on {when}",
    mapLocateMe: "My location",
    mapDownload: "Download the map",
    mapDownloadFailed: "The map could not be downloaded. Try again where there is signal.",
    mapLocationDenied: "You did not allow location, so your position cannot be drawn.",
    mapLocationTimedOut: "The wait for a position expired. You can try again.",
    mapLocationUnavailable: "The platform could not return a position.",
    workUpdated: "Work updated.",
    noFieldProject:
      "You have no field work assigned. When the coordination team assigns you parcels, tap Refresh assigned work again.",
    multipleFieldProjects:
      "You have work assigned in more than one project. This phone can only carry one at a time: talk to the coordination team to prepare the device.",
    photographs: "Photographs",
    photographsNote:
      "They are saved on the phone when you take or choose them and sent when there is signal. The local file is not deleted until the server confirms the photograph was recorded.",
    photographsGallery: "Choose from gallery",
    ownerReference: "Owner per cartography · to confirm",
    ownerReferenceMissing: "The cartography names nobody",
    ownerReferenceNote:
      "This is the name the delivered cartography carries, not an answer this study collected. Check it at the door and correct it if it does not match.",
    ownerReferenceUse: "Use this name",
    photographsGalleryDenied:
      "Gallery permission was not granted. Your work was kept: you can take a photograph with the camera or continue the visit.",
    photographsGalleryHint:
      "They are labelled “Image chosen”, without the phone's current location.",
    noPhotographs:
      "No photographs are pending on this phone. Any already delivered are in the study.",
    photographsNeedVisit:
      "Some photographs cannot be sent because this parcel's visit has not been started. They " +
      "are kept on the phone. Tap “Start visit” and they go out on the next synchronisation.",
    sketch: {
      hint: "Attach the sketch: photograph it, choose an image from the phone, or attach the plan as a PDF. There is no drawing editor.",
      none: "No sketch attached yet.",
      camera: "Take a photograph",
      gallery: "Choose an image from the phone",
      pdf: "Attach a PDF",
      saved: "Sketch saved on the phone. It will be sent on the next synchronisation.",
      pending: "Saved on the phone · pending send",
      synced: "Received by the server",
      retry: "Could not be sent · it will be retried",
      unsupported:
        "That file is not JPG, PNG or PDF. Nothing was saved: choose another or photograph it.",
      galleryDenied:
        "No permission to open the phone's images. The questionnaire was kept: you can photograph the sketch or attach a PDF.",
      failed: "The sketch could not be attached. The questionnaire was kept: try again.",
      startVisitFirst: "Start the visit to attach the sketch.",
    },
    cameraDenied:
      "Camera permission was not granted. You can continue the visit without photographs.",
    captureFailed: "The photograph could not be saved. Try again.",
    startVisit: "Start visit",
    startingVisit: "Starting…",
    continueSurvey: "Continue form",
    saveDraft: "Save draft",
    draftSaved: "Draft saved on this device.",
    /* Temporary parcels (ADR-051). A folio is not a parcel code, and the screen says so. */
    temporarySection: "Temporary parcels",
    temporaryEmpty: "No temporary parcel declared",
    temporaryEmptyBody:
      "If you find a parcel that is not in the delivered cartography, declare it here: it gets a provisional reference and you can run the interview today.",
    temporaryDeclare: "Declare temporary parcel",
    temporaryTitle: "Parcel not in the cartography",
    temporaryIntro:
      "This creates no parcel and gives it no number. It stands as a provisional reference that Cartography reviews with the next delivery.",
    temporaryFolio: "Provisional reference {folio}",
    temporaryContextHeading: "Where it is",
    temporaryContextBody:
      "Every field is optional. Write what will let you find it again: a landmark, the community, the road you were told, or whose neighbour it is.",
    temporaryNeighbourReference: "Neighbour or adjoining parcel",
    temporaryNeighbourHelp:
      "A reference to the land, not to the person: “next to parcel 41”, “opposite the school”.",
    temporaryNotes: "Observation",
    temporaryUseLocation: "Take my position",
    temporaryLocationHelp:
      "Your position only suggests where you are: it does not decide where the parcel is and does not place it on the map.",
    temporaryLocationCaptured: "Position taken",
    temporaryLocationDenied: "The phone gave no location permission. It is declared anyway.",
    temporaryLocationUnavailable: "No position was obtained. It is declared anyway.",
    temporaryDeclared: "Declared on this phone with reference {folio}.",
    temporaryStatePENDING_PUSH: "Saved on this phone",
    temporaryStateDECLARED: "Backed up on the server",
    temporaryStateSYNC_ERROR: "The server did not accept it",
    temporaryPendingCartography: "Cartography reviews it",
    temporaryDecisionNotHere:
      "This phone does not show what Cartography may have decided: it says what you declared. The decision is read on the desktop.",
    temporaryLinkedCaptures: "{count} interview(s) attached",
    temporaryLink: "Attach to a temporary parcel",
    temporaryLinkTitle: "Attach this interview to a temporary parcel",
    temporaryLinkBody:
      "Attaching does not submit the interview and consumes no assignment: it only says which parcel it belongs to. You can keep editing the draft.",
    temporaryLinkReason: "Why it belongs here",
    temporaryLinkReasonHelp: "At least four characters. Cartography reads it beside the interview.",
    temporaryLinkNone:
      "You have not declared any temporary parcel on this phone yet. Declare one first in My work.",
    temporaryLinkSaved: "Attachment saved on this phone. It is sent at the next synchronisation.",
    temporaryLinkStatePENDING_PUSH: "Attachment pending upload",
    temporaryLinkStateRECORDED: "Attachment backed up on the server",
    temporaryLinkStateSYNC_ERROR: "The server did not accept the attachment",
    draftSaveFailed:
      "The draft could not be saved on this phone. What you typed is still on screen: do not close the sheet, and try again.",
    submitOnDevice: "Submit on device",
    submittedOnDevice: "Submitted on this device. It stays pending until there is a signal.",
    readOnlyNotice:
      "This form was already submitted on the device. It is not edited here: a correction is a decision for the coordinator, not a silent change on a phone.",
    validationFailed: "Answers are missing or invalid: {details}",
    syncCentre: "Sync centre",
    pendingCommands: "Pending items",
    nothingPending: "Nothing pending. Everything captured is on the server.",
    queued: "Queued",
    attempts: "{count} attempt(s)",
    needsReview: "Need review",
    needsReviewBody:
      "Your local work was kept in full. The project coordinator has to resolve these.",
    lastSync: "Last sync: {when}",
    neverSynced: "This device has not synced yet.",
    /* Not "to sync": the number includes drafts, which no connection finishes (TD-187). */
    pendingCount: "{count} not closed",
    syncTabHeld: "Not closed ({count})",
    pendingOfTotal: "{pending} of {total} to complete",
    allSynced: "Everything synced",
    noPending: "Nothing pending",
    settings: "Settings",
    diagnostics: "Diagnostics",
    appVersion: "Application version: {version}",
    environment: "Environment: {environment}",
    localSchema: "Local schema: v{version}",
    pendingToSync: "Not closed on this phone: {count}",
    downloadedWork: "Downloaded work",
    formsCard: "This phone's forms",
    formsCardHint:
      "Questionnaires are downloaded when work arrives for a version this phone does not yet hold. If coordination corrected a sheet's name, fetch them again to see it. It deletes no draft, no unsent capture and no photograph.",
    formsRefresh: "Fetch the forms again",
    formsRefreshing: "Fetching the forms…",
    formsRefreshed: "Forms up to date with the server.",
    formsRefreshFailed:
      "The forms could not be fetched. Nothing on this phone was changed; try again with signal.",
    syncPendingMedia: "{count} photograph(s) still on the phone.",
    syncUnsentSurveys: "{count} finished sheet(s) not yet sent. They go on the next connection.",
    syncDraftSurveys:
      "{count} sheet(s) still to be completed on this phone. Waiting for a connection will not " +
      "finish them: open them in My work and complete them.",
    syncWithheldForMedia:
      "{count} response(s) are waiting for their visit's photograph to be delivered.",
    syncHeldForVisit: "{count} photograph(s) cannot be sent until their parcel's visit is started.",
    syncNeedsAttention:
      "{count} order(s) the server refused. Tell the coordinator: waiting will not clear them.",
    syncStaleGeneration:
      "The server says this work belongs to another database of the project. Nothing was sent and nothing was deleted: it is kept aside on this phone. Tell the coordinator before capturing anything else.",
    offlineWindowValid: "valid",
    offlineWindowExpiring: "expiring",
    offlineWindowExpired: "expired",
    diagnosticsPrivacy:
      "These diagnostics contain no answers, no identifiers of people and no credentials.",
    signOutBlocked:
      "{count} item(s) are not closed. Sync what is queued and finish the half-written sheets " +
      "before signing out: signing out erases the work stored on this device.",
    signOutHint: "Erases the session and the data stored on this device.",
    otherTechnicianTitle: "This phone is holding somebody else's work",
    otherTechnicianBlocked:
      "{count} item(s) of the previous technician are not closed. That person must sign in and " +
      "close them — sync the queue, finish the half-written sheets — before this phone can be " +
      "used by anybody else. Nothing has been erased.",
    otherTechnicianClearable:
      "Everything that was here is already on the server, so you can start clean. Continuing erases the previous download from this device.",
    otherTechnicianClear: "Start clean",
    otherTechnicianSignOut: "Sign out so the other person can sign in",
    offlineExpired:
      "The downloaded work expired. Connect to renew it; what you already captured is still stored and will sync.",
    offlineExpiring: "The downloaded work expires soon. Connect before going out to the field.",
    assignmentRevoked:
      "This assignment is no longer in your work on the server. What you captured here was kept, and the coordinator has to review it.",
    surveyUnavailable: "Form not available",
    /** The assignment names a questionnaire this phone does not hold yet. */
    surveyDefinitionMissing: "This sheet's questionnaire is missing",
    surveyDefinitionMissingBody:
      "This assignment belongs to an instrument this phone has not downloaded yet. Synchronise where there is signal and open it again. No other form is opened in its place: the answers would be stored against a questionnaire nobody asked.",
    surveyUnavailableBody: "Start the visit from the parcel to open the form.",
    parcelUnavailable: "Parcel not available",
    storageFailedTitle: "Local storage could not be opened",
    storageFailedBody:
      "EIA Field keeps field work encrypted on the device, and will not open it if it cannot encrypt it. What you have already captured is still stored: this is the opening, not your data.",
    /** What to do when the failure is transient. Never "reinstall". */
    storageFailedRetryBody:
      "This usually happens when the application is reopened right after being closed. Press Retry; if it still will not open, close the application completely — do not uninstall it — and come back in.",
    storageFailedRetry: "Retry",
    /** And what to do when it is not. */
    storageFailedNotEncryptedBody:
      "This installation cannot encrypt the local database, so the application stores nothing in it. Tell coordination: this needs the application installed from the installation file, not a preview.",
    noContext: "No further context",
    questions: "{count} questions",
    photo: "Photograph",
    addPhoto: "Add photograph",
    photoPending: "Photograph pending upload",
    photoUploaded: "Photograph synced",
    mediaPendingWarning:
      "The form was submitted, but {count} photograph(s) still have to upload. It is not complete on the server until they do.",
    localSurveyState: {
      NOT_STARTED: "Not started",
      DRAFT: "Draft on this device",
      READY_TO_SYNC: "Submitted on this device · pending sync",
      SYNCING: "Syncing",
      SYNCED: "Synced",
      SYNC_ERROR: "Sync error",
      CONFLICT: "Needs review",
    },
    conflictReason: {
      assignment_reassigned: "This assignment is no longer yours. Your local work was kept.",
      assignment_cancelled: "The assignment was cancelled. Your local work was kept.",
      survey_version_changed: "The questionnaire changed on the server after you downloaded it.",
      campaign_closed: "The campaign was closed.",
      submitted_server_side: "This form was already submitted on the server.",
    },
    /*
     * Keys carry no dots: lookup is by dotted path, so a segment containing one would be
     * unreachable. The command type is mapped to these names at the call site.
     */
    commandType: {
      visitStart: "Visit started",
      surveyUpsertDraft: "Form draft",
      surveySubmit: "Form submitted",
      visitFinish: "Visit closed",
      mediaDeclare: "Field photograph",
    },
  },
};
