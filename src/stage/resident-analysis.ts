import { createOrchestrator, type DirectorOrchestrator } from "../pipeline/orchestrator";
import type { DirectorStage, PlanSection, WordTiming } from "../directors/types";
import type { StageState } from "./types";
import type { StageElements } from "./elements";
import type { ResidentTextStatus } from "../runtime/model-registry";
import { buildSectionsFromTimings, encodeWords } from "../performance/index";
import {
  updateStatus, setAnalysisOverlay, resetAnalysisThoughts, updateProgressBar,
  updateStageBadges, resetStageBadges, appendAnalysisThought, updateHero,
} from "../ui/index";

interface ResidentAnalysisDeps {
  els: StageElements;
  llmBaseUrl?: string;
  getResidentStatus: () => Promise<ResidentTextStatus>;
  getState: () => StageState;
  updateState: (partial: Partial<StageState>) => void;
  applyPlanApproved: (approved: boolean) => void;
  renderPlan: (sections: PlanSection[]) => void;
  enqueueAnalysisVoice: (text: string) => void;
  stopAnalysisVoice: () => void;
  buildWordTimings: (words: string[], durationMs: number) => WordTiming;
}

export const residentStatusLabel: Record<Exclude<ResidentTextStatus["state"], "ready">, string> = {
  empty: "No text model is loaded",
  unavailable: "Core-X Gateway or text worker is unavailable",
  unverified: "Gateway could not verify the resident text model",
};

const directorNames: Record<DirectorStage, string> = {
  performance: "Performance Director", stage: "Stage Director", camera: "Camera Director", postfx: "PostFX Director",
};
const progressByStage: Record<DirectorStage, number> = { performance: 25, stage: 50, camera: 75, postfx: 100 };

export const createResidentAnalysisController = ({
  els, llmBaseUrl, getResidentStatus, getState, updateState, applyPlanApproved,
  renderPlan, enqueueAnalysisVoice, stopAnalysisVoice, buildWordTimings,
}: ResidentAnalysisDeps) => {
  let orchestrator: DirectorOrchestrator | undefined;
  let cancelled = false;

  const cancelAnalysis = (): void => {
    if (!getState().isAnalyzing || cancelled) return;
    cancelled = true;
    orchestrator?.cancel();
    stopAnalysisVoice();
    els.analyzeBtn.textContent = "Stopping...";
    els.analyzeBtn.disabled = true;
    updateStatus(els, "Stopping analysis...");
  };

  const analyzePerformance = async (): Promise<void> => {
    const state = getState();
    if (state.isAnalyzing) { cancelAnalysis(); return; }
    if (state.performing || state.isPreparing || state.isTranscribing) return;
    if (!state.audioBuffer || !state.transcriptText) {
      updateStatus(els, "Load audio and provide a transcript before analyzing.");
      return;
    }
    if (!llmBaseUrl) {
      updateStatus(els, "Core-X Gateway is unavailable. You can create a local rehearsal plan.");
      return;
    }

    const useVoice = els.analysisVoiceToggle.checked;
    const seed = new Date().toISOString();
    const durationMs = state.audioBuffer.duration * 1000;
    const timings = state.wordTimings || buildWordTimings(encodeWords(state.transcriptText), durationMs);
    const sections = buildSectionsFromTimings(timings);
    cancelled = false;
    updateState({ isAnalyzing: true, analysisVoiceQueue: Promise.resolve() });
    els.analyzeBtn.textContent = "Cancel analysis";
    els.analyzeBtn.classList.add("cancel-mode");
    setAnalysisOverlay(els, true, "Checking resident text model");
    els.analysisHint.textContent = useVoice ? "Voice briefings enabled." : "Voice briefings off.";
    updateState({ analysisSegments: resetAnalysisThoughts(els, "Checking the Gateway resident model.") });
    updateProgressBar(els.analysisProgressBar, 0);
    resetStageBadges(els);

    try {
      const residency = await getResidentStatus();
      if (cancelled) return;
      if (residency.state !== "ready") throw new Error(residentStatusLabel[residency.state] + ".");
      const { model } = residency;
      const style = els.directorStyle.value || "cinematic";
      orchestrator = createOrchestrator({
        baseUrl: llmBaseUrl, model, residentOnly: true, style, seed,
        timeoutMs: 90_000, maxTokens: 3000, retries: 0, streaming: true,
        enableChunking: true, parallelStageCamera: false,
      });
      const result = await orchestrator.run({
        sections, durationMs, defaultLightPreset: state.lightPreset,
        defaultCameraView: state.cameraSettings.view, enabledDirectors: state.enabledDirectors,
      }, {
        onProgress: (event) => {
          if (cancelled) return;
          const stage = directorNames[event.stage];
          setAnalysisOverlay(els, true, stage);
          if (event.status === "running") updateStageBadges(els, event.stage, "active");
          if (event.status === "failed") updateStageBadges(els, event.stage, "failed");
          if (event.status === "complete") {
            updateStageBadges(els, event.stage, "complete");
            updateProgressBar(els.analysisProgressBar, progressByStage[event.stage]);
          }
          if (event.message && !event.thoughtsPreview) updateStatus(els, `${stage} / ${event.message}`);
        },
        onThoughts: (stage, summary) => {
          if (cancelled) return;
          updateState({ analysisSegments: appendAnalysisThought(els, getState().analysisSegments, `${directorNames[stage]} / ${summary}`) });
          if (useVoice) enqueueAnalysisVoice(summary);
        },
      });
      if (cancelled) return;
      const plan = result.plan;
      const notes = [plan.performanceNotes, plan.stageNotes, plan.cameraNotes, plan.postFxNotes].filter(Boolean).join("\n\n");
      const directorNotes = notes || `Generated with ${model}.`;
      updateState({ plan, planSource: "llm", planApproved: false, directorNotes, analysisSeed: seed, lastDirectorModel: model, lastDirectorStyle: style });
      applyPlanApproved(false);
      renderPlan(plan.sections);
      updateHero(els, undefined, state.audioFile?.name, plan.title || "Performance plan");
      updateStatus(els, `Plan ready for review · ${model}`);
    } catch (error) {
      if (!cancelled) {
        stopAnalysisVoice();
        const reason = error instanceof Error ? error.message : String(error);
        updateStatus(els, `Analysis unavailable. ${reason} You can create a local rehearsal plan.`);
      }
    } finally {
      orchestrator = undefined;
      setAnalysisOverlay(els, false);
      els.analyzeBtn.classList.remove("cancel-mode");
      els.analyzeBtn.textContent = "Analyze with resident model";
      updateState({ isAnalyzing: false });
      if (cancelled) updateStatus(els, "Analysis cancelled.");
    }
  };

  return { analyzePerformance, cancelAnalysis };
};
