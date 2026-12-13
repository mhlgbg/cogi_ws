# COGI Learning Ecosystem Architecture Survey

## Scope

This is a read-only architectural survey. It does not modify source code, database schema, data, migrations, or runtime behavior.

## Executive conclusion

COGI already has strong reusable foundations:

- `Learning Object` is the closest existing candidate for a tenant-owned unified learning-resource entity.
- `Question`, `Assessment`, `Assignment`, `Game`, and `File Asset` are separate operational systems with usable but currently specialized models.
- `Structured Tree` is already a platform-managed, tenant-independent curriculum hierarchy and is suitable as the shared curriculum axis.
- Tenant isolation is implemented broadly through required `tenant` relations and tenant-scoped service queries.
- Per-answer assessment results and assignment/game participant records can support evidence collection, but no unified `Learning Evidence` or `Criterion Attainment` model exists.
- The main architectural gap is the missing link between learning resources and `Structured Node`, plus purpose, activity, evidence, and future licensing semantics.

The existing `Learning Object` should be evaluated as the extension point rather than introducing a second Learning Resource entity.

## A. Current learning-content function map

| Function | Main code/schema | Implemented role |
|---|---|---|
| Learning Object | `cogi-admin/src/api/learning-object/content-types/learning-object/schema.json`; `cogi-admin/src/api/learning-management/services/learning-management.ts`; `cogi-framework/src/modules/learning-management/pages/LearningObjectManagementPage.jsx` | Tenant-owned reusable learning container with status, version text, difficulty, metadata, content blocks, questions, media, prerequisites, and progress records |
| Content Block | `cogi-admin/src/api/content-block/content-types/content-block/schema.json` | Ordered content within a Learning Object: text, HTML, image, video, audio, question, formula, example, exercise, interactive, summary |
| Visual Asset | `cogi-admin/src/api/visual-asset/content-types/visual-asset/schema.json` | Reusable tenant media: image, video, audio, diagram, animation, simulation, PDF, other |
| Legacy knowledge hierarchy | `cogi-admin/src/api/knowledge-node/content-types/knowledge-node/schema.json` | Tenant-scoped subject/grade knowledge tree linked to Learning Objects and Questions |
| Structured curriculum | `cogi-admin/src/api/structured-tree/content-types/structured-tree/schema.json`; `structured-node`, `structured-node-type` | Platform-managed shared hierarchy with `requirement`, `criterion`, status, parent/child and node type metadata |
| Learning Path | `cogi-admin/src/api/learning-path/content-types/learning-path/schema.json`; `learning-path-item` | Tenant-ordered sequence of Learning Objects with required and unlock conditions |
| Student Learning Object Progress | `cogi-admin/src/api/student-learning-object-progress/content-types/student-learning-object-progress/schema.json` | Tenant, student, Learning Object progress status, timestamps, score, time and attempts |
| Question | `cogi-admin/src/api/question/content-types/question/schema.json` | Tenant reusable question bank resource with eight configured types and tenant draft/active/archive status |
| Question Stimulus | `cogi-admin/src/api/question-stimulus/content-types/question-stimulus/schema.json` | Reusable text/audio/image/mixed stimulus shared by questions |
| Question Options | `cogi-admin/src/api/question-option/content-types/question-option/schema.json` | Tenant-scoped answer options and correctness |
| Assessment | `cogi-admin/src/api/assessment/content-types/assessment/schema.json` | Tenant reusable assessment definition |
| Assessment Version | `cogi-admin/src/api/assessment-version/content-types/assessment-version/schema.json` | Draft/published/retired snapshot with duration and runtime rules |
| Assessment Section | `cogi-admin/src/api/assessment-section/content-types/assessment-section/schema.json` | Grouping and ordering of placed questions; may reference a stimulus |
| Assessment Question | `cogi-admin/src/api/assessment-question/content-types/assessment-question/schema.json` | Runtime placement of a Question in a version, with order, points and constraints |
| Assessment Attempt / Answer / Score / Result | `assessment-attempt`, `assessment-answer`, `assessment-answer-score`, `assessment-result` schemas | Runtime attempt, canonical per-question answer, per-answer score, and overall result snapshots |
| Assessment Session | `cogi-admin/src/api/assessment-session/content-types/assessment-session/schema.json` | Operational campaign/slot session referencing Subject and Assessment Version |
| Assignment | `assignment`, `assignment-task`, `assignment-submission`, `assignment-submission-item`, `assignment-task-learner-progress` | Class/session homework, submissions, rubric text, scores, teacher/AI feedback, learner progress |
| Game | `cogi-admin/src/api/game/content-types/game/schema.json`; `game-type`, `game-participant`, `game-event`, `game-ledger` | Tenant game instance, licensing/enablement, participant state, normalized events and XP/ledger results |
| File/Storage | `cogi-admin/src/api/file-asset/content-types/file-asset/schema.json`; `tenant-storage`; `cogi-admin/src/services/storage-service.ts` | Tenant-owned file metadata and storage configuration across local/S3-compatible/cloud providers |
| Package import | `cogi-admin/src/api/learning-package-import/services/learning-package-import.ts`; route and frontend import API | Tenant-scoped preview/confirm import of learning package entities |

