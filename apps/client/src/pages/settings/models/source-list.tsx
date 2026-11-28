import type {
  LlmAccounts,
  LlmConnection,
  LlmModel,
  ProviderCheck,
  ProviderSummary,
  ProvidersView,
  SourceQuota,
} from "@eta/client-contracts";
import type { JSX, ViewRef } from "nsh";
import type { EntityStatus } from "../section";
import type { DisplayedSourceSummary } from "./source-summaries";
import { keyMissing, providerLabel } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import {
  ActionItem,
  ActionMenu,
  colors,
  focusRing,
  Icon,
  Label,
  row,
} from "../../../components";
import { showToast } from "../../../components/toast";
import {
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../../components/tokens";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { Card, SearchField } from "../../../ui";
import { LetterBox, StatusLine } from "../section";
import { logoKey, useSourceLogos } from "./logos";
import { billingClock, localTime, percentText } from "./quota";

/** The bar showing how much of a source's quota is used. */
const usageBarWidth = 56;
/** Two cards leave an even gutter at any non-phone settings width. */
const tileWidth = { narrow: "100%", wide: "48%" } as const;

/** Every model source in one list: the gateway's accounts first, then the config's providers. */
export function useModelSources() {
  const host = useHost();
  const providers = () =>
    host.section<ProvidersView>("providers", "config")?.providers ?? [];
  const accounts = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connections ?? [];
  const count = () => providers().length + accounts().length;
  return { providers, accounts, count };
}

export function ModelSourceList(props: {
  phone: boolean;
  summaries: DisplayedSourceSummary[];
  query?: string;
  onQuery?: (value: string) => void;
  onProvider: (provider: ProviderSummary) => void;
  /** Opens an account's subscription detail. */
  onAccount: (id: string, connector: string) => void;
  /** Each row's pressable part, keyed `account:<id>` or `source:<id>`. */
  onRef: (key: string, node: ViewRef) => void;
}) {
  const host = useHost();
  const now = billingClock();
  const narrow = () => props.phone && windowSize().width <= 320;
  const c = colors();
  const { providers, accounts: rawAccounts } = useModelSources();
  const pendingEnabled = signal<Record<string, boolean>>({});
  const accounts = () => {
    const overrides = pendingEnabled();
    if (!Object.keys(overrides).length) return rawAccounts();
    return rawAccounts().map((account) => {
      if (!(account.id in overrides)) return account;
      const enabled = overrides[account.id];
      return {
        ...account,
        state: enabled
          ? account.state === "disabled"
            ? ("active" as const)
            : account.state
          : ("disabled" as const),
      };
    });
  };
  function toggleAccount(id: string, enabled: boolean) {
    pendingEnabled.update((all) => ({ ...all, [id]: enabled }));
    void host
      .call("llm", "setEnabled", { id, enabled })
      .then(() => {
        setTimeout(() => {
          pendingEnabled.update((all) => {
            if (all[id] !== enabled) return all;
            const { [id]: _, ...rest } = all;
            return rest;
          });
        }, 1500);
      })
      .catch((problem: unknown) => {
        pendingEnabled.update((all) => {
          if (all[id] !== enabled) return all;
          const { [id]: _, ...rest } = all;
          return rest;
        });
        showToast({
          title: uiText("saveFailed"),
          body: problem instanceof Error ? problem.message : String(problem),
          tone: "red",
          action: {
            label: uiText("retry"),
            onPress: () => toggleAccount(id, enabled),
          },
        });
      });
  }
  const logo = useSourceLogos();
  const checks = () =>
    host.section<Record<string, ProviderCheck>>("providers", "checks") ?? {};
  const models = () => host.list<LlmModel>("llm", "models");
  const connector = (item: LlmConnection) =>
    host
      .section<LlmAccounts>("llm", "accounts")
      ?.connectors.find((entry) => entry.id === item.connector);
  const accountTitle = (account: LlmConnection) => {
    const name = connector(account)?.name ?? account.connector;
    const peers = accounts().filter((a) => a.connector === account.connector);
    if (peers.length < 2) return name;
    const ambiguous = peers.some(
      (a) => a.id !== account.id && a.label === account.label,
    );
    return `${name} · ${account.label}${ambiguous ? ` (${account.id})` : ""}`;
  };
  const providerStatus = (item: ProviderSummary): EntityStatus => {
    const check = checks()[item.id];
    if (keyMissing(item))
      return { label: uiText("sourceNeedsKey"), color: c().warning };
    if (check?.state === "invalid_key")
      return { label: uiText("sourceKeyRefused"), color: c().red };
    if (check?.state === "unreachable")
      return { label: uiText("sourceUnreachable"), color: c().red };
    return { label: uiText("sourceWorking"), color: c().green };
  };
  const quota = (item: LlmConnection) => {
    const match = props.summaries.find(
      (s) => s.source === "account" && s.id === item.id,
    );
    if (
      item.state !== "active" ||
      !item.quotaRevision ||
      match?.source !== "account" ||
      match.quotaRevision !== item.quotaRevision
    )
      return undefined;
    const value = match.value?.quota;
    return value && (!value.resetsAt || Date.parse(value.resetsAt) > now())
      ? { ...value, previousAt: match.previousAt }
      : undefined;
  };
  const usedText = (value: SourceQuota) =>
    uiText("modelWeeklyUsed", {
      percent: percentText(value.usedPercent),
    });
  const balance = (item: ProviderSummary) => {
    const match = props.summaries.find(
      (s) => s.source === "provider" && s.id === item.id,
    );
    return item.balanceRevision &&
      match?.source === "provider" &&
      match.balanceRevision === item.balanceRevision &&
      match.value
      ? {
          amounts: match.value.balance.lines.map(
            (line) =>
              `${line.currency} ${/^-?0+(?:\.0+)?$/.test(line.available) ? "0.00" : line.available}`,
          ),
          previousAt: match.previousAt,
        }
      : undefined;
  };
  const previousText = (time: number) =>
    uiText("modelBillingPrevious", {
      time: new Intl.DateTimeFormat(formatLocale(), {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(time),
    });
  const modelCount = (item: LlmConnection) =>
    uiText("sourceModelCount", {
      count: models().filter(
        (model) => model.connector === item.connector && model.available,
      ).length,
    });
  const accountStatus = (item: LlmConnection): EntityStatus => {
    if (item.state === "disabled")
      return { label: uiText("sourceDisabled"), color: c().faint };
    if (item.state === "needs_login" || item.state === "error")
      return item.error?.code === "invalid_api_key"
        ? { label: uiText("sourceKeyRefused"), color: c().red }
        : { label: uiText("sourceNeedsLogin"), color: c().warning };
    return { label: uiText("sourceWorking"), color: c().green };
  };
  const query = () => (props.query ?? "").trim().toLowerCase();
  const matches = (...labels: string[]) =>
    labels.some((label) => label.toLowerCase().includes(query()));
  const visibleAccounts = () =>
    accounts().filter((item) =>
      matches(accountTitle(item), item.label, item.connector),
    );
  const visibleProviders = () =>
    providers().filter((item) =>
      matches(
        providerLabel(item),
        item.baseUrl,
        ...item.models.map((model) => model.name ?? model.id),
      ),
    );
  return (
    <View style={{ padding: space[16], gap: space[12] }}>
      <If when={props.onQuery}>
        {(change) => (
          <SearchField
            label={uiText("modelSourcesSearch")}
            value={props.query ?? ""}
            onChange={(value) => change()(value)}
          />
        )}
      </If>
      <If when={!visibleAccounts().length && !visibleProviders().length}>
        <Label variant="small" tone="muted">
          {uiText("modelSourcesNoMatches")}
        </Label>
      </If>
      <View
        style={{
          ...row,
          alignItems: "stretch",
          justifyContent: "space-between",
          flexWrap: "wrap",
          rowGap: space[12],
        }}
      >
        <Each of={visibleAccounts()} key={(item) => item.id}>
          {(item) => (
            <SourceTile
              phone={props.phone}
              title={accountTitle(item())}
              titleTone={item().state === "disabled" ? "muted" : "ink"}
              leading={
                <LetterBox
                  name={connector(item())?.name ?? item().label}
                  logo={logo(logoKey.connector(item().connector))}
                />
              }
              meta={
                <View style={{ gap: space[2] }}>
                  <View
                    style={{
                      ...row,
                      flexWrap: "wrap",
                      columnGap: space[8],
                      rowGap: space[2],
                    }}
                  >
                    <Label variant="small" tone="muted">
                      {modelCount(item())}
                    </Label>
                    <If when={quota(item())}>
                      {(value) => (
                        <View
                          style={{
                            ...row,
                            gap: space[4],
                            maxWidth: "100%",
                            opacity:
                              value().previousAt === undefined
                                ? 1
                                : opacity.muted,
                          }}
                        >
                          <View
                            style={{
                              width: usageBarWidth,
                              height: space[4],
                              flexShrink: 0,
                              borderWidth: 1,
                              borderColor: c().strong,
                            }}
                          >
                            <View
                              style={{
                                width: (54 * value().usedPercent) / 100,
                                height: space[2],
                                backgroundColor: c().ink,
                              }}
                            />
                          </View>
                          <Label variant="small" tone="muted">
                            {usedText(value())}
                          </Label>
                        </View>
                      )}
                    </If>
                  </View>
                  <If when={quota(item())?.resetsAt}>
                    {(time) => (
                      <Label
                        variant="small"
                        tone="muted"
                        style={{
                          opacity:
                            quota(item())?.previousAt === undefined
                              ? 1
                              : opacity.muted,
                        }}
                      >
                        {uiText("modelQuotaResetsAt", {
                          time: localTime(time()),
                        })}
                      </Label>
                    )}
                  </If>
                  <If when={quota(item())?.previousAt}>
                    {(time) => (
                      <Label variant="small" tone="muted">
                        {previousText(time())}
                      </Label>
                    )}
                  </If>
                </View>
              }
              status={accountStatus(item())}
              accessibilityLabel={[
                item().label,
                item().connector,
                item().state,
                quota(item()) && usedText(quota(item())!),
                quota(item())?.resetsAt &&
                  uiText("modelQuotaResetsAt", {
                    time: localTime(quota(item())?.resetsAt),
                  }),
                quota(item())?.previousAt &&
                  previousText(quota(item())!.previousAt!),
              ]
                .filter(Boolean)
                .join(" · ")}
              controlRef={(node) => props.onRef(`account:${item().id}`, node)}
              onPress={() => props.onAccount(item().id, item().connector)}
              menuLabel={item().label}
              menu={
                <ActionItem
                  label={
                    item().state === "disabled"
                      ? uiText("enable")
                      : uiText("disable")
                  }
                  onSelect={() =>
                    toggleAccount(item().id, item().state === "disabled")
                  }
                />
              }
            />
          )}
        </Each>
        <Each of={visibleProviders()} key={(item) => item.id}>
          {(item) => (
            <SourceTile
              phone={props.phone}
              title={providerLabel(item())}
              leading={
                <LetterBox
                  name={providerLabel(item())}
                  logo={logo(logoKey.provider(item().id))}
                />
              }
              meta={
                <View style={{ gap: space[2] }}>
                  <View
                    style={
                      narrow()
                        ? { alignItems: "flex-start", gap: space[4] }
                        : {
                            ...row,
                            alignItems: "flex-start",
                            gap: props.phone ? space[16] : space[8],
                          }
                    }
                  >
                    <Label variant="small" tone="muted">
                      {uiText("sourceModelCount", {
                        count: item().models.length,
                      })}
                    </Label>
                    <If when={balance(item())}>
                      {(value) => (
                        <View
                          style={{
                            ...(narrow()
                              ? { alignItems: "flex-start" as const }
                              : { ...row, flex: 1 }),
                            minWidth: 0,
                            flexWrap: "wrap",
                            columnGap: space[8],
                            rowGap: narrow() ? space[4] : space[2],
                            opacity:
                              value().previousAt === undefined
                                ? 1
                                : opacity.muted,
                          }}
                        >
                          <Each of={value().amounts}>
                            {(amount) => (
                              <Label variant="small" tone="muted">
                                {amount()}
                              </Label>
                            )}
                          </Each>
                        </View>
                      )}
                    </If>
                  </View>
                  <If when={balance(item())?.previousAt}>
                    {(time) => (
                      <Label variant="small" tone="muted">
                        {previousText(time())}
                      </Label>
                    )}
                  </If>
                </View>
              }
              accessibilityLabel={[
                providerLabel(item()),
                ...(balance(item())?.amounts ?? []),
                balance(item())?.previousAt &&
                  previousText(balance(item())!.previousAt!),
              ]
                .filter(Boolean)
                .join(" · ")}
              status={providerStatus(item())}
              controlRef={(node) => props.onRef(`source:${item().id}`, node)}
              onPress={() => props.onProvider(item())}
            />
          )}
        </Each>
      </View>
    </View>
  );
}

function SourceTile(props: {
  phone: boolean;
  title: string;
  titleTone?: "ink" | "muted";
  leading: JSX.Element;
  meta: JSX.Element;
  status: EntityStatus;
  accessibilityLabel: string;
  controlRef: (node: ViewRef) => void;
  onPress: () => void;
  menu?: JSX.Element;
  menuLabel?: string;
}) {
  const c = colors();
  return (
    <Card
      surface="canvas"
      style={{ width: props.phone ? tileWidth.narrow : tileWidth.wide }}
    >
      <View
        role="button"
        accessibilityLabel={props.accessibilityLabel}
        ref={props.controlRef}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          flex: 1,
          gap: space[8],
          padding: space[12],
          minWidth: 0,
          cursor: "pointer",
        }}
      >
        <View
          style={{
            ...row,
            gap: space[8],
            paddingRight: props.menu ? control.sm + space[4] : 0,
          }}
        >
          {props.leading}
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label
              weight={weight.strong}
              tone={props.titleTone ?? "ink"}
              lines={1}
            >
              {props.title}
            </Label>
            <StatusLine status={props.status} />
          </View>
          <If when={!props.menu}>
            <Icon name="right" size={icon.sm} tone="muted" />
          </If>
        </View>
        {props.meta}
      </View>
      <If when={props.menu}>
        <View style={{ position: "absolute", right: space[8], top: space[8] }}>
          <ActionMenu
            label={props.menuLabel ?? props.title}
            triggerStyle={{
              minWidth: control.sm,
              width: control.sm,
              height: control.sm,
              paddingHorizontal: 0,
            }}
          >
            {props.menu}
          </ActionMenu>
        </View>
      </If>
    </Card>
  );
}
