import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { groupFailures } from "../shared/group-failures";
import { formatTokens } from "../shared/tokens";
import { checkNowRpc, dismissRpc, restoreAgentRpc, reviewNowRpc, type Dashboard, type PrRow, type QualityCounts, type ReviewerStatus } from "../shared/dashboard";
import { Button } from "./button";
import { NextCheck } from "./next-check";
import { ReviewNowDialog, type PrRef } from "./review-now-dialog";
import { ClosedIcon, STATUS_ICONS_WIDTH, StatusIcons } from "./status-icons";
import { awaitsFirstSync, DASHBOARD_QUERY_KEY, useDashboard } from "./use-dashboard";
import { useReviewerManager } from "./use-reviewer-manager";

type ReviewerManager = ReturnType<typeof useReviewerManager>;

type OpenAgent = (agentId: string) => void;
type Styles = ReturnType<typeof createStyles>;
type StartReview = (target: PrRef | null) => void;
interface Screen {
  theme: PluginTheme;
  styles: Styles;
  openAgent?: OpenAgent;
  startReview: StartReview;
  reviewerColors: Map<string, string>;
}

const ScreenContext = createContext<Screen | null>(null);

function useScreen() {
  const value = useContext(ScreenContext);
  if (!value) throw new Error("ReviewsScreen context is missing");
  return value;
}

type Tab = "pull-requests" | "reviewers" | "stats";

const TWO_COLUMNS_MIN_WIDTH = 900;

export function ReviewsScreen({ theme, layout, navigation }: PluginScreenProps) {
  const [reviewTarget, setReviewTarget] = useState<{ target: PrRef | null } | null>(null);
  const [tab, setTab] = useState<Tab>("pull-requests");
  const [width, setWidth] = useState(0);
  const twoColumns = !layout.compact && width >= TWO_COLUMNS_MIN_WIDTH;
  const dashboard = useDashboard();
  const reviewers = dashboard?.reviewers;
  const value = useMemo(
    () => ({
      theme,
      styles: createStyles(theme, layout.compact, twoColumns),
      openAgent: navigation ? (agentId: string) => navigation.openAgent({ agentId }) : undefined,
      startReview: (target: PrRef | null) => setReviewTarget({ target }),
      reviewerColors: new Map((reviewers ?? []).map((reviewer) => [reviewer.id, reviewer.color])),
    }),
    [theme, layout.compact, twoColumns, navigation, reviewers],
  );
  const queryClient = useQueryClient();
  const manager = useReviewerManager(theme, () => void queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY }));
  if (!dashboard) return <Loading />;

  return (
    <ScreenContext.Provider value={value}>
      <View style={value.styles.screen} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        <View style={value.styles.tabBar}>
          <View accessibilityRole="tablist" style={value.styles.tabs}>
            <TabButton label={pullRequestsTabLabel(dashboard)} active={tab === "pull-requests"} onPress={() => setTab("pull-requests")} />
            <TabButton
              label="Reviewers"
              alert={dashboard.reviewers.some((reviewer) => reviewer.error)}
              active={tab === "reviewers"}
              onPress={() => setTab("reviewers")}
            />
            <TabButton label="Stats" active={tab === "stats"} onPress={() => setTab("stats")} />
          </View>
          <View style={value.styles.tabBarEnd}>
            {layout.compact ? (
              <IconButton icon="Plus" label="Review a PR" onPress={() => value.startReview(null)} />
            ) : (
              <Button theme={theme} label="Review a PR" onPress={() => value.startReview(null)} />
            )}
          </View>
        </View>
        <ScrollView key={tab} style={value.styles.scroll} contentContainerStyle={value.styles.content}>
          <View style={value.styles.page}>
            <AutomationStatus dashboard={dashboard} />
            {dashboard.error && <Text style={value.styles.error}>GitHub sync failed: {dashboard.error}</Text>}
            {tab === "pull-requests" && awaitsFirstSync(dashboard) && <FirstSync />}
            {tab === "pull-requests" && !awaitsFirstSync(dashboard) && (
              <>
                <ActionNeeded groups={dashboard.actionNeeded} />
                <PrSection title="In progress" rows={dashboard.inProgress} />
                <PrSection title="Waiting on others" rows={dashboard.waitingOnOthers} startClosed />
                <PrSection title="Reviewed in the last 24 hours" rows={dashboard.recentlyDone} startClosed />
              </>
            )}
            {tab === "reviewers" && <Reviewers reviewers={dashboard.reviewers} manager={manager} />}
            {tab === "stats" && (
              <View style={value.styles.columns}>
                <View style={value.styles.column}>
                  <RecentStats stats={dashboard.recentStats} />
                </View>
                <View style={value.styles.column}>
                  <ReviewQuality quality={dashboard.quality} />
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </View>
      {manager.editor}
      {reviewTarget && (
        <ReviewNowDialog
          theme={theme}
          reviewers={dashboard.reviewers}
          target={reviewTarget.target}
          onStarted={() => void queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY })}
          onClose={() => setReviewTarget(null)}
        />
      )}
    </ScreenContext.Provider>
  );
}

