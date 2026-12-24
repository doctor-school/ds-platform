# 012 — Content taxonomy scenarios
# Tags map every scenario to the flat EARS clauses in 012-requirements-en.md.
# This is a user-facing spec: admin journeys run through Playwright BDD against
# the real Refine → NestJS → Postgres stack. API/DB-only assertions run in Vitest e2e.

@host:admin
Feature: Operators maintain one retained taxonomy that every Academy surface can query

  Rule: An operator creates a standalone Expert and copies its public address

    @EARS-2 @EARS-19 @EARS-20 @happy
    Scenario: A standalone Expert retains its structured names and generated public link
      Given a platform_admin operator in the admin app
      When the operator opens the standalone Expert creation form
      Then the Expert form has no slug editor and explains its generated address
      When the operator saves unique Cyrillic Expert names without selecting a User
      Then the saved Expert detail retains those names as a draft with initials and no User
      And the Expert detail exposes its generated canonical public link without a slug editor
      When the operator copies the Expert public link
      Then the clipboard contains that exact generated public link

  Rule: An operator assigns and replaces a project curator

    @EARS-9 @EARS-17 @happy
    Scenario: A project roster keeps exactly one curator through an atomic replacement
      Given a platform_admin operator in the admin app
      When the operator creates a draft project and two draft Experts for its roster
      Then the project's Expert roster is empty and explains that links are retained
      When the operator assigns the first Expert as curator
      Then that Expert appears as the project's curator
      When the operator selects the second Expert while the curator seat is occupied
      Then a second curator role is unavailable and the Admin directs the operator to replace the curator
      When the operator adds the second Expert as a member
      Then direct promotion of that member to curator is unavailable
      When the operator replaces the curator with that member
      Then the replacement Expert is the only curator and the former curator remains a member

  Rule: An operator authors a project Expert relationship from the Expert detail

    @EARS-9 @EARS-22 @happy
    Scenario: Expert-side authoring creates one retained member relationship visible from both endpoints
      Given a platform_admin operator in the admin app
      When the operator creates a draft project and draft Expert for Expert-side relationship authoring
      And the operator opens the Expert's projects and links that project as a member
      Then the Expert's projects show that member relationship and record its identity
      When the operator opens the authored project's Expert roster
      Then the project roster shows the same member relationship identity exactly once
      When the operator returns to the authored Expert's projects
      Then the Expert's projects still show the same member relationship identity exactly once

  Rule: An operator restores a retired project Expert relationship

    @EARS-9 @EARS-14 @happy
    Scenario: A retired project Expert relationship returns as the same retained row
      Given a platform_admin operator in the admin app
      When the operator creates a draft project and draft Expert for relationship restoration
      And the operator links that Expert to the project as a member
      Then the project roster shows that member and records the relationship identity
      When the operator retires that project Expert relationship
      Then the active project roster is empty and the retired relationship is hidden
      When the operator reveals retired project Expert relationships
      Then that retired relationship appears with the same identity
      When the operator restores that project Expert relationship
      Then the active relationship returns with the same identity
      When the operator opens the Expert's projects
      Then the restored project appears as a member relationship with Expert-side authoring available

  Rule: An operator cannot restore a retired curator relationship into an occupied seat

    @EARS-9 @EARS-14 @EARS-16 @failure
    Scenario: A retired curator relationship stays retired while another Expert holds the curator seat
      Given a platform_admin operator in the admin app
      When the operator creates a draft project and two draft Experts for an occupied curator restoration
      And the operator links the first Expert as curator and records that relationship identity
      When the operator retires that curator relationship
      And the operator assigns the second Expert as curator
      Then the project roster shows only the second Expert as active curator
      When the operator opens the first Expert's projects
      And the operator reveals retired project Expert relationships
      Then the retired curator relationship keeps the recorded identity
      And restoring that curator relationship is unavailable while the seat is occupied
      And the Admin directs the operator to replace the current curator

  Rule: Remaining taxonomy contract scenarios

    Background:
      Given every 012 mutation records one globally reserved retained idempotency row
      And the sixteen legacy event_speakers rows are re-created by hand as event_experts links after the cutover release is deployed
      And the admin app is running with an MFA-verified platform_admin session
      And projects, experts, topics, partners and all five joins use restrictive foreign keys
      And public reads default to published entities and active non-deleted joins
      And Stage A has been approved before any taxonomy admin UI slice starts

    @EARS-1 @EARS-2 @EARS-3 @EARS-4 @happy
    Scenario Outline: Each entity kind is authored as its own retained draft resource
      When the operator creates a <kind> with its required display fields and no slug input
      Then one <table> row is created in draft with stable id, canonical generated slug and version 1
      And the same row appears in that Refine resource list and detail
      And editing it updates that row rather than creating a content copy

      Examples:
        | kind    | table    |
        | project | projects |
        | expert  | experts  |
        | topic   | topics   |
        | partner | partners |

    @EARS-2 @happy
    Scenario: An Expert may exist without a User
      Given a draft Expert with family name given name professional role credentials affiliation and bio but no photo
      When the operator saves the expert without selecting a platform user
      Then the expert is saved successfully
      And its admin preview uses deterministic initials instead of fabricating a photo
      And no user link or parallel expert type is created

    @EARS-1 @EARS-2 @EARS-4 @happy
    Scenario Outline: Every public taxonomy image crosses one shared normalizer
      Given a valid <kind> image contains EXIF XMP GPS an original filename and ancillary metadata
      When the operator uploads it with a canonical UUID Idempotency-Key
      Then the #1283 shared component applies orientation converts to sRGB and re-encodes one still frame to canonical WebP with the pinned codec build profile version and exact options
      And stored MIME and the request fingerprint are derived from those canonical output bytes and profile version
      And only the normalized object is stored under a server-generated key
      And no original bytes filename location or ancillary metadata reaches object storage or CDN

      Examples:
        | kind          |
        | project cover |
        | expert photo  |
        | partner logo  |

    @EARS-1 @EARS-2 @EARS-4 @EARS-17 @failure
    Scenario Outline: A committed media replacement or clear retains its old-reference cleanup obligation
      Given a taxonomy row references an old normalized <kind> object with versions derivatives and a CDN key
      When a valid <operation> commits and immediate old-object deletion is unavailable
      Then the same database transaction changes or clears the media ref and inserts an active pending retained media_cleanup_jobs row for the old key
      And the successful content mutation is not rolled back or mistaken for record-scoped new-upload cleanup
      When the leased cleanup worker retries after storage recovers
      Then a newer fenced lease epoch rechecks that the old object is unreferenced deletes every version and derivative and purges or invalidates the CDN key
      And matching-owner completion sets expired completed and deleted_at while clearing raw keys entity linkage lease and error content
      And it retains only job id cleanup kind outcome and timestamps as the non-content remainder
      And the audited domain ref change exists while the technical cleanup row is covered by the explicit feature-010 exclusion parity guard

      Examples:
        | kind          | operation         |
        | project cover | replacement       |
        | expert photo  | mediaAction clear |
        | partner logo  | replacement       |

    @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-7 @EARS-18 @happy
    Scenario: Authoring controls expose the server contract without masks
      When the operator opens each taxonomy form and the event expert editor
      Then every input-mask declaration is none because no field is a fixed-format identifier
      And text and textarea fields trim input and show their character limits
      And no form exposes a slug input while detail exposes Copy public link
      And partner website uses a URL control that accepts only absolute HTTPS input
      And event expert position is an integer control from 0 through 32767 with step 1
      And media controls declare JPEG, PNG and WebP plus size and decoded-dimension limits

    @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-7 @EARS-16 @failure
    Scenario Outline: Malformed authoring input is rejected before mutation or upload
      Given a <kind> authoring request
      When the operator submits <invalid_input>
      Then the request is refused with 400 <error_code> Problem Details
      And no row, media object or audit record changes

      Examples:
        | kind    | invalid_input                                  | error_code        |
        | project | a missing title                                | VALIDATION_FAILED |
        | project | a title longer than 160 characters             | VALIDATION_FAILED |
        | project | any client-supplied slug                       | VALIDATION_FAILED |
        | expert  | a blank family or given name                   | VALIDATION_FAILED |
        | expert  | a bio longer than 4000 characters              | VALIDATION_FAILED |
        | topic   | a missing title                                | VALIDATION_FAILED |
        | partner | a blank title                                  | VALIDATION_FAILED |
        | partner | an HTTP rather than HTTPS website              | VALIDATION_FAILED |
        | project | a GIF cover                                    | MEDIA_INVALID     |
        | expert  | a photo larger than 10 MiB                     | MEDIA_INVALID     |
        | partner | a logo wider than 6000 decoded pixels          | MEDIA_INVALID     |
        | project | an image containing more than 25 aggregate decoded megapixels | MEDIA_INVALID |
        | project | an animated APNG                               | MEDIA_INVALID     |
        | expert  | an animated WebP                               | MEDIA_INVALID     |
        | partner | an image whose decoder reports two frames      | MEDIA_INVALID     |
        | event   | an event expert role longer than 80 characters | VALIDATION_FAILED |
        | event   | event expert position 32768                    | VALIDATION_FAILED |

    @EARS-1 @EARS-2 @EARS-4 @EARS-17 @happy
    Scenario Outline: Media-capable entities use one exact request shape
      Given the operator is creating or editing a <kind>
      When the request uses <request_shape> with a new Idempotency-Key
      Then the server accepts the request shape without accepting a client storage key
      And exactly one retained entity mutation and domain audit row commit

      Examples:
        | kind    | request_shape                                                                  |
        | project | application/json without a binary                                              |
        | project | multipart/form-data with one JSON payload and one kind-specific cover file    |
        | expert  | application/json without a binary                                              |
        | expert  | multipart/form-data with one JSON payload and one kind-specific photo file    |
        | partner | application/json without a binary                                              |
        | partner | multipart/form-data with one JSON payload and one kind-specific logo file     |


    @EARS-1 @EARS-2 @EARS-4 @EARS-16 @EARS-17 @failure
    Scenario: Object-storage failure has an exact replayable outcome
      Given a valid media upload owns a fresh idempotency record
      When object storage refuses the PUT
      Then the server returns 503 MEDIA_STORAGE_UNAVAILABLE Problem Details
      And no taxonomy entity relationship or domain audit row changes
      And the same key and fingerprint replay that 503 outcome without another PUT

    @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-20 @failure
    Scenario Outline: Every taxonomy slug is system-owned
      Given the operator authors a <kind>
      When create or update includes any client slug
      Then it returns 400 VALIDATION_FAILED with no mutation
      And normal authoring generates a stable collision-safe non-UUID slug
      And detail exposes Copy public link rather than a slug editor
      Examples:
        | kind    |
        | project |
        | expert  |
        | topic   |
        | partner |

    @EARS-2 @EARS-16 @failure
    Scenario: A removed expert keeps its slug so the old public URL cannot resolve to someone else
      Given a published-history expert owns slug alpha
      When editorial removal commits
      Then the retained row keeps slug alpha while clearing descriptive values
      And no later generated slug may reuse alpha

    @EARS-2 @EARS-16 @happy
    Scenario: Structured Expert and speaker link values are audited
      When Expert fields or an event_experts link created during the manual cutover change
      Then structured names role position and the acting operator are audited as ordinary taxonomy mutations
      And only idempotency_keys and media_cleanup_jobs are parity-tested technical audit exclusions

    @EARS-2 @EARS-8 @EARS-14 @EARS-16 @EARS-17 @failure
    Scenario: Editorial removal clears an expert without deleting the row and cannot be undone
      Given a published Expert has family name given name patronymic professional role credentials affiliation bio and photo
      And the operator confirms the removal action with the expert If-Match and a canonical UUID Idempotency-Key
      When the removal transaction commits
      Then the experts row keeps its stable id slug and first_published_at with status retired and non-null deleted_at and content_removed_at
      And family_name given_name patronymic professional_role credentials affiliation bio and photo_file_id are null rather than sentinel text
      And the admin renders the fixed label instead of a stored placeholder
      And every incident event_experts and project_experts row is retired and event_experts role is cleared
      And one active pending media_cleanup_jobs row releases the old photo object and CDN key
      And ordinary feature-010 audit rows record each affected table
      And the admin exposes no restore control for the removed expert
      When the operator attempts restore with current headers
      Then the server returns 409 CONTENT_REMOVED Problem Details without changing a row media object or audit record

    @EARS-2 @EARS-5 @EARS-9 @EARS-16 @EARS-17 @failure
    Scenario Outline: Editorial removal resolves every published sole-curator project atomically
      Given the removal subject is sole eligible curator of a published project
      And the operator supplies the resolution <resolution>
      When removal races curator replacement or project publication under the shared expert-to-project lock order
      Then <committed_project_result>
      And no committed published project has the removed or retired subject as its curator
      And a losing concurrent command revalidates or retries without an invalid intermediate state

      Examples:
        | resolution                   | committed_project_result                                                        |
        | eligible replacement expert | the project stays published with exactly that one eligible replacement curator |
        | retire project               | the project is retired and absent from catalog and direct detail with joins kept |

    @EARS-2 @EARS-16 @failure
    Scenario: A removal that cannot resolve a sole-curator project changes nothing
      Given the removal subject is sole eligible curator of a published project
      And the supplied replacement expert is retired, draft or the subject itself
      When the operator submits the removal
      Then the server returns 409 PUBLISHED_PROJECT_REQUIRES_CURATOR Problem Details
      And no expert value join lifecycle media job or audit row changes

    @EARS-5 @happy
    Scenario Outline: A complete entity publishes through a publish-safe allow-list
      Given a complete draft <kind> under its exact field matrix
      And when the kind is project exactly one active curator is a published non-retired expert
      When the operator publishes the <kind>
      Then its status becomes published and deleted_at stays null
      And its public detail returns only the <kind> allow-list with CDN media URLs
      And no storage key or admin-only field is returned

      Examples:
        | kind    |
        | project |
        | expert  |
        | topic   |
        | partner |

    @EARS-5 @EARS-16 @failure
    Scenario Outline: Missing kind-specific fields prevent publication with field errors
      Given a draft <kind> is missing <required_field>
      When the operator attempts to publish the <kind>
      Then the request is refused with 409 PUBLISH_REQUIREMENTS_NOT_MET Problem Details
      And the problem identifies <required_field>
      And the entity remains draft with first_published_at null

      # A project's full publish requirement set (title, description, at least one result,
      # the stage note of a soon project, the curator) is owned by 030 EARS-6.
      Examples:
        | kind    | required_field                                |
        | project | description                                   |
        | expert  | both the professional role and the credentials |

    @EARS-1 @EARS-2 @EARS-5 @EARS-16 @EARS-17 @failure
    Scenario Outline: A published entity cannot be edited into an incomplete projection
      Given a published <kind> at a current version with <required_field> populated
      When the operator PATCHes <required_field> to null with the target If-Match and a new Idempotency-Key
      Then the request is refused with 409 PUBLISH_REQUIREMENTS_NOT_MET Problem Details
      And the problem identifies <required_field>
      And the stored value and version remain unchanged
      And no domain audit row is written

      # The edit-of-a-published-project refusal for every project requirement is owned by 030 EARS-6.
      Examples:
        | kind    | required_field                                        |
        | project | description                                           |
        | expert  | the only one of the professional role and credentials |

    @EARS-2 @EARS-5 @happy @rule @proof:api
    Scenario: A published Expert without an affiliation or a bio accepts a photo
      Given a published Expert has a name and credentials but no affiliation and no bio
      When the operator saves a new photo with the target If-Match and a new Idempotency-Key
      Then the save succeeds and the Expert stays published

    @EARS-5 @EARS-8 @happy @rule @proof:unit
    Scenario: The event page names the position of an Expert without credentials
      Given a published Expert with a professional role and no credentials speaks at a published event
      When a visitor reads the event speakers
      Then the Expert's credentials line carries the professional role

    @EARS-8 @rule @proof:unit
    Scenario: The event page does not repeat a position the caption already says
      Given a published Expert with a professional role and no credentials
      And the caption of the Expert's link to a published event is the same text in another letter case
      When a visitor reads the event speakers
      Then the caption stands above the name and the credentials line is empty

    @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-5 @happy
    Scenario Outline: Optional fields and empty relationship collections do not block publication
      Given a complete draft <kind> with <empty_or_optional_state>
      When the operator publishes the <kind>
      Then publication succeeds and the public detail is available without authentication
      And no missing relationship, media or website value is fabricated

      # A project publishes only with at least one result (030 EARS-6).
      Examples:
        | kind    | empty_or_optional_state                                                    |
        | project | one eligible curator and one result but zero events, partners and no cover |
        | expert  | zero events and projects and no photo                                      |
        | expert  | a professional role but no credentials, affiliation or bio                 |
        | expert  | credentials but no professional role, affiliation or bio                   |
        | topic   | zero events                                                                |
        | partner | zero projects and no logo or website                                       |

    @EARS-5 @failure
    Scenario Outline: A project without one eligible curator cannot publish
      Given a complete draft project with <curator_state>
      When the operator attempts to publish the project
      Then the request is refused with 409 PUBLISH_REQUIREMENTS_NOT_MET Problem Details
      And the problem identifies the curator field, as 030 EARS-6 reports every publish blocker together
      And the project remains draft

      Examples:
        | curator_state                       |
        | no curator                          |
        | two active curators                 |
        | one curator whose expert is draft   |
        | one curator whose expert is retired |

    @EARS-7 @EARS-8 @happy
    Scenario: Speaker authoring and projection use only event_experts
      Given the legacy migration has cut over
      When the operator links an Expert with an event-specific role and position
      Then one active event_experts row stores that relation
      And every public speaker surface reads the same ordered eligible event_experts
      And no free-text speaker or legacy fallback is accepted


    @EARS-5 @EARS-7 @EARS-8 @EARS-13 @EARS-16 @EARS-17 @failure
    Scenario Outline: Every speaker-visibility mutation shares the event serialization boundary
      Given an event whose current visible speaker slots are valid
      And <visibility_setup>
      When <visibility_change> races with <competing_write>
      Then event-expert writes lock every affected expert before every affected parent event in canonical order
      And exactly one conflicting command commits
      And the loser revalidates and returns 409 SPEAKER_POSITION_OCCUPIED Problem Details
      And every committed public projection has at most one visible row per position
      And the losing command writes no domain or audit mutation

      Examples:
        | visibility_setup                                               | visibility_change                       | competing_write                           |
        | two eligible unpaired experts are not yet linked               | link the first expert at position 3     | link the second expert at position 3      |
        | one eligible expert is linked at position 3                     | move that relation to position 4        | link another expert at position 4         |
        | one retired event_experts relation retains position 3           | restore that relation                   | link another expert at position 3         |
        | a draft expert is linked at position 3 and another is unpaired  | publish the linked expert               | link the other expert at position 3       |

    @EARS-9 @happy
    Scenario: Project experts carry curator or member roles in both directions
      Given a project has one active curator
      When the operator links another expert as member
      Then project-to-experts and expert-to-projects return both links with their roles
      And a second active curator is refused by the database-backed constraint

    @EARS-9 @EARS-17 @happy
    Scenario: A published project's curator is replaced atomically
      Given a published project has one eligible curator and one eligible member
      And the operator holds the current project ETag
      When the operator replaces the curator with that member and a new Idempotency-Key
      Then one transaction demotes the former curator to member before promoting the replacement
      And an immediate uniqueness failure during promotion rolls the whole transaction back to the former curator
      And the project remains published with exactly one eligible curator at every committed state
      And the project and both affected relationship versions increment
      And one attributed audit row exists for each changed retained row

    @EARS-9 @EARS-13 @EARS-16 @EARS-17 @failure
    Scenario: Curator replacement and candidate-expert retirement preserve eligibility under a race
      Given a published project has one eligible curator and an eligible member selected as replacement
      And replacement carries the current project ETag while retirement carries the current candidate-expert ETag
      When replacing the curator with that candidate races with retiring the candidate expert
      Then both commands use the shared expert-first and project-second lock order
      And exactly one command commits
      And the loser revalidates and returns 409 PUBLISHED_PROJECT_REQUIRES_CURATOR Problem Details
      And the project remains published with exactly one active curator whose expert is published and non-retired
      And only the committed command writes its domain and audit mutations

    @EARS-5 @EARS-9 @EARS-16 @EARS-17 @failure
    Scenario: Project publication restarts when its optimistically discovered curator changes
      Given project publication discovered one eligible curator before locking
      And the curator relation changes before the expert-first lock set is acquired
      When publication reaches post-lock revalidation
      Then it returns 412 PRECONDITION_FAILED without locking a newly discovered expert after the project
      And no project status version or audit row changes
      And a retry rediscovers and locks the complete expert set before the project

    @EARS-9 @EARS-13 @EARS-16 @failure
    Scenario Outline: A published project's sole eligible curator cannot be invalidated directly
      Given a published project has exactly one eligible curator
      When the operator attempts to <invalidating_action>
      Then the request is refused with 409 PUBLISHED_PROJECT_REQUIRES_CURATOR Problem Details
      And the project, expert and every relationship keep their status, role, version and deleted_at
      And no audit row is written

      Examples:
        | invalidating_action                    |
        | retire the curator expert              |
        | retire the curator relationship        |
        | demote the curator relationship        |
        | replace the curator with a draft expert |
        | replace the curator with a retired expert |

    @EARS-10 @happy
    Scenario: Project and partner are linked without leaking commercial data
      Given a published project and several published partners
      When the operator creates their project_partners links and marks one isPrimary
      Then every eligible link appears in project-to-partners and partner-to-projects with the same isPrimary flag
      And the public project entity and summary embed exactly that PublicPartnerSummary as primaryPartner
      And the public partner contains only id, slug, title, logo URL and website URL
      When another active link is marked primary without clearing the first in the same transaction
      Then the request returns 409 RELATIONSHIP_CONFLICT and the original primary remains unchanged

    @EARS-11 @happy
    Scenario: Event topics are curated and independent from specialties
      Given an event has specialties "cardiology" and "therapy"
      And a non-retired curated topic exists
      When the operator selects that topic on the event form
      Then one event_topics row is active and both directions return it
      And the specialties array remains byte-for-byte unchanged
      And the event form offers no inline topic creation control

    @EARS-12 @happy
    Scenario Outline: Every public relationship direction uses the canonical cursor envelope
      Given published endpoints joined by an active <join>
      When a public caller reads <forward> and <reverse> with a bounded limit
      Then each response has data and pagination with nextCursor and hasMore
      And following nextCursor returns no duplicate logical pair
      And the records come from the authored rows

      Examples:
        | join             | forward                  | reverse                  |
        | event_projects   | event-to-projects        | project-to-events        |
        | event_experts    | event-to-experts         | expert-to-events         |
        | project_experts  | project-to-experts       | expert-to-projects       |
        | project_partners | project-to-partners      | partner-to-projects      |
        | event_topics     | event-to-topics           | topic-to-events           |

    @EARS-8 @EARS-12 @happy
    Scenario Outline: Every public relationship route returns its exact item DTO
      Given a publicly eligible source and related endpoint for <route>
      When a zero-auth caller reads that relationship collection
      Then each item is exactly <item_dto>
      And no join id, lifecycle status, storage key or admin-only field is present

      Examples:
        | route                | item_dto                                                    |
        | event-to-projects    | PublicProjectSummary                                        |
        | project-to-events    | PublicEventSummary                                          |
        | event-to-experts     | PublicExpertSummary plus role and position                  |
        | expert-to-events     | PublicEventSummary plus role and position                   |
        | project-to-experts   | PublicExpertSummary plus curator-or-member role             |
        | expert-to-projects   | PublicProjectSummary plus curator-or-member role            |
        | project-to-partners  | PublicPartnerSummary plus isPrimary                         |
        | partner-to-projects  | PublicProjectSummary plus isPrimary                         |
        | event-to-topics      | PublicTopicSummary                                          |
        | topic-to-events      | PublicEventSummary                                          |

    @EARS-10 @EARS-12 @happy
    Scenario: Base project and expert DTOs carry the exact reusable card fields
      Given published eligible project expert and primary-partner rows
      When zero-auth callers read project and expert base list detail and relationship routes
      Then PublicProject is exactly id slug title description coverUrl and nullable primaryPartner
      And PublicProjectSummary is exactly id slug title description coverUrl and nullable primaryPartner
      And no project read carries a kind, because a project's outputs are its 030 results
      And PublicExpert is exactly id slug name professionalRole credentials affiliation bio photoUrl and initials
      And PublicExpertSummary is exactly id slug name professionalRole credentials affiliation and photoUrl
      And optional URLs are present with null while lifecycle storage and admin fields are absent

    @EARS-12 @failure
    Scenario Outline: A non-public endpoint or retired join cannot leak through traversal
      Given a relationship whose <hidden_part> is not publicly eligible
      When a public caller reads either direction
      Then the hidden relation is absent
      And a direct public detail for a draft, retired or unknown taxonomy id has the same 404 RESOURCE_NOT_FOUND body

      Examples:
        | hidden_part       |
        | taxonomy endpoint |
        | join              |

    @EARS-10 @EARS-12 @happy
    Scenario: Base taxonomy routes remain executable without future surface aggregates
      Given a published project and expert each have several eligible relationships
      When a zero-auth caller reads the 012 base project and expert collections and their relationship routes
      Then project and expert items contain only their exact base or enriched-summary fields
      And every relationship route keeps its own cursor envelope and bounded query
      And contentCount team filteredCount and totalCount are absent because later features own those surface projections

    @EARS-13 @happy
    Scenario: Retirement is previewed and changes no related lifecycle state
      Given a published expert linked to current public events and projects only as a member rather than their sole curator
      When the operator requests lifecycle impact for transition retire
      Then the admin shows every affected public row with its kind id title slug and current lifecycle status, the current version and a signed opaque impactToken
      When the operator confirms retire with that If-Match, Lifecycle-Impact-Token and a new Idempotency-Key
      Then the expert becomes retired with deleted_at set and version incremented
      And every expert row, join and foreign key remains stored
      And no linked event, project or join changes status

    @EARS-14 @happy
    Scenario: A retained entity and relation restore under the same stable identities
      Given a retired entity and retired relationship are visible through includeRetired and direct admin detail
      When the operator previews transition restore for each target
      Then each preview shows the surfaces that restore would add as rows with kind id title slug and current lifecycle status, and its signed impactToken
      When the operator restores each with its current If-Match, matching Lifecycle-Impact-Token and a new Idempotency-Key
      Then the entity is draft with deleted_at null
      And the relationship is active with deleted_at null
      And their ids and historical relationships are unchanged
      And no Delete route or Delete control exists

    @EARS-15 @happy
    Scenario: Admin lists search and page while excluding retained rows by default
      Given active, draft and retired taxonomy rows exist
      When the operator searches title, name or slug and changes page and page size
      Then the Refine table returns the matching bounded page and total
      And retired rows appear only after an explicit status or includeRetired filter
      And retired rows never appear in a new-link selector
      And an empty page is a successful empty response

    @EARS-2 @EARS-15 @happy
    Scenario: Expert-name search is trigram indexed rather than a full-roster scan
      Given pg_trgm indexes cover family_name given_name patronymic and system slug
      And the handler trims and NFKC-normalizes the query before matching
      When admin search requests a partial case-insensitive name
      Then the ILIKE predicate uses that index and returns the bounded matching page and total
      And no route loads the full expert roster into application code to filter it
      When an expert is editorially removed
      Then its cleared structured names are absent from every search result while the retained row stays addressable by id

    @EARS-16 @failure
    Scenario Outline: Authorization and protocol failures are exact Problem Details
      Given the request condition is <condition>
      When the caller invokes the corresponding taxonomy route
      Then the response is <status> <error_code> application/problem+json
      And the body contains a traceId and no hidden lifecycle or database detail

      Examples:
        | condition                                             | status | error_code                           |
        | no dedicated admin session                            | 401    | ADMIN_SESSION_REQUIRED                |
        | only a doctor portal cookie                           | 401    | ADMIN_SESSION_REQUIRED                |
        | an admin session without verified MFA                 | 401    | ADMIN_SESSION_REQUIRED                |
        | missing or mismatched CSRF on a mutation              | 401    | ADMIN_SESSION_REQUIRED                |
        | an inactive missing or mismatched provider session   | 401    | ADMIN_SESSION_REQUIRED                |
        | an active provider session whose current role was revoked | 403 | PLATFORM_ADMIN_REQUIRED             |
        | invalid cursor                                        | 400    | CURSOR_INVALID                        |
        | unknown or ineligible public source                   | 404    | RESOURCE_NOT_FOUND                    |
        | duplicate retained pair                               | 409    | RELATIONSHIP_CONFLICT                 |
        | duplicate retained slug                               | 409    | SLUG_CONFLICT                         |
        | invalid lifecycle transition                          | 409    | INVALID_TRANSITION                    |
        | malformed authoring field                             | 400    | VALIDATION_FAILED                     |
        | malformed or non-canonical idempotency UUID           | 400    | IDEMPOTENCY_KEY_INVALID               |
        | invalid media binary                                  | 400    | MEDIA_INVALID                         |
        | ambiguous media input                                 | 400    | MEDIA_INPUT_CONFLICT                  |
        | unsupported media request content type                | 415    | UNSUPPORTED_MEDIA_TYPE                |
        | unavailable object storage                            | 503    | MEDIA_STORAGE_UNAVAILABLE             |
        | incomplete publish projection                         | 409    | PUBLISH_REQUIREMENTS_NOT_MET          |
        | restore of an editorially removed expert              | 409    | CONTENT_REMOVED                       |
        | published curator invalidation                        | 409    | PUBLISHED_PROJECT_REQUIRES_CURATOR    |
        | occupied combined speaker slot                        | 409    | SPEAKER_POSITION_OCCUPIED             |
        | live idempotency owner exceeded bounded waiter time   | 409    | IDEMPOTENCY_REQUEST_IN_PROGRESS       |
        | missing If-Match on a conditional method              | 428    | PRECONDITION_REQUIRED                 |
        | stale If-Match on a non-lifecycle method              | 412    | PRECONDITION_FAILED                   |
        | missing lifecycle impact token                        | 428    | LIFECYCLE_IMPACT_REQUIRED             |
        | stale lifecycle impact token                          | 412    | LIFECYCLE_IMPACT_STALE                |

    @EARS-16 @EARS-17 @failure
    Scenario: The platform_admin guard precedes every mutation side effect
      Given the dedicated admin session carries its fingerprint verified MFA and the caller's roles
      When an otherwise valid mutation passes local session fingerprint MFA and CSRF checks
      Then the route guard requires platform_admin on that session before request validation idempotency normalization upload and handler entry
      And a session without that role is refused with 403 PLATFORM_ADMIN_REQUIRED and zero side effect
      And no per-mutation identity-provider call or second role is involved


    @EARS-16 @EARS-17 @failure
    Scenario Outline: Conditional mutation methods require the exact relevant ETag
      Given an otherwise valid <method> request with every other required header
      When it omits <required_etag>
      Then the server returns 428 PRECONDITION_REQUIRED Problem Details
      And no domain or audit mutation occurs

      Examples:
        | method          | required_etag |
        | PATCH           | target ETag   |
        | publish         | target ETag   |
        | retire          | target ETag   |
        | restore         | target ETag   |
        | remove-content  | target ETag   |
        | replace-curator | project ETag  |


    @EARS-17 @failure
    Scenario: One idempotency UUID is globally reserved across actors routes and expiry
      Given actor A owns an active globally unique key for one route and exact fingerprint
      When actor B tries the same UUID on the same or another route
      Then actor B receives 409 IDEMPOTENCY_KEY_REUSED and cannot see actor A response
      When the record passes 24 hours and clears actor route request and response content
      And actor A or actor B tries that UUID again
      Then the permanently retained key still returns 409 IDEMPOTENCY_KEY_REUSED before fingerprint comparison
      And no retained actor identifier method route payload or response is needed to enforce the reservation


    @EARS-17 @failure
    Scenario Outline: An idempotency key cannot authorize different semantic input
      Given an active Idempotency-Key has completed for one actor and complete request fingerprint
      When that actor repeats the key with <changed_input>
      Then the server returns 409 IDEMPOTENCY_KEY_REUSED Problem Details
      And no domain row, media reference or audit row changes

      Examples:
        | changed_input                                      |
        | a different canonical payload                      |
        | a different concrete target id                     |
        | the same JSON with different raw source bytes even if canonical output would match |
        | the same raw source with a different normalized profile or output digest |
        | the same payload with a different If-Match         |
        | the same payload with a different lifecycle token  |

    @EARS-16 @EARS-17 @failure
    Scenario: A live idempotency owner gives concurrent waiters a bounded response
      Given one owner holds a renewable idempotency lease and remains processing
      When a same-fingerprint waiter has waited for 2 seconds without completion
      Then the waiter returns 409 IDEMPOTENCY_REQUEST_IN_PROGRESS with Retry-After 1
      And it performs no upload, domain or audit mutation

    @EARS-16 @EARS-17 @failure
    Scenario Outline: A pre-normalization crash cannot let takeover change media input
      Given auth key and content type passed and the bounded raw file was hashed without normalization upload domain or audit work
      And one record transaction bound path query canonical JSON raw source digest byte length media profile If-Match and lifecycle token
      And owner A crashed before normalization
      When owner B retries the same key with <retry_input>
      Then <outcome>

      Examples:
        | retry_input                                  | outcome                                                                 |
        | the exact bound raw and non-file input       | B may win a newer lease epoch normalize bind the final digest and resume |
        | different raw bytes or any non-file input    | B receives 409 IDEMPOTENCY_KEY_REUSED before normalization or upload    |

    @EARS-17 @failure
    Scenario: Request takeover fences a paused media owner from domain commit
      Given request owner A at lease_epoch 7 received a PUT capability expiring with its lease and paused after PUT before domain commit
      When its 60-second request lease expires and request owner B wins the CAS at lease_epoch 8
      Then B first re-hashes and verifies the immutable raw and non-file binding then HEADs and verifies the normalized digest and reuses that exact unreferenced object or uploads with a new epoch-scoped capability and If-None-Match only if absent
      When A resumes and attempts record completion with owner A epoch 7 and purpose request
      Then its fencing update affects zero rows and the same transaction rolls back every domain and audit write
      And B alone may commit one completed domain mutation and audit result

    @EARS-16 @EARS-17 @failure
    Scenario Outline: Every deterministic post-record refusal is fenced and replayed exactly
      Given one request owner holds an active idempotency record at a current lease_epoch
      When post-lock handling deterministically returns <status> <error_code>
      Then owner epoch and purpose conditionally complete that exact status body and allowed headers
      And no refused domain or domain-audit mutation commits
      When the same actor repeats the complete fingerprint with that key after underlying state changes
      Then the original refusal is replayed without re-executing the handler

      Examples:
        | status | error_code                           |
        | 409    | PUBLISHED_PROJECT_REQUIRES_CURATOR   |
        | 409    | SPEAKER_POSITION_OCCUPIED            |
        | 412    | PRECONDITION_FAILED                  |
        | 412    | LIFECYCLE_IMPACT_STALE               |

    @EARS-17 @failure
    Scenario: An indeterminate provider or database fault remains takeover eligible
      Given a request owns an idempotency record but receives an unclassified provider timeout database disconnect or uncertain commit verdict
      When its transaction cannot prove a deterministic result
      Then it stores no terminal replay outcome and commits no domain or audit mutation
      And after lease expiry a new fenced request owner re-runs every post-lock precondition

    @EARS-17 @failure
    Scenario: Orphan cleanup uses a separate fenced lease and never enters the domain handler
      Given a request owner crashed after receiving an object-scoped PUT capability whose notAfter is no later than its request lease
      When the cleanup worker CAS-acquires purpose cleanup with a newer lease_epoch
      Then it checks domain references without invoking the taxonomy handler
      And it retains the deterministic locator and last write-authorization expiry
      And it does not finalize absence before that expiry plus documented maximum in-flight-write duration and clock-skew grace
      And after that quiescence boundary it deletes any unreferenced object and records cleanup outcome plus abandoned state
      And a stale request owner cannot complete under the cleanup epoch
      And a stale owner cannot obtain a later capability while an already in-flight PUT is visible before final locator clearing
      When a later same-fingerprint request acquires a newer purpose request epoch
      Then it re-uploads only if the object is absent and still produces at most one domain mutation

    @EARS-17 @failure
    Scenario: Idempotency expiry retains the row but minimizes cached content
      Given an active idempotency record has reached its 24 hour boundary
      When the expiry process runs
      Then the row is updated to expired with deleted_at set
      And cached response body headers request fingerprint file digest domain target lease owner purpose actor method and route are cleared
      And that database clearing succeeds while object storage is unavailable
      And no application path can replay the record after that commit
      And every prior upload capability is closed while the deterministic locator remains only through its quiescent cleanup obligation
      And only the permanently retained key status lifecycle timestamps and a temporary non-content cleanup locator or outcome remain
      And recurring cleanup retains the locator through authorization expiry plus in-flight and skew grace until no unreferenced object remains
      And a later request by any actor or route with that key returns 409 IDEMPOTENCY_KEY_REUSED even for the same fingerprint
      And the stable key cannot be reactivated, reused or physically deleted
      And no feature-010 audit row is expected for the explicitly allow-listed idempotency_keys or media_cleanup_jobs tables

    @EARS-13 @EARS-14 @EARS-16 @EARS-17 @failure
    Scenario Outline: A stale lifecycle preview cannot authorize a transition
      Given an operator previewed <transition> at version 4 and received its signed impactToken
      And another valid edit advanced the row to version 5
      When the operator confirms <transition> with If-Match version 4 and that Lifecycle-Impact-Token
      Then the server returns 412 LIFECYCLE_IMPACT_STALE Problem Details
      And no lifecycle state, relationship, media or domain audit row changes
      And the fenced idempotency record completes that exact 412 and same-key retry replays it
      And the admin reloads impact before asking for confirmation again

      Examples:
        | transition |
        | retire     |
        | restore    |

    @EARS-13 @EARS-14 @EARS-16 @EARS-17 @failure
    Scenario Outline: A signed lifecycle token cannot cross its exact authority boundary
      Given an operator has a current target ETag and a signed 15-minute lifecycle impact token
      When confirmation uses <token_abuse>
      Then the server returns 412 LIFECYCLE_IMPACT_STALE Problem Details
      And no lifecycle state relationship media or domain audit row changes
      And the fenced idempotency record completes that exact 412 and same-key retry replays it
      And the admin reloads impact before asking for confirmation again

      Examples:
        | token_abuse                                      |
        | a tampered signature                             |
        | a retire token for restore                       |
        | a valid token for another target                 |
        | a token after its 15-minute expiry               |

    @EARS-13 @EARS-14 @EARS-16 @EARS-17 @failure
    Scenario Outline: A dependency change invalidates lifecycle impact without advancing the target version
      Given an operator previewed <transition> and received its current target ETag and signed impactToken
      And after preview <dependency_change> while the target version stays unchanged
      When the operator confirms <transition> with that If-Match and Lifecycle-Impact-Token
      Then the server returns 412 LIFECYCLE_IMPACT_STALE Problem Details
      And a relationship command never locks its target before the applicable expert project or event dependencies
      And no target, relationship, media or domain audit row changes
      And the fenced idempotency record completes that exact 412 and same-key retry replays it
      And the admin reloads the complete lifecycle impact before asking again

      Examples:
        | transition | dependency_change                                      |
        | retire     | an incident retained relationship is added or restored |
        | retire     | an opposite endpoint changes public eligibility        |
        | restore    | an incident relationship is retired                    |
        | restore    | an opposite endpoint changes public eligibility        |

    @EARS-18 @happy
    Scenario: The approved Refine composition is implemented and re-confirmed live
      Given the design-system inventory and approved-registry research are recorded
      And the product owner confirmed the approved tabbed Refine compositions and researched design-system blocks as the admin Stage-A baseline
      When the taxonomy admin journey is driven on the live stand
      Then it uses design-system primitives with complete hover, active, focus, disabled and loading states
      And no Delete action or hand-built replacement control exists
      And create, link, reject, retire and restore states pass Playwright and axe at both breakpoints and themes
      And merge remains blocked until the product owner records the Stage-B confirmation

    @EARS-19 @happy
    Scenario: Expert authoring reads only eligible User options
      Given active Users include unlinked rows and rows linked to other retained Experts
      And the current Expert already links one User
      When the operator searches GET /v1/admin/experts/eligible-users with bounded paging and the current Expert id
      Then results are filtered by trimmed display name email or phone in stable display-name identifier and User-id order
      And another Expert's User is absent while the current Expert's linked User remains selectable
      And each option contains only User id nullable display name and a non-null identifier equal to email or otherwise phone
      And a phone-only User with no display name is searchable by phone and still has a readable identifier
      And an unmatched or escaped-wildcard search returns a successful empty page
      And a later ownership race is still decided by one committed link and one 409 USER_EXPERT_CONFLICT without name matching

    @EARS-20 @happy
    Scenario: Structured names and system-owned public links
      When the operator saves family name given name and optional patronymic
      Then the Expert display name is derived from those fields
      And no slug input is present or accepted by the API
      And Copy public link copies the generated canonical URL

    @EARS-20 @migration @failure
    Scenario: Existing Expert names are never inferred during structured-name migration
      Given the complete reviewed stable-id mapping covers every retained non-content-removed Expert
      When the structured-name migration runs
      Then each covered row keeps its id slug lifecycle state and relationships and receives only its reviewed family given and patronymic values
      And user_id remains null unless it was separately explicitly linked
      And an unexpected uncovered Expert aborts before any schema or row mutation
      And no whitespace split heuristic User match or review queue is used

    @EARS-22 @happy
    Scenario Outline: Every cross-link direction uses one idempotent command and row
      When the operator attaches a <relation> from the <endpoint> detail
      Then exactly one canonical retained join row exists
      And retrying from the opposite endpoint invokes the same idempotent relationship command
      And no duplicate row is created
      Examples:
        | relation        | endpoint |
        | event-project   | event    |
        | event-project   | project  |
        | event-expert    | event    |
        | event-expert    | expert   |
        | event-topic     | event    |
        | event-topic     | topic    |
        | project-expert  | project  |
        | project-expert  | expert   |
        | project-partner | project  |
        | project-partner | partner  |

    @EARS-24 @happy
    Scenario: The Tech Lead re-creates a legacy row by hand and it appears in the public projection
      Given the cutover release is deployed and the Tech Lead works from the mapping table approved by the Product Lead
      When the Tech Lead executes direct SQL statements via psql on data-prod that insert the missing Expert with family given and patronymic names and credentials taken from the fullest legacy regalia variant and an explicitly authored canonical slug that is unique across experts and status published with a non null first published at and one event_experts row with the per-event role and position
      Then exactly one retained canonical event_experts row exists for that event and Expert
      And the public event page speaker list shows that Expert at that position with that role
      And only a retained duplicate pair for this same event and Expert is refused
      And the feature-010 audit_row_change trigger records those statements with app.actor_sub naming the Tech Lead and app.source manual-dba
      And no admin Expert form no review queue no import script no admin migration screen and no matching heuristic takes part

    @EARS-24 @failure
    Scenario: The free-text speakers field is absent from the event contract after the cutover
      Given the cutover release is deployed
      When a client submits a free-text speakers field to event create or event update
      Then the request is rejected by the event Zod and OpenAPI contract
      And no legacy speaker row is written
      And speaker fields are absent from every admin write seam and from every public and admin read DTO

    @EARS-24 @happy
    Scenario: The cutover release removes the withdrawn machinery and the legacy speaker path in one migration
      Given the cutover release carries exactly one forward migration
      When the cutover release is deployed and its forward migration runs
      Then the speaker_migration_reviews table the speaker_migration_cutover singleton and both event_speakers triggers with their functions no longer exist
      And the event_experts legacy_speaker_id column its composite foreign key and its unique index no longer exist
      And event_speakers itself no longer exists
      And legacy_speaker_id is absent from the event-expert admin contract
      And the deploy rollback floor guard and its deploy hook and the migration fence suite are gone from the tree

  @EARS-27 @happy
  Scenario: The dictionary starts with the five seed kinds
    When the forward migration introducing event kinds has run
    Then exactly these kinds are published with these allowed formats:
      | kind          | allowed formats         |
      | Вебинар       | online                  |
      | Эфир          | online                  |
      | Конгресс      | offline, hybrid         |
      | Встреча клуба | online, offline, hybrid |
      | Мастер-класс  | offline, hybrid         |
    And every existing event references exactly one kind

  @EARS-29 @happy
  Scenario: The forward migration applies the reviewed row-by-row mapping
    Given the migration carries a reviewed mapping of every existing event id to a kind and an audience and of every existing project id to a default audience
    When the forward migration introducing the event kind and audience has run
    Then the Orthobio School project has the default audience doctors
    And the BBM.Academy and «Академия смыслов» projects have the default audience experts
    And the congress event has the kind «Конгресс» and the audience doctors
    And an online event of a doctors-audience project has the kind «Вебинар»
    And an online event of an experts-audience project has the kind «Эфир»
    And an event with no project has the audience its reviewed mapping row names, never one inferred by default
    And every existing event carries exactly one kind whose allowed formats include its format and exactly one audience

  @EARS-29 @failure
  Scenario: The forward migration aborts on an unmapped row
    Given an existing event or project whose id is absent from the reviewed mapping
    When the forward migration introducing the event kind and audience runs
    Then the migration aborts for explicit per-row review
    And no event or project is assigned a kind or an audience by inference

  Rule: Public relationship and audience reads

    @public-read-boundaries
    @EARS-12 @EARS-16 @happy
    Scenario: An eligible source with no eligible relations is distinct from an ineligible source
      Given one public source has no eligible related rows and another source is draft, retired or unknown
      When a zero-auth caller reads the same relationship direction for each source
      Then the eligible source returns 200 with empty data, null nextCursor and hasMore false
      And the ineligible source returns 404 RESOURCE_NOT_FOUND Problem Details

    @public-read-boundaries
    @EARS-29 @happy
    Scenario: The audience alone places an event on one storefront
      Given a published event with the audience doctors
      And a published event with the audience experts
      When the doctor storefront and the Academy read their events
      Then the doctors-audience event is read only by the doctor storefront
      And the experts-audience event is read only by the Academy

  Rule: Public canonical Expert projections

    @canonical-expert-reads
    @EARS-8 @happy
    Scenario: Canonical speaker ordering is deterministic
      Given active event_experts include published and draft Experts
      When the public speaker projection is read repeatedly
      Then only published non-retired Experts render
      And rows sort by position and stable relation id
      And repeated reads return the same order

    @canonical-expert-reads
    @EARS-8 @EARS-12 @happy
    Scenario: One canonical event-expert resolver feeds the event endpoint page and upcoming card
      Given an eligible event has ordered event_experts
      When its speakers endpoint, PublicEventPage and UpcomingBroadcastCard are read
      Then the endpoint and page return the same ordered Expert projection
      And the card returns the same order mapped to exactly name-only items
      And no surface reads legacy speakers or runs a second projection policy

    @canonical-expert-reads
    @EARS-24 @happy
    Scenario: The canonical resolver returns only event_experts after the cutover
      Given the cutover release is deployed
      When any public or admin surface reads the speaker projection of an event
      Then the canonical resolver returns only eligible event_experts ordered by position and stable relation id
      And it consults no legacy free-text speaker row and no legacy fallback
      And it infers no identity from a name

  Rule: Event-kind authoring and public reads

    @event-kind-public-reads
    @EARS-25 @happy
    Scenario: An editor adds an event kind in the admin
      Given a platform_admin signed in to the admin
      When the admin creates the event kind «Круглый стол» allowing the formats online and hybrid and publishes it
      Then one retained event_kinds row exists with a system-generated slug and the allowed formats online and hybrid
      And the row carries no storefront attribute
      And the same row renders on the event-kind list and detail

    @event-kind-public-reads
    @EARS-28 @happy
    Scenario: A new kind reaches the public reads with no code change
      Given the admin publishes a new event kind
      When the public kind list is read
      Then the new kind is listed as id, slug and title

    @event-kind-public-reads
    @EARS-28 @failure
    Scenario: A draft kind never reaches the public kind list
      Given the admin creates an event kind and leaves it a draft
      When the public kind list is read
      Then the draft kind is not listed

  Rule: Event-kind constraints and retained project audience

    Background:
      Given a platform_admin signed in to the admin

    @event-kind-constraints
    @EARS-25 @failure
    Scenario: Narrowing a kind is refused while one of its events carries a removed format
      Given an event of kind «Встреча клуба» with the format online
      When the admin narrows «Встреча клуба» to allow only the formats offline and hybrid
      Then the kind edit is rejected with a field error on the allowed formats that states one conflicting event and names it
      And «Встреча клуба» still allows the formats online, offline and hybrid
      When the admin changes the event's format to offline and saves
      And the admin narrows «Встреча клуба» to allow only the formats offline and hybrid
      Then the kind is stored with the formats offline and hybrid

    @event-kind-constraints
    @EARS-25 @edge
    Scenario: A narrowing refused by many events states their count and names only five
      Given seven events of kind «Встреча клуба» with the format hybrid
      When the admin narrows «Встреча клуба» to allow only the formats online and offline
      Then the kind edit is rejected with a field error on the allowed formats that states seven conflicting events
      And the refusal names five of those events, each linking to its admin event page
      And the refusal says two more events conflict

    @event-kind-constraints
    @EARS-30 @failure
    Scenario: A changed project default does not rewrite existing events
      Given an event with the audience doctors linked to a project with the default audience doctors
      When the admin changes the project default audience to experts
      Then the event keeps the audience doctors

  Rule: Event classification and retained kind lifecycle

    Background:
      Given a platform_admin signed in to the admin

    @event-classification-lifecycle
    @EARS-26 @happy
    Scenario: Every event carries exactly one kind
      When the admin creates an event with the published kind «Вебинар» and the format online
      Then the event references exactly that kind

    @event-classification-lifecycle
    # Read under «Amendment — 2026-10-13 — a retired kind stays a storefront filter value».
    @EARS-28 @EARS-26 @edge
    Scenario: A retired kind stays in the public kind list and leaves only the event form
      Given the admin retires a kind through the signed lifecycle-impact preview
      When the public kind list and the event-form kind selector are read
      Then the public kind list still names the retired kind as id, slug and title
      And the event-form kind selector no longer offers it
      And the events that carry it keep their kind reference

    @event-classification-lifecycle
    @EARS-30 @happy
    Scenario: A project's default audience prefills a new event and stays overridable
      Given a published project with the default audience experts
      When the admin creates an event linked to that project
      Then the event form shows the audience experts
      When the admin changes the audience to doctors and saves
      Then the event is stored with the audience doctors

  @taxonomy-authoring-operations
  Rule: An operator authors shared relationships media and list filters

    Background:
      Given a platform_admin operator in the admin app

    @EARS-6 @happy
    Scenario: One event belongs to several projects and both directions agree
      Given one public event and two published projects
      When the operator creates an active event_projects link for each project
      Then the event-to-projects read returns both projects
      And each project-to-events read returns the same event
      And no event or project lifecycle state changes

    @EARS-21 @happy
    Scenario: Entity media changes are reversible
      Given an entity has an uploaded image
      When the operator replaces and then removes it
      Then each committed change updates the media reference atomically
      And cleanup is retained for each superseded object

    @EARS-23 @happy
    Scenario: Shared list and selector interaction applies immediately
      When the operator types search and selects two filters
      Then results update without Enter or Apply
      And pagination remains available
      And both active values render as chips
      And Reset all clears them
      And no action with no possible effect is enabled

  @event-classification-refusals
  Rule: An operator cannot save an invalid event classification

    Background:
      Given a platform_admin signed in to the admin

    @EARS-26 @failure
    Scenario: An event without a valid kind is refused
      When the admin saves an event with no kind, an unknown kind or a retired kind
      Then the event contract rejects the write

    @EARS-26 @failure
    Scenario: A format the kind does not allow is refused
      Given the published kind «Конгресс» allows the formats offline and hybrid
      When the admin saves an event of kind «Конгресс» with the format online
      Then the event contract rejects the write with a field error on the format

    @EARS-29 @failure
    Scenario: An event without a valid audience is refused
      When the admin saves an event with no audience or an unknown audience
      Then the event contract rejects the write

  @taxonomy-authoring-contracts
  Rule: An operator authors taxonomy through the retained contract

    Background:
      Given a platform_admin signed in to the admin

    @EARS-25 @failure
    Scenario: A kind slug cannot be authored
      When the admin submits an event-kind mutation carrying a slug
      Then the mutation is rejected

    @EARS-30 @failure
    Scenario: A project without a default audience is refused
      When the admin saves a project with no default audience
      Then the project contract rejects the write

    @EARS-19 @happy
    Scenario: Both Expert entry paths converge without duplicate User ownership
      Given one existing User is unlinked
      When CreateExpert is called without a User
      Then one standalone Expert is created
      When CreateExpert or LinkExpertUser is called with that unlinked User
      Then one Expert references that User through the same command model
      And a second ownership attempt is refused with 409 USER_EXPERT_CONFLICT

  @taxonomy-protocol-contracts
  Rule: Taxonomy commands preserve their representation and version contract

    Background:
      Given a platform_admin operator in the admin app

    @EARS-16 @EARS-17 @happy
    Scenario: Create methods require no invented aggregate precondition
      Given a valid entity create and a valid relationship create each have a new canonical UUID Idempotency-Key
      When each POST is sent without If-Match
      Then each create may succeed and returns its representation ETag and Location when applicable

    @EARS-17 @happy
    Scenario: Idempotent replay preserves the original representation metadata
      Given an active completed Idempotency-Key whose response stored status, body, ETag and Location
      And the resource has since advanced beyond that stored ETag
      When the same actor repeats the same route and payload with that key
      Then the original status, body, ETag and Location are replayed without another mutation or audit row

    @EARS-17 @happy
    Scenario: Optimistic concurrency prevents a lost write
      Given another row is at version 3
      When two different updates both submit If-Match version 3
      Then exactly one succeeds and increments the row to version 4
      And the other returns 412 PRECONDITION_FAILED without mutation
      And the successful mutation has one attributed feature-010 audit record

    @taxonomy-input-refusals
    @EARS-1 @EARS-2 @EARS-4 @EARS-16 @failure
    Scenario Outline: Ambiguous or authority-bearing media input is rejected before upload
      Given a media-capable entity request uses <invalid_shape>
      When the operator submits it with a new Idempotency-Key
      Then the server returns <status> <error_code> Problem Details
      And no object, domain row or domain audit row changes

      Examples:
        | invalid_shape                                      | status | error_code              |
        | multipart/form-data without a file                 | 415    | UNSUPPORTED_MEDIA_TYPE  |
        | a file together with mediaAction clear             | 400    | MEDIA_INPUT_CONFLICT    |
        | multiple or wrong kind-specific file parts         | 400    | MEDIA_INPUT_CONFLICT    |
        | a client-supplied coverRef photoRef or logoRef      | 400    | VALIDATION_FAILED       |

    @taxonomy-input-refusals
    # Read under «Amendment — 2026-11-26 — the expert's programme role in an event»: the caption is optional, the programme role is required.
    @EARS-7 @EARS-31 @failure @rule
    Scenario Outline: An expert link requires a programme role from the closed set and a non-negative integer position
      Given an event and a publishable expert exist
      When the operator submits an event_experts link with <invalid_field>
      Then the request is refused with 400 Problem Details
      And no event_experts row is created or restored

      Examples:
        | invalid_field             |
        | a missing programme role  |
        | an unknown programme role |
        | a negative position       |
        | a fractional position     |

    @taxonomy-input-refusals
    @EARS-16 @EARS-17 @failure
    Scenario Outline: An absent or invalid idempotency UUID is rejected before side effects
      Given an otherwise valid mutating request with current preconditions
      When its Idempotency-Key header is <header_state>
      Then the server returns <status> <error_code> Problem Details
      And no upload, idempotency row, domain row or domain audit row is created or changed

      Examples:
        | header_state              | status | error_code                 |
        | omitted                   | 428    | IDEMPOTENCY_KEY_REQUIRED   |
        | blank                     | 428    | IDEMPOTENCY_KEY_REQUIRED   |
        | not a UUID                | 400    | IDEMPOTENCY_KEY_INVALID    |
        | non-canonical UUID text   | 400    | IDEMPOTENCY_KEY_INVALID    |

    # Read under «Amendment — 2026-12-16 — the admin shows that a linked expert is not published».
    @EARS-32 @happy @rule @proof:app-e2e
    Scenario: The event's experts tab warns at an expert who is not on the site
      Given an event with active links to a draft Expert and to a published Expert
      When the operator opens its «Эксперты» tab
      Then only the draft Expert's link warns that the site does not show the Expert, with a link to the Expert's card
      And no active link carries a status badge
      When the operator publishes that Expert and returns to the tab
      Then no link carries the warning

    @EARS-32 @edge @rule @proof:app-e2e
    Scenario: A broadcast director sees the warning without a link to the card
      Given an event with an active link to a draft Expert
      When a broadcast director opens its «Эксперты» tab
      Then the link warns that the site does not show the Expert and offers no link to the Expert's card

    @EARS-32 @rule @proof:app-e2e
    Scenario: The expert selector shows who is not published and still links them
      Given an event and a draft Expert
      When the operator searches for that Expert on the event's «Эксперты» tab
      Then the option says that the Expert is not published and can be selected and linked

    @EARS-32 @edge @rule @proof:api
    Scenario: The admin link list names the publication status of each expert
      Given an event with active links to a draft, a published and a retired Expert
      When the admin reads the event's expert links
      Then each item carries the link status and, as expertStatus, the Expert's own status