## B. What can be retained

### Learning Object

`Learning Object` is tenant-scoped and reusable, with draft/publish support and an explicit lifecycle status. It can contain:

- Text and HTML
- Image, video, audio, and interactive block metadata
- Questions
- Formula and visual assets
- Subject, grade, tenant, tags, objectives and prerequisites
- A learning-path position and student progress record

Evidence: `learning-object/schema.json`, `content-block/schema.json`, `learning-management.ts`, `LearningObjectManagementPage.jsx`.

It is not restricted to one course and already has many-to-many support for Questions, Skills, Formulas and Visual Assets. This supports reuse as the unified resource container rather than creating a duplicate Learning Resource type.

Required extensions are not present in the schema:

- Direct relation to `Structured Node`
- Relation purpose (`learn`, `practice`, `assess`)
- Ownership/license representation for cross-tenant use
- A resource/activity/evidence separation
- Direct Assessment or Assignment/Game relations

### Question Bank

Questions are reusable tenant entities and support plain text/HTML plus multiple-choice, true/false, short answer, essay, ordering, matching and fill-in-the-blank types.

Questions support draft/published lifecycle and are reusable across Learning Objects and Assessment Questions. `assessment-answer` and `assessment-answer-score` retain data at the specific question level, including `questionSnapshot`, answer data, awarded/max points and correctness. This is strong evidence infrastructure.

Evidence: `question/schema.json`, `assessment-question/schema.json`, `assessment-answer/schema.json`, `assessment-answer-score/schema.json`, `learning-management.ts`.

Missing:

- Direct many-to-many link to Structured Nodes/criteria
- A canonical per-question-to-criterion mapping purpose
- Evidence creation or aggregation from per-question scores
- Verified assessment-attempt-to-learner evidence mapping for every source type

### Assessment

Assessment definitions, versions, sections and placed questions are already separated. A placement is a reference from `Assessment Question` to the reusable `Question`, not a copy of question content. `Assessment Session` references an Assessment/Version and creates an execution snapshot. Runtime answers and answer scores preserve per-question detail.

This is compatible with using Assessment as an assess-purpose Learning Object; it should be referenced, not copied.

Missing:

- Link from Learning Object or Assessment to Structured Node
- Criterion-level answer/evidence mapping
- Unified learning evidence entity

### Assignment

Assignments are class/session-specific activities:

- Task types: todo, submission, assessment
- Submission items support HTML, link, image, video, audio and file
- Versioned submissions
- Per-task learner progress
- Text rubric
- Teacher score/feedback
- AI suggested score/feedback and model/version metadata

Evidence: assignment schemas and `cogi-admin/src/api/assignment/services/assignment-workspace.ts`.

Tenant isolation is checked in assignment file loading and related service queries. Assignments can become Learning Activities, while submissions/progress can become evidence sources, but the code does not expose those semantic relationships to criteria.

### Game

Games are tenant-owned instances linked to platform game types and tenant licensing/enablement. Participant, event and ledger structures preserve run versions and activity results.

Evidence: `game/schema.json`, `game-management.ts`, `game/routes/game.ts`.