function TabButton({ label, active, alert = false, onPress }: { label: string; active: boolean; alert?: boolean; onPress: () => void }) {
  const { theme, styles } = useScreen();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={alert ? `${label}, has a problem` : label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && styles.rowPressed]}
    >
      <Text style={active ? styles.tabTextActive : styles.tabText}>{label}</Text>
      {alert && <Icon name="TriangleAlert" size={14} color={theme.colors.statusDanger} />}
    </Pressable>
  );
}

function pullRequestsTabLabel(dashboard: Dashboard) {
  const actions = awaitsFirstSync(dashboard) ? 0 : countActions(dashboard.actionNeeded);
  return actions > 0 ? `Pull requests (${actions})` : "Pull requests";
}

function countActions({ agents, reviews, ownPullRequests }: Dashboard["actionNeeded"]) {
  return groupFailures(agents).length + reviews.length + ownPullRequests.length;
}

function FirstSync() {
  const { theme, styles } = useScreen();
  return (
    <View style={styles.firstSync}>
      <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      <Text style={styles.rowHint}>Checking GitHub for the PRs that need you…</Text>
    </View>
  );
}

function AutomationStatus({ dashboard: { reviewers, usageHold, reviewAccounts, syncedAt, nextCheckAt } }: { dashboard: Dashboard }) {
  const { theme, styles } = useScreen();
  const checkNow = useDashboardMutation(useRpc(checkNowRpc));
  const isActive = reviewers.some((reviewer) => reviewer.enabled && reviewer.repos.length > 0);
  const status = !isActive
    ? { icon: "CirclePause", color: theme.colors.foregroundMuted, text: "Automatic reviews are off. Add or resume a reviewer on the Reviewers tab." }
    : usageHold
      ? { icon: "Gauge", color: theme.colors.statusWarning, text: `New automatic reviews wait: ${usageHold}. Running and manual reviews continue.` }
      : { icon: "CirclePlay", color: theme.colors.statusSuccess, text: "Automatic reviews are on." };
  return (
    <View style={styles.status}>
      <Icon name={status.icon} size={16} color={status.color} />
      <Text style={styles.statusText}>
        {status.text}
        <Text style={styles.statusHint}>
          {isActive && nextCheckAt && (
            <>
              {" · "}
              <NextCheck at={nextCheckAt} />
            </>
          )}
          {isActive && reviewAccounts.length > 0 && ` · New reviews use ${reviewAccounts.join(", ")} (ZeroSub)`}
          {syncedAt && ` · GitHub synced ${age(syncedAt)} ago`}
        </Text>
      </Text>
      <IconButton icon="RefreshCw" label="Check GitHub now" onPress={() => checkNow.mutate({})} />
    </View>
  );
}

function ActionNeeded({ groups }: { groups: Dashboard["actionNeeded"] }) {
  const { styles } = useScreen();
  const failures = groupFailures(groups.agents);
  const mostTokens = Math.max(0, ...groups.agents.map((row) => row.tokens ?? 0));
  const count = countActions(groups);
  if (count === 0) return <PrSection title="Action needed" rows={[]} empty="Nothing waits on you." />;
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>Action needed ({count})</Text>
      <PrSection title="Your review" rows={groups.reviews} highlight />
      <PrSection title="Your PRs" rows={groups.ownPullRequests} highlight />
      {failures.length > 0 && (
        <Section title="Review agents" count={failures.length} highlight>
          {failures.map((rows, index) =>
            rows.length === 1 ? (
              <PullRequestRow key={rows[0].key} row={rows[0]} first={index === 0} mostTokens={mostTokens} />
            ) : (
              <FailureGroup key={rows[0].reason} rows={rows} first={index === 0} mostTokens={mostTokens} />
            ),
          )}
        </Section>
      )}
    </View>
  );
}

