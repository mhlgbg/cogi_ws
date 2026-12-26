# COGI Workspace Development Rules

## Page Builder Module Contract

Any request to develop, modify or add a Page Builder Module MUST read and follow:

- `docs/modules/page_builder/PAGE_BUILDER_MODULE_CONTRACT.md`
- `docs/modules/page_builder/COGI_Page_Builder_Spec_Prompt.md`

Do not modify Page Builder Core for a normal module implementation. Register the module through the frontend module registry and expose its schema, defaults, Renderer and ConfigEditor. Module actions, bindings and URL namespace must follow the contract. Do not create CRUD or database storage for Module Types.

## Scope of Copilot work

- Focus on source-code survey, business analysis, implementation, TypeScript/JavaScript/lint checks, builds, unit tests and isolated logic tests.
- Report integration or browser behavior that requires an external development process for the project owner to verify.
- Do not present build-only or logic-only results as successful API or browser integration testing.

## Development process ownership

- The project owner manages the Strapi backend and Vite frontend processes through external Console windows.
- Copilot must not start development servers in VS Code terminals.
- Copilot must not stop backend or frontend processes.
- Copilot must not kill Node.js processes by PID.
- Copilot must not release ports or create additional backend/frontend instances.
- Copilot must not automatically restart applications.
- Existing development processes may be reused for read-only probes or API/browser checks, but never stop or change them.

## Manual restart

When a source, schema, dependency or configuration change requires restarting an application, report:

- whether Backend or Frontend needs restarting;
- why it needs restarting;
- the exact command for the project owner to run externally.

## Testing priorities

- Prefer static analysis, type checking, linting, unit tests and independent business-logic tests.
- Run builds when relevant.
- Do not perform integration testing that requires a development server when the server is not available and has not been confirmed by the project owner.
- Clearly separate verified results, build results and items still requiring browser/API testing.

## Data protection

- Do not delete or modify project-owner data.
- Do not run cleanup scripts.
- Do not reset the database.
- Do not use existing business records as writable test data.
- Clean up only temporary records created by an explicitly isolated test.
- Do not change production configuration or production data.

## Delivery report

After each implementation phase, report briefly:

- implementation summary;
- files changed;
- build result;
- test result;
- whether Backend restart is needed;
- whether Frontend restart is needed;
- UI actions for the project owner to verify;
- items not verified.
