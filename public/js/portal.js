import { detectActiveNav, mountCoreHomeNavbar } from "./components/core-home-navbar.js";
import { firstName, getLearningProgress, getMe, setLearningProgress, setOnboardingComplete } from "./session.js";

const mount = document.getElementById("core-home-navbar-mount");
if (mount && !mount.dataset.active) {
  mount.dataset.active = detectActiveNav();
}
mountCoreHomeNavbar();

/** Resolve once `selector` matches something, or after `timeout` ms either way. */
function whenPresent(selector, timeout = 10000) {
  return new Promise((resolve) => {
    if (document.querySelector(selector)) return resolve(true);
    const obs = new MutationObserver(() => {
      if (document.querySelector(selector)) {
        obs.disconnect();
        resolve(true);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      obs.disconnect();
      resolve(false);
    }, timeout);
  });
}

function loadTourStyles() {
  if (document.querySelector('link[href="/css/onboarding-tour.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/css/onboarding-tour.css";
  document.head.append(link);
}

/** Replayable Studio and request learning modules. The first Studio basics module still opens once. */
async function setUpWalkthrough() {
  const inStudio = window.location.pathname.startsWith("/studio");
  const inRequest = window.location.pathname.startsWith("/requests/");
  if (!inStudio && !inRequest) return;
  loadTourStyles();
  const [{ startTour, finishLibrarySteps, studioTourModules, requestTourModules }, me] = await Promise.all([
    import("./onboarding-tour.js"),
    getMe(),
  ]);
  if (!me) return;

  const params = new URLSearchParams(window.location.search);
  const requested = params.get("tour");
  const studioModules = studioTourModules(firstName(me));
  const requestModules = requestTourModules();
  const available = inStudio ? studioModules : requestModules;
  const fullTour = requested === "1" && inStudio;
  let moduleId = requested && requested !== "1" ? requested : inStudio && !fullTour ? "studio-basics" : null;
  if (moduleId && !available[moduleId]) moduleId = null;
  // The Studio Academy (?academy=) is its own guide: don't stack the walkthrough on top of it.
  const shouldAutoStart = inStudio && !requested && !me.onboarding_completed_at && !params.get("academy");
  if (!requested && !shouldAutoStart) return;
  if (!fullTour && !moduleId) return;

  if (requested) {
    params.delete("tour");
    const qs = params.toString();
    history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }

  let running = false;
  const run = async (chosen = moduleId) => {
    if (running) return;
    running = true;
    await whenPresent(inStudio ? "#wheel-list li" : "#rf-panel .rf-panel__title");
    await new Promise((r) => setTimeout(r, 400));
    const steps = fullTour ? finishLibrarySteps(firstName(me)) : available[chosen] ?? [];
    const progress = chosen ? await getLearningProgress().catch(() => null) : null;
    const previous = progress?.modules?.find((entry) => entry.moduleId === chosen);
    const startAt = previous?.status === "in_progress" ? previous.currentStep : 0;
    const canSave = chosen && progress?.available && previous?.status !== "completed";
    const started = canSave ? setLearningProgress(chosen, "in_progress", startAt).catch(() => {}) : Promise.resolve();
    startTour(steps, {
      label: chosen ? `${chosen.replaceAll("-", " ")} learning module` : "Finish Library walkthrough",
      startAt,
      onClose: ({ completed, index }) => {
        running = false;
        if (canSave) void started.then(() => setLearningProgress(chosen, completed ? "completed" : "in_progress", index)).catch(() => {});
        if (inStudio && !me.onboarding_completed_at) {
          me.onboarding_completed_at = new Date().toISOString();
          // Closing early counts as seen; Settings has the walkthrough to replay.
          setOnboardingComplete(true).catch(() => {});
        }
      },
    });
  };
  run();
}

setUpWalkthrough().catch((err) => console.warn("Walkthrough unavailable:", err));