function FailureGroup({ rows, first, mostTokens }: { rows: PrRow[]; first: boolean; mostTokens: number }) {
  const { theme, styles } = useScreen();
  const [open, setOpen] = useState(false);
  const reviewNow = useRpc(reviewNowRpc);
  const retry = useDashboardMutation(async () => {
    const starts = await Promise.allSettled(rows.map(({ repo, number, reviewerId }) => reviewNow({ repo, number, reviewerId: reviewerId! })));
    const refused = starts.filter((start) => start.status === "rejected");
    if (refused.length > 0) throw new Error(`${count(refused.length, "review")} did not start: ${refused[0].reason.message}`);
  });
  return (
    <>
      <View style={[styles.row, !first && styles.rowDivider]}>
        <View style={styles.rowMain}>
          <View style={styles.rowTitleLine}>
            <View style={styles.rowLead}>
              <Icon name="TriangleAlert" size={14} color={theme.colors.statusDanger} />
            </View>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {count(rows.length, "review")} failed for the same reason
            </Text>
          </View>
          <Details text={`${age(rows[0].at)} ago · ${rows[0].reason}`} open={open} onToggle={() => setOpen(!open)} />
          {retry.error && <Text style={styles.error}>{retry.error.message}</Text>}
        </View>
        <Button theme={theme} label="Retry all" busy={retry.isPending} onPress={() => retry.mutate(undefined)} />
      </View>
      {open && rows.map((row) => <PullRequestRow key={row.key} row={row} first={false} mostTokens={mostTokens} />)}
    </>
  );
}