The game payload and event source fields are extensible, but no direct reference to Learning Object or Structured Node exists. Conversion to structured evidence would require an explicit adapter, not gameplay changes.

### Storage

Files are tenant-owned (`file-asset.tenant`) and stored under tenant-specific paths. Tenant storage configuration is tenant-owned. The storage service validates the tenant and default storage config for uploads.

Evidence: `file-asset/schema.json`, `tenant-storage/schema.json`, `cogi-admin/src/services/storage-service.ts`.

This is compatible with cross-tenant learning-resource sharing if sharing controls content visibility at the Learning Object/license layer rather than exposing tenant storage access.

## C. Incompatibilities and architectural risks

1. **Two curriculum hierarchies**
   - `Knowledge Node` is tenant-scoped.
   - `Structured Node` is platform/shared and currently has no tenant relation.
   - Package import and Learning Object currently import/link `Knowledge Node`, not `Structured Node`.

   This creates duplication risk for MATH-2018 and other platform curricula.

2. **No direct resource-to-criterion relation**
   - Learning Object → Knowledge Node exists.
   - Question → Knowledge Node exists only as a single relation.
   - No Learning Object/Question/Assessment/Assignment/Game relation to `Structured Node` exists.
   - No purpose dimension exists for learning, practice or assessment.

3. **No resource type discriminator in Learning Object**
   - Learning Object can aggregate text/HTML/media/questions.
   - It does not reference Assessments, Assignments or Games directly.
   - Content blocks store generic question/formula relations but assessments remain a separate system.

4. **No unified evidence model**
   - Student Learning Object Progress conflates interaction state and a generic score.
   - Assessment Answer/Score are assessment-specific.
   - Assignment Progress stores task/learner score and feedback.
   - Game Ledger/Event stores game activity and XP.
   - These cannot currently aggregate consistently to criterion attainment.

5. **No criterion-attainment model**
   - `Structured Node.criterion` and `requirement` are JSON fields, not normalized relations.
   - No conclusion entity, evidence reference, learner context or confidence/result state exists.

6. **Learning paths and content progress are not criteria-based**
   - Learning paths order Learning Objects.
   - Unlock conditions are JSON.
   - Student progress has no criterion/evidence relation.

7. **No future licensing model**
   - Tenant ownership exists.
   - No cross-tenant grant, scope, validity, permission or revocation entity exists.
   - Schema refs are tenant-to-content ownership rather than tenant-to-resource authorization.

## D. Module classification

| Module | Compatible | Tenant ownership | Learning resource | Evidence | Missing/needed |
|---|---|---|---|---|---|
| Learning Object | Extend | Yes | Yes | Partial progress only | Structured Node relation; purpose; assessment/activity/game refs; evidence separation |
| Content Block | Compatible | Yes | Component only | No | Not a resource root |
| Knowledge Node | Refactor | Yes | Indirect | No | Avoid as canonical platform curriculum; migrate/alias only |
| Structured Tree/Node | Compatible | Platform/shared | Curriculum, not resource | No | Add external resource relation/bridge |
| Question Bank | Extend | Yes | Yes | Per-attempt answer/score | Many-to-many criterion mapping; evidence adapter |
| Assessment | Extend | Yes | Yes, assess type | Strong per-answer | Criterion mapping; Learning Object reference/association |
| Assignment | Extend | Yes | Activity | Strong submission/score | Criterion/evidence mapping |
| Game | Extend | Yes | Activity | Event/XP source | Structured evidence adapter; criteria/resource references |
| Learning Path | Extend | Yes | Sequence | Completion-like progress | Criterion-independent design may remain |
| Storage/File | Compatible | Yes | Media backing | No | License-aware access only, not cross-tenant storage exposure |

## E. Recommended target model

Prefer extending existing `Learning Object` and existing runtime entities.

Suggested relationships:

