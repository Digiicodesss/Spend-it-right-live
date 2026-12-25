import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Download, Info, Trash2 } from "lucide-react";
import LandingPage from "./components/landing/LandingPage";
import {
  approvePlan,
  fetchBacktest,
  fetchCreators,
  fetchHealth,
  generatePlan,
  getCachedBacktest,
  getCachedCreators,
  getCachedPresets,
} from "./lib/api";
import {
  briefShortLabel,
  downloadJson,
  formatINR,
  formatUtcTimestamp,
} from "./utils/formatters";

// Lazy-load non-landing views & drawer so `/` paints fast without chart/table bundles.
const TopNav = lazy(() => import("./components/TopNav"));
const BriefBar = lazy(() => import("./components/BriefBar"));
const KpiAndConstraints = lazy(() => import("./components/KpiAndConstraints"));
const AllocationTable = lazy(() => import("./components/AllocationTable"));
const ConflictsPanel = lazy(() => import("./components/ConflictsPanel"));
const ProofAndBacktest = lazy(() => import("./components/ProofAndBacktest"));
const CreatorExplorer = lazy(() => import("./components/CreatorExplorer"));
const AskDrawer = lazy(() => import("./components/AskDrawer"));
const PrintBrief = lazy(() => import("./components/PrintBrief"));

function ViewFallback({ label = "Loading view…" }) {
  return (
    <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-zinc-200/80 bg-white/60 px-4 py-10 text-xs text-zinc-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-gray-400">
      <span className="inline-flex items-center gap-2">
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-700 dark:border-white/20 dark:border-t-white" />
        {label}
      </span>
    </div>
  );
}

const APPROVALS_STORAGE_KEY = "spend-it-right-approvals";

