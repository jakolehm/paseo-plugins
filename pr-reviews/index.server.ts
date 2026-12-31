import type { PluginServerContext, PluginSettingsState } from "@getpaseo/plugin/server";
import { checkNowRpc, dashboardRpc, dismissRpc, restoreAgentRpc, reviewNowRpc } from "./shared/dashboard";
import { sandboxStatusRpc } from "./shared/sandbox";
import { reviewSettings, settingsBackupRpc } from "./shared/settings";
import { ASSISTANT_INSTRUCTIONS, assistantTools, isAssistantSession } from "./server/assistant-tools";
import { Attention } from "./server/attention";
import { Daemon } from "./server/daemon";
import { buildDashboard } from "./server/dashboard";
import { GitHub } from "./server/github";
import { QualityHistory } from "./server/quality-history";
import { ReviewRunner } from "./server/review-runner";
import { ReviewStore } from "./server/review-store";
import { probeSandbox } from "./server/sandbox-probe";
import { SettingsBackup } from "./server/settings-backup";
import { UsageGuard } from "./server/usage-guard";
import { Watcher } from "./server/watcher";

export default function contribute(server: PluginServerContext) {
  const github = new GitHub();
  const daemon = new Daemon();
  const store = new ReviewStore();
  const sandboxStatus = probeSandbox();
  const history = new QualityHistory();
  history.record(store.records());
  const runner = new ReviewRunner(daemon, store, github, sandboxStatus, history);
  const attention = new Attention();
  const watcher = new Watcher(github, daemon, store, runner, attention, new UsageGuard(daemon));
  void runner.resume();

  server.handle(sandboxStatusRpc, () => sandboxStatus);
  server.handle(dashboardRpc, () => buildDashboard(store, watcher, attention, history));
  server.handle(checkNowRpc, () => {
    watcher.runNow();
    return {};
  });
  server.handle(reviewNowRpc, async ({ repo, number, reviewerId }) => {
    await watcher.reviewNow(repo, number, reviewerId);
    return {};
  });
  server.handle(restoreAgentRpc, async ({ agentId }) => {
    await runner.restore(agentId);
    return {};
  });

  server.handle(dismissRpc, ({ key }) => {
    store.dismiss(key);
    return {};
  });

  const backup = new SettingsBackup();
  server.handle(settingsBackupRpc, () => ({ backup: backup.load() }));

  const settings = server.registerSettings(reviewSettings);
  const applySettings = (state: PluginSettingsState<typeof reviewSettings.schema>) => {
    if (state.status !== "ready") return;
    watcher.configure(state.values);
    backup.save(state.values);
  };
  void settings.read().then(applySettings, () => undefined);
  const unsubscribe = settings.subscribe(applySettings);

  const tools = assistantTools({
    dashboard: () => buildDashboard(store, watcher, attention, history),
    records: () => store.records(),
    startReview: async (repo, number) => {
      const reviewer = watcher.reviewerFor(repo);
      if (!reviewer) throw new Error(`No reviewer covers ${repo}`);
      await watcher.reviewNow(repo, number, reviewer.id);
    },
    dismiss: (key) => store.dismiss(key),
  });
  const removeAssistantHook = server.addHook("agent.open.before", async ({ request }) => {
    if (!request.capabilities.tools) return;
    const state = await settings.read().catch(() => null);
    if (state?.status !== "ready" || !isAssistantSession(request, state.values.assistantWorkspaceId)) return;
    return {
      ...request,
      tools: [...request.tools, ...tools],
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ASSISTANT_INSTRUCTIONS],
    };
  });

  return () => {
    removeAssistantHook();
    unsubscribe();
    watcher.dispose();
    runner.dispose();
    void daemon.close();
  };
}