- `Tenant` owns `Learning Object`, Question, Assessment, Assignment, Game and File Asset as applicable.
- `Structured Node` remains shared platform data and does not receive tenant ownership.
- `Learning Object` or an explicit join entity relates many-to-many with `Structured Node`.
- The join records purpose (`learn | practice | assess`) and optional source/version metadata.
- Question, Assessment, Assignment and Game remain reusable entities referenced by Learning Object as activity/resource targets.
- `Learning Activity` is either an existing session/activity entity or a normalized wrapper linking a learner, Learning Object, source entity and time range.
- `Learning Evidence` normalizes evidence produced by Assessment Answer/Score, Assignment Submission/Progress and Game Event/Ledger.
- `Criterion Attainment` stores learner/criterion conclusion, evidence references and aggregation method/version.
- Cross-tenant access is represented by a separate license/grant entity; it must not alter ownership or expose tenant Storage by default.

To preserve existing behavior:

- Do not copy Questions into Learning Objects.
- Refer to Assessment Version for fixed assessment execution, while retaining the existing snapshot/version rules.
- Keep Assignment and Game runtime models and add evidence adapters.
- Keep Structured Tree unchanged as the curriculum authority.

## F. Tenant ownership and future licensing

Tenant isolation is currently established by:

- Required tenant relations in Learning Objects, Questions, Assessments, Attempts, Assignments and Games.
- Tenant-aware service queries using `mergeTenantWhere`.
- Tenant-aware route policies such as `has-tenant-permission`.
- Tenant-specific file path and storage configuration.

The shared Structured Tree is isolated from tenant ownership by its schema and `/platform/*` platform-admin routes. This matches the common-curriculum requirement.

No licensing entity or cross-tenant authorization relation is present. A future implementation should require:

- Grant owner tenant
- Authorized tenant
- Resource scope
- Validity period
- View/use/edit/copy permissions
- Revocation/status
- Audit actor/time

Tenant B must receive a resource-specific grant. It must not gain direct access to Tenant A storage configuration or file assets outside the grant.

## G. MATH-2018 flow assessment

| Flow step | Current capability | Status |
|---|---|---|
| Tenant creates learning resource | Learning Object create/list/update/delete | Available |
| Choose MATH-2018 criteria | Platform Structured Tree hierarchy exists | Available for platform admin and tree browsing |
| Attach resource to criteria | No Learning Object ↔ Structured Node relation | Missing |
| Learner opens resource | Learning Object progress schema exists; public learner UI was not confirmed | Partial |
| Record interaction/completion | Student progress status and attempts/time/score exist | Partial |
| Create evidence from assessment | Per-question answer/score exists | Available as source data |
| Create evidence from assignment/game | Assignment and game records exist | Available as source data, adapter missing |
| Aggregate evidence to criterion | No unified evidence/attainment model | Missing |
| Retrieve criteria-linked resources by permission | No resource-node relation and no cross-tenant grant | Missing |

## H. Priority extensions

1. Add a normalized `Learning Object ↔ Structured Node` relation with purpose and version/scope fields.
2. Add/adopt a canonical criterion/evidence vocabulary; normalize JSON criteria only if needed.
3. Add a minimal evidence adapter and source references for Assessment, Assignment and Game.
4. Add Criterion Attainment only after evidence semantics and aggregation rules are approved.
5. Add cross-tenant resource licensing/grant entities and resource-specific authorization.
6. Decide whether legacy Knowledge Node remains tenant-local taxonomy or becomes a migration alias for Structured Node references.
7. Add direct Assessment/Assignment/Game references to Learning Object or a generic resource link if needed, avoiding content duplication.

## I. Business decisions needed

1. Is `Learning Object` the canonical Learning Resource, or must another legacy entity become canonical?
2. Is one Structured Node relation sufficient for requirements and criteria, or should requirements and criteria become normalized entities?
3. What does learner completion mean for each resource type?
4. Which evidence sources are authoritative for each criterion?
5. How should multiple evidence items be aggregated: all required, weighted, latest valid, threshold, teacher judgment?
6. Can a tenant link to the platform curriculum directly, or must curriculum versions be approved per tenant?
7. What sharing rights are required in phase one: view, use, copy, edit, or all?
8. Is sharing linked to a resource version or the latest published version?
9. How are revoked or expired grants handled for in-progress learner activities and evidence?
10. Should historical evidence remain readable after grant expiry?