function viewFromHashOrPath() {
  if (typeof window === "undefined") return "landing";
  const rawHash = (window.location.hash || "").replace(/^#\/?/, "").toLowerCase();
  if (rawHash === "plan" || rawHash === "app" || rawHash === "planner") return "plan";
  if (rawHash === "backtest") return "backtest";
  if (rawHash === "creators" || rawHash === "explorer") return "creators";
  if (rawHash === "" && window.location.pathname) {
    const clean = window.location.pathname.replace(/\/+$/, "") || "/";
    if (clean === "/backtest") return "backtest";
    if (clean === "/creators") return "creators";
    if (clean === "/app" || clean === "/plan") return "plan";
  }
  return "landing";
}

function hashForView(view) {
  if (view === "plan") return "#plan";
  if (view === "backtest") return "#backtest";
  if (view === "creators") return "#creators";
  return "#";
}

function targetToView(target) {
  const clean = String(target || "").replace(/^[#/]+/, "").replace(/\/+$/, "").toLowerCase();
  if (clean === "backtest") return "backtest";
  if (clean === "creators" || clean === "explorer") return "creators";
  if (clean === "app" || clean === "plan" || clean === "planner") return "plan";
  return "landing";
}

function viewToTab(view) {
  if (view === "backtest") return "backtest";
  if (view === "creators") return "explorer";
  return "planner";
}

function makePlanCacheKey({ preset, text, bud, locked = [], excluded = [] }) {
  const trimmedText = (text || "").trim();
  return JSON.stringify({
    p: trimmedText ? "" : preset || "",
    t: trimmedText,
    b: Math.max(5_000, Number(bud) || 1_000_000),
    l: [...new Set(locked)].sort(),
    e: [...new Set(excluded)].sort(),
  });
}

export default function App() {
  const [isDark, setIsDark] = useState(() => {
    if (typeof document !== "undefined") {
      return document.documentElement.classList.contains("dark");
    }
    return false;
  });
  const [view, setView] = useState(() => viewFromHashOrPath());
  const viewRef = useRef(view);
  viewRef.current = view;
  const activeTab = viewToTab(view);

  const [health, setHealth] = useState(null);
  const [healthStatus, setHealthStatus] = useState("idle"); // idle | waking | online | offline
  const [showTechInfo, setShowTechInfo] = useState(false);

  const [activePreset, setActivePreset] = useState("sunscreen");
  const [customText, setCustomText] = useState("");
  const [budget, setBudget] = useState(1_000_000);

  const [lockedIds, setLockedIds] = useState([]);
  const [excludedIds, setExcludedIds] = useState([]);
  const [creatorNamesById, setCreatorNamesById] = useState({});
  const lastOverrideRef = useRef({ locked: [], excluded: [] });

  const [plan, setPlan] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [infeasibleError, setInfeasibleError] = useState(null);
  const [errorKind, setErrorKind] = useState("infeasible"); // infeasible | network

  const [approvedStamp, setApprovedStamp] = useState(null);
  const [approving, setApproving] = useState(false);
  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [approvalHistory, setApprovalHistory] = useState([]);
  const [approvalsLoaded, setApprovalsLoaded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [backtest, setBacktest] = useState(() => getCachedBacktest());
  const [creatorsCatalog, setCreatorsCatalog] = useState(() => getCachedCreators() || []);
  const [creatorsLoading, setCreatorsLoading] = useState(false);
  const [creatorsLoaded, setCreatorsLoaded] = useState(() => {
    const cached = getCachedCreators();
    return Array.isArray(cached) && cached.length > 0;
  });
  const [creatorsError, setCreatorsError] = useState(null);
  const [assistantOpen, setAssistantOpen] = useState(false);

  const dashboardBootedRef = useRef(false);
  const creatorsAbortRef = useRef(null);
  const creatorsLoadedRef = useRef(false);
  const backtestLoadedRef = useRef(false);
  const healthLoadedRef = useRef(false);
  const prefetchStartedRef = useRef(false);
  const planCacheRef = useRef(new Map());
  const planAbortRef = useRef(null);
  const planReqIdRef = useRef(0);

  const loadCreatorsCatalog = useCallback(async ({ force = false } = {}) => {
    if (!force && creatorsLoadedRef.current) return;
    if (creatorsAbortRef.current) {
      creatorsAbortRef.current.abort();
    }
    const controller = new AbortController();
    creatorsAbortRef.current = controller;
    setCreatorsLoading(true);
    setCreatorsError(null);
    try {
      const rows = await fetchCreators({ limit: 360 }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setCreatorsCatalog(Array.isArray(rows) ? rows : []);
      setCreatorsLoaded(true);
      creatorsLoadedRef.current = true;
    } catch (err) {
      if (err?.name === "AbortError") return;
      setCreatorsError(err?.message || "Unable to load creators catalog.");
    } finally {
      if (!controller.signal.aborted) {
        setCreatorsLoading(false);
        creatorsAbortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      if (creatorsAbortRef.current) creatorsAbortRef.current.abort();
      if (planAbortRef.current) planAbortRef.current.abort();
    };
  }, []);

  // Hydrate approval history once (guarded by approvalsLoaded so mount never wipes storage).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(APPROVALS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setApprovalHistory(parsed.slice(0, 5));
      }
    } catch {
      // ignore corrupted storage
    } finally {
      setApprovalsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!approvalsLoaded) return;
    try {
      localStorage.setItem(APPROVALS_STORAGE_KEY, JSON.stringify(approvalHistory.slice(0, 5)));
    } catch {
      // ignore quota errors
    }
  }, [approvalHistory, approvalsLoaded]);

  // Seed initial history entry & sync browser Back/Forward via hash routing (#, #plan, #backtest, #creators).
  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    if (!window.history.state || !window.history.state.view) {
      window.history.replaceState({ view: viewRef.current }, "", hashForView(viewRef.current));
    }

    const syncFromHistory = (event) => {
      const nextView = event?.state?.view || viewFromHashOrPath();
      const modal = event?.state?.modal || null;
      viewRef.current = nextView;
      setView(nextView);
      setAssistantOpen(modal === "qa");
      setApproveModalOpen(modal === "approve");
    };

    window.addEventListener("popstate", syncFromHistory);
    window.addEventListener("hashchange", syncFromHistory);
    return () => {
      window.removeEventListener("popstate", syncFromHistory);
      window.removeEventListener("hashchange", syncFromHistory);
    };
  }, []);

  const navigate = useCallback((target) => {
    const nextView = targetToView(target);
    setAssistantOpen(false);
    setApproveModalOpen(false);
    if (nextView === viewRef.current) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    viewRef.current = nextView;
    setView(nextView);
    if (typeof window !== "undefined") {
      window.history.pushState({ view: nextView }, "", hashForView(nextView));
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleTabChange = useCallback(
    (tab) => {
      navigate(tab);
    },
    [navigate]
  );

  // Transient history entries for Plan Q&A drawer & Approve modal so mobile Back closes overlay cleanly.
  const openOverlay = useCallback((kind) => {
    if (kind === "qa") {
      setAssistantOpen(true);
      setApproveModalOpen(false);
    } else if (kind === "approve") {
      setApproveModalOpen(true);
      setAssistantOpen(false);
    }
    if (typeof window !== "undefined" && window.history.state?.modal !== kind) {
      window.history.pushState(
        { view: viewRef.current, modal: kind },
        "",
        hashForView(viewRef.current)
      );
    }
  }, []);

  const closeOverlay = useCallback((kind) => {
    if (typeof window !== "undefined" && window.history.state?.modal === kind) {
      window.history.back();
      return;
    }
    if (kind === "qa") setAssistantOpen(false);
    if (kind === "approve") setApproveModalOpen(false);
  }, []);

  const handleToggleAssistant = useCallback(() => {
    if (assistantOpen) closeOverlay("qa");
    else openOverlay("qa");
  }, [assistantOpen, closeOverlay, openOverlay]);

  // Sync dark theme class & localStorage (single shared key across landing & dashboard)
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add("dark");
    else root.classList.remove("dark");
    try {
      localStorage.setItem("spend-it-right-theme", isDark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  const handleToggleTheme = () => setIsDark((prev) => !prev);

  const rememberNamesFromPlan = (p) => {
    const next = {};
    for (const c of p?.selected_creators || []) next[c.channel_id] = c.channel_title;
    for (const c of p?.candidate_pool_top || []) next[c.channel_id] = c.channel_title;
    for (const c of p?.conflicts_resolved || []) next[c.channel_id] = c.channel_title;
    setCreatorNamesById((prev) => ({ ...prev, ...next }));
  };

  const runOptimization = useCallback(
    async ({
      preset = activePreset,
      text = customText,
      bud = budget,
      locked = lockedIds,
      excluded = excludedIds,
      prevLocked = null,
      prevExcluded = null,
    } = {}) => {
      if (prevLocked !== null && prevExcluded !== null) {
        lastOverrideRef.current = { locked: prevLocked, excluded: prevExcluded };
      }
      const nextBudget = Math.max(5_000, Number(bud) || 1_000_000);
      const nextText = (text || "").trim();
      setBudget(nextBudget);
      setCustomText(nextText);

      const cacheKey = makePlanCacheKey({ preset, text: nextText, bud: nextBudget, locked, excluded });
      const cached = planCacheRef.current.get(cacheKey);
      if (cached) {
        if (planAbortRef.current) {
          planAbortRef.current.abort();
          planAbortRef.current = null;
        }
        planReqIdRef.current += 1;
        setPlan(cached);
        setApprovedStamp(null);
        setInfeasibleError(null);
        setLoadingPlan(false);
        rememberNamesFromPlan(cached);
        return true;
      }

      if (planAbortRef.current) {
        planAbortRef.current.abort();
      }
      const controller = new AbortController();
      planAbortRef.current = controller;
      const reqId = ++planReqIdRef.current;

      setLoadingPlan(true);
      setInfeasibleError(null);
      try {
        const payload = {
          brief_preset: nextText ? null : preset,
          brief_text: nextText ? nextText : null,
          budget: nextBudget,
          locked_creators: locked,
          excluded_creators: excluded,
        };
        const res = await generatePlan(payload, { signal: controller.signal });
        if (reqId !== planReqIdRef.current || controller.signal.aborted) return false;
        planCacheRef.current.set(cacheKey, res);
        setPlan(res);
        setApprovedStamp(null);
        rememberNamesFromPlan(res);
        return true;
      } catch (err) {
        if (err?.name === "AbortError" || reqId !== planReqIdRef.current) return false;
        if (err.status === 422 || err.code === "INFEASIBLE_PLAN") {
          setErrorKind("infeasible");
          setInfeasibleError(err.message);
        } else {
          setErrorKind("network");
          setInfeasibleError(err.message || "Unable to reach optimization service.");
        }
        return false;
      } finally {
        if (reqId === planReqIdRef.current) {
          setLoadingPlan(false);
          planAbortRef.current = null;
        }
      }
    },
    [activePreset, customText, budget, lockedIds, excludedIds]
  );

  // Seed preset Sunscreen plan from SWR cache for instant paint on repeat visits.
  useEffect(() => {
    const cachedPresets = getCachedPresets();
    const found = (cachedPresets?.presets || []).find((p) => p.brief_id === "sunscreen");
    if (found?.sample_plan) {
      const ck = makePlanCacheKey({ preset: "sunscreen", text: "", bud: 1_000_000, locked: [], excluded: [] });
      if (!planCacheRef.current.has(ck)) {
        planCacheRef.current.set(ck, found.sample_plan);
      }
      setPlan((prev) => prev || found.sample_plan);
    }
  }, []);

  // Smart priority loading & background sequential prefetch (zero choking on single-worker server).
  const startBackgroundPrefetch = useCallback(async () => {
    if (prefetchStartedRef.current) return;
    prefetchStartedRef.current = true;

    await loadCreatorsCatalog();

    for (const presetId of ["gaming_headset", "protein_snack"]) {
      const ck = makePlanCacheKey({ preset: presetId, text: "", bud: 1_000_000, locked: [], excluded: [] });
      if (planCacheRef.current.has(ck)) continue;
      try {
        const res = await generatePlan({
          brief_preset: presetId,
          brief_text: null,
          budget: 1_000_000,
          locked_creators: [],
          excluded_creators: [],
        });
        planCacheRef.current.set(ck, res);
        rememberNamesFromPlan(res);
      } catch {
        // silent background prefetch failure; interactive click will fetch cleanly
      }
    }
  }, [loadCreatorsCatalog]);

  // Boot dashboard data once when entering dashboard view (2.5s delay before showing cold-start banner).
  useEffect(() => {
    if (view === "landing") return undefined;
    if (dashboardBootedRef.current) return undefined;
    dashboardBootedRef.current = true;

    let retryTimer = null;
    let unmounted = false;
    let attempts = 0;

    const wakingTimer = setTimeout(() => {
      if (!unmounted && !healthLoadedRef.current) {
        setHealthStatus("waking");
      }
    }, 2500);

    const check = async () => {
      try {
        const h = await fetchHealth();
        if (unmounted) return;
        clearTimeout(wakingTimer);
        healthLoadedRef.current = true;
        setHealth(h);
        setHealthStatus("online");

        // Priority 1: active Sunscreen plan + backtest in parallel.
        const initialPlanPromise = runOptimization({
          preset: "sunscreen",
          text: "",
          bud: 1_000_000,
          locked: [],
          excluded: [],
        });

        if (!backtestLoadedRef.current) {
          backtestLoadedRef.current = true;
          fetchBacktest()
            .then((bt) => {
              if (!unmounted) setBacktest(bt);
            })
            .catch(() => {
              backtestLoadedRef.current = false;
            });
        }

        // Priority 2: once initial plan settles, quietly prefetch Creators + remaining 2 preset plans.
        await initialPlanPromise;
        if (!unmounted) {
          startBackgroundPrefetch();
        }
      } catch {
        attempts += 1;
        if (unmounted) return;
        if (attempts < 10) {
          retryTimer = setTimeout(check, 4000);
        } else {
          clearTimeout(wakingTimer);
          setHealthStatus("offline");
        }
      }
    };

    check();
    return () => {
      unmounted = true;
      clearTimeout(wakingTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (!healthLoadedRef.current) dashboardBootedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const handleSelectPreset = useCallback(
    (presetId, nextBudget = budget) => {
      setActivePreset(presetId);
      setCustomText("");
      setLockedIds([]);
      setExcludedIds([]);
      runOptimization({ preset: presetId, text: "", bud: nextBudget, locked: [], excluded: [] });
    },
    [budget, runOptimization]
  );

  const handleToggleLock = useCallback(
    (cid, title) => {
      if (title) setCreatorNamesById((prev) => ({ ...prev, [cid]: title }));
      const prevL = lockedIds;
      const prevE = excludedIds;
      const nextL = lockedIds.includes(cid)
        ? lockedIds.filter((id) => id !== cid)
        : [...lockedIds, cid];
      const nextE = excludedIds.filter((id) => id !== cid);
      setLockedIds(nextL);
      setExcludedIds(nextE);
      runOptimization({ locked: nextL, excluded: nextE, prevLocked: prevL, prevExcluded: prevE });
    },
    [lockedIds, excludedIds, runOptimization]
  );

  const handleExclude = useCallback(
    (cid, title) => {
      if (title) setCreatorNamesById((prev) => ({ ...prev, [cid]: title }));
      const prevL = lockedIds;
      const prevE = excludedIds;
      const nextL = lockedIds.filter((id) => id !== cid);
      const nextE = excludedIds.includes(cid) ? excludedIds : [...excludedIds, cid];
      setLockedIds(nextL);
      setExcludedIds(nextE);
      runOptimization({ locked: nextL, excluded: nextE, prevLocked: prevL, prevExcluded: prevE });
    },
    [lockedIds, excludedIds, runOptimization]
  );

  const handleLockFromExplorer = useCallback(
    (cid, title) => {
      navigate("planner");
      handleToggleLock(cid, title);
    },
    [navigate, handleToggleLock]
  );

  const handleExcludeFromExplorer = useCallback(
    (cid, title) => {
      navigate("planner");
      handleExclude(cid, title);
    },
    [navigate, handleExclude]
  );

  const handleRemoveLock = (cid) => {
    const prevL = lockedIds;
    const prevE = excludedIds;
    const nextL = lockedIds.filter((id) => id !== cid);
    setLockedIds(nextL);
    runOptimization({ locked: nextL, excluded: excludedIds, prevLocked: prevL, prevExcluded: prevE });
  };

  const handleRemoveExclude = (cid) => {
    const prevL = lockedIds;
    const prevE = excludedIds;
    const nextE = excludedIds.filter((id) => id !== cid);
    setExcludedIds(nextE);
    runOptimization({ locked: lockedIds, excluded: nextE, prevLocked: prevL, prevExcluded: prevE });
  };

  const handleResetOverrides = () => {
    setLockedIds([]);
    setExcludedIds([]);
    runOptimization({ locked: [], excluded: [] });
  };

  const handleUndoLastOverride = () => {
    const { locked, excluded } = lastOverrideRef.current;
    setLockedIds(locked);
    setExcludedIds(excluded);
    setInfeasibleError(null);
    runOptimization({ locked, excluded });
  };

  const handleApprove = async ({ manager_name, notes }) => {
    if (!plan) return false;
    setApproving(true);
    try {
      const stamp = await approvePlan({
        plan_id: plan.plan_id,
        manager_name,
        notes,
        plan_json: plan,
      });
      setApprovedStamp(stamp);
      const briefLabel =
        plan.brief?.brief_id && plan.brief.brief_id !== "custom"
          ? briefShortLabel(plan.brief.brief_id)
          : plan.brief?.title || "Custom Brief";
      setApprovalHistory((prev) =>
        [
          {
            id: `${stamp.plan_id}-${stamp.approved_at}`,
            label: briefLabel,
            total_spend_inr: plan.total_spend_inr,
            budget_inr: plan.budget_inr,
            approved_at: stamp.approved_at,
            manager_name: stamp.manager_name || null,
            plan_digest: stamp.plan_digest,
            snapshot: { ...plan, approval: stamp },
          },
          ...prev,
        ].slice(0, 5)
      );
      return true;
    } catch (err) {
      setErrorKind("network");
      setInfeasibleError(`Approval rejected: ${err.message}`);
      return false;
    } finally {
      setApproving(false);
    }
  };

  if (view === "landing") {
    return (
      <LandingPage
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
        onNavigate={navigate}
      />
    );
  }

  const isBenchmarkContext = Boolean(
    plan &&
      !customText.trim() &&
      ["sunscreen", "gaming_headset", "protein_snack"].includes(plan.brief?.brief_id) &&
      Number(plan.budget_inr) === 1_000_000 &&
      lockedIds.length === 0 &&
      excludedIds.length === 0
  );

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#FAFAFA] text-[#18181B] transition-colors duration-150 dark:bg-transparent dark:text-white">
      <div className="midnight-backdrop" aria-hidden="true" />
      <div className="no-print sticky top-0 z-30">
        <Suspense fallback={<div className="h-14 border-b border-zinc-200 bg-white/95 dark:border-white/10 dark:bg-black/75" />}>
          <TopNav
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onGoHome={() => navigate("landing")}
            healthStatus={healthStatus}
            onToggleAssistant={handleToggleAssistant}
            assistantOpen={assistantOpen}
            isDark={isDark}
            onToggleTheme={handleToggleTheme}
          />
        </Suspense>
      </div>

      <Suspense fallback={null}>
        <PrintBrief plan={plan} approvedStamp={approvedStamp} />
      </Suspense>

      <main
        className={`no-print relative z-10 mx-auto w-full max-w-[1360px] flex-1 px-3 py-5 sm:px-6 sm:py-6 lg:px-8 ${
          assistantOpen ? "lg:pr-[472px]" : ""
        }`}
      >
        {activeTab === "planner" && (
          <div key="planner" className="animate-tab-enter space-y-6">
            <Suspense fallback={<ViewFallback label="Loading planner…" />}>
              <BriefBar
                activePreset={activePreset}
                activeCustomText={customText}
                activeBudget={budget}
                onSelectPreset={handleSelectPreset}
                onGenerate={(opts) => runOptimization(opts)}
                loading={loadingPlan}
                parsedBrief={plan?.parsed_brief}
              />
              <KpiAndConstraints
                plan={plan}
                backtest={backtest}
                isBenchmarkContext={isBenchmarkContext}
                onOpenBacktest={() => handleTabChange("backtest")}
              />
              <AllocationTable
                plan={plan}
                lockedIds={lockedIds}
                excludedIds={excludedIds}
                creatorNamesById={creatorNamesById}
                onToggleLock={handleToggleLock}
                onExclude={handleExclude}
                onRemoveLock={handleRemoveLock}
                onRemoveExclude={handleRemoveExclude}
                onResetOverrides={handleResetOverrides}
                infeasibleError={infeasibleError}
                errorKind={errorKind}
                onRetryOptimize={() => runOptimization()}
                onDismissError={() => setInfeasibleError(null)}
                onUndoLastOverride={handleUndoLastOverride}
                onApprove={handleApprove}
                approvedStamp={approvedStamp}
                approving={approving}
                modalOpen={approveModalOpen}
                onOpenModal={() => openOverlay("approve")}
                onCloseModal={() => closeOverlay("approve")}
                loading={loadingPlan}
              />
              <ConflictsPanel plan={plan} onQuickLock={handleToggleLock} />
            </Suspense>
          </div>
        )}

        {activeTab === "backtest" && (
          <div key="backtest" className="animate-tab-enter">
            <Suspense fallback={<ViewFallback label="Loading backtest charts…" />}>
              <ProofAndBacktest backtest={backtest} isDark={isDark} />
            </Suspense>
          </div>
        )}

        {activeTab === "explorer" && (
          <div key="explorer" className="animate-tab-enter">
            <Suspense fallback={<ViewFallback label="Loading creator catalog…" />}>
              <CreatorExplorer
                creators={creatorsCatalog}
                isLoading={creatorsLoading}
                isLoaded={creatorsLoaded}
                error={creatorsError}
                onRetry={() => loadCreatorsCatalog({ force: true })}
                lockedIds={lockedIds}
                excludedIds={excludedIds}
                onLockFromExplorer={handleLockFromExplorer}
                onExcludeFromExplorer={handleExcludeFromExplorer}
              />
            </Suspense>
          </div>
        )}
      </main>

      <footer
        className={`no-print relative z-10 border-t border-zinc-200 bg-white/70 px-3 pt-3 text-[11px] text-zinc-500 sm:px-6 lg:px-8 dark:border-white/10 dark:bg-black/60 dark:text-gray-400 dark:backdrop-blur-md ${
          assistantOpen ? "lg:pr-[472px]" : ""
        }`}
        style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center justify-between gap-2">
          <span>Spend It Right</span>

          <div className="relative flex flex-wrap items-center gap-2">
            {approvalHistory.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowHistory((v) => !v);
                    setShowTechInfo(false);
                  }}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-teal-700 transition hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-500/10"
                >
                  Approved History ({approvalHistory.length})
                </button>

                {showHistory && (
                  <div className="animate-panel-expand fixed inset-x-3 bottom-14 z-40 max-h-[65dvh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3.5 text-[11px] text-zinc-600 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-8 sm:right-0 sm:w-80 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        Approved History
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setApprovalHistory([]);
                          setShowHistory(false);
                        }}
                        className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                        Clear
                      </button>
                    </div>
                    <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {approvalHistory.map((item) => (
                        <li key={item.id} className="flex items-start justify-between gap-2 py-2">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                              {item.label} · {formatINR(item.total_spend_inr)}
                            </div>
                            <div className="font-sans text-[10px] text-zinc-500 tabular-nums">
                              {formatUtcTimestamp(item.approved_at)}
                              {item.manager_name ? ` · ${item.manager_name}` : ""}
                            </div>
                            {item.plan_digest && (
                              <div className="font-mono text-[9.5px] text-zinc-400">
                                {String(item.plan_digest).slice(0, 12)}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            title="Download audit JSON"
                            onClick={() =>
                              downloadJson(
                                item.snapshot,
                                `spend-it-right-approved-${String(item.plan_digest || "").slice(0, 8)}.json`
                              )
                            }
                            className="shrink-0 rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setShowTechInfo((v) => !v);
                setShowHistory(false);
              }}
              className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-300"
            >
              <Info className="h-3 w-3" />
              Methodology &amp; Details
            </button>

            {showTechInfo && (
              <div className="animate-panel-expand fixed inset-x-3 bottom-14 z-40 max-h-[65dvh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3.5 text-[11px] text-zinc-600 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-8 sm:right-0 sm:w-72 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300">
                <div className="mb-2 font-semibold text-zinc-900 dark:text-zinc-100">
                  Methodology &amp; Details
                </div>
                <dl className="space-y-1 font-sans tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Dataset</dt>
                    <dd className="text-zinc-900 dark:text-zinc-200">
                      {health ? `${health.creator_count} creators / ${health.post_count.toLocaleString("en-IN")} posts` : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Solver</dt>
                    <dd className="text-zinc-900 dark:text-zinc-200">
                      {health ? `${health.solver} (PuLP ${health.pulp_version})` : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Solve time</dt>
                    <dd className="text-zinc-900 dark:text-zinc-200">
                      {plan?.solver_meta?.solve_time_sec !== undefined
                        ? `${(plan.solver_meta.solve_time_sec * 1000).toFixed(1)} ms`
                        : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Cutoff</dt>
                    <dd className="text-zinc-900 dark:text-zinc-200">
                      {plan?.as_of_date ? String(plan.as_of_date).slice(0, 10) : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Q&amp;A model</dt>
                    <dd className="text-zinc-900 dark:text-zinc-200">
                      {health?.gemini_model || "fallback"}
                    </dd>
                  </div>
                  {approvedStamp?.plan_digest && (
                    <div className="flex justify-between">
                      <dt className="text-zinc-500">Plan digest</dt>
                      <dd className="font-mono text-zinc-900 dark:text-zinc-200">
                        {String(approvedStamp.plan_digest).slice(0, 12)}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
          </div>
        </div>
      </footer>

      <div className="no-print">
        {assistantOpen && (
          <Suspense fallback={null}>
            <AskDrawer
              open={assistantOpen}
              onClose={() => closeOverlay("qa")}
              plan={plan}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
