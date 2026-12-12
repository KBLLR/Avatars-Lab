# AVARA Humans on Demand phase 2

## Read-only review

The house starts at 45868ab (Avatar Labs #78), which includes #77 and the four AVARA commits. The companion Core-X skill starts at 5cb6203 (#344). The source verified a resident Gateway client, an existing local build endpoint and server validation, a baked export path, and a private Warehouse save flow. The installed prior batch contains two GLBs and build evidence. Prior visual corrections and full live behavior were reported by the preceding implementation and are not independently revalidated here.

| Severity | Finding | Phase 2 response |
|---|---|---|
| High | Malformed replies immediately disabled conversational mode, and nested patch merging accepted inherited keys. | Validate the turn contract and candidate human spec, reject dangerous merge keys, retry once, then use guided mode. |
| High | The operator could not cancel the Blender child once a build was accepted. | Scope cancellation to the active build ID and wait for the owned child to exit. Keep partial artifacts private. |
| Medium | A progress estimate was inferred from recent log text. | Use explicit stages, and estimate remaining time only after a successful timed build in that server session. |
| Medium | Opening a gallery avatar did not restore the editable spec. | Load it as the base for diff-only refinement, or clone it into an independent draft. |
| Medium | Saved publication metadata did not feed other harnesses. | Store a canonical build receipt and allow local hydration of verified Warehouse copies. |

## Proposed review commits

1. Avatar Labs interaction and build lifecycle, including malformed reply, refinement and cancellation tests.
2. Avatar Labs private build receipts, Warehouse hydration, and local routing, including hash and sidecar tests.
3. Core-X skill documentation update in a separate PR.

For the skill registry, keep strict default behavior for CI. A proposed local diagnostic flag should emit skipped path and validation reason, exit nonzero when asked to write canonical output with unresolved packages, and never replace the registry from that scan. Review the existing hand-added modernization entry separately against canonical skill metadata. No changes were made to the generator, registry or WIP skills.

The shoulder specks, TalkingHead color comparison, and buzzcut card export need a separate baked visual pass. Saved-human availability requires a local Warehouse copy under the configured asset root. Existing cases that use fixed casts need their own mapping before they can select new humans.
