# Stage Director resident-model status walkthrough

The live Gateway reported a healthy text worker with model_loaded false and no current model. Stage Director previously displayed the same generic message for this state and for a failed or ambiguous discovery probe.

The candidate tells the operator no text model is loaded, marks the text worker as not loaded in Model Routing, and leaves Create local rehearsal available. The Chrome fixture verified that flow and recorded no inference or load POSTs. A second Chrome fixture exercised resident attestation and preserved the approved plan through a refused or incomplete analysis.

Full TypeScript, modernization, and 16 transport fixtures passed. This candidate used an isolated preview. The live broker remained in observe mode, with memory below the Balanced admission budget.