function count(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

function RecentStats({ stats }: { stats: Dashboard["recentStats"] }) {
  const { styles } = useScreen();
  const totals = [count(stats.reviews, "review"), count(stats.pullRequests, "PR"), `${stats.approved} approved`, count(stats.findings, "finding")];
  return (
    <View style={styles.stats}>
      <Text style={styles.statusText}>Last 24 hours</Text>
      <BarChart
        title="Reviews"
        summary={totals.join(" · ")}
        values={stats.hourly}
        describe={(index) => `${hourLabel(stats.hourly.length - 1 - index)}: ${count(stats.hourly[index], "review")}`}
      />
      <BarChart
        title="Tokens"
        summary={`${formatTokens(stats.tokens)} tokens`}
        values={stats.hourlyTokens}
        describe={(index) => `${hourLabel(stats.hourlyTokens.length - 1 - index)}: ${formatTokens(stats.hourlyTokens[index])} tokens`}
      />
      <View style={styles.chartAxis}>
        <Text style={styles.statusHint}>24 h ago</Text>
        <Text style={styles.statusHint}>Now</Text>
      </View>
    </View>
  );
}

const RELIABLE_FIRST_REVIEWS = 5;

function findingsPerPr({ findings, firstReviews }: QualityCounts) {
  return findings / firstReviews;
}

function percent(value: number, total: number) {
  return `${Math.round((100 * value) / total)}%`;
}

// Only a first review sees the whole PR, so only first reviews compare PRs with each other.
function ReviewQuality({ quality }: { quality: Dashboard["quality"] }) {
  const { styles } = useScreen();
  const { total, repos } = quality;
  if (total.firstReviews === 0) return null;
  const worst = Math.max(...repos.map(findingsPerPr));
  return (
    <View style={styles.stats}>
      <Text style={styles.statusText}>PR quality · first reviews</Text>
      <Text style={styles.statusHint}>Last 24 hours</Text>
      <View style={styles.qualityHeadline}>
        <Text style={styles.qualityNumber}>{findingsPerPr(total).toFixed(1)}</Text>
        <Text style={styles.statusHint}>findings per PR (lower is better)</Text>
      </View>
      <Text style={styles.statusHint}>
        {percent(total.approved, total.firstReviews)} approved at once · {percent(total.clean, total.firstReviews)} with no findings · {count(total.firstReviews, "PR")}
      </Text>
      {total.firstReviews < RELIABLE_FIRST_REVIEWS && <Text style={styles.statusHint}>Too few PRs for a reliable number.</Text>}
      <DailyQuality daily={quality.daily} />
      {repos.length > 1 && (
        <View style={styles.chartBlock}>
          <Text style={styles.statusHint}>Findings per PR, by repo</Text>
          {repos.map((repo) => (
            <View key={repo.repo} style={styles.qualityRow}>
              <Text style={styles.qualityRepo} numberOfLines={1}>
                {repo.repo.split("/")[1]}
              </Text>
              <View style={styles.qualityTrack}>
                <View style={[styles.qualityBar, { width: `${worst > 0 ? (findingsPerPr(repo) / worst) * 100 : 0}%` as const }]} />
              </View>
              <Text style={styles.qualityValue}>
                {findingsPerPr(repo).toFixed(1)} · {count(repo.firstReviews, "PR")}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function hourLabel(hoursAgo: number) {
  return hoursAgo === 0 ? "Last hour" : `${hoursAgo} h ago`;
}

function DailyQuality({ daily }: { daily: Dashboard["quality"]["daily"] }) {
  const { styles } = useScreen();
  const describe = (index: number) => {
    const day = daily[index];
    if (day.firstReviews === 0) return `${day.date}: no first reviews`;
    return `${day.date}: ${findingsPerPr(day).toFixed(1)} findings per PR · ${count(day.firstReviews, "PR")} · ${percent(day.approved, day.firstReviews)} approved at once`;
  };
  const values = daily.map((day) => (day.firstReviews > 0 ? findingsPerPr(day) : 0));
  return (
    <>
      <BarChart
        title="Each day (UTC)"
        summary={`max ${Math.max(...values).toFixed(1)} · pale = fewer than ${RELIABLE_FIRST_REVIEWS} PRs`}
        values={values}
        describe={describe}
        faded={(index) => daily[index].firstReviews < RELIABLE_FIRST_REVIEWS}
      />
      <View style={styles.chartAxis}>
        <Text style={styles.statusHint}>{daily[0].date}</Text>
        <Text style={styles.statusHint}>Today</Text>
      </View>
    </>
  );
}

// One bar for each value, oldest at the left. Hovering a bar shows its description instead of the summary.
function BarChart({
  title,
  summary,
  values,
  describe,
  faded = () => false,
}: {
  title: string;
  summary: string;
  values: number[];
  describe: (index: number) => string;
  faded?: (index: number) => boolean;
}) {
  const { styles } = useScreen();
  const [hovered, setHovered] = useState<number | null>(null);
  const highest = Math.max(1, ...values);
  const label = hovered === null ? summary : describe(hovered);
  return (
    <View style={styles.chartBlock}>
      <Text style={styles.statusHint}>
        {title}: {label}
      </Text>
      <View style={styles.chart} accessibilityLabel={`${title}, oldest first: ${values.map((_, index) => describe(index)).join(", ")}`}>
        {values.map((value, index) => (
          <Pressable
            key={index}
            style={styles.chartSlot}
            onHoverIn={() => setHovered(index)}
            onHoverOut={() => setHovered(null)}
            onPressIn={() => setHovered(index)}
            onPressOut={() => setHovered(null)}
          >
            <View
              style={[
                value > 0 ? styles.chartBar : styles.chartEmpty,
                value > 0 && { height: `${(value / highest) * 100}%` as const },
                faded(index) && styles.chartFaded,
                hovered === index && styles.chartHover,
              ]}
            />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function PrSection({
  title,
  rows,
  empty,
  highlight = false,
  startClosed = false,
}: {
  title: string;
  rows: PrRow[];
  empty?: string;
  highlight?: boolean;
  startClosed?: boolean;
}) {
  if (rows.length === 0 && !empty) return null;
  const mostTokens = Math.max(0, ...rows.map((row) => row.tokens ?? 0));
  return (
    <Section title={title} count={rows.length} highlight={highlight && rows.length > 0} startClosed={startClosed}>
      {rows.length === 0 && empty && <SettingsRow label={empty} />}
      {rows.map((row, index) => (
        <PullRequestRow key={row.key} row={row} first={index === 0} mostTokens={mostTokens} />
      ))}
    </Section>
  );
}

function Section({
  title,
  count,
  highlight = false,
  startClosed = false,
  children,
}: {
  title: string;
  count: number;
  highlight?: boolean;
  startClosed?: boolean;
  children: ReactNode;
}) {
  const { theme, styles } = useScreen();
  const [open, setOpen] = useState(!startClosed);
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.sectionHeader, pressed && styles.rowPressed]}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
        <Text style={styles.sectionTitle}>{count > 0 ? `${title} (${count})` : title}</Text>
      </Pressable>
      {open && (
        <View>
          <SettingsCard>{children}</SettingsCard>
          {highlight && <View pointerEvents="none" style={styles.highlight} />}
        </View>
      )}
    </View>
  );
}

function PullRequestRow({ row, first, mostTokens }: { row: PrRow; first: boolean; mostTokens: number }) {
  const { theme, styles, openAgent } = useScreen();
  const restore = useDashboardMutation(useRpc(restoreAgentRpc));
  const [detailsOpen, setDetailsOpen] = useState(false);
  const opensAgent = Boolean(row.agentId && openAgent);
  const open = async () => {
    if (!opensAgent) return void openExternalUrl(row.url);
    if (row.archived) await restore.mutateAsync({ agentId: row.agentId! }).catch(() => undefined);
    openAgent!(row.agentId!);
  };
  return (
    <View style={[styles.row, !first && styles.rowDivider]}>
      <View style={styles.rowMain}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={opensAgent ? `Open the review agent for ${row.repo}#${row.number}` : `Open ${row.repo}#${row.number} on GitHub`}
          onPress={open}
          style={({ pressed }) => [styles.rowTitleLine, pressed && styles.rowPressed]}
        >
          <View style={[styles.rowLead, !row.status && !row.closed && styles.rowLeadEmpty]}>
            {row.status ? <StatusIcons theme={theme} status={row.status} /> : row.closed && <ClosedIcon theme={theme} />}
          </View>
          <Text style={styles.rowTitle} numberOfLines={detailsOpen ? undefined : 1}>
            {row.title}
          </Text>
        </Pressable>
        <Details text={describe(row)} open={detailsOpen} onToggle={() => setDetailsOpen(!detailsOpen)} />
      </View>
      <View style={styles.actions}>
        {row.tokens ? <TokenMeter tokens={row.tokens} most={mostTokens} /> : null}
        <ReviewerBadge name={row.reviewer} reviewerId={row.reviewerId} />
        <RowActions row={row} />
      </View>
    </View>
  );
}

function Details({ text, open, onToggle }: { text: string; open: boolean; onToggle: () => void }) {
  const { theme, styles } = useScreen();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle} style={styles.details}>
      <View style={[styles.rowLead, styles.detailsIcon]}>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
      </View>
      <Text style={styles.rowHint} numberOfLines={open ? undefined : 1}>
        {text}
      </Text>
    </Pressable>
  );
}

// The bar compares the review with the largest one in the same list.
function TokenMeter({ tokens, most }: { tokens: number; most: number }) {
  const { styles } = useScreen();
  return (
    <View style={styles.tokenMeter} accessibilityLabel={`${formatTokens(tokens)} tokens`}>
      <Text style={styles.tokenText}>{formatTokens(tokens)}</Text>
      <View style={styles.tokenTrack}>
        <View style={[styles.tokenFill, { width: `${Math.max(4, (tokens / Math.max(most, 1)) * 100)}%` as const }]} />
      </View>
    </View>
  );
}

function ReviewerBadge({ name, reviewerId }: { name: string | null; reviewerId: string | null }) {
  const { theme, styles, reviewerColors } = useScreen();
  const color = (reviewerId && reviewerColors.get(reviewerId)) || theme.colors.accent;
  return (
    <View style={[styles.badge, name ? { borderColor: color, backgroundColor: `${color}22` } : { borderColor: theme.colors.border }]}>
      <Icon name={name ? "Bot" : "BotOff"} size={12} color={name ? color : theme.colors.foregroundMuted} />
      <Text style={[styles.badgeText, { color: name ? theme.colors.foreground : theme.colors.foregroundMuted }]}>
        {name ?? "No reviewer"}
      </Text>
    </View>
  );
}

function RowActions({ row }: { row: PrRow }) {
  const { styles, startReview } = useScreen();
  const dismiss = useDashboardMutation(useRpc(dismissRpc));
  return (
    <>
      <IconButton icon="Play" label="Review now" onPress={() => startReview({ repo: row.repo, number: row.number, reviewerId: row.reviewerId })} />
      <IconButton icon="ExternalLink" label="Open on GitHub" onPress={() => openExternalUrl(row.url)} />
      {row.dismissible ? (
        <IconButton icon="X" label="Dismiss" onPress={() => dismiss.mutate({ key: row.key })} />
      ) : (
        <View style={styles.iconButtonSlot} />
      )}
    </>
  );
}

function Reviewers({ reviewers, manager }: { reviewers: ReviewerStatus[]; manager: ReviewerManager }) {
  const { theme } = useScreen();
  return (
    <SettingsSection
      title="Reviewers"
      trailing={<Button theme={theme} label="Add reviewer" onPress={manager.addReviewer} />}
    >
      <SettingsCard>
        {reviewers.length === 0 && <SettingsRow label="No reviewers" hint="Add a reviewer to start automatic reviews." />}
        {reviewers.map((reviewer) => (
          <ReviewerRow key={reviewer.id} reviewer={reviewer} manager={manager} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function ReviewerRow({ reviewer, manager }: { reviewer: ReviewerStatus; manager: ReviewerManager }) {
  return (
    <SettingsRow
      label={reviewer.enabled ? reviewer.name : `${reviewer.name} (paused)`}
      hint={describeReviewer(reviewer)}
      error={reviewer.error}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Icon name="Bot" size={16} color={reviewer.color} />
        <IconButton
          icon={reviewer.enabled ? "Pause" : "Play"}
          label={reviewer.enabled ? `Pause ${reviewer.name}` : `Resume ${reviewer.name}`}
          onPress={() => manager.setEnabled(reviewer.id, !reviewer.enabled)}
        />
        <IconButton icon="Pencil" label={`Edit ${reviewer.name}`} onPress={() => manager.editReviewer(reviewer.id)} />
      </View>
    </SettingsRow>
  );
}

function IconButton({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  const { theme, styles } = useScreen();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
    >
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function useDashboardMutation<Input>(call: (input: Input) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSettled: () => queryClient.invalidateQueries({ queryKey: DASHBOARD_QUERY_KEY }),
  });
}

function describe(row: PrRow) {
  return [`${repoName(row.repo)}#${row.number}`, `${age(row.at)} ago`, row.reason, row.author && `by ${row.author}`].filter(Boolean).join(" · ");
}

function repoName(repo: string) {
  return repo.split("/")[1] ?? repo;
}

function describeReviewer(reviewer: ReviewerStatus) {
  const repos = reviewer.repos.map(({ repo, checkout }) => (checkout ? repoName(repo) : `${repoName(repo)} (no local project)`)).join(", ");
  return `${repos || "No repos"} · ${reviewer.enabled ? describeCheck(reviewer) : "Paused."}`;
}

function describeCheck({ lastPollAt, lastResult, skipped }: ReviewerStatus) {
  if (!lastPollAt) return "Not checked yet.";
  return [`checked ${age(lastPollAt)} ago.`, lastResult && `${lastResult}.`, skipped].filter(Boolean).join(" ");
}

function age(iso: string) {
  const minutes = Math.round(Math.abs(Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "less than 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}

function createStyles(theme: PluginTheme, compact: boolean, twoColumns: boolean) {
  const { colors } = theme;
  return {
    screen: { flex: 1, minHeight: 0, backgroundColor: colors.surface0 },
    tabBar: {
      flexDirection: "row" as const,
      alignItems: "stretch" as const,
      height: 44,
      paddingHorizontal: compact ? 4 : 20,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    tabs: { flexDirection: "row" as const },
    tabBarEnd: { marginLeft: "auto" as const, marginRight: 12, justifyContent: "center" as const },
    tab: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 6,
      paddingHorizontal: 12,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    tabActive: { borderBottomColor: colors.accent },
    tabText: { color: colors.foregroundMuted, fontSize: 13 },
    tabTextActive: { color: colors.foreground, fontSize: 13 },
    scroll: { flex: 1 },
    content: { paddingHorizontal: compact ? 16 : 32, paddingVertical: compact ? 12 : 16, alignItems: "center" as const },
    page: { width: "100%" as const, maxWidth: 1800, gap: 16 },
    firstSync: { alignItems: "center" as const, gap: 12, paddingVertical: 48 },
    columns: { flexDirection: twoColumns ? ("row" as const) : ("column" as const), gap: 24 },
    column: { flex: twoColumns ? 1 : undefined, minWidth: 0, gap: 24 },
    actions: { flexDirection: "row" as const, alignItems: "center" as const, alignSelf: compact ? ("flex-end" as const) : ("center" as const), gap: 4 },
    highlight: {
      position: "absolute" as const,
      left: 0,
      top: 0,
      bottom: 0,
      width: 3,
      borderTopLeftRadius: 8,
      borderBottomLeftRadius: 8,
      backgroundColor: colors.statusWarning,
    },
    error: { color: colors.statusDanger, fontSize: 13 },
    group: { gap: 12 },
    row: {
      flexDirection: compact ? ("column" as const) : ("row" as const),
      alignItems: compact ? ("stretch" as const) : ("center" as const),
      gap: compact ? 8 : 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
    rowMain: { flex: compact ? undefined : 1, minWidth: 0, gap: 4 },
    rowPressed: { opacity: 0.6 },
    rowTitleLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    rowLead: { width: compact ? undefined : STATUS_ICONS_WIDTH, flexShrink: 0 },
    rowLeadEmpty: { display: compact ? ("none" as const) : ("flex" as const) },
    rowTitle: { color: colors.foreground, fontSize: 14, flexShrink: 1 },
    rowHint: { color: colors.foregroundMuted, fontSize: 13, flexShrink: 1 },
    details: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 8 },
    detailsIcon: { paddingTop: 1 },
    section: { gap: 8 },
    sectionHeader: { flexDirection: "row" as const, alignItems: "center" as const, alignSelf: "flex-start" as const, gap: 4, paddingVertical: 4 },
    sectionTitle: { color: colors.foregroundMuted, fontSize: 13 },
    groupTitle: { color: colors.foreground, fontSize: 15, fontWeight: "600" as const },
    badge: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      minWidth: 88,
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 2,
      marginRight: 4,
      borderRadius: 999,
      borderWidth: 1,
    },
    badgeText: { fontSize: 12 },
    tokenMeter: { width: 56, gap: 3, marginRight: 12, alignItems: "flex-end" as const },
    tokenText: { color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums" as const] },
    tokenTrack: { width: "100%" as const, height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" as const },
    tokenFill: { height: "100%" as const, borderRadius: 2, backgroundColor: colors.accent },
    status: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    statusText: { flex: 1, color: colors.foreground, fontSize: 13 },
    statusHint: { color: colors.foregroundMuted, fontSize: 12 },
    stats: { gap: 6, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 },
    chartBlock: { gap: 4, marginTop: 4 },
    chart: { flexDirection: "row" as const, alignItems: "flex-end" as const, height: 48, gap: 2 },
    chartSlot: { flex: 1, height: "100%" as const, justifyContent: "flex-end" as const },
    chartBar: { backgroundColor: colors.accent, borderTopLeftRadius: 2, borderTopRightRadius: 2, minHeight: 2 },
    chartEmpty: { backgroundColor: colors.border, height: 1 },
    chartHover: { opacity: 0.6 },
    chartFaded: { opacity: 0.35 },
    chartAxis: { flexDirection: "row" as const, justifyContent: "space-between" as const },
    qualityHeadline: { flexDirection: "row" as const, alignItems: "baseline" as const, gap: 8 },
    qualityNumber: { color: colors.foreground, fontSize: 28, fontWeight: "600" as const },
    qualityRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    qualityRepo: { color: colors.foregroundMuted, fontSize: 12, width: 120 },
    qualityTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
    qualityBar: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
    qualityValue: { color: colors.foregroundMuted, fontSize: 12, width: 80, textAlign: "right" as const },
    iconButton: { padding: 6, borderRadius: 6 },
    iconButtonSlot: { width: 28 },
    iconButtonPressed: { backgroundColor: colors.surface2 },
  };
}
